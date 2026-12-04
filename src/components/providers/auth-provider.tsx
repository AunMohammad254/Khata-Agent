"use client";

import * as React from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { getFirebaseAuth, googleProvider } from "@/lib/firebase-client";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  authedFetch: (input: string, init?: RequestInit, timeoutMs?: number) => Promise<Response>;
}

const DEFAULT_FETCH_TIMEOUT_MS = 25_000;

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [authError, setAuthError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const auth = getFirebaseAuth();
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
    });
    return unsub;
  }, []);

  const signInWithGoogle = React.useCallback(async () => {
    setAuthError(null);
    try {
      const auth = getFirebaseAuth();
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Google Sign-In failed.";
      setAuthError(msg);
    }
  }, []);

  const signOut = React.useCallback(async () => {
    const auth = getFirebaseAuth();
    await firebaseSignOut(auth);
  }, []);

  const authedFetch = React.useCallback(
    async (input: string, init?: RequestInit, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) => {
      const auth = getFirebaseAuth();
      const current = auth.currentUser;
      if (!current) {
        throw new Error("Please sign in first.");
      }
      const token = await current.getIdToken();
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${token}`);

      const controller = new AbortController();
      const callerSignal = init?.signal;
      const onCallerAbort = () => controller.abort(callerSignal?.reason);

      if (callerSignal) {
        if (callerSignal.aborted) {
          controller.abort(callerSignal.reason);
        } else {
          callerSignal.addEventListener("abort", onCallerAbort, { once: true });
        }
      }

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
            }, timeoutMs)
          : null;

      try {
        return await fetch(input, { ...init, headers, signal: controller.signal });
      } finally {
        if (timer) clearTimeout(timer);
        if (callerSignal) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
      }
    },
    []
  );

  const value = React.useMemo<AuthContextValue>(
    () => ({ user, loading, authError, signInWithGoogle, signOut, authedFetch }),
    [user, loading, authError, signInWithGoogle, signOut, authedFetch]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
