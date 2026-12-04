import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "bun:test";
import { ThinkingLevel, type GoogleGenAI } from "@google/genai";
import { installFirebaseAdminMock, resetFirebaseMocks } from "../../test/mock-firebase.ts";

installFirebaseAdminMock();

const { getAdminDb } = await import("../firebase-admin.ts");
const { seedDemoDukaan, findCustomer } = await import("../ledger-service.ts");
const {
  AGENT_MAX_OUTPUT_TOKENS,
  MAX_SESSION_TURN_CHARS,
  MAX_SESSION_TURNS_LOADED,
  SESSION_TTL_MS,
  extractLedgerFromImage,
  getVertexAI,
  runMunshiAgent,
} = await import("../munshi-agent.ts");

const originalMockFlag = process.env.MUNSHI_MOCK_AI;
const originalLocation = process.env.GOOGLE_CLOUD_LOCATION;

beforeEach(() => {
  resetFirebaseMocks();
  delete process.env.MUNSHI_MOCK_AI;
  delete process.env.GOOGLE_CLOUD_LOCATION;
});

afterEach(() => {
  if (originalMockFlag === undefined) delete process.env.MUNSHI_MOCK_AI;
  else process.env.MUNSHI_MOCK_AI = originalMockFlag;
  if (originalLocation === undefined) delete process.env.GOOGLE_CLOUD_LOCATION;
  else process.env.GOOGLE_CLOUD_LOCATION = originalLocation;
});

function createScriptedAi(
  turns: Array<{
    text?: string;
    functionCalls?: Array<{ name: string; args?: Record<string, unknown> }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  }>,
  capturedConfigs?: Array<Record<string, unknown>>
): GoogleGenAI {
  let idx = 0;
  return {
    models: {
      generateContent: async (req: { config?: Record<string, unknown> }) => {
        if (capturedConfigs && req?.config) capturedConfigs.push(req.config);
        const current = turns[Math.min(idx++, turns.length - 1)];
        return {
          text: current.text ?? "",
          functionCalls: current.functionCalls,
          usageMetadata: current.usageMetadata,
          candidates: [
            {
              content: {
                role: "model",
                parts: current.functionCalls
                  ? current.functionCalls.map((fc) => ({ functionCall: fc }))
                  : [{ text: current.text ?? "" }],
              },
            },
          ],
        };
      },
    },
  } as unknown as GoogleGenAI;
}

