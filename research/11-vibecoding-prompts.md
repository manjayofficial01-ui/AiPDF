# 11 — Phased Vibecoding Prompt Pack

One ready-to-paste prompt per build slice. Each embeds the ADR constraints, the features, the invariants/ACs, and numeric exit criteria. Do not start a slice until the previous slice's exit criteria are green.

---

## Slice 1 — Rebuild the Anna bundle from v2.31.3 (walking core)

```text
You are working in the AiPDF Editor repo (D:/000000 Lab/AiPDF Editor), source v2.31.3.
Goal: rebuild the Anna App edition bundle and prove the existing core still passes in the real Anna runtime.
Context: anna-app/aipdf-editor/bundle is stale (built 2026-12-06, still ships theme-claude.css / theme-professional.css,
lacks skills.js/bookmarks.js/hotfolder.js). web-dist/ is current (67.52 MB / 283 files). The Anna build script
scripts/build-anna.mjs curates OCR assets (3 LSTM-only cores + eng-fast/hin/nep) to fit Anna quotas.
Constraints (ADR-002, ADR-007): static SPA, schema 4, bundle-only; bundle <=50 MB, <=2000 files, <=10 MB/file,
paths ^[A-Za-z0-9_./\-]+$; single-thread WASM only; manifest must keep validating.
Do:
1. Run `npm run build:web` then `node scripts/build-anna.mjs` (sandbox bypass if node-safe-delete trips).
2. Audit anna-app/aipdf-editor/bundle: file count, total MB, max file, bad paths, CSS list (must be app.css +
   premium.css only), presence of skills.js/bookmarks.js/hotfolder.js, absence of theme-claude/professional.css.
3. From inside anna-app/aipdf-editor run `anna-app validate --strict`.
4. Run `npm run test:anna-adapter`, `npm run test:anna-e2e`, `npm run test:review-anna`, `npm run test:save-truth`.
   If a gate fails only because of the rebuild, fix the cause, not the assertion.
Exit criteria: validate passes; bundle <=34 MB, <=400 files, <=4 MB max, 0 bad paths; CSS list correct; all four
gates green against the rebuilt bundle. Report the numbers and the command outputs. Do not push or cut.
```

## Slice 2 — Durability, recovery & CRITICAL/HIGH contracts

```text
Repo: AiPDF Editor (D:/000000 Lab/AiPDF Editor), Anna edition. Read research/05-avoidance-contracts.md and
research/09-adr/ADR-003..005 first. All new Anna-only behaviour must be gated to the Anna host
(window.AIPDF_ANNA / ?wid=) so the desktop/Electron and plain-web editions do not change.
Implement, each with its test written first:
- AC-003: pure verifySavedBytes(bytes, expectations) using pdf.js re-parse (page count, rotations, new text
  present, old text absent, parse ok); call it in saveDoc() before auditBeforeWrite(); block "Saved" on failure.
- AC-004/005: 50-trial edit matrix (replace text, CJK/Nepali/Devanagari, /Rotate 90 & 270 annotations, rotate,
  annotate, redact, OCR+save). New script scripts/edit-matrix-test.mjs + npm script.
- AC-006: redaction image-region + neighbour-safety + proof rows.
- AC-007: single-undo for a multi-op approved plan.
- AC-009: custom in-app modal component; messageBox and every confirm on the Anna path uses it; never call
  window.alert/confirm/prompt when window.AIPDF_ANNA. E2E must stub those to throw.
- AC-010: static Energy estimate table; every Energy-deducting AI control shows "Estimated cost: X Energy";
  any action estimated >20 Energy opens the custom modal and does not call the host before confirm;
  thinking:false, capped maxTokens, pruned context.
- AC-011: annaChat timeout (~120 s) + at most 1 retry (transient/system-role only; none on quota/permission/
  invalid-request); surface stopReason==="maxTokens". Fault-injection test asserts call counts.
- AC-012: anna.storage get/set with explicit scope:"app" hydrate-first; localStorage only as instant-boot
  mirror; debounce writes; truthful status (durable / session-only / failed). Test with mocked storage.
- AC-013: isEvalSupported:false, enableScripting:false on EVERY getDocument call + grep gate + malicious fixture.
- AC-016: onThemeChange / onLocaleChange hooks; EN + ZH strings for all new Anna UI.
Exit criteria: every CRITICAL/HIGH contract has a green automated test; edit matrix 50/50; 0 native dialog calls;
retry call counts within bounds; validate --strict passes. Report test names and numbers.
```

