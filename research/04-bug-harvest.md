# 04 — Bug Harvest, Moat Finder & Retrieval Checkpoint

**RUN_DATE:** 2026-12-15 · **Tier A window:** 2026-09-16 → 2026-12-15 · **Tier B window:** 2025-12-15 → 2026-12-15
**Sources (Tier A/B):** GitHub API releases / issues / security advisories for `Stirling-Tools/Stirling-PDF`, `mozilla/pdf.js`, `cantoo-scribe/pdf-lib`; Nutrient Web changelog (1.24–1.27); Adobe Acrobat web release notes; Anna round-2 review report (`docs/AiPDF-Editor-Review.pdf`, 2026-11-30). Adobe, Sejda, Smallpdf, Gemini Notebook publish no bug-fix list (evidence gap, noted — not treated as absence).

---

## 1. Harvest targets per competitor

### C1 Adobe Acrobat web — *no public bug-fix list* (evidence gap)
Harvest replaced by feature-gap analysis: conversational editing (Aug 2026) is prompt-first with no reviewable plan; Spaces in-place editing re-ingests the file (cloud source of truth); no offline/0-Energy path. Nothing published on save-verification or redaction verification.

### C2 Nutrient Web SDK — fixed bugs 1.24.0 → 1.27.0 (Tier A changelog)

| ID / version | Date | Class | Symptom |
|---|---|---|---|
| CORE-1137 (1.24.0) | 2026-10-22 | correctness / data-loss | Text and images disappear or use wrong font after saving Content Editor changes |
| CORE-1364 (1.26.0) | 2026-11-19 | data-loss | Form field values revert after Content Editor changes following incremental PDF export |
| CORE-1335 (1.27.0) | 2026-12-02 | correctness | Text-tool font shrinks after save on macOS; first line height differs after save |
| CORE-1366 / CORE-1360 / CORE-1321 / CORE-1304 (1.24–1.26) | Oct–Nov 2026 | security / correctness | Redaction fails over images or removes neighbours; redaction removes form fields only touching region; SSN preset matches ZIP+4; JPEG colour-channel swap when burning redactions |
| CORE-1350 / CORE-1308 / CORE-1307 / CORE-1334 | Oct–Nov 2026 | encoding / fonts | Damaged Windows cmap → wrong glyphs; non-ASCII annotation authors garbled after save/reopen; nested bold/italic lost; shrunk-to-fit fields export wrong |
| AND-2250 (1.26.0) | 2026-11-19 | crash | Crash saving a PDF whose outline points to a missing object |
| CORE-1295 (1.24.0) | 2026-10-22 | correctness | Text extraction returns lines in wrong order in accessible PDFs |
| WEB-5156 (1.24.0) | 2026-10-22 | state / undo | Undo reverts other edited annotations on the same page |
| WEB-5002 / WEB-5148 (1.24.0) | 2026-10-22 | iframe / CSP | Radio button unchecks on Tab/Enter inside an iframe; workers fail under Trusted Types CSP |
| CVE-2026-111768 / CVE-2026-111758 (1.25.0) | 2026-11-02 | security | Oversized AI Assistant tool request exhausts browser tab memory; markdown-it ReDoS in AI chat |
| CORE-1301 / CORE-760 (1.24–1.25) | Oct–Nov 2026 | performance | Slow rendering of complex vector documents; very large JPEGs missing (drawn at lower resolution) |

### C3 Sejda — *no public changelog / tracker* (evidence gap)

### C4 Stirling-PDF — recent issues + advisories (Tier A/B)

