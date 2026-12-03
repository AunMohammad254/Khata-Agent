import { GoogleGenAI, Type, type Content, type FunctionDeclaration, type Part } from "@google/genai";
import { getAdminDb } from "./firebase-admin";
import {
  addCredit,
  createCustomer,
  draftReminder,
  findCustomer,
  getAllCustomers,
  getCustomerBalance,
  listDues,
  recordPayment,
  undoLastTransaction,
} from "./ledger-service";
import type {
  AgentResponse,
  AiTokenUsage,
  DisambiguationOption,
  ExecutedAction,
  ExtractedLedgerRow,
  ReminderTone,
  ScriptLanguage,
  TransactionSource,
} from "./types";

export const AGENT_MAX_OUTPUT_TOKENS = 1024;
export const PHOTO_OCR_MAX_OUTPUT_TOKENS = 2048;

function addUsageMetadata(
  acc: AiTokenUsage,
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  }
): void {
  const prompt = Number(usageMetadata?.promptTokenCount || 0);
  const output = Number(usageMetadata?.candidatesTokenCount || 0);
  const total = Number(usageMetadata?.totalTokenCount || prompt + output);
  acc.promptTokens += prompt;
  acc.outputTokens += output;
  acc.totalTokens += total;
  acc.modelCalls += 1;
}

let cachedAi: GoogleGenAI | null = null;

export function getVertexAI(): GoogleGenAI {
  if (cachedAi) return cachedAi;
  const project =
    process.env.GOOGLE_CLOUD_PROJECT || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const location = process.env.GOOGLE_CLOUD_LOCATION || "global";
  cachedAi = new GoogleGenAI({
    vertexai: true,
    project,
    location,
  });
  return cachedAi;
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL || "gemini-3.8-flash";
}

const FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "find_customer",
    description:
      "Fuzzy search customers in this shop by name or alias (handles Urdu/Roman Urdu and honorifics like bhai/baji). Always call this BEFORE recording credit, payment, balance lookup, or reminder.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: "Customer name as mentioned by the shopkeeper (Urdu or Roman Urdu).",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "create_customer",
    description:
      "Create a brand new customer in this shop. ONLY call this after the shopkeeper explicitly confirms adding a new person.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Full customer name to save." },
        phone: { type: Type.STRING, description: "Optional phone number (e.g. 03001234567)." },
      },
      required: ["name"],
    },
  },
  {
    name: "add_credit",
    description:
      "Record an udhaar (credit given to customer). Increases the customer's owed balance by amount.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.STRING, description: "Exact customerId returned by find_customer or create_customer." },
        amount: { type: Type.INTEGER, description: "Positive whole PKR amount (e.g. 500, 2500, 125)." },
        item: { type: Type.STRING, description: "Optional item bought (e.g. doodh, aata 5kg, cheeni)." },
        note: { type: Type.STRING, description: "Optional extra note." },
      },
      required: ["customerId", "amount"],
    },
  },
  {
    name: "record_payment",
    description:
      "Record a payment received from customer (paise wapas / jama karaye). Decreases the customer's owed balance.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.STRING, description: "Exact customerId returned by find_customer or create_customer." },
        amount: { type: Type.INTEGER, description: "Positive whole PKR amount paid." },
        note: { type: Type.STRING, description: "Optional note." },
      },
      required: ["customerId", "amount"],
    },
  },
  {
    name: "get_balance",
    description: "Get a customer's current PKR balance and last 5 transactions.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.STRING, description: "Exact customerId." },
      },
      required: ["customerId"],
    },
  },
  {
    name: "list_dues",
    description:
      "List customers who currently owe money to the shop, sorted by highest amount or oldest unpaid activity.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        minAmount: { type: Type.INTEGER, description: "Minimum PKR owed filter (default 1)." },
        limit: { type: Type.INTEGER, description: "Max customers to return (default 10)." },
        sortBy: {
          type: Type.STRING,
          enum: ["amount", "oldest"],
          description: "Sort order: 'amount' (highest owed first) or 'oldest' (longest pending first).",
        },
      },
    },
  },
  {
    name: "undo_last",
    description:
      "Undo/reverse the most recent non-undone transaction in this shop (e.g. 'galti ho gayi, wapas karo').",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "draft_reminder",
    description:
      "Draft a polite or firm Urdu WhatsApp payment reminder and return a pre-filled wa.me link for a customer.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.STRING, description: "Exact customerId." },
        tone: {
          type: Type.STRING,
          enum: ["polite", "firm"],
          description: "Reminder tone: 'polite' (default, respectful) or 'firm'.",
        },
      },
      required: ["customerId"],
    },
  },
];

