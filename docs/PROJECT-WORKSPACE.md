# Local project workspace

**Register item G03 — "A 12-document local project produces a DOCX/MD/HTML
deliverable without a server."**

A *project* is a folder on your own disk that holds a set of documents and a
manifest. Turning it into a deliverable — a Word file, a Markdown file or a
single HTML page — happens entirely on the machine that holds the folder.

There is **no account, no server, no sync and no upload**. The project never
leaves the disk it was created on, and no model or service is consulted while
it is built: the text is read out of the PDFs' own text layers with pdf.js.

---

## 1. What a project is

| Piece | Where it lives | What it holds |
|---|---|---|
| Project folder | a folder **you** choose | nothing but the manifest |
| Manifest | `<folder>/aipdf-project.json` | the project's name, the document list, a schema version |
| Deliverable | a file **you** choose | DOCX, Markdown or HTML |

Nothing is written to a hidden location. The manifest is the single source of
truth: the document list, each document's order and each document's page
count live there and nowhere else. The folder you pick contains exactly one
file — the manifest — so a project is portable and readable with a text
editor.

### The manifest

```json
{
  "schema": 1,
  "name": "Quarterly reports",
  "created": "2026-12-05T10:14:02.118Z",
  "updated": "2026-12-05T10:21:44.902Z",
  "documents": [
    {
      "id": "doc-l3k9x2",
      "path": "C:\\reports\\q1.pdf",
      "title": "q1",
      "order": 0,
      "pages": 12,
      "bytes": 184320,
      "added": "2026-12-05T10:15:03.774Z"
    }
  ]
}
```

`schema` is the manifest's version. A manifest written by a newer build is
refused rather than half-understood; `documents` is always sorted by `order`,
and `order` is always the array index, so the list on disk and the list the
app shows cannot drift apart.

### Writing it safely

Every write goes to a temporary name first and is renamed onto the target
afterwards, so a crash mid-write can never leave a half-written manifest.
Under Electron the rename happens inside the main process
(`src/main/safewrite.js`), which writes a temp sibling, flushes it to the
device and renames it — the renderer never sees a partial file. A Node
filesystem adapter (used by headless runs) performs the same temp-then-rename
sequence itself.

---

## 2. The API

`src/renderer/js/project.js`

```js
const project = await createProject({ dir, name });   // a folder you picked
const opened  = await openProject({ dir });           // or { manifestPath }
await addDocument(project, 'C:\\reports\\q1.pdf');     // absolute path
await removeDocument(project, id);
await reorderDocuments(project, [id2, id1, id3]);     // the wanted order
listDocuments(project);                               // title, path, pages, order
const collected = await collectProject(project);      // the text, shaped
```

`src/renderer/js/deliverable.js`

```js
const md   = await buildMarkdown(project);   // a string
const html = await buildHtml(project);       // a string — one self-contained file
const docx = await buildDocx(project);       // .docx bytes
const out  = await buildDeliverable(project, 'docx');  // { bytes, ext, mime, report }
```

Every export returns a small **report** next to the artefact:

```js
{ documents: 12, pages: 24, characters: 2217, empty: [], errors: [] }
```

`empty` names the documents that produced no text (a scan, a broken file);
`errors` names the ones that could not be read at all. A document that fails
never takes the rest of the deliverable down with it.

---

## 3. How the text is read, and how headings are found

The deliverable's text comes from each PDF's **own text layer** — the text
the file already carries — not from a rendering and not from a model.

1. **Font size.** Every text run carries a PDF text matrix; the run's size is
   the length of that matrix's "up" vector, ‖(c, d)‖ (the same value pdf.js
   uses for its own text layer).
2. **Position.** The baseline start (x, y) of every run is kept, so runs can
   be grouped back into the lines they were drawn on. A line breaks when the
   baseline moves by more than half a line height, or when the producer says
   the line ended. Where a producer positions each word separately, the gap
   between two runs decides whether a space is inserted.
3. **Body size.** The document's body size is the font size that carries the
   most characters across the whole document (sizes bucketed to half a point,
   so near-identical sizes agree).
4. **Headings.** A line whose size is **materially larger** than the body
   size is a heading: **≥ 1.9×** is a level-1 heading, **≥ 1.45×** a
   level-2 heading, **≥ 1.15×** a level-3 heading. Everything else is body
   text, and consecutive body lines are merged into one paragraph.
5. **The title.** The first level-1 line of a document is its title. It is
   consumed as the document's heading (so it is not repeated inside the
   document), and the remaining headings drop one level so the hierarchy sits
   underneath it.

In the deliverable the project title is `#`, each document is `##`, and a
document's own headings are `###`, `####`, `#####` — in HTML the same
levels as `<h1>` … `<h5>`, and in Word as the `Heading2` … `Heading5`
paragraph styles, so the Navigation pane shows the real structure.

---

## 4. The three deliverables

