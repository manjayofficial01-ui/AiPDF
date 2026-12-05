# AiPDF Editor — 2026 roadmap

**Source of truth:** [`gap-analysis-2026-12-05.md`](../gap-analysis-2026-12-05.md) — the weighted
7-pillar competitive gap analysis against **Adobe Acrobat** (primary) and **Foxit PDF Editor**,
baseline **AiPDF Editor v2.29.0**, 20-row gap register, 8-item strengths register, 6 release gates.

**Status date:** 2026-12-05 · **Implementation branch:** `feature/v3-0-gap-closure` ·
**Release:** v3.0.0

**Assumption in force.** The Step-0 intake questionnaire for the analysis was never answered, so
the analysis ran on its own recommended defaults (Adobe Acrobat + Foxit · Windows desktop · five
matched tasks · "Anna re-submission + v2.30 roadmap"). Every conclusion below is bound to those
defaults. Re-answering the intake would change the ranking, not the facts.

**Evidence vocabulary** (as in the analysis): `verified` · `measured` · `observed` ·
`documented only` · `absent in tested scope` · `unknown`. Maturity is 0–4 in the gap register and
1–5 in the scorecard; the two scales are never mixed.

---

## 1. What shipped in v2.30.0

Everything below was implemented on `feature/v2-30-gap-quick-wins` and is **regression-gated**: each
change has a command that fails if the behaviour regresses.

| Register item | What changed | Where | Gate (run it) | Evidence |
|---|---|---|---|---|
| **RG4** | The reviewer-reproducible evidence archive is now a **build step**, not a manual packaging job. `npm run test:evidence` writes `dist-evidence/AiPDF-Editor-Round-3-Evidence.zip` (18 files: `REVIEW.md`, `MANIFEST.json`, fixtures, samples, results, screenshots, logs). | `scripts/make-review-evidence.mjs`, `scripts/review-trials-repro.mjs` | `npm run test:evidence` — **48/48** | E-OWN-18 |
| **G02** | **Settings search.** A fuzzy filter over all 10 settings sections, built from the rendered rows themselves (52 labelled preferences). The field is focused the moment the dialog opens, so a setting is two keystrokes away. Results are grouped by section; a result opens its section, filters it and highlights the row. ArrowDown/Enter work from the keyboard; Escape clears the search without closing the dialog. | `src/renderer/js/settings.js`, `src/renderer/js/fuzzy.js`, `src/renderer/css/app.css` | `npm run test:settings-search` — **13/13** | E-OWN-14 |
| **G06** | **Ribbon groups stop spilling.** Root cause was measured, not assumed: `.rgroup` (`flex: 0 1 auto`) was squeezed below the width its buttons needed, so buttons landed on the next group's labels (63.3 px + 1 collision on Home, 100.4 px on Comment). `flex: 0 0 auto` stops the squeeze; the ribbon's existing scroll + edge fade + overflow button carries the extra width. **0 collisions, 0 px spill and 0 clipped labels on all 11 tabs.** *Trade-off:* at 1440 px the Home ribbon scrolls 205 px and Comment 352 px (at 1920 px every tab fits exactly; at the 940 px native minimum five tabs scroll); the fade and the "all commands" button appear exactly when there is overflow. | `src/renderer/css/app.css` | `npm run test:chrome-layout` — **5/5** | E-OWN-15 |
| **G07** | **Pointer targets.** Every interactive chrome control reaches ≥ 24×24 CSS px of pointer target (WCAG 2.2 AA 2.5.8) — the painted box may stay smaller, the pointer box may not. | `src/renderer/css/app.css`, `src/renderer/css/premium.css` | `npm run test:chrome-layout` — **5/5** | E-OWN-15 |
| **G09** | **Chrome type floor.** The 9–10 px ramp (`.brand-ver`, `.rtitle`, `.side-title`, `#ctxTitle`) is raised to 10.5 px, with hierarchy carried by weight and tracking rather than colour. | `src/renderer/css/premium.css` | `npm run test:chrome-layout` — **5/5** | E-OWN-15 |
| **G17** | **Page-count disagreement — a real defect.** `reloadDocFromBytes` updated `doc.numPages` but never clamped `doc.currentPage`, so the status bar read *"Page 3 / 2"* while Document information correctly reported 2 pages. `doc.currentPage` is now clamped and the view follows it. | `src/renderer/js/pages.js` | `npm run test:page-count` — **9/9** | E-OWN-16 |
| **G18** | **Blank-page OCR label.** An empty page was labelled "OCR". Empty pages are now separated from scanned ones through the pdf.js operator list (paint operations + `constructPath` point count, `BLANK_PATH_POINTS = 12`) and carry a distinct "Empty" badge. Flattened-to-curves pages keep the OCR badge. | `src/renderer/js/ocr.js`, `src/renderer/js/sidebar.js`, `src/renderer/css/app.css` | `npm run test:ocr-badge` — **10/10** | E-OWN-17 |
| **—** | **The performance probe is reproducible.** It moved out of a scratch directory into `scripts/perf-probe.mjs` with an npm entry; the measured baseline is committed as `docs/PERF-BASELINE.json`. | `scripts/perf-probe.mjs` | `npm run perf:probe` | E-OWN-19 |

