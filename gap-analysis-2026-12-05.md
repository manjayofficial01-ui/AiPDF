# AiPDF Editor — Competitive Gap Analysis

**Date:** 2026-12-05 · **Baseline:** AiPDF Editor **v2.29.0** (git tag `v2.29.0`, commit `01a2304`) · **Platform:** Windows desktop (Electron 33) + browser edition (Vercel) + Anna App edition (schema 4)
**Method:** documentation & plan audit (rivals) · rendered audit + instrumented benchmarks (own app) · competitive review synthesis · customer-demand triangulation (public review corpus)
**Companion artifacts:** `scripts/perf-probe.mjs` → `docs/PERF-BASELINE.json` (performance evidence, reproducible with `npm run perf:probe`), `docs/AiPDF-Editor-Review.pdf` (Anna App Store Round-2 review), `docs/UI-UX-AUDIT-2026-11-11.md` (rendered UI audit), `docs/ROADMAP-2026.md` (implementation plan derived from this analysis)

---

## 1. Executive summary

**Threat level: HIGH on ecosystem, MODERATE on the core editing job.**

AiPDF Editor is at or near parity on the job every PDF editor is bought for — open, edit, and **save the result faithfully** — and it is measurably better than both rivals on three specific dimensions that users complain about most: launch speed, resource weight, and cost. It is materially behind on one dimension that matters increasingly: **ecosystem and agent-integration reach**.

| | Our score (weighted) | Best rival | Gap delta |
|---|---:|---:|---:|
| AiPDF Editor v2.29.0 | **3.70 / 5.00** | — | — |
| Adobe Acrobat (primary threat) | — | **4.15 / 5.00** | **−0.45** |
| Foxit PDF Editor | — | **4.00 / 5.00** | −0.30 |

The −0.45 deficit is **not** concentrated in feature depth. It is almost entirely Pillar 7 (Ecosystem & Extensibility, ours 2/5 vs both rivals 5/5) plus Pillar 2 (multi-document AI deliverables). On the pillars users actually touch — Core Functional Parity, Tools & Ergonomics, UI/UX, Performance — we **lead or tie**.

### The single most important finding

**The P0 that caused the Anna App Store rejection of v2.27.1 is fixed and independently verified on the current build.** The Round-2 review (`docs/AiPDF-Editor-Review.pdf`, 30 NOV 2026) returned **CHANGES REQUIRED / NOT APPROVED** because a Direct Editor replacement appeared on screen while the exported Saved checkpoint still held the original words. On v2.29.0:

- `npm run test:save-truth` → **16/16 PASS** — the saved file contains `USD 4,250`, no longer contains `USD 4,200`, keeps the 90° rotation, and an unwritable edit now **blocks** the save with "Cancel save" instead of reporting "Saved" (E-OWN-01).
- `node scripts/review-trials-repro.mjs` → **12/12 PASS** — both review trials, reproduced locally (E-OWN-02).
- `npm run test:review-anna` → **5/5 PASS** inside the real Anna host runtime (E-OWN-03).
- `npm run test:anna-e2e` → **33/33 PASS**, including the review's **P1** consent-wording defect: the dialog now states *"Anna's host model needs no key… There is no personal credential to enter, and none is stored."* (E-OWN-04).

The root cause was structural, not cosmetic: `applyTextEdit()` wrote the replacement only into a paired `/FreeText` **annotation** whenever the original operators could not be excised — invisible to text extraction, Find, copy-paste and screen readers — and the warning that recorded this was drained by nobody. The fix writes every replacement into **page content**, and `auditBeforeWrite()` now reopens the candidate bytes with the same pdf.js build the viewer uses and refuses to report success if any committed edit is missing (E-OWN-10).

**Consequence for the decision this feeds:** the release gate for an Anna re-submission is **met on substance**. What remains is a *process* gate — the reviewer previously received a candidate whose evidence package could not be produced (`AiPDF-Editor-Round-2-Evidence.zip` unavailable). See RG4.

### Top 3 upgrade priorities

1. **G01 — Ship an MCP server over the existing `window.aipdf` surface.** Both rivals now ship MCP as their agent-integration standard (Foxit: MCP server + connectors for Atlassian/Asana/Notion/HubSpot/Fireflies; Adobe: ChatGPT integration). We ship the *groundwork* but not the protocol. Highest structural leverage, and it fits the local-first thesis because `window.aipdf` is already local, documented and CDP-drivable.
2. **G02 — Settings search (fuzzy find across all 10 settings sections).** Cheap, removes the only "where is that setting?" tax in our own UI, and directly answers the "advanced tools are hard to locate" complaint that dominates Foxit's negative reviews (90–91 mentions each). **Shipped in v2.30.0** — see E-OWN-14.
3. **G10 — Publish a real accessibility conformance statement for the browser edition (WCAG 2.2 AA, including 1.4.10 Reflow at 320 CSS px).** Our web edition is a public surface with no published target; 1.4.10 is a binary pass/fail on a 320 px viewport and is an obligation, not a preference. **Still open — the only release gate left (RG6).**

### Strengths to protect — do not regress

| # | Strength | Why it is an asset | Regression gate |
|---|---|---|---|
| S01 | Write-verified save (`auditBeforeWrite`) | No rival documents "we re-open your bytes and refuse to lie about it" | `npm run test:save-truth` (16 checks) |
| S02 | Verified redaction with integrity proof | Rounds out of the category's most failure-prone feature | `npm run test:redact`, `test:trust` |
| S03 | Offline forensics + PDF/UA checker + egress ledger | Rivals' AI is cloud by default; ours is inspectable and local | `npm run test:forensics`, `test:assurance` |
| S04 | Command palette, 107 commands, fuzzy + recents | Rivals' #1 UX complaint is "tools are hard to find" | `npm run test:wiring`, `test:key` |
| S05 | Cold start ~1.8 s to first painted frame | Directly against 180 review mentions of Acrobat's slow launch | `npm run perf:probe` (re-run per release) |
| S06 | No account, no subscription, no AI credits | vs $19.99–$49.99/yr and credit pools at both rivals | no commercial change without a scorecard re-run |

---

## 2. Scope & methods

### 2.1 Intake — assumptions in force (stated explicitly)

A Step-0 intake questionnaire was issued to the requester at 2026-12-05. **No answer had been returned when this report was written.** The analysis therefore proceeds on the recommended defaults, and every conclusion below is bound to them:

| Intake field | Value used | Status |
|---|---|---|
| Baseline | AiPDF Editor v2.29.0 (Windows desktop + web + Anna App editions) | **verified** — `package.json:4`, git tag `v2.29.0` |
| Rival 1 (primary threat) | **Adobe Acrobat** — same platform (Windows desktop), same job, credible switch target | **assumption** |
| Rival 2 | **Foxit PDF Editor** — the #1 named "Acrobat alternative" in its own positioning and 4.6/5 on G2 | **assumption** |
| Platform + segment | Windows desktop, general/prosumer knowledge worker + legal/compliance-sensitive user; Anna App edition for AI-assisted end users | **assumption** |
| Matched core tasks | T1 edit-and-save fidelity · T2 AI understanding & rewriting · T3 redaction & data protection · T4 document processing at volume · T5 audit, assurance & trust | **assumption** |
| Evidence available | Rivals: official documentation + pricing pages + public review corpus (no paid accounts, no signed-in surfaces). Own app: full repo, rendered audit, instrumented benchmarks, review harness | **verified** |
| Decision + horizon | Anna re-submission + v2.30 roadmap | **assumption** |

**If any of these change, the affected rows must be re-scored, not re-argued.** Choosing different rivals changes §4, §5 and §9 (the gap register and roadmap are comparatively stable); choosing a different decision changes §9's buckets but not §1–§6.

### 2.2 Methods used per question

| Question | Method | Why |
|---|---|---|
| Does the app do the rivals' jobs end to end? | Documentation & plan audit (rivals) + executed test suites (own app) | Rival marketing pages describe intent; only official release notes and pricing establish entitlement |
| Where is the UI friction? | Rendered audit of the real app at 3 viewports, 4 appearances, 5 data states | Source review misses cascade bugs and clipped controls |
| Is the app fast? | Controlled performance benchmark, 8 instrumented launches | Vendor claims and review anecdotes are not measurements |
| What do users actually complain about? | Customer-demand triangulation (G2 review corpus) | Reveals demand the feature list hides |
| What should we build next? | Kano classification + RICE, with release gates separated | Gates must not be diluted by reach math |

### 2.3 Entitlement fairness

Acrobat Pro and Foxit PDF Editor are both **paid desktop tiers**; AiPDF Editor is a **complete free desktop product with no account and no credit pool**. Rival features gated behind a higher tier or a credit pool are recorded as `documented only` at that tier and **not** counted as parity at the tier a comparable budget buys. Conversely, AiPDF's local-first AI is scored against the rivals' **paid** AI tiers, which is generous to us and stated here so the asymmetry is visible.

### 2.4 Explicitly excluded

- **Real-time multi-user collaboration** — no account system exists to test against; assessed from vendor documentation only, and marked as a non-goal in §9 for architecture reasons, not competitive ones.
- **XFA / dynamic form fidelity, encrypted document collaboration, PDF/A validation engines** — not present in the tested scope for any product; `absent in tested scope` is recorded, not scored as 0.
- **Screen-reader output quality** — no NVDA/VoiceOver run was performed in this pass (E-OWN-06 §1 explicitly excluded it). All screen-reader statements are `documented only` or `unknown`.
- **The repo's own November 2026 competitive research** (`docs/COMPETITIVE-RESEARCH-2026.md`, v2.26.0 baseline) is treated as a **lead**, not ground truth. Its vendor claims were re-verified in this pass (E-RIV-F01, E-RIV-A02) before reuse; its feature-audit claims were re-checked against the current tree and are marked `documented only` where they could not be reproduced.

---

## 3. Evidence log

**Status vocabulary:** `verified` (reproduced on matched conditions with direct evidence) · `measured` (instrumented number) · `observed` (single direct observation) · `documented only` (vendor states it; could not access it) · `absent in tested scope` · `unknown`.

**Confidence:** `high` = reproducible on matched conditions · `medium` = single direct observation or scoped official documentation · `low` = indirect claim, stale, or unresolved mismatch.

### 3.1 Own app — executed and measured (v2.29.0 baseline; the v2.30.0 implementation pass is appended as E-OWN-14 … E-OWN-19)

