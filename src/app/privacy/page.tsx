import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "@/components/ui/brand-mark";

export const metadata: Metadata = {
  title: "Privacy Policy — Khata Agent",
  description:
    "How Khata Agent (Munshi) collects, uses, and protects Google account information and shopkeeper ledger data.",
};

const CONTACT_EMAIL = "aunmohammad254@gmail.com";
const LAST_UPDATED = "December 4, 2026";

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-dvh bg-background px-5 py-8 text-foreground">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header className="flex items-center justify-between gap-4 border-b border-border pb-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground transition hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            <span>Back to Khata Agent</span>
          </Link>

          <div className="flex items-center gap-2">
            <BrandMark size={22} className="shrink-0 text-primary" />
            <span className="text-sm font-bold tracking-tight">Khata Agent</span>
          </div>
        </header>

        <main className="space-y-6 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Privacy Policy</h1>
            <p className="text-xs text-muted-foreground">Last updated: {LAST_UPDATED}</p>
            <p className="pt-2 text-sm leading-relaxed text-muted-foreground">
              Khata Agent (&ldquo;Munshi&rdquo;) is a voice-first credit ledger (udhaar khata)
              application designed for shopkeepers. This Privacy Policy explains what information we
              collect, how we use it, and your choices regarding your data.
            </p>
          </div>

          <section className="space-y-2">
            <h2 className="text-base font-bold">1. Information We Collect</h2>
            <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
              <li>
                <strong className="text-foreground">Google Account Information:</strong> When you
                sign in with Google via Firebase Authentication, we request only basic sign-in
                scopes (<code className="text-xs text-foreground">openid</code>,{" "}
                <code className="text-xs text-foreground">email</code>, and{" "}
                <code className="text-xs text-foreground">profile</code>). We receive your Google
                user ID, display name, email address, and profile photo to create and secure your
                shop account.
              </li>
              <li>
                <strong className="text-foreground">Shop &amp; Ledger Records:</strong> Customer
                names, optional phone numbers, aliases, credit and payment amounts, item notes, and
                transaction history that you enter or confirm.
              </li>
              <li>
                <strong className="text-foreground">Voice &amp; Register Photo Inputs:</strong>{" "}
                Voice recordings and photos of paper khata registers that you submit are transmitted
                to Google Cloud Vertex AI (Gemini) solely to transcribe your command or extract
                ledger rows for your review. Raw audio and image uploads are processed in memory and
                are not stored permanently by Khata Agent.
              </li>
              <li>
                <strong className="text-foreground">Operational Telemetry:</strong> Request counts,
                latency, and error status metadata used to enforce rate limits and keep the service
                reliable. Operational audit logs are retained for up to 90 days.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold">2. How We Use Information</h2>
            <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
              <li>Authenticate your account and isolate your shop&apos;s ledger data.</li>
              <li>Record, update, search, and undo credit and payment entries at your direction.</li>
              <li>
                Draft optional WhatsApp payment reminder links (<code className="text-xs text-foreground">wa.me</code>)
                that open directly on your device — Khata Agent never sends messages automatically
                on your behalf.
              </li>
              <li>Prevent abuse, enforce rate limits, and troubleshoot service errors.</li>
            </ul>
            <p className="pt-1 text-sm leading-relaxed text-muted-foreground">
              We do not sell your personal data, share it with third-party advertisers, or use your
              Google user data for advertising or unrelated AI training.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold">3. Storage, Security &amp; Third-Party Services</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Khata Agent runs on Google Cloud Platform and uses Firebase Authentication, Cloud
              Firestore, Vertex AI, and Cloud Run to deliver core functionality. All network traffic
              is encrypted in transit over HTTPS/TLS, and every shop&apos;s ledger records are
              isolated to its authenticated account ID.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold">4. Data Retention &amp; Deletion</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Your ledger records remain stored for as long as you maintain your account. You can
              revoke Khata Agent&apos;s access to your Google account at any time from your Google
              Account security settings, and you may request permanent deletion of your shop profile
              and all associated ledger data by emailing us.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold">5. Contact</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              If you have questions about this Privacy Policy or would like to request data export
              or deletion, contact us at{" "}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="font-medium text-primary underline underline-offset-4 hover:opacity-80"
              >
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </main>
      </div>
    </div>
  );
}
