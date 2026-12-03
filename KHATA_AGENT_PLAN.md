# Khata Agent — Build Plan (DevFest Pakistan Buildathon '26)

**Deadline:** Fri 4 Dec 2026, 11:59 PM PKT · **Live judging:** Sun 6 Dec
**Targets:** Main prize + Best Local Solution + Accessibility & Inclusion

---

## 1. Pitch (one line)

Small shopkeepers in Pakistan keep udhaar (credit) in paper registers: slow, error-prone, and they lose money to forgotten dues. **Khata Agent** lets a shopkeeper *just speak* in Urdu / Roman Urdu / Punjabi ("Ahmed ne 500 ka doodh udhaar liya"), and an AI agent updates the ledger, tracks balances, and drafts polite WhatsApp payment reminders. It can also photograph an old paper register and digitize it.

**Why agents (judges ask this):** the agent turns free-form speech into correct ledger actions, resolves ambiguity ("Ahmed" → which Ahmed? asks back), runs several tool calls per command ("Ali ne 300 diye aur 200 ka aata liya" = payment + credit), and decides who to remind first. A form-based app can't do this for a user who can't type.

---

## 2. Scope for the MVP (don't build more than this)

Must have (demo flow):
1. Shopkeeper signs in (phone/Google via Firebase Auth, or a simple shop PIN).
2. Hold mic button → speak Urdu → agent records entries → spoken + on-screen confirmation in Urdu.
3. Customer list with balances (who owes what), customer detail with history.
4. "Kis kis se paise lene hain?" → agent answers with a summary.
5. "Ahmed ko reminder bhejo" → agent drafts Urdu message → opens `wa.me` link with it pre-filled (user taps send; no WhatsApp API needed).
6. Photo of a paper khata page → Gemini vision extracts rows → user confirms → saved.

Nice to have (only if time remains): daily summary, undo last entry, Urdu number reading of totals, English/Urdu UI toggle.

Out of scope: payments, multi-shop, inventory, WhatsApp Business API.

---

## 3. Architecture

```
Phone browser (Next.js PWA)
  ├─ Mic (MediaRecorder → webm/ogg audio blob)
  ├─ Camera / file input (register photo)
  └─ Text input fallback
        │  POST /api/agent  {audio | text | image, conversationId}
        ▼
Next.js Route Handler (server, Cloud Run)
  └─ Agent loop (Gemini via @google/genai, Vertex AI mode)
       ├─ tools → Firestore (customers, transactions)
       └─ returns { replyUrdu, replyRoman, actions[], updatedCustomers }
        ▼
Browser: shows reply card + speaks it (Gemini TTS or speechSynthesis 'ur-PK')
```

- **Framework:** Next.js (App Router) + TypeScript + Tailwind. Single repo, single Cloud Run service.
- **AI:** `@google/genai` with `{ vertexai: true, project, location }`, so usage bills to your **GCP credits** (required for submission). Model via env `GEMINI_MODEL` (the SDK README currently uses `gemini-3.8-flash`; pick the current Flash model in the Vertex console).
- **Speech in:** send the audio blob straight to Gemini as `inlineData` (mimeType `audio/webm`). Gemini understands Urdu speech, so you don't need a separate STT service.
- **Speech out:** start with browser `speechSynthesis` (voice `ur-PK` if available); upgrade to Gemini TTS / Cloud TTS if time allows.
- **DB:** Firestore (Native mode).
- **Auth:** Firebase Auth (Google sign-in is quickest). Every Firestore doc is scoped under `shops/{uid}`.
- **Deploy:** Cloud Run (`gcloud run deploy --source .`), with `output: 'standalone'` in `next.config`.

---

## 4. Data model (Firestore)

```
shops/{shopId}
  name, ownerName, language: 'ur' | 'roman' , createdAt

shops/{shopId}/customers/{customerId}
  name            // "Ahmed Bhai"
  aliases[]       // ["ahmed", "احمد", "ahmad doodh wala"]
  phone?          // "+923001234567"
  balance         // number, PKR. positive = customer owes shop
  lastActivityAt

shops/{shopId}/transactions/{txId}
  customerId
  type: 'credit' | 'payment'   // credit = udhaar diya, payment = paise wapas
  amount                        // PKR, integer
  item?                         // "doodh", "aata 5kg"
  note?
  source: 'voice' | 'text' | 'photo'
  rawInput                      // what the user said (transcript) — for audit/undo
  createdAt
  undone: boolean
```

Update `balance` with a Firestore **transaction** whenever you write a tx, so balance and history can't drift apart.