## Slice 3 — Signature edge (S1–S5)

```text
Repo: AiPDF Editor, Anna edition. Read research/06-tech-radar-whitespace.md §3 and research/07-ux-notes.md.
Implement engine-serving, honest surfaces only (no new palette/icon family; keep premium.css single token source):
- S1 Save Receipt: doc.lastReceipt produced by verifySavedBytes; visible after every save (toast + Trust Centre
  row) with the four assertions; blocked saves show the reason; receipt cleared on next edit.
- S3: verified redaction proof rows inside the receipt.
- S2: Energy estimate labels + per-row resolved/rejected display for AI edit plans on the Anna path.
- S4: "Zero-Energy core" copy in AI dock / Trust Centre: what is free vs what costs Energy; EN + ZH.
- S5: read-only Document audit panel combining forensics.js + autotag.js + a PDF/UA checklist (language, title,
  alt text on images, heading ranks, table headers); never claims pass when unverified.
Exit criteria: E2E covers receipt after save, blocked-save reason, redaction proof row, plan estimate + resolved
rows, audit panel with >=3 finding classes; keyboard reachable; no horizontal page scroll at 1000x600.
```

## Slice 4 — Minimal control surface check at Anna sizes

```text
Repo: AiPDF Editor, Anna edition. Verify the Anna window at 1000x600 (min) and 1440x900 (default):
ribbon scrolls horizontally (no squashed buttons), sidebar collapses, dialogs scroll vertically, receipts/toasts
visible, progress indicators appear <=3 s, modals trap focus and close on Esc, theme/locale from host applied.
Fix only real breakages; add E2E assertions for the responsive cases. Exit: E2E responsive checks green; screenshots
at both sizes attached to the evidence folder.
```

## Slice 5 — Frontier edge (conditional — only if AC-014 benchmarks fail)

```text
Repo: AiPDF Editor. Only run if the benchmark gate misses: first page >1.5 s, warm zoom step >100 ms, or
200-page save >2.5 s. Create a throwaway branch; try (a) OffscreenCanvas/worker page rendering, (b) pdf.js
6.5.438 in a separate spike. Measure the same benchmarks; keep the change only if ALL AC-001..016 tests stay
green and the benchmark improves >=30%. Otherwise delete the spike and record the numbers in research/RESEARCH-LOG.md.
Never merge a pdf.js major upgrade without the full edit matrix green.
```

## Slice 6 — Hardening, audit & release evidence

```text
Repo: AiPDF Editor, Anna edition. Read research/09-adr/ADR-006-verification-gates.md.
1. Generate a review evidence package (one command) for the new cut: saved PDFs re-read by an independent
   extractor (pdf.js outside the app; pdftotext/pypdf if available), screenshots, gate logs, 3-run Energy readings.
2. Run the full gate list against the rebuilt bundle; record results in research/RESEARCH-LOG.md.
3. Bump version (strictly greater than 2.28.1; current source 2.31.3) in package.json/lock/NOTICE if needed,
   rebuild web-dist + Anna bundle, re-validate.
4. From anna-app/aipdf-editor: `anna-app apps push`, `anna-app apps sync-meta`, `anna-app apps cut <version>
   --changelog "..."`. STOP before submit-review — report status, version id, bundle stats and ask for explicit
   human confirmation before `anna-app apps submit-review`.
Exit criteria: all gates green; evidence zip reproducible; cut exists server-side; nothing submitted without approval.
```
