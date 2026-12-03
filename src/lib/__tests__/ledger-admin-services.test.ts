import assert from "node:assert/strict";
import { beforeEach, describe, it } from "bun:test";
import { fakeDb, installFirebaseAdminMock, resetFirebaseMocks } from "../../test/mock-firebase.ts";

installFirebaseAdminMock();

const {
  addCredit,
  createCustomer,
  draftReminder,
  ensureShopProfile,
  findCustomer,
  getCustomerBalance,
  getCustomerDetail,
  importLedgerRows,
  listCustomersWithSummary,
  listDues,
  recordPayment,
  seedDemoDukaan,
  undoLastTransaction,
  updateCustomerPhone,
} = await import("../ledger-service.ts");

const {
  getAdminOverview,
  listAdminAuditLogs,
  listAdminShops,
  recordAdminAction,
  recordAgentTelemetry,
  updateShopStatus,
} = await import("../admin-service.ts");

beforeEach(() => {
  resetFirebaseMocks();
});

describe("ledger-service transactional CRUD & per-shop isolation", () => {
  it("creates shop profile, creates customers, updates phone, and enforces validation", async () => {
    const profile = await ensureShopProfile("shop-a", "Aun");
    assert.equal(profile.name, "Bismillah Kiryana");
    const same = await ensureShopProfile("shop-a", "Other");
    assert.equal(same.ownerName, "Aun");

    await assert.rejects(() => createCustomer("shop-a", "   "));
    const ahmed = await createCustomer("shop-a", "Ahmed Bhai", "03001234567");
    assert.equal(ahmed.phone, "+923001234567");
    assert.equal(ahmed.balance, 0);

    const updated = await updateCustomerPhone("shop-a", ahmed.id, "03219876543");
    assert.equal(updated.phone, "+923219876543");

    await assert.rejects(() => updateCustomerPhone("shop-a", ahmed.id, "12"));
    await assert.rejects(() => updateCustomerPhone("shop-b", ahmed.id, "03001112222"));
  });

  it("handles addCredit, recordPayment, getCustomerBalance, undoLastTransaction, and cross-shop isolation", async () => {
    const c = await createCustomer("shop-a", "Ali Kiryana", "03331112222");

    const r1 = await addCredit("shop-a", {
      customerId: c.id,
      amount: 500,
      item: "Doodh",
      source: "voice",
      rawInput: "Ali ne 500 ka doodh udhaar liya",
    });
    assert.equal(r1.customer.balance, 500);

    const r2 = await recordPayment("shop-a", {
      customerId: c.id,
      amount: 200,
      note: "cash",
      source: "text",
      rawInput: "Ali ne 200 diye",
    });
    assert.equal(r2.customer.balance, 300);

    // Cross-shop isolation: Shop B cannot read or mutate Shop A's customer
    assert.equal(await getCustomerDetail("shop-b", c.id), null);
    await assert.rejects(() =>
      addCredit("shop-b", {
        customerId: c.id,
        amount: 100,
        source: "text",
        rawInput: "hack",
      })
    );
    await assert.rejects(() => getCustomerBalance("shop-b", c.id));
    await assert.rejects(() => draftReminder("shop-b", c.id, "polite"));

    // Balance + last 5 active txs
    const bal = await getCustomerBalance("shop-a", c.id);
    assert.equal(bal.balance, 300);
    assert.equal(bal.recentTransactions.length, 2);

    // Undo reverses the 200 payment -> balance back to 500
    const undo1 = await undoLastTransaction("shop-a");
    assert.equal(undo1.undone, true);
    if (undo1.undone) {
      assert.equal(undo1.reversedType, "payment");
      assert.equal(undo1.newBalance, 500);
    }

    // Undo again reverses the 500 credit -> balance back to 0
    const undo2 = await undoLastTransaction("shop-a");
    assert.equal(undo2.undone, true);
    if (undo2.undone) {
      assert.equal(undo2.reversedType, "credit");
      assert.equal(undo2.newBalance, 0);
    }

    // Third undo finds nothing left
    const undo3 = await undoLastTransaction("shop-a");
    assert.equal(undo3.undone, false);
  });

  it("seeds demo dukaan idempotently, ranks dues, drafts reminders, and imports photo rows", async () => {
    const first = await seedDemoDukaan("shop-a", "Aun");
    assert.equal(first.seeded, true);
    assert.equal(first.customersCount, 6);

    const second = await seedDemoDukaan("shop-a", "Aun");
    assert.equal(second.seeded, false);

    const ahmedMatches = await findCustomer("shop-a", "Ahmed");
    assert.equal(ahmedMatches.length, 2);

    const summary = await listCustomersWithSummary("shop-a");
    assert.equal(summary.owedCount, 5); // Usman Baker is Cleared (0)
    assert.ok(summary.totalBaqi > 0);

    const duesAmt = await listDues("shop-a", { sortBy: "amount", limit: 3 });
    assert.equal(duesAmt.customers.length, 3);
    assert.ok(duesAmt.customers[0].balance >= duesAmt.customers[1].balance);

    const duesOld = await listDues("shop-a", { sortBy: "oldest", minAmount: 500 });
    assert.ok(duesOld.customers.length >= 1);

    const reminder = await draftReminder("shop-a", ahmedMatches[0].customerId, "firm");
    assert.ok(reminder.waLink.startsWith("https://wa.me/92"));
    assert.equal(reminder.tone, "firm");

    // Photo import matches existing Ali Kiryana and creates a brand new customer
    await assert.rejects(() => importLedgerRows("shop-a", []));
    const imported = await importLedgerRows("shop-a", [
      { customerName: "Ali Kiryana", type: "credit", amount: 400, item: "Chai" },
      { customerName: "Kamran Electrician", type: "payment", amount: 250, item: "Advance" },
    ]);
    assert.equal(imported.importedCount, 2);
    const kamran = await findCustomer("shop-a", "Kamran Electrician");
    assert.equal(kamran.length, 1);
    assert.equal(kamran[0].balance, -250);
  });
});

