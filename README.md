# Khata Agent ("Munshi") — Voice-First AI Udhaar Ledger

**DevFest Pakistan Buildathon '26** · *Targets: Main Prize · Best Local Solution · Accessibility & Inclusion*

**Live App (Cloudflare Edge):** https://munshi.khata-agent.workers.dev  
**Cloud Run Origin (`asia-south1`):** https://khata-agent-1048206431684.asia-south1.run.app

---

## 1. The Problem

Millions of small *kiryana* (grocery) shopkeepers in Pakistan track customer credit (*udhaar*) in handwritten paper registers. Paper ledgers are slow, error-prone, hard to audit, and lead to real revenue loss from forgotten dues. Existing digital ledger apps require typing in English or navigating multi-step forms — unusable for shopkeepers who have low reading/typing literacy or busy hands behind the counter.

## 2. The Solution

**Khata Agent ("Munshi")** lets a shopkeeper simply **speak** in Urdu, Roman Urdu, Punjabi, or mixed English — *"Ahmed ne 500 ka doodh udhaar liya"* or *"Ali ne 300 wapas diye aur 200 ka aata le gaya"* — and a multimodal Gemini AI agent updates the shop's Firestore ledger transactionally, speaks back a confirmation in Urdu, drafts respectful WhatsApp payment reminders (`wa.me`), and digitizes photos of old paper khata pages via Gemini Vision.

### Why Agents (Not Forms)?
- **Unstructured Speech → Structured Multi-Tool Actions:** A single sentence like *"Ali ne 300 wapas diye aur 200 ka aata le gaya"* automatically triggers `find_customer` → `record_payment(300)` + `add_credit(200)` in one turn.
- **Ambiguity Resolution:** If two customers share a name (*Ahmed Doodh Wala* and *Ahmed Tailor*), Munshi never guesses — it asks back with each customer's balance and surfaces 1-tap disambiguation cards.
- **Pakistani Spoken Numerals:** Understands *"paanch sau"* (`500`), *"dhai hazaar"* (`2500`), *"sawa sau"* (`125`), and *"dedh hazaar"* (`1500`).
- **Server-Side Money Safety:** The model never performs balance arithmetic — every balance update runs inside an atomic Firestore `runTransaction` with strict integer validation (`1..1,000,000` PKR) and 1-tap `undo_last`.

---

## 3. Architecture

```mermaid
flowchart LR
    U["Shopkeeper Phone (Next.js PWA)<br/>Voice Orb · Keyboard · Camera"] -->|"Bearer Firebase ID Token<br/>POST /api/agent (audio / text / image)"| CR["Next.js App Router on Cloud Run<br/>(asia-south1 · node:22-slim)"]
    CR -->|"Vertex AI SDK (@google/genai)<br/>gemini-3.8-flash @ global"| V["Vertex AI Gemini"]
    V -->|"Tool calls (up to 6 turns)"| CR
    CR -->|"Transactional Ledger<br/>shops/{uid}/customers & transactions"| FS["Cloud Firestore<br/>(asia-south1)"]
    CR -->|"Reply + Action Chips + wa.me link"| U
    U -->|"Spoken Urdu TTS (ur-PK) &<br/>1-tap WhatsApp Reminder"| WA["WhatsApp (wa.me)"]
```

### Tech Stack
- **Frontend:** Next.js 15 (App Router, `output: "standalone"`), React 19, TypeScript, Tailwind CSS v4, Framer Motion, adapted **21st.dev** Voice Orb (`#47299`) & Morphing Dynamic Island (`#47262`).
- **AI Engine:** `@google/genai` in **Vertex AI mode** (`gemini-3.8-flash` @ `location=global`) for direct audio understanding (no separate STT pipeline), tool calling, and Vision register OCR.
- **Database & Auth:** Cloud Firestore (Native mode, `asia-south1`) + Firebase Authentication (Google Sign-In) with strict per-shop `shops/{uid}` isolation.
- **Package Manager & CI/CD:** **Bun (`1.4.5`)** (`bun.lock`, `bun test`, Bun multi-stage Docker build + Node.js 22 runtime) + GitHub Actions CI/CD + Google Cloud Run.

---

## 4. Munshi Agent Design

