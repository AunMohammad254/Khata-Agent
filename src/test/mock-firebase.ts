import { mock } from "bun:test";
import { FakeFirestore } from "./fake-firestore.ts";

export const fakeDb = new FakeFirestore();

export interface MockDecodedToken {
  uid: string;
  email?: string;
  name?: string;
  admin?: boolean;
}

const tokenRegistry = new Map<string, MockDecodedToken>();

export function resetFirebaseMocks() {
  fakeDb.reset();
  tokenRegistry.clear();
  tokenRegistry.set("shop-token-a", {
    uid: "shop-a",
    email: "owner-a@khata.pk",
    name: "Shop A Owner",
    admin: false,
  });
  tokenRegistry.set("shop-token-b", {
    uid: "shop-b",
    email: "owner-b@khata.pk",
    name: "Shop B Owner",
    admin: false,
  });
  tokenRegistry.set("admin-token", {
    uid: "admin-1",
    email: "aunmohammad254@gmail.com",
    name: "Khata Admin",
    admin: true,
  });
}

export function registerMockToken(token: string, decoded: MockDecodedToken) {
  tokenRegistry.set(token, decoded);
}

let registered = false;

export function installFirebaseAdminMock() {
  if (registered) return;
  registered = true;
  resetFirebaseMocks();

  const mockModuleFactory = () => ({
    getAdminDb: () => fakeDb.asFirestore(),
    getAdminAuth: () => ({
      verifyIdToken: async (token: string) => {
        const hit = tokenRegistry.get(token);
        if (!hit) throw new Error("Invalid token");
        return hit;
      },
    }),
  });

  mock.module("@/lib/firebase-admin", mockModuleFactory);
  mock.module("../firebase-admin", mockModuleFactory);
  mock.module("../firebase-admin.ts", mockModuleFactory);
}
