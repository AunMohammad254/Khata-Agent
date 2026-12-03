export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  try {
    const { getAdminAuth, getAdminDb } = await import("./lib/firebase-admin");
    getAdminAuth();
    getAdminDb();
  } catch (err) {
    if (process.env.NODE_ENV === "production") {
      console.warn("[instrumentation] Firebase Admin pre-warm skipped:", err);
    }
  }
}