| Tool | Purpose | Safety Guardrail |
|---|---|---|
| `find_customer` | Fuzzy search by name & aliases (strips *bhai/baji/sahab*, Urdu↔Roman normalization) | Always invoked before any write; surfaces disambiguation if multiple matches |
| `create_customer` | Creates new customer under `shops/{uid}/customers` | Only called after explicit shopkeeper confirmation |
| `add_credit` | Records *udhaar* (`balance += amount`) | Atomic Firestore `runTransaction`; positive integer `1..1,000,000` |
| `record_payment` | Records *paise wapas* (`balance -= amount`) | Atomic Firestore `runTransaction`; server-computed math only |
| `get_balance` | Returns current PKR balance + last 5 active entries | Scoped strictly to authenticated `shopId` |
| `list_dues` | Ranks customers who owe money (`amount` or `oldest`) | Excludes settled/cleared balances |
| `undo_last` | Marks latest active transaction `undone: true` & reverses balance | Monotonic timestamp ordering + full audit trail kept visible |
| `draft_reminder` | Generates polite (*Naram*) or firm (*Sakht*) Urdu + Roman WhatsApp reminder | Returns `wa.me` deep link — user taps Send (no WhatsApp API required) |
| **Register Photo OCR** | Multimodal Gemini Vision JSON extraction on `POST /api/agent` (`image`) | Shown as editable mobile cards before committing via `POST /api/ledger/import` |

---

## 5. UI/UX & Accessibility Highlights

- **Voice-First Hybrid Control:** Giant glowing emerald **Voice Orb** supports both **Hold-to-Talk** (WhatsApp voice-note feel) and **Tap-to-Start / Tap-to-Stop** (accessible for longer multi-action sentences or motor accessibility), with live Web Audio amplitude feedback.
- **Bilingual & True RTL:** Instant **`Roman | اردو`** header switch flips the entire layout between LTR Roman Urdu (`Plus Jakarta Sans`) and full RTL Urdu (`dir="rtl"`, `Noto Nastaliq Urdu` headings + `Noto Naskh Arabic` body) while keeping PKR numbers cleanly LTR-isolated (`tabular-nums`).
- **Darkmatter Obsidian + Sunlight Light Toggle:** High-contrast dark default for instant legibility plus a 1-tap Warm Paper Daylight Light mode for bright outdoor shop counters.
- **Zero-Literacy Safety Net:** Every action is spoken aloud (`ur-PK` TTS), displayed as color-coded chips (`+Rs` Rose / `-Rs` Emerald), and reversible with 1-tap **Undo**.
- **Built for Budget Android over 3G:** Installable PWA (`manifest.json`), lightweight `218 kB` First Load JS, and 1-tap **Load Demo Dukaan** onboarding (including two *Ahmed* customers for live judging).

---

## 6. Admin Control Plane (`/admin`) & Telemetry

A role-gated operational control plane is built directly into `/admin`, `/admin/shops`, and `/admin/audit`:
- **Dual-Factor Access Control:** Enforces `verifyIdToken(token, true)` + Firebase custom claim `admin: true` (provisioned offline via `bun run admin:grant <email>`) + server-side `ADMIN_ALLOWLIST_EMAILS` / `ADMIN_ALLOWLIST_UIDS`.
- **Low-Cost Atomic Rollups:** Every agent turn and photo import updates `admin_metrics/daily/days/{YYYY-MM-DD}` via `FieldValue.increment` and writes PII-free, TTL-expiring entries to `admin_audit_logs` (never storing raw audio, register images, or customer phone numbers).
- **Shop Governance:** Searchable tenant directory with `Active / Suspended` status toggle (enforced on all shop API routes with `403 Forbidden`) + CSV audit export + deep links to GCP Billing, Cloud Logging, and Vertex AI metrics.

---

## 7. Google Cloud Services Used (Credits Proof Summary)

