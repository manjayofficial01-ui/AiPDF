# Offline PDF/UA auto-tagging

**Register item:** G14 · **Release gate:** "Auto-tagged file passes the offline PDF/UA check", plus "no content leaves the machine (asserted by the egress ledger)".
**Implementation:** `src/renderer/js/autotag.js` · **Gate:** `scripts/autotag-test.mjs` · **Measured:** 5 December 2026.

**Verdict:** a 20-page untagged PDF is auto-tagged **entirely on this machine**, the tagged file is re-opened in the app, and the app's **own** accessibility checker re-run on that file reports **0 failures** (12 pass, 2 "review"). The structure tree is real: every MCID the tree names exists in the page content stream, and every MCID in the content stream has a structure parent.

---

## 1. What auto-tagging is, and what it is not

A PDF has two layers: the **page** (what you see) and the **structure** (what a screen reader navigates). An untagged PDF has only the first: the reader receives a stream of glyphs with no headings, no tables and no reading order. Adobe's "Auto-Tag" fixes this by sending the document to a cloud service. **This feature does the same job with no service at all** — it reads the document's own geometry and font sizes and writes the structure itself.

The rule the implementation lives by:

> **A tag is only written where the file really contains the content it claims.**

There is no `/MarkInfo` flip on an untagged document. Every structure element points at a marked-content identifier (MCID) that a reader will find in the page the element names, and every MCID written into a content stream wraps a text-showing operator that was already there. The original page content is preserved byte-for-byte; only marked-content sequences are spliced around it.

### The pipeline

1. **Read** the source with pdf.js (`pdfjs` from `src/renderer/js/viewer.js`) to obtain, per page, the text runs with their positions, sizes and text.
2. **Detect tables** — purely geometric, from recurring column x-positions (see §4).
3. **Infer roles** — from the document's own font-size statistics (see §3).
4. **Write** the tagged PDF with pdf-lib (`/v/pdf-lib.js`):
   - the page content stream is decoded, tokenised, and each text-showing operator is wrapped in a marked-content sequence (`/H1 <</MCID 3>> BDC … EMC`);
   - a real structure tree is written (`/StructTreeRoot` → `/Document` → per-page `/P` elements → heading, paragraph and table elements);
   - `/MarkInfo <</Marked true>>`, `/Lang`, `/ViewerPreferences <</DisplayDocTitle true>>` and `/Title` are set.
5. **Report** what was tagged: per-page element counts by role, the heading hierarchy found, the detected tables and a list of ambiguous runs.

### Where it plugs in

`autoTagBytes(bytes, opts)` is a plain function on the renderer module — it takes bytes and returns `{ bytes, report }`. It does not depend on the open document, so it can be called from a command, from the agent, or from the gate. `src/renderer/js/autotag.js` imports nothing at module scope: pdf.js and pdf-lib are loaded on demand (`./viewer.js`, `/v/pdf-lib.js`), which keeps the **pure core** — role inference, table detection, content-stream tokenising and the text state machine — importable and unit-checkable outside the renderer.

The pure core is exported and checked by the gate through the running app:

| Export | What it decides |
|---|---|
| `inferRoles(runs, opts)` | the structural role of every text run |
| `detectTables(runs, opts)` | the table grids on a page |
| `groupLines(runs, opts)` | the visual lines of a page |
| `tokenizeContent(src)` / `textShowOps(tokens)` | the content-stream scanner and the text state machine |
| `matchShowOps(showOps, runs, opts)` | which text-showing operator draws which text run |
| `inspectStructure(bytes, opts)` | re-read a tagged file and check every MCID against the content stream |

---

## 2. The role-inference rules

Every threshold is a **ratio against the document's own body size**, not an absolute point size, so a document set in 8 pt is treated the same as one set in 14 pt.

**Step 1 — tables first.** Runs inside a detected table grid are table cells (`/TH` in the header row, `/TD` in the body rows) and are **excluded from the body-size calculation**. This ordering matters: in the gate's fixture the nine table cells per page are set at 9 pt while the body copy is 10 pt, so counting the cells would have made 9 pt the "body size" and every paragraph would have been promoted to a heading.

