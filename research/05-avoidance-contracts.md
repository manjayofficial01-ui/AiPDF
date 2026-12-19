# 05 — Avoidance Contracts (executable specifications)

Every `CRITICAL` / `HIGH` defect found in Phase 3 is converted into a testable contract. **Rule:** the test for each `CRITICAL`/`HIGH` contract is written before (or alongside) the code it guards. Status legend: **[existing]** = a gate already asserts it in v2.31.3 (re-run against the rebuilt Anna bundle); **[new]** = must be written in Slice 2 of this cycle.

---

## AC-001 — Saved bytes must contain the edit

```
CONTRACT ID: AC-001
Defect Class: data-loss/corruption | Severity: CRITICAL (MUST-PASS-BEFORE-V1)
Observed In: AiPDF v2.27.1 Anna round-2 review, Trials A & B (docs/AiPDF-Editor-Review.pdf, 2026-11-30);
  Nutrient CORE-1137 (1.24.0), CORE-1364 (1.26.0); Stirling #2006; pdf-lib #141; pdf.js #22123, #22208, #22212
Root Cause: applyTextEdit() returned after a cover wash and never appended the replacement ops; the only
  copy of the new text was a paired FreeText annotation that buildPdf() then dropped.
Trigger / Repro: open a text PDF → Direct Editor replace "USD 4,200" with "USD 4,250" → Save → re-open
  the saved file with an independent extractor (pdf.js) and search both strings.
Architectural Guard: never early-return after a wash (washRects + append ops); contentBoxes omits the paired
  annotation for every removal outcome; saveDoc() runs auditBeforeWrite() and blocks the save on
  cover-fallback / overset / empty-write instead of reporting "Saved".
Acceptance Test [existing]: npm run test:save-truth (16 checks: edit+rotate+save twice; unwritable edit blocks
  save and leaves file untouched); npm run test:review-anna (8 checks, real Anna dispatcher, saved bytes +
  downloaded PDF contain new amount, old absent, rotation kept); node scripts/review-trials-repro.mjs (12).
```

## AC-002 — A second save must not re-apply the first

```
CONTRACT ID: AC-002
Defect Class: data-loss/corruption | Severity: CRITICAL (MUST-PASS-BEFORE-V1)
Observed In: internal defect found while testing round-2 fixes (2026-12-01 log): saveDoc() replaced
  doc.bytes but left pageRotate / crops / textEdits / stamps / autoOutline in the model
Root Cause: saved bytes committed without re-basing the model/history.
Trigger / Repro: rotate page 2 by 90° → Save → Save again → page is rotated 180°; watermark duplicated;
  a stale autoOutline is re-applied on the second save.
Architectural Guard: commitSavedBytes() + rebaseHistory() reset rotate/crop/textEdits/stamps and clear
  autoOutline + proxies on every successful save.
Acceptance Test [existing]: test:save-truth asserts double-save equals single-save (rotation, stamps,
  text) and a later unwritable edit blocks instead of stacking.
```

## AC-003 — Every save must round-trip through an independent parser

```
CONTRACT ID: AC-003
Defect Class: data-loss/corruption | Severity: CRITICAL (MUST-PASS-BEFORE-V1)
Observed In: pdf-lib #143 (incremental update → bloated/corrupt save), pdf-lib #141 (page edits lost on
  reload of own output), pdf.js #22451 (saveDocument rejection on two FreeText annotations),
  Nutrient AND-2250 (crash saving outline with missing object)
Root Cause: writers that trust their own in-memory state; incremental updates that record a wrong base.
Trigger / Repro: any save; load the produced bytes with pdf.js and compare page count, rotations, text.
Architectural Guard: full rebuild only (never incremental); saveDoc() re-parses built bytes with pdf.js and
  fails closed (blocks "Saved") when page count/rotation/new text checks disagree; new verifySavedBytes().
Acceptance Test [new + existing]: gate re-parses every save in test:save-truth / test:review-anna /
  test:anna-e2e; randomized edit matrix (50 trials: replace, rotate, annotate, redact, OCR+save) asserts
  parse success, page count, rotations, new-text-present/old-text-absent.
```

## AC-004 — Non-Latin-1 / CJK / subset fonts must round-trip

