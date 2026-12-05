# AiPDF Editor — 2026 roadmap

**Source of truth:** [`gap-analysis-2026-12-05.md`](../gap-analysis-2026-12-05.md) — the weighted
7-pillar competitive gap analysis against **Adobe Acrobat** (primary) and **Foxit PDF Editor**,
baseline **AiPDF Editor v2.29.0**, 20-row gap register, 8-item strengths register, 6 release gates.

**Status date:** 2026-12-05 · **Implementation branch:** `feature/v2-30-gap-quick-wins` ·
**Release:** v2.30.0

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

### What this release does *not* claim

- The **rival side** of the scorecard is unchanged. Adobe and Foxit were measured from vendor
  documentation and the public review corpus; Acrobat's reader was unreachable (403), so several
  rival rows stay `documented only`.
- **Strategic Bets were deliberately not attempted.** See §4 — they are listed with their
  acceptance criteria intact so they can be picked up without re-deriving them.
- The **accessibility conformance statement for the browser edition (G10 / RG6)** is still open. It
  is an obligation on a public surface, not a preference, and it is the one release gate left.
  **It was not shipped in v2.30.0** — the 320 CSS px audit targets a separate build surface, so it
  is scheduled into **v2.31** rather than slipped into a release whose gates were already green.

---

## 2. Release gates — Lane A (these bypass the RICE ranking entirely)

| Gate | What it protects | Status | Definition of done |
|---|---|---|---|
| **RG1** | Never report "Saved" for a file that lacks a committed edit | **MET** — `auditBeforeWrite()` re-opens the candidate bytes and blocks the save | `test:save-truth` 16/16, `review-trials-repro` 12/12, `review-anna` 5/5 at every release |
| **RG2** | A committed edit must be written into the final PDF, including alongside page operations | **MET** | Both review trials pass against a **fresh** source |
| **RG3** | AI consent copy must not contradict the active provider preset | **MET** — the Anna preset states that no key is needed; the desktop setup is untouched | Keep the consent-copy assertion in the Anna e2e gate |
| **RG4** | A reviewer-reproducible evidence package for the Anna re-submission | **MET in v2.30.0** — `npm run test:evidence`, 48/48 | The archive is regenerated by a command, with its own limits stated in `REVIEW.md` |
| **RG5** | Redaction integrity must never regress | **GREEN** | `test:redact` + `test:trust` stay in the release gate |
| **RG6** | The browser edition needs a published accessibility target | **OPEN** — the only gate left; scheduled into **v2.31** | A published conformance statement per criterion, with the failing list and a fix plan |

---

## 3. Next — v2.31 (Table Stakes Closure, 30–60 days)

**None of this has been started.** The acceptance criteria are carried over from the analysis so
they can be picked up directly.

| Item | Why it matters | Acceptance criteria | Owner | Depends on |
|---|---|---|---|---|
| **G10 / RG6** — a11y conformance for the web edition | A public surface with no published target; 1.4.10 Reflow is binary at 320 CSS px | Audit at 320 CSS px: no two-axis scrolling (1.4.10), contrast ≥ 4.5:1 (1.4.3), ≥ 3:1 component boundaries (1.4.11), full keyboard path (2.1.1), no focus trap (2.1.2), visible focus (2.4.7), sticky bars do not cover focus (2.4.11); publish a statement listing each criterion and its result | Dev + QA | G11 |
| **G11** — performance characterisation | Image-heavy input is `unknown`; only 300 *text* pages were measured | Measure a 300-page image-heavy PDF (cold open, first paint, working set), publish a target, and record web-edition LCP/INP/CLS with p75 field data if traffic exists | Dev + QA | — |
| **G04** — local-model discovery panel | BYO local endpoints work but are manual; rivals ship on-device models with no credits | The panel detects a local endpoint, lists candidate models with sizes and completes a working offline session **without the user pasting a URL**; the existing BYO path stays intact | Dev (AI) | G01 |
| **G15** — idle-footprint profiling | 356.7 MB idle for an Electron tree; native rivals report far lower (not measured) | Publish a main/renderer/GPU RSS breakdown; any reduction ≥ 25 % shows no regression in cold start or the 300-page open | Dev | — |

---

## 4. Strategic Bets — v3.0, deliberately not attempted in this pass

These are the highest-leverage items in the analysis (G01, G14, G13, G03, G12). They were **not**
started here on purpose: each is a large, architecturally significant change, and shipping them
unmeasured inside a quick-win release would be exactly the failure mode the analysis warns about.
Their acceptance criteria are preserved verbatim so nothing has to be re-derived.

| Item | Acceptance criteria (unchanged) | Owner | Why it was not in this pass |
|---|---|---|---|
| **G01** — MCP server over `window.aipdf` | A stock build exposes an MCP stdio server; an external agent completes "rotate page 2, stamp it, export" and the result is byte-verified by `auditBeforeWrite`; the local API stays usable without MCP; **no network listener is opened** | Dev (agent/API) | Needs G13 naming settled; changes the app's public surface |
| **G14** — offline PDF/UA auto-tagging | A non-tagged 20-page PDF is auto-tagged offline, the re-check passes, and no content leaves the machine (asserted by the egress ledger) | Dev | Largest single piece of engineering in the register |
| **G13** — local CLI/HTTP facade | `aipdf-cli` performs batch rotate/merge/export/OCR on a folder of 50 PDFs with a documented, stable, offline contract; no cloud service involved | Dev | Public API commitment |
| **G03** — local project workspace + deliverables | A 12-document local project produces an editable DOCX / Markdown / HTML deliverable, generated entirely on the machine, with no account | Dev + product | Largest product-surface change |
| **G12** — cloud-agnostic "open from Drive/Dropbox" | A user opens a PDF from a mounted Drive/Dropbox folder and edits it with no import or copy step | Dev | Lowest priority of the five; depends on G01 |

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
npm run test:settings-search   # G02   13 checks
npm run test:chrome-layout     # G06/G07/G09  5 checks
npm run test:page-count        # G17   9 checks
npm run test:ocr-badge         # G18  10 checks
npm run test:evidence          # RG4  48 checks (writes dist-evidence/…zip)
npm run test:ux-verify         # 19 checks (pre-existing chrome gate)
npm run perf:probe             # writes docs/PERF-BASELINE.json
```

The pre-existing release gates stay where they were:

```bash
npm run test:save-truth        # RG1/RG2  16 checks
node scripts/review-trials-repro.mjs   # 12 checks
npm run test:review-anna       # RG1 in the real Anna host  5 checks
npm run test:anna-e2e          # 33 checks
npm run test:redact && npm run test:trust   # RG5
```

**Not part of any release claim:** the six `npm run test:audit` findings are pre-existing (the
same six are present at the baseline commit `01a2304`), and `npm run test:audit` was already
failing before this branch. Nothing in v2.30.0 changed that.
