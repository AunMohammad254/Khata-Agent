import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "./firebase-admin";
import type {
  Customer,
  CustomerDetailResponse,
  CustomerListResponse,
  ExtractedLedgerRow,
  ReminderTone,
  ShopProfile,
  Transaction,
  TransactionSource,
  TransactionType,
} from "./types";
import {
  buildReminderMessages,
  buildWhatsAppLink,
  fuzzyMatchCustomers,
  normalizeNameForSearch,
  normalizePhone,
  validateAmount,
} from "./validation";

function shopRef(shopId: string) {
  return getAdminDb().collection("shops").doc(shopId);
}

function customersCol(shopId: string) {
  return shopRef(shopId).collection("customers");
}

function transactionsCol(shopId: string) {
  return shopRef(shopId).collection("transactions");
}

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function startOfTodayPktIso(now = new Date()): string {
  const pktDate = new Date(now.getTime() + PKT_OFFSET_MS);
  const pktMidnightUtcMs =
    Date.UTC(pktDate.getUTCFullYear(), pktDate.getUTCMonth(), pktDate.getUTCDate()) -
    PKT_OFFSET_MS;
  return new Date(pktMidnightUtcMs).toISOString();
}

let lastTxTimestampMs = 0;

function nextMonotonicIso(): string {
  const now = Date.now();
  lastTxTimestampMs = now > lastTxTimestampMs ? now : lastTxTimestampMs + 1;
  return new Date(lastTxTimestampMs).toISOString();
}

function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && "toDate" in value) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function mapCustomer(id: string, data: FirebaseFirestore.DocumentData): Customer {
  return {
    id,
    name: String(data.name ?? ""),
    aliases: Array.isArray(data.aliases) ? data.aliases.map(String) : [],
    phone: typeof data.phone === "string" && data.phone ? data.phone : undefined,
    balance: typeof data.balance === "number" ? Math.round(data.balance) : 0,
    lastActivityAt: toIso(data.lastActivityAt),
    lastItem: typeof data.lastItem === "string" && data.lastItem ? data.lastItem : undefined,
    lastTxType: data.lastTxType === "credit" || data.lastTxType === "payment" ? data.lastTxType : undefined,
    createdAt: toIso(data.createdAt),
  };
}

function mapTransaction(id: string, data: FirebaseFirestore.DocumentData): Transaction {
  return {
    id,
    customerId: String(data.customerId ?? ""),
    customerName: typeof data.customerName === "string" ? data.customerName : undefined,
    type: data.type === "payment" ? "payment" : "credit",
    amount: typeof data.amount === "number" ? Math.round(data.amount) : 0,
    item: typeof data.item === "string" && data.item ? data.item : undefined,
    note: typeof data.note === "string" && data.note ? data.note : undefined,
    source: data.source === "voice" || data.source === "photo" ? data.source : "text",
    rawInput: String(data.rawInput ?? ""),
    createdAt: toIso(data.createdAt),
    undone: Boolean(data.undone),
  };
}

export async function ensureShopProfile(
  shopId: string,
  ownerName = "Dukaandar"
): Promise<ShopProfile> {
  const ref = shopRef(shopId);
  const snap = await ref.get();
  if (snap.exists) {
    const d = snap.data()!;
    return {
      name: String(d.name || "Bismillah Kiryana"),
      ownerName: String(d.ownerName || ownerName),
      language: d.language === "urdu" ? "urdu" : "roman",
      createdAt: toIso(d.createdAt),
    };
  }
  const now = new Date().toISOString();
  const profile: ShopProfile = {
    name: "Bismillah Kiryana",
    ownerName,
    language: "roman",
    createdAt: now,
  };
  await ref.set({ ...profile, lastActiveAt: now });
  return profile;
}

export async function getAllCustomers(shopId: string): Promise<Customer[]> {
  const snap = await customersCol(shopId).get();
  const list = snap.docs.map((doc) => mapCustomer(doc.id, doc.data()));
  list.sort((a, b) => b.balance - a.balance || b.lastActivityAt.localeCompare(a.lastActivityAt));
  return list;
}

