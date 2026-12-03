"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Send, Sparkles, X } from "lucide-react";
import { useAppPreferences } from "@/components/providers/app-preferences-provider";

interface KeyboardDrawerProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (text: string) => void;
}

const QUICK_EXAMPLES_ROMAN = [
  "Ahmed ne 500 ka doodh udhaar liya",
  "Ali ne 300 wapas diye aur 200 ka aata le gaya",
  "Sab se zyada kis ne dene hain?",
];

const QUICK_EXAMPLES_URDU = [
  "احمد نے 500 کا دودھ ادھار لیا",
  "علی نے 300 واپس دیے اور 200 کا آٹا لے گیا",
  "سب سے زیادہ کس نے پیسے دینے ہیں؟",
];

export function KeyboardDrawer({ open, busy, onClose, onSubmit }: KeyboardDrawerProps) {
  const { language, copy } = useAppPreferences();
  const [text, setText] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 120);
      return () => clearTimeout(t);
    }
  }, [open]);

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = text.trim();
    if (!cleaned || busy) return;
    setText("");
    onSubmit(cleaned);
  };

  const examples = language === "urdu" ? QUICK_EXAMPLES_URDU : QUICK_EXAMPLES_ROMAN;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl border-t border-emerald-500/35 bg-card p-5 pb-7 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="size-4 text-emerald-400" />
                <span>{language === "urdu" ? "منشی کو لکھ کر بتائیں" : "Munshi ko likh kar batayein"}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="grid size-9 place-items-center rounded-full border border-border bg-secondary text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5">
              {examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={busy}
                  onClick={() => onSubmit(ex)}
                  className="rounded-full border border-border bg-secondary/80 px-3 py-1.5 text-xs text-muted-foreground transition hover:border-emerald-500/50 hover:text-foreground"
                >
                  {ex}
                </button>
              ))}
            </div>

            <form onSubmit={handleSend} className="flex items-center gap-2">
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={copy.keyboardPlaceholder}
                disabled={busy}
                className="h-12 flex-1 rounded-2xl border border-input bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !text.trim()}
                aria-label={copy.send}
                className="grid size-12 shrink-0 place-items-center rounded-2xl bg-emerald-500 text-emerald-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Send className="size-5" />
              </button>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
