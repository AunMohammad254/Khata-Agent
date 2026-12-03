/**
 * Offline Admin Custom Claim Provisioning CLI
 * Usage: bun run scripts/grant-admin.ts <user-email-or-uid> [--revoke]
 */
import { getAdminAuth } from "../src/lib/firebase-admin";

const target = process.argv[2];
const revoke = process.argv.includes("--revoke");

if (!target) {
  console.error("Usage: bun run scripts/grant-admin.ts <email-or-uid> [--revoke]");
  process.exit(1);
}

const auth = getAdminAuth();
const user = target.includes("@")
  ? await auth.getUserByEmail(target)
  : await auth.getUser(target);

await auth.setCustomUserClaims(user.uid, {
  ...(user.customClaims || {}),
  admin: !revoke,
});

console.log(
  `Successfully ${revoke ? "revoked" : "granted"} admin=${!revoke} claim for ${user.email || user.uid} (uid=${user.uid}).`
);
console.log(
  "Note: The user must sign out and sign back in (or refresh their ID token) for the new claim to take effect."
);
