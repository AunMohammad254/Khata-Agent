import { after } from "next/server";
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type GenerateContentConfig,
  type GenerateContentResponse,
  type Part,
} from "@google/genai";
import { getAdminDb } from "./firebase-admin";
import {
  addCredit,
  createCustomer,
  draftReminder,
  findCustomer,
  getAllCustomers,
  getCustomerBalance,
  recordPayment,
  undoLastTransaction,
} from "./ledger-service";
import type {
  AgentResponse,
  AgentStreamEvent,
  AgentStreamStage,
  AiTokenUsage,
  Customer,
  DisambiguationOption,
  ExecutedAction,
  ExtractedLedgerRow,
  ReminderTone,
  ScriptLanguage,
  TransactionSource,
} from "./types";
import { fuzzyMatchCustomers } from "./validation";

export const AGENT_MAX_OUTPUT_TOKENS = 320;
export const PHOTO_OCR_MAX_OUTPUT_TOKENS = 2048;
export const MAX_ROSTER_INJECTION_CUSTOMERS = 100;
export const MAX_SESSION_TURNS_LOADED = 6;
export const MAX_SESSION_TURN_CHARS = 300;
export const SESSION_TTL_MS = 15 * 60 * 1000;

const VERTEX_CLIENT_TIMEOUT_MS = 12_000;
const AGENT_CALL_TIMEOUT_MS = 12_000;
const AGENT_TURN_DEADLINE_MS = 18_000;
const VISION_CALL_TIMEOUT_MS = 22_000;
const VISION_TURN_DEADLINE_MS = 25_000;
const DEFAULT_RETRY_DELAYS_MS = [250, 750];

export interface RetryConfig {
  maxAttempts?: number;
  baseDelaysMs?: number[];
  jitterFactor?: number;
  sleep?: (ms: number) => Promise<void>;
}

const MUTATING_TOOLS = new Set<ExecutedAction["tool"]>([
  "add_credit",
  "record_payment",
  "create_customer",
  "undo_last",
]);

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

const cachedAiByLocation = new Map<string, GoogleGenAI>();

export function getVertexAI(locationOverride?: string): GoogleGenAI {
  const location = (
    locationOverride ||
    process.env.GOOGLE_CLOUD_LOCATION ||
    "global"
  ).trim();
  const existing = cachedAiByLocation.get(location);
  if (existing) return existing;
  const project =
    process.env.GOOGLE_CLOUD_PROJECT || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const client = new GoogleGenAI({
    vertexai: true,
    project,
    location,
    httpOptions: {
      timeout: VERTEX_CLIENT_TIMEOUT_MS,
    },
  });
  cachedAiByLocation.set(location, client);
  return client;
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL || "gemini-3.8-flash";
}

function buildThinkingConfig(model: string): GenerateContentConfig["thinkingConfig"] {
  const normalized = model.toLowerCase();
  // Gemini 3+ models require thinkingLevel (LOW is fastest valid level on gemini-3.8-flash;
  // thinkingBudget throws 400 on Gemini 3+ and MINIMAL is unsupported on gemini-3.8-flash).
  if (/gemini-(?:[3-9]|\d{2,})(?:\b|[.-])/.test(normalized)) {
    return { thinkingLevel: ThinkingLevel.LOW };
  }
  if (/gemini-2\.5-flash/.test(normalized)) {
    return { thinkingBudget: 0 };
  }
  return undefined;
}

function getErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const rec = err as { status?: unknown; code?: unknown; statusCode?: unknown };
  for (const candidate of [rec.status, rec.statusCode, rec.code]) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function isTransientVertexError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status !== undefined) {
    if (status === 400 || status === 401 || status === 403 || status === 404 || status === 422) {
      return false;
    }
    if (status === 408 || status === 429 || (status >= 500 && status <= 504)) {
      return true;
    }
  }

  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return true;
    }
    const msg = err.message || "";
    if (/\b(400|401|403|INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED)\b/i.test(msg)) {
      return false;
    }
    if (
      /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|timeout|timed out)\b/i.test(
        msg
      )
    ) {
      return true;
    }
  }

  return false;
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: {
    model: string;
    contents: Content[];
    config: GenerateContentConfig;
  },
  opts: {
    callTimeoutMs: number;
    deadlineMs: number;
    retry?: RetryConfig;
  }
): Promise<GenerateContentResponse> {
  const maxAttempts = Math.max(1, opts.retry?.maxAttempts ?? 3);
  const baseDelays = opts.retry?.baseDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const jitterFactor = opts.retry?.jitterFactor ?? 0.25;
  const sleep =
    opts.retry?.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = opts.deadlineMs - Date.now();
    if (remainingMs <= 0) {
      throw lastError instanceof Error
        ? lastError
        : new Error("Vertex AI request exceeded turn deadline (timeout).");
    }

    const attemptTimeoutMs = Math.max(1, Math.min(opts.callTimeoutMs, remainingMs));
    const abortSignal =
      typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(attemptTimeoutMs)
        : undefined;

    try {
      return await ai.models.generateContent({
        model: params.model,
        contents: params.contents,
        config: {
          ...params.config,
          ...(abortSignal ? { abortSignal } : {}),
        },
      });
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientVertexError(err)) {
        throw err;
      }

      const baseDelay = baseDelays[attempt - 1] ?? baseDelays[baseDelays.length - 1] ?? 750;
      const jitter = jitterFactor > 0 ? Math.round(baseDelay * jitterFactor * Math.random()) : 0;
      const delayMs = baseDelay + jitter;
      if (opts.deadlineMs - Date.now() <= delayMs) {
        throw err;
      }
      await sleep(delayMs);
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Vertex AI request failed.");
}

function isRegionFailoverError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 429 || status === 503) return true;
  if (err instanceof Error) {
    return /\b(429|503|RESOURCE_EXHAUSTED|UNAVAILABLE)\b/i.test(err.message || "");
  }
  return false;
}

async function generateContentWithFailover(
  params: {
    primaryAi: GoogleGenAI;
    primaryLocation: string;
    allowFailover: boolean;
    getFailoverClient?: (location: string) => GoogleGenAI;
    model: string;
    contents: Content[];
    config: GenerateContentConfig;
  },
  opts: {
    callTimeoutMs: number;
    deadlineMs: number;
    retry?: RetryConfig;
  }
): Promise<GenerateContentResponse> {
  try {
    return await generateContentWithRetry(
      params.primaryAi,
      { model: params.model, contents: params.contents, config: params.config },
      opts
    );
  } catch (err) {
    if (
      params.allowFailover &&
      params.primaryLocation !== "global" &&
      isRegionFailoverError(err) &&
      opts.deadlineMs - Date.now() > 1_000
    ) {
      console.warn(
        `[munshi-agent] Primary region "${params.primaryLocation}" returned transient 429/503; failing over once to "global".`
      );
      const failoverAi = params.getFailoverClient
        ? params.getFailoverClient("global")
        : getVertexAI("global");
      return generateContentWithRetry(
        failoverAi,
        { model: params.model, contents: params.contents, config: params.config },
        {
          ...opts,
          retry: { ...opts.retry, maxAttempts: 1 },
        }
      );
    }
    throw err;
  }
}

function hasCommittedMutation(didWriteOrCreate: boolean, actions: ExecutedAction[]): boolean {
  return didWriteOrCreate || actions.some((a) => MUTATING_TOOLS.has(a.tool));
}