```
CONTRACT ID: AC-004
Defect Class: encoding/data-loss | Severity: HIGH
Observed In: pdf-lib #144 (fontkit silently corrupts CJK subsets), pdf.js #22123 (non-Latin-1 FreeText keeps
  old appearance), Nutrient CORE-1350 / CORE-1308 / CORE-1307 / CORE-1334, Stirling #8709 (FreeText saved in
  Courier instead of Helvetica)
Root Cause: subsetting/encoding paths that lose glyph maps; font fallback not reflected in saved appearance.
Trigger / Repro: replace Latin text with CJK / Devanagari / Nepali text (or edit a doc whose embedded
  TrueType font has a damaged Windows cmap) → Save → re-open and extract text + render.
Architectural Guard: verify the replacement string extracts from rebuilt bytes; font-resolution step must
  fail loudly (block save) when the chosen font cannot encode the string; no silent fallback font on save.
Acceptance Test [new]: edit-matrix cases with "नमस्ते", "你好世界", "日本語", emoji; assert extracted text equals
  replacement and rendered glyph count > 0; keep @pdf-lib/fontkit pinned to a patched version.
```

## AC-005 — Rotation-aware geometry on save

```
CONTRACT ID: AC-005
Defect Class: correctness | Severity: HIGH
Observed In: pdf.js #22557 (saved highlights jump on /Rotate 90/270), pdf.js #22271, Nutrient WEB-4066 /
  WEB-5368 / WEB-5380, Stirling v3.2.0→3.2.1 annotation regressions
Root Cause: annotation/editor coordinates applied in display space instead of page user space on rotated pages.
Trigger / Repro: on a page with /Rotate 90 and one with 270: add a highlight/free-text box at a known point →
  Save → re-open → assert the annotation's saved rect maps back to the same visual position.
Architectural Guard: single coordinate-mapping function for preview and write; rotation test fixtures.
Acceptance Test [new]: rotated-page fixture asserting saved annotation rect/visual position within 1 pt.
```

## AC-006 — Verified redaction only after byte-level proof

```
CONTRACT ID: AC-006
Defect Class: security/data-loss | Severity: CRITICAL (MUST-PASS-BEFORE-V1)
Observed In: Nutrient CORE-1366 (redaction fails over images / removes neighbours), CORE-1360 (removes form
  fields touching region; SSN preset false positive on ZIP+4), CORE-1321 (image XObject could not be
  redacted), CORE-1304 (JPEG colour-channel swap when burning redactions)
Root Cause: redaction rasterisation and image handling; region geometry touching unrelated content.
Trigger / Repro: full-width mark over a text marker on p.1 → Sanitize → assert marker absent from extracted
  text and rendered pixels; unrelated content on p.2 untouched; redaction over an image scan.
Architectural Guard: redaction.js + redactproof.js verify the rebuilt bytes and page render; never label
  "verified" without the proof; disclose rasterisation.
Acceptance Test [existing + new]: npm run test:redact, test:trust (redact-integrity), plus an image-region
  case and a "neighbour not removed" case.
```

## AC-007 — Undo/redo is single-commit per approved plan

```
CONTRACT ID: AC-007
Defect Class: state | Severity: HIGH
Observed In: Nutrient WEB-5156 (undo reverts other edited annotations), pdf.js #22270 (undo removes earlier
  edit after re-render), #22130 (empty undo step; redo throws)
Root Cause: history entries not scoped to one user action; re-render/clone resetting the undo stack.
Trigger / Repro: approve a multi-op plan (e.g. add page numbers + recolour title) → one Undo → everything
  reverts and nothing else changes; Redo restores; a second independent edit is not affected.
Architectural Guard: plan applies all ops then commits once (`commitSavedBytes` + `rebaseHistory`); history
  entries immutable snapshots of the model.
Acceptance Test [existing + new]: test:editplan undo/redo; test:anna-e2e undo/redo after plan approval;
  new assertion that a single undo reverts every op of a multi-op plan.
```

## AC-008 — AI plan rows are resolved or rejected before display

```
CONTRACT ID: AC-008
Defect Class: correctness / trust | Severity: HIGH
Observed In: no competitor publishes a resolved plan (Adobe conversational editing Aug 2026 is prompt-first;
  Nutrient AI Assistant tool-call chat); our own requirement from the hybrid-control principle
Root Cause: model output treated as truth without resolving against the document.
Trigger / Repro: ask for an edit whose target text does not exist, or is ambiguous (two matches) → the row
  must be shown as not applicable (with reason), never silently dropped or applied.
Architectural Guard: typed operation set; resolve each op against the real block model before showing;
  apply only resolved rows; verify against rebuilt bytes; commit once.
Acceptance Test [existing]: npm run test:editplan (rejects unresolvable rows; no mutation before approval);
  test:anna-e2e fixture plans (add page numbers; recolour exact title; rejection + approval paths).
```

## AC-009 — No native dialogs inside the Anna iframe