**Step 2 — the body size.** The body size is the **modal font size** of the remaining runs (most runs; ties broken by the larger total character count, then by the smaller size). Modal, not maximum, because a single oversized line should not redefine the document.

**Step 3 — heading tiers.** The distinct sizes *above* the body size are heading tiers: the largest distinct size is `/H1`, the next one down is `/H2`, and any further size above the body size is also `/H2` (there is no `/H5`; see the limitations).

**Step 4 — sub-headings.** A run at most **85 %** of the body size is a sub-heading: `/H3`.

**Step 5 — everything else** is body copy: `/P`.

| Rule | Threshold | Constant |
|---|---|---|
| A run is a heading when it is at least **15 %** larger than the body size | `size / body ≥ 1.15` | `headingRatio` |
| A run is a sub-heading when it is at most **85 %** of the body size | `size / body ≤ 0.85` | `subRatio` |
| A run within **3 %** of either threshold is reported as ambiguous | — | `nearRatio` |
| Runs whose baselines are within **2.5 pt** are one line | — | `rowTolerance` |
| Two runs are one column when their x positions are within **3 pt** | — | `colTolerance` |
| A text-showing operator matches a text run when they are within **3 pt** | — | `matchTolerance` |

**How the thresholds were chosen.** They are deliberately conservative typographic rules, not tuned to the gate's fixture:

- *15 %* is the smallest size step that is still a heading in ordinary typesetting — a body size of 10 pt and a heading of 11 pt is a typographic accident, while 12 pt is a heading. The same reasoning gives the *15 %* band at the bottom: 8.5 pt against a 10 pt body is a caption or a footnote, not body copy.
- *2.5 pt* line tolerance is below the leading of any normal body text (typically 1.15–1.5 × the font size) and above the baseline jitter of subscripts and superscripts.
- *3 pt* column tolerance is well under the pitch of any real table column, and the detector additionally refuses any two columns closer than *4 pt* to each other, so one column cannot be counted twice.
- *3 pt* matching tolerance covers the rounding difference between the text matrix the content stream reports and the transform pdf.js reports.

Every one of them is a **default** in `DEFAULTS` and can be overridden per call. The gate exercises the defaults.

---

## 3. The table heuristic, and its limits

A grid is found like this:

1. Group the page's runs into **lines** (baselines within `rowTolerance`).
2. For each pair of adjacent lines, find the x positions the two lines **share** (within `colTolerance`). A pair of lines that shares at least **two** x positions is the start of a grid.
3. Extend downwards while each following line still matches the same columns.
4. Require at least **two columns** and **two rows**, columns at least **4 pt** apart, and evenly spaced rows (each gap within a factor of four of the first) — a wild gap means two unrelated blocks of text were captured.
5. The **first** row of the grid is the header row: its cells are `/TH`, the rest are `/TD`.

Each cell becomes a `/TH` or `/TD` structure element; the rows become `/TR` elements; the grid becomes a `/Table` element. When the table's cells are contiguous in the content stream, the whole table is additionally wrapped in a `/Table <</MCID n>> BDC … EMC` envelope, so the table has marked content of its own as well as its rows and cells.

**What this heuristic cannot do** — stated plainly:

- It cannot tell a real table from text that merely happens to line up in columns (a two-column layout whose lines each carry two runs can be mistaken for a table).
- It always assumes the **first** row is the header. A table whose header is in the middle, or a table with no header at all, is mis-tagged as far as `/TH` vs `/TD` goes.
- It sees only **text**. A table whose cells are vector graphics, or whose text is drawn inside a Form XObject, is not a table to this detector.
- It does not merge split cells, and it does not handle a cell that spans two rows.
- One line of a table that wraps onto a second visual line breaks the row structure.

---

## 4. What the output PDF contains