### What v2.30.0 does *not* claim

- The **rival side** of the scorecard is unchanged. Adobe and Foxit were measured from vendor
  documentation and the public review corpus; Acrobat's reader was unreachable (403), so several
  rival rows stay `documented only`.
- **Strategic Bets were deliberately not attempted.** See §4 — they are listed with their
  acceptance criteria intact so they can be picked up without re-deriving them.
- The **accessibility conformance statement for the browser edition (G10 / RG6)** was still open at
  the end of v2.30.0. It is an obligation on a public surface, not a preference, and it was
  scheduled into **v2.31** rather than slipped into a release whose gates were already green.

---

## 2. What shipped in v3.0.0

**v2.31 and v3.0 were merged into one release.** The plan below was written as two releases: a
v2.31 carrying the table-stakes items (G10/RG6, G11, G15, G04) and a v3.0 carrying the five
Strategic Bets (G01, G03, G12, G13, G14). They were built on **one branch, `feature/v3-0-gap-closure`,
and verified in one sweep**, so there is a single v3.0.0 artefact rather than two releases whose
gates each had to be re-run. Nothing was dropped to make that merge work: every item in both
releases is in §2 below.

Every item is **regression-gated**: each has a command that fails if the behaviour comes back.

| Register item | What changed | Where | Gate (run it) | Evidence |
|---|---|---|---|---|
| **G01** | **MCP stdio server.** The editor speaks the Model Context Protocol over stdio (newline-delimited JSON-RPC 2.0, protocol `2025-06-18`); stdout carries protocol only and every log line goes to stderr. **The tool catalogue is read from the running editor at run time**, so the server and the app cannot drift — **27 tools**. An automated export runs `buildDocBytes` → `proofForSave` → `auditBeforeWrite` in a **non-interactive** mode that never answers a human-only question. The editor opens **no listener** beyond Chromium's loopback debugging port. `window.aipdf` stays as the fallback surface. | `scripts/aipdf-mcp.mjs`, `scripts/lib/aipdf-driver.mjs`, `src/renderer/js/automation.js`, `src/renderer/js/app.js` | `npm run test:mcp` — **15/15** | E-OWN-20 |
| **G10 / RG6** | **Published accessibility conformance for the browser edition.** The first audit found the web edition **failing** (`pass=3 fail=4`, **19 blocking** failures at 320 CSS px). All 19 are fixed and the result is published in `docs/A11Y-CONFORMANCE.md`: **7 of 7 criteria pass, 0 blocking**. Root causes were measured, not guessed: the 138 px Electron caption reserve that does not exist in a browser tab; a fixed desktop shell with no narrow-viewport reflow; two design tokens doing a job they could not do (`--border-control` was 2.42:1 on white despite its comment claiming 3.4:1); and Chrome's own focus scroll, which reveals only an *edge* of the focused control. | `src/renderer/css/app.css`, `src/renderer/css/premium.css`, `src/renderer/js/app.js`, `scripts/web-a11y-audit.mjs` | `npm run test:web-a11y` — **7/7**, `WEB_A11Y_BLOCKING 0` | E-OWN-21 |
| **G04** | **Local-model discovery panel.** Settings ▸ AI assistant gains a **Local models** block: Detect → endpoint, every model with its size in bytes → one click writes provider, base URL, model, auth mode `none` and an empty key. The probe runs in the **main** process (`local-ai:detect`) because the renderer's CSP blocks a fetch to `localhost:11434` — **the policy was not weakened, the probe moved**. `local-ai:pull` runs `ollama pull <model>` through spawn with an argument array and `shell: false`. | `src/main/main.js`, `src/renderer/js/settings.js`, `src/renderer/js/local-ai.js` | `npm run test:local-models` — **13/13** | E-OWN-22 |
| **G12** | **Open from a mounted cloud folder, edit in place.** OneDrive, Dropbox, Google Drive, iCloud Drive, Box and pCloud are detected from the clients' own published locations plus any folder carrying a sync marker. The document keeps its absolute path, so a save writes back to that exact file — no import, no copy. The browser edition uses the File System Access API and writes back through the file handle. The bridge is deliberately narrow: `env:cloud` returns cloud variables only, `fs:list` lists only inside a mount root the main process discovered itself. | `src/renderer/js/cloudopen.js`, `src/renderer/js/web-shim.js`, `src/main/main.js` | `npm run test:cloud-open` — **22/22** | E-OWN-23 |
| **G13** | **`aipdf-cli`, a local batch facade.** `page list`, `rotate`, `merge`, `export`, `ocr` and `batch`, with a **JSON manifest** per run (per file: output path, byte length, sha256 of input and output, operation, status, error). The editor is launched once per run and driven through `automation.js`, so a scripted edit inherits the editor's own write proof. The contract is documented in `docs/AIPDF-CLI.md`, including an explicit *not a cloud API* section. | `scripts/aipdf-cli.mjs`, `src/renderer/js/automation.js` | `npm run test:aipdf-cli` — **40/40**, `notexercised=0` | E-OWN-24 |
| **G14** | **Offline PDF/UA auto-tagging.** The Accessibility Checker can now *fix* a file, not only report on it: headings, paragraphs and tables are inferred from the page geometry and the document's own font-size statistics, and a real structure tree is written (`/StructTreeRoot` pointing at marked-content identifiers that exist in the page content streams, plus `/MarkInfo`, `/Lang`, `/ViewerPreferences`). The module contains **no network API**. | `src/renderer/js/autotag.js`, `src/renderer/js/assurance.js`, `src/renderer/js/agent.js` | `npm run test:autotag` — **45/45** | E-OWN-25 |
| **G03** | **Local project workspace + deliverables.** A project is a **folder** containing `aipdf-project.json`; documents are added, removed and reordered, and the set is exported as an editable **DOCX, Markdown or HTML** deliverable generated on the machine from the document text read locally with pdf.js. No account, no server, no upload — the modules contain no network call at all. The workspace picks a *folder* so the main process can grant it for the session. | `src/renderer/js/project.js`, `src/renderer/js/deliverable.js`, `src/renderer/css/project.css` | `npm run test:project` — **36/36** | E-OWN-26 |
| **G11** | **Image-heavy performance characterisation.** The probe now builds a **300-page image-heavy fixture** (98.4 MB, 1240×1754 JPEG per page, **zero text layer**) and measures it the way a user experiences it — the clock stops when the document canvas carries **real ink**, not when the file finishes loading. Measured: **1388 ms** from launch to the first painted frame, **995.9 MB** working set at that frame, peaking at **2202.0 MB** 10 s later. A published budget now exists for every metric (`docs/PERF-TARGETS.json`, `docs/PERFORMANCE-TARGETS.md`); the two transient-peak budgets are published as **envelopes** because that measurement depends on how many page rasters the renderer has decoded at the ten-second mark (observed 1579.4 / 1659.2 / 2202.0 MB across three sessions), and the tight guard is the first-paint pair. | `scripts/perf-probe.mjs`, `docs/PERF-BASELINE.json`, `docs/PERF-TARGETS.json` | `npm run perf:probe` · `npm run perf:gate` — **pass=30 fail=0 notexercised=3** | E-OWN-27 |
| **G08** | **Long operations show progress and can be cancelled.** The register's last open actionable row — still `investigate` when the first pass finished. Both operations it names were triggered in the real app and measured: **OCR** already had a progress bar but had **no Cancel control and no `aria-busy`**; **PDF→Word** already had a determinate overlay but had **neither** either. Both now carry `aria-busy="true"` while they run and a **Cancel** control, and both stop at the next page boundary when it is pressed — the OCR keeps the pages it already read, the conversion writes **nothing** rather than saving a half-converted document. | `src/renderer/js/sidebar.js`, `src/renderer/js/pdf2word.js`, `src/renderer/css/app.css` | `npm run test:longop` — **13/13** (real Tesseract OCR in the real app) · `scripts/pdf2word-test.mjs` — 8 new checks | E-OWN-28 |
| **G15** | **Idle-footprint profiling.** The 356.7 MB headline is now broken down **per process role**, read from the Chromium `--type=` switch rather than guessed: renderer 116.6 MB (33.2 %), main 103.5 MB (29.4 %), GPU 77.6 MB (22.2 %), utility/network 53.2 MB (15.2 %). The headline **double-counts shared pages** — the unique private footprint is **166.4 MB**, stable at 164–169 MB in every run. **No safe ≥ 25 % reduction exists**: the best repeatable candidate measured **−4 %** (`--disable-gpu-compositing`); `--disable-gpu` is 0 % (the app already calls `disableHardwareAcceleration()`), and `--in-process-gpu` removes a process but *raises* private bytes 167 → 204 MB. The remaining levers are app-source changes, not flags. | `scripts/perf-probe.mjs`, `scripts/perf-gate.mjs`, `docs/PERFORMANCE-TARGETS.md` | `npm run perf:gate` — **pass=30 fail=0 notexercised=3** | E-OWN-27 |