| Format | What it guarantees |
|---|---|
| **Markdown** (`.md`) | The project's text as plain, diffable text. Project title `#`, each document `##`, the document's headings and paragraphs beneath it. |
| **HTML** (`.html`) | One **self-contained** file: inline CSS, no scripts, no external reference of any kind — no CDN font, no image by URL, no `@import`. It opens exactly as written, with the network off. |
| **DOCX** (`.docx`) | A real Word file, written by the same OOXML writer the PDF→Word converter uses (`src/renderer/js/pdf2word.js`), so it opens clean and its headings land in the Navigation pane. Each document starts on its own Word page. |

The DOCX is a genuine ZIP with the standard OOXML parts —
`[Content_Types].xml`, `_rels/.rels`, `word/document.xml`,
`word/_rels/document.xml.rels`, `word/styles.xml`, `word/settings.xml`,
`docProps/core.xml`.

### Zero egress, by construction

* No module in the project path calls `fetch`, `XMLHttpRequest`,
  `sendBeacon` or opens a socket; the gate asserts this over the source.
* No module in the project path contains a URL.
* The HTML deliverable contains no external reference: the gate asserts that
  there is no `src="http…"`, no `href="http…"`, no `<script>`, no `@import`,
  and no tag that would make the browser fetch anything (`link`, `img`,
  `iframe`, `object`, `embed`, `video`, `audio`, `source`, `picture`).
* The gate watches the running app's process tree while the export runs and
  asserts that it holds **no non-loopback connection**, and that it opens no
  listener other than the loopback debugging port.

---

## 5. Limitations

* **Text only.** Images and vector graphics are **not** carried over into a
  deliverable. A page that is only a diagram contributes its caption, if it
  has one.
* **Scanned pages need OCR first.** A scan has no text layer, so it produces
  no text. Run the app's OCR over the document before adding it, or the
  deliverable will show that document as empty (the report names it).
* **The DOCX carries text and heading levels, not the original page
  layout.** Columns, footnotes, tables and page furniture are not
  reconstructed; the deliverable reflows. Each document starts on a new Word
  page, but the source pages inside it are not reproduced.
* **Reading order follows the PDF.** Text is read in the order the file
  stores it, which is the reading order for well-formed documents and can
  differ for multi-column layouts.
* **A document is a path, not a copy.** The manifest stores the absolute
  path; if a file moves, the manifest must be updated (re-add it). The file
  on disk is never modified, moved or deleted by the project.
* **No collaboration.** A project is a folder, not a shared space: there is
  no sync, no merge and no locking (see G05, a conscious non-goal).
* **The filesystem grant.** The editor only lets the renderer touch paths the
  user handed over — a file they picked in a dialog, a document they dropped,
  a recent entry. A project's documents therefore need that grant: they are
  granted when the user picks them in the "Add documents…" dialog, and a
  document that cannot be read is recorded with the reason and named in the
  export report instead of failing the whole deliverable. Granting the
  **project folder** once (a `grantDir` for the folder the user picked) makes
  every document inside it readable from then on, including in a later
  session.

---

## 6. Running the gate

```bash
node scripts/project-workspace-test.mjs
```

The gate builds twelve two-page PDFs with `@cantoo/pdf-lib` in a fresh
`os.tmpdir()` directory, launches the real editor over CDP on a fresh
profile, and then asserts:

* the project is created in the folder the test picked, and the manifest
  round-trips through the disk (and matches the PDFs' real page counts);
* the project folder holds nothing but the manifest;
* the DOCX, Markdown and HTML are produced, and **the produced bytes are
  read back**: the DOCX is opened as a ZIP, its body is parsed as XML and
  checked for the text of all twelve documents; the Markdown is checked for
  the project title, twelve document headings and every body paragraph; the
  HTML is parsed and checked for the same text and for the absence of every
  external reference;
* the app opens no listener but the loopback debugging port, holds no
  non-loopback connection while the export runs, and neither project module
  contains a network call or a URL;
* the Project panel builds and lists every document, and the stylesheet is
  served by the app's own local server.

The last line is machine-readable:

```
PROJECT_RESULT pass=36 fail=0
```
A non-zero `fail` count exits the process with status 1.

> The gate is not yet wired into `package.json` (the parent owns that file).
> The npm script to add is `"test:project": "node scripts/project-workspace-test.mjs"`.

---

## 7. Where the code lives

| File | What it owns |
|---|---|
| `src/renderer/js/project.js` | the project model, the manifest, the local text extraction, the Project panel |
| `src/renderer/js/deliverable.js` | the Markdown, HTML and DOCX writers |
| `src/renderer/css/project.css` | the Project panel's styling |
| `scripts/project-workspace-test.mjs` | the end-to-end gate |
| `docs/PROJECT-WORKSPACE.md` | this document |

The panel registers itself through the app's side-panel table, the same way
the Assurance panel does, so `sidebar.js` never has to import it:

```js
import { initProjectPanel } from './project.js';
initProjectPanel();          // window.__aipdfSidePanels.project = renderProjectPanel
```
