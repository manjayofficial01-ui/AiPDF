# 00 — Executive Brief (Engine-First Research & Blueprint)

**Run:** 2026-12-15 (`RUN_DATE`) · **Mode:** FULL · **Target:** AiPDF Editor — Anna App edition (`anna-app/aipdf-editor`, Anna app id 974, handle `manjaydongol`, slug `aipdf-editor`) · **Source tree:** v2.31.3 (`main` @ `da34926`)

**Live platform state at run time (Fact, via `anna-app apps status/versions`, 2026-12-15):** Anna app status **`rejected`**; latest cut **v2.28.1** (version id 3106, created 2026-12-01); no published version; 5 cuts exist (2.26.0, 2.27.0, 2.27.1, 2.28.0, 2.28.1); `review_message: null`. The local `bundle/` was last assembled 2026-12-06: **274 files, 31.15 MB, largest file 3.72 MB**, still ships the deleted `theme-claude.css` / `theme-professional.css` and lacks `skills.js`, `bookmarks.js`, `hotfolder.js` — i.e. it predates v2.31.0. The source tree is v2.31.3 (`web-dist/` 67.52 MB / 283 files; the Anna build script curates OCR assets down to fit).

---

## 1. Product framing

> For **Anna OS users working with PDFs inside anna.partners**, the AiPDF Editor Anna edition takes **a PDF opened in the Anna window**, runs an **in-bundle browser PDF engine (parse → transform → rebuild → independently re-parse and verify → save) plus Anna's host LLM for reviewable edit plans**, and produces **a saved PDF that provably contains the user's changes — with every non-AI workflow at 0 Energy and every AI action priced upfront in Energy**.

## 2. Core engine (Tier 0) — "the verified save loop"

`open → parse/render (pdf.js) → object + block model → typed transform (edit / annotate / redact / OCR / pages) → rebuild bytes (@cantoo/pdf-lib) → independent re-parse verification (pdf.js) → audit-before-write → commit saved state → save`

If the saved file lacks the edit the user saw on screen, the app is worthless. That is not a hypothesis: the Anna App Store round-2 review returned **CHANGES REQUIRED / NOT APPROVED** on candidate v2.27.1 (30 Nov 2026, `docs/AiPDF-Editor-Review.pdf`) because two trials showed the replacement on screen while the Saved PDF kept the original text. The same defect class appears in every competitor's bug history (§04). **The save path is the product.**

## 3. Top 5 moats (`MOAT-CANDIDATE`, present in 4+ of 6 competitors)

| ID | Moat | Evidence of shared defect (4+/6) | Our guard |
|---|---|---|---|
| M1 | **Verified save truth** — every save is re-parsed by an independent engine and "Saved" is only reported when the change is provably in the bytes | pdf-lib #141 (edits silently lost on reload of its own output), #143 (incremental save corrupt/bloat); pdf.js #22123 (non-Latin FreeText edit keeps old appearance), #22208 (comment edit lost on save), #22212 (form change omitted on save); Nutrient CORE-1137, CORE-1364, CORE-1335; Stirling #2006 (flatten loses form text), #8709 (FreeText saved in wrong font); our own v2.27.1 review (0/2 trials) | `auditBeforeWrite()` blocks `cover-fallback` / `overset` / `empty-write`; `test:save-truth`, `test:review-anna` |
| M2 | **Font & script fidelity on save** — CJK / non-Latin-1 / damaged-cmap / subset fonts round-trip | pdf-lib #144 (CJK subset silently corrupted), pdf.js #22123, Nutrient CORE-1350 / CORE-1308 / CORE-1334 / CORE-1307, Stirling #8709 | Font-resolution + extraction re-check of the replacement text in the rebuilt bytes |
| M3 | **Reviewable AI edit plans** — typed operations resolved against the real block model, nothing changes before approval, one verified undoable commit | Adobe conversational editing (Aug 2026) is prompt-first; Nutrient AI Assistant is tool-call chat; Smallpdf AI is chat/summarise; none publishes a reviewable typed plan | `editplan.js` + `agent.js` + `test:editplan`; plan rows rejected when unresolvable |
| M4 | **Verified redaction proof** — after sanitize, old text absent from bytes and pixels | Nutrient CORE-1360 / CORE-1366 / CORE-1304 / CORE-1321 (redaction over images fails / removes neighbours / colour swap / SSN preset false positive) | `redaction.js` + `redactproof.js` + `test:redact` |
| M5 | **Zero-Energy local-first core on Anna OS** — edit / annotate / OCR / redact / save at 0 Energy; AI opt-in only; no Anna-store competitor | Anna store catalog: 77 public apps, none is a dedicated PDF editor (fetched 2026-12-15); browser incumbents are cloud-subscription or server-bound | Tier 0 = 0 Energy; AI labels + `> 20 Energy` modal + circuit breaker |