function buildSystemInstruction(uiLanguage: ScriptLanguage, isAudio: boolean): string {
  const scriptRule =
    uiLanguage === "urdu"
      ? "Write your final reply in simple, warm Urdu script (e.g. 'احمد بھائی کے 500 روپے ادھار لکھ دیے۔ اب کل 2,200 باقی ہیں۔')."
      : "Write your final reply in simple, warm Roman Urdu (e.g. 'Ahmed bhai ke Rs 500 udhaar likh diye. Ab total Rs 2,200 baqi hain.'). If the shopkeeper explicitly typed Urdu script, reply in Urdu script.";

  const audioRule = isAudio
    ? "\n- Since the user sent voice audio, ALWAYS start your final response with one short first line formatted exactly as `[Heard: <short transcript of what they said>]`, then a newline, then your 1-2 sentence Munshi reply."
    : "";

  return `You are "Munshi", a warm, accurate bookkeeping assistant for a small Pakistani shop (kiryana / dukaan).
The shopkeeper speaks Urdu, Roman Urdu, Punjabi, or mixed English.
Your job: keep the udhaar khata (credit ledger) 100% accurate using the provided tools.

Strict Rules:
- "udhaar liya / le gaya / likh do / khate mein daal do" = add_credit.
- "paise diye / jama karaye / wapas kiye / vasool hue" = record_payment.
- "galti ho gayi / wapas karo / undo / mita do" = undo_last.
- "kis kis se paise lene hain / sab se zyada kis ne dene hain / baqi list" = list_dues.
- "reminder bhejo / WhatsApp message banao / yaad dihani" = find_customer then draft_reminder.
- Understand Pakistani spoken numbers carefully:
  "pachas" = 50, "sau" = 100, "sawa sau" = 125, "dedh sau" = 150, "dhai sau" = 250, "paanch sau" = 500,
  "hazaar" = 1000, "sawa hazaar" = 1250, "dedh hazaar" = 1500, "dhai hazaar" = 2500, "saarhe teen hazaar" = 3500.
- One sentence may contain MULTIPLE actions (e.g. "Ali ne 300 wapas diye aur 200 ka aata le gaya") — execute ALL of them in the same turn.
- ALWAYS call find_customer first.
  * If MULTIPLE matches are returned (e.g. 2 customers named Ahmed), DO NOT guess and DO NOT record yet. Politely ask which one while stating each match's name and balance.
  * If ZERO matches are returned, DO NOT call create_customer immediately. Ask the shopkeeper if they want to add a new customer with that name.
  * Only call create_customer once the user confirms in a follow-up (e.g. "haan bana do", "yes", "add karo"), and then immediately perform any pending credit/payment from the prior message.
- NEVER invent or guess amounts. If amount is missing or unclear, politely ask for the amount.
- NEVER do balance math yourself — always report the exact new balance returned by the tool.
- Keep replies SHORT (1–2 sentences max), plain text (no markdown **asterisks** or bullet lists), clear, and respectful ("aap", "bhai/baji").
- ${scriptRule}${audioRule}`;
}

interface StoredTurn {
  role: "user" | "model";
  text: string;
}

async function loadSessionHistory(shopId: string, sessionId: string): Promise<StoredTurn[]> {
  try {
    const snap = await getAdminDb()
      .collection("shops")
      .doc(shopId)
      .collection("sessions")
      .doc(sessionId)
      .get();
    if (!snap.exists) return [];
    const turns = snap.data()?.turns;
    if (!Array.isArray(turns)) return [];
    return turns
      .filter(
        (t): t is StoredTurn =>
          (t?.role === "user" || t?.role === "model") && typeof t?.text === "string"
      )
      .slice(-16);
  } catch {
    return [];
  }
}

async function saveSessionHistory(
  shopId: string,
  sessionId: string,
  turns: StoredTurn[]
): Promise<void> {
  try {
    await getAdminDb()
      .collection("shops")
      .doc(shopId)
      .collection("sessions")
      .doc(sessionId)
      .set({
        turns: turns.slice(-20),
        updatedAt: new Date().toISOString(),
      });
  } catch {
    // Non-fatal: history persistence shouldn't break the ledger response
  }
}

