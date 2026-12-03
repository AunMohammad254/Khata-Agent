"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Keyboard,
  MessageCircle,
  Mic,
  Phone,
} from "lucide-react";
import { useAppPreferences } from "@/components/providers/app-preferences-provider";
import { useAuth } from "@/components/providers/auth-provider";
import type { Customer, ReminderTone, Transaction } from "@/lib/types";
import { formatDateTime, formatPKR } from "@/lib/utils";
import { buildReminderMessages, buildWhatsAppLink } from "@/lib/validation";

interface CustomerDetailPayload {
  customer: Customer;
  transactions: Transaction[];
  reminder?: {
    messageUrdu: string;
    messageRoman: string;
    waLink: string;
    tone: ReminderTone;
  };
}

export function CustomerDetailView({ customerId }: { customerId: string }) {
  const { language, copy } = useAppPreferences();
  const { authedFetch } = useAuth();

  const [data, setData] = React.useState<CustomerDetailPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [tone, setTone] = React.useState<ReminderTone>("polite");
  const [phoneInput, setPhoneInput] = React.useState("");
  const [savingPhone, setSavingPhone] = React.useState(false);

  const loadDetail = React.useCallback(async () => {
    setError(null);
    try {
      const res = await authedFetch(`/api/customers/${customerId}?tone=${tone}`);
      const json = (await res.json()) as CustomerDetailPayload & { error?: string };
      if (!res.ok) throw new Error(json.error || "Customer not found.");
      setData(json);
      setPhoneInput(json.customer.phone || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load customer.");
    } finally {
      setLoading(false);
    }
  }, [authedFetch, customerId, tone]);

  React.useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim() || savingPhone) return;
    setSavingPhone(true);
    try {
      const res = await authedFetch(`/api/customers/${customerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phoneInput.trim() }),
      });
      const json = (await res.json()) as { customer?: Customer; error?: string };
      if (!res.ok) throw new Error(json.error || "Invalid phone number.");
      if (json.customer) {
        setData((prev) => (prev ? { ...prev, customer: json.customer! } : prev));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save phone.");
    } finally {
      setSavingPhone(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-6">
        <div className="h-12 animate-pulse rounded-2xl bg-card" />
        <div className="h-32 animate-pulse rounded-3xl bg-card" />
        <div className="h-44 animate-pulse rounded-3xl bg-card" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-10 text-center">
        <p className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-400">
          {error || "Customer not found"}
        </p>
        <Link
          href="/"
          className="inline-flex h-11 items-center gap-2 rounded-full bg-emerald-500 px-5 text-xs font-bold text-emerald-950"
        >
          <ArrowLeft className="size-4" />
          <span>Back to Khata</span>
        </Link>
      </div>
    );
  }

  const { customer, transactions } = data;
  const { messageUrdu, messageRoman } = buildReminderMessages(
    customer.name,
    customer.balance,
    copy.defaultShopName,
    tone
  );
  const waLink = buildWhatsAppLink(customer.phone, messageUrdu);

  const sourceIcon = (source: Transaction["source"]) => {
    if (source === "voice") return <Mic className="size-4 text-emerald-400" />;
    if (source === "photo") return <Camera className="size-4 text-sky-400" />;
    return <Keyboard className="size-4 text-muted-foreground" />;
  };

  return (
    <div className="relative min-h-dvh pb-12">
      <div
        aria-hidden="true"
        className="orb-ambient pointer-events-none fixed -top-24 left-1/2 h-[260px] w-[400px] -translate-x-1/2 rounded-full blur-3xl opacity-70"
      />

      <div className="relative z-10 mx-auto w-full max-w-md space-y-4 px-4 py-4">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              aria-label="Back to home"
              className="grid size-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition hover:border-emerald-500/50"
            >
              <ArrowLeft className="size-5 rtl:rotate-180" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-foreground">{customer.name}</h1>
              {customer.phone && (
                <p className="ltr-nums text-xs text-muted-foreground">{customer.phone}</p>
              )}
            </div>
          </div>

          {customer.phone && (
            <a
              href={`tel:${customer.phone}`}
              aria-label={copy.call}
              className="grid size-11 shrink-0 place-items-center rounded-full border border-border bg-card text-foreground transition hover:border-emerald-500/50"
            >
              <Phone className="size-4" />
            </a>
          )}
        </header>

        {/* Asymmetric Bento Balance Header */}
        <section className="grid grid-cols-12 gap-2.5">
          <div className="bento-hero col-span-7 rounded-3xl border border-border p-4">
            <p className="text-xs font-medium text-muted-foreground">{copy.kulBaqi}</p>
            <p
              className={`ltr-nums mt-1 text-3xl font-extrabold tracking-tight ${
                customer.balance > 0 ? "text-[var(--udhaar)]" : "text-[var(--wapas)]"
              }`}
            >
              {formatPKR(customer.balance)}
            </p>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {formatDateTime(customer.lastActivityAt, language)}
            </p>
          </div>

          <a
            href={waLink}
            target="_blank"
            rel="noopener noreferrer"
            className="col-span-5 flex flex-col justify-between rounded-3xl border border-emerald-500/45 bg-[var(--wapas-soft)] p-4 transition hover:bg-emerald-500/20"
          >
            <span className="grid size-10 place-items-center rounded-2xl bg-emerald-500 text-emerald-950 shadow-md shadow-emerald-500/30">
              <MessageCircle className="size-5" />
            </span>
            <div>
              <p className="text-xs font-bold text-[var(--wapas)]">WhatsApp</p>
              <p className="text-[11px] text-muted-foreground">{copy.whatsappReminder}</p>
            </div>
          </a>
        </section>

        {/* Inline Phone Adder if missing */}
        {!customer.phone && (
          <form
            onSubmit={handleSavePhone}
            className="flex items-center gap-2 rounded-2xl border border-border bg-card p-3"
          >
            <input
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder={copy.addPhonePlaceholder}
              dir="ltr"
              className="h-10 flex-1 rounded-xl border border-input bg-secondary px-3 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={savingPhone || !phoneInput.trim()}
              className="inline-flex h-10 items-center gap-1 rounded-xl bg-emerald-500 px-3.5 text-xs font-bold text-emerald-950 disabled:opacity-50"
            >
              <Check className="size-3.5" />
              <span>{copy.savePhone}</span>
            </button>
          </form>
        )}

        {/* Spotlight-Lit Inline WhatsApp Reminder Preview */}
        {customer.balance > 0 && (
          <section className="spotlight-card-active space-y-3 rounded-3xl border bg-card p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                {copy.reminderPreview}
              </h2>
              <div
                className="flex items-center rounded-full border border-border bg-secondary p-0.5 text-xs"
                dir="ltr"
              >
                <button
                  type="button"
                  onClick={() => setTone("polite")}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    tone === "polite"
                      ? "bg-emerald-500 text-emerald-950"
                      : "text-muted-foreground"
                  }`}
                >
                  {copy.tonePolite}
                </button>
                <button
                  type="button"
                  onClick={() => setTone("firm")}
                  className={`rounded-full px-3 py-1 font-semibold transition ${
                    tone === "firm"
                      ? "bg-amber-400 text-slate-950"
                      : "text-muted-foreground"
                  }`}
                >
                  {copy.toneFirm}
                </button>
              </div>
            </div>

            <div className="space-y-1.5 rounded-2xl border border-emerald-500/25 bg-[var(--wapas-soft)] p-3.5">
              <p className="text-sm leading-relaxed text-foreground" dir="rtl">
                {messageUrdu}
              </p>
              <p className="border-t border-emerald-500/20 pt-1.5 text-xs leading-relaxed text-muted-foreground" dir="ltr">
                {messageRoman}
              </p>
            </div>

            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-sm font-bold text-emerald-950 shadow-[0_0_24px_-4px_rgba(16,185,129,0.5)] transition hover:bg-emerald-400"
            >
              <MessageCircle className="size-4" />
              <span>{copy.sendOnWhatsapp}</span>
              <ArrowRight className="size-4 rtl:rotate-180" />
            </a>
          </section>
        )}

        {/* Chronological Hisaab History with Undone Audit Trail */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {copy.hisaabHistory}
          </h2>

          {transactions.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-center text-xs text-muted-foreground">
              {copy.noTransactions}
            </div>
          ) : (
            transactions.map((tx) => (
              <div
                key={tx.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3.5 ${
                  tx.undone ? "opacity-55" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-secondary">
                    {sourceIcon(tx.source)}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p
                        className={`truncate text-sm font-semibold text-foreground ${
                          tx.undone ? "line-through" : ""
                        }`}
                      >
                        {tx.item || (tx.type === "payment" ? copy.wapas : copy.udhaar)}
                      </p>
                      {tx.undone && (
                        <span className="shrink-0 rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {copy.cancelled}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {formatDateTime(tx.createdAt, language)}
                    </p>
                  </div>
                </div>

                <span
                  className={`ltr-nums shrink-0 text-sm font-bold ${
                    tx.undone
                      ? "line-through text-muted-foreground"
                      : tx.type === "credit"
                        ? "text-[var(--udhaar)]"
                        : "text-[var(--wapas)]"
                  }`}
                >
                  {tx.type === "credit" ? `+ ${formatPKR(tx.amount)}` : `- ${formatPKR(tx.amount)}`}
                </span>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