## 4. Signature edge (3–5 committed capabilities, verified absent against the top 5)

| ID | Capability | One-line promise | Gap / confidence |
|---|---|---|---|
| S1 | **Verified Save Receipt** | After every save the app re-reads the written file with an independent parser and shows a receipt ("new text present on p.1, old text absent, rotation kept") — or blocks the save | Gap 6/6, *not found in sources reviewed* for all six |
| S2 | **Reviewable AI Edit Plan** | Describe a change in plain language → a typed plan resolved against the real document → approve → verified, single-undo commit | Gap 5–6/6, *not found in sources reviewed* |
| S3 | **Verified Redaction Proof** | Redaction is only labelled verified after a post-sanitize byte-level check confirms the target text is gone | Gap 5–6/6, *not found in sources reviewed* |
| S4 | **Zero-Energy Offline Core** | Every non-AI action (edit, OCR, redact, organise, save) costs 0 Energy and needs no network; AI is explicitly priced upfront | Gap 4–6/6 (Sejda free tier = 3 tasks/h, Smallpdf free tier limited; Anna store has no peer) |
| S5 | **Hidden-content & accessibility audit** | One pass reports embedded scripts, incremental-update history, leftover redaction-surviving text and PDF/UA gaps | Gap 5/6 (Stirling 3.6.0 shipped PDF/UA checker + tagging on 2026-12-12 → parity pressure; forensics still absent) |

## 5. Stack & fallbacks (per ADRs)

| Layer | Choice | Fallback |
|---|---|---|
| Parse / render / verify | pdf.js `pdfjs-dist` 4.10.38 (pinned) | Upgrade path to 6.5.438 is a TRIAL, not a prerequisite (ADR-001) |
| Write / rebuild | `@cantoo/pdf-lib` 2.11.1 (MIT) | Full rebuild only; never incremental (ADR-005) |
| OCR | tesseract.js 7.0.0 + single-thread SIMD LSTM cores + curated packs (eng fast, hin, nep) | AI-vision OCR via host LLM (Energy-priced, consent-gated) |
| AI | Anna host LLM (`anna.llm.complete`, `thinking:false`, capped `maxTokens`) | BYOK providers stay opt-in for web/desktop; local presets untouched |
| Durable state | APS `anna.storage.*` with explicit `scope:"app"` + localStorage instant-boot mirror | IndexedDB workspace (session-only) for large working copies |
| Packaging | Static SPA, schema 4, bundle-only, `csp_overrides.script-src: ["'wasm-unsafe-eval'"]` | — |

## 6. What the source tree already has vs. what is missing for the Anna cut

| Item | State in v2.31.3 source | Gap for Anna cut |
|---|---|---|
| Verified save loop (excision/cover, `auditBeforeWrite`, `commitSavedBytes`, `rebaseHistory`) | Present; gates green per project log | Add **independent re-parse receipt** (S1) + randomized edit matrix |
| Anna host adapter (`web-shim.js`: `anna://host`, `AIPDF_ANNA`, consent wording) | Present; `test:anna-adapter` / `test:anna-e2e` / `test:review-anna` exist | Re-run against rebuilt bundle |
| Bundle freshness | `web-dist` = 2.31.3; `anna-app/.../bundle` = stale (pre-2.31.0) | Rebuild with `npm run build:web && node scripts/build-anna.mjs` |
| Custom modals (no `alert`/`confirm`/`prompt`) | **Missing** — `web-shim.js` uses `window.confirm` (messageBox) + 2 `window.alert` calls; silent no-ops in the Anna iframe | Replace with in-app modal for Anna (AC-009) |
| Durable state in APS | **Missing** — settings/recents only in `localStorage` (`aipdf.web.store`), workspace in IndexedDB | Hydrate/persist via `anna.storage` `scope:"app"`, localStorage as instant-boot mirror (AC-012) |
| Energy transparency | **Missing** — no `Energy` / `Estimated cost` strings anywhere in `src/renderer/js` | Upfront estimate on every AI control + custom modal for `> 20 Energy` (AC-010) |
| Retry circuit breaker | **Missing** — no retry/attempt logic in `ai.js`; a failed host call surfaces the error, a hung one has no bound | Bounded retry (≤1 retry, transient only) + `stopReason==="maxTokens"` handling (AC-011) |
| Host theme / locale | **Missing** — app owns theme via `data-theme`; no `onThemeChange` / `onLocaleChange`; UI English-only | Subscribe to host theme/locale; EN/ZH strings for new Anna UI (AC-016) |
| Manifest | Valid (`validate --strict` ✓, 2026-12-15) | Keep; `min_size` 1000×600 already at the `h ≤ 600` limit |