function parseTranscriptAndReply(rawText: string): { transcript?: string; reply: string } {
  const trimmed = rawText.trim().replace(/\*\*/g, "");
  const match = trimmed.match(/^\[Heard:\s*([^\]]+)\]\s*\n+([\s\S]+)$/i);
  if (match) {
    return {
      transcript: match[1].trim(),
      reply: match[2].trim(),
    };
  }
  return { reply: trimmed };
}

export async function runMunshiAgent(params: {
  shopId: string;
  sessionId: string;
  language: ScriptLanguage;
  text?: string;
  audio?: { base64: string; mimeType: string };
  aiClient?: GoogleGenAI;
}): Promise<AgentResponse> {
  if (process.env.MUNSHI_MOCK_AI === "true" && !params.aiClient) {
    return runMockMunshiAgent(params);
  }
  const ai = params.aiClient ?? getVertexAI();
  const model = getGeminiModel();
  const source: TransactionSource = params.audio ? "voice" : "text";
  const rawInputLabel = params.text?.trim() || "(voice command)";

  const history = await loadSessionHistory(params.shopId, params.sessionId);
  const contents: Content[] = history.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));

  const userParts: Part[] = [];
  if (params.audio) {
    userParts.push({
      inlineData: {
        mimeType: params.audio.mimeType || "audio/webm",
        data: params.audio.base64,
      },
    });
    userParts.push({
      text: params.text?.trim()
        ? params.text.trim()
        : "Listen to this shopkeeper voice command in Urdu/Roman Urdu/Punjabi and execute the required khata tools.",
    });
  } else if (params.text?.trim()) {
    userParts.push({ text: params.text.trim() });
  } else {
    throw new Error("Either audio or text input is required.");
  }

  contents.push({ role: "user", parts: userParts });

  const executedActions: ExecutedAction[] = [];
  let lastAmbiguousMatches: DisambiguationOption[] | undefined;
  let lastMissingCustomerName: string | undefined;
  let reminderResult: AgentResponse["reminder"];
  let didWriteOrCreate = false;

  const systemInstruction = buildSystemInstruction(params.language, Boolean(params.audio));
  let finalText = "";
  const usage: AiTokenUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, modelCalls: 0 };

  for (let step = 0; step < 6; step++) {
    const res = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        temperature: 0.2,
        maxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
        tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
      },
    });
    addUsageMetadata(usage, res.usageMetadata);

    const calls = res.functionCalls;
    if (!calls || calls.length === 0) {
      finalText = res.text || "";
      break;
    }

    const modelContent = res.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    const toolResponseParts: Part[] = [];

    // Execute calls sequentially within the turn so create_customer -> add_credit ordering stays deterministic
    for (const call of calls) {
      const name = call.name || "";
      const args = (call.args || {}) as Record<string, unknown>;
      let responsePayload: Record<string, unknown>;

      try {
        switch (name) {
          case "find_customer": {
            const q = String(args.name || "");
            const matches = await findCustomer(params.shopId, q);
            if (matches.length >= 2) {
              // Only treat as ambiguous if top match isn't an overwhelming exact match over #2
              const top = matches[0];
              const second = matches[1];
              if (top.score - second.score < 12) {
                lastAmbiguousMatches = matches.slice(0, 4).map((m) => ({
                  customerId: m.customerId,
                  name: m.name,
                  balance: m.balance,
                  lastItem: m.lastItem,
                  promptReply: `Haan, ${m.name}`,
                }));
              }
            } else if (matches.length === 0 && q.trim()) {
              lastMissingCustomerName = q.trim();
            }
            responsePayload = { matches };
            break;
          }

          case "create_customer": {
            const created = await createCustomer(
              params.shopId,
              String(args.name || ""),
              args.phone ? String(args.phone) : undefined
            );
            didWriteOrCreate = true;
            executedActions.push({
              tool: "create_customer",
              summary: `New: ${created.name}`,
              customerId: created.id,
              customerName: created.name,
            });
            responsePayload = { customer: created };
            break;
          }

          case "add_credit": {
            const result = await addCredit(params.shopId, {
              customerId: String(args.customerId || ""),
              amount: args.amount,
              item: args.item ? String(args.item) : undefined,
              note: args.note ? String(args.note) : undefined,
              source,
              rawInput: rawInputLabel,
            });
            didWriteOrCreate = true;
            executedActions.push({
              tool: "add_credit",
              summary: `+Rs ${result.transaction.amount.toLocaleString("en-PK")} ${result.customer.name}${result.transaction.item ? ` (${result.transaction.item})` : ""}`,
              customerId: result.customer.id,
              customerName: result.customer.name,
              type: "credit",
              amount: result.transaction.amount,
              item: result.transaction.item,
            });
            responsePayload = {
              recorded: true,
              customerName: result.customer.name,
              amount: result.transaction.amount,
              item: result.transaction.item,
              newBalance: result.customer.balance,
            };
            break;
          }

          case "record_payment": {
            const result = await recordPayment(params.shopId, {
              customerId: String(args.customerId || ""),
              amount: args.amount,
              note: args.note ? String(args.note) : undefined,
              source,
              rawInput: rawInputLabel,
            });
            didWriteOrCreate = true;
            executedActions.push({
              tool: "record_payment",
              summary: `-Rs ${result.transaction.amount.toLocaleString("en-PK")} ${result.customer.name} (Wapas)`,
              customerId: result.customer.id,
              customerName: result.customer.name,
              type: "payment",
              amount: result.transaction.amount,
            });
            responsePayload = {
              recorded: true,
              customerName: result.customer.name,
              amount: result.transaction.amount,
              newBalance: result.customer.balance,
            };
            break;
          }

          case "get_balance": {
            const bal = await getCustomerBalance(params.shopId, String(args.customerId || ""));
            executedActions.push({
              tool: "get_balance",
              summary: `${bal.name}: Rs ${bal.balance.toLocaleString("en-PK")}`,
              customerId: bal.customerId,
              customerName: bal.name,
              amount: bal.balance,
            });
            responsePayload = bal;
            break;
          }

          case "list_dues": {
            const dues = await listDues(params.shopId, {
              minAmount: typeof args.minAmount === "number" ? args.minAmount : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
              sortBy: args.sortBy === "oldest" ? "oldest" : "amount",
            });
            executedActions.push({
              tool: "list_dues",
              summary: `${dues.count} gahak · Rs ${dues.totalBaqi.toLocaleString("en-PK")}`,
              amount: dues.totalBaqi,
            });
            responsePayload = dues;
            break;
          }

          case "undo_last": {
            const undone = await undoLastTransaction(params.shopId);
            if (undone.undone) {
              didWriteOrCreate = true;
              executedActions.push({
                tool: "undo_last",
                summary: `Undo: Rs ${undone.amount.toLocaleString("en-PK")} ${undone.customerName}`,
                customerId: undone.customerId,
                customerName: undone.customerName,
                amount: undone.amount,
              });
            }
            responsePayload = undone;
            break;
          }

          case "draft_reminder": {
            const tone: ReminderTone = args.tone === "firm" ? "firm" : "polite";
            const draft = await draftReminder(params.shopId, String(args.customerId || ""), tone);
            reminderResult = {
              customerId: draft.customerId,
              customerName: draft.customerName,
              phone: draft.phone,
              messageUrdu: draft.messageUrdu,
              messageRoman: draft.messageRoman,
              waLink: draft.waLink,
              tone: draft.tone,
            };
            executedActions.push({
              tool: "draft_reminder",
              summary: `WhatsApp: ${draft.customerName}`,
              customerId: draft.customerId,
              customerName: draft.customerName,
              waLink: draft.waLink,
              messageUrdu: draft.messageUrdu,
              messageRoman: draft.messageRoman,
            });
            responsePayload = draft;
            break;
          }

          default:
            responsePayload = { error: `Unknown tool: ${name}` };
        }
      } catch (err) {
        responsePayload = {
          error: err instanceof Error ? err.message : "Tool execution failed",
        };
      }

      toolResponseParts.push({
        functionResponse: {
          name,
          response: responsePayload,
        },
      });
    }

    contents.push({ role: "user", parts: toolResponseParts });
  }

  const parsed = parseTranscriptAndReply(finalText);
  const transcript = parsed.transcript || params.text?.trim();
  const reply =
    parsed.reply ||
    (params.language === "urdu"
      ? "معذرت، بات سمجھ نہیں آئی۔ برائے مہربانی دوبارہ بولیں۔"
      : "Maazrat, baat samajh nahi aayi. Dobara bol kar batayein.");

  const nextTurns: StoredTurn[] = [
    ...history,
    { role: "user", text: transcript || "(voice command)" },
    { role: "model", text: reply },
  ];
  await saveSessionHistory(params.shopId, params.sessionId, nextTurns);

  const updatedCustomers = didWriteOrCreate ? await getAllCustomers(params.shopId) : undefined;

  return {
    sessionId: params.sessionId,
    transcript,
    reply,
    replyUrdu: params.language === "urdu" ? reply : undefined,
    replyRoman: params.language === "roman" ? reply : undefined,
    actions: executedActions,
    disambiguation: !didWriteOrCreate ? lastAmbiguousMatches : undefined,
    createCustomerSuggestion:
      !didWriteOrCreate && lastMissingCustomerName
        ? {
            name: lastMissingCustomerName,
            promptReply: `Haan, ${lastMissingCustomerName} naya gahak add kar dein`,
          }
        : undefined,
    reminder: reminderResult,
    updatedCustomers,
    usage,
  };
}