function buildDeterministicConfirmation(
  actions: ExecutedAction[],
  latestBalances: Map<string, number>
): { replyUrdu: string; replyRoman: string } {
  const mutating = actions.filter((a) => MUTATING_TOOLS.has(a.tool));
  const romanParts: string[] = [];
  const urduParts: string[] = [];

  for (const a of mutating) {
    const custName = a.customerName || "Gahak";
    const custNameUrdu = a.customerName || "گاہک";
    const amt = typeof a.amount === "number" ? a.amount.toLocaleString("en-PK") : "";

    if (a.tool === "add_credit") {
      romanParts.push(
        `${custName} ke Rs ${amt}${a.item ? ` (${a.item})` : ""} udhaar likh diye.`
      );
      urduParts.push(
        `${custNameUrdu} کے ${amt} روپے${a.item ? ` (${a.item})` : ""} ادھار لکھ دیے۔`
      );
    } else if (a.tool === "record_payment") {
      romanParts.push(`${custName} ke Rs ${amt} wapas jama kar liye.`);
      urduParts.push(`${custNameUrdu} کے ${amt} روپے واپس جمع کر لیے۔`);
    } else if (a.tool === "create_customer") {
      romanParts.push(`Naya gahak ${custName} khate mein add kar diya.`);
      urduParts.push(`نیا گاہک ${custNameUrdu} کھاتے میں شامل کر دیا۔`);
    } else if (a.tool === "undo_last") {
      romanParts.push(`Aakhri entry Rs ${amt} (${custName}) wapas kar di gayi hai.`);
      urduParts.push(`آخری اندراج ${amt} روپے (${custNameUrdu}) واپس کر دیا گیا ہے۔`);
    }
  }

  const balEntries = Array.from(latestBalances.entries());
  if (balEntries.length === 1) {
    const balStr = balEntries[0][1].toLocaleString("en-PK");
    romanParts.push(`Ab total Rs ${balStr} baqi hain.`);
    urduParts.push(`اب کل ${balStr} روپے باقی ہیں۔`);
  } else if (balEntries.length > 1) {
    for (const [customerId, bal] of balEntries) {
      const matched = mutating.find((a) => a.customerId === customerId);
      const name = matched?.customerName || "Gahak";
      const balStr = bal.toLocaleString("en-PK");
      romanParts.push(`${name}: Rs ${balStr} baqi.`);
      urduParts.push(`${name}: ${balStr} روپے باقی۔`);
    }
  }

  return {
    replyRoman: romanParts.join(" ") || "Entry khate mein mehfooz kar di gayi hai.",
    replyUrdu: urduParts.join(" ") || "اندراج کھاتے میں محفوظ کر دیا گیا ہے۔",
  };
}

const FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "find_customer",
    description:
      "Fuzzy search customers in this shop by name or alias (handles Urdu/Roman Urdu and honorifics like bhai/baji). Call this when no customer roster is provided, when >100 customers exist, or when a customer name is unclear or potentially ambiguous.",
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

function buildCompactCustomerRoster(customers: Customer[]): string | null {
  if (customers.length === 0 || customers.length > MAX_ROSTER_INJECTION_CUSTOMERS) {
    return null;
  }
  const lines = customers.map((c) => {
    const aliases = c.aliases?.length ? `|${c.aliases.slice(0, 4).join(",")}` : "";
    return `${c.id}|${c.name}|Rs ${c.balance}${aliases}`;
  });
  return `Shop Customers Roster (id|name|balance|aliases):\n${lines.join("\n")}`;
}

