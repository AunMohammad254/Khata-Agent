"use client";

import * as React from "react";
import Link from "next/link";
import { Camera, MessageCircle, Mic, Moon, Sun } from "lucide-react";
import { useAppPreferences } from "@/components/providers/app-preferences-provider";
import { useAuth } from "@/components/providers/auth-provider";
import { BrandMark } from "@/components/ui/brand-mark";
import { VoiceOrb } from "@/components/ui/voice-orb";

export function SignInScreen() {
  const { theme, language, copy, toggleTheme, setLanguage } = useAppPreferences();
  const { signInWithGoogle, authError } = useAuth();
  const [busy, setBusy] = React.useState(false);

  const handleSignIn = async () => {
    setBusy(true);
    try {
      await signInWithGoogle();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-between overflow-hidden px-5 py-6">
      {/* Ambient Emerald Aura */}
      <div
        aria-hidden="true"
        className="orb-ambient pointer-events-none absolute -top-24 left-1/2 h-[340px] w-[420px] -translate-x-1/2 rounded-full blur-3xl"
      />

      {/* Top Controls */}
      <header className="relative z-10 flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2">
          <BrandMark size={24} className="shrink-0 text-primary" />
          <span className="urdu-heading text-base font-bold tracking-tight">
            {copy.appName}
          </span>
        </div>

        <div className="flex items-center gap-2" dir="ltr">
          <div className="flex items-center rounded-full border border-border bg-card p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setLanguage("roman")}
              className={`rounded-full px-2.5 py-1 transition ${
                language === "roman"
                  ? "bg-emerald-500 font-semibold text-emerald-950"
                  : "text-muted-foreground"
              }`}
            >
              Roman
            </button>
            <button
              type="button"
              onClick={() => setLanguage("urdu")}
              className={`rounded-full px-2.5 py-1 transition ${
                language === "urdu"
                  ? "bg-emerald-500 font-semibold text-emerald-950"
                  : "text-muted-foreground"
              }`}
            >
              اردو
            </button>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="grid size-9 place-items-center rounded-full border border-border bg-card text-foreground transition hover:border-emerald-500/50"
          >
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </header>

      {/* Center Hero */}
      <main className="relative z-10 my-auto flex w-full max-w-md flex-col items-center py-8 text-center">
        <VoiceOrb mode="idle" variant="stage" showWaveform={false} />

        <h1 className="urdu-heading mt-2 text-3xl font-extrabold tracking-tight text-foreground">
          {language === "urdu" ? "منشی · آواز والا کھاتہ" : "Khata Agent · Munshi"}
        </h1>
        <p className="mt-2.5 max-w-xs text-sm leading-relaxed text-muted-foreground">
          {copy.tagline}
        </p>

        {/* Feature Highlight Pills */}
        <div className="mt-6 grid w-full grid-cols-3 gap-2">
          <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card/90 p-3">
            <Mic className="size-4 text-emerald-400" />
            <span className="text-[11px] font-medium text-muted-foreground">
              {language === "urdu" ? "اردو آواز" : "Urdu Voice"}
            </span>
          </div>
          <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card/90 p-3">
            <MessageCircle className="size-4 text-emerald-400" />
            <span className="text-[11px] font-medium text-muted-foreground">
              {language === "urdu" ? "واٹس ایپ" : "WhatsApp"}
            </span>
          </div>
          <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-card/90 p-3">
            <Camera className="size-4 text-emerald-400" />
            <span className="text-[11px] font-medium text-muted-foreground">
              {language === "urdu" ? "رجسٹر اسکین" : "Khata Scan"}
            </span>
          </div>
        </div>

        {/* Sign-in Action */}
        <div className="mt-8 w-full space-y-3">
          <button
            type="button"
            disabled={busy}
            onClick={handleSignIn}
            className="flex h-[54px] w-full items-center justify-center gap-3 rounded-2xl bg-emerald-500 px-6 text-sm font-bold text-emerald-950 shadow-[0_0_28px_-4px_rgba(16,185,129,0.55)] transition hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60"
          >
            <svg className="size-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.38-1.54 4.05-5.27 4.05-3.17 0-5.76-2.63-5.76-5.88s2.59-5.88 5.76-5.88c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 3.84 14.69 3 12.17 3 7.1 3 3 7.1 3 12.25s4.1 9.25 9.17 9.25c5.29 0 8.8-3.72 8.8-8.96 0-.6-.06-1.06-.15-1.44Z"
              />
            </svg>
            <span>{busy ? copy.signingIn : copy.signInGoogle}</span>
          </button>

          {authError && (
            <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {authError}
            </p>
          )}
        </div>
      </main>

      <footer className="relative z-10 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[11px] text-muted-foreground">
        <span>Powered by Vertex AI · Firestore · DevFest Pakistan &apos;26</span>
        <span aria-hidden="true">·</span>
        <Link
          href="/privacy"
          className="underline decoration-muted-foreground/50 underline-offset-4 transition hover:text-foreground"
        >
          Privacy Policy
        </Link>
      </footer>
    </div>
  );
}