---

## 5. The agent

### 5.1 Tools (function declarations)

| Tool | Params | Does |
|---|---|---|
| `find_customer` | `name: string` | Fuzzy match on name + aliases (lowercase, strip "bhai/sahab/baji", Urdu↔Roman). Returns 0..n matches with balances. |
| `create_customer` | `name, phone?` | New customer. Agent should only call this after confirming it's a new person. |
| `add_credit` | `customerId, amount, item?, note?` | Udhaar entry; balance += amount. |
| `record_payment` | `customerId, amount, note?` | Payment; balance -= amount. |
| `get_balance` | `customerId` | Balance + last 5 transactions. |
| `list_dues` | `minAmount?, limit?, sortBy: 'amount'\|'oldest'` | Who owes money. |
| `undo_last` | — | Marks the last tx `undone`, reverses the balance. |
| `draft_reminder` | `customerId, tone: 'polite'\|'firm'` | Returns `{ messageUrdu, waLink }` (`https://wa.me/<phone>?text=<encoded>`). |
| `extract_ledger_from_image` | (image passed in message) | Not a tool. Handle it in the same agent call: the model reads the photo and returns proposed rows, and the UI asks the user to confirm before writing. |

### 5.2 Loop (server, `/api/agent`)

```ts
contents = [...history, { role: 'user', parts: [audioOrTextOrImagePart] }]
for (i = 0; i < 6; i++) {
  res = await ai.models.generateContent({ model, contents,
          config: { systemInstruction, tools: [{ functionDeclarations }] } })
  if (!res.functionCalls?.length) break
  contents.push(res.candidates[0].content)
  results = await Promise.all(res.functionCalls.map(runTool))   // scoped to shopId
  contents.push({ role: 'user', parts: results.map(r => ({ functionResponse: { name, response: r } })) })
}
return { reply: res.text, actions: executedTools, customers: touched }
```

- Keep conversation history (last ~10 turns) in Firestore `shops/{id}/sessions/{sessionId}` or client state so follow-ups work ("haan wahi Ahmed").
- Server validates every tool arg: amount must be a positive integer below a sane max (e.g. 1,000,000), and the customer must belong to this shop. **Never trust the model for money math.** Balances are computed in code.

### 5.3 System prompt (starting point)

```
You are "Munshi", a bookkeeping assistant for a small Pakistani shop (kiryana / dukaan).
The shopkeeper speaks Urdu, Roman Urdu, Punjabi or mixed English.
Your job: keep the udhaar khata (credit ledger) accurate using the tools.

Rules:
- "udhaar liya / le gaya / likh do" = add_credit. "paise diye / jama karaye / wapas kiye" = record_payment.
- Understand amounts like "paanch sau" = 500, "dhai hazaar" = 2500, "sawa sau" = 125, "dedh" = 1.5x.
- One sentence may contain several actions — do all of them.
- Always find_customer first. If several matches, ask which one (mention balances). If none, ask
  whether to add a new customer. Never guess.
- Never invent amounts. If amount is missing or unclear, ask.
- After acting, reply in SHORT simple Urdu (1–2 sentences) stating what you recorded and the new balance,
  e.g. "Ahmed bhai ke 500 rupay udhaar likh diye. Ab total 1,700 baqi hain."
- Reply in the same script the user used (Urdu script for Urdu speech; Roman if they typed Roman).
- For reminders, be respectful (use "aap", "bhai/baji"), never threatening.
```

---

## 6. API routes

| Route | Method | Purpose |
|---|---|---|
| `/api/agent` | POST (multipart: `audio` \| `text` \| `image`, `sessionId`) | Runs the agent loop, returns reply + actions |
| `/api/customers` | GET | List with balances (for the home screen) |
| `/api/customers/[id]` | GET | Detail + transactions |
| `/api/ledger/import` | POST | Commit confirmed rows from photo extraction |

All routes check the Firebase ID token (`Authorization: Bearer`) with `firebase-admin` → `shopId = uid`.

---

## 7. UI (mobile-first, accessibility counts for an award)

**Screens**
1. **Home:** big total "Kul baqi: Rs 45,200"; customer list sorted by amount owed; **giant round mic button** fixed at the bottom (hold to talk); small keyboard and camera icons beside it.
2. **Agent reply card:** slides up after each command: the reply text, the actions taken as chips (`+500 Ahmed`, `-300 Ali`), and an **Undo** button. The reply is read aloud automatically.
3. **Customer detail:** balance, history, "Reminder bhejo" (WhatsApp) button, call button.
4. **Photo import:** a preview table of extracted rows with editable cells, then a "Sab save karo" button.