| Object | Where | What it holds |
|---|---|---|
| `/StructTreeRoot` | catalog | `/Type /StructTreeRoot`, `/K` → the `/Document` element, `/ParentTree`, `/RoleMap` |
| `/Document` | structure tree | `/S /Document`, `/K` → one `/P` element per page |
| `/P` (per page) | structure tree | `/S /P`, `/Pg` → the page, `/K` → the page's body MCIDs **and** its heading/table child elements, in reading order |
| `/H1` `/H2` `/H3` | structure tree | one element per heading, `/K` → the heading's MCIDs |
| `/Table` `/TR` `/TH` `/TD` | structure tree | the table, its rows and its cells; each cell element's `/K` is its MCID |
| `/ParentTree` | structure tree root | a number tree keyed by each page's `/StructParents`; the value is the array of parent elements **indexed by MCID** |
| `/StructParents` | every page | the integer that keys that page's parent-tree entry |
| `/MarkInfo` | catalog | `<</Marked true>>` |
| `/Lang` | catalog | the document's own language, or `en-US` when the source had none — **the default is recorded in the report** (`languageDefaulted: true`) |
| `/ViewerPreferences` | catalog | `<</DisplayDocTitle true>>` |
| `/Title` | document information | the source's title, or the file name; written as a **literal** string so the editor's byte-level checker can read it |
| `/RoleMap` | structure tree root | an identity mapping for the standard types used (`Document`, `P`, `H1`–`H3`, `Table`, `TR`, `TH`, `TD`). **No custom tags are used**, so the RoleMap changes nothing — it is written because tools expect the key to be there. |
| MCIDs | page content stream | one per tagged text run, plus one per table; each wraps a text-showing operator that was already in the file |

The tagged file is saved **without object streams** (`useObjectStreams: false`). That is deliberate: the editor's accessibility checker counts heading and table tags by scanning the raw bytes, and a compressed object stream would hide the structure tree from it.

---

## 5. Known limitations

These are real and worth stating:

- **It infers from geometry and font size only.** A PDF does not record what a line *means*. A bold 20 pt paragraph that is not a heading will be tagged as one, and a genuine heading set in the body size will be tagged as body copy. Authorial intent is not recoverable from the file.
- **Alt text for images is still a human task.** The auto-tagger never writes `/Alt`. A figure with no description stays undescribed, and the editor's "alternative text" criterion still reports it.
- **OCR-scanned pages have no text runs to tag.** A scan is pixels; without a text layer there is nothing to infer from and the page contributes no structure. Run **Edit ▸ OCR** first — the OCR layer is text, and the tagger can then work with it.
- **Text inside a Form XObject is not tagged.** Those operators live in a different stream, and the tagger only rewrites the page's own content stream.
- **Text that runs past the page edge is lost before the tagger sees it.** The PDF text layer drops it, so it is neither extracted nor tagged — the tagger can only tag what the text layer still contains.
- **There are only three heading levels.** A document with four distinct heading sizes collapses the fourth into `/H2`.
- **A table's header row is assumed to be its first row.**
- **Reading order is the reading order of the text runs** (top to bottom, then left to right). A multi-column layout is not re-ordered into columns, and no explicit `/Tabs` order is written, so the editor still reports "tab order" as *review*.
- **Bookmarks/outlines are not created.** The tagged file gains no navigation tree.
- **The source file is rewritten by pdf-lib.** Objects pdf-lib does not model are carried over unchanged, but the file is a new revision: an existing digital signature will not survive it.

---

## 6. The offline guarantee

**No content leaves the machine.** Three independent mechanisms assert this, and the gate states which one it used:

1. **The module contains no network API at all.** `src/renderer/js/autotag.js` is scanned for `fetch(`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource` and `importScripts`. None is present. There is no code path that could phone home, because there is no networking code.
2. **The app's own audit ledger** (`assurance.auditLog()` — the ledger shown in the Trust Center) is read after the run: every entry is marked `local`.
3. **The app's process tree is inspected from outside.** `netstat -ano` is filtered to the pids of the whole `electron.exe` tree: there is **no listener** on a non-loopback address, and **no outbound connection** to a non-loopback address. The only sockets are the loopback debugging port and the app's own loopback HTTP server.

The auto-tagger itself makes no network calls; it reads bytes it is given and returns bytes. Nothing is uploaded, and no vendor API is involved — which is the whole point of doing this offline.

---

## 7. Re-running the gate

```bash
node scripts/autotag-test.mjs
```

(The intended npm alias is `npm run test:autotag`; the `package.json` entry is the parent maintainer's to add — this work did not touch `package.json`.)

The gate:

1. builds a **20-page untagged** PDF in `os.tmpdir()` — a title, a section heading, a sub-heading, body paragraphs and a 3 × 3 data table with a header row, set in an embedded font that carries a `/ToUnicode` CMap — and **proves it is untagged** (no `/StructTreeRoot`, no `/MarkInfo`) before doing anything else;
2. launches the real editor (fresh `os.tmpdir()` profile) and opens it;
3. unit-checks the pure core through the running app;
4. **auto-tags through the app**: it imports `/js/autotag.js` in the renderer and calls the shipped code — not a Node re-implementation — and writes the result to `os.tmpdir()`;
5. **re-opens that exact file in the app** and re-runs the app's own checker on it — `forensics.auditAccessibility()` over the bytes plus the `assurance.js` structural reader — and compares the result with the untagged baseline;
6. reads the structure tree back and checks every MCID against the page content streams;
7. **verifies the produced bytes again, independently**, with `@cantoo/pdf-lib` in the Node process — the app's own report is never trusted on its own;
8. asserts the no-egress conditions of §6;
9. asserts the tagged document still paints page 1 with real ink (the same ink-pixel probe `scripts/perf-probe.mjs` uses) and still contains the original body text.

The final line is machine-readable:

```
AUTOTAG_RESULT pass=45 fail=0
```

and the process exits non-zero when `fail > 0`.

---

## 8. Measured result

Run on 5 December 2026, Windows 11 / Node 25 / Electron 33, branch `feature/v3-0-gap-closure`.

| Criterion | Measured | Verdict |
|---|---|---|
| `tagged` | pass — "The document declares /MarkInfo /Marked true" | pass |
| `structure-tree` | pass — "A structure tree root is present" | pass |
| `language` | pass — "Language declared: en-US" | pass |
| `headings` | pass — 67 heading tags (H1–H3) detected | pass |
| `tables` | pass — 206 table structure tags found | pass |
| blocking failures | **0** (12 pass, 2 review: tab order, bookmarks) | pass |
| untagged baseline | failed `tagged`, `structure-tree`, `language`, `unicode` | all four fixed by tagging |

Evidence that the structure tree is real, read independently from the bytes in the Node process:

| Measure | Value |
|---|---|
| Structure elements | `Document` 1, `P` 20, `H1` 20, `H2` 20, `H3` 20, `Table` 20, `TR` 60, `TH` 60, `TD` 120 |
| MCIDs present in the page content streams | 380 (19 per page) |
| MCIDs named by the structure tree | 380 |
| MCIDs named but **missing** from the content | **0** |
| MCIDs in the content with **no** structure parent | **0** |
| Fixture size → tagged size | 218,854 bytes → 274,100 bytes |
| Page 1 after tagging | paints 17,955 ink pixels on a 927 × 1312 canvas |
| Text after tagging | 588 characters extracted from page 1, original body text present |
| Egress | module has no network API; audit ledger local-only; 2 loopback listeners, 0 non-loopback listeners, 0 outbound non-loopback connections |

**Gate output:** `AUTOTAG_RESULT pass=45 fail=0`.

### What the gate does *not* cover

- **Real-world documents.** The fixture is synthetic and clean: real PDFs have rotated pages, Form XObjects, Type 3 fonts, nested XObject text and broken content streams. The tagger degrades to "fewer tagged runs" on those, and the report says so (`unmatchedOps`, `unmatchedRuns`, `matchMode`), but no such document was exercised here.
- **The tagger has no UI yet.** `autoTagBytes()` is a renderer function; no ribbon button, panel or menu entry was added, because the ribbon and the agent surface are owned elsewhere. The gate drives the module directly.
- **Round-tripping through the editor's save pipeline** was not exercised: the gate writes the tagger's output directly. It was not re-saved by the app, so a later save through `buildDocBytes()` has not been observed to preserve the structure tree.
- ** veraPDF / PAC-style third-party validation** was not run. The evidence here is the editor's own checker plus an independent read of the bytes.