| Ref | Date | State | Class | Symptom |
|---|---|---|---|---|
| #8572 | 2026-10-20 | open | performance | Viewer navigation (zoom, scrolling) takes **~17 s per step on large vector PDFs** (web + desktop 3.2.0) |
| #8709 | 2026-10-28 | open | saved appearance | FreeText annotations saved in Courier instead of Helvetica — fontFamily passed as string to EmbedPDF |
| #2006 | 2026-10-13 | closed (24 comments) | data-loss | Flatten form field with text inside → text is lost |
| #2246 | 2026-10-13 | closed | correctness | Add Image makes random changes to the image |
| #4823 | 2026-11-14 | closed | correctness | Auto Split PDF page dividers not recognised |
| #8405 | 2026-10-08 | closed | workflow | Output filename in a pipeline gets extended by the tools used |
| #9301 | 2026-12-13 | open | regression | Windows: double-clicking PDFs triggers printing instead of opening after fresh v3.6.0 |
| #9203 | 2026-12-07 | open | regression | Desktop Windows blocks local certificate signing and asks for an account |
| v3.2.1 / v3.2.2 | Oct 2026 | fixed | regression | Annotation issues introduced in 3.2.0; non-embedded fonts rendered with matching widths (PR #8629) |
| GHSA-hhph-xg49-mvxq | 2026-11-30 | advisory | security (critical) | Enumeration + destructive overwrite of other users' stored documents via `directory` field |
| CVE-2026-85714 | 2026-10-02 | advisory | security (critical) | RCE via H2 |
| CVE-2026-119343 / CVE-2026-119342 | 2026-10-02 | advisory | security (medium) | AI create-pdf-from-html-agent skips sanitization → WeasyPrint SSRF + local file read; SVG→PDF LFI |
| CVE-2026-57485 | 2026-07-30 | advisory | security (high) | Internal service-account API key disclosure via pipeline endpoint |
| CVE-2026-27625 / CVE-2026-34071 / CVE-2026-33438 / CVE-2026-33436 | Mar–Apr 2026 | advisory | security | Path traversal in markdown→PDF; stored XSS via EML→HTML; DoS via add-watermark; reflected XSS via filename |

### C5 Smallpdf — *no public bug-fix list* (evidence gap)

### C6 Gemini Notebook — *no public bug-fix list* (evidence gap)

### Engine dependencies (Tier A/B — our own supply chain)

**pdf.js (mozilla/pdf.js, v6.5.438 on 2026-11-01; we pin 4.10.38):**

| Ref | Date | State | Class | Symptom |
|---|---|---|---|---|
| #22132 | 2026-10-11 | open | data-loss | `extractPages` ignores form field values and edits of existing annotations in annotation storage |
| #22451 | 2026-11-05 | closed | crash | `saveDocument` raises unhandled "Object already resolved" rejection for FreeText annotations on two pages |
| #22123 | 2026-10-09 | closed | saved appearance | Editing an existing FreeText annotation to non-Latin-1 text keeps the old appearance |
| #22208 | 2026-10-16 | open | data-loss | Editing the comment of an existing underline is offered but the change is lost when saving |
| #22124 | 2026-10-09 | closed | correctness | Editing a comment adds a new Popup without /Rect on every save |
| #22212 | 2026-10-16 | closed | data-loss | Saving a PDF can omit form changes made by its WillSave script |
| #22557 | 2026-11-19 | closed | geometry | Saved freehand highlights jump when edited on pages with `/Rotate 90` or `270` |
| #22270 | 2026-10-20 | open | state / undo | After a page is re-rendered, undo removes an earlier highlight/drawing instead of the last edit |
| #22271 | 2026-10-20 | open | geometry | FreeText editor restored from a clone moves up by its font size |
| #22393 | 2026-10-30 | open | forms | Radio group set by script before render shows wrong button; every button stores false |
| #22256 | 2026-10-20 | open | performance | Knockout groups composite every element over the whole group canvas |
| #22130 | 2026-10-11 | closed | state | Cancelling "Add a signature" leaves an empty undo step; redo throws |
| CVE-2026-16633 (GHSA-hq66-cqwq-w95j) | 2026-07-28 | advisory | security (high) | Arbitrary JS execution on opening a malicious PDF when `enableScripting: true` and no CSP; affects `pdfjs-dist >= 5.6.83`; workaround `enableScripting:false` or CSP. **Our pinned 4.10.38 is outside the affected range; we must still pass `enableScripting:false`/`isEvalSupported:false` explicitly.** |

**@cantoo/pdf-lib (cantoo-scribe/pdf-lib, 2.11.1 on 2026-09-15; MIT; upstream Hopding/pdf-lib last pushed 2024-07-17):**

| Ref | Date | State | Class | Symptom |
|---|---|---|---|---|
| #141 | 2026-07-04 | closed | data-loss (CRITICAL) | Regression ≥2.6.0: page edits silently lost on reload of pdf-lib's own output (source ObjStm containers kept and re-serialized) |
| #143 | 2026-07-16 | closed | data-loss (CRITICAL) | Loading for incremental update incorrectly records initial state → bloated or corrupt documents on save |
| #144 | 2026-07-23 | closed | encoding (CRITICAL) | `@pdf-lib/fontkit@^1.1.0` silently corrupts CJK font subsets (`subset:true`) — fixed upstream in fontkit 1.8/1.9 |
| #142 | 2026-07-09 | closed | correctness | Password-protected PDF with a blank password doesn't decrypt |
| #153 / #154 | 2026-09-09 | open | forms | `form.flatten()` leaves orphan widgets whose `/FT` is inherited from `/Parent`; no public API to remove them |
| #155 / #156 | 2026-09-14 | open | tooling | ESM build issues on plain Node (JSON import attributes) |

**Our own review history (Tier A, most relevant):** Anna round-2 review of v2.27.1 (2026-11-30) — **P0**: existing text edits omitted from Saved PDFs (Trial A: USD 4,200→4,250 + rotate; Trial B: date 18→19 Dec); page rotation persisted; P1: Anna-hosted AI consent wording contradicted the no-key preset. Fixed in 2.28.1 (2971b16, 78ae968, 939333b) with `test:save-truth`, `test:review-trials-repro`, `test:review-anna`, and 33-check `test:anna-e2e`.

---

## 2. Clusters by root cause (across all six + dependencies)

| Cluster | Defect class | Competitors / sources showing it | Count | Label |
|---|---|---|---|---|
| **Saved-output fidelity** — visible edit not in saved bytes, wrong font/appearance after save, form values revert, flatten loses text, edits lost on reload of own output | data-loss / correctness | C2 Nutrient (CORE-1137, CORE-1364, CORE-1335), C4 Stirling (#2006, #8709), pdf-lib (#141, #143), pdf.js (#22123, #22208, #22212, #22132), our v2.27.1 review | **5+ sources / 4+ of 6** | **`MOAT-CANDIDATE` M1** |
| **Font / script / encoding on save** — CJK subset corruption, non-Latin-1 FreeText old appearance, damaged cmap glyphs, garbled non-ASCII metadata, wrong font on saved FreeText | encoding / data-loss | C2 Nutrient (CORE-1350, CORE-1308, CORE-1307, CORE-1334), C4 Stirling (#8709), pdf-lib (#144), pdf.js (#22123) | **4 of 6** | **`MOAT-CANDIDATE` M2** |
| **Geometry under rotation / zoom / scroll** — saved highlights jump on `/Rotate 90/270`, annotation placed wrong after scroll, FreeText moves up after clone, resize handles | correctness | pdf.js (#22557, #22271), C2 Nutrient (WEB-4066, WEB-5368, WEB-5380), C4 Stirling (v3.2.0→3.2.1 annotation regressions) | 3 of 6 | `FRAGILE-SUBSYSTEM` |
| **Redaction correctness** — fails over images / removes neighbours / colour swap / form fields touching region removed / SSN preset false positives | security / data-loss | C2 Nutrient (CORE-1366, CORE-1360, CORE-1321, CORE-1304) | 1 vendor, 4 fixes in 3 releases | `FRAGILE-SUBSYSTEM` |
| **Undo/redo integrity** — undo reverts unrelated edits, empty undo steps, redo throws, undo removes earlier edit after re-render | state | C2 Nutrient (WEB-5156, undo recording fixes), pdf.js (#22270, #22130) | 2 of 6 (3+ fixes) | `FRAGILE-SUBSYSTEM` |
| **AI-path resource exhaustion / injection** — oversized AI tool request exhausts tab memory, markdown ReDoS, malicious PDF JS execution, server SSRF/RCE/path traversal | security | C2 Nutrient (CVE-2026-111768, CVE-2026-111758), pdf.js (CVE-2026-16633), C4 Stirling (GHSA-hhph critical, CVE-2026-85714 critical, CVE-2026-119343, CVE-2026-119342, CVE-2026-27625) | **3 of 6 + 2 dependencies** | **`MOAT-CANDIDATE` M3 (hardening is a differentiator)** |
| **Large-document performance** — ~17 s per zoom step on large vector PDFs, slow complex-vector rendering, knockout groups compositing | performance | C4 Stirling (#8572), C2 Nutrient (CORE-1301), pdf.js (#22256) | 3 of 6 | `FRAGILE-SUBSYSTEM` |
| **Iframe / CSP embedding** — radio button unchecks in iframe, workers fail under Trusted Types CSP, preview fails in iframe mode | platform | C2 Nutrient (WEB-5002, WEB-5148, WEB-5388) | 1 vendor, 3 fixes | `FRAGILE-SUBSYSTEM` (directly relevant: we run in an Anna iframe under CSP) |
| **Form flattening orphans** — `/FT` inherited from `/Parent`, orphan widgets survive flatten | forms | pdf-lib (#153, #154 open) | 1 dependency | Watch item |
| **Regression after big releases** — v3.6.0 printing, annotation regressions 3.2.0, desktop reload loop 3.5.0 | release quality | C4 Stirling (#9301, #9203, v3.2.1 notes, v3.5.0 notes) | 1 vendor, 4 fixes | Process lesson: cut only after gates |

### Moat candidates (4+ of 6)
- **M1 Saved-output fidelity** → the verified save loop is the product (S1 Verified Save Receipt).
- **M2 Font/script fidelity on save** → font-resolution + extraction re-check of replacement text (part of AC-004).
- **M3 AI-path & parser hardening** → explicit `enableScripting:false`/`isEvalSupported:false`, payload caps, timeouts, circuit breakers (AC-011, AC-013).

### Fragile subsystems (≥3 recent fixes across competitors — architect from first principles, don't copy)
Annotation geometry under rotation/zoom; redaction; undo/redo; large-document rendering; iframe/CSP embedding; form flattening.

---

## 3. Mandatory Retrieval Checkpoint (notes closed, 10 plain lines)

1. The saved file is the product; "Saved" must never appear unless the bytes were re-read and proven.
2. Rebuilding the whole file is safer than incremental patching — incremental updates are where corruption/bloat bugs live.
3. Replacing existing text means cutting the old drawing instructions; when cutting is unsafe, paint an opaque patch and never early-return before appending the new text.
4. After a successful save the working state must be re-based (rotations, crops, stamps, outline cleared) so a second save cannot re-apply the first.
5. Text that is not Latin-1 (CJK, Devanagari, Nepali) and subset/damaged fonts are where save fidelity breaks; verify extracted text after save.
6. Rotation (`/Rotate 90/270`) changes annotation geometry; coordinates must be mapped in the page's user space on both preview and save.
7. Redaction is only "verified" after the rebuilt bytes are checked for the old text; images under redaction are the known failure point.
8. Undo/redo must be single-commit per approved plan; one undo reverts the whole plan, redo restores it.
9. The Anna iframe has no native dialogs and no shared memory: custom modals only, single-thread WASM only, explicit CSP, no inline script.
10. AI never edits silently: it proposes typed operations resolved against the real document; nothing changes before approval; Energy is shown upfront and bounded by a retry circuit breaker.

**Diff vs. written notes:** the notes said "verify the rebuilt bytes"; the harvest added two guards the notes lacked — (a) **re-base state after save** (already coded as `commitSavedBytes`/`rebaseHistory`, now contract AC-002), and (b) **iframe/CSP-specific traps** (native dialogs are no-ops, Trusted Types/worker failures, radio-button iframe bug) which become AC-009 and AC-013. No contradictions.