- **Vertex AI (`aiplatform.googleapis.com`):** Powers Munshi's multimodal `gemini-3.8-flash` (`location=global`) agent loop for direct Urdu/Roman Urdu/Punjabi speech comprehension, 8-tool ledger orchestration, and Vision OCR of handwritten khata pages.
- **Cloud Run (`run.googleapis.com`):** Hosts the containerized standalone Next.js PWA and API server in `asia-south1` (Mumbai, low latency to Pakistan) with automatic IAM service-account authentication and zero hardcoded API keys.
- **Cloud Firestore (`firestore.googleapis.com`):** Native-mode transactional NoSQL database in `asia-south1` storing per-shop ledgers (`shops/{uid}`), conversation history sessions, and atomic admin daily telemetry rollups.
- **Cloud Build & Artifact Registry (`cloudbuild.googleapis.com`, `artifactregistry.googleapis.com`):** Builds and stores the Bun-compiled, Node.js 22 standalone production container images.

---

## 8. Running Locally (Bun)

### Prerequisites
- [Bun](https://bun.sh) `>= 1.4`
- Google Cloud CLI (`gcloud`) authenticated with Application Default Credentials:
  ```bash
  gcloud auth application-default login
  gcloud auth application-default set-quota-project <YOUR_PROJECT_ID>
  ```

### Setup & Run
```bash
bun install
cp .env.local.example .env.local
# Fill in your GOOGLE_CLOUD_PROJECT and NEXT_PUBLIC_FIREBASE_* values in .env.local

bun run dev
```
Open http://localhost:3000, sign in with Google, and tap **Demo Dukaan Load Karein** to test immediately.

### Granting Admin Access (Optional)
After signing in once with Google:
```bash
bun run admin:grant your-email@example.com
```
Sign out and sign back in to refresh your ID token, then visit `/admin`.

---

## 9. Testing & CI/CD

```bash
bun run typecheck      # TypeScript strict check
bun run lint           # ESLint 9 flat config
bun run test:coverage  # 50 unit, service, API route & React component tests with LCOV coverage
bun run build          # Production standalone Next.js build
bunx playwright install chromium && bun run test:e2e  # Mobile & desktop E2E tests
```

GitHub Actions workflows in `.github/workflows/`:
- [ci.yml](.github/workflows/ci.yml): PR & `main` typecheck, lint, Bun coverage suite, build, and Playwright E2E.
- [deploy-cloud-run.yml](.github/workflows/deploy-cloud-run.yml): Keyless GCP Workload Identity Federation deploy to Cloud Run + automated `200`/`401` smoke verification.
- [live-ai-smoke.yml](.github/workflows/live-ai-smoke.yml): Nightly live Vertex AI + Firestore smoke test (`scripts/smoke-live-vertex.ts`) with ephemeral shop cleanup.

---

## 10. Deploying to Cloud Run

```bash
# 1. Build & push container image with public Firebase web config build args
gcloud builds submit --project <PROJECT_ID> --region asia-south1 --config cloudbuild.yaml \
  --substitutions="_IMAGE=asia-south1-docker.pkg.dev/<PROJECT_ID>/khata-agent/web:v1,_NEXT_PUBLIC_FIREBASE_API_KEY=...,_NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...,_NEXT_PUBLIC_FIREBASE_PROJECT_ID=<PROJECT_ID>,_NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=...,_NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...,_NEXT_PUBLIC_FIREBASE_APP_ID=..." .

# 2. Deploy to Cloud Run (Warm Production Profile)
gcloud run deploy khata-agent --project <PROJECT_ID> --region asia-south1 \
  --image asia-south1-docker.pkg.dev/<PROJECT_ID>/khata-agent/web:v1 \
  --allow-unauthenticated --port 8080 \
  --execution-environment gen2 --cpu 2 --memory 1Gi \
  --cpu-boost --min-instances 1 --max-instances 10 \
  --concurrency 25 --timeout 60s --no-cpu-throttling \
  --startup-probe "httpGet.path=/api/health,httpGet.port=8080,initialDelaySeconds=1,periodSeconds=2,timeoutSeconds=2,failureThreshold=15" \
  --update-env-vars "GOOGLE_CLOUD_PROJECT=<PROJECT_ID>,GOOGLE_CLOUD_LOCATION=global,GEMINI_MODEL=gemini-3.8-flash,KEEP_ALIVE_TIMEOUT=65000,NODE_OPTIONS=--max-old-space-size=768,AUDIT_RETENTION_DAYS=90,ADMIN_ALLOWLIST_EMAILS=<YOUR_EMAIL>"
```

After deploying, add your `*.run.app` hostname once under **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In works on mobile and desktop browsers.
