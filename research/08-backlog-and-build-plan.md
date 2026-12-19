# 08 — Backlog & Engine-Outward Vertical Build Plan

**Starting state (2026-12-15):** source tree **v2.31.3** (`main` @ `da34926`); `web-dist/` current (67.52 MB / 283 files); `anna-app/aipdf-editor/bundle/` **stale** (pre-2.31.0, 274 files / 31.15 MB); Anna app status **rejected**, latest cut **v2.28.1**; manifest validates; `test:anna-adapter`, `test:anna-e2e`, `test:review-anna` exist.

---

## 1. Prioritized 80/20 Backlog

### P0 — Must (core correctness, platform blockers)

| ID | Item | Type | Effort | Acceptance criteria |
|---|---|---|---|---|
| P0-1 | Rebuild Anna bundle from v2.31.3 (`build:web` + `build-anna.mjs`) | Parity | S | Bundle has only `app.css`+`premium.css`; includes `skills.js`/`bookmarks.js`/`hotfolder.js`; ≤34 MB, ≤400 files, ≤4 MB max, 0 bad paths; `validate --strict` ✓ |
| P0-2 | `verifySavedBytes()` — independent pdf.js re-parse on every save + fail-closed gate (AC-003) | Differentiator | M | Every save in `save-truth`/`review-anna`/`anna-e2e` re-parses; page count, rotations, new-text-present/old-text-absent asserted; blocked save reports reason |
| P0-3 | 50-trial randomized edit matrix incl. CJK/Nepali/non-Latin-1 + rotated pages (AC-004, AC-005) | Differentiator | M | 50/50 pass; CJK/Nepali strings extract verbatim; /Rotate 90/270 annotation positions within 1 pt after save |
| P0-4 | Custom in-app modal; remove `alert`/`confirm` on Anna path (AC-009) | Platform blocker | S | E2E stubs `window.alert/confirm/prompt` to throw; confirmation + destructive flows use the modal DOM |
| P0-5 | APS durable state: `anna.storage` `scope:"app"` hydrate/persist, localStorage mirror, truthful status (AC-012) | Platform blocker | M | New-instance hydrate restores settings/recents; APS failure → "session only"; reload E2E restores |
| P0-6 | Energy transparency: estimate labels on every AI control + custom `> 20 Energy` modal + `thinking:false` + capped `maxTokens` (AC-010) | Platform blocker | M | E2E asserts label text on each AI entry point; >20 path opens modal and does not call host before confirm; 3-run readings ≤5 Energy (Tier 1) |
| P0-7 | Retry circuit breaker + timeout + `maxTokens` handling in `annaChat` (AC-011) | Platform blocker | S | Fault injection: quota → 1 call/0 retries; role error → ≤2 calls; timeout aborts; maxTokens surfaced |
| P0-8 | Untrusted-PDF hardening: `isEvalSupported:false, enableScripting:false` on every `getDocument` (AC-013) | Hardening | S | grep gate passes; malicious-JS fixture executes nothing; parse still works |
| P0-9 | Redaction proof cases: image region, neighbour-safety, proof rows (AC-006) | Differentiator | S | `test:redact` + new cases green; verified label only with byte-level proof |

### P1 — Should (engine advantage & signature edge)

| ID | Item | Type | Effort | Acceptance criteria |
|---|---|---|---|---|
| P1-1 | **S1 Save Receipt** UI + model (`doc.lastReceipt`) | Differentiator | S | Receipt shown after save with 4 assertions; blocked saves show reason; receipt cleared on next edit |
| P1-2 | **S3** redaction proof rows inside the receipt / Trust Centre | Differentiator | S | Verified redaction shows "target absent from saved bytes" row |
| P1-3 | **S2** plan Energy labels + per-row resolved/rejected display on Anna | Differentiator | S | E2E fixture plans show estimate + resolved rows; unresolvable row shown rejected |
| P1-4 | **S4** "Zero-Energy core" copy in Trust Centre / AI dock (what is free vs Energy) | Differentiator | S | Copy present, honest, EN/ZH |
| P1-5 | **S5** Document audit panel (forensics + PDF/UA checklist: language, title, alt text, headings, table headers) | Differentiator | M | Panel lists findings from `forensics.js` + `autotag.js`; read-only; no false "pass" |
| P1-6 | Host theme/locale hooks + EN/ZH for new Anna UI (AC-016) | Platform | S | Theme/locale events update DOM/strings; new strings have ZH |
| P1-7 | Progress/cancel surface + benchmark gate (AC-014) | Reliability | M | First page ≤1.5 s; zoom step ≤100 ms warm; progress visible ≤3 s; 200-page save ≤2.5 s |

### P2 — Could (experience & controls)