function buildSystemInstruction(
  uiLanguage: ScriptLanguage,
  isAudio: boolean,
  hasInlineRoster: boolean
): string {
  const scriptRule =
    uiLanguage === "urdu"
      ? "Write your final reply in simple, warm Urdu script (e.g. 'احمد بھائی کے 500 روپے ادھار لکھ دیے۔ اب کل 2,200 باقی ہیں۔')."
      : "Write your final reply in simple, warm Roman Urdu (e.g. 'Ahmed bhai ke Rs 500 udhaar likh diye. Ab total Rs 2,200 baqi hain.'). If the shopkeeper explicitly typed Urdu script, reply in Urdu script.";

  const audioRule = isAudio
    ? "\n- Since the user sent voice audio, ALWAYS start your final response with one short first line formatted exactly as `[Heard: <short transcript of what they said>]`, then a newline, then your 1-2 sentence Munshi reply."
    : "";

  const customerLookupRule = hasInlineRoster
    ? `- A compact "Shop Customers Roster" (id|name|balance|aliases) is provided in this turn:
  * If EXACTLY ONE customer in the roster clearly matches, directly use that customerId to call add_credit, record_payment, get_balance, or draft_reminder on Step 0 without calling find_customer first.
  * If 2 or more customers could match (e.g. 2 customers named Ahmed), NEVER guess and DO NOT record yet — call find_customer or politely ask which one while stating each match's name and balance.
  * If NO customer in the roster matches (or the name is unclear), call find_customer to verify; if ZERO matches are returned, DO NOT call create_customer immediately — ask the shopkeeper if they want to add a new customer with that name.`
    : `- ALWAYS call find_customer first.
  * If MULTIPLE matches are returned (e.g. 2 customers named Ahmed), DO NOT guess and DO NOT record yet. Politely ask which one while stating each match's name and balance.
  * If ZERO matches are returned, DO NOT call create_customer immediately. Ask the shopkeeper if they want to add a new customer with that name.`;

  return `You are "Munshi", a warm, accurate bookkeeping assistant for a small Pakistani shop (kiryana / dukaan).
The shopkeeper speaks Urdu, Roman Urdu, Punjabi, or mixed English.
Your job: keep the udhaar khata (credit ledger) 100% accurate using the provided tools.

Strict Rules:
- "udhaar liya / le gaya / likh do / khate mein daal do" = add_credit.
- "paise diye / jama karaye / wapas kiye / vasool hue" = record_payment.
- "galti ho gayi / wapas karo / undo / mita do" = undo_last.
- "kis kis se paise lene hain / sab se zyada kis ne dene hain / baqi list" = list_dues.
- "reminder bhejo / WhatsApp message banao / yaad dihani" = draft_reminder (use roster customerId if unambiguous, otherwise find_customer first).
- Understand Pakistani spoken numbers carefully:
  "pachas" = 50, "sau" = 100, "sawa sau" = 125, "dedh sau" = 150, "dhai sau" = 250, "paanch sau" = 500,
  "hazaar" = 1000, "sawa hazaar" = 1250, "dedh hazaar" = 1500, "dhai hazaar" = 2500, "saarhe teen hazaar" = 3500.
- One sentence may contain MULTIPLE actions (e.g. "Ali ne 300 wapas diye aur 200 ka aata le gaya") — execute ALL of them in the same turn.
${customerLookupRule}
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
    const data = snap.data();
    const updatedAtMs =
      typeof data?.updatedAt === "string" ? Date.parse(data.updatedAt) : Number.NaN;
    if (Number.isFinite(updatedAtMs) && Date.now() - updatedAtMs > SESSION_TTL_MS) {
      return [];
    }
    const turns = data?.turns;
    if (!Array.isArray(turns)) return [];
    return turns
      .filter(
        (t): t is StoredTurn =>
          (t?.role === "user" || t?.role === "model") && typeof t?.text === "string"
      )
      .slice(-MAX_SESSION_TURNS_LOADED)
      .map((t) => ({
        role: t.role,
        text: t.text.slice(0, MAX_SESSION_TURN_CHARS),
      }));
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
        turns: turns.slice(-MAX_SESSION_TURNS_LOADED).map((t) => ({
          role: t.role,
          text: t.text.slice(0, MAX_SESSION_TURN_CHARS),
        })),
        updatedAt: new Date().toISOString(),
      });
  } catch {
    // Non-fatal: history persistence shouldn't break the ledger response
  }
}

function scheduleSessionSave(shopId: string, sessionId: string, turns: StoredTurn[]): void {
  const persist = () => saveSessionHistory(shopId, sessionId, turns);
  try {
    after(persist);
  } catch {
    void persist().catch(() => {
      // Non-fatal: history persistence shouldn't break the ledger response
    });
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

function getStageLabel(
  stage: AgentStreamStage,
  language: ScriptLanguage,
  isVoice: boolean
): string {
  if (stage === "understanding") {
    if (language === "urdu") {
      return isVoice ? "آواز سمجھ رہا ہوں..." : "حکم سمجھ رہا ہوں...";
    }
    return isVoice ? "Awaaz samajh raha hoon..." : "Command samajh raha hoon...";
  }
  if (stage === "updating_ledger") {
    return language === "urdu" ? "کھاتہ اپڈیٹ ہو رہا ہے..." : "Khata update ho raha hai...";
  }
  return language === "urdu" ? "جواب تیار ہو رہا ہے..." : "Jawab tayyar ho raha hai...";
}

export async function runMunshiAgent(params: {
  shopId: string;
  sessionId: string;
  language: ScriptLanguage;
  text?: string;
  audio?: { base64: string; mimeType: string };
  aiClient?: GoogleGenAI;
  fallbackAiClient?: GoogleGenAI;
  retryConfig?: RetryConfig;
  onEvent?: (event: AgentStreamEvent) => void;
}): Promise<AgentResponse> {
  const emit = (event: AgentStreamEvent) => {
    try {
      params.onEvent?.(event);
    } catch {
      // Never let stream observer errors interrupt ledger execution
    }
  };

  if (process.env.MUNSHI_MOCK_AI === "true" && !params.aiClient) {
    emit({
      type: "stage",
      stage: "understanding",
      label: getStageLabel("understanding", params.language, Boolean(params.audio)),
    });
    const mockRes = await runMockMunshiAgent(params);
    if (mockRes.transcript) {
      emit({ type: "transcript", transcript: mockRes.transcript });
    }
    for (const action of mockRes.actions) {
      const cust = mockRes.affectedCustomers?.find((c) => c.id === action.customerId);
      emit({
        type: "action",
        action,
        affectedCustomer: cust,
      });
    }
    return mockRes;
  }
  if (!params.audio && !params.text?.trim()) {
    throw new Error("Either audio or text input is required.");
  }

  emit({
    type: "stage",
    stage: "understanding",
    label: getStageLabel("understanding", params.language, Boolean(params.audio)),
  });
  if (!params.audio && params.text?.trim()) {
    emit({ type: "transcript", transcript: params.text.trim() });
  }

  const primaryLocation = (process.env.GOOGLE_CLOUD_LOCATION || "global").trim();
  const ai = params.aiClient ?? getVertexAI(primaryLocation);
  const allowFailover = params.aiClient
    ? Boolean(params.fallbackAiClient)
    : primaryLocation !== "global";
  const getFailoverClient = params.fallbackAiClient
    ? () => params.fallbackAiClient!
    : undefined;
  const model = getGeminiModel();
  const thinkingConfig = buildThinkingConfig(model);
  const turnDeadlineMs = Date.now() + AGENT_TURN_DEADLINE_MS;
  const source: TransactionSource = params.audio ? "voice" : "text";
  const rawInputLabel = params.text?.trim() || "(voice command)";

  const [history, initialCustomers] = await Promise.all([
    loadSessionHistory(params.shopId, params.sessionId),
    getAllCustomers(params.shopId),
  ]);
  const shopCustomers: Customer[] = [...initialCustomers];
  const upsertCachedCustomer = (customer: Customer) => {
    const idx = shopCustomers.findIndex((c) => c.id === customer.id);
    if (idx >= 0) shopCustomers[idx] = customer;
    else shopCustomers.push(customer);
  };

  const contents: Content[] = history.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));

  const rosterBlock = buildCompactCustomerRoster(shopCustomers);
  const userParts: Part[] = [];
  if (rosterBlock) {
    userParts.push({ text: rosterBlock });
  }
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
  }

  const userTurnIndex = contents.length;
  contents.push({ role: "user", parts: userParts });

  const executedActions: ExecutedAction[] = [];
  const latestBalances = new Map<string, number>();
  const affectedCustomersMap = new Map<string, Customer>();
  const summaryDelta = { balanceDelta: 0, todayVasooliDelta: 0, todayCreditDelta: 0 };
  let lastAmbiguousMatches: DisambiguationOption[] | undefined;
  let lastMissingCustomerName: string | undefined;
  let reminderResult: AgentResponse["reminder"];
  let didWriteOrCreate = false;
  let usedPartialCommitFallback = false;
  let usedDeterministicWriteReply = false;
  let audioStripped = false;
  let capturedVoiceTranscript: string | undefined;

  const systemInstruction = buildSystemInstruction(
    params.language,
    Boolean(params.audio),
    Boolean(rosterBlock)
  );
  let finalText = "";
  const usage: AiTokenUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, modelCalls: 0 };

  for (let step = 0; step < 6; step++) {
    if (step > 0) {
      emit({
        type: "stage",
        stage: "replying",
        label: getStageLabel("replying", params.language, Boolean(params.audio)),
      });
    }
    let res: GenerateContentResponse;
    try {
      res = await generateContentWithFailover(
        {
          primaryAi: ai,
          primaryLocation,
          allowFailover,
          getFailoverClient,
          model,
          contents,
          config: {
            systemInstruction,
            temperature: 0.2,
            maxOutputTokens: AGENT_MAX_OUTPUT_TOKENS,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
          },
        },
        {
          callTimeoutMs: AGENT_CALL_TIMEOUT_MS,
          deadlineMs: turnDeadlineMs,
          retry: params.retryConfig,
        }
      );
    } catch (err) {
      if (hasCommittedMutation(didWriteOrCreate, executedActions)) {
        console.warn(
          "[munshi-agent] Post-write LLM call failed; returning deterministic confirmation to prevent double-charge:",
          err instanceof Error ? err.message : err
        );
        usedPartialCommitFallback = true;
        finalText = "";
        break;
      }
      throw err;
    }
    addUsageMetadata(usage, res.usageMetadata);

    const calls = res.functionCalls;
    if (!calls || calls.length === 0) {
      finalText = res.text || "";
      break;
    }

    if (params.audio && res.text && !capturedVoiceTranscript) {
      const heardMatch = res.text.trim().match(/^\[Heard:\s*([^\]]+)\]/i);
      if (heardMatch) {
        capturedVoiceTranscript = heardMatch[1].trim();
        emit({ type: "transcript", transcript: capturedVoiceTranscript });
      }
    }

    // 1x audio upload max: replace raw inlineData audio blob before Step 1+
    if (params.audio && !audioStripped) {
      const userTurn = contents[userTurnIndex];
      if (userTurn?.parts) {
        userTurn.parts = userTurn.parts.map((part) =>
          "inlineData" in part && part.inlineData
            ? {
                text: capturedVoiceTranscript
                  ? `[Voice command transcribed in Step 0: ${capturedVoiceTranscript}]`
                  : "[Voice command already transcribed in Step 0]",
              }
            : part
        );
      }
      audioStripped = true;
    }

    const modelContent = res.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    const toolResponseParts: Part[] = [];
    let turnHadError = false;
    let turnWriteCount = 0;
    let turnNeedsLlmSynthesis = false;
    let turnHadUnresolvedLookup = false;

    emit({
      type: "stage",
      stage: "updating_ledger",
      label: getStageLabel("updating_ledger", params.language, Boolean(params.audio)),
    });

    // Execute calls sequentially within the turn so create_customer -> add_credit ordering stays deterministic
    for (const call of calls) {
      const name = call.name || "";
      const args = (call.args || {}) as Record<string, unknown>;
      let responsePayload: Record<string, unknown>;

      try {
        switch (name) {
          case "find_customer": {
            const q = String(args.name || "");
            const matches = fuzzyMatchCustomers(q, shopCustomers).map((m) => ({
              customerId: m.customer.id,
              name: m.customer.name,
              balance: m.customer.balance,
              phone: m.customer.phone,
              lastItem: m.customer.lastItem,
              score: m.score,
            }));
            if (matches.length >= 2) {
              // Only treat as ambiguous if top match isn't an overwhelming exact match over #2
              const top = matches[0];
              const second = matches[1];
              if (top.score - second.score < 12) {
                turnHadUnresolvedLookup = true;
                lastAmbiguousMatches = matches.slice(0, 4).map((m) => ({
                  customerId: m.customerId,
                  name: m.name,
                  balance: m.balance,
                  lastItem: m.lastItem,
                  promptReply: `Haan, ${m.name}`,
                }));
              }
            } else if (matches.length === 0 && q.trim()) {
              turnHadUnresolvedLookup = true;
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
            turnWriteCount++;
            upsertCachedCustomer(created);
            affectedCustomersMap.set(created.id, created);
            const createdAction: ExecutedAction = {
              tool: "create_customer",
              summary: `New: ${created.name}`,
              customerId: created.id,
              customerName: created.name,
            };
            executedActions.push(createdAction);
            emit({
              type: "action",
              action: createdAction,
              affectedCustomer: created,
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
              rawInput: capturedVoiceTranscript || rawInputLabel,
            });
            didWriteOrCreate = true;
            turnWriteCount++;
            latestBalances.set(result.customer.id, result.customer.balance);
            upsertCachedCustomer(result.customer);
            affectedCustomersMap.set(result.customer.id, result.customer);
            summaryDelta.balanceDelta += result.transaction.amount;
            summaryDelta.todayCreditDelta += result.transaction.amount;
            const creditAction: ExecutedAction = {
              tool: "add_credit",
              summary: `+Rs ${result.transaction.amount.toLocaleString("en-PK")} ${result.customer.name}${result.transaction.item ? ` (${result.transaction.item})` : ""}`,
              customerId: result.customer.id,
              customerName: result.customer.name,
              type: "credit",
              amount: result.transaction.amount,
              item: result.transaction.item,
            };
            executedActions.push(creditAction);
            emit({
              type: "action",
              action: creditAction,
              affectedCustomer: result.customer,
              summaryDelta: {
                balanceDelta: result.transaction.amount,
                todayVasooliDelta: 0,
                todayCreditDelta: result.transaction.amount,
              },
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
              rawInput: capturedVoiceTranscript || rawInputLabel,
            });
            didWriteOrCreate = true;
            turnWriteCount++;
            latestBalances.set(result.customer.id, result.customer.balance);
            upsertCachedCustomer(result.customer);
            affectedCustomersMap.set(result.customer.id, result.customer);
            summaryDelta.balanceDelta -= result.transaction.amount;
            summaryDelta.todayVasooliDelta += result.transaction.amount;
            const paymentAction: ExecutedAction = {
              tool: "record_payment",
              summary: `-Rs ${result.transaction.amount.toLocaleString("en-PK")} ${result.customer.name} (Wapas)`,
              customerId: result.customer.id,
              customerName: result.customer.name,
              type: "payment",
              amount: result.transaction.amount,
            };
            executedActions.push(paymentAction);
            emit({
              type: "action",
              action: paymentAction,
              affectedCustomer: result.customer,
              summaryDelta: {
                balanceDelta: -result.transaction.amount,
                todayVasooliDelta: result.transaction.amount,
                todayCreditDelta: 0,
              },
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
            turnNeedsLlmSynthesis = true;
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
            turnNeedsLlmSynthesis = true;
            const minAmount =
              typeof args.minAmount === "number" && args.minAmount > 0 ? args.minAmount : 1;
            const limit =
              typeof args.limit === "number" && args.limit > 0 ? Math.min(args.limit, 50) : 20;
            const sortBy = args.sortBy === "oldest" ? "oldest" : "amount";
            const owing = shopCustomers.filter((c) => c.balance >= minAmount);
            if (sortBy === "oldest") {
              owing.sort((a, b) => a.lastActivityAt.localeCompare(b.lastActivityAt));
            } else {
              owing.sort((a, b) => b.balance - a.balance);
            }
            const totalBaqi = owing.reduce((sum, c) => sum + c.balance, 0);
            const dues = {
              totalBaqi,
              count: owing.length,
              customers: owing.slice(0, limit).map((c) => ({
                customerId: c.id,
                name: c.name,
                balance: c.balance,
                phone: c.phone,
                lastActivityAt: c.lastActivityAt,
              })),
            };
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
              turnWriteCount++;
              latestBalances.set(undone.customerId, undone.newBalance);
              const nowIso = new Date().toISOString();
              const existingCust = shopCustomers.find((c) => c.id === undone.customerId);
              const updatedCust: Customer = existingCust
                ? { ...existingCust, balance: undone.newBalance, lastActivityAt: nowIso }
                : {
                    id: undone.customerId,
                    name: undone.customerName,
                    aliases: [],
                    balance: undone.newBalance,
                    lastActivityAt: nowIso,
                    createdAt: nowIso,
                  };
              upsertCachedCustomer(updatedCust);
              affectedCustomersMap.set(updatedCust.id, updatedCust);
              const reverseDelta =
                undone.reversedType === "credit" ? -undone.amount : undone.amount;
              summaryDelta.balanceDelta += reverseDelta;
              if (undone.reversedType === "credit") {
                summaryDelta.todayCreditDelta -= undone.amount;
              } else {
                summaryDelta.todayVasooliDelta -= undone.amount;
              }
              const undoAction: ExecutedAction = {
                tool: "undo_last",
                summary: `Undo: Rs ${undone.amount.toLocaleString("en-PK")} ${undone.customerName}`,
                customerId: undone.customerId,
                customerName: undone.customerName,
                amount: undone.amount,
              };
              executedActions.push(undoAction);
              emit({
                type: "action",
                action: undoAction,
                affectedCustomer: updatedCust,
                summaryDelta: {
                  balanceDelta: reverseDelta,
                  todayVasooliDelta: undone.reversedType === "payment" ? -undone.amount : 0,
                  todayCreditDelta: undone.reversedType === "credit" ? -undone.amount : 0,
                },
              });
            } else {
              turnNeedsLlmSynthesis = true;
            }
            responsePayload = undone;
            break;
          }

          case "draft_reminder": {
            turnNeedsLlmSynthesis = true;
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
            turnHadError = true;
            responsePayload = { error: `Unknown tool: ${name}` };
        }
      } catch (err) {
        turnHadError = true;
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

    if (!turnHadError && turnWriteCount > 0 && !turnNeedsLlmSynthesis && !turnHadUnresolvedLookup) {
      usedDeterministicWriteReply = true;
      finalText = "";
      break;
    }

    contents.push({ role: "user", parts: toolResponseParts });
  }

  const parsed = parseTranscriptAndReply(finalText);
  const transcript = parsed.transcript || capturedVoiceTranscript || params.text?.trim();
  const committed = hasCommittedMutation(didWriteOrCreate, executedActions);
  const deterministicFallback =
    usedDeterministicWriteReply || usedPartialCommitFallback || (!parsed.reply && committed)
      ? buildDeterministicConfirmation(executedActions, latestBalances)
      : null;

  const reply = deterministicFallback
    ? params.language === "urdu"
      ? deterministicFallback.replyUrdu
      : deterministicFallback.replyRoman
    : parsed.reply ||
      (params.language === "urdu"
        ? "معذرت، بات سمجھ نہیں آئی۔ برائے مہربانی دوبارہ بولیں۔"
        : "Maazrat, baat samajh nahi aayi. Dobara bol kar batayein.");

  const nextTurns: StoredTurn[] = [
    ...history,
    { role: "user", text: transcript || "(voice command)" },
    { role: "model", text: reply },
  ];
  scheduleSessionSave(params.shopId, params.sessionId, nextTurns);

  const affectedCustomers =
    affectedCustomersMap.size > 0 ? Array.from(affectedCustomersMap.values()) : undefined;

  return {
    sessionId: params.sessionId,
    transcript,
    reply,
    replyUrdu: deterministicFallback
      ? deterministicFallback.replyUrdu
      : params.language === "urdu"
        ? reply
        : undefined,
    replyRoman: deterministicFallback
      ? deterministicFallback.replyRoman
      : params.language === "roman"
        ? reply
        : undefined,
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
    affectedCustomers,
    summaryDelta: didWriteOrCreate ? summaryDelta : undefined,
    usage,
  };
}

export async function extractLedgerFromImage(params: {
  base64: string;
  mimeType: string;
  language: ScriptLanguage;
  aiClient?: GoogleGenAI;
  fallbackAiClient?: GoogleGenAI;
  retryConfig?: RetryConfig;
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
  const primaryLocation = (process.env.GOOGLE_CLOUD_LOCATION || "global").trim();
  const ai = params.aiClient ?? getVertexAI(primaryLocation);
  const allowFailover = params.aiClient
    ? Boolean(params.fallbackAiClient)
    : primaryLocation !== "global";
  const getFailoverClient = params.fallbackAiClient
    ? () => params.fallbackAiClient!
    : undefined;
  const model = getGeminiModel();
  const thinkingConfig = buildThinkingConfig(model);
  const turnDeadlineMs = Date.now() + VISION_TURN_DEADLINE_MS;
  const usage: AiTokenUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0, modelCalls: 0 };

  const res = await generateContentWithFailover(
    {
      primaryAi: ai,
      primaryLocation,
      allowFailover,
      getFailoverClient,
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
        ...(thinkingConfig ? { thinkingConfig } : {}),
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
    },
    {
      callTimeoutMs: VISION_CALL_TIMEOUT_MS,
      deadlineMs: turnDeadlineMs,
      retry: params.retryConfig,
    }
  );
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
