import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Customer } from "../types.ts";
import {
  buildReminderMessages,
  buildWhatsAppLink,
  fuzzyMatchCustomers,
  normalizeNameForSearch,
  normalizePhone,
  validateAmount,
} from "../validation.ts";

const sampleCustomers: Customer[] = [
  {
    id: "c1",
    name: "Ahmed Doodh Wala",
    aliases: ["ahmed", "احمد دودھ والا", "ahmad doodh"],
    phone: "+923001234567",
    balance: 1700,
    lastActivityAt: "2026-12-03T10:00:00.000Z",
    createdAt: "2026-11-01T10:00:00.000Z",
  },
  {
    id: "c2",
    name: "Ahmed Tailor",
    aliases: ["ahmed", "احمد درزی", "ahmad tailor"],
    phone: "+923211112222",
    balance: 900,
    lastActivityAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-11-02T10:00:00.000Z",
  },
  {
    id: "c3",
    name: "Baji Yasmeen",
    aliases: ["yasmeen", "باجی یاسمین", "yasmin"],
    balance: 850,
    lastActivityAt: "2026-12-02T10:00:00.000Z",
    createdAt: "2026-11-03T10:00:00.000Z",
  },
  {
    id: "c4",
    name: "Muhammad Salman Baker",
    aliases: ["salman"],
    balance: 400,
    lastActivityAt: "2026-12-02T10:00:00.000Z",
    createdAt: "2026-11-03T10:00:00.000Z",
  },
];

describe("validateAmount", () => {
  it("accepts positive integers up to 1,000,000", () => {
    assert.equal(validateAmount(500), 500);
    assert.equal(validateAmount("2,500"), 2500);
    assert.equal(validateAmount(1_000_000), 1_000_000);
  });

  it("rejects zero, negative, fractional, NaN, and oversized values", () => {
    assert.throws(() => validateAmount(0));
    assert.throws(() => validateAmount(-200));
    assert.throws(() => validateAmount(125.5));
    assert.throws(() => validateAmount("abc"));
    assert.throws(() => validateAmount(1_000_001));
  });
});

describe("normalizeNameForSearch & fuzzyMatchCustomers", () => {
  it("strips Pakistani honorifics and normalizes Urdu to Roman", () => {
    assert.equal(normalizeNameForSearch("Ahmed Bhai"), "ahmed");
    assert.equal(normalizeNameForSearch("احمد بھائی"), "ahmed");
    assert.equal(normalizeNameForSearch("Baji Yasmin"), "yasmeen");
  });

  it("returns empty array for blank query", () => {
    assert.deepEqual(fuzzyMatchCustomers("   ", sampleCustomers), []);
  });

  it("returns both Ahmed customers for ambiguous query so agent asks which one", () => {
    const matches = fuzzyMatchCustomers("Ahmad bhai", sampleCustomers);
    assert.equal(matches.length, 2);
    assert.deepEqual(
      matches.map((m) => m.customer.id).sort(),
      ["c1", "c2"]
    );
  });

  it("disambiguates when qualifier is given in Urdu or Roman", () => {
    const matches = fuzzyMatchCustomers("احمد دودھ والا", sampleCustomers);
    assert.equal(matches[0].customer.id, "c1");
    assert.ok(matches[0].score > (matches[1]?.score ?? 0));
  });

  it("handles fuzzy typo tolerance and partial multi-token matches", () => {
    const typo = fuzzyMatchCustomers("Yasmen", sampleCustomers);
    assert.equal(typo[0]?.customer.id, "c3");

    const substring = fuzzyMatchCustomers("Salman", sampleCustomers);
    assert.equal(substring[0]?.customer.id, "c4");

    const partialMulti = fuzzyMatchCustomers("Muhammad Salman Unknownword", sampleCustomers);
    assert.equal(partialMulti[0]?.customer.id, "c4");
  });

  it("returns empty array for unknown person", () => {
    const matches = fuzzyMatchCustomers("Kamran Electrician", sampleCustomers);
    assert.equal(matches.length, 0);
  });
});

describe("phone & WhatsApp helpers", () => {
  it("normalizes Pakistani, international, and rejects invalid numbers", () => {
    assert.equal(normalizePhone("0300-1234567"), "+923001234567");
    assert.equal(normalizePhone("923001234567"), "+923001234567");
    assert.equal(normalizePhone("+447700900123"), "+447700900123");
    assert.equal(normalizePhone("14155552671"), "+14155552671");
    assert.equal(normalizePhone(""), undefined);
    assert.equal(normalizePhone("   "), undefined);
    assert.equal(normalizePhone("123"), undefined);
    assert.equal(normalizePhone(null), undefined);
  });

  it("builds polite & firm reminders and valid wa.me links with or without phone", () => {
    const polite = buildReminderMessages("Ahmed Bhai", 1700, "Bismillah Kiryana", "polite");
    assert.ok(polite.messageUrdu.includes("1,700"));
    assert.ok(polite.messageRoman.includes("Bismillah Kiryana"));

    const firm = buildReminderMessages("Ahmed Bhai", 1700, "   ", "firm");
    assert.ok(firm.messageUrdu.includes("Hamari Dukaan"));
    assert.ok(firm.messageRoman.includes("clear karwa dein"));

    const withPhone = buildWhatsAppLink("03001234567", polite.messageUrdu);
    assert.ok(withPhone.startsWith("https://wa.me/923001234567?text="));
    const withoutPhone = buildWhatsAppLink(undefined, polite.messageUrdu);
    assert.ok(withoutPhone.startsWith("https://wa.me/?text="));
  });
});