| ID | Item | Effort | Acceptance |
|---|---|---|---|
| P2-1 | Receipt history (last N saves) in Trust Centre timeline | S | Rows survive reload via APS |
| P2-2 | AI Q&A "not found in document → say so" prompt + suggested follow-ups (borrowed from Gemini Notebook) | S | Fixture asserts refusal when answer absent |
| P2-3 | Command palette entries for new audit/receipt actions | S | Palette lists them; keyboard works |
| P2-4 | Chat artifact result card (`chat.append_artifact({artifact:{…}})` nested) after plan applied | S | Card appears; nested `artifact` wrapper (gotcha #1) |

### P3 / Won't (explicitly rejected for this cycle)

| Item | Reason |
|---|---|
| Mobile form factor (`form_factors:["mobile"]`) | uv ≤ 2 in matrix; desktop window only for now |
| Real-time collaboration / Document Engine | Single-user local-first; server would break 0-Energy promise |
| Cloud document vault (`files/*`/`upload.*`) | v1 keeps documents on the user's device; privacy promise |
| In-browser local LLM (WebLLM) | Model weights bust 50 MB bundle; host LLM exists |
| Server-side Executas (`tools.invokeAsync`) | Bundle-only app; adds Python/Node runtime + review surface |
| pdf.js 6.x upgrade in this cycle | L/High risk; TRIAL only; not needed for any AC |
| Pricing / subscription / account UI | Out of scope (platform meters Energy) |
| OCR languages beyond eng/hin/nep | Bundle quota + scope |
| E-signature workflows | Not the core loop; scope creep |

**80/20 verification:** the first 4 P0 items (bundle rebuild, verified save, edit matrix, custom modals) + P0-5/6/7 are the 20% that delivers ~80% of review-passing value: they cover every CRITICAL contract, every platform blocker found by the audit, and the moat. P1 items are the differentiators that turn the pass into an edge.

---

## 2. Architecture & Headless Core

The renderer already isolates pure logic in browser modules (`pdfwrite.js`, `editplan.js`, `forensics.js`, `redaction.js`, `ocr.js`, …) with Node/CDP test harnesses; the Anna build is a curated copy of `web-dist/` with the OCR subset. The engine stays headless-testable: `verifySavedBytes(bytes, expectations)` must be a pure function of bytes (pdf.js only), so it can be unit-tested and fuzzed outside the UI. ADRs: `09-adr/ADR-001…007`.

---

## 3. Vertical Build Plan (engine-outward slices)

| Slice | Scope | Exit criteria (numeric + tests) |
|---|---|---|
| **1 — Rebuild & Walking Core** | `npm run build:web` → `node scripts/build-anna.mjs`; inspect bundle; `anna-app validate --strict`; run `test:anna-adapter`, `test:anna-e2e`, `test:review-anna`, `test:save-truth` | validate ✓; bundle ≤34 MB / ≤400 files / ≤4 MB max / 0 bad paths; only `app.css`+`premium.css`; 3 gates green against rebuilt bundle; stale pre-2.31 assets gone |
| **2 — Durability, Recovery & CRITICAL/HIGH Contracts** | AC-003 `verifySavedBytes`, AC-004/005 edit matrix, AC-006 redaction cases, AC-007 multi-op undo, AC-009 custom modal, AC-010 Energy labels + modal, AC-011 circuit breaker, AC-012 APS state, AC-013 hardening, AC-016 theme/locale; AC-014 benchmarks | Every CRITICAL/HIGH contract has a green automated test; edit matrix 50/50; Energy 3-run avg ≤5 (Tier 1) / ≤20 (Tier 2); 0 native dialog calls; retry call counts within bounds |
| **3 — Signature Edge** | S1 Save Receipt UI, S3 proof rows, S2 plan labels, S4 zero-Energy copy, S5 audit panel (P1-1…P1-6) | Receipt visible after save; blocked save shows reason; audit panel lists ≥3 finding classes; E2E covers each |
| **4 — Minimal Control Surface** | Verify Anna window at 1000×600 and 1440×900: ribbon scroll, sidebar, modals, progress, receipts, toast; theme/locale toggle | No horizontal page scroll at min size; every P0 control reachable by keyboard; E2E responsive checks green |
| **5 — Frontier Edge (conditional)** | Only if benchmarks fail: pdf.js 6 spike branch; OffscreenCanvas render; otherwise none | A spike report with numbers; no merge without 100% AC pass |
| **6 — Hardening, Audit & Release Evidence** | Review evidence package (independent extraction of saved PDFs, screenshots, logs, Energy readings, 3-run); full gate sweep; `apps push` + `sync-meta` + `cut`; human checkpoint before `submit-review` | Evidence zip reproducible by one command; all gates green; cut version strictly > 2.28.1; submit only on explicit human approval |

---

## 4. Proof Plan (Verification Suite)

| Layer | What it proves | Where |
|---|---|---|
| Unit / pure | `verifySavedBytes`, plan resolution, Energy estimate table, receipt model, modal state machine | `scripts/*-test.mjs` pure tests (Node) |
| Integration (adapter) | Host-SDK boundary: `llm.complete` mapping, storage scope, theme/locale events, retry counts, `chat.append_artifact` nesting | extend `scripts/anna-adapter-test.mjs` |
| E2E (real runtime) | Real `anna-app dev` dispatcher + fresh Chromium: upload, edit, approve, save, reopen, saved-byte checks, responsive, CSP/network guards | `scripts/anna-e2e-test.mjs` + `scripts/review-trials-anna.mjs` |
| AC regression | Each AC-### maps to ≥1 assertion (table in `05-avoidance-contracts.md`) | gate suite |
| Property / fuzz | 50-trial randomized edit matrix; malformed / malicious PDFs (JS actions, broken xref, damaged cmap) | new `scripts/edit-matrix-test.mjs` |
| Failure injection | 429 quota, provider error, timeout, APS failure, storage quota, blocked download, missing font | adapter + E2E stubs |
| Soak / benchmark | 200-page save, 100-page open/zoom, OCR 200 DPI, repeated save ×10, memory peak | new `scripts/anna-bench.mjs` (CDP) |
| Independent extraction | Saved PDFs re-read with pdf.js outside the app (and `pdftotext`/pypdf if available) | review evidence script |

**Reproducible commands (target):** `npm run build:web && node scripts/build-anna.mjs && (cd anna-app/aipdf-editor && anna-app validate --strict)` · `npm run test:anna-adapter` · `npm run test:anna-e2e` · `npm run test:review-anna` · `npm run test:save-truth` · `npm run test:editplan` · `npm run test:redact` · new `npm run test:anna-matrix` · new `npm run test:anna-bench`.