### What v3.0.0 does *not* claim

- **G15's 25 % target was not met, and the honest answer is that it is not reachable by tuning
  flags.** The register's success metric ("idle working set reduced ≥ 25 %") is **not** satisfied;
  §2 of `docs/PERFORMANCE-TARGETS.md` reports the best measured candidate (−4 %) and why the rest
  are worse. The register row is closed as *"measured, target not met"* rather than as a win.
- **The web edition's LCP / INP / CLS p75 is `unknown`.** There is no production traffic, so there
  is no field data. The gate reports those three budgets as `notexercised` with their reason — it
  never converts an unknown into a pass.
- **G04's real `ollama pull` download was not exercised** — no `ollama` binary is installed on this
  machine. The gate covers the no-CLI and empty-model branches only.
- **The rival side of the scorecard is unchanged.** No competitor was re-measured in this pass.
- **G08's scope is the two operations the register named.** "Every operation over 2 s" is wider
  than what is gated: the automate pipeline and a manual export still report through the
  status-bar busy label, and they are not individually gated.

---

## 3. Release gates — Lane A (these bypass the RICE ranking entirely)

| Gate | What it protects | Status | Definition of done |
|---|---|---|---|
| **RG1** | Never report "Saved" for a file that lacks a committed edit | **MET** — `auditBeforeWrite()` re-opens the candidate bytes and blocks the save | `test:save-truth` 16/16, `review-trials-repro` 12/12, `review-anna` 5/5 at every release |
| **RG2** | A committed edit must be written into the final PDF, including alongside page operations | **MET** | Both review trials pass against a **fresh** source |
| **RG3** | AI consent copy must not contradict the active provider preset | **MET** — the Anna preset states that no key is needed; the desktop setup is untouched | Keep the consent-copy assertion in the Anna e2e gate |
| **RG4** | A reviewer-reproducible evidence package for the Anna re-submission | **MET in v2.30.0** — `npm run test:evidence`, 48/48 | The archive is regenerated by a command, with its own limits stated in `REVIEW.md` |
| **RG5** | Redaction integrity must never regress | **GREEN** | `test:redact` + `test:trust` stay in the release gate |
| **RG6** | The browser edition needs a published accessibility target | **MET in v3.0.0** — `npm run test:web-a11y` → `pass=7 fail=0`, `WEB_A11Y_BLOCKING 0`; the statement is `docs/A11Y-CONFORMANCE.md`, and it keeps the earlier failing list so the change is auditable | A published conformance statement per criterion, with the failing list and a fix plan |