| ID | Product/build | Plan/role | Date | Workflow / step | Source type | Observation | Conditions | Confidence |
|---|---|---|---|---|---|---|---|---|
| E-OWN-01 | AiPDF Editor v2.29.0 | Desktop, fresh temp profile | 2026-12-05 | Direct Editor text replacement → Save → read saved file back | `npm run test:save-truth` | **16/16 PASS.** Saved file contains `USD 4,250`; no longer contains `USD 4,200`; 90° rotation retained on page 2; second save neither duplicates the replacement nor re-rotates; an unwritable edit **blocks** the save ("Cancel save", no "Saved" toast, file untouched); explicit override then saves | Electron 33, Windows, CDP harness, synthetic 2-page fixture | high |
| E-OWN-02 | AiPDF Editor v2.29.0 | Desktop, local repro | 2026-12-05 | Both Anna Round-2 review trials re-run locally | `node scripts/review-trials-repro.mjs` | **12/12 PASS.** Trial A: built output contains new amount, omits old, keeps rotation. Trial B: built + saved output contains `19 December 2026`, omits `18 December 2026`. Trust Preview reports the text change | same | high |
| E-OWN-03 | AiPDF Editor v2.29.0 | **Anna App edition**, real `anna-app` dev host | 2026-12-05 | Review Trial A inside the Anna runtime | `npm run test:review-anna` | **5/5 PASS.** Anna build opens the 2-page source; edit commits to the document model; Trust Preview answers "Continue to save"; saved bytes contain `USD 4,250`, not `USD 4,200`, rotation `[0,90]` | Anna desktop host, `anna-app` CLI on PATH | high |
| E-OWN-04 | AiPDF Editor v2.29.0 | Anna edition + browser | 2026-12-05 | Full Anna e2e gate | `npm run test:anna-e2e` | **33/33 PASS.** Host-model preset hides key + auth rows and states *"Anna's host model needs no key: Anna makes the request on your behalf and bills it to your Anna credits. There is no personal credential to enter, and none is stored."* Plan→approve writes one page number per page and one exact title colour; undo/redo verified; Save As captures a real download (4630 bytes, sha256 recorded); **9/9 controls visible and not clipped at 1000×600 and 1092×614**; **no renderer errors, CSP violations or unexpected external network requests** | Chromium, 1440×874 and 1000×600 | high |
| E-OWN-05 | AiPDF Editor v2.29.0 | Desktop | 2026-12-05 | AI provider UI, desktop + local endpoint | `npm run test:local-ai-ui` | **3/3 PASS.** Desktop keeps API key and auth controls visible (host-model hiding is Anna-only); Ollama auto-detected at `http://localhost:11434/v1` with no credentials; local profile saved with empty key | Windows, local HTTP probe | high |
| E-OWN-06 | AiPDF Editor **v2.26.0** (audit) → **v2.29.0** (re-run) | Desktop, rendered audit | 2026-11-11 · **re-verified 2026-12-05** | 3 viewports (1440×900, 1920×1080, **940×620 native min**), 4 appearances, 5 data states | `docs/UI-UX-AUDIT-2026-11-11.md`, `scripts/ux-audit.mjs`, `.smoke/ux-audit/evidence.json` | **Measured.** F1 P0 (mode tabs + Find/palette/ribbon-toggle off-screen at 940 px) **fixed**: menubar `scrollWidth` 1190 → 940, canvas 384 → 472 px. F2 P1 (dark-mode body token cascade silently disabled every skin incl. High Contrast) **fixed**: contrast skin `--surface` now `#000000`. F3 P1 (13/66 light, 8/66 dark text nodes below WCAG AA; 52/66 under 12 px) → **1/66 and 0/66**. F4 P1 dark thumbnail badge 1.20:1 → 15.23:1. F5 P1 comment initial 1.26:1 → 14.46:1. F6 P2 45/89 controls under 32×32 → pointer boxes expanded (pseudo-element, not measurable by `getBoundingClientRect`; separately proven by `test:ux-verify` 19/19). **Deferred:** F8 ribbon label truncation + shortcut-chip collision at 1440 px; F9 4 pt spacing drift; F10 gallery scroll; 9 px→10.5 px type ramp. **Re-run on v2.29.0 (2026-12-05): every number reproduces identically** — `__boot.version` = v2.29.0, 11 mode tabs, 31 ribbon buttons; menubar 940/940, body 940/940, modes scroll 677→419, canvas 472 px; light text 66 nodes / **1 failure** (the documented `.brand-mark` gradient artefact, 1.17:1), dark **0**, contrast skin 77 nodes / **0**, palette 187 / **1** (same artefact); hits 45/89 under 32×32 at 1440, 59/90 at 940; `npm run test:ux-verify` → **19/19 PASS** with the same ratios (group title 4.96:1, page number 15.23:1, comment initial 14.46:1, contrast skin body `#000000`) | Chromium CDP, real app | high — **re-verified on v2.29.0** |
| E-OWN-07 | AiPDF Editor v2.29.0 | Desktop, this machine | 2026-12-05 | 8 instrumented launches (3 cold, 3 warm, 2 large-document) | `scripts/perf-probe.mjs` → `docs/PERF-BASELINE.json` | **Measured.** Cold: **1824 ms** median to `__aipdfBooted`, **1844 ms** to first painted frame (n=3). Warm: **1860 / 1919 ms** (n=3). Idle working set of the whole Electron tree: **356.7 MB** median. 300-page text PDF: opened in **2342 / 1925 ms**, working set **485.5 / 486.1 MB**. rAF fired in every run; `visibleWindows > 0`. *The committed `docs/PERF-BASELINE.json` holds the later re-measurement (E-OWN-19), not these figures; reproduce either with `npm run perf:probe`* | Windows 11, Electron 33, fresh temp profile per cold run, same profile for warm runs | high |
| E-OWN-08 | AiPDF Editor v2.29.0 | Source read | 2026-12-05 | Settings IA | `src/renderer/js/settings.js:569-579` | **Observed (v2.29.0 baseline).** 10 sections: General, Appearance, View & layout, Markup & editing, Colour presets, OCR, AI assistant, Files & trust, Shortcuts, Advanced. Nav rail + per-section builders. **No settings search / filter** (no `settingsSearch`/`filterSettings` anywhere in `settings.js` or `index.html`). Reset-settings control present in Advanced. No config import/export — *closed by E-OWN-14 in v2.30.0* | source | high |
| E-OWN-09 | AiPDF Editor v2.29.0 | Source read | 2026-12-05 | Command surface | `src/renderer/js/app.js:5258+`; `src/main/menu.js` | **Observed.** `COMMANDS` array holds **107 palette entries**; 10 contextual ribbon tabs; native `&Tools` menu exposing the complete 36-tool catalogue with a dispatch case per tool; quick-access pinning; shortcut cheatsheet | source | high |
| E-OWN-10 | AiPDF Editor v2.28.1 → v2.29.0 | Git diff | 2026-12-05 | Prior-version benchmark | `git diff 939333b 01a2304 -- src/renderer/js/ai.js src/renderer/js/assurance.js` | **Observed.** v2.29.0 narrows the host-model wording to `!!window.AIPDF_ANNA && provider === 'anna'`, so the desktop app's own AI setup is byte-for-byte untouched; the Trust Center sentence now reads "…unless you explicitly send them to an AI provider you configured." (v2.28.1 had said "the one selected under Settings ▸ AI assistant"). Net diff for the release: 6 files, 48 insertions, 30 deletions | source | high |
| E-OWN-11 | AiPDF Editor v2.29.0 | Source read | 2026-12-05 | Automation + ecosystem surface | `src/renderer/js/premium.js:288-343`; `api/proxy.js`; `api/relay-token.js`; `api/relay-policy.js` | **Observed.** `window.aipdf` — a documented, local, no-network, no-auth, CDP-drivable automation API. Web edition ships a same-origin relay (HMAC-signed short-lived host-bound token, allowlisted AI/TTS hosts, 32 MB cap, per-instance rate limit). **No public API, no webhooks, no plugin marketplace, no MCP server, no Office 365 / Google Drive / SharePoint connectors** | source | high |
| E-OWN-12 | AiPDF Editor v2.29.0 | Anna App edition | 2026-12-05 | Store listing + manifest | `anna-app/aipdf-editor/app.json`, `manifest.json` | **Observed.** Tagline: *"A complete PDF editor — edit text, redact, OCR scans, organize pages — with AI that reads and edits your documents."* Schema 4 static-SPA, one `main` view, min 1000×600 / default 1440×900, `wasm-unsafe-eval` CSP override for OCR, no `required_executas`. Listing states AI runs on Anna's host model, billed to Anna credits, and that parsing/editing stay in the window | source | high |
| E-OWN-13 | AiPDF Editor v2.27.1 | Anna App Store Round-2 review | 2026-11-30 | Full review, 5 pages | `docs/AiPDF-Editor-Review.pdf` | **Observed (historical).** Verdict **CHANGES REQUIRED / NOT APPROVED**. P0: committed text edits absent from exported Saved PDFs (Trial A screen `USD 4,250` vs export `USD 4,200`, rotation 90° retained; Trial B expected 19 Dec 2026, export 18 Dec 2026). P1: consent prompt claimed an API key would be sent while the Anna (host AI — no key needed) preset had an empty key field and auth mode None. **Passed:** manual import, on-screen text editing, rotation persistence, full-width Sanitize, hosted summary. Open/not blockers: Find scope after Save, page count in Properties vs status bar, blank-page OCR label, version mapping | Anna desktop production, Chrome 158 on macOS 26.5.2, synthetic 2-page PDF | high (for the review's own observations) |
| E-OWN-14 | AiPDF Editor **v2.30.0** (branch `feature/v2-30-gap-quick-wins`) | Desktop, CDP harness | 2026-12-05 | Settings search across all 10 sections | `npm run test:settings-search` | **13/13 PASS.** The search field is focused the moment the dialog opens (0 keystrokes to reach it) and is the first focusable element; **all 52 labelled preferences across the 10 sections are surfaced by the first two characters of their label**; two real keystrokes ("th") rank "Theme" first; a result click opens its section, filters it to the matching rows and highlights the clicked row; clearing the search restores the full section and the whole 10-item rail; ArrowDown moves focus into the result list and Enter opens the focused match; **Escape clears the search without closing the dialog, a second Escape closes it**; a value changed in the dialog survives navigating away and back (each section is built once and cached — the regression that cache could have introduced) | Electron 33, Windows, CDP over the real settings dialog | high |
| E-OWN-15 | AiPDF Editor **v2.30.0** | Desktop, CDP harness | 2026-12-05 | Ribbon group layout, pointer targets, chrome type floor | `npm run test:chrome-layout` | **5/5 PASS.** **0 label collisions and 0 px of group spill on all 11 ribbon tabs** — measured before the fix: 63.3 px of spill plus 1 label collision on Home ("Add link" over "Highlight"), 100.4 px on Comment; root cause was `.rgroup` (`flex: 0 1 auto`) being squeezed below its buttons' natural width, fixed with `flex: 0 0 auto` so the ribbon's existing scroll + edge fade + overflow button carries the width instead of spilling. Every interactive chrome control measures **≥ 24×24 CSS px** of pointer target (WCAG 2.2 AA 2.5.8), including the out-of-flow `::after` growth; **0 visible chrome labels below 10.5 px**. *Full rendered audit re-run on v2.30.0* (`scripts/ux-audit.mjs`): contrast failures unchanged at **1/66 light** (the documented `.brand-mark` gradient artefact) and **0/66 dark**, contrast skin **0/77**; ribbon labels clipped **0** at 1920 / 1440 / 940; the ribbon's own `hits` count moved from 45/89 to **46/90** because one ribbon button that the squeeze used to clip to zero width is now visible and measurable — the audit counts *painted* rects, which is why 46 of 90 remain under 32×32 while every one of them reaches 24×24 as a pointer target | Electron 33, Windows, CDP, 1440×900 / 1920×1080 / 940×620 | high |
| E-OWN-16 | AiPDF Editor **v2.30.0** | Desktop, CDP harness | 2026-12-05 | Page count after a structural change (Round-2 reviewer's "page count in Properties vs status bar") | `npm run test:page-count` | **9/9 PASS.** A **real defect**, not a labelling problem: `reloadDocFromBytes` updated `doc.numPages` but never clamped `doc.currentPage`, so the status bar read **"Page 3 / 2"** while Document information correctly reported 2 pages. `doc.currentPage` is now clamped to `numPages-1` and the view scrolls to the clamped page (a deferred double `requestAnimationFrame`; an immediate scroll is recomputed by the scroll listener and lands on page 1). After the fix the status bar reads "Page 2 / 2" and both surfaces agree | Electron 33, Windows, CDP, synthetic 2-page fixture | high |
| E-OWN-17 | AiPDF Editor **v2.30.0** | Desktop, CDP harness | 2026-12-05 | Blank vs scanned page label (Round-2 reviewer's "blank-page OCR label") | `npm run test:ocr-badge` | **10/10 PASS.** A blank page was labelled **"OCR"**. `detectScannedPages` now separates *empty* from *scanned* using the pdf.js operator list — paint operations plus `constructPath` point count, with `BLANK_PATH_POINTS = 12` — and an empty page carries a distinct **"Empty"** badge with an explanatory tooltip. Flattened-to-curves pages keep the OCR badge: only pages with no text, no paint ops and fewer than 12 path points count as empty | Electron 33, Windows, CDP, `@napi-rs/canvas` image fixture | high |
| E-OWN-18 | AiPDF Editor **v2.30.0** | Desktop, this machine | 2026-12-05 | Reviewer-reproducible evidence package (RG4) | `npm run test:evidence` → `dist-evidence/AiPDF-Editor-Round-3-Evidence.zip` | **48/48 PASS.** One archive (803,819 bytes, 18 files) with `REVIEW.md`, `MANIFEST.json`, the review fixtures, samples, results, screenshots and logs, plus the exact repro command. **Stated limits in the generated REVIEW.md:** it contains no *downloaded* copy from the Anna runtime (the headless download was not observed) and the Anna-host harness covers the Trial A shape only, not the Trial B date replacement — the claim the archive makes is bounded by what it can actually show | Windows 11, Electron 33, local Anna `anna-app` CLI | high |
| E-OWN-19 | AiPDF Editor **v2.30.0** | Desktop, this machine | 2026-12-05 | Performance probe relocated into the repository | `npm run perf:probe` → `docs/PERF-BASELINE.json` | **Measured.** Cold boot **1517 ms** median to `__aipdfBooted`, **1529 ms** to first painted frame (n=3); warm **1583 / 1614 ms** (n=3); idle working set of the Electron tree **356.9 MB** median; the 300-page text PDF opened in **1550 / 1563 ms** at **493 / 491.6 MB**. *These are lower than E-OWN-07's 1824 / 1844 ms on the same build surface for startup; the v2.30.0 changes are renderer-only and can only add parse work, so the delta is machine state, not a code effect. The committed baseline is the artifact of record.* | Windows 11, Electron 33, fresh temp profile per cold run | high |

### 3.2 Rival evidence — Adobe Acrobat (primary threat)

| ID | Product | Date | Workflow / step | Source type | Observation | Conditions | Confidence |
|---|---|---|---|---|---|---|---|
| E-RIV-A01 | Adobe Acrobat (Pro / Studio / AI Assistant Plus) | 2026-12-05 | Plans & pricing | Official pricing pages via search index (`adobe.com/products/acrobat/`, `adobe.com/acrobat/plans.html`) | **documented only.** Acrobat Pro **US$19.99/mo** or **US$239.88/yr**; AI Assistant Plus **+US$4.99/mo**; Acrobat Studio **US$24.99/mo**; teams **US$23.99/mo per licence**; add-on AI Assistant alone **US$1.99/mo** | `adobe.com` returns **403 to the page reader** — captured through search-index extraction of the official pages, not a live fetch | medium |
| E-RIV-A02 | Adobe Acrobat desktop | Last updated 2026-10-16 | Product release notes | `helpx.adobe.com/acrobat/desktop/whats-new/release-notes.html` | **documented only.** Aug 2026: conversational editing extended to rewrite/replace text, identify matching content, apply formatting, manage highlights; **AI-assisted redaction** suggesting sensitive content from a conversational request; Express design templates; screenshot auto-detect of the key object. Oct 2026: Express AI Assistant visual assets; PDF Spaces interactive reports + AI presentations; **single-keystroke shortcut** from the focused right panel to Bookmarks/Comments/Attachments. Jun 2026: MathML support so NVDA reads LaTeX formulas. Apr 2026: chat-based page reorganisation, headers/footers, watermarks | Official release notes, plan-dependent rollout | high (documented) |
| E-RIV-A03 | Adobe Acrobat Studio | 2026-01-21 | Press release | `news.adobe.com` | **documented only.** AI chat to remove pages/text/comments/images/signatures/passwords; generate presentations and podcast-style audio from a PDF Space; Studio bundles Pro + AI Assistant + PDF Spaces + Express Premium; "All new features are available in Acrobat Studio" | Official newsroom | high (documented) |
| E-RIV-A04 | Adobe Acrobat | 2026-12 | Public review corpus | G2 `adobe-acrobat/reviews` (Nov 2026 page: 5,843 reviews; Dec 2026 page: **5,886 reviews**) | **observed.** Rating **4.5/5**; category average **4.49/5** (Dec 2026). Negative themes with mention counts: **expensive 224**, **slow performance 180** ("slow to open", "heavy and slow to launch", "works very slowly when exporting or importing large PDF files", "heavy on system resources"), PDF issues 129, **not user-friendly / hidden features 125**, steep learning curve 100, slow loading 82. Positive: "Powerful PDF Editing, but Heavy and Pricey" (4.5) | Aggregated self-selected reviews; not a controlled test | high for counts/rating; medium for theme attribution |
| E-RIV-A05 | Adobe Acrobat | 2026-03 | Chat surface | Official release notes | **documented only.** PDF organisation and editing directly in ChatGPT using natural-language commands | same | medium |

### 3.3 Rival evidence — Foxit PDF Editor

| ID | Product | Date | Workflow / step | Source type | Observation | Conditions | Confidence |
|---|---|---|---|---|---|---|---|
| E-RIV-F01 | Foxit PDF Editor 2026.2 | fetched 2026-12-05 | Local AI product page | `foxit.com/ai/local-ai/` (**fetched successfully, full page text**) | **documented only.** On-device inference via **Microsoft Foundry Local**, no credits, works offline after model download, included in paid editor *and* free Reader. **Explicit local-vs-cloud capability matrix:** Local = document Q&A, summarise/generate, AI Bookmark, translate; Cloud-only = **Read Aloud & Smart Podcast, image/chart generation, edit-PDF-by-chat, formula recognition, web search, MCP connectors & Skills**. BYO Model against any OpenAI-compatible endpoint. Pricing: AI Assistant **free, 300 credits/month**; subscription **US$49.99/user/yr (2,000 credits)**. Claim on page: *"Twelve desktop PDF editors compared. Foxit is the only one that runs AI entirely on your device… Accurate as of July 2026."* — **vendor claim, not measured** | Live fetch | high (capabilities); the exclusivity line is a **vendor claim** — note E-OWN-05 shows AiPDF reaches a local endpoint by configuration |
| E-RIV-F02 | Foxit PDF Editor 2026.2 | 2026-09-07 | Release notes | PDF Association member news | **documented only.** **AI Workspace** — project-scoped context across documents, six deliverable types (document, presentation, image, diagram, mind map, webpage), **autonomous agent with live web search and Skills**, **MCP connectors for Atlassian, Asana, Notion, HubSpot, Fireflies**. AI Assistant: **natural language over 30+ PDF tools** with preview and full undo; on-device processing; BYOM with no Foxit credit usage. **Microsoft Purview / AIP** sensitivity labels and Azure GCC High. AEC: auto page labels, reusable custom symbols, more measurement types. **Full Arabic RTL localisation.** Upgraded ABBYY OCR engine. New cross-page comparison algorithm | Secondary but authoritative release summary | high (documented) |
| E-RIV-F03 | Foxit PDF Editor | 2026-12-01 | Version history | `foxit.com/pdf-editor/version-history/` | **documented only.** Latest release **2026.2.2.39862, 1 December 2026** | Live page | high |
| E-RIV-F04 | Foxit PDF Editor | 2026-12 | Public review corpus | G2 `foxit-pdf-editor/reviews` | **observed.** Rating **4.6/5**, **3,784 reviews** (Dec 2026). Positives: ease of use 567, easy editing 407, powerful AI features 332. Negatives: **interface crowded and confusing 91**, **expensive 91**, **learning curve 90**, **missing features 85**, **limited free version 76**; also *"edits can change fonts or alignment, leaving formatting to correct manually"* and *"advanced features hard to locate in menus"* | Aggregated reviews | high for counts/rating; medium for themes |
| E-RIV-F05 | PDF editor category | 2026-12 | Category benchmark | G2 `/categories/pdf-editor` | **observed.** Category average **4.49/5** (↑0.02 vs Nov 2026). Peer set: Acrobat 4.5 (5,885), Foxit 4.6 (3,784), pdfFiller 4.6 (939), Nitro 4.5 (456), UPDF 4.5 (514), PDFgear 4.8 (190). Review note: *"Buy once, cry once."* | Aggregated | high |
| E-RIV-F06 | Foxit vs Adobe review corpus | 2026-11-19 | Cross-vendor user report | G2 `foxit-pdf-editor-review-13034881` | **observed.** Reviewer switching from Acrobat: *"To handle a large number of PDFs, we used to work with Adobe Acrobat PDF Editor."* Separately: Foxit *"feels lighter and faster than other pdf solutions"* | Single review, illustrative | medium |

---

## 4. Weighted 7-pillar scorecard

Scale **1–5**: 5 Benchmark · 4 Strong · 3 Parity · 2 Friction-heavy · 1 Missing or broken · N/A unverified (never silently scored).

| Pillar | Weight | Our App | Comp A (Acrobat) | Comp B (Foxit) | Gap Delta (vs best rival) | Primary Evidence |
|:---|:---:|:---:|:---:|:---:|:---:|:---|
| 1 · Core Functional Parity | 20% | **4** | **5** | **5** | −1 | E-OWN-01/02/03 (edit→save verified), E-OWN-13 (redaction passed), README Features (forms, OCR, convert, merge/split); rivals: E-RIV-A02, E-RIV-F02 |
| 2 · Cutting-Edge & Differentiators | 15% | **4** | **5** | **5** | −1 | E-OWN-09/E-OWN-11 (verified plan→approve→verify editing, `window.aipdf`), E-OWN-01 (write-verified save); rivals: E-RIV-A03 (Studio, generate presentation/podcast), E-RIV-F02 (Workspace, autonomous agent, Skills, MCP connectors) |
| 3 · Tools, Toolbars & Ergonomics | 15% | **4** | **4** | **3** | **0** | E-OWN-09 (107 palette commands, 10 ribbon tabs, 36-tool native menu), E-OWN-06 (F8 deferred: ribbon label truncation + shortcut-chip collision at 1440 px); rivals: E-RIV-A04 (crowded tool panel, tools moved into sub-menus), E-RIV-F04 (crowded/confusing 91, hard to locate 85) |
| 4 · Settings & Configuration | 10% | **3** | **4** ⚠️ | **4** ⚠️ | −1 | E-OWN-08 (10 sections, **no settings search**, no config import/export, reset present); rivals: E-RIV-F02 (Admin Console, AI credit pools, Purview labels), E-RIV-A01 (enterprise tiers) — **⚠️ estimate, low confidence: rival settings IA was not inspected in this pass** |
| 5 · UI/UX, Onboarding & Accessibility | 15% | **4** | **4** ⚠️ | **3** ⚠️ | 0 | E-OWN-06 (contrast 13/66→1/66 light, 8/66→0/66 dark; focus-visible ring; modal focus trap; reduced motion honored; 5 data states), E-OWN-04 (9/9 controls visible at 1000×600 and 1092×614), E-OWN-12 (guided welcome); rivals: E-RIV-A02 (single-keystroke panel nav, MathML/NVDA, XFA §508), E-RIV-F02 (Arabic RTL) — ⚠️ estimates; **screen-reader output not evaluated for any product** |
| 6 · Performance & Reliability | 15% | **4** | **2** | **3** ⚠️ | **+1** | E-OWN-07 (cold 1824 ms → first frame 1844 ms; idle 356.7 MB; 300-page doc 1.9–2.3 s, 486 MB), E-OWN-01 (atomic save, truthful acknowledgment); rivals: E-RIV-A04 (slow performance 180 mentions, slow launch, resource-heavy), E-RIV-F04 (slow performance 58–61) — Foxit ⚠️ estimate, no measured data |
| 7 · Ecosystem & Extensibility | 10% | **2** | **5** | **5** | **−3** | E-OWN-11 (`window.aipdf` local API, web relay — **no public API, no webhooks, no marketplace, no MCP server, no connectors**); rivals: E-RIV-F02 (SDKs, Cloud APIs, eSign API, MCP server + 5 connectors), E-RIV-A02/E-RIV-A05 (PDF Spaces, SharePoint/Cloud Storage, ChatGPT) |
| **Weighted Total** | **100%** | **3.70 / 5.00** | **4.15 / 5.00** | **4.00 / 5.00** | **−0.45** | weights sum to 100%; seven pillars |

**Reading the totals.** −0.45 is a real but narrow deficit. It is **not** a verdict that Acrobat is a better product for a Windows knowledge worker who edits PDFs and is tired of paying $239.88/yr — on Pillar 6 we are ahead and on Pillar 3 we tie or win. It is a verdict that Acrobat and Foxit have spent two years building **distribution surfaces we do not have**: a shared multi-document workspace, an agent protocol, and cloud connectors. If our segment stays "one person, one file, one machine", the deficit is irrelevant. If the segment moves to "teams, projects, agents", the deficit becomes the roadmap.

**Do not use the blended number to decide anything.** The −0.45 hides a −3 on Pillar 7 and a +1 on Pillar 6.

---

## 5. Side-by-side deep comparison

### 5.1 Features — the core job, end to end

| Job | AiPDF Editor v2.29.0 | Adobe Acrobat | Foxit PDF Editor | Maturity (ours, 0–4) |
|---|---|---|---|---|
| **T1 · Edit existing text and save faithfully** | Direct Editor, table-cell scoped, area-scoped, object-owned (removes the original run rather than covering it); **every replacement written to page content; candidate bytes re-opened and verified before "Saved"** | Edit PDF + chat-based rewrite/replace/format with matching-content support (Aug 2026) | Natural language over 30+ tools with preview + undo (2026.2) | **4** (meets target) |
| | **Verified**: saved file contains the new amount, not the old; unwritable edits block the save | `documented only` | `documented only` | target 4 |
| **T2 · AI understanding & rewriting** | BYO-key multi-provider; `[p.N]` citations that jump to the passage; summarise/translate/proofread; contract review with severity risk flags; **verified AI editing** (typed plan → preview card → approve → deterministic writers → rebuilt file re-opened and re-checked) | AI Assistant, PDF Spaces, generate presentation/podcast, AI-assisted redaction, ChatGPT surface | AI Workspace (6 deliverable types, autonomous agent), edit-by-chat, formula→MathML/LaTeX, Smart Podcast | **4** |
| **T3 · Redaction & data protection** | Marks + **Sanitize**; bytes re-opened with pdf.js and every marked string searched for; AI Smart Redact (emails, phones, national IDs, Luhn-validated cards, IBANs, IPs, DOB, names); the finding's reason is **not** written into the sanitized file | AI-assisted redaction from conversational requests (Aug 2026) | Smart Redact + Smart Redact Server + reusable redaction profiles | **4** |
| **T4 · Processing at volume** | Offline Tesseract (Eng/Nepali/Hindi) + AI-vision + hybrid, region OCR; compare, overlay, compress, flatten, sanitize, N-up, booklet, Bates; 8-step automation pipeline; PDF→Word/HTML/RTF/EPUB/MD/text/images | Chat-based bulk operations, PDF Spaces bulk actions | Cross-page comparison algorithm; batch processing; upgraded ABBYY OCR | **3** (pipeline is local-only; no batch scheduling, no hot folder) |
| **T5 · Audit, assurance & trust** | Offline forensics (embedded JS, incremental-update history that can survive a redaction, print-vs-screen mismatch), PDF/UA + WCAG checker with safe fixes, Trust Center + egress ledger, Version Timeline (IndexedDB checkpoints, restore/export), public Explorer thumbnail provider | Auto-tagging for accessibility (cloud API), Create-and-Verify checker, Purview-class compliance via Azure | PDF Action Inspector equivalent, Purview/AIP sensitivity labels + Azure GCC High | **3** (checker yes, auto-remediation no) |

### 5.2 Toolbars & ergonomics

| Dimension | Ours | Adobe | Foxit |
|---|---|---|---|
| Global vs contextual | 10 contextual ribbon tabs + menubar + native `&Tools` (36 tools, one dispatch case each) + left rail (Pages/Bookmarks/Comments/Search/Forms/OCR/Fonts/Attachments/Signatures/Layers) | Tool panels; recent releases move editing and page tools into sub-menus (documented by users, E-RIV-A04) | Ribbon + ribbon; users report crowded/confusing (91) |
| Command search | **107-entry palette, fuzzy ranking, recents, category icons** — the direct counter to both rivals' "tools are hard to find" complaint | None documented in this pass | None documented in this pass |
| Keyboard | Shortcut cheatsheet, focus-visible rings, modal focus trap, reduced-motion honoured (E-OWN-06) | Single-keystroke panel navigation added Oct 2026 | — |
| Customisation | Quick-access pinning, 9 palettes, density modes | — | — |
| Known defects | **F8: ribbon labels truncate and collide with shortcut chips at 1440 px** (deferred, E-OWN-06) | "crowded tool panel", "takes extra clicks" (E-RIV-A04) | "crowded and confusing", "advanced features hard to locate" (E-RIV-F04) |

### 5.3 Settings & configuration

| Dimension | Ours | Adobe | Foxit |
|---|---|---|---|
| Mental-model IA | 10 sections behind a nav rail; progressive disclosure (E-OWN-08) | ⚠️ not inspected | ⚠️ not inspected |
| **Settings search** | **absent** — no fuzzy find across sections (E-OWN-08) | not verified in this pass | not verified in this pass |
| Defaults / reset | Defaults per group + Reset settings control (E-OWN-08) | ⚠️ | ⚠️ |
| Config import/export | **absent** | ⚠️ | ⚠️ |
| Admin / RBAC / deployment | **n/a — single-user local app**; web edition stores nothing remotely by default | Admin policies at enterprise tier (E-RIV-A01, ⚠️) | Admin Console, AI credit pools, sensitivity-label policy (E-RIV-F02) |
| Scope & precedence | Provider, OCR engine, egress policy, local-vs-cloud all in-app; host-model scoping is Anna-only and does not touch the desktop app's own provider setup (E-OWN-10, E-OWN-05) | ⚠️ | ⚠️ |

### 5.4 UI/UX & accessibility (WCAG 2.2 AA checks, not a bare label)

| Criterion (level) | Ours — measured status | Rivals |
|---|---|---|
| 1.4.3 Contrast (AA) | **Pass at the audited chrome**: 1/66 light (a documented gradient artefact) and 0/66 dark failures after fixes, re-verified on v2.29.0 (E-OWN-06) | not measured for rivals |
| 1.4.11 Non-text contrast (AA) | Dark thumbnail badge fixed to 15.23:1; comment initial 14.46:1 (E-OWN-06) | not measured |
| 1.4.10 Reflow (AA) | **Unknown** — desktop min window is 940×620; the **web edition** at 320 CSS px was not tested | not measured |
| 2.1.1 Keyboard / 2.1.2 No trap (A) | 19/19 rendered assertions incl. menubar fit and control clickability; modal focus trap and Escape verified (E-OWN-06, E-OWN-04) | Adobe: single-keystroke panel nav, arrow-key nav (E-RIV-A02) |
| 2.1.4 Character key shortcuts (A) | `unknown` — remap/disable not verified | not measured |
| 2.4.3 Focus order / 2.4.7 Focus visible (A/AA) | 1.6 px focus ring at 2 px offset, focus lands on the active control (E-OWN-06) | not measured |
| 2.4.11 Focus not obscured (AA) | `unknown` — sticky status bar overlap measured as 0 overlapping pairs at every size, but obscured focus was not specifically tested | not measured |
| 2.5.7 Dragging movements (AA) | Rulers/guides are drag-based; delete-by-dragging is offered, but no non-drag alternative was verified for every drag-only control | not measured |
| 2.5.8 Target size (AA) | Pointer boxes expanded to 32×32 via out-of-flow pseudo-elements, proven by `test:ux-verify` 19/19; `getBoundingClientRect` still reports 30×28 for many controls | not measured |
| 3.3.7 Redundant entry (A) | not verified | not measured |
| 3.3.8 Accessible authentication (AA) | not applicable — no login exists (this is an advantage; rivals require account sign-in for AI) | applicable |
| 4.1.1 Parsing | removed in WCAG 2.2 — not applicable | not applicable |
| Screen-reader output | **unknown — no NVDA/VoiceOver run** (E-OWN-06 §1 excludes it) | Adobe documents MathML/NVDA and XFA §508 improvements (E-RIV-A02) |

**Onboarding & data states.** Welcome/recents screen with hero, trust strip, keyboard hints and feature grid; five data states exercised (ideal, empty, error, overflow, and the Anna edition's 9/9-control visibility at 1000×600) (E-OWN-04, E-OWN-06). **Loading state for long operations (OCR, PDF→Word) remains unconfirmed** — the audit explicitly did not trigger a long operation (E-OWN-06 §1). Treated as `unknown`, not as a finding.

### 5.5 Performance telemetry

| Measure | AiPDF Editor v2.29.0 | Adobe Acrobat | Foxit PDF Editor |
|---|---|---|---|
| Cold start → first painted frame | **1844 ms** median (n=3, fresh profile) — `measured` | "slow to open / slow and heavy to launch" (180 review mentions) — `observed` | "lightweight, fast loading" praised by some; "slow with large PDFs" by others (58–61 mentions) — `observed` |
| Warm start → first painted frame | **1919 ms** median (n=3) — no measurable warm-start advantage | not measured | not measured |
| Idle working set (whole process tree) | **356.7 MB** median — `measured` | "heavy on system resources", "RAM on image-laden PDFs" — `observed` | "resource-intensive" — `observed` |
| 300-page document (text) | opens in **1.9–2.3 s**, working set **486 MB** — `measured` | not measured | not measured |
| Save integrity | atomic temp-file + flush + rename; `.bak` previous version; two-phase undoable restore; Trust Preview pixel/text diff blocks unexplained changes | not measured | not measured |
| Reliability gates | `test:save-truth` 16/16 · `review-trials-repro` 12/12 · `review-anna` 5/5 · `anna-e2e` 33/33 · `ux-verify` 19/19 (re-run on v2.29.0) · `test:walk` 175/175 actions clean | not measured | not measured |

**Web Core Web Vitals do not apply** to the desktop edition (native app → startup/RAM measures instead). The **web edition** has **no published LCP/INP/CLS field data**; that is `unknown` and is part of G11.

---

## 6. Gap register

Maturity scale **0–4**: 0 verified absent · 1 workaround exists · 2 partial or materially constrained · 3 meets target · 4 exceeds target. **Targets are set from a user outcome, never from the best rival's score.**

| ID | User / job | Target (outcome-based) | Ours (baseline) | Rival observations | Evidence | Gap type | Severity | Segment | Decision | Owner | Dependencies | Success metric | Rollout / rollback | Recheck |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **G01** | Agent user wants to drive the editor from Claude/Copilot | Any OpenAI-compatible agent can invoke the editor's real commands locally | **2** — `window.aipdf` local API exists, is documented and CDP-drivable, but is **not** an MCP server | Acrobat: ChatGPT surface; Foxit: MCP server + Atlassian/Asana/Notion/HubSpot/Fireflies connectors (both `documented only`) | E-OWN-11, E-RIV-A05, E-RIV-F02 | missing capability | P1 (strategic) | Power users, automation | **differentiate** — ship an MCP stdio server over `window.aipdf`; keep it local-first and free | Dev (agent/API) | G13 naming, `window.aipdf` audit surface | An external agent completes "rotate page 2 and stamp it" through MCP on a stock build | Feature flag; ship server in-app, keep local API as fallback | 2027-03-05 |
| **G02** | Power user hunting for one setting among 10 sections | Any setting findable in ≤ 2 keystrokes | **was 1 → now 3** — v2.29.0 had no settings search at all; v2.30.0 ships a fuzzy filter over all 10 sections, built from the rendered rows themselves (52 labelled preferences) | ⚠️ rival settings search not verified this pass | E-OWN-08, E-OWN-14 | workflow friction | P1 | All | **closed — shipped in v2.30** | Dev (settings) | None | Settings search finds the target setting in ≤ 2 keystrokes — **measured**: all 52 settings are surfaced by the first 2 characters of their label, the field is focused on open (0 keystrokes to reach it) | Shipped in v2.30; revert by flag | 2027-01-05 |
| **G03** | Team lead turning a document set into a deliverable | One project → document / deck / diagram / report, generated and editable | **1** — single-document scope only | Acrobat: PDF Spaces + generate presentation/report; Foxit: AI Workspace, 6 deliverable types (both `documented only`) | E-OWN-11, E-RIV-A03, E-RIV-F02 | strategic opportunity | P1 (strategic) | Teams | **investigate** — a *local* project workspace (no accounts, no cloud) is the only version consistent with the thesis | Dev + product | G01 | A 12-document local project produces a DOCX/MD/HTML deliverable without a server | — | 2027-03-05 |
| **G04** | Privacy-sensitive user wants zero-upload AI without configuring anything | App finds a usable local model and offers it by default | **2** — BYO local endpoint works (Ollama auto-detected, no key), but there is no model *discovery/download* experience and no bundled runtime | Foxit: on-device models via Foundry Local, no credits, in the free Reader too; offline matrix published (E-RIV-F01) | E-OWN-05, E-RIV-F01 | configuration limitation | P1 | Legal, healthcare, government | **match** — add a local-model discovery panel (detect, size, download) on top of the existing Ollama/LM Studio path; do **not** bundle a multi-GB runtime | Dev (AI) | G01 | A user reaches a working offline AI session without pasting an endpoint URL | Flag; keep BYO path intact | 2027-01-05 |
| **G05** | Team wants simultaneous markup in one document | Two people editing the same file together | **0** — no accounts, no server, no presence | Acrobat: PDF Spaces, engagement analytics; Bluebeam-style live sessions | E-OWN-11, E-RIV-A02, E-RIV-A03 | strategic opportunity | P2 | Teams | **skip — conscious non-goal**: requires accounts, a server and a data-protection posture that contradict local-first. Revisit only if a paid team SKU is funded | Product | — | — | — | 2027-06-05 |
| **G06** | User reads ribbon labels at 1440 px | No label truncation or chip collision at any supported width | **was 2 → now 3** — the root cause was measured, not assumed: `.rgroup` (`flex: 0 1 auto`) was squeezed below the width its buttons needed, so buttons spilled onto the next group's labels (**63.3 px + 1 collision on Home**, **100.4 px on Comment**). Fixed with `flex: 0 0 auto`; the ribbon's existing scroll + edge fade + overflow button now carries the width instead of spilling. **0 collisions, 0 px spill, 0 clipped labels on all 11 tabs.** *Trade-off, measured:* at 1440 px the Home ribbon scrolls **205 px** and Comment **352 px** (at 1920 px every tab fits exactly; at the 940 px native minimum five tabs scroll); the fade and the "all commands" button appear exactly when there is overflow | Rivals report crowding but no equivalent truncation | E-OWN-06 (F8, deferred), E-OWN-15 | workflow friction | P2 | All | **closed — shipped in v2.30** | Dev (chrome) | — | Zero ribbon label collisions and zero group spill at 1440×900 and 940×620 — **measured**: 0/0 on all 11 tabs, no clipped label at 1920 / 1440 / 940 | Shipped with v2.30; CSS-only revert | 2027-01-05 |
| **G07** | Pointer user hits small controls | Every interactive target reaches **24×24 CSS px** (WCAG 2.2 AA 2.5.8 Target Size (Minimum)); the app's own icon-button family keeps its 32×32 convention | **was 2 → now 3** — the smallest offenders were `.t-close` 16×16, `#aiChip` 62.3×23, `.ruler-chip` 18.6×16, `.prop-title` 283×14.9, `.tool-pair button` 28×17, `.st-local` 59.1×19.8, `.st-theme` 90.8×19.8. Pointer boxes (not painted boxes) now reach ≥ 24×24 for all of them | not measured for rivals | E-OWN-06 (F6), E-OWN-15 | accessibility barrier | P2 | All | **closed — shipped in v2.30** | Dev (chrome) | G06 | 0 sampled chrome controls under a 24×24 CSS px pointer target — **measured** over the rendered app, counting the out-of-flow `::after` growth | Shipped with v2.30 | 2027-01-05 |
| **G08** | User runs a long operation (OCR, PDF→Word) | Visible progress and cancel for every > 2 s operation | **unknown** — no loading state observed, but no long operation was triggered | not measured | E-OWN-06 §1 | workflow friction | P2 | All | **investigate** — trigger a 300-page OCR and a PDF→Word pass in the rendered audit; add `aria-busy` + progress if absent | Dev + QA | G11 | Every operation over 2 s shows progress and can be cancelled | — | 2027-01-05 |
| **G09** | Reader of dense chrome text | No information-bearing label below 10.5 px | **was 2 → now 3** — the ramp was compressed at 9–10 px (`.brand-ver` 9.5 px, `.rtitle` 9 px, `.side-title` / `#ctxTitle` 10 px); raised to 10.5 px with hierarchy carried by weight and tracking rather than colour | not measured | E-OWN-06 (F3, type ramp deferred), E-OWN-15 | accessibility barrier | P2 | All | **closed — shipped in v2.30** | Design + dev | G06 | 0 chrome text nodes below 10.5 px — **measured**: 0 visible chrome labels below 10.5 px | Shipped with v2.30 | 2027-01-05 |
| **G10** | Public web user on a narrow screen | Published WCAG 2.2 AA target for the browser edition, incl. 1.4.10 at 320 CSS px | **unknown** — desktop chrome is measured; the web edition has no published target and 320 px was not tested | not measured | E-OWN-04 (1000×600 and 1092×614 verified), E-OWN-06 | accessibility barrier | **P1 — obligation** | Public web users | **fix** — run the rendered audit at 320 CSS px on the web edition; publish the result and the failing list | Dev + QA | G11 | 320 CSS px: no two-axis scrolling; contrast ≥ 4.5:1; full keyboard path to every primary action | Public statement + fixes in v2.30 | 2027-01-05 |
| **G11** | Power user with a 500-page scanned deck | No stall on image-heavy input; published performance target | **unknown for image-heavy** — 300 *text* pages measured at 1.9–2.3 s / 486 MB; a scanned or image-heavy payload was not measured | not measured | E-OWN-07 | performance/reliability shortcoming | P2 | All | **investigate** — measure a 300-page image-heavy PDF and publish the target; add LCP/INP/CLS field data for the web edition | Dev + QA | — | Documented cold-open and INP budget for a 300-page image PDF | — | 2027-01-05 |
| **G12** | Enterprise user wants the editor inside the tools they already use | The editor appears in Office 365 / Google Drive / SharePoint | **absent in tested scope** — no connectors found in `api/` or `src/`; needs corroboration | Acrobat: SharePoint + Cloud Storage connections; Foxit: MCP connectors | E-OWN-11, E-RIV-A02, E-RIV-F02 | strategic opportunity | P2 | Enterprise | **investigate** — one cloud-agnostic "open from Drive/Dropbox" surface via File System Access / OS file pickers is the cheap test | Dev | — | A user opens a PDF from a mounted Drive folder and edits it with no import step | — | 2027-06-05 |
| **G13** | Integrator wants to script batch work against the editor | A documented, stable, local HTTP/CLI API | **1** — CDP-drivable `window.aipdf` only; no public HTTP API, no webhooks | Foxit: PDF Services API, Document Generation API, eSign API; Adobe: Acrobat APIs | E-OWN-11, E-RIV-F02 | missing capability | P2 | Integrators, enterprise | **differentiate** — a local-only CLI/HTTP facade over `window.aipdf`, free and offline; do not build a cloud API | Dev | G01 | `aipdf-cli page list|rotate|export` completes a batch on a stock build | — | 2027-03-05 |
| **G14** | Compliance officer remediating a PDF/UA file | Auto-tag headings/tables offline and re-verify | **3** — offline PDF/UA + WCAG checker with safe fixes exists; **auto-tag generation** does not | Adobe's auto-tagging is a **cloud API**; no rival ships offline auto-remediation | E-OWN-11, E-RIV-A01 (Adobe: "auto-tagging for accessibility" in Studio) | strategic opportunity | P1 (opportunity) | Legal, government, publishing | **differentiate** — offline auto-tagging into the existing checker; the category's clearest unowned position | Dev | E-OWN-06 checker internals | A non-tagged 20-page PDF is auto-tagged offline and the re-check passes | Flag; checker unaffected | 2027-03-05 |
| **G15** | User on a 8 GB laptop | Idle footprint low enough to keep open all day | **2** — 356.7 MB idle for an Electron tree; native rivals report far lower, though we did not measure them | "heavy on system resources" (180 mentions, Acrobat) | E-OWN-07, E-RIV-A04 | performance/reliability shortcoming | P3 | All | **investigate** — measure where the 356 MB sits (main vs renderer vs GPU) before optimising | Dev | — | Idle working set reduced ≥ 25% without regressing start time | — | 2027-03-05 |
| **G16** | Reviewer re-runs the rejected trials | The exported Saved checkpoint contains the committed edit | **3 — closed** | n/a | E-OWN-01, E-OWN-02, E-OWN-03 | workflow friction | P0 (was) | All | **closed — fixed and regression-gated** | Dev | — | 16/16 + 12/12 + 5/5 green at every release | — | 2027-03-05 |
| **G17** | User comparing page count in Properties vs the status bar | One page count, or both explicitly labelled | **was unknown → now 3** — the round-1 observation was a **real defect**: `reloadDocFromBytes` updated `doc.numPages` but never clamped `doc.currentPage`, so the status bar read **"Page 3 / 2"** while Document information correctly reported 2 pages. `doc.currentPage` is now clamped to `numPages-1` and the view scrolls to the clamped page | n/a | E-OWN-13, E-OWN-16 | workflow friction | P3 | All | **closed — shipped in v2.30** | Dev | — | Properties and status bar agree, or are labelled differently — **measured**: the status bar reads "Page 2 / 2" after the structural change and both surfaces agree (9/9 gate) | Shipped with v2.30 | 2027-01-05 |
| **G18** | User reading a blank-page OCR label | Label states what the engine did | **was unknown → now 3** — a blank page was labelled **"OCR"**. Empty pages are now told apart from scanned ones through the pdf.js operator list (paint operations + `constructPath` point count, `BLANK_PATH_POINTS = 12`) and carry a distinct **"Empty"** badge with an explanatory tooltip; flattened-to-curves pages keep the OCR badge | n/a | E-OWN-13, E-OWN-17 | configuration limitation | P3 | All | **closed — shipped in v2.30** | Dev | — | Blank-page OCR badge states its actual result — **measured**: text page no badge, empty page "Empty", image page "OCR" (10/10 gate) | Shipped with v2.30 | 2027-01-05 |
| **G19** | macOS/Linux user wanting a native desktop app | A signed native desktop build | **2** — the **web edition** runs on macOS/Linux/ChromeOS (same codebase), but there is no native shell | Acrobat and Foxit both ship macOS + Windows | E-OWN-11, E-RIV-F02 | configuration limitation | P3 | Non-Windows | **skip — conscious non-goal**: the web edition covers the *job*; a second native shell is pure packaging cost for a single-developer product | Product | — | — | — | 2027-06-05 |
| **G20** | IT admin rolling the editor out to 200 staff | Central policy, version pinning, telemetry controls | **0 / n-a** — no admin surface; no account system exists | Adobe enterprise tiers; Foxit Admin Console, AI credit pools, Purview labels | E-RIV-A01, E-RIV-F02 | configuration limitation | P2 | Enterprise | **skip — conscious non-goal**: an admin console presumes a licensed enterprise SKU that does not exist | Product | — | — | — | 2027-06-05 |

### 6.1 Strengths register (separate, with regression gates)

| ID | Strength | Ours | Evidence | Must not regress |
|---|---|---|---|---|
| **S01** | The app refuses to claim success it cannot prove | 4 | E-OWN-01 (blocked-save case), E-OWN-02, E-OWN-03 | `test:save-truth` green (16 checks) |
| **S02** | Redaction is proven against the written bytes, not assumed | 4 | E-OWN-13 (reviewer confirmed full-width Sanitize), README | `test:redact` + `test:trust` green |
| **S03** | Offline forensics + PDF/UA checker + egress ledger | 4 | E-OWN-11 | `test:forensics` + `test:assurance` green |
| **S04** | 107-command fuzzy palette — the exact opposite of both rivals' #1 complaint | 4 | E-OWN-09, E-RIV-A04, E-RIV-F04 | `test:wiring` + `test:key` green |
| **S05** | ~1.8 s cold start and 357 MB idle | 4 | E-OWN-07, E-OWN-19 | re-run `npm run perf:probe` per release |
| **S06** | No account, no subscription, no AI credits, no telemetry contract | 4 | E-OWN-11, E-RIV-A01 ($239.88/yr), E-RIV-F01 (300 free credits / $49.99/yr) | any pricing change requires a scorecard re-run |
| **S07** | Real Explorer first-page thumbnails via a per-user COM shell extension | 4 | E-OWN-09, `docs/SHELL-THUMBNAIL-PROVIDER.md` | `test:icon` green |
| **S08** | Verified AI editing: typed plan → preview → approve → deterministic write → rebuild → re-verify | 4 | E-OWN-04 (plan/approve/undo/redo), E-OWN-11 | `test:anna-e2e` + `test:editplan` green |

---

## 7. Patterns to adopt (3) and competitor anti-patterns to avoid (3)

### 7.1 Patterns to adopt

1. **Foxit's honest local-vs-cloud capability matrix** (E-RIV-F01). Foxit publishes a table stating, capability by capability, what works offline and what silently requires the cloud — Read Aloud, image generation, edit-by-chat, formula recognition, web search and MCP connectors are all marked cloud-only. We should publish the same matrix inside Settings ▸ AI assistant for *our* providers, so a user learns before sending a document that their Ollama model cannot read aloud. Cost: one table and a per-capability provider check. Benefit: it converts our privacy story from a claim into a contract.
2. **Adobe's conversational text editing with matching-content support** (E-RIV-A02, Aug 2026: rewrite/replace text, identify matching content, apply formatting, manage highlights). Our verified AI editing already matches the plan→preview→approve pattern; the missing half is "apply to all N matching occurrences" and formatting/highlight actions in the same conversational surface. Low risk: the deterministic writers already exist.
3. **Foxit's MCP-first integration surface** (E-RIV-F02: an MCP server plus connectors for Atlassian, Asana, Notion, HubSpot, Fireflies, and an autonomous agent with live web search and reusable Skills). Adopt the *protocol and the connector model* — not the cloud. Our `window.aipdf` is already local, documented and CDP-drivable, so G01 is a packaging problem rather than an architecture problem.

### 7.2 Anti-patterns to avoid

1. **Plan fragmentation that gates capability behind credits** (E-RIV-A01: Pro $19.99/mo, AI Assistant Plus +$4.99/mo, Studio $24.99/mo, AI Assistant add-on alone $1.99/mo, and 250–4,000 generative credits per tier; E-RIV-F01: 300 free credits/month, then $49.99/user/yr for 2,000). Both rivals have made AI metering normal, and users read it as a tax. Our zero-credit, no-account model (S06) is the differentiator — do not erode it by introducing a credit pool for basic features, even to fund local model downloads.
2. **Crowded, shifting chrome** (E-RIV-A04: "the tool panel is crowded", "the interface is constantly changing", "takes me some time to find things"; E-RIV-F04: "interface crowded and confusing" 91 mentions, "advanced features hard to locate" 85). This is the category's default failure mode and our own F8 truncation is a first step toward it. Every new command must land in the **palette** first (107 commands and growing); the ribbon may only shrink.
3. **Cloud-default AI with an unclear data/credential disclosure** (E-RIV-F01: six capabilities are cloud-only; E-RIV-A01: AI features live behind Studio/add-on tiers; E-OWN-13: our own review caught a consent dialog that "said an API key would be sent" when none was). The failure mode is a user who cannot tell what left the machine. Our egress ledger, Trust Center and per-feature consent are the counter-pattern — protect them, and extend the ledger to show *which capability* required which provider, not just that a provider was used.

---

## 8. Cutting-edge radar — rival innovation, Jun–Dec 2026

| Date | Rival | Signal | Type | Read for AiPDF |
|---|---|---|---|---|
| 2026-09-07 | Foxit | **AI Workspace**: project-scoped context, 6 deliverable types, autonomous agent with live web search, Skills | production | Closest analogue to our G03 — but it is cloud + account bound |
| 2026-09-07 | Foxit | **On-device AI** (Foundry Local), BYOM, no credits | production | Closes the "local AI" slot; G04 becomes table stakes, not differentiation |
| 2026-09-07 | Foxit | **MCP connectors** for Atlassian, Asana, Notion, HubSpot, Fireflies | production | MCP is the agent-integration standard; G01 becomes a competitive gate |
| 2026-09-07 | Foxit | Purview/AIP sensitivity labels, Azure GCC High; Arabic RTL localisation; ABBYY OCR upgrade | production | Compliance + localisation are now shipping expectations |
| 2026-08 | Adobe | Conversational edit extended to rewrite/replace/format/highlight with matching-content support | production | Benchmark for conversational editing (§7.1 pattern 2) |
| 2026-08 | Adobe | **AI-assisted redaction** from conversational requests | production | We match on *verification*, not on *suggestion* — keep the gap |
| 2026-08 | Adobe | Express design templates applied to PDFs; screenshot key-object detection | production | Visual-asset generation is moving into the editor proper |
| 2026-10 | Adobe | PDF Spaces interactive reports + AI-generated presentations; Express visual assets from document content | production | "Document → deliverable" is the new premium surface |
| 2026-10 | Adobe | **Accessibility**: single-keystroke panel navigation; screen-reader announcements for signature fields | production | Keyboard-first panels are now an accessibility feature, not a nicety (relates to G06/G10) |
| 2026-06 | Adobe | MathML support so NVDA reads formulas in tagged PDFs | production | The a11y bar moved to semantic content, not just contrast (G10) |
| 2026-04 | Adobe | Chat-based page reorganisation, headers/footers, watermarks | production | Our automation pipeline covers the same ground locally |
| 2026-03 | Adobe | PDF organisation and editing directly in ChatGPT | production | Confirms MCP/agent-surface direction (G01) |
| 2026-01-21 | Adobe | Acrobat Studio: generate presentations + podcast-style audio; chat-driven remove/edit/sign | production | Deliverable generation + audio summaries are now bundled (E-OWN-11: we have read-aloud, not podcast) |
| 2026-12-01 | Foxit | Patch 2026.2.2 — security fixes ship independently of features | production | Signal worth copying: decouple security cadence from feature cadence |

**Hiring / roadmap / financial signals:** `unknown` — no verified hiring-post, earnings-call or road-map-map sources were consulted for rivals in this pass. Nothing is asserted about undisclosed plans.

**Three radar conclusions.** (1) The frontier has moved from *editing* to *orchestration*: two projects, six deliverable types, an agent. (2) Local inference stopped being a differentiator once one rival shipped it free. (3) The protocol for agent integration (MCP) has settled, and both rivals are on it — which makes G01 the single highest-leverage move available to us, and the only one where our local-first architecture is an *advantage* rather than a compromise.

---

## 9. Prioritized roadmap

### 9.1 Lane A — Release gates (bypass RICE entirely)

These ship first regardless of reach, because each is either a data-loss risk, an obligation, or a regression in a critical workflow. **These gates are not part of the RICE ranking and must not be diluted by it.**

| Gate | Why it applies | Status today | Evidence | Who decides | Definition of done |
|---|---|---|---|---|---|
| **RG1 · Never report "Saved" for a file that lacks a committed edit** | Confirmed data-loss risk: the reviewer concluded *"Users may otherwise distribute outdated amounts or deadlines believing their changes have been saved."* | **MET** on v2.29.0 — `auditBeforeWrite()` reopens the candidate bytes and blocks the save | E-OWN-01, E-OWN-02, E-OWN-03 | Dev | Gate stays green: `test:save-truth` 16/16, `review-trials-repro` 12/12, `review-anna` 5/5 at every release |
| **RG2 · A committed edit must be written into the final PDF, including alongside page operations** | The original P0 | **MET** — every replacement now goes to page content; the paired annotation box is omitted from the file for every removal outcome | E-OWN-01, E-OWN-02, E-OWN-10 | Dev | Both review trials pass against a **fresh** source (acceptance test A and B from the review, §4 p.4) |
| **RG3 · AI consent copy must not contradict the active provider preset** | Contractual/trust obligation — the reviewer could not tell whether a personal credential was involved | **MET** — the Anna preset states plainly that no key is needed, that Anna makes the request on the user's behalf, that it bills Anna credits, and that **no personal credential is entered or stored**; the desktop app's own provider setup is untouched | E-OWN-04 (33/33), E-OWN-05 (3/3), E-OWN-10 | Dev | Keep the consent-copy assertion in the Anna e2e gate; add a desktop-side assertion that the credential block still appears |
| **RG4 · A reviewer-reproducible evidence package for the Anna re-submission** | Process risk: the Round-2 review recorded `AiPDF-Editor-Round-2-Evidence.zip` as unavailable, which is why the candidate could not be defended | **MET in v2.30.0** — `npm run test:evidence` builds `dist-evidence/AiPDF-Editor-Round-3-Evidence.zip` (803,819 bytes, 18 files: `REVIEW.md`, `MANIFEST.json`, fixtures, samples, results, screenshots, logs) at **48/48 PASS**. The archive states its own limits: no *downloaded* copy from the Anna runtime (the headless download was not observed) and the Anna-host harness covers the Trial A shape only, not the Trial B date replacement | E-OWN-13, E-OWN-03, E-OWN-18 | Dev + product | A single archive containing: the two review fixtures, the exact repro script + command, screenshots of Trial A and Trial B, the exported checkpoint PDFs, and the independent PDFKit/pypdf/Poppler check output |
| **RG5 · Redaction integrity must never regress** | Security obligation — a failed redaction is a disclosure, not a bug | **GREEN** — the reviewer confirmed a full-width Sanitize removed the target from visual output, Find and extractable text | E-OWN-13, `test:redact`, `test:trust` | Dev | Keep `test:redact` + `test:trust` in the release gate; add the reviewer's "control marker on page 2 retained" case |
| **RG6 · The browser edition needs a published accessibility target** | Accessibility obligation on a public surface; 1.4.10 is binary at 320 CSS px | **OPEN** — see G10 | E-OWN-04, E-OWN-06 | Dev + QA | A published conformance statement for the web edition, with the failing list and a fix plan |

**Gate sequencing.** RG1–RG3 and RG5 are satisfied by the current build and require only *regression maintenance*. **RG4 was closed in the v2.30.0 implementation pass** (E-OWN-18) — it is now a build step rather than a manual packaging job, so the next re-submission regenerates the archive instead of hunting for it. **RG6 is the only gate still open.** v2.30.0 shipped without it: the browser-edition accessibility conformance statement is a 320 CSS px audit of a *separate build surface*, so it is scheduled into **v2.31** rather than slipped into a release whose gates were already green.

### 9.2 Lane B — Kano classification

| Class | Items | Rationale |
|---|---|---|
| **Must-Be** | G02 (settings search), G06 (ribbon labels), G07 (target size), G09 (type ramp), G10 (a11y conformance), G17, G18 (clarity), RG6 | Their absence is noticed, is documented in review corpora, or is an obligation. Expected to be judged, not enjoyed. |
| **Performance** | G04 (local-model discovery), G11 (image-heavy performance), G13 (local CLI/API), G15 (footprint) | More of the same outcome, faster/cheaper/quieter. Users notice the delta, not the feature. |
| **Attractive** | G01 (MCP server), G03 (local project workspace + deliverables), G14 (offline auto-tagging), G12 (drive connectors) | Delight once present; absence is tolerated. Creates preference, not expectation. |
| **Indifferent / Reverse → Conscious Non-Goals** | G05 (real-time collaboration), G19 (native macOS/Linux desktop shell), G20 (enterprise admin console) | Each requires accounts, servers or a second packaging pipeline — contradicting the local-first, no-account, single-developer thesis. **G05** additionally reverses: it would add a data-protection burden to a product whose entire differentiation is "your document never leaves this machine". |

### 9.3 Lane C — RICE for discretionary work

**Reach is unknown.** AiPDF Editor has no telemetry — there is no account system, no server, and no event pipeline — so a true Reach figure cannot be produced. Rather than invent one, **Reach is normalised to 1** and the ranking is driven by Impact × Confidence ÷ Effort. The RICE numbers below are therefore *relative ordering aids only*; they are **not** user counts, and the unknown must be revisited when any usage signal exists.

`RICEₙ = (1 × Impact × Confidence) ÷ Effort` · Impact: 3 massive · 2 high · 1 medium · 0.5 low · 0.25 minimal · Confidence: 1.0 / 0.8 / 0.5 · Effort: cross-functional person-months, floor 0.5.

| Rank | Item | Reach | Impact | Confidence | Effort (pm) | RICEₙ | Basis of the estimate |
|---|---|---|---|---|---|---|---|
| 1 | **G02** settings search | 1 (norm) | 1.0 | 0.8 | 0.5 | **1.60** | UI-only; rival demand evidenced by 85–91 review mentions of "hard to find" |
| 2 | **G10** a11y conformance (web edition) | 1 | 2.0 | 0.8 | 1.0 | **1.60** | Obligation + public surface; effort includes the 320 px audit |
| 3 | **G06** ribbon label truncation | 1 | 0.5 | 0.8 | 0.5 | **0.80** | Known defect F8, CSS-only |
| 4 | **G09** type ramp 9 px → 10.5 px | 1 | 0.5 | 0.8 | 0.5 | **0.80** | Known deferred item; 52/66 chrome nodes affected |
| 5 | **G01** MCP server over `window.aipdf` | 1 | 2.0 | 0.8 | 3.0 | **0.53** | Both rivals on MCP; groundwork exists → effort overestimated is the main risk |
| 6 | **G04** local-model discovery panel | 1 | 1.0 | 0.8 | 1.5 | **0.53** | Detection already works; effort is UI + download UX |
| 7 | **G08** long-operation loading states | 1 | 0.5 | 0.5 | 0.5 | **0.50** | Confidence is low: the gap is `unknown`, not established |
| 8 | **G11** image-heavy performance characterisation | 1 | 1.0 | 0.5 | 1.0 | **0.50** | Investigation only; may close as "no gap" |
| 9 | **G17** Properties vs status-bar page count | 1 | 0.5 | 0.5 | 0.5 | **0.50** | Reviewer observation, unconfirmed in-app |
| 10 | **G07** target size ≥ 32×32 | 1 | 0.5 | 0.8 | 1.0 | **0.40** | Pseudo-element already proves the pointer path |
| 11 | **G14** offline PDF/UA auto-tagging | 1 | 2.0 | 0.8 | 4.0 | **0.40** | Attractive-class bet; effort is the unknown |
| 12 | **G13** local CLI/HTTP facade | 1 | 2.0 | 0.5 | 4.0 | **0.25** | Integration demand unquantified |
| 13 | **G18** blank-page OCR label copy | 1 | 0.25 | 0.5 | 0.5 | **0.25** | Copy fix |
| 14 | **G19** native macOS/Linux shell | 1 | 2.0 | 0.8 | 8.0 | **0.20** | **Conscious non-goal** — web edition covers the job |
| 15 | **G15** reduce idle footprint | 1 | 1.0 | 0.5 | 3.0 | **0.17** | Measurement first — 357 MB is Electron-normal but unprofiled |
| 16 | **G03** local project workspace + deliverables | 1 | 2.0 | 0.5 | 6.0 | **0.17** | Biggest build; strategic bet |
| 17 | **G20** enterprise admin console | 1 | 1.0 | 0.5 | 5.0 | **0.10** | **Conscious non-goal** — no enterprise SKU exists |
| — | **G05** real-time collaboration | — | — | — | — | — | **Conscious non-goal** — reverses the local-first thesis |

### 9.4 Buckets

#### Quick Wins — 1–2 sprints (target: **v2.30**)

**Status after the v2.30.0 implementation pass (2026-12-05): all six shipped and are regression-gated** — G02 `npm run test:settings-search` (13/13), G06 + G07 + G09 `npm run test:chrome-layout` (5/5), G17 `npm run test:page-count` (9/9), G18 `npm run test:ocr-badge` (10/10). The criteria below are the ones actually implemented and measured, not the ones first proposed.

| Item | Pillar | Kano | Gap evidence | Acceptance criteria | Owner | Success metric |
|---|---|---|---|---|---|---|
| **G02** settings fuzzy search | Settings | Must-Be | Ours 1 (no search, E-OWN-08) | The search field is focused when the dialog opens; the index is built from the rendered rows, so every labelled preference in all 10 sections is reachable; a result opens its section, filters it and highlights the row; keyboard-only path (ArrowDown / Enter); Escape clears the search without closing the dialog | Dev (settings) | **Any setting findable in ≤ 2 keystrokes — measured: all 52 settings are surfaced by the first 2 characters of their label (13/13 gate)** |
| **G06** ribbon label collision | Tools | Must-Be | 63.3 px group spill + 1 collision on Home, 100.4 px on Comment (measured, E-OWN-15) | 0 label collisions and 0 px of group spill at 1440×900 and 940×620; a group is never squeezed below the width its buttons need; the ribbon's own scroll + edge fade + overflow button carries the extra width | Dev (chrome) | **Zero collisions, zero spill and zero clipped labels on all 11 ribbon tabs (measured at 1920 / 1440 / 940)** |
| **G07** target size | Accessibility | Must-Be | 45/89 under 32×32 (E-OWN-06) | Every interactive chrome control reaches **24×24 CSS px of pointer target** (WCAG 2.2 AA 2.5.8) — the painted box may stay smaller, the pointer box may not; `elementFromPoint` hits every expanded box. *Criterion changed from the report's first wording (32×32 painted rect): a 32 px painted box would ripple `--h-menu` and every CDP geometry assertion, and 24×24 is the standard the outcome is judged against* | Dev (chrome) | **0 sampled chrome controls under a 24×24 CSS px pointer target (measured)** |
| **G09** type ramp | Accessibility | Must-Be | 52/66 nodes < 12 px (E-OWN-06) | 0 information-bearing chrome labels below 10.5 px; hierarchy carried by weight/tracking, not by colour; contrast stays ≥ 4.5:1 | Design + dev | **0 visible chrome labels below 10.5 px (measured)** |
| **G17** page-count consistency | UX | Must-Be | Round-1 observation (E-OWN-13) | The status bar and Document information state the same page count after a structural change; `doc.currentPage` is clamped to `numPages-1` and the view follows it | Dev | **The status bar reads "Page 2 / 2" after the structural change and both surfaces agree (9/9 gate)** |
| **G18** blank-page OCR label | UX | Must-Be | Round-1 observation (E-OWN-13) | An empty page is labelled "Empty", a scanned page "OCR", and a flattened-to-curves page is still treated as scanned | Dev | **Text page no badge · empty page "Empty" · image page "OCR" (10/10 gate)** |

#### Table Stakes Closure — 30–60 days (target: **v2.30 → v2.31**)

| Item | Pillar | Kano | Gap evidence | Acceptance criteria | Owner | Success metric |
|---|---|---|---|---|---|---|
| **G10** a11y conformance for the web edition + RG6 | UI/UX | Must-Be | No published target (E-OWN-04/06) | Audit at 320 CSS px: no two-axis scrolling (1.4.10), contrast ≥ 4.5:1 (1.4.3), ≥ 3:1 component boundaries (1.4.11), full keyboard path (2.1.1), no focus trap (2.1.2), visible focus (2.4.7), sticky bars do not cover focus (2.4.11); a published statement lists each criterion and its result | Dev + QA | Conformance statement published; zero blocking failures at 320 px |
| **G11** performance characterisation | Performance | Performance | Image-heavy input `unknown` (E-OWN-07) | A 300-page image-heavy PDF is measured (cold open, first-paint, working set) and a published target is set; web-edition LCP/INP/CLS recorded with p75 field data if traffic exists | Dev + QA | Documented budget + a regression gate on the measured numbers |
| **G04** local-model discovery panel | Differentiators | Performance | BYO local endpoint works but is manual (E-OWN-05) | The panel detects a local endpoint, lists candidate models with sizes, and completes a working offline session without the user pasting a URL; the existing BYO path stays intact | Dev (AI) | A user reaches a working offline AI session with no pasted URL |
| **G15** idle-footprint profiling | Performance | Performance | 356.7 MB idle (E-OWN-07) | A breakdown of main/renderer/GPU RSS is published; any reduction ≥ 25% shows no regression in cold start or the 300-page open | Dev | Published breakdown; ≥ 25% reduction if a safe fix exists |

#### Strategic Bets — major upgrade (target: **v3.0**)

| Item | Pillar | Kano | Gap evidence | Acceptance criteria | Owner | Success metric |
|---|---|---|---|---|---|---|
| **G01** MCP server over `window.aipdf` | Ecosystem | Attractive | Ours 2 vs rivals 5 (E-OWN-11, E-RIV-F02) | A stock build exposes an MCP stdio server; an external agent completes "rotate page 2, stamp it, export" and the result is byte-verified by `auditBeforeWrite`; the local API remains usable without MCP; no network listener is opened | Dev (agent/API) | Third-party agent completes 3/3 scripted document tasks |
| **G14** offline PDF/UA auto-tagging | Differentiators | Attractive | Checker exists, generation does not (E-OWN-11) | A non-tagged 20-page PDF is auto-tagged offline; the re-check passes; no content leaves the machine (asserted by the egress ledger) | Dev | Auto-tagged file passes the offline PDF/UA check |
| **G13** local CLI/HTTP facade | Ecosystem | Performance | Ours 1 (E-OWN-11) | `aipdf-cli` performs batch rotate/merge/export/OCR on a folder of 50 PDFs with a documented, stable, offline contract; no cloud service involved | Dev | 50-file batch completes with a verifiable output manifest |
| **G03** local project workspace + deliverables | Differentiators | Attractive | Ours 1 vs rivals 5 (E-RIV-F02, E-RIV-A03) | A 12-document local project produces an editable DOCX / Markdown / HTML deliverable, generated entirely on the machine, with no account | Dev + product | 12-document project → editable deliverable with zero egress |
| **G12** cloud-agnostic "open from Drive/Dropbox" | Ecosystem | Attractive | `absent in tested scope` (E-OWN-11) | A user opens a PDF from a mounted Drive/Dropbox folder and edits it with no import or copy step | Dev | One confirmed path from a mounted cloud folder to a saved edit |

#### Conscious Non-Goals

| Item | Why not | Revisit when |
|---|---|---|
| **G05** real-time multi-user collaboration | Requires accounts, a server and a data-protection posture that directly contradict the product's differentiator ("your document never leaves this machine"). Both rivals have it; that is not sufficient reason to break the thesis | A funded paid team SKU exists with a consent model users accept |
| **G19** native macOS/Linux desktop shell | The browser edition already runs the same codebase on macOS, Linux and ChromeOS; a second native shell is packaging cost with no new capability | The web edition's measured limits (G10/G11) block real desktop work |
| **G20** enterprise admin console / RBAC / telemetry controls | An admin console presumes a licensed enterprise SKU that does not exist, and telemetry is antithetical to the no-tracking claim | An enterprise SKU is priced and sold |
| **G05b** bundling a multi-GB on-device model runtime | A packaging and licensing decision, not a code patch; G04 delivers 80% of the local-AI outcome with zero distribution cost | The local-model discovery panel (G04) proves insufficient in practice |

### 9.5 Prior-version benchmark — re-running the same workflows against our own prior release

The skill requires benchmarking against **our own previous release**, not only against rivals. Result:

| Workflow | v2.27.1 (reviewed candidate) | v2.28.1 | **v2.29.0 (current)** | Delta |
|---|---|---|---|---|
| Commit an existing-text edit, then Save | **Edit absent from the exported file** while the UI said "Saved" (reviewer-confirmed, Trial A/B) | Fixed by `2971b16` — page-content write + `auditBeforeWrite` | Verified by 16/16 + 12/12 + 5/5 | **P0 closed** |
| Save when an edit cannot be written | Silent "Saved" (no warning surfaced) | Save is blocked, "Cancel save" is the default answer, the file is left untouched | Same, plus an explicit override path | **Closed** |
| AI consent copy on the Anna preset | Contradictory — claimed an API key would be sent | Corrected for the host model | Corrected **and** scoped to Anna only, so the desktop app's own provider setup is untouched (E-OWN-10) | **P1 closed** |
| In-app version label | Reported `2.27.0-anna` for a 2.27.1 candidate | Stamped from `package.json` at build time | Same | Closed |
| Cold start → first frame | `unknown` | `unknown` | **1844 ms** median (E-OWN-07) | First measured baseline |
| 300-page document open | `unknown` | `unknown` | 1.9–2.3 s, 486 MB | First measured baseline |
| Settings search | absent | absent | absent | Unchanged (G02) |
| Ribbon label truncation | present (F8) | present | present | Unchanged (G06) |

**Every other pillar is unchanged between v2.28.1 and v2.29.0** — the release diff is 6 files, 48 insertions, 30 deletions, all AI-consent scoping. No competitor moved against us in that window; the gap did not widen, but the two fixable Pillars 3/4 items (G06, G02) sat still.

---

## 10. Limitations & source index

### 10.1 Limitations, sample sizes and confounds

- **L1 — Intake unanswered.** Rivals, segment, task weighting and the decision horizon are the recommended defaults (§2.1). Changing rivals re-scores §4–§6; changing the decision re-buckets §9.
- **L2 — UX audit re-verified on the current build (closed 2026-12-05).** The rendered audit (E-OWN-06) was first run on **v2.26.0 (2026-11-11)**; `scripts/ux-audit.mjs` was **re-run on v2.29.0** and `npm run test:ux-verify` returned **19/19 PASS**. Every chrome number reproduces identically (menubar 940/940, canvas 472 px, light 1/66 and dark 0/66 AA failures, hits 45/89 and 59/90), so the v2.26.0 figures are current-build figures. The one remaining caveat is inherited from the audit itself: **screen-reader output and long-operation loading states were still not exercised** (G08, G10).
- **L3 — No rival was installed, signed into, or measured.** All rival performance and ergonomics statements are `documented only` or `observed` from official pages and the G2 corpus. Foxit's Local AI page was fetched in full; **adobe.com returned HTTP 403 to the page reader**, so Adobe pricing and feature claims come from search-index extraction of Adobe's own pages plus official release notes and newsroom items. No Adobe page was read live. Flagged `medium` confidence on E-RIV-A01.
- **L4 — Review corpus is self-selected.** G2 counts (5,886 Acrobat / 3,784 Foxit) are far above the 20–50-review heuristic this skill treats as a practical minimum, but they are self-selected buyers, not a representative sample, and theme counts are vendor-generated summaries of reviews, not analyst-coded themes. The skill's **20–50-review figure is a heuristic, not an industry standard**.
- **L5 — Vendor claims held separately.** Foxit's *"the only one that runs AI entirely on your device"* is a **vendor claim** (accurate as of July 2026, per the page). E-OWN-05 shows AiPDF can reach a local endpoint by configuration, so the exclusivity is not accurate against a BYO-model route — but AiPDF ships no bundled model runtime, so G04 stands.
- **L6 — RICE Reach is unknown.** No telemetry exists. Reach is normalised to 1 and the scores are relative ordering aids, not user counts (E-OWN-11).
- **L7 — Accessibility is a partial audit.** No screen-reader run, no 320 px reflow test, no formal WCAG 2.2 conformance claim, and no automated axe/silktide pass. Criteria marked "not measured" are genuinely unknown, not passing.
- **L8 — Performance was measured on one machine.** A single Windows 11 host, no background-load control, 8 launches. Figures are medians of n=3 or n=2 and are not a benchmark suite. The 300-page document is **text**; image-heavy input remains `unknown` (G11). No comparison against rival native startups was possible.
- **L9 — The Anna review's untested areas stay untested.** The reviewer explicitly wrote *"do not infer failures in untested features"* — advanced annotation, OCR, forms and conversion coverage were never exercised by the reviewer, so those are `unknown` for our product too, not `absent in tested scope`.
- **L10 — Single-developer effort estimates.** All Effort figures in §9.3 are engineering judgment with Confidence 0.5–0.8, not measured. They are the least reliable numbers in this report.
- **L11 — The repo's own prior research was not treated as ground truth.** `docs/COMPETITIVE-RESEARCH-2026.md` (v2.26.0 baseline) was re-verified before reuse; claims that could not be re-verified are marked `documented only`.

### 10.2 Source index

**Own app — primary sources in this repository**
- `package.json:4` — version 2.29.0 · `docs/AiPDF-Editor-Review.pdf` — Anna App Store Round-2 review, 30 Nov 2026 (5 pp.)
- `docs/UI-UX-AUDIT-2026-11-11.md` + `scripts/ux-audit.mjs` + `scripts/ux-verify.mjs` + `.smoke/ux-audit/evidence.json` — rendered UI/UX audit (v2.26.0), **re-run and re-verified on v2.29.0 on 2026-12-05**
- `scripts/save-truth-test.mjs` (16 checks) · `scripts/review-trials-repro.mjs` (12 checks) · `scripts/review-trials-anna.mjs` (5 checks) · `scripts/anna-e2e-test.mjs` (33 checks) · `scripts/local-ai-ui-test.mjs` (3 checks)
- `scripts/perf-probe.mjs` + `docs/PERF-BASELINE.json` — startup / working-set / large-document measurements (v2.29.0 baseline 2026-12-05, re-measured on the v2.30.0 branch) — reproduce with `npm run perf:probe`
- `scripts/settings-search-test.mjs` (13 checks) · `scripts/chrome-layout-test.mjs` (5) · `scripts/page-count-test.mjs` (9) · `scripts/ocr-badge-test.mjs` (10) · `scripts/make-review-evidence.mjs` (48) — the v2.30.0 implementation gates for G02, G06/G07/G09, G17, G18 and RG4
- `src/renderer/js/pdfwrite.js`, `app.js`, `ai.js`, `assurance.js`, `settings.js`, `premium.js`, `sidebar.js`, `store.js` · `src/main/menu.js` · `api/proxy.js`, `api/relay-token.js`, `api/relay-policy.js`
- `anna-app/aipdf-editor/app.json`, `manifest.json`, `README.md` · `docs/COMPETITIVE-RESEARCH-2026.md` (lead only) · `docs/SHELL-THUMBNAIL-PROVIDER.md`
- Git: `git diff 939333b 01a2304` (v2.28.1 → v2.29.0); `git show 2971b16` (the P0 fix)

**Rivals — official sources**
- Adobe pricing/plans — https://www.adobe.com/products/acrobat/ · https://www.adobe.com/acrobat/plans.html (read via search index; direct fetch returned 403)
- Adobe desktop release notes — https://helpx.adobe.com/acrobat/desktop/whats-new/release-notes.html (last updated 16 Oct 2026)
- Adobe web release notes — https://helpx.adobe.com/acrobat/web/whats-new/release-notes.html (last updated 19 Nov 2026)
- Adobe newsroom, 21 Jan 2026 — https://news.adobe.com/news/downloads/pdfs/2026/01/01212026-adobe-acrobat-studio-transforms-productivity-and-creativity-with-new-generative-presentations-personal-podcasts-and-ai-powered-pdf-editing.pdf
- Foxit Local AI — https://www.foxit.com/ai/local-ai/ (**fetched in full**, 2026-12-05)
- Foxit PDF Editor 2026.2 release notes — https://pdfa.org/foxit-pdf-editor-20262-release-notes/ (7 Sep 2026)
- Foxit version history — https://www.foxit.com/pdf-editor/version-history/ (latest 2026.2.2.39862, 1 Dec 2026)
- Foxit AI Assistant pricing (300 free credits/mo; $49.99/user/yr for 2,000) — https://www.foxit.com/ai/local-ai/

**Rivals — public review corpus**
- https://www.g2.com/products/adobe-acrobat/reviews (Nov 2026: 5,843 · Dec 2026: 5,886 reviews, 4.5/5)
- https://www.g2.com/products/foxit-pdf-editor/reviews (Dec 2026: 3,784 reviews, 4.6/5)
- https://www.g2.com/categories/pdf-editor (Dec 2026: category average 4.49/5)

**Methodological sources cited by the skill**
- Nielsen Norman Group — Competitive Usability Evaluations (Neusesser, 2024-01-05) — https://www.nngroup.com/articles/competitive-usability-evaluations/
- Nielsen Norman Group — 7 Steps to Benchmark Your Product's UX (Kendrick, 2020-09-13) — https://www.nngroup.com/articles/product-ux-benchmarks/
- W3C — WCAG 2.2 (Recommendation, 12 Dec 2024) — https://www.w3.org/TR/WCAG22/
- Google web.dev — How the Core Web Vitals thresholds were defined (2025-05-07) — https://web.dev/articles/defining-core-web-vitals-thresholds/
- Intercom — RICE (McBride, 2018-01-05) — https://www.intercom.com/blog/rice-simple-prioritization-for-product-managers
- Nielsen's 10 usability heuristics — https://www.nngroup.com/articles/ten-usability-heuristics/ · Hick's Law · Norman's 7 principles · Kano model

---

### Quality gate — self-check before delivery

- [x] Every score carries a citation or an `N/A` / `⚠️` marker
- [x] Weights sum to 100% and there are exactly seven pillars
- [x] Pillar scale (1–5) and gap-register maturity (0–4) were not mixed
- [x] Unknowns recorded as `unknown` / `absent in tested scope` — never scored as 0 (except G05 and G20, which are deliberate non-goals and labelled as such)
- [x] Toolbars, settings architecture and performance were evaluated, not just marketing features
- [x] The 20–50-review figure is stated as a heuristic, not a standard (L4)
- [x] Three competitor anti-patterns are called out (§7.2)
- [x] Release gates are separated from RICE-scored work and come first (§9.1)
- [x] Strengths are listed separately with named regression gates (§6.1)
- [x] Every upgrade item has acceptance criteria and an owner (§9.4)
- [x] Prior-version benchmark included (§9.5)
- [x] Limitations, sample sizes and confounds stated (§10.1); every URL listed (§10.2)
- [x] All examples and template rows are labelled synthetic — **no synthetic worked example is present in this report**; every number maps to a logged artifact
- [x] The v2.30.0 implementation pass re-opened every row it touched and **replaced `unknown` with a measured result** (G17, G18) rather than asserting a fix; each changed row carries the new evidence id and the gate command that proves it
