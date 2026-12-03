import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AuthError, ForbiddenError, requireAdminAuth, requireShopAuth } from "../auth-server.ts";

const originalEmails = process.env.ADMIN_ALLOWLIST_EMAILS;
const originalUids = process.env.ADMIN_ALLOWLIST_UIDS;

afterEach(() => {
  if (originalEmails === undefined) delete process.env.ADMIN_ALLOWLIST_EMAILS;
  else process.env.ADMIN_ALLOWLIST_EMAILS = originalEmails;
  if (originalUids === undefined) delete process.env.ADMIN_ALLOWLIST_UIDS;
  else process.env.ADMIN_ALLOWLIST_UIDS = originalUids;
});

function makeReq(authHeader?: string): Request {
  const headers = new Headers();
  if (authHeader !== undefined) headers.set("Authorization", authHeader);
  return new Request("http://localhost/api/test", { headers });
}

describe("requireShopAuth", () => {
  it("rejects missing, malformed, empty, or invalid tokens with 401 AuthError", async () => {
    await assert.rejects(() => requireShopAuth(makeReq()), AuthError);
    await assert.rejects(() => requireShopAuth(makeReq("Basic abc")), AuthError);
    await assert.rejects(() => requireShopAuth(makeReq("Bearer   ")), AuthError);
    await assert.rejects(
      () =>
        requireShopAuth(makeReq("Bearer bad"), {
          verifyIdToken: async () => {
            throw new Error("expired");
          },
        }),
      AuthError
    );
  });

  it("rejects suspended shops with 403 ForbiddenError", async () => {
    await assert.rejects(
      () =>
        requireShopAuth(makeReq("Bearer ok"), {
          verifyIdToken: async () => ({ uid: "shop-1", email: "shop@example.com" }),
          checkShopSuspended: async () => true,
        }),
      ForbiddenError
    );
  });

  it("resolves authenticated shop with ownerName fallbacks", async () => {
    const named = await requireShopAuth(makeReq("Bearer ok"), {
      verifyIdToken: async () => ({ uid: "u1", email: "ali@shop.pk", name: "Ali Khan", admin: true }),
      checkShopSuspended: async () => false,
    });
    assert.deepEqual(named, {
      shopId: "u1",
      email: "ali@shop.pk",
      ownerName: "Ali Khan",
      isAdmin: true,
    });

    const emailFallback = await requireShopAuth(makeReq("Bearer ok"), {
      verifyIdToken: async () => ({ uid: "u2", email: "bilal@shop.pk" }),
      checkShopSuspended: async () => false,
    });
    assert.equal(emailFallback.ownerName, "bilal");

    const defaultFallback = await requireShopAuth(makeReq("Bearer ok"), {
      verifyIdToken: async () => ({ uid: "u3" }),
      checkShopSuspended: async () => false,
    });
    assert.equal(defaultFallback.ownerName, "Dukaandar");
  });
});

describe("requireAdminAuth (dual-factor)", () => {
  it("rejects missing/revoked token with 401", async () => {
    await assert.rejects(
      () =>
        requireAdminAuth(makeReq("Bearer revoked"), {
          verifyIdToken: async () => {
            throw new Error("revoked");
          },
        }),
      AuthError
    );
  });

  it("rejects valid user without admin=true custom claim with 403", async () => {
    process.env.ADMIN_ALLOWLIST_EMAILS = "boss@khata.pk";
    await assert.rejects(
      () =>
        requireAdminAuth(makeReq("Bearer ok"), {
          verifyIdToken: async () => ({ uid: "u1", email: "boss@khata.pk", admin: false }),
        }),
      ForbiddenError
    );
  });

  it("rejects admin=true user not on server allowlist with 403", async () => {
    process.env.ADMIN_ALLOWLIST_EMAILS = "boss@khata.pk";
    process.env.ADMIN_ALLOWLIST_UIDS = "";
    await assert.rejects(
      () =>
        requireAdminAuth(makeReq("Bearer ok"), {
          verifyIdToken: async () => ({ uid: "u9", email: "other@khata.pk", admin: true }),
        }),
      ForbiddenError
    );

    // Also rejects when allowlist contains only placeholder/empty
    process.env.ADMIN_ALLOWLIST_EMAILS = "[FILL: admin@example.com]";
    await assert.rejects(
      () =>
        requireAdminAuth(makeReq("Bearer ok"), {
          verifyIdToken: async () => ({ uid: "u9", email: "other@khata.pk", admin: true }),
        }),
      ForbiddenError
    );
  });

  it("allows admin=true user matching email or UID allowlist and verifies checkRevoked=true", async () => {
    process.env.ADMIN_ALLOWLIST_EMAILS = "Boss@Khata.pk";
    process.env.ADMIN_ALLOWLIST_UIDS = "admin-uid-2";

    let receivedCheckRevoked: boolean | undefined;
    const byEmail = await requireAdminAuth(makeReq("Bearer good"), {
      verifyIdToken: async (_t, checkRevoked) => {
        receivedCheckRevoked = checkRevoked;
        return { uid: "u1", email: "boss@khata.pk", name: "Super Admin", admin: true };
      },
    });
    assert.equal(receivedCheckRevoked, true);
    assert.equal(byEmail.isAdmin, true);
    assert.equal(byEmail.ownerName, "Super Admin");

    const byUid = await requireAdminAuth(makeReq("Bearer good"), {
      verifyIdToken: async () => ({ uid: "admin-uid-2", admin: true }),
    });
    assert.equal(byUid.shopId, "admin-uid-2");
    assert.equal(byUid.ownerName, "Admin");
  });
});