**All six release gates are now closed.**

---

## 4. Where the v2.31 + v3.0 plan landed

The analysis produced two releases of work. They were **merged into v3.0.0** — one branch, one
verification sweep, one artefact:

| Planned release | Items | Landed in | Gate |
|---|---|---|---|
| **v2.31 — Table Stakes Closure** | G10 / RG6 (a11y conformance), G11 (image-heavy performance), G15 (idle footprint), G04 (local-model discovery) | **v3.0.0** | `test:web-a11y` 7/7 · `perf:gate` 30/0/3 · `test:local-models` 13/13 |
| **v3.0 — Strategic Bets** | G01 (MCP server), G03 (project workspace), G12 (open from a cloud folder), G13 (local CLI), G14 (offline auto-tagging) | **v3.0.0** | `test:mcp` 15/15 · `test:project` 36/36 · `test:cloud-open` 22/22 · `test:aipdf-cli` 40/40 · `test:autotag` 45/45 |
| **added in the v3.0.0 pass** | G08 (long operations: progress + `aria-busy` + cancel) — the register's last open actionable row | **v3.0.0** | `test:longop` 13/13 |

**Still open after v3.0.0:** G05, G19 and G20 — the three **conscious non-goals**, which are
decisions rather than gaps — and G15's own success metric, since the idle-footprint *target*
was not met and is now recorded as a measured negative result.