**Accessibility & inclusion (say this explicitly in the pitch)**
- Voice-first: the whole app works without reading or typing, for shopkeepers with low literacy.
- Urdu script with a proper font (Noto Nastaliq Urdu for headings, Noto Naskh Arabic for body), `dir="rtl"` where relevant.
- Large tap targets (≥ 48px), high contrast, numbers shown as both digits and spoken.
- Every voice action is confirmed aloud and on screen, and can be undone.
- Works on cheap Android phones over 3G: small bundle, compressed audio, PWA installable.

---

## 8. Build order and timeline (~36h)

| When | Task | Done when |
|---|---|---|
| Thu 3 Dec, eve (3h) | GCP project + credits linked, Vertex AI API + Firestore enabled, service account; Next.js scaffold; Firebase Auth | You can sign in and see an empty list |
| Thu night (4h) | Firestore data layer + tools + agent loop with **text** input | Typing "Ahmed ne 500 udhaar liya" updates Firestore correctly |
| Fri morning (3h) | Voice in (MediaRecorder → Gemini) + spoken reply | Speaking works end to end on your phone |
| Fri midday (3h) | Home / detail / reply card UI, undo, WhatsApp reminder | Full demo flow works |
| Fri afternoon (2h) | Photo import | One register photo becomes rows |
| Fri 4–6 PM | **Deploy to Cloud Run**, test on a real phone, seed demo data | Public URL works |
| Fri 6–9 PM | README, credit screenshots, **record demo video** | All submission items ready |
| Fri 9–11:59 PM | Buffer, then submit | Form submitted |

Cut photo import first if you're running late. Voice plus the ledger is the core.

---

## 9. Testing checklist (do these on a real phone)

- [ ] "Ahmed ne 500 ka doodh udhaar liya" → credit 500, item doodh
- [ ] "Ali ne 300 wapas diye aur 200 ka aata le gaya" → 2 actions
- [ ] "dhai hazaar" → 2500; "sawa sau" → 125
- [ ] Two customers named Ahmed → agent asks which
- [ ] Unknown name → agent asks to create
- [ ] No amount said → agent asks
- [ ] "Galti ho gayi, wapas karo" → undo works, balance restored
- [ ] "Sab se zyada kis ne dene hain?" → correct ranking
- [ ] Reminder opens WhatsApp with Urdu text and the right number
- [ ] A request from another shop's token can't read or modify this shop's data

---

## 10. Deploy (Cloud Run)

```bash
gcloud config set project <PROJECT_ID>
gcloud services enable run.googleapis.com aiplatform.googleapis.com firestore.googleapis.com cloudbuild.googleapis.com
gcloud firestore databases create --location=asia-south1
gcloud run deploy khata-agent --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars GOOGLE_CLOUD_PROJECT=<PROJECT_ID>,GOOGLE_CLOUD_LOCATION=us-central1,GEMINI_MODEL=<model>
```

- On Cloud Run, the service account authenticates to Vertex AI and Firestore automatically, so **no API keys in code**. Grant it the `Vertex AI User` and `Cloud Datastore User` roles.
- Firebase web config (public) goes in `NEXT_PUBLIC_FIREBASE_*` env vars at build time.
- Keep `.env*` in `.gitignore`. The GitHub repo is public for judging.

---

## 11. Submission checklist

- [ ] GitHub repo (public), README with problem, solution, architecture diagram, how to run, agent design
- [ ] Deployed Cloud Run URL
- [ ] **Credits proof:** screenshot of the credit redemption plus the Billing → Reports page showing Vertex AI / Cloud Run / Firestore usage, and one paragraph on what each was used for
- [ ] Demo video (2–3 min): problem (paper khata photo), live voice demo, multi-action sentence, ambiguity handling, WhatsApp reminder, photo import, closing on impact
- [ ] Project name + description

## 12. Pitch talking points for live judging (map to criteria)

- **Idea & Uniqueness:** millions of kiryana stores still use paper khata, and existing apps need typing in English. This one works by speaking in Urdu.
- **End-to-end:** show the full flow live from voice to WhatsApp.
- **UI/UX:** one big button; usable without reading.
- **Shippability:** deployed on Cloud Run, Firestore, auth, per-shop data isolation, undo, audit trail (`rawInput`).
- **Use of agents:** a single tool-using agent with multimodal input (voice + vision). Explain that you chose one well-built agent on purpose; the brief says that's fine.
