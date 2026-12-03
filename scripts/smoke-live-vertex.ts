/**
 * Live Vertex AI (gemini-3.8-flash @ global) + Firestore E2E smoke test.
 * Runs in nightly/manual CI against an ephemeral __smoke_test_* shop and cleans up in finally.
 */
import assert from "node:assert/strict";
import { getAdminDb } from "../src/lib/firebase-admin";
import { listCustomersWithSummary, seedDemoDukaan } from "../src/lib/ledger-service";
import { runMunshiAgent } from "../src/lib/munshi-agent";

const testShopId = `__smoke_test_${Date.now()}`;

async function cleanup() {
  const db = getAdminDb();
  const shopRef = db.collection("shops").doc(testShopId);
  for (const colName of ["customers", "transactions", "sessions"]) {
    const snap = await shopRef.collection(colName).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  await shopRef.delete();
}

try {
  console.log("[smoke] 1/5 Seeding ephemeral demo shop...");
  const seeded = await seedDemoDukaan(testShopId, "CI Smoke Owner");
  assert.equal(seeded.seeded, true);
  assert.equal(seeded.customersCount, 6);

  console.log("[smoke] 2/5 Verifying 2-Ahmed ambiguity disambiguation...");
  const ambig = await runMunshiAgent({
    shopId: testShopId,
    sessionId: "smoke-1",
    language: "roman",
    text: "Ahmed ne 500 ka doodh udhaar liya",
  });
  assert.equal(ambig.disambiguation?.length, 2, "Expected 2 Ahmed options");
  assert.equal(
    ambig.actions.filter((a) => a.tool === "add_credit").length,
    0,
    "Must not guess when customer is ambiguous"
  );

  console.log("[smoke] 3/5 Verifying multi-action payment + credit turn...");
  const multi = await runMunshiAgent({
    shopId: testShopId,
    sessionId: "smoke-2",
    language: "roman",
    text: "Ali ne 300 wapas diye aur 200 ka aata le gaya",
  });
  assert.ok(multi.actions.some((a) => a.tool === "record_payment" && a.amount === 300));
  assert.ok(multi.actions.some((a) => a.tool === "add_credit" && a.amount === 200));

  const afterMulti = await listCustomersWithSummary(testShopId);
  const ali = afterMulti.customers.find((c) => c.name.includes("Ali"));
  assert.equal(ali?.balance, 3100);

  console.log("[smoke] 4/5 Verifying undo_last...");
  const undo = await runMunshiAgent({
    shopId: testShopId,
    sessionId: "smoke-2",
    language: "roman",
    text: "Galti ho gayi, aakhri entry wapas karo",
  });
  assert.ok(undo.actions.some((a) => a.tool === "undo_last"));

  console.log("[smoke] 5/5 Verifying list_dues ranking...");
  const dues = await runMunshiAgent({
    shopId: testShopId,
    sessionId: "smoke-3",
    language: "roman",
    text: "Sab se zyada kis ne dene hain?",
  });
  assert.ok(dues.actions.some((a) => a.tool === "list_dues"));

  console.log("[smoke] ALL LIVE VERTEX AI + FIRESTORE CHECKS PASSED!");
} finally {
  console.log("[smoke] Cleaning up ephemeral shop...");
  await cleanup();
}