---

## 5. Conscious non-goals (unchanged — do not reopen without a reason)

| Item | Why not | Revisit when |
|---|---|---|
| **G05** real-time multi-user collaboration | Requires accounts, a server and a data-protection posture that contradict the local-first differentiator | A funded paid team SKU exists with a consent model users accept |
| **G19** native macOS/Linux desktop shell | The browser edition runs the same codebase on macOS, Linux and ChromeOS; a second shell is packaging cost with no new capability | The web edition's measured limits (G10/G11) block real desktop work |
| **G20** enterprise admin console / RBAC / telemetry controls | An admin console presumes a licensed enterprise SKU that does not exist, and telemetry is antithetical to the no-tracking claim | An enterprise SKU is priced and sold |
| **G05b** bundling a multi-GB on-device model runtime | A packaging and licensing decision, not a code patch; G04 delivers most of the local-AI outcome at zero distribution cost | The local-model discovery panel (G04) proves insufficient in practice |

---

## 6. Re-running every gate

```bash
npm run test:save-truth        # RG1/RG2  16 checks
node scripts/review-trials-repro.mjs   # 12 checks
npm run test:review-anna       # RG1 in the real Anna host  5 checks
npm run test:anna-e2e          # 33 checks
npm run test:redact && npm run test:trust   # RG5

npm run test:mcp               # G01  15 checks
npm run test:web-a11y          # G10/RG6  7 criteria, 0 blocking at 320 px
npm run test:local-models      # G04  13 checks
npm run test:cloud-open        # G12  22 checks
npm run test:aipdf-cli         # G13  40 checks
npm run test:autotag           # G14  45 checks
npm run test:project           # G03  36 checks
npm run test:longop            # G08  13 checks (real Tesseract OCR)
npm run perf:gate              # G11/G15  30 budgets, 3 not exercised

npm run test:settings-search   # G02   13 checks
npm run test:chrome-layout     # G06/G07/G09  5 checks
npm run test:page-count        # G17   9 checks
npm run test:ocr-badge         # G18  10 checks
npm run test:evidence          # RG4  48 checks (writes dist-evidence/…zip)
npm run test:ux-verify         # 19 checks (pre-existing chrome gate)
npm run test:audit             # 2,720 call sites resolve  (exit 0)
npm run test:audit-control     # 6 checks — the audit still catches real defects
npm run perf:probe             # writes docs/PERF-BASELINE.json
```

**The import audit is green too.** `npm run test:audit` was already failing before this
branch, and every one of its findings was a false positive of the same family — bindings its
static heuristics could not see: a parameter with a default value (`verify = verifyRedactions`
binds `verify`, not the default expression), a parameter list that itself contains parentheses
(`shouldPause = async () => false`), and a named function expression (`function onFocus() {}`).
The auditor now reads all three, plus renamed destructuring (`const { helper: renamed } = PL`)
and array destructuring, so `npm run test:audit` exits **0** over **2,720 call sites in 60
files**. The rewrite is guarded by its own negative control, `npm run test:audit-control`
(6 checks): it must still report a call to a name bound nowhere, an import of a name the
target module does not export, and an import from a module that does not exist. A gate that
passes by looking less would be worse than a red one.