```
CONTRACT ID: AC-009
Defect Class: platform / UX | Severity: HIGH
Observed In: Anna platform docs (iframe has no allow-modals → window.alert/confirm/prompt are silent no-ops);
  current web-shim.js uses window.confirm (messageBox) + 2 window.alert calls; Nutrient iframe bugs
  (WEB-5002 radio unchecks in iframe)
Root Cause: shared web shim relies on browser dialogs that the Anna sandbox silently swallows.
Trigger / Repro: in Anna, trigger a confirmation (e.g. save confirmation / destructive action / >20 Energy
  task) → a native confirm would return undefined and the action would silently cancel or proceed.
Architectural Guard: in-app modal component (custom HTML/CSS/JS) used for messageBox/confirm and all
  destructive/Energy confirmations when window.AIPDF_ANNA; never call alert/confirm/prompt on the Anna path.
Acceptance Test [new]: test:anna-e2e asserts window.alert/confirm/prompt are never invoked (stub throws) and
  the custom modal DOM is visible for confirm + >20 Energy flows; adapter test for messageBox fallback.
```

## AC-010 — Energy transparency on every AI action

```
CONTRACT ID: AC-010
Defect Class: compliance (platform standards) | Severity: HIGH
Observed In: Anna App Publishing & Operating Standards v1.0 (eff. 2026-12-09) §4.2: upfront visual estimate
  on every Energy-deducting action; >20 Energy modal; no silent/hidden deductions; thinking off by default;
  current renderer has zero Energy strings
Root Cause: app predates the standards; AI dock shows no cost estimate.
Trigger / Repro: open the AI dock / run any AI action → the control must show "Estimated cost: X Energy"
  before execution; a task estimated > 20 Energy opens a custom confirmation modal.
Architectural Guard: static per-action Energy estimate table (Tier-1 actions 1–5 Energy; multi-step plans
  ≤20), thinking:false, capped maxTokens, pruned context (page excerpts only); modal gate component.
Acceptance Test [new]: test:anna-e2e / adapter asserts every AI button carries an estimate label, the >20
  path opens the custom modal and does not call the host until confirmed; 3-run host billing readings logged.
```

## AC-011 — Bounded retries / circuit breaker on host-LLM calls

```
CONTRACT ID: AC-011
Defect Class: reliability / Energy drain | Severity: HIGH
Observed In: Standards v1.0 §5.4 (retry circuit breakers required); Nutrient CVE-2026-111768 (unbounded AI
  tool request exhausts memory); current ai.js/web-shim has no retry bound or timeout
Root Cause: host call awaited with no deadline/attempt bound; system-role fallback retries immediately.
Trigger / Repro: host returns 429 / quota / provider error / hangs → app must stop after at most 2 calls
  (1 transient retry), never loop; stopReason === "maxTokens" must be handled programmatically.
Architectural Guard: annaChat() wraps llm.complete with timeout (e.g. 120 s), at most 1 retry only on
  transient/role errors, no retry on quota/permission/invalid-request; surface quota message.
Acceptance Test [new]: adapter fault-injection (429 quota → 1 call, no retry; system-role error → 2 calls
  max; timeout → aborts; maxTokens → surfaced/continued); assert call counts.
```

## AC-012 — Durable state in APS, truthful save destination

```
CONTRACT ID: AC-012
Defect Class: data-loss / platform | Severity: HIGH
Observed In: Anna bundle doc (rev 2026-12-01): per-app origins → localStorage/IndexedDB are not durable and
  do not follow the user; gotcha #7/#9 (never localStorage alone; "Saved" must mean saved)
Root Cause: web-shim stores settings/recents only in localStorage (aipdf.web.store) and workspace in IndexedDB.
Trigger / Repro: change settings / recents / AI provider in Anna → reload in a new window/device → state
  must come back from APS (anna.storage scope:"app"); if APS is unavailable, say "session only".
Architectural Guard: annaHydrate()/annaPersist() around storeGet/storeSet with explicit scope:"app",
  localStorage as instant-boot mirror only; hydrate APS-first; debounce writes; rollback on failure.
Acceptance Test [new]: adapter test with mocked anna.storage (set → new instance get → state restored;
  failure path reports session-only; localStorage alone not sufficient); E2E reload restores settings.
```

## AC-013 — Untrusted PDF hardening

```
CONTRACT ID: AC-013
Defect Class: security | Severity: HIGH
Observed In: pdf.js CVE-2026-16633 (arbitrary JS on malicious PDF when enableScripting:true + no CSP;
  affects ≥5.6.83, workaround enableScripting:false or CSP), Nutrient WEB-5148 (Trusted Types CSP worker
  failure), Stirling critical advisories (path/RCE/SSRF classes)
Root Cause: pdf.js scripting enabled by default; several getDocument() calls omit isEvalSupported/enableScripting.
Trigger / Repro: open a PDF containing embedded JavaScript/launch actions → no script executes; render and
  text extraction still work.
Architectural Guard: pass `isEvalSupported:false, enableScripting:false` on every getDocument call; Anna CSP
  has no unsafe-eval/unsafe-inline; no server endpoints; never eval model output.
Acceptance Test [new]: fixture PDF with /JS + /OpenAction; assert no dialog/eval side effect and clean parse;
  grep gate that every getDocument call sets the flags.
```