describe("runMunshiAgent (deterministic mocked Vertex AI)", () => {
  it("disambiguates 2 Ahmeds without writing and preserves markdown-stripped reply", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    const ai = createScriptedAi([
      { functionCalls: [{ name: "find_customer", args: { name: "Ahmed" } }] },
      { text: "Do Ahmed hain: **Ahmed Doodh Wala** aur **Ahmed Tailor**. Kaun se?" },
    ]);

    const res = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s1",
      language: "roman",
      text: "Ahmed ne 500 ka doodh udhaar liya",
      aiClient: ai,
    });

    assert.equal(res.disambiguation?.length, 2);
    assert.ok(!res.reply.includes("**"));
    assert.equal(res.actions.length, 0);
  });

  it("suggests creating a new customer when find_customer returns 0 matches", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    const ai = createScriptedAi([
      { functionCalls: [{ name: "find_customer", args: { name: "Nadeem Painter" } }] },
      { text: "Nadeem Painter khate mein nahi hain. Kya naya gahak add kar doon?" },
    ]);

    const res = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s2",
      language: "roman",
      text: "Nadeem Painter ne 400 udhaar liya",
      aiClient: ai,
    });

    assert.equal(res.createCustomerSuggestion?.name, "Nadeem Painter");
  });

  it("executes all write, read, reminder, undo, and unknown-tool error paths in tool loop", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    const ali = (await findCustomer("shop-a", "Ali Kiryana"))[0];

    const ai = createScriptedAi([
      {
        functionCalls: [
          { name: "create_customer", args: { name: "Bilal Tailor", phone: "03005556666" } },
          { name: "record_payment", args: { customerId: ali.customerId, amount: 300 } },
          { name: "add_credit", args: { customerId: ali.customerId, amount: 200, item: "Aata" } },
          { name: "get_balance", args: { customerId: ali.customerId } },
          { name: "list_dues", args: { sortBy: "amount", limit: 5 } },
          { name: "draft_reminder", args: { customerId: ali.customerId, tone: "polite" } },
          { name: "undo_last", args: {} },
          { name: "nonexistent_tool", args: {} },
          { name: "add_credit", args: { customerId: ali.customerId, amount: -50 } },
        ],
      },
      {
        text: "[Heard: Ali ne 300 wapas diye aur 200 ka aata liya]\nSab entries update kar di hain.",
      },
    ]);

    const res = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s3",
      language: "roman",
      audio: { base64: Buffer.from("fake-audio").toString("base64"), mimeType: "audio/webm" },
      aiClient: ai,
    });

    assert.equal(res.transcript, "Ali ne 300 wapas diye aur 200 ka aata liya");
    assert.equal(res.reply, "Sab entries update kar di hain.");
    assert.ok(res.actions.some((a) => a.tool === "create_customer"));
    assert.ok(res.actions.some((a) => a.tool === "record_payment"));
    assert.ok(res.actions.some((a) => a.tool === "add_credit"));
    assert.ok(res.actions.some((a) => a.tool === "get_balance"));
    assert.ok(res.actions.some((a) => a.tool === "list_dues"));
    assert.ok(res.actions.some((a) => a.tool === "draft_reminder"));
    assert.ok(res.actions.some((a) => a.tool === "undo_last"));
    assert.ok(res.reminder?.waLink.startsWith("https://wa.me/"));
    assert.equal(res.updatedCustomers, undefined);
    assert.ok(res.affectedCustomers && res.affectedCustomers.length === 2);
    assert.deepEqual(res.summaryDelta, {
      balanceDelta: -300,
      todayVasooliDelta: 300,
      todayCreditDelta: 0,
    });
  });

  it("throws when neither audio nor text is provided", async () => {
    const ai = createScriptedAi([{ text: "hi" }]);
    await assert.rejects(() =>
      runMunshiAgent({ shopId: "shop-a", sessionId: "s4", language: "roman", aiClient: ai })
    );
  });

  it("extracts valid rows from register photo JSON and handles malformed JSON cleanly", async () => {
    const goodAi = createScriptedAi([
      {
        text: JSON.stringify({
          rows: [
            { customerName: "Ahmed Bhai", type: "credit", amount: 500, item: "Doodh" },
            { customerName: "Ali", type: "payment", amount: 300 },
            { customerName: "", type: "credit", amount: 100 }, // filtered
            { customerName: "Invalid", type: "credit", amount: -10 }, // filtered
          ],
        }),
      },
    ]);
    const ok = await extractLedgerFromImage({
      base64: "abc",
      mimeType: "image/jpeg",
      language: "roman",
      aiClient: goodAi,
    });
    assert.equal(ok.rows.length, 2);
    assert.ok(ok.reply.includes("2 entries"));

    const badAi = createScriptedAi([{ text: "not valid json" }]);
    const bad = await extractLedgerFromImage({
      base64: "abc",
      mimeType: "image/jpeg",
      language: "urdu",
      aiClient: badAi,
    });
    assert.equal(bad.rows.length, 0);
    assert.ok(bad.reply.includes("تصویر"));
  });

  it("supports deterministic MUNSHI_MOCK_AI mode for hermetic Playwright E2E CI", async () => {
    process.env.MUNSHI_MOCK_AI = "true";
    await seedDemoDukaan("shop-a", "Aun");

    const ambig = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "m1",
      language: "roman",
      text: "Ahmed ne 500 ka doodh liya",
    });
    assert.equal(ambig.disambiguation?.length, 2);

    const multi = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "m1",
      language: "roman",
      text: "Ali ne 300 wapas diye aur 200 ka aata le gaya",
    });
    assert.equal(multi.actions.length, 2);

    const undone = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "m1",
      language: "roman",
      text: "Galti ho gayi undo karo",
    });
    assert.equal(undone.actions[0]?.tool, "undo_last");

    const vision = await extractLedgerFromImage({
      base64: "abc",
      mimeType: "image/png",
      language: "roman",
    });
    assert.equal(vision.rows.length, 2);
  });

  it("enforces maxOutputTokens and accumulates token usage across multi-step tool calls", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    const configs: Array<Record<string, unknown>> = [];
    const ai = createScriptedAi(
      [
        {
          functionCalls: [{ name: "find_customer", args: { name: "Ahmed" } }],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 },
        },
        {
          text: "Do Ahmed hain.",
          usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 20, totalTokenCount: 200 },
        },
      ],
      configs
    );

    const res = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s-usage",
      language: "roman",
      text: "Ahmed ka hisaab",
      aiClient: ai,
    });

    assert.equal(configs.length, 2);
    assert.equal(configs[0].maxOutputTokens, AGENT_MAX_OUTPUT_TOKENS);
    assert.equal(AGENT_MAX_OUTPUT_TOKENS, 320);
    assert.deepEqual(configs[0].thinkingConfig, { thinkingLevel: ThinkingLevel.LOW });
    assert.equal(
      (configs[0].thinkingConfig as Record<string, unknown> | undefined)?.thinkingBudget,
      undefined
    );
    assert.ok(configs[0].abortSignal instanceof AbortSignal);
    assert.deepEqual(res.usage, {
      promptTokens: 300,
      outputTokens: 50,
      totalTokens: 350,
      modelCalls: 2,
    });

    const visionConfigs: Array<Record<string, unknown>> = [];
    const visionAi = createScriptedAi(
      [
        {
          text: JSON.stringify({ rows: [{ customerName: "Ali", type: "credit", amount: 100 }] }),
          usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 60, totalTokenCount: 460 },
        },
      ],
      visionConfigs
    );
    const extracted = await extractLedgerFromImage({
      base64: "abc",
      mimeType: "image/jpeg",
      language: "roman",
      aiClient: visionAi,
    });
    assert.equal(visionConfigs[0].maxOutputTokens, 2048);
    assert.deepEqual(visionConfigs[0].thinkingConfig, { thinkingLevel: ThinkingLevel.LOW });
    assert.ok(visionConfigs[0].abortSignal instanceof AbortSignal);
    assert.deepEqual(extracted.usage, {
      promptTokens: 400,
      outputTokens: 60,
      totalTokens: 460,
      modelCalls: 1,
    });
  });

  it("retries transient 429/503 Vertex AI errors and recovers on attempt 2 without retrying 400/403", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    let agentAttempts = 0;
    const sleepCalls: number[] = [];
    const retryableAgentAi = {
      models: {
        generateContent: async () => {
          agentAttempts++;
          if (agentAttempts === 1) {
            const err = new Error("429 RESOURCE_EXHAUSTED: rate limit exceeded") as Error & {
              status?: number;
            };
            err.status = 429;
            throw err;
          }
          return {
            text: "Aap ka khata theek hai.",
            candidates: [{ content: { role: "model", parts: [{ text: "Aap ka khata theek hai." }] } }],
          };
        },
      },
    } as unknown as GoogleGenAI;

    const agentRes = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s-retry",
      language: "roman",
      text: "Salam",
      aiClient: retryableAgentAi,
      retryConfig: {
        baseDelaysMs: [250, 750],
        jitterFactor: 0,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
    });
    assert.equal(agentAttempts, 2);
    assert.deepEqual(sleepCalls, [250]);
    assert.equal(agentRes.reply, "Aap ka khata theek hai.");

    let visionAttempts = 0;
    const retryableVisionAi = {
      models: {
        generateContent: async () => {
          visionAttempts++;
          if (visionAttempts === 1) {
            const err = new Error("503 UNAVAILABLE: backend overloaded") as Error & {
              status?: number;
            };
            err.status = 503;
            throw err;
          }
          return {
            text: JSON.stringify({ rows: [{ customerName: "Ali", type: "credit", amount: 250 }] }),
          };
        },
      },
    } as unknown as GoogleGenAI;

    const visionRes = await extractLedgerFromImage({
      base64: "abc",
      mimeType: "image/jpeg",
      language: "roman",
      aiClient: retryableVisionAi,
      retryConfig: { baseDelaysMs: [0, 0], jitterFactor: 0, sleep: async () => {} },
    });
    assert.equal(visionAttempts, 2);
    assert.equal(visionRes.rows.length, 1);

    let badReqAttempts = 0;
    const badReqAi = {
      models: {
        generateContent: async () => {
          badReqAttempts++;
          const err = new Error("400 INVALID_ARGUMENT: bad payload") as Error & {
            status?: number;
          };
          err.status = 400;
          throw err;
        },
      },
    } as unknown as GoogleGenAI;

    await assert.rejects(() =>
      runMunshiAgent({
        shopId: "shop-a",
        sessionId: "s-400",
        language: "roman",
        text: "Test",
        aiClient: badReqAi,
        retryConfig: { baseDelaysMs: [0, 0], jitterFactor: 0, sleep: async () => {} },
      })
    );
    assert.equal(badReqAttempts, 1);
  });

  it("partial-commit safety: returns deterministic Urdu + Roman confirmation if post-write LLM step throws 429 or timeout", async () => {
    await seedDemoDukaan("shop-a", "Aun");
    const ali = (await findCustomer("shop-a", "Ali Kiryana"))[0];
    const initialBalance = ali.balance;

    let stepCalls = 0;
    const postWrite429Ai = {
      models: {
        generateContent: async () => {
          stepCalls++;
          if (stepCalls === 1) {
            return {
              text: "",
              functionCalls: [
                { name: "add_credit", args: { customerId: ali.customerId, amount: 500, item: "Doodh" } },
                { name: "get_balance", args: { customerId: ali.customerId } },
              ],
              candidates: [
                {
                  content: {
                    role: "model",
                    parts: [
                      {
                        functionCall: {
                          name: "add_credit",
                          args: { customerId: ali.customerId, amount: 500, item: "Doodh" },
                        },
                      },
                      {
                        functionCall: {
                          name: "get_balance",
                          args: { customerId: ali.customerId },
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          const err = new Error("429 RESOURCE_EXHAUSTED") as Error & { status?: number };
          err.status = 429;
          throw err;
        },
      },
    } as unknown as GoogleGenAI;

    const res429 = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s-partial-429",
      language: "roman",
      text: "Ali ke 500 doodh udhaar likh do aur hisaab batao",
      aiClient: postWrite429Ai,
      retryConfig: { maxAttempts: 2, baseDelaysMs: [0], jitterFactor: 0, sleep: async () => {} },
    });

    assert.equal(res429.actions.length, 2);
    assert.equal(res429.actions[0].tool, "add_credit");
    assert.equal(res429.actions[0].amount, 500);
    assert.ok(res429.replyRoman?.includes("Ali Kiryana"));
    assert.ok(res429.replyRoman?.includes("500"));
    assert.ok(res429.replyRoman?.includes((initialBalance + 500).toLocaleString("en-PK")));
    assert.ok(res429.replyUrdu?.includes("ادھار"));
    assert.ok(res429.replyUrdu?.includes((initialBalance + 500).toLocaleString("en-PK")));
    assert.equal(res429.reply, res429.replyRoman);
    assert.equal(res429.updatedCustomers, undefined);
    assert.equal(res429.affectedCustomers?.length, 1);
    assert.equal(res429.affectedCustomers?.[0].balance, initialBalance + 500);
    assert.deepEqual(res429.summaryDelta, {
      balanceDelta: 500,
      todayVasooliDelta: 0,
      todayCreditDelta: 500,
    });

    const after429 = (await findCustomer("shop-a", "Ali Kiryana"))[0];
    assert.equal(after429.balance, initialBalance + 500);

    let timeoutStepCalls = 0;
    const postWriteTimeoutAi = {
      models: {
        generateContent: async () => {
          timeoutStepCalls++;
          if (timeoutStepCalls === 1) {
            return {
              text: "",
              functionCalls: [
                { name: "record_payment", args: { customerId: ali.customerId, amount: 200 } },
                { name: "get_balance", args: { customerId: ali.customerId } },
              ],
              candidates: [
                {
                  content: {
                    role: "model",
                    parts: [
                      {
                        functionCall: {
                          name: "record_payment",
                          args: { customerId: ali.customerId, amount: 200 },
                        },
                      },
                      {
                        functionCall: {
                          name: "get_balance",
                          args: { customerId: ali.customerId },
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          const timeoutErr = new Error("The operation timed out");
          timeoutErr.name = "TimeoutError";
          throw timeoutErr;
        },
      },
    } as unknown as GoogleGenAI;

    const resTimeout = await runMunshiAgent({
      shopId: "shop-a",
      sessionId: "s-partial-timeout",
      language: "urdu",
      text: "علی نے 200 واپس دیے اور حساب بتائیں",
      aiClient: postWriteTimeoutAi,
      retryConfig: { maxAttempts: 2, baseDelaysMs: [0], jitterFactor: 0, sleep: async () => {} },
    });

    assert.equal(resTimeout.actions.length, 2);
    assert.equal(resTimeout.actions[0].tool, "record_payment");
    assert.equal(resTimeout.reply, resTimeout.replyUrdu);
    assert.ok(resTimeout.replyUrdu?.includes("200"));
    assert.ok(resTimeout.replyRoman?.includes("wapas"));
    assert.deepEqual(resTimeout.summaryDelta, {
      balanceDelta: -200,
      todayVasooliDelta: 200,
      todayCreditDelta: 0,
    });

    const afterTimeout = (await findCustomer("shop-a", "Ali Kiryana"))[0];
    assert.equal(afterTimeout.balance, initialBalance + 300);
  });

  it("CP-05: injects compact roster (<=100 customers), skips Step 2 LLM call on clean write, and returns delta payload", async () => {
    await seedDemoDukaan("shop-cp05", "Aun");
    const ali = (await findCustomer("shop-cp05", "Ali Kiryana"))[0];
    const capturedRequests: Array<{ contents: unknown; config: Record<string, unknown> }> = [];
    let llmCalls = 0;

    const singleHopAi = {
      models: {
        generateContent: async (req: { contents: unknown; config: Record<string, unknown> }) => {
          llmCalls++;
          capturedRequests.push({
            contents: structuredClone(req.contents),
            config: req.config,
          });
          if (llmCalls === 1) {
            return {
              text: "",
              functionCalls: [
                { name: "record_payment", args: { customerId: ali.customerId, amount: 300 } },
                { name: "add_credit", args: { customerId: ali.customerId, amount: 200, item: "Aata" } },
              ],
              usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 40, totalTokenCount: 260 },
              candidates: [
                {
                  content: {
                    role: "model",
                    parts: [
                      {
                        functionCall: {
                          name: "record_payment",
                          args: { customerId: ali.customerId, amount: 300 },
                        },
                      },
                      {
                        functionCall: {
                          name: "add_credit",
                          args: { customerId: ali.customerId, amount: 200, item: "Aata" },
                        },
                      },
                    ],
                  },
                },
              ],
            };
          }
          throw new Error("Step 2 LLM call should have been skipped for clean write turn!");
        },
      },
    } as unknown as GoogleGenAI;

    const res = await runMunshiAgent({
      shopId: "shop-cp05",
      sessionId: "s-cp05",
      language: "roman",
      text: "Ali ne 300 wapas diye aur 200 ka aata le gaya",
      aiClient: singleHopAi,
    });

    // Only 1 LLM call executed — Step 2 completely eliminated!
    assert.equal(llmCalls, 1);
    assert.equal(res.usage?.modelCalls, 1);
    // Compact roster injected in user turn & system instruction mentions roster
    const userParts = (capturedRequests[0].contents as Array<{ parts: Array<{ text?: string }> }>)[0].parts;
    const rosterText = userParts.find((p) => p.text?.includes("Shop Customers Roster"))?.text || "";
    assert.ok(rosterText.includes(`${ali.customerId}|Ali Kiryana|Rs ${ali.balance}`));
    assert.ok(String(capturedRequests[0].config.systemInstruction).includes("Shop Customers Roster"));
    // Deterministic Urdu + Roman reply + delta payload (no full updatedCustomers scan)
    assert.equal(res.updatedCustomers, undefined);
    assert.equal(res.affectedCustomers?.length, 1);
    assert.equal(res.affectedCustomers?.[0].id, ali.customerId);
    assert.equal(res.affectedCustomers?.[0].balance, ali.balance - 100);
    assert.deepEqual(res.summaryDelta, {
      balanceDelta: -100,
      todayVasooliDelta: 300,
      todayCreditDelta: 200,
    });
    assert.ok(res.replyRoman?.includes("300"));
    assert.ok(res.replyRoman?.includes("200"));
    assert.ok(res.replyUrdu?.includes("واپس"));
    assert.ok(res.replyUrdu?.includes("ادھار"));
  });

  it("CP-05: strips inlineData audio before Step 1+ so voice audio is uploaded at most once", async () => {
    await seedDemoDukaan("shop-audio", "Aun");
    const stepContentsSnapshots: Array<Array<{ role: string; parts: Array<Record<string, unknown>> }>> = [];
    let step = 0;

    const twoStepAudioAi = {
      models: {
        generateContent: async (req: {
          contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
        }) => {
          step++;
          stepContentsSnapshots.push(structuredClone(req.contents));
          if (step === 1) {
            return {
              text: "[Heard: Ahmed ne 500 ka doodh liya]",
              functionCalls: [{ name: "find_customer", args: { name: "Ahmed" } }],
              candidates: [
                {
                  content: {
                    role: "model",
                    parts: [{ functionCall: { name: "find_customer", args: { name: "Ahmed" } } }],
                  },
                },
              ],
            };
          }
          return {
            text: "Do Ahmed hain: Ahmed Doodh Wala aur Ahmed Tailor. Kis ke khate mein likhoon?",
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    { text: "Do Ahmed hain: Ahmed Doodh Wala aur Ahmed Tailor. Kis ke khate mein likhoon?" },
                  ],
                },
              },
            ],
          };
        },
      },
    } as unknown as GoogleGenAI;

    const res = await runMunshiAgent({
      shopId: "shop-audio",
      sessionId: "s-audio-1x",
      language: "roman",
      audio: { base64: Buffer.from("fake-opus-bytes").toString("base64"), mimeType: "audio/webm" },
      aiClient: twoStepAudioAi,
    });

    assert.equal(step, 2);
    // Step 0 has inlineData audio
    const step0HasAudio = stepContentsSnapshots[0].some((c) =>
      c.parts.some((p) => "inlineData" in p && Boolean(p.inlineData))
    );
    assert.equal(step0HasAudio, true);
    // Step 1 has ZERO inlineData audio (replaced by text placeholder)
    const step1HasAudio = stepContentsSnapshots[1].some((c) =>
      c.parts.some((p) => "inlineData" in p && Boolean(p.inlineData))
    );
    assert.equal(step1HasAudio, false);
    const step1HasPlaceholder = stepContentsSnapshots[1].some((c) =>
      c.parts.some((p) => typeof p.text === "string" && p.text.includes("Step 0"))
    );
    assert.equal(step1HasPlaceholder, true);
    assert.equal(res.transcript, "Ahmed ne 500 ka doodh liya");
    assert.equal(res.disambiguation?.length, 2);
  });

  it("CP-08: trims session history to 6 turns & 300 chars/turn and ignores sessions older than 15 minutes", async () => {
    await seedDemoDukaan("shop-sess", "Aun");
    const db = getAdminDb();
    const longText = "x".repeat(500);
    const manyTurns = Array.from({ length: 12 }, (_, idx) => ({
      role: idx % 2 === 0 ? "user" : "model",
      text: `turn-${idx}-${longText}`,
    }));

    // Fresh session (<15 min old): capped to 6 turns and 300 chars each
    await db
      .collection("shops")
      .doc("shop-sess")
      .collection("sessions")
      .doc("fresh-sess")
      .set({
        turns: manyTurns,
        updatedAt: new Date().toISOString(),
      });

    let capturedFreshContents: Array<{ role: string; parts: Array<{ text?: string }> }> = [];
    const inspectAi = {
      models: {
        generateContent: async (req: {
          contents: Array<{ role: string; parts: Array<{ text?: string }> }>;
        }) => {
          capturedFreshContents = structuredClone(req.contents);
          return {
            text: "Ji theek hai.",
            candidates: [{ content: { role: "model", parts: [{ text: "Ji theek hai." }] } }],
          };
        },
      },
    } as unknown as GoogleGenAI;

    await runMunshiAgent({
      shopId: "shop-sess",
      sessionId: "fresh-sess",
      language: "roman",
      text: "Salam",
      aiClient: inspectAi,
    });

    // 6 history turns + 1 current user turn = 7
    assert.equal(capturedFreshContents.length, MAX_SESSION_TURNS_LOADED + 1);
    const historySlice = capturedFreshContents.slice(0, MAX_SESSION_TURNS_LOADED);
    assert.ok(historySlice[0].parts[0].text?.startsWith("turn-6-"));
    for (const h of historySlice) {
      assert.ok((h.parts[0].text?.length ?? 0) <= MAX_SESSION_TURN_CHARS);
    }

    // Expired session (>15 min old): completely ignored (0 history turns)
    await db
      .collection("shops")
      .doc("shop-sess")
      .collection("sessions")
      .doc("stale-sess")
      .set({
        turns: manyTurns,
        updatedAt: new Date(Date.now() - SESSION_TTL_MS - 60_000).toISOString(),
      });

    let capturedStaleContents: Array<{ role: string; parts: Array<{ text?: string }> }> = [];
    const inspectStaleAi = {
      models: {
        generateContent: async (req: {
          contents: Array<{ role: string; parts: Array<{ text?: string }> }>;
        }) => {
          capturedStaleContents = structuredClone(req.contents);
          return {
            text: "Salam!",
            candidates: [{ content: { role: "model", parts: [{ text: "Salam!" }] } }],
          };
        },
      },
    } as unknown as GoogleGenAI;

    await runMunshiAgent({
      shopId: "shop-sess",
      sessionId: "stale-sess",
      language: "roman",
      text: "Salam",
      aiClient: inspectStaleAi,
    });

    // Only current user turn (0 stale history turns loaded)
    assert.equal(capturedStaleContents.length, 1);
  });

  it("CP-08: caches Vertex AI clients by location and fails over once from regional endpoint to global on 429/503", async () => {
    await seedDemoDukaan("shop-region", "Aun");
    process.env.GOOGLE_CLOUD_PROJECT = "khata-test-proj";
    const regionalA = getVertexAI("asia-south1");
    const regionalB = getVertexAI("asia-south1");
    const globalClient = getVertexAI("global");
    assert.strictEqual(regionalA, regionalB);
    assert.notStrictEqual(regionalA, globalClient);

    process.env.GOOGLE_CLOUD_LOCATION = "asia-south1";
    let primaryCalls = 0;
    let fallbackCalls = 0;

    const failingRegionalAi = {
      models: {
        generateContent: async () => {
          primaryCalls++;
          const err = new Error("503 UNAVAILABLE in asia-south1") as Error & { status?: number };
          err.status = 503;
          throw err;
        },
      },
    } as unknown as GoogleGenAI;

    const healthyGlobalAi = {
      models: {
        generateContent: async () => {
          fallbackCalls++;
          return {
            text: "Global endpoint se jawab aa gaya.",
            candidates: [
              { content: { role: "model", parts: [{ text: "Global endpoint se jawab aa gaya." }] } },
            ],
          };
        },
      },
    } as unknown as GoogleGenAI;

    const res = await runMunshiAgent({
      shopId: "shop-region",
      sessionId: "s-failover",
      language: "roman",
      text: "Salam",
      aiClient: failingRegionalAi,
      fallbackAiClient: healthyGlobalAi,
      retryConfig: { maxAttempts: 2, baseDelaysMs: [0], jitterFactor: 0, sleep: async () => {} },
    });

    assert.equal(primaryCalls, 2);
    assert.equal(fallbackCalls, 1);
    assert.equal(res.reply, "Global endpoint se jawab aa gaya.");
  });
});
