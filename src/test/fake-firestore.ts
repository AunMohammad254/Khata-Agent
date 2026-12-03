import type { Firestore } from "firebase-admin/firestore";

type DocData = Record<string, unknown>;

function applyFieldValue(current: unknown, incoming: unknown): unknown {
  if (
    incoming &&
    typeof incoming === "object" &&
    "operand" in (incoming as Record<string, unknown>) &&
    typeof (incoming as Record<string, unknown>).operand === "number"
  ) {
    const base = typeof current === "number" ? current : 0;
    return base + ((incoming as Record<string, unknown>).operand as number);
  }
  return incoming;
}

function mergeDoc(existing: DocData | undefined, incoming: DocData, merge: boolean): DocData {
  const base: DocData = merge && existing ? { ...existing } : {};
  for (const [k, v] of Object.entries(incoming)) {
    base[k] = applyFieldValue(existing?.[k], v);
  }
  return base;
}

export class FakeFirestore {
  readonly store = new Map<string, DocData>();
  private autoIdCounter = 1;

  reset() {
    this.store.clear();
    this.autoIdCounter = 1;
  }

  private nextId() {
    return `doc_${this.autoIdCounter++}`;
  }

  private makeDocRef(path: string) {
    const id = path.split("/").pop() || "";
    const makeSnap = () => {
      const data = this.store.get(path);
      return {
        id,
        ref: docRef,
        exists: data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      };
    };

    const docRef = {
      id,
      path,
      collection: (name: string) => this.makeCollectionRef(`${path}/${name}`),
      get: async () => makeSnap(),
      set: async (data: DocData, opts?: { merge?: boolean }) => {
        const merged = mergeDoc(this.store.get(path), data, Boolean(opts?.merge));
        this.store.set(path, merged);
      },
      update: async (data: DocData) => {
        const existing = this.store.get(path);
        if (!existing) throw new Error(`Document does not exist: ${path}`);
        this.store.set(path, mergeDoc(existing, data, true));
      },
      delete: async () => {
        this.store.delete(path);
      },
    };
    return docRef;
  }

  private makeQuery(
    colPath: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    sortSpec?: { field: string; dir: "asc" | "desc" },
    limitVal?: number
  ) {
    const query = {
      where: (field: string, op: string, value: unknown) =>
        this.makeQuery(colPath, [...filters, { field, op, value }], sortSpec, limitVal),
      orderBy: (field: string, dir: "asc" | "desc" = "asc") =>
        this.makeQuery(colPath, filters, { field, dir }, limitVal),
      limit: (n: number) => this.makeQuery(colPath, filters, sortSpec, n),
      get: async () => {
        const prefix = `${colPath}/`;
        let entries: Array<{ path: string; id: string; data: DocData }> = [];

        for (const [k, v] of this.store.entries()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          if (rest.includes("/")) continue; // direct children only
          entries.push({ path: k, id: rest, data: structuredClone(v) });
        }

        for (const f of filters) {
          entries = entries.filter((e) => {
            const val = e.data[f.field];
            if (f.op === "==") return val === f.value;
            if (f.op === ">=") return String(val ?? "") >= String(f.value ?? "");
            if (f.op === "<=") return String(val ?? "") <= String(f.value ?? "");
            return true;
          });
        }

        if (sortSpec) {
          entries.sort((a, b) => {
            const av = String(a.data[sortSpec.field] ?? "");
            const bv = String(b.data[sortSpec.field] ?? "");
            return sortSpec.dir === "desc" ? bv.localeCompare(av) : av.localeCompare(bv);
          });
        }

        if (typeof limitVal === "number") {
          entries = entries.slice(0, limitVal);
        }

        const docs = entries.map((e) => ({
          id: e.id,
          ref: this.makeDocRef(e.path),
          exists: true,
          data: () => e.data,
        }));

        return {
          docs,
          empty: docs.length === 0,
          size: docs.length,
        };
      },
    };
    return query;
  }

  private makeCollectionRef(colPath: string) {
    const baseQuery = this.makeQuery(colPath);
    return {
      ...baseQuery,
      doc: (id?: string) => this.makeDocRef(`${colPath}/${id || this.nextId()}`),
    };
  }

  collection(name: string) {
    return this.makeCollectionRef(name);
  }

  batch() {
    const ops: Array<() => Promise<void>> = [];
    return {
      set: (ref: { set: (d: DocData, o?: { merge?: boolean }) => Promise<void> }, data: DocData, opts?: { merge?: boolean }) => {
        ops.push(() => ref.set(data, opts));
      },
      update: (ref: { update: (d: DocData) => Promise<void> }, data: DocData) => {
        ops.push(() => ref.update(data));
      },
      delete: (ref: { delete: () => Promise<void> }) => {
        ops.push(() => ref.delete());
      },
      commit: async () => {
        for (const fn of ops) await fn();
      },
    };
  }

  async runTransaction<T>(
    fn: (tx: {
      get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
      set: (ref: { set: (d: DocData, o?: { merge?: boolean }) => Promise<void> }, data: DocData, opts?: { merge?: boolean }) => void;
      update: (ref: { update: (d: DocData) => Promise<void> }, data: DocData) => void;
    }) => Promise<T>
  ): Promise<T> {
    const writes: Array<() => Promise<void>> = [];
    const tx = {
      get: (ref: { get: () => Promise<unknown> }) => ref.get(),
      set: (ref: { set: (d: DocData, o?: { merge?: boolean }) => Promise<void> }, data: DocData, opts?: { merge?: boolean }) => {
        writes.push(() => ref.set(data, opts));
      },
      update: (ref: { update: (d: DocData) => Promise<void> }, data: DocData) => {
        writes.push(() => ref.update(data));
      },
    };
    const result = await fn(tx);
    for (const w of writes) await w();
    return result;
  }

  asFirestore(): Firestore {
    return this as unknown as Firestore;
  }
}