describe("admin-service telemetry, rollups, shop suspension & audit logs", () => {
  it("records daily rollups and audit logs, summarizes overview, filters shops & suspends shop", async () => {
    await ensureShopProfile("shop-a", "Owner A");
    await ensureShopProfile("shop-b", "Owner B");

    await recordAgentTelemetry(
      {
        shopId: "shop-a",
        kind: "agent_call",
        source: "voice",
        latencyMs: 620,
        status: "ok",
        actions: [
          { tool: "add_credit", summary: "+500", amount: 500, type: "credit" },
          { tool: "record_payment", summary: "-300", amount: 300, type: "payment" },
          { tool: "undo_last", summary: "Undo", amount: 200 },
          { tool: "draft_reminder", summary: "WA" },
        ],
        usage: { promptTokens: 200, outputTokens: 50, totalTokens: 250, modelCalls: 2 },
      },
      fakeDb.asFirestore()
    );

    await recordAgentTelemetry(
      {
        shopId: "shop-b",
        kind: "photo_import",
        source: "photo",
        latencyMs: 900,
        status: "error",
        errorCode: "VISION_TIMEOUT",
      },
      fakeDb.asFirestore()
    );

    const overview = await getAdminOverview(7, fakeDb.asFirestore());
    assert.equal(overview.totalShops, 2);
    assert.equal(overview.totals.agentRequestsTotal, 2);
    assert.equal(overview.totals.agentRequestsFailed, 1);
    assert.equal(overview.totals.successRatePct, 50);
    assert.equal(overview.totals.voiceRequests, 1);
    assert.equal(overview.totals.photoImports, 1);
    assert.equal(overview.totals.creditsRecordedPKR, 500);
    assert.equal(overview.totals.paymentsRecordedPKR, 300);
    assert.equal(overview.totals.undoCount, 1);
    assert.equal(overview.totals.remindersDraftedCount, 1);
    assert.equal(overview.totals.totalTokens, 250);
    assert.equal(overview.totals.rateLimitedRequests, 0);
    assert.equal(overview.daily.length, 7);

    const allShops = await listAdminShops({}, fakeDb.asFirestore());
    assert.equal(allShops.total, 2);

    const filtered = await listAdminShops({ search: "Owner B" }, fakeDb.asFirestore());
    assert.equal(filtered.total, 1);
    assert.equal(filtered.shops[0].shopId, "shop-b");

    const suspended = await updateShopStatus(
      { shopId: "shop-b", status: "suspended", actorUid: "admin-1" },
      fakeDb.asFirestore()
    );
    assert.equal(suspended.status, "suspended");
    await assert.rejects(() =>
      updateShopStatus(
        { shopId: "missing-shop", status: "suspended", actorUid: "admin-1" },
        fakeDb.asFirestore()
      )
    );

    await recordAdminAction(
      { actorUid: "admin-1", targetShopId: "shop-a", action: "manual_review" },
      fakeDb.asFirestore()
    );

    const errorsOnly = await listAdminAuditLogs({ status: "error" }, fakeDb.asFirestore());
    assert.equal(errorsOnly.logs.length, 1);
    assert.equal(errorsOnly.logs[0].errorCode, "VISION_TIMEOUT");

    const adminOnly = await listAdminAuditLogs({ kind: "admin_action" }, fakeDb.asFirestore());
    assert.equal(adminOnly.logs.length, 2);
  });
});
