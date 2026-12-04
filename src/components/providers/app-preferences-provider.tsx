"use client";

import * as React from "react";
import { COPY, type UiCopy } from "@/lib/i18n";
import type { ScriptLanguage, ThemeMode } from "@/lib/types";

interface AppPreferencesContextValue {
  theme: ThemeMode;
  language: ScriptLanguage;
  copy: UiCopy;
  toggleTheme: () => void;
  setLanguage: (lang: ScriptLanguage) => void;
  speakText: (text: string) => void;
  stopSpeaking: () => void;
}

interface SpeechContextValue {
  isSpeaking: boolean;
  speakText: (text: string) => void;
  stopSpeaking: () => void;
}

const AppPreferencesContext = React.createContext<AppPreferencesContextValue | null>(null);
const SpeechContext = React.createContext<SpeechContextValue | null>(null);

export function AppPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = React.useState<ThemeMode>("dark");
  const [language, setLanguageState] = React.useState<ScriptLanguage>("roman");
  const [isSpeaking, setIsSpeaking] = React.useState(false);
  const voicesRef = React.useRef<SpeechSynthesisVoice[]>([]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    const loadVoices = () => {
      try {
        const available = synth.getVoices?.() ?? [];
        if (available.length > 0) {
          voicesRef.current = available;
        }
      } catch {
        // Ignore
      }
    };
    loadVoices();
    synth.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      synth.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, []);

  React.useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("khata-theme");
      if (savedTheme === "light" || savedTheme === "dark") {
        setTheme(savedTheme);
      }
      const savedLang = localStorage.getItem("khata-lang");
      if (savedLang === "urdu" || savedLang === "roman") {
        setLanguageState(savedLang);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("khata-theme", theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  React.useEffect(() => {
    const root = document.documentElement;
    root.dir = language === "urdu" ? "rtl" : "ltr";
    root.lang = language === "urdu" ? "ur" : "en";
    try {
      localStorage.setItem("khata-lang", language);
    } catch {
      // Ignore
    }
  }, [language]);

  const stopSpeaking = React.useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, []);

  const speakText = React.useCallback((text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !text.trim()) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      const voices =
        voicesRef.current.length > 0
          ? voicesRef.current
          : (window.speechSynthesis.getVoices?.() ?? []);
      const hasUrduScript = /[\u0600-\u06FF]/.test(text);
      const matchedVoice = hasUrduScript
        ? voices.find((v) => v.lang.toLowerCase() === "ur-pk") ||
          voices.find((v) => v.lang.toLowerCase().startsWith("ur")) ||
          voices.find((v) => v.lang.toLowerCase().startsWith("hi"))
        : voices.find((v) => v.lang.toLowerCase() === "en-pk") ||
          voices.find((v) => v.lang.toLowerCase() === "en-in") ||
          voices.find((v) => v.lang.toLowerCase() === "en-gb") ||
          voices.find((v) => v.lang.toLowerCase().startsWith("en"));
      if (matchedVoice) {
        utterance.voice = matchedVoice;
        utterance.lang = matchedVoice.lang;
      } else {
        utterance.lang = hasUrduScript ? "ur-PK" : "en-PK";
      }
      utterance.rate = 0.96;
      utterance.onstart = () => setIsSpeaking(true);
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }, []);

  const toggleTheme = React.useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const setLanguage = React.useCallback((lang: ScriptLanguage) => {
    setLanguageState(lang);
  }, []);

  const value = React.useMemo<AppPreferencesContextValue>(
    () => ({
      theme,
      language,
      copy: COPY[language],
      toggleTheme,
      setLanguage,
      speakText,
      stopSpeaking,
    }),
    [theme, language, toggleTheme, setLanguage, speakText, stopSpeaking]
  );

  // Speech state lives in its own context so isSpeaking changes don't
  // re-render every useAppPreferences consumer.
  const speechValue = React.useMemo<SpeechContextValue>(
    () => ({ isSpeaking, speakText, stopSpeaking }),
    [isSpeaking, speakText, stopSpeaking]
  );

  return (
    <AppPreferencesContext.Provider value={value}>
      <SpeechContext.Provider value={speechValue}>{children}</SpeechContext.Provider>
    </AppPreferencesContext.Provider>
  );
}

export function useSpeech() {
  const ctx = React.useContext(SpeechContext);
  if (!ctx) throw new Error("useSpeech must be used within AppPreferencesProvider");
  return ctx;
}

export function useAppPreferences() {
  const ctx = React.useContext(AppPreferencesContext);
  if (!ctx) throw new Error("useAppPreferences must be used within AppPreferencesProvider");
  return ctx;
}