## AC-014 — Long operations stay responsive and cancellable

```
CONTRACT ID: AC-014
Defect Class: performance / UX | Severity: MEDIUM
Observed In: Standards v1.0 §5.3 (calls >3 s need progress/status); Stirling #8572 (~17 s/zoom step on large
  vector PDFs); Nutrient CORE-1301 (slow complex vectors)
Root Cause: synchronous main-thread work on large pages; no progress/cancel surface.
Trigger / Repro: 100+ page doc: open, OCR, convert, save → progress indicator appears within 3 s; UI remains
  interactive; cancel stops work.
Architectural Guard: chunked/worker work, progress events, cancel tokens; lazy page rendering.
Acceptance Test [new]: CDP timing gate on a 100-page fixture: first page ≤1.5 s, zoom step ≤100 ms warm,
  progress visible ≤3 s for long ops; benchmark table recorded in 01-engine-spec §7.
```

## AC-015 — Host-AI egress: consent, no credential, no third-party route

```
CONTRACT ID: AC-015
Defect Class: privacy / compliance | Severity: HIGH
Observed In: Anna round-2 review P1 (consent wording contradicted the no-key preset; fixed 2.28.1);
  current code: annaChat() builds no headers, calls rt.llm.complete only
Root Cause: shared AI UI assumed a user-configured provider with an API key.
Trigger / Repro: with "Anna (host AI)" selected, open the AI dock and run a summary → consent prompt must
  name Anna's host model, state that no key/Authorization header is sent, and only the consented text leaves.
Architectural Guard: consentToEgress() provider-derived wording; syncCredentialBlock() hides key rows when
  hosted; window.AIPDF_ANNA gates; anna branch never builds headers.
Acceptance Test [existing]: npm run test:anna-e2e (consent copy, route/header assertions, settings panel);
  npm run test:anna-adapter (host-SDK boundary).
```

## AC-016 — Host theme, locale and EN/ZH copy for new Anna UI

```
CONTRACT ID: AC-016
Defect Class: platform / i18n | Severity: MEDIUM
Observed In: SDK docs (onThemeChange / onLocaleChange; entryPayload); Standards checklist (host theme/locale
  handled; EN/ZH UI & errors complete where applicable); current renderer has no host theme/locale hook
Root Cause: app predates host events; UI is English-only.
Trigger / Repro: host switches theme (light/dark) and locale (zh) → app follows; new Anna UI strings
  (Energy label, modal buttons, storage status) exist in EN and ZH.
Architectural Guard: anna.onThemeChange → dataset.theme (respect user's explicit choice), onLocaleChange →
  lang map for new strings; no hard-coded English in new modal/label code.
Acceptance Test [new]: adapter test fires theme/locale events and asserts DOM/strings; E2E toggles host
  theme/locale.
```

---

## Contract → test coverage summary

| Contract | Severity | Test status |
|---|---|---|
| AC-001 saved bytes contain edit | CRITICAL | existing (`test:save-truth`, `test:review-anna`, `review-trials-repro`) |
| AC-002 second save does not re-apply | CRITICAL | existing (`test:save-truth`) |
| AC-003 independent re-parse round-trip | CRITICAL | existing partial → **new** `verifySavedBytes()` + 50-trial edit matrix |
| AC-004 non-Latin-1 / CJK / subset fonts | HIGH | **new** edit-matrix cases |
| AC-005 rotation-aware geometry | HIGH | **new** rotated-page fixture |
| AC-006 verified redaction proof | CRITICAL | existing (`test:redact`, `test:trust`) + **new** image/neighbour cases |
| AC-007 single-commit undo/redo | HIGH | existing partial (`test:editplan`, `test:anna-e2e`) + **new** multi-op undo assertion |
| AC-008 resolved-or-rejected AI plan | HIGH | existing (`test:editplan`, `test:anna-e2e`) |
| AC-009 no native dialogs in Anna | HIGH | **new** |
| AC-010 Energy labels + >20 modal | HIGH | **new** |
| AC-011 retry circuit breaker | HIGH | **new** |
| AC-012 APS durable state + truthful save | HIGH | **new** |
| AC-013 untrusted PDF hardening | HIGH | **new** (flags + fixture) |
| AC-014 responsiveness & progress | MEDIUM | **new** benchmark gate |
| AC-015 host-AI consent / no credential | HIGH | existing (`test:anna-e2e`, `test:anna-adapter`) |
| AC-016 host theme/locale + EN/ZH | MEDIUM | **new** |
