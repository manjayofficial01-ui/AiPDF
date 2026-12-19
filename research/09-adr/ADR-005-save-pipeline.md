# ADR-005 — Save pipeline: full rebuild + independent re-parse + audit-before-write + state re-base

**Status:** Accepted (2026-12-15)

- **Context:** The round-2 Anna review failed v2.27.1 because Saved PDFs kept the old text (P0). The defect class recurs across competitors and both engine dependencies (pdf-lib #141/#143, pdf.js #22123/#22208/#22212, Nutrient CORE-1137/CORE-1364, Stirling #2006/#8709).
- **Options:** (a) incremental update saves (faster, but pdf-lib #143 shows base-state corruption; rejected); (b) full rebuild + trust the writer (rejected: no proof); (c) full rebuild + independent pdf.js re-parse + audit gate + state re-base (chosen).
- **Decision:** `saveDoc()` → `buildPdf()` (full rebuild) → `verifySavedBytes(bytes, expectations)` (pdf.js re-parse: page count, rotations, new text present, old text absent, parse success) → `auditBeforeWrite()` blocks on `cover-fallback` / `overset` / `empty-write` / verification failure → `commitSavedBytes()` + `rebaseHistory()` → only then "Saved". A receipt object records what was verified. `applyTextEdit()` never early-returns after a cover wash; paired `textbox` annotations are excluded from the write and from `contentBoxes`.
- **Evidence:** spike — re-parse is 15.9 ms for 201 pages (cheap enough for every save); existing gates `test:save-truth` (16), `test:review-anna` (8), `review-trials-repro` (12) green in source tree per project log; AC-001/002/003.
- **Consequences:** Saves are slightly slower (one extra parse) and memory peaks include both byte buffers; incremental-only PDF features are not used.
- **Fallback:** if re-parse throws on an exotic but valid PDF, the save stays blocked with an explicit "could not verify" message and the user may explicitly choose "Save a copy anyway (unverified)" (never default, never labelled "Saved").
- **Revisit trigger:** verification p95 > 20% of save time on 200-page docs, or a valid PDF class that pdf.js 4.10.38 cannot re-parse.
