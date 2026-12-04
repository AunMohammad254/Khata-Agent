import { getAdminAuth, getAdminDb } from "./firebase-admin";

export interface AuthenticatedShop {
  shopId: string;
  email?: string;
  ownerName: string;
  isAdmin?: boolean;
}

export class AuthError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "AuthError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

function extractBearerToken(request: Request): string {
  const header = request.headers.get("authorization") || request.headers.get("Authorization");
  if (!header || !header.startsWith("Bearer ")) {
    throw new AuthError("Missing Authorization Bearer token");
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    throw new AuthError("Empty Authorization token");
  }
  return token;
}

function parseAllowlist(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0 && !s.startsWith("[fill:"))
  );
}

export interface AuthDeps {
  verifyIdToken: (
    token: string,
    checkRevoked?: boolean
  ) => Promise<{ uid: string; email?: string; name?: string; admin?: boolean }>;
  checkShopSuspended?: (shopId: string) => Promise<boolean>;
}

const SHOP_STATUS_TTL_MS = 30_000;
const SHOP_STATUS_MAX_ENTRIES = 500;
const shopStatusCache = new Map<string, { suspended: boolean; expiresAt: number }>();

export function invalidateShopStatusCache(shopId?: string): void {
  if (shopId) {
    shopStatusCache.delete(shopId);
  } else {
    shopStatusCache.clear();
  }
}

const defaultCheckShopSuspended = async (shopId: string): Promise<boolean> => {
  const now = Date.now();
  const cached = shopStatusCache.get(shopId);
  if (cached && cached.expiresAt > now) {
    return cached.suspended;
  }

  try {
    const snap = await getAdminDb().collection("shops").doc(shopId).get();
    const suspended = snap.exists && snap.data()?.status === "suspended";
    if (shopStatusCache.size >= SHOP_STATUS_MAX_ENTRIES) {
      const oldestKey = shopStatusCache.keys().next().value;
      if (oldestKey !== undefined) {
        shopStatusCache.delete(oldestKey);
      }
    }
    shopStatusCache.set(shopId, { suspended, expiresAt: now + SHOP_STATUS_TTL_MS });
    return suspended;
  } catch {
    return false;
  }
};

export async function requireShopAuth(
  request: Request,
  deps?: Partial<AuthDeps>
): Promise<AuthenticatedShop> {
  const token = extractBearerToken(request);
  const verify =
    deps?.verifyIdToken ??
    ((t: string, checkRevoked?: boolean) => getAdminAuth().verifyIdToken(t, checkRevoked));

  let decoded: { uid: string; email?: string; name?: string; admin?: boolean };
  try {
    decoded = await verify(token);
  } catch {
    throw new AuthError("Invalid or expired Firebase ID token");
  }

  const checkSuspended = deps?.checkShopSuspended ?? defaultCheckShopSuspended;
  if (await checkSuspended(decoded.uid)) {
    throw new ForbiddenError("This shop account has been suspended. Contact support.");
  }

  return {
    shopId: decoded.uid,
    email: decoded.email,
    ownerName: decoded.name || decoded.email?.split("@")[0] || "Dukaandar",
    isAdmin: decoded.admin === true,
  };
}

export async function requireAdminAuth(
  request: Request,
  deps?: Partial<AuthDeps>
): Promise<AuthenticatedShop> {
  const token = extractBearerToken(request);
  const verify =
    deps?.verifyIdToken ??
    ((t: string, checkRevoked?: boolean) => getAdminAuth().verifyIdToken(t, checkRevoked));

  let decoded: { uid: string; email?: string; name?: string; admin?: boolean };
  try {
    decoded = await verify(token, true);
  } catch {
    throw new AuthError("Invalid, revoked, or expired Firebase ID token");
  }

  // Dual-factor check: Firebase custom claim admin === true AND server allowlist membership
  if (decoded.admin !== true) {
    throw new ForbiddenError("Admin privileges required.");
  }

  const allowedEmails = parseAllowlist(process.env.ADMIN_ALLOWLIST_EMAILS);
  const allowedUids = parseAllowlist(process.env.ADMIN_ALLOWLIST_UIDS);

  const emailMatch = decoded.email ? allowedEmails.has(decoded.email.toLowerCase()) : false;
  const uidMatch = allowedUids.has(decoded.uid.toLowerCase());

  if ((allowedEmails.size === 0 && allowedUids.size === 0) || (!emailMatch && !uidMatch)) {
    throw new ForbiddenError("Admin account is not on the server allowlist.");
  }

  return {
    shopId: decoded.uid,
    email: decoded.email,
    ownerName: decoded.name || decoded.email?.split("@")[0] || "Admin",
    isAdmin: true,
  };
}