## 7. Gate status

| Gate | Status | Note |
|---|---|---|
| G0 Scope & Engine Locked | **PASS** | §1–2, `01-engine-spec.md` §1–2 |
| G1 Engine Spec & Targets | **PASS** | `01-engine-spec.md` §3–6 (ceiling, Feynman, scorecard, spike) |
| G2 Defect Map & Contracts | **PASS** | `04-bug-harvest.md`, `05-avoidance-contracts.md` (AC-001…AC-016) |
| G3 Tech & Edge Locked | **PASS** | `06-tech-radar-whitespace.md` |
| G4 Build Authorized | **PASS** | `08-backlog-and-build-plan.md`, `09-adr/`, `10-premortem.md`, `11-vibecoding-prompts.md` |

## 8. Open questions / degraded items

- No competitor publishes numeric benchmarks for save fidelity, OCR speed or cold start; all vendor speed claims are labelled `CLAIMED`. Baselines for those rows are defect evidence + our own measured spikes (`01-engine-spec.md` §6).
- `review_message` for the current `rejected` status is `null`; the substantive review findings on file are the round-2 report against v2.27.1 (`docs/AiPDF-Editor-Review.pdf`). A round-3 evidence package exists at `dist-evidence/AiPDF-Editor-Round-3-Evidence/` (candidate v3.0.0, 2026-12-05) but no v3.0.0 cut exists server-side.
- Adobe Acrobat web release notes list feature updates, not bug-fix lists; its bug harvest is therefore feature-gap driven and marked accordingly.

---

```text
BUILD AUTHORIZATION (GATE G4 PASSED)
App: AiPDF Editor — Anna App edition | Platform: Anna OS (anna.partners, static SPA iframe, schema 4, bundle-only) | Mode: FULL
Core Engine: Verified save loop — parse/render (pdf.js) → object+block model → typed transform → rebuild bytes (@cantoo/pdf-lib) → independent re-parse verification → commit → save
Engine Targets: saved-edit assertion pass rate 100% (baseline: v2.27.1 round-2 review 0/2; competitor defects 4+/6) | round-trip re-parse 100% of saves | save p95 ≤150 ms for 3-page fixture, ≤2.5 s for 200 pages | first page render ≤1.5 s (anti-baseline Stirling #8572 ~17 s/step) | OCR ≤4 s/page p95 at 200 DPI | bundle ≤34 MB / ≤400 files / ≤4 MB max | Tier-1 AI ≤5 Energy/task | cold start ≤2.5 s
Must-Pass Contracts: AC-001, AC-002, AC-003, AC-006 (CRITICAL); AC-004, AC-005, AC-007, AC-008, AC-009, AC-010, AC-011, AC-012, AC-015 (HIGH)
Signature Edge (3-5): S1 Verified Save Receipt · S2 Reviewable AI Edit Plan · S3 Verified Redaction Proof · S4 Zero-Energy Offline Core on Anna OS · S5 Hidden-content & accessibility audit
Stack & Fallbacks (per ADRs): pdf.js 4.10.38 (fallback: stay pinned; 6.5.438 is TRIAL) + @cantoo/pdf-lib 2.11.1 full rebuild (fallback: rebuild only, no incremental) + tesseract.js 7 single-thread SIMD (fallback: host AI-vision OCR) + Anna host LLM (fallback: BYOK opt-in) + APS storage scope:app (fallback: localStorage mirror)
Asymmetries Exploited: single-user in-bundle local-first engine (no server, no multi-tenant) · zero legacy/platform shims (modern browser APIs, no old-OS support) · host-LLM with no keys or billing code (Energy metered by platform)
Slice 1 (Headless Walking Core): rebuild Anna bundle from v2.31.3 + validate --strict + existing save/review gates green — Exit: validate ✓, bundle ≤34 MB/≤400 files, save-truth + review-anna + anna-adapter + anna-e2e green
Hard Constraints: Single-user, local-first, zero auth/pricing/billing scope. Anna platform: no alert/confirm/prompt (custom modals), APS storage with explicit scope, upfront Energy labels + >20 Energy modal, retry circuit breakers, single-thread WASM only, ≤50 MB/≤2000 files/≤10 MB per file.
Directive: Write CRITICAL avoidance-contract tests BEFORE engine code. Do not start UI until Slice 1-2 exit criteria are green.
```