export async function extractLedgerFromImage(params: {
  base64: string;
  mimeType: string;
  language: ScriptLanguage;
  aiClient?: GoogleGenAI;
}): Promise<{ rows: ExtractedLedgerRow[]; reply: string; usage: AiTokenUsage }> {
  if (process.env.MUNSHI_MOCK_AI === "true" && !params.aiClient) {
    return {
      rows: [
        { id: `mock-row-1`, customerName: "Bilal Tailor", type: "credit", amount: 750, item: "Aata 5kg" },
        { id: `mock-row-2`, customerName: "Ali Kiryana", type: "payment", amount: 500, item: "Jama karaye" },
      ],
      reply:
        params.language === "urdu"
          ? "رجسٹر سے 2 اندراج پڑھ لیے ہیں۔ چیک کر کے محفوظ کر لیں۔"
          : "Register se 2 entries parh li hain. Check kar ke save kar lein.",
      usage: { promptTokens: 0, outputTokens: 0, totalTokens: 0, modelCalls: 0 },
    };
  }
  const ai = params.aiClient ?? getVertexAI();
  const model = getGeminiModel();
  const usage: AiTokenUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, modelCalls: 0 };

  const res = await ai.models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [
          {
            inlineData: {
              mimeType: params.mimeType || "image/jpeg",
              data: params.base64,
            },
          },
          {
            text: `You are reading a photo of a handwritten Pakistani shop khata (credit ledger) page in Urdu, Roman Urdu, or English.
Extract every legible customer ledger row into JSON.
Rules:
- type must be "credit" (udhaar / baqi / diya / debit) or "payment" (wapas / jama / mila / received). Default to "credit" if unclear.
- amount must be a positive whole integer in PKR (skip rows with no readable amount).
- customerName should be clean Roman Urdu (e.g. "Ahmed Bhai", "Bilal Tailor") so it's easy to search and edit.
- item is optional (e.g. "Doodh", "Aata 5kg").
Return ONLY JSON matching the schema.`,
          },
        ],
      },
    ],
    config: {
      temperature: 0.1,
      maxOutputTokens: PHOTO_OCR_MAX_OUTPUT_TOKENS,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          rows: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                customerName: { type: Type.STRING },
                type: { type: Type.STRING, enum: ["credit", "payment"] },
                amount: { type: Type.INTEGER },
                item: { type: Type.STRING },
                note: { type: Type.STRING },
              },
              required: ["customerName", "type", "amount"],
            },
          },
        },
        required: ["rows"],
      },
    },
  });
  addUsageMetadata(usage, res.usageMetadata);

  let rawRows: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(res.text || "{}");
    if (Array.isArray(parsed.rows)) rawRows = parsed.rows;
  } catch {
    rawRows = [];
  }

  const rows: ExtractedLedgerRow[] = [];
  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const customerName = String(r.customerName || "").trim();
    const amount = Math.round(Number(r.amount));
    if (!customerName || !Number.isFinite(amount) || amount < 1 || amount > 1_000_000) continue;
    rows.push({
      id: `row-${Date.now()}-${i}`,
      customerName,
      type: r.type === "payment" ? "payment" : "credit",
      amount,
      item: r.item ? String(r.item).trim() : undefined,
      note: r.note ? String(r.note).trim() : undefined,
    });
  }

  const reply =
    rows.length > 0
      ? params.language === "urdu"
        ? `رجسٹر سے ${rows.length} اندراج پڑھ لیے ہیں۔ چیک کر کے محفوظ کر لیں۔`
        : `Register se ${rows.length} entries parh li hain. Check kar ke save kar lein.`
      : params.language === "urdu"
        ? "تصویر سے کوئی واضح اندراج نہیں ملا۔ برائے مہربانی صاف روشنی میں دوبارہ تصویر لیں۔"
        : "Photo se koi saaf entry nahi mili. Roshni mein dobara photo lein.";

  return { rows, reply, usage };
}

