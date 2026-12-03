import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COPY } from "../i18n.ts";
import { cn, formatDateTime, formatPKR, formatRelativeTime } from "../utils.ts";

describe("utils", () => {
  it("merges Tailwind classes via cn", () => {
    assert.equal(cn("p-2", "p-4", false && "hidden"), "p-4");
  });

  it("formats positive, negative, zero, and non-finite PKR figures", () => {
    assert.equal(formatPKR(45200), "Rs 45,200");
    assert.equal(formatPKR(-300), "-Rs 300");
    assert.equal(formatPKR(0), "Rs 0");
    assert.equal(formatPKR(Number.NaN), "Rs 0");
  });

  it("formats relative times across Roman and Urdu buckets", () => {
    const now = Date.now();
    const secAgo = new Date(now - 20_000).toISOString();
    const minAgo = new Date(now - 10 * 60_000).toISOString();
    const hrsAgo = new Date(now - 3 * 3600_000).toISOString();
    const oneDay = new Date(now - 26 * 3600_000).toISOString();
    const fiveDays = new Date(now - 5 * 24 * 3600_000).toISOString();
    const oldDate = new Date(now - 45 * 24 * 3600_000).toISOString();

    assert.equal(formatRelativeTime("invalid-date"), "");
    assert.equal(formatRelativeTime(secAgo, "roman"), "Abhi");
    assert.equal(formatRelativeTime(secAgo, "urdu"), "ابھی");
    assert.equal(formatRelativeTime(minAgo, "roman"), "10m pehle");
    assert.ok(formatRelativeTime(minAgo, "urdu").includes("منٹ"));
    assert.equal(formatRelativeTime(hrsAgo, "roman"), "3h pehle");
    assert.ok(formatRelativeTime(hrsAgo, "urdu").includes("گھنٹے"));
    assert.equal(formatRelativeTime(oneDay, "roman"), "Kal");
    assert.equal(formatRelativeTime(oneDay, "urdu"), "کل");
    assert.equal(formatRelativeTime(fiveDays, "roman"), "5 din pehle");
    assert.ok(formatRelativeTime(fiveDays, "urdu").includes("دن"));
    assert.ok(formatRelativeTime(oldDate, "roman").length > 0);
    assert.ok(formatRelativeTime(oldDate, "urdu").length > 0);
  });

  it("formats datetimes for today, yesterday, older dates, and invalid input", () => {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const older = new Date(now);
    older.setDate(now.getDate() - 10);

    assert.equal(formatDateTime("bad"), "");
    assert.ok(formatDateTime(now.toISOString(), "roman").startsWith("Aaj,"));
    assert.ok(formatDateTime(now.toISOString(), "urdu").startsWith("آج,"));
    assert.ok(formatDateTime(yesterday.toISOString(), "roman").startsWith("Kal,"));
    assert.ok(formatDateTime(yesterday.toISOString(), "urdu").startsWith("کل,"));
    assert.ok(formatDateTime(older.toISOString(), "roman").includes(","));
  });
});

describe("i18n dictionary parity", () => {
  it("has matching keys and non-empty strings/formatters in Roman and Urdu", () => {
    const romanKeys = Object.keys(COPY.roman).sort();
    const urduKeys = Object.keys(COPY.urdu).sort();
    assert.deepEqual(romanKeys, urduKeys);

    assert.equal(COPY.roman.gahakBaqi(1), "1 gahak baqi");
    assert.equal(COPY.roman.gahakBaqi(5), "5 gahak baqi");
    assert.ok(COPY.urdu.gahakBaqi(5).includes("5"));
    assert.equal(COPY.roman.saveAll(3), "Sab Save Karo (3)");
    assert.ok(COPY.urdu.saveAll(3).includes("3"));
    assert.equal(COPY.roman.actionsRecorded(1), "1 Action Saved");
    assert.equal(COPY.roman.actionsRecorded(2), "2 Actions Saved");
    assert.ok(COPY.urdu.actionsRecorded(2).includes("2"));
  });
});
