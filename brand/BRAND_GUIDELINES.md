# Khata Agent ("Munshi") — Brand & Logo Guidelines

A compact, practical guide for using the **Khata Agent** logo consistently across mobile, web, pitch decks, social media, and print.

---

## 1. The Mark — *Bol Khata (Voice Bubble)*

- **Concept:** A circular voice-note orb (echoing both the app's glowing Voice Orb and the WhatsApp voice-note gesture Pakistani shopkeepers already trust) holding an open *khata* ledger in negative space.
- **Wordless clarity:** The symbol reads without Latin literacy and pairs equally well with **Khata Agent**, **Munshi**, and **منشی**.
- **Geometry:** Built from 15 anchor points on a 256×256 grid (zero live `<text>` in any lockup; all letterforms in *Khata Agent* are custom outlined vector paths).

### Approved Versions (`brand/svg/` & `brand/png/`)

| Version | Files | Best Used For |
|---|---|---|
| **Horizontal lockup** | `khata-agent-horizontal-dark.svg`, `khata-agent-horizontal-light.svg` | App headers, website navigation, GitHub README, pitch slides |
| **Stacked lockup** | `khata-agent-stacked-dark.svg`, `khata-agent-stacked-light.svg` | Splash screens, posters, square cards, DevFest title slides |
| **Symbol only** | `khata-agent-symbol-emerald-dark.svg`, `khata-agent-symbol-emerald-light.svg` | In-app top bars, WhatsApp/social avatars, watermarks |
| **App icon tiles** | `khata-agent-app-icon-obsidian.svg`, `khata-agent-app-icon-emerald.svg`, `khata-agent-app-icon-maskable.svg` | Android/iOS PWA icons, Play Store listing |
| **Small-size cut (16–24 px)** | `khata-agent-favicon.svg`, `khata-agent-symbol-small.svg`, `favicon.ico` | Browser tabs and compact UI indicators (opened spine & larger inner pages) |
| **One-colour & Reversed** | `*-black.svg`, `*-white.svg`, `*-currentcolor.svg` | Stamps, receipts, single-ink print, embroidery, dark overlays (white symbol is thinned ~2.5% to offset irradiation) |

---

## 2. Clear Space

Keep an empty clear zone of **1 × `x`** on all four sides around the logo, where **`x` = the width of the central ledger spine pillar** (or **¼ of the symbol height**). Never crowd the mark with text, buttons, or borders.

---

## 3. Minimum Sizes

| Lockup | Digital (Screen) | Print |
|---|---|---|
| **Horizontal lockup** | `112 px` wide | `28 mm` wide |
| **Stacked lockup** | `72 px` wide | `20 mm` wide |
| **Symbol only** | `16 px` *(use `khata-agent-symbol-small.svg` / `favicon.ico` below 24 px)* | `6 mm` |

---

## 4. Brand Colour Palette

| Role | Name | HEX | RGB | CMYK (approx.) | Pantone (approx.) | Usage |
|---|---|---|---|---|---|---|
| **Primary (Dark UI)** | Khata Emerald | `#10B981` | `16, 185, 129` | `82, 0, 56, 0` | `3395 C` | Symbol on Darkmatter Obsidian (`8.4 : 1` contrast) |
| **Primary (Light UI / Print)** | Deep Emerald | `#059669` | `5, 150, 105` | `88, 12, 68, 2` | `3288 C` | Symbol on Warm Paper / White (`3.6 : 1` contrast), Emerald app tile |
| **Dark Canvas** | Darkmatter Obsidian | `#09090B` | `9, 9, 11` | `75, 68, 65, 88` | `Black 6 C` | Primary app background & PWA icon tile |
| **Light Ink** | Slate Ink | `#0F172A` | `15, 23, 42` | `88, 76, 52, 66` | `532 C` | Primary wordmark ("Khata") on light surfaces (`16.9 : 1`) |
| **Light Canvas** | Warm Paper | `#FAF8F5` | `250, 248, 245` | `1, 1, 3, 0` | `Warm Gray 1 C` | Daylight shopkeeper light mode |
| **Secondary Type** | Muted Slate | `#475569` / `#94A3B8` | `71, 85, 105` / `148, 163, 184` | `66, 48, 30, 12` | `7545 C` | Secondary wordmark ("Agent") on light / dark |

*(Pantone and CMYK equivalents are approximations — verify against a physical swatch book before commercial print runs.)*

### Approved Background Pairings
- **On Darkmatter Obsidian (`#09090B`):** Khata Emerald (`#10B981`) symbol + `#F8FAFC` / `#94A3B8` wordmark, or thinned one-colour white.
- **On Warm Paper (`#FAF8F5`) or White (`#FFFFFF`):** Deep Emerald (`#059669`) symbol + `#0F172A` / `#475569` wordmark, or one-colour black (`#111111`).
- **On Deep Emerald (`#059669`):** Thinned white symbol (`khata-agent-symbol-white.svg`) or white horizontal lockup.
- **On photography / shop signage:** Place the Obsidian app tile (`khata-agent-app-icon-obsidian.svg`) or use pure white over a darkened overlay.

---

## 5. Companion Typography

The logo wordmark is custom-drawn vector geometry and should **never** be re-typed in a font. For surrounding UI, marketing, and bilingual Urdu copy:

- **Latin / Roman Urdu:** `Plus Jakarta Sans` (Weights `400, 500, 600, 700, 800`, SIL Open Font License)
- **Urdu Headings (RTL):** `Noto Nastaliq Urdu` (Weights `400, 600, 700`, SIL Open Font License)
- **Urdu Body (RTL):** `Noto Naskh Arabic` (Weights `400, 500, 600, 700`, SIL Open Font License)
- **PKR Numerals:** Keep LTR-isolated with `font-variant-numeric: tabular-nums`

---

## 6. Usage Don'ts

- Do **not** stretch, squash, tilt, or mirror the Voice Bubble (mirroring moves the spoken corner off bottom-left).
- Do **not** apply drop shadows, neon glows, outlines, or multi-stop gradients to the logo mark.
- Do **not** change the lockup spacing or swap the wordmark out for system text.
- Do **not** place light Khata Emerald (`#10B981`) directly on bright white — always switch to Deep Emerald (`#059669`) on light backgrounds.
- Do **not** use the standard symbol below `24 px` when the dedicated small-size cut (`khata-agent-symbol-small.svg` / `favicon.ico`) is available.

---

## 7. Handover Notes & Next Checks

- **Audit verification:** All 20 vector files in `brand/svg/` pass `svg_audit.py` at **99–100/100** with zero warnings, zero `<text>` nodes, and zero embedded rasters.
- **Trademark clearance:** The mark was checked against the bundled 1,432-logo reference library for visual distinctiveness, which is not a legal search. Run a formal trademark database check (e.g., IPO Pakistan) and reverse-image search before commercial launch.
- **Master files:** `brand/svg/` (vector masters), `brand/png/` (high-res rasters), `public/icons/` & `public/favicon.ico` (live Next.js PWA bundle).
