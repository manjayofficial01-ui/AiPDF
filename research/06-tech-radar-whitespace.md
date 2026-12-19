# 06 — Frontier Tech Radar & White-Space Discovery

**RUN_DATE:** 2026-12-15 · Scan window: last 6–24 months (2025-12 → 2026-12) · Sources: npm registry metadata, GitHub releases/issues/advisories (fetched 2026-12-15), Anna developer docs (`anna.partners/developers/**`, rev 2026-12), vendor changelogs.

---

## 1. Frontier Technology Radar

Adoption gate: moves a named Scorecard metric **or** unlocks a scored white-space feature · used by **0–1** of the top 6 · documented fallback · fits a solo vibecoding stack.

| Technology | Maturity | Engine metric / problem solved | Expected gain | Used by top 6? | Effort & risk | Fallback / escape hatch | Verdict |
|---|---|---|---|---|---|---|---|
| **pdf.js 6.5.438** (`pdfjs-dist`, 2026-11-01; releases 6.0 May → 6.5 Nov 2026) | Stable, ~monthly releases | Render/font/annotation fixes + performance since 4.10.38; 4.x is 2 majors behind | Access to 18 months of fixes; possible render speedups | 0 of 6 directly (Nutrient = own WASM engine; Stirling viewer = EmbedPDF) | **L / High** — v5/v6 carry `[api-minor]`/`[api-major]` changes; our renderer touches viewer, text layer, annotation editor internals | Stay pinned `4.10.38`; explicit `enableScripting:false, isEvalSupported:false` (AC-013) closes the known CVE | **TRIAL** (spike branch only; not a prerequisite for this cut) |
| **@embedpdf/core 3.7.0** (Apache-2.0, published 2026-12-15; pdfium WASM kernel) | Young but fast-moving (3.7.0 this week) | Alternative engine for complex-vector render speed + pdfium fidelity | Could close the large-vector performance gap (Stirling #8572 is with EmbedPDF, so no proof yet) | 1 of 6 (Stirling viewer, per issue #8709) | **XL / High** — replaces parse+render+annotation model | pdf.js | **ASSESS** |
| **@hyzyla/pdfium 3.0.1** (2026-12-03) | Early | Raw pdfium WASM bindings | Rendering fidelity reference | 0 of 6 | L / Medium | pdf.js | **ASSESS** |
| **mupdf 1.28.6** (npm, 2026-11-09) | Mature engine, WASM build | Full PDF engine (render + edit) | — | 0 of 6 | M / **Licence** (AGPL) | pdf.js | **HOLD** — AGPL conflicts with MIT distribution; no adoption without a commercial licence |
| **@cantoo/pdf-lib 2.11.1** (MIT, 2026-09-15) | Active fork; upstream Hopding/pdf-lib dormant since 2024-07 | Write/rebuild engine | Current engine; must pin exact + guard regressions #141/#143 | 0 of 6 | — | Full rebuild + re-parse verify (AC-003) | **ADOPT** (already) |
| **tesseract.js 7.0.0 + tesseract.js-core 7.0.0** (2025-12-15) | Stable | OCR throughput (v7: "significant recognition speed improvements", relaxedsimd build — `CLAIMED`) | Offline 0-Energy OCR | 0 of 6 (Nutrient OCR = GdPicture, licensed) | S / Low (already shipped) | Host AI-vision OCR (Energy-priced) | **ADOPT** (already) |
| **WASM SIMD single-thread** (`relaxedsimd-lstm` cores) | Stable in Chromium | OCR speed without `SharedArrayBuffer` (Anna iframe has no COOP/COEP) | ~2× OCR speed vs scalar (vendor claim, `CLAIMED`) | 0 of 6 | — | scalar `lstm` core | **ADOPT** (already) |
| **File System Access API** (`showSaveFilePicker`) + download fallback | Stable in Chromium | True in-place re-save of the user's file | Same-file re-save UX | Not applicable | — | `<a download>` fallback (already coded) | **ADOPT** (already) |
| **OffscreenCanvas / worker rendering** | Stable in Chromium | Main-thread jank on large pages (AC-014) | Smoother zoom/scroll on big docs | 1 of 6 (Nutrient workers) | M / Medium | main-thread canvas | **TRIAL** (only if AC-014 benchmark fails) |
| **Anna Host API — `llm.complete`, `storage.*`, `chat.append_artifact`, `window.set_title`** | Documented, implemented (dispatcher 0.36.0) | Host AI without keys; durable state; result cards | Tier-1 AI, cross-device state | 0 of 6 (PDF competitors are not Anna apps) | S / Low | BYOK providers / localStorage mirror | **ADOPT** |
| **Anna `conversation.*` / `agent.session.*`** | Implemented, needs manifest flags | Durable multi-turn chat history / autonomous runs | Longer AI sessions | 0 of 6 | M / Medium — manifest `ui.host_api.conversation: true`; new state model | stateless `llm.complete` with our own history in APS | **ASSESS** (not v1) |
| **Anna `tools.invokeAsync` / Executas** | Implemented | Server-side long jobs (>60 s) | Background OCR/convert off-tab | 0 of 6 | L / Medium — bundle-only app; would add Python/Node executas + review surface | in-bundle single-thread WASM with progress | **HOLD** (bundle-only for this cycle) |
| **Anna `files/*` / `upload.*`** | Implemented | Large binary persistence in APS | Cloud document library | 0 of 6 | M / Medium | documents stay on the user's device (v1) | **ASSESS** |
| **WebLLM / transformers.js in-browser LLM** | Experimental for our use | Local AI without Energy | — | 0 of 6 | XL / High — model weights bust the 50 MB bundle cap | Anna host LLM | **HOLD** |
| **Trusted Types / strict CSP posture** | Stable | XSS/worker hardening (Nutrient WEB-5148 shows the trap) | No inline scripts, no eval, no unsafe-eval | — | S / Low | — | **ADOPT** (already: CSP has no unsafe-eval/inline) |

**Adopted for this cycle (move a Scorecard metric or unlock a scored white-space feature):** Anna Host API (AC-010/012), explicit pdf.js hardening flags (AC-013), full-rebuild + independent re-parse (AC-003), single-thread SIMD OCR (already), File System Access API (already). **Nothing bleeding-edge is a prerequisite.**

---

## 2. White-Space Scoring (from `02-competitor-matrix.csv`)

`Gap = 6 − (# competitors scoring 2)` · `VITAL = (user_value × frequency × (1 + engine_impact)) / (effort × risk)`
Class: **White Space** = Gap ≥ 4 and user_value ≥ 4 · **Parity Core** = Gap ≤ 2 and high VITAL · **Trap** = high Gap with user_value ≤ 2.

| Capability | Strong (of 6) | Gap | uv | freq | eng | eff | risk | VITAL | Class | Confidence (absence) |
|---|---|---|---|---|---|---|---|---|---|---|
| Verified save receipt (independent re-parse) | 0 | **6** | 5 | 4 | 5 | 4 | 2 | **15.0** | White Space → **S1** | Confirmed absent in all six sources reviewed |
| Reviewable AI edit plan | 0 | **6** | 4 | 3 | 4 | 2 | 3 | **10.0** | White Space → **S2** | Not found in sources reviewed |
| Verified redaction proof | 0 | **6** | 5 | 2 | 4 | 3 | 2 | **8.3** | White Space → **S3** | Not found in sources reviewed |
| Offline in-bundle OCR (0 Energy) | 0 | **6** | 4 | 3 | 4 | 2 | 3 | **10.0** | White Space → **S4** | Not found in sources reviewed |
| Document forensics (hidden content) | 0 | **6** | 4 | 2 | 4 | 3 | 2 | **6.7** | White Space → **S5** | Not found in sources reviewed |
| AI smart redaction (PII detection) | 0 | 6 | 4 | 2 | 4 | 2 | 3 | 6.7 | White Space (P1 candidate) | Partial: Adobe/Nutrient presets only |
| Local-first / no upload | 2 | 4 | 5 | 4 | 4 | 5 | 1 | **20.0** | White Space (parity with SDK/self-host) | — |
| Zero-cost core (no throttle) | 2 | 4 | 5 | 5 | 2 | 5 | 1 | **15.0** | White Space | — |
| AI Q&A with page citations | 2 | 4 | 4 | 4 | 3 | 3 | 2 | **10.7** | White Space (Adobe/Gemini strong) | — |
| Multi-step undo/redo | 1 | 5 | 4 | 4 | 3 | 4 | 3 | 5.3 | Parity Core (table stakes, VITAL modest) | — |
| Accessibility check / PDF-UA | 2 | 4 | 4 | 2 | 3 | 3 | 3 | 3.6 | Parity Core — Stirling 3.6.0 (2026-12-12) just shipped fix/tag; Adobe strong | — |
| Edit existing PDF text | 4 | 2 | 5 | 4 | 5 | 2 | 4 | **15.0** | **Parity Core** (must ship) | — |
| In-browser parse & render | 5 | 1 | 5 | 5 | 5 | 5 | 1 | **30.0** | Parity Core | — |
| Annotations / forms / page ops / redaction / encryption | 5 | 1 | 3–4 | 2–5 | 2–4 | 3–5 | 1–3 | 6–20 | Parity Core | — |
| Mobile support | 5 | 1 | 2 | 2 | 1 | 2 | 2 | 2.0 | Trap/Defer (uv ≤ 2) | — |

**Rejected as Trap/Defer for this cycle:** mobile form factor, real-time collaboration, cloud document vault, in-browser local LLM, server-side Executas. (High effort, low user_value for the Anna desktop-window workflow, or out of scope.)

---

## 3. Committed Signature Capabilities (3–5)

### S1 — Verified Save Receipt
- **Promise:** After every save the app re-reads the written file with an independent parser and shows a receipt ("new text present p.1 · old text absent · rotation kept · 3 pages") — or blocks the save with the reason.
- **Engine primitive required:** `verifySavedBytes()` in `saveDoc()`: pdf.js re-parse of built bytes → page count, rotation, text present/absent assertions → `auditBeforeWrite()` gate → receipt object stored on the doc and rendered in Trust Centre / toast.
- **Verification status:** **Confirmed absent** in all six competitors' sources reviewed. Partially exists in our code (`auditBeforeWrite`, `test:save-truth`); the *receipt* + universal re-parse is new.
- **Demand evidence:** Anna round-2 review P0 (two trials); 5+ sources of saved-output defects (04-bug-harvest §2); platform standard §5.1 functional integrity.
- **Minimal implementation:** one pure module `verifySavedBytes(bytes, expectations)` + call in `saveDoc` + receipt UI row; tests: AC-001/002/003.
- **Fallback:** if re-parse throws on exotic valid PDFs, save stays blocked with an explicit "could not verify" message (fail closed), never a silent pass.

### S2 — Reviewable AI Edit Plan
- **Promise:** Describe a change in plain language → a typed plan resolved against the real document, per-row preview, approve → verified single-undo commit.
- **Engine primitive:** `editplan.js` typed ops + block-model resolver + apply-once commit (`commitSavedBytes`/`rebaseHistory`) + post-apply verification (S1).
- **Verification status:** **Not found in sources reviewed** (Adobe conversational editing is prompt-first; Nutrient AI Assistant is tool-call chat; Smallpdf AI is chat/summarise). Already shipped in source (v2.27→2.31), needs Energy labels/modal (AC-010) and Anna E2E re-run.
- **Demand evidence:** hybrid-control principle; review cycles require no silent changes; Anna host AI is free of key setup.
- **Minimal implementation:** existing `editplan.js`/`agent.js` + Anna E2E fixtures (add page numbers, recolour title, rejection path).
- **Fallback:** if the host model returns unparseable output → show the raw refusal and change nothing.

### S3 — Verified Redaction Proof
- **Promise:** Redaction is labelled "verified" only after the rebuilt bytes are checked for the target text (and the page render is checked), with the proof shown to the user.
- **Engine primitive:** `redaction.js` + `redactproof.js`; sanitize path already rasterises affected pages and removes selectable text; add post-sanitize byte-level check result into the receipt.
- **Verification status:** **Not found in sources reviewed** for the six (Nutrient fixes redaction bugs but publishes no proof surface). Existing tests `test:redact`, `test:trust`.
- **Demand evidence:** round-2 review passed secure redaction on the tested target (their words) — a proof makes it a feature instead of a test result; Nutrient's four redaction defects show the risk.
- **Minimal implementation:** reuse `redactproof.js`; expose proof rows in the Save Receipt; add image-region + neighbour-safety cases (AC-006).
- **Fallback:** when a page cannot be verified (e.g. unsupported filter), say so and keep the mark as "visual only — not verified".

### S4 — Zero-Energy Offline Core on Anna OS
- **Promise:** Every non-AI action — edit text, annotate, redact, OCR, organise pages, save — costs **0 Energy** and works with no network; AI actions show "Estimated cost: X Energy" upfront and a custom modal above 20 Energy.
- **Engine primitive:** in-bundle engine (no server), Tier-0 static UI, Energy estimate table + modal gate + circuit breaker (AC-010/011).
- **Verification status:** Anna store has **no other dedicated PDF editor** (77 public apps, 2026-12-15); competitors are cloud-subscription or server-bound; Sejda/Smallpdf throttle free tiers.
- **Demand evidence:** Standards v1.0 (eff. 2026-12-09) Tier 0 rule; user base of Anna (~333 Energy/month); review will test 3 runs ±15%.
- **Minimal implementation:** label table on AI dock/actions; modal component; `thinking:false` + capped `maxTokens`; retry bound.
- **Fallback:** if a host call is unavailable, the non-AI workflow keeps working; AI shows an explicit unavailable message.

### S5 — Hidden-content & Accessibility Audit
- **Promise:** One pass reports embedded scripts, incremental-update history, metadata, leftover redaction-surviving text and PDF/UA gaps (headings, alt text, language, table structure), with one-click auto-bookmarks and tagging where supported.
- **Engine primitive:** `forensics.js`, `autotag.js`, `assurance.js`; new: PDF/UA checklist output in the Trust Centre.
- **Verification status:** **Not found in sources reviewed** for forensics; **Stirling 3.6.0 (2026-12-12) shipped a PDF/UA checker + in-viewer fix/tag** → parity pressure on the accessibility half; forensics remains white space.
- **Demand evidence:** 2026 desktop research identified forensics + accessibility as the winnable local gaps; Adobe Auto-Tag is cloud API.
- **Minimal implementation:** surface existing forensics/autotag results in a single "Document audit" panel; add a PDF/UA checklist (language, title, alt text on images, headings from font-size ranks, table headers).
- **Fallback:** audit is read-only; it never blocks opening or saving.