export async function listCustomersWithSummary(
  shopId: string,
  ownerName?: string
): Promise<CustomerListResponse> {
  const todayIso = startOfTodayPktIso();

  const [profile, customers, recentTxSnap] = await Promise.all([
    ensureShopProfile(shopId, ownerName),
    getAllCustomers(shopId),
    transactionsCol(shopId).where("createdAt", ">=", todayIso).get(),
  ]);

  let todayVasooli = 0;
  let todayCredit = 0;
  for (const doc of recentTxSnap.docs) {
    const tx = mapTransaction(doc.id, doc.data());
    if (tx.undone) continue;
    if (tx.type === "payment") todayVasooli += tx.amount;
    else todayCredit += tx.amount;
  }

  let totalBaqi = 0;
  let owedCount = 0;
  for (const c of customers) {
    if (c.balance > 0) {
      totalBaqi += c.balance;
      owedCount++;
    }
  }

  return {
    shopName: profile.name,
    totalBaqi,
    todayVasooli,
    todayCredit,
    owedCount,
    customers,
  };
}

export async function getCustomerDetail(
  shopId: string,
  customerId: string
): Promise<CustomerDetailResponse | null> {
  const [doc, txSnap] = await Promise.all([
    customersCol(shopId).doc(customerId).get(),
    transactionsCol(shopId).where("customerId", "==", customerId).get(),
  ]);
  if (!doc.exists) return null;

  const customer = mapCustomer(doc.id, doc.data()!);

  const transactions = txSnap.docs
    .map((d) => mapTransaction(d.id, d.data()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50);

  return { customer, transactions };
}

export async function updateCustomerPhone(
  shopId: string,
  customerId: string,
  rawPhone: string
): Promise<Customer> {
  const ref = customersCol(shopId).doc(customerId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error("Customer not found in this shop.");
  }
  const phone = normalizePhone(rawPhone);
  if (!phone) {
    throw new Error("Invalid phone number. Example: 03001234567 or +923001234567");
  }
  await ref.update({ phone });
  return mapCustomer(snap.id, { ...snap.data()!, phone });
}

export async function findCustomer(shopId: string, nameQuery: string) {
  const customers = await getAllCustomers(shopId);
  const matches = fuzzyMatchCustomers(nameQuery, customers);
  return matches.map((m) => ({
    customerId: m.customer.id,
    name: m.customer.name,
    balance: m.customer.balance,
    phone: m.customer.phone,
    lastItem: m.customer.lastItem,
    score: m.score,
  }));
}

export async function createCustomer(
  shopId: string,
  rawName: string,
  rawPhone?: string
): Promise<Customer> {
  const name = rawName.trim();
  if (!name || name.length > 80) {
    throw new Error("Customer name must be between 1 and 80 characters.");
  }
  const phone = normalizePhone(rawPhone);
  const normalized = normalizeNameForSearch(name);
  const aliases = Array.from(new Set([name.toLowerCase(), normalized].filter(Boolean)));
  const now = new Date().toISOString();

  const ref = customersCol(shopId).doc();
  const payload = {
    name,
    aliases,
    ...(phone ? { phone } : {}),
    balance: 0,
    lastActivityAt: now,
    createdAt: now,
  };
  const batch = getAdminDb().batch();
  batch.set(ref, payload);
  batch.set(
    shopRef(shopId),
    { customerCount: FieldValue.increment(1), lastActiveAt: now },
    { merge: true }
  );
  await batch.commit();
  return mapCustomer(ref.id, payload);
}

async function recordLedgerTransaction(
  shopId: string,
  params: {
    customerId: string;
    type: TransactionType;
    amount: unknown;
    item?: string;
    note?: string;
    source: TransactionSource;
    rawInput: string;
  }
): Promise<{ customer: Customer; transaction: Transaction }> {
  const amount = validateAmount(params.amount);
  const db = getAdminDb();
  const custRef = customersCol(shopId).doc(params.customerId);
  const txRef = transactionsCol(shopId).doc();
  const now = nextMonotonicIso();

  return db.runTransaction(async (t) => {
    const custSnap = await t.get(custRef);
    if (!custSnap.exists) {
      throw new Error("Customer not found in this shop.");
    }
    const custData = custSnap.data()!;
    const currentBalance = typeof custData.balance === "number" ? Math.round(custData.balance) : 0;
    const delta = params.type === "credit" ? amount : -amount;
    const newBalance = currentBalance + delta;

    const item = params.item?.trim() || undefined;
    const note = params.note?.trim() || undefined;
    const lastItem = item || (params.type === "payment" ? "Paise wapas" : "Udhaar");

    const txData = {
      customerId: custRef.id,
      customerName: String(custData.name ?? ""),
      type: params.type,
      amount,
      ...(item ? { item } : {}),
      ...(note ? { note } : {}),
      source: params.source,
      rawInput: params.rawInput.slice(0, 500),
      createdAt: now,
      undone: false,
    };

    t.set(txRef, txData);
    t.update(custRef, {
      balance: newBalance,
      lastActivityAt: now,
      lastItem,
      lastTxType: params.type,
    });

    return {
      customer: mapCustomer(custRef.id, {
        ...custData,
        balance: newBalance,
        lastActivityAt: now,
        lastItem,
        lastTxType: params.type,
      }),
      transaction: mapTransaction(txRef.id, txData),
    };
  });
}

export async function addCredit(
  shopId: string,
  params: {
    customerId: string;
    amount: unknown;
    item?: string;
    note?: string;
    source: TransactionSource;
    rawInput: string;
  }
) {
  return recordLedgerTransaction(shopId, { ...params, type: "credit" });
}

export async function recordPayment(
  shopId: string,
  params: {
    customerId: string;
    amount: unknown;
    note?: string;
    source: TransactionSource;
    rawInput: string;
  }
) {
  return recordLedgerTransaction(shopId, { ...params, type: "payment" });
}

export async function getCustomerBalance(shopId: string, customerId: string) {
  const detail = await getCustomerDetail(shopId, customerId);
  if (!detail) {
    throw new Error("Customer not found in this shop.");
  }
  const activeRecent = detail.transactions.filter((tx) => !tx.undone).slice(0, 5);
  return {
    customerId: detail.customer.id,
    name: detail.customer.name,
    balance: detail.customer.balance,
    phone: detail.customer.phone,
    recentTransactions: activeRecent,
  };
}

export async function listDues(
  shopId: string,
  opts: { minAmount?: number; limit?: number; sortBy?: "amount" | "oldest" } = {}
) {
  const customers = await getAllCustomers(shopId);
  const minAmount = typeof opts.minAmount === "number" && opts.minAmount > 0 ? opts.minAmount : 1;
  const limit = typeof opts.limit === "number" && opts.limit > 0 ? Math.min(opts.limit, 50) : 20;
  const sortBy = opts.sortBy === "oldest" ? "oldest" : "amount";

  const owing = customers.filter((c) => c.balance >= minAmount);
  if (sortBy === "oldest") {
    owing.sort((a, b) => a.lastActivityAt.localeCompare(b.lastActivityAt));
  } else {
    owing.sort((a, b) => b.balance - a.balance);
  }

  const totalBaqi = owing.reduce((sum, c) => sum + c.balance, 0);
  return {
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
}

export async function undoLastTransaction(shopId: string) {
  const db = getAdminDb();
  const snap = await transactionsCol(shopId).orderBy("createdAt", "desc").limit(20).get();
  const targetDoc = snap.docs.find((d) => !d.data().undone);
  if (!targetDoc) {
    return { undone: false as const, message: "No recent transaction to undo." };
  }

  return db.runTransaction(async (t) => {
    const freshTx = await t.get(targetDoc.ref);
    if (!freshTx.exists || freshTx.data()?.undone) {
      return { undone: false as const, message: "Transaction already undone." };
    }
    const tx = mapTransaction(freshTx.id, freshTx.data()!);
    const custRef = customersCol(shopId).doc(tx.customerId);
    const custSnap = await t.get(custRef);
    if (!custSnap.exists) {
      throw new Error("Customer for transaction no longer exists.");
    }
    const custData = custSnap.data()!;
    const currentBalance = typeof custData.balance === "number" ? Math.round(custData.balance) : 0;
    const reverseDelta = tx.type === "credit" ? -tx.amount : tx.amount;
    const restoredBalance = currentBalance + reverseDelta;

    t.update(targetDoc.ref, { undone: true });
    t.update(custRef, {
      balance: restoredBalance,
      lastActivityAt: new Date().toISOString(),
    });

    return {
      undone: true as const,
      transactionId: tx.id,
      customerId: tx.customerId,
      customerName: String(custData.name ?? tx.customerName ?? ""),
      reversedType: tx.type,
      amount: tx.amount,
      item: tx.item,
      newBalance: restoredBalance,
    };
  });
}

export async function draftReminder(
  shopId: string,
  customerId: string,
  tone: ReminderTone = "polite"
) {
  const [profile, custSnap] = await Promise.all([
    ensureShopProfile(shopId),
    customersCol(shopId).doc(customerId).get(),
  ]);
  if (!custSnap.exists) {
    throw new Error("Customer not found in this shop.");
  }
  const customer = mapCustomer(custSnap.id, custSnap.data()!);
  const { messageUrdu, messageRoman } = buildReminderMessages(
    customer.name,
    customer.balance,
    profile.name,
    tone
  );
  const waLink = buildWhatsAppLink(customer.phone, messageUrdu);

  return {
    customerId: customer.id,
    customerName: customer.name,
    balance: customer.balance,
    phone: customer.phone,
    tone,
    messageUrdu,
    messageRoman,
    waLink,
  };
}

export async function seedDemoDukaan(shopId: string, ownerName: string) {
  await ensureShopProfile(shopId, ownerName);
  const existingSnap = await customersCol(shopId).limit(1).get();
  if (!existingSnap.empty) {
    return { seeded: false, customersCount: existingSnap.size };
  }

  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();

  const seedData = [
    {
      name: "Ahmed Doodh Wala",
      aliases: ["ahmed", "ahmad", "احمد", "احمد دودھ والا", "ahmed doodh"],
      phone: "+923001234567",
      txs: [
        { type: "credit" as const, amount: 1500, item: "Aata 10kg, Ghee", hours: 50, source: "voice" as const },
        { type: "payment" as const, amount: 300, item: "Paise wapas", hours: 26, source: "text" as const },
        { type: "credit" as const, amount: 500, item: "Doodh 2kg", hours: 2, source: "voice" as const },
      ],
    },
    {
      name: "Ahmed Tailor",
      aliases: ["ahmed", "ahmad", "احمد", "احمد درزی", "ahmed darzi"],
      phone: "+923214567890",
      txs: [
        { type: "credit" as const, amount: 900, item: "Chai patti, Cheeni", hours: 74, source: "photo" as const },
      ],
    },
    {
      name: "Ali Kiryana",
      aliases: ["ali", "علی", "علی کریانہ"],
      phone: "+923339876543",
      txs: [
        { type: "credit" as const, amount: 3500, item: "Chawal 10kg, Dal", hours: 30, source: "voice" as const },
        { type: "payment" as const, amount: 300, item: "Jama karaye", hours: 3, source: "voice" as const },
      ],
    },
    {
      name: "Baji Yasmeen",
      aliases: ["yasmeen", "yasmin", "باجی یاسمین", "یاسمین"],
      phone: "+923015544332",
      txs: [
        { type: "credit" as const, amount: 850, item: "Cheeni 3kg, Chai", hours: 20, source: "voice" as const },
      ],
    },
    {
      name: "Tariq Auto",
      aliases: ["tariq", "طارق", "طارق آٹو"],
      phone: "+923451122334",
      txs: [
        { type: "credit" as const, amount: 2400, item: "Oil 5L, Sabun", hours: 96, source: "photo" as const },
      ],
    },
    {
      name: "Usman Baker",
      aliases: ["usman", "osman", "عثمان", "عثمان بیکر"],
      phone: "+923127766554",
      txs: [
        { type: "credit" as const, amount: 1500, item: "Maida 10kg", hours: 48, source: "voice" as const },
        { type: "payment" as const, amount: 1500, item: "Hisaab clear", hours: 4, source: "voice" as const },
      ],
    },
  ];

  const batch = getAdminDb().batch();

  for (const entry of seedData) {
    const custRef = customersCol(shopId).doc();
    let balance = 0;
    let lastActivityAt = hoursAgo(100);
    let lastItem = "";
    let lastTxType: TransactionType = "credit";

    for (const tx of entry.txs) {
      const createdAt = hoursAgo(tx.hours);
      balance += tx.type === "credit" ? tx.amount : -tx.amount;
      if (createdAt >= lastActivityAt) {
        lastActivityAt = createdAt;
        lastItem = tx.item;
        lastTxType = tx.type;
      }
      const txRef = transactionsCol(shopId).doc();
      batch.set(txRef, {
        customerId: custRef.id,
        customerName: entry.name,
        type: tx.type,
        amount: tx.amount,
        item: tx.item,
        source: tx.source,
        rawInput: `Demo: ${entry.name} ${tx.item} ${tx.amount}`,
        createdAt,
        undone: false,
      });
    }

    batch.set(custRef, {
      name: entry.name,
      aliases: entry.aliases,
      phone: entry.phone,
      balance,
      lastActivityAt,
      lastItem,
      lastTxType,
      createdAt: hoursAgo(120),
    });
  }

  batch.set(
    shopRef(shopId),
    {
      customerCount: seedData.length,
      txCount: seedData.reduce((sum, e) => sum + e.txs.length, 0),
      lastActiveAt: new Date(now).toISOString(),
    },
    { merge: true }
  );

  await batch.commit();
  return { seeded: true, customersCount: seedData.length };
}

export async function importLedgerRows(
  shopId: string,
  rows: Array<Pick<ExtractedLedgerRow, "customerName" | "type" | "amount" | "item" | "note">>
): Promise<{ importedCount: number; updatedCustomerIds: string[] }> {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("No ledger rows provided to import.");
  }
  if (rows.length > 50) {
    throw new Error("Maximum 50 rows per photo import.");
  }

  // Pre-validate every row before any Firestore read/write so bad rows leave 0 partial writes
  const validatedRows: Array<{
    name: string;
    type: TransactionType;
    amount: number;
    item?: string;
    note?: string;
  }> = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = typeof row?.customerName === "string" ? row.customerName.trim() : "";
    if (!name || name.length > 80) {
      throw new Error(`Row ${i + 1}: Customer name must be between 1 and 80 characters.`);
    }
    const amount = validateAmount(row.amount);
    const type: TransactionType = row.type === "payment" ? "payment" : "credit";
    validatedRows.push({
      name,
      type,
      amount,
      item: row.item?.trim() || undefined,
      note: row.note?.trim() || undefined,
    });
  }

  // Single customer collection read for the entire batch import
  const existingCustomers = await getAllCustomers(shopId);
  const customersPool: Customer[] = existingCustomers.map((c) => ({ ...c }));

  const newCustomers = new Map<
    string,
    { ref: FirebaseFirestore.DocumentReference; payload: Record<string, unknown> }
  >();
  const existingCustomerUpdates = new Map<
    string,
    { balance: number; lastActivityAt: string; lastItem: string; lastTxType: TransactionType }
  >();
  const txWrites: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown> }> =
    [];
  const updatedIds = new Set<string>();

  for (const row of validatedRows) {
    const now = nextMonotonicIso();
    const delta = row.type === "credit" ? row.amount : -row.amount;
    const lastItem = row.item || (row.type === "payment" ? "Paise wapas" : "Udhaar");
    const matches = fuzzyMatchCustomers(row.name, customersPool);

    let customerId: string;
    let customerName: string;

    if (matches.length > 0 && matches[0].score >= 88) {
      const target = matches[0].customer;
      target.balance += delta;
      target.lastActivityAt = now;
      target.lastItem = lastItem;
      target.lastTxType = row.type;

      const createdEntry = newCustomers.get(target.id);
      if (createdEntry) {
        createdEntry.payload.balance = target.balance;
        createdEntry.payload.lastActivityAt = now;
        createdEntry.payload.lastItem = lastItem;
        createdEntry.payload.lastTxType = row.type;
      } else {
        existingCustomerUpdates.set(target.id, {
          balance: target.balance,
          lastActivityAt: now,
          lastItem,
          lastTxType: row.type,
        });
      }
      customerId = target.id;
      customerName = target.name;
    } else {
      const ref = customersCol(shopId).doc();
      const normalized = normalizeNameForSearch(row.name);
      const aliases = Array.from(new Set([row.name.toLowerCase(), normalized].filter(Boolean)));
      const payload: Record<string, unknown> = {
        name: row.name,
        aliases,
        balance: delta,
        lastActivityAt: now,
        lastItem,
        lastTxType: row.type,
        createdAt: now,
      };
      newCustomers.set(ref.id, { ref, payload });
      customersPool.push(mapCustomer(ref.id, payload));
      customerId = ref.id;
      customerName = row.name;
    }

    const rawInput = `Photo import: ${row.name} ${row.type} ${row.amount}${row.item ? ` (${row.item})` : ""}`;
    txWrites.push({
      ref: transactionsCol(shopId).doc(),
      data: {
        customerId,
        customerName,
        type: row.type,
        amount: row.amount,
        ...(row.item ? { item: row.item } : {}),
        ...(row.note ? { note: row.note } : {}),
        source: "photo",
        rawInput: rawInput.slice(0, 500),
        createdAt: now,
        undone: false,
      },
    });
    updatedIds.add(customerId);
  }

  const batch = getAdminDb().batch();
  for (const { ref, payload } of newCustomers.values()) {
    batch.set(ref, payload);
  }
  for (const [id, upd] of existingCustomerUpdates.entries()) {
    batch.update(customersCol(shopId).doc(id), upd);
  }
  for (const tx of txWrites) {
    batch.set(tx.ref, tx.data);
  }
  batch.set(
    shopRef(shopId),
    {
      ...(newCustomers.size > 0 ? { customerCount: FieldValue.increment(newCustomers.size) } : {}),
      lastActiveAt: nextMonotonicIso(),
    },
    { merge: true }
  );
  await batch.commit();

  return { importedCount: txWrites.length, updatedCustomerIds: Array.from(updatedIds) };
}
