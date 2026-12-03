import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "bun:test";
import type { GoogleGenAI } from "@google/genai";
import { installFirebaseAdminMock, resetFirebaseMocks } from "../../test/mock-firebase.ts";

installFirebaseAdminMock();

const { seedDemoDukaan, findCustomer } = await import("../ledger-service.ts");
const { AGENT_MAX_OUTPUT_TOKENS, extractLedgerFromImage, runMunshiAgent } = await import(
  "../munshi-agent.ts"
);

const originalMockFlag = process.env.MUNSHI_MOCK_AI;

beforeEach(() => {
  resetFirebaseMocks();
  delete process.env.MUNSHI_MOCK_AI;
});

afterEach(() => {
  if (originalMockFlag === undefined) delete process.env.MUNSHI_MOCK_AI;
  else process.env.MUNSHI_MOCK_AI = originalMockFlag;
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
    assert.ok(res.updatedCustomers && res.updatedCustomers.length === 7);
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
    assert.deepEqual(extracted.usage, {
      promptTokens: 400,
      outputTokens: 60,
      totalTokens: 460,
      modelCalls: 1,
    });
  });
});
