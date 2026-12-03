"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, CheckCircle2, Plus, Trash2, Upload, X } from "lucide-react";
import { useAppPreferences } from "@/components/providers/app-preferences-provider";
import { useAuth } from "@/components/providers/auth-provider";
import { MorphingDynamicIsland } from "@/components/ui/morphing-dynamic-island";
import type { AgentResponse, CustomerListResponse, ExtractedLedgerRow, TransactionType } from "@/lib/types";
import { formatPKR } from "@/lib/utils";

interface PhotoImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (summary: CustomerListResponse, count: number) => void;
}

export function PhotoImportModal({ open, onClose, onImported }: PhotoImportModalProps) {
  const { language, copy } = useAppPreferences();
  const { authedFetch } = useAuth();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [scanning, setScanning] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [rows, setRows] = React.useState<ExtractedLedgerRow[]>([]);
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const reset = React.useCallback(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRows([]);
    setMessage(null);
    setError(null);
    setScanning(false);
    setSaving(false);
  }, [previewUrl]);

  React.useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setMessage(null);
    setRows([]);

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setScanning(true);

    try {
      const form = new FormData();
      form.append("image", file);
      form.append("language", language);

      const res = await authedFetch("/api/agent", {
        method: "POST",
        body: form,
      });
      const data = (await res.json()) as AgentResponse & {
        error?: string;
        retryAfterSec?: number;
      };
      if (res.status === 429) {
        const retryHeader = Number(res.headers.get("Retry-After"));
        const retrySec =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? retryHeader
            : typeof data.retryAfterSec === "number" && data.retryAfterSec > 0
              ? data.retryAfterSec
              : 30;
        throw new Error(data.error || copy.rateLimited(Math.ceil(retrySec)));
      }
      if (!res.ok) throw new Error(data.error || "Could not read photo.");

      setRows(data.extractedRows || []);
      setMessage(data.reply);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to extract ledger rows.");
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const updateRow = (id: string, patch: Partial<ExtractedLedgerRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const deleteRow = (id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const addBlankRow = () => {
    setRows((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        customerName: "",
        type: "credit",
        amount: 0,
        item: "",
      },
    ]);
  };

  const validRows = rows.filter((r) => r.customerName.trim().length > 0 && r.amount >= 1);
  const netChange = validRows.reduce(
    (sum, r) => sum + (r.type === "credit" ? r.amount : -r.amount),
    0
  );

  const handleSaveAll = async () => {
    if (validRows.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await authedFetch("/api/ledger/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: validRows.map(({ customerName, type, amount, item, note }) => ({
            customerName,
            type,
            amount,
            item,
            note,
          })),
        }),
      });
      const data = (await res.json()) as CustomerListResponse & {
        importedCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Import failed.");
      onImported(data, data.importedCount ?? validRows.length);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save entries.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-xl"
        >
          <div className="mx-auto flex h-full w-full max-w-md flex-col px-4 py-4">
            {/* Dynamic Island Status */}
            <div className="mb-3">
              <MorphingDynamicIsland
                state={scanning ? "processing" : rows.length > 0 ? "complete" : "idle"}
                title={
                  scanning
                    ? copy.photoScanning
                    : rows.length > 0
                      ? `Gemini Vision · ${rows.length} Entries`
                      : copy.photoImportTitle
                }
                subtitle={scanning ? "Gemini Vision OCR" : message || undefined}
              />
            </div>

            {/* Header */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="grid size-10 place-items-center rounded-full border border-border bg-card text-foreground"
                >
                  <X className="size-4" />
                </button>
                <h2 className="urdu-heading text-base font-bold">{copy.photoImportTitle}</h2>
              </div>

              {previewUrl && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground"
                >
                  <Camera className="size-3.5" />
                  <span>{copy.retake}</span>
                </button>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />

            {/* Main Scroll Area */}
            <div className="flex-1 space-y-3 overflow-y-auto pb-28">
              {!previewUrl ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="bento-hero flex min-h-[260px] w-full flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-emerald-500/45 p-6 text-center transition hover:border-emerald-400"
                >
                  <span className="grid size-16 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                    <Upload className="size-7" />
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">{copy.photoPickPrompt}</p>
                    <p className="text-xs text-muted-foreground">
                      JPG / PNG · Urdu, Roman Urdu &amp; English registers supported
                    </p>
                  </div>
                </button>
              ) : (
                <div className="bento-hero flex items-center gap-3 rounded-2xl border border-border p-3">
                  <img
                    src={previewUrl}
                    alt="Khata page preview"
                    className="h-16 w-14 shrink-0 rounded-xl border border-border object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                      <CheckCircle2 className="size-3.5" />
                      <span>{scanning ? copy.photoScanning : copy.photoParsed}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{copy.photoHint}</p>
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400">
                  {error}
                </div>
              )}

              {/* Stacked Editable Mobile Cards */}
              {rows.length > 0 && (
                <div className="space-y-2.5">
                  {rows.map((row) => (
                    <div
                      key={row.id}
                      className="space-y-2.5 rounded-2xl border border-border bg-card p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          value={row.customerName}
                          onChange={(e) => updateRow(row.id, { customerName: e.target.value })}
                          placeholder="Customer name"
                          className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground"
                        />
                        <div
                          className="flex shrink-0 items-center rounded-full border border-border bg-secondary p-0.5 text-xs"
                          dir="ltr"
                        >
                          {(["credit", "payment"] as TransactionType[]).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => updateRow(row.id, { type: t })}
                              className={`rounded-full px-2.5 py-1 font-medium transition ${
                                row.type === t
                                  ? t === "credit"
                                    ? "bg-rose-500 text-white"
                                    : "bg-emerald-500 text-emerald-950"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {t === "credit" ? copy.udhaar : copy.wapas}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 border-t border-border pt-2.5">
                        <div className="flex items-center gap-1 rounded-xl border border-input bg-secondary px-2.5 py-1.5" dir="ltr">
                          <span className="text-xs text-muted-foreground">Rs</span>
                          <input
                            type="number"
                            min={1}
                            max={1000000}
                            value={row.amount || ""}
                            onChange={(e) =>
                              updateRow(row.id, {
                                amount: Math.max(0, Math.round(Number(e.target.value) || 0)),
                              })
                            }
                            className="ltr-nums w-20 bg-transparent text-xs font-bold text-foreground outline-none"
                          />
                        </div>
                        <input
                          value={row.item || ""}
                          onChange={(e) => updateRow(row.id, { item: e.target.value })}
                          placeholder="Item (optional)"
                          className="min-w-0 flex-1 rounded-xl border border-input bg-secondary px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                        />
                        <button
                          type="button"
                          onClick={() => deleteRow(row.id)}
                          aria-label="Remove row"
                          className="grid size-9 shrink-0 place-items-center rounded-xl text-rose-400 transition hover:bg-rose-500/15"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={addBlankRow}
                    className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border py-2.5 text-xs font-medium text-muted-foreground transition hover:border-emerald-500/45 hover:text-foreground"
                  >
                    <Plus className="size-4" />
                    <span>Add Row</span>
                  </button>
                </div>
              )}
            </div>

            {/* Sticky Bottom Confirmation */}
            {rows.length > 0 && (
              <div className="sticky bottom-0 -mx-4 border-t border-border bg-card/95 p-4 backdrop-blur-xl">
                <div className="mb-2.5 flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">{copy.netChange}</span>
                  <span
                    className={`ltr-nums font-bold ${
                      netChange >= 0 ? "text-[var(--udhaar)]" : "text-[var(--wapas)]"
                    }`}
                  >
                    {netChange >= 0 ? `+${formatPKR(netChange)}` : formatPKR(netChange)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={saving || validRows.length === 0}
                  onClick={handleSaveAll}
                  className="h-12 w-full rounded-2xl bg-emerald-500 text-sm font-bold text-emerald-950 shadow-[0_0_24px_-4px_rgba(16,185,129,0.5)] transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {saving ? copy.saving : copy.saveAll(validRows.length)}
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