async function runMockMunshiAgent(params: {
  shopId: string;
  sessionId: string;
  language: ScriptLanguage;
  text?: string;
  audio?: { base64: string; mimeType: string };
}): Promise<AgentResponse> {
  const text = (params.text || "Ali ne 300 wapas diye aur 200 ka aata le gaya").trim();
  const lower = text.toLowerCase();

  if (lower.includes("undo") || lower.includes("wapas karo") || lower.includes("galti")) {
    const undone = await undoLastTransaction(params.shopId);
    const updated = await getAllCustomers(params.shopId);
    return {
      sessionId: params.sessionId,
      transcript: text,
      reply: undone.undone
        ? `Aakhri entry Rs ${undone.amount} wapas kar di gayi hai.`
        : "Koi pichli entry nahi mili.",
      actions: undone.undone
        ? [
            {
              tool: "undo_last",
              summary: `Undo: Rs ${undone.amount} ${undone.customerName}`,
              customerId: undone.customerId,
              customerName: undone.customerName,
              amount: undone.amount,
            },
          ]
        : [],
      updatedCustomers: updated,
    };
  }

  if (lower.includes("ahmed") && !lower.includes("doodh wala") && !lower.includes("tailor")) {
    const matches = await findCustomer(params.shopId, "Ahmed");
    if (matches.length >= 2) {
      return {
        sessionId: params.sessionId,
        transcript: text,
        reply: "Do Ahmed hain: Ahmed Doodh Wala aur Ahmed Tailor. Kis ke khate mein likhoon?",
        actions: [],
        disambiguation: matches.slice(0, 4).map((m) => ({
          customerId: m.customerId,
          name: m.name,
          balance: m.balance,
          lastItem: m.lastItem,
          promptReply: `Haan, ${m.name} ke 500 doodh likh do`,
        })),
      };
    }
  }

  if (lower.includes("ali") && lower.includes("300") && lower.includes("200")) {
    const matches = await findCustomer(params.shopId, "Ali");
    const target = matches[0];
    if (target) {
      const p = await recordPayment(params.shopId, {
        customerId: target.customerId,
        amount: 300,
        source: params.audio ? "voice" : "text",
        rawInput: text,
      });
      const c = await addCredit(params.shopId, {
        customerId: target.customerId,
        amount: 200,
        item: "Aata",
        source: params.audio ? "voice" : "text",
        rawInput: text,
      });
      const updated = await getAllCustomers(params.shopId);
      return {
        sessionId: params.sessionId,
        transcript: text,
        reply: `Ali bhai ke Rs 300 wapas aur Rs 200 ka aata udhaar likh diya. Ab total Rs ${c.customer.balance.toLocaleString("en-PK")} baqi hain.`,
        actions: [
          {
            tool: "record_payment",
            summary: `-Rs 300 ${p.customer.name} (Wapas)`,
            customerId: p.customer.id,
            customerName: p.customer.name,
            type: "payment",
            amount: 300,
          },
          {
            tool: "add_credit",
            summary: `+Rs 200 ${c.customer.name} (Aata)`,
            customerId: c.customer.id,
            customerName: c.customer.name,
            type: "credit",
            amount: 200,
            item: "Aata",
          },
        ],
        updatedCustomers: updated,
      };
    }
  }

  const matches = await findCustomer(params.shopId, lower.includes("tailor") ? "Ahmed Tailor" : "Ahmed Doodh Wala");
  if (matches[0]) {
    const res = await addCredit(params.shopId, {
      customerId: matches[0].customerId,
      amount: 500,
      item: "Doodh",
      source: params.audio ? "voice" : "text",
      rawInput: text,
    });
    const updated = await getAllCustomers(params.shopId);
    return {
      sessionId: params.sessionId,
      transcript: text,
      reply: `${res.customer.name} ke Rs 500 doodh udhaar likh diye. Ab total Rs ${res.customer.balance.toLocaleString("en-PK")} baqi hain.`,
      actions: [
        {
          tool: "add_credit",
          summary: `+Rs 500 ${res.customer.name} (Doodh)`,
          customerId: res.customer.id,
          customerName: res.customer.name,
          type: "credit",
          amount: 500,
          item: "Doodh",
        },
      ],
      updatedCustomers: updated,
    };
  }

  return {
    sessionId: params.sessionId,
    transcript: text,
    reply: "Gahak ka naam aur raqam dobara batayein.",
    actions: [],
  };
}
