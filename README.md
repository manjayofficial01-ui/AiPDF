# AiPDF Editor

[![Use AiPDF Editor online — no install needed](https://img.shields.io/badge/Use_it_online-no_install_needed-2563eb?style=for-the-badge&logo=googlechrome&logoColor=white)](https://aipdf-editor-swart.vercel.app)
[![Version](https://img.shields.io/badge/version-2.32.0-3358d4?style=flat-square)](https://github.com/manjayofficial01-ui/AiPDF/releases/tag/v2.32.0)
[![Licence: MITNC-1.0](https://img.shields.io/badge/licence-MITNC--1.0-16a34a?style=flat-square)](LICENSE)
[![Author / VibeCoder](https://img.shields.io/badge/author%20%2F%20vibecoder-Manjay%20Dongol-0f172a?style=flat-square)](https://github.com/manjayofficial01-ui)
[![Country: Nepal](https://img.shields.io/badge/country-Nepal%20%F0%9F%87%B3%F0%9F%87%B5-dc143c?style=flat-square)](#author-website--licence)

**🌐 The whole editor also runs in your browser, free: [aipdf-editor-swart.vercel.app](https://aipdf-editor-swart.vercel.app)** — open it, drag in a PDF, edit, save back to your computer. Nothing is uploaded, nothing is installed. Works on Windows, macOS, Linux and ChromeOS. ([What's different on the web](#aipdf-editor-web))

**Author / VibeCoder:** [Manjay Dongol](https://github.com/manjayofficial01-ui) &nbsp;·&nbsp; 
**Country:** <img src="https://flagcdn.com/w40/np.png" width="22" height="26" alt="Flag of Nepal"> 🇳🇵 Nepal &nbsp;·&nbsp; 
**Source:** [github.com/manjayofficial01-ui/AiPDF](https://github.com/manjayofficial01-ui/AiPDF) &nbsp;·&nbsp; 
**Licence:** [MITNC-1.0 Licence](LICENSE)

A modern, Electron‑based PDF **viewer and editor** for Windows — one fast,
local‑first desktop app that studies the category leaders (Adobe Acrobat,
Foxit, PDFelement, Nitro PDF, and PDF‑XChange) and integrates the capabilities
that matter most. The current release is **v2.32.0**.

Everything the job needs is built in: commenting and markup, Acrobat‑style
direct text editing (with table‑aware, cell‑scoped edits), object editing,
page organization, form filling, AES‑256 encryption, **verified redaction**,
**offline OCR** for scanned documents, read‑aloud narration, document
forensics and a PDF/UA + WCAG accessibility checker. The **Documents** tab
carries 20+ batch tools plus a **Batch Workbench** and an unattended
**Hot Folder**; **Convert** turns PDFs into Word (AI), HTML, RTF, EPUB,
Markdown, plain text and images. An optional **AI layer** — bring your own key
(OpenAI, Google Gemini, OpenRouter, Groq, Ollama, LM Studio…) — adds
summarize / translate / proofread, **AI Skills** (a reusable prompt library),
AI contract review, AI smart redaction, **Auto Bookmarks** written into the
saved PDF, and **verified AI editing**, where the model proposes a typed plan
and nothing changes until you approve it.

> Local‑first: your files never leave your machine. The AI assistant is
> **bring‑your‑own‑key** — point it at any OpenAI‑compatible endpoint
> (OpenAI, OpenRouter, Groq, Ollama, LM Studio…) and your documents are sent
> only to the endpoint you choose.

![AiPDF Editor — main window (light theme, v2.32.0)](screenshots/aipdf-editor.png)
![AiPDF Editor — main window (dark theme, v2.32.0)](screenshots/aipdf-editor-dark.png)
![AiPDF Editor — Documents ribbon tab with the batch tool catalogue (light theme, v2.32.0)](screenshots/aipdf-editor-documents.png)

> **🚀 Not a programmer? No problem.**
> See the [**step-by-step installation guide**](INSTALL.md) — every click and
> every command is written out for you, from downloading the ready-made
> installer to a one-double-click start.

> **🌐 Or don't install anything at all:** the same editor runs in your browser
> at **[aipdf-editor-swart.vercel.app](https://aipdf-editor-swart.vercel.app)**
> — no download, no installer, works on Windows, macOS, Linux and ChromeOS.
> Files are opened and saved on your own machine; nothing is uploaded.
> See [AiPDF Editor Web](#aipdf-editor-web) for how it works and what differs
> from the desktop build.

---

## AiPDF Editor Web

The renderer was already a browser application (ES modules served over local
HTTP by the desktop shell), so the online edition is the **same codebase and
the same interface** — not a rewrite:

![AiPDF Editor — browser edition at aipdf-editor-swart.vercel.app (v2.32.0-web, light theme)](screenshots/aipdf-editor-web.png)

| Piece | File | Role |
| --- | --- | --- |
| Browser bridge | `src/renderer/js/web-shim.js` | Installs a browser `window.api` when the Electron preload has not already provided one. File open/save via the **File System Access API** (download fallback), settings in `localStorage`, uploaded fonts in **IndexedDB**, AI/TTS calls from the browser. Under Electron it exits at once, so one `index.html` serves both editions. |
| Same-origin relay | `api/proxy.js` + `api/relay-token.js` | A Vercel fallback used only when a provider does not send CORS headers. It requires a short-lived signed token, forwards only to allowlisted AI/TTS hosts, accepts GET/POST only, and caps responses at 32 MB. |
| Build | `scripts/build-web.mjs` | Assembles `web-dist/`: the renderer plus the vendored pdf.js / pdf-lib / Tesseract libraries at the same `/v/…` routes the desktop server uses. |

The deployed build is cut from the same source tree as the desktop release
(`2.32.0`): the in-app version label reads `2.32.0-web`, and the browser
edition carries the same ribbon, themes, AI Skills, Hot Folder, Auto Bookmarks
and native editing tools. Because a web page has no native menu bar, the web
title bar adds a **full-screen** button next to the theme and preferences
icons.

The web relay is not an open proxy. It forwards only to built-in AI/TTS provider hosts, requires a short-lived host-bound HMAC token from `/api/relay-token`, and applies basic per-instance rate limits. Configure `AIPDF_RELAY_SECRET` with at least 16 random characters; set `AIPDF_RELAY_EXTRA_HOSTS` to a comma-separated allowlist only when a custom provider must use the relay. Custom providers otherwise need direct CORS support or the desktop edition.

**Privacy model (same as the desktop app):** your PDFs are parsed, edited,
redacted and OCR'd entirely inside your browser tab. A file leaves the browser
only when (a) you save/download it, or (b) you configure an AI or read-aloud
provider with your own key and approve the egress prompt.

**What differs from the Windows desktop build** — the things that need a
native shell:

- No Explorer thumbnail DLL or file associations (meaningless in a browser).
- No system-font scan; use **upload font** in the Format panel (uploaded TTF/OTF
  fonts persist in your browser across reloads).
- No `.bak` previous-version restore — export a copy before risky edits instead.
- **Persistent workspace** is opt-in under Files & trust. When enabled, opened
  PDFs are stored in IndexedDB so Recent documents reopen after a refresh;
  browser quota is enforced and API keys are never stored.
- Printing uses the browser print dialog.

**Run or deploy it yourself:**

```bash
npm run build:web        # assemble web-dist/
npx serve web-dist       # try it locally
vercel deploy --prod     # deploy (project config is in vercel.json)
```

---

## Author, website & licence

| | |
| --- | --- |
| **Author / VibeCoder** | Manjay Dongol |
| **Country** | <img src="https://flagcdn.com/w40/np.png" width="22" height="26" alt="Flag of Nepal"> 🇳🇵 Nepal |
| **Publisher** | Manjay Dongol |
| **GitHub / source** | <https://github.com/manjayofficial01-ui/AiPDF> |
| **Web app** | <https://aipdf-editor-swart.vercel.app> |
| **Licence** | **MITNC-1.0 Licence** — see [LICENSE](LICENSE) (also `resources/LICENSE.txt` in the installed app) |
| **Copyright** | Copyright (c) 2026 Manjay Dongol |

These details are written into the Windows executable's version resource
(`CompanyName`, `LegalCopyright`, `LegalTrademarks`), into the installer, and
into **Help ▸ About / License & attribution** inside the app, so security
software can identify the publisher and licence of the binary without
guessing. `resources/NOTICE.txt` ships the same summary next to the app.

---

## Features

Mapped from the capabilities that define the category leaders:

| Capability | What AiPDF does | Inspired by |
| --- | --- | --- |
| **View** | Fast pdf.js rendering, lazy page loading, text‑layer selection, thumbnails, bookmarks/outline, continuous, single‑page, facing and cover layouts, fit‑width/fit‑page, zoom, dark mode, **measurement rulers with draggable guides** — pull a guide straight out of a ruler (Photoshop‑style), it snaps to page edges/centre/other guides, moves by dragging and deletes by dragging back onto the ruler or double‑clicking (View ▸ Clear Guides). **Full layer panel**: add a layer, show or hide any layer, rename it, delete it, and pick the **active layer** — new annotations, text boxes, Direct Editor text and pasted native images are placed on it, and the properties panel can move a selection to another layer. Every layer is written into the saved file as a real optional‑content group (OCG), so Acrobat and every other reader sees the same layers, names and visibility. | All leaders |
| **Shell integration** | **Real first‑page thumbnails in Explorer and on the desktop**: every `.pdf` shows page 1 of the actual document with the small AiPDF badge on a white plate at the bottom‑right — Acrobat‑style — instead of the static app icon. A tiny per‑user COM shell extension (`vendor/thumbnail/AiPdfThumbnailProvider.dll`) drives the app's own headless pdf.js renderer with a 15 s watchdog, so a broken PDF can never hang Explorer; the badge appears from medium icon sizes up, tiny icons stay clean page renders. Works regardless of which app owns the “Open with” default, registers without elevation, and uninstalls cleanly (see [Shell thumbnail provider](docs/SHELL-THUMBNAIL-PROVIDER.md)). Inside the app, the **Start page** and the empty‑workspace **Recent documents** list also show real first‑page previews rendered by `thumbnails.js` and cached locally by path/size/mtime — this works in the web edition too. | Acrobat / Foxit |
| **Comment** | Highlight, underline, strike‑through, squiggly, sticky notes, shapes (rect/round‑rect/ellipse/line/arrow/polygon/polyline/cloud), free‑ink, brush, highlighter, area highlight, text boxes & callouts, stamps, signatures, images, measurement, format painter and eyedropper. **Real PDF annotations** are written with appearance streams so they render in any reader. | Acrobat / Foxit |
| **Edit** | **Direct Editor** — Acrobat‑style in‑place text editing with a full Format panel (font, size, colour, bold/italic/underline, align incl. justify, line & character spacing, horizontal scaling). The font dropdown lists the **fonts installed on your machine** (grouped under *Local fonts*) alongside the standard families — picking one registers it so it embeds on save. **Tables are recognised** (ruled *and* borderless) so an edit inside a table is scoped to its **cell**, not the whole row — and the same cell scoping now works on **recognised scans**: OCR lines are cut at table‑rule glyphs ("|" read by Tesseract) and word gutters, the grid is rebuilt from the recurring boundaries (header bands that sit at wrapped‑line pitch are absorbed), and each cell becomes an independent block. With an AI key, recognition goes further: the vision model returns the table as **explicit per‑cell entries** (the structure‑aware idea from a proven PDF→Word flow), so cells arrive pre‑separated. The Direct Editor panel also offers **Select area**: drag a rectangle on the page and only the text inside it becomes editable — on scans, recognition runs for that region first. When the text is detected the editor **asks for the text first**, prefilled, before anything is replaced. On save the original run is **removed from the file** and the replacement is written as ordinary page text (see [Object-owned editing](#object-owned-editing--remove-dont-cover)); the block can be **dragged anywhere** on the page, merged into a paragraph, or threaded across frames and pages. **Edit Object** - pick an object already drawn on the page and move, resize, rotate, flip, fade, crop, replace or delete it. Objects are read from the file rather than guessed from pixels, so a page that looks flat still yields its separate objects - including a logo drawn inside a Form XObject, which is copied before it is edited so a form shared with other pages is left alone. A click picks the object painted on top; Alt+click steps down to the one underneath. A drag that encloses an object selects it whole, while a drag **inside** an image is **Area Direct Edit**: only the picture in the box is selected and white margins are trimmed off. *New layer* lifts that selection into its own real PDF layer with the white background removed, leaving a white fill in its place; *Keep area* crops the placement instead. A box over blank paper selects nothing. A plain click on a scan flood‑fills the ink under the press for an ink‑tight area selection; lifted layers stay editable and carry their white backing with them; and **copy / cut / paste keeps images native** — the original XObject is reused on the active layer, never rasterised or flattened, and the Select tool can drag the pasted placement. Plus redaction, headers/footers, watermarks, Bates numbering, page background. | Acrobat Pro / Nitro |
| **Organize** | Insert/delete/rotate/extract/reorder/duplicate/replace/reverse/crop pages, merge documents, split (incl. by bookmarks or blank pages), insert blank pages or pages from another PDF, and **Auto Bookmarks from headings**. | PDFelement / Nitro |
| **Forms** | Read & fill existing AcroForm fields, create new text/checkbox/radio/dropdown/signature fields, export values to JSON/CSV, import data, reset. | Acrobat / PDF‑XChange |
| **Protect** | **AES‑256 encryption** (user/owner passwords), granular permissions (print/copy/modify/annotate/fill), manual redaction marks + apply/sanitize, and remove security. **Redaction is verified, not assumed**: the text under every mark is captured before anything changes, the bytes a save is about to write are reopened with pdf.js, and each marked string is searched for. A black box over live text fails that check and says so — with one click to convert those pages to images and re‑check. Applying redactions also stops writing the finding's description into the file's annotation comments, which used to leak the category (and the AI's reason) into a "sanitized" document. | Acrobat / Nitro |
| **Save reliability** | A save never truncates your file and then fills it. The bytes land in a sibling temp file, are flushed to the device, and only then swap in with an atomic rename, so an interrupted save leaves the **previous document whole** instead of a short, unreadable file. The revision before this one is kept as `<name>.pdf.bak` (one copy, replaced each save; a setting if you do not want it) and **File ▸ Restore Previous Version…** swaps back — the swap is two‑phase, so restoring is itself undoable. A file that carries an **applied digital signature** is announced in the status bar and the save asks before rebuilding the bytes the signature covers, because a broken signature still renders: nothing looks wrong, every validator disagrees. | — |
| **Trust Preview** | Before changed bytes are written, AiPDF renders the original and candidate PDFs, compares text and pixels, highlights changed regions, and checks them against expected edit areas. Unexplained visual changes block the save unless the user explicitly overrides the warning. | Acrobat / Word |
| **AI assistant (v2.32)** | Ask questions about the open document and get an answer that **cites the exact passage it used**. Every authorised page is indexed into a **coverage ledger**; the extracted passages become **evidence records with application‑issued IDs**; a **query planner** classifies the question; **hybrid retrieval** (BM25 + term coverage + structure, fused with Reciprocal Rank Fusion) selects the evidence; and a **verification layer** checks every citation — existence, revision, claim support, verbatim quotation, unverified numbers — before the answer appears. "List every …" runs a **coverage‑aware scan** with deterministic counts instead of a top‑K slice; arithmetic is computed by a **deterministic service**, not the model; the panel shows the **real coverage** and names the pages it could not read. Scope selector (document / current page / selection), document‑only mode, suggested questions and quick actions (**both dismissible — they start hidden and the sparkle button in the header brings them back**), streaming answers, inline source chips, copy / regenerate / export / sources / feedback, new conversation and clear history, and a resizable panel. See [AI Assistant (v2.32)](#ai-assistant-v232--the-panel-that-cites-what-it-used). | Acrobat AI Assistant |
| **Verified AI editing** | The agent stops proposing and waits. Read‑only inspection → a typed edit plan → every operation resolved against the real document → **a preview card with the before/after text** → you approve → the deterministic writers apply it → the candidate file is rebuilt, reopened and searched to confirm each change. See [Verified AI editing](#verified-ai-editing--the-plan-comes-first). | blueprint‑grade, none shipped |
| **AI Skills (v2.30)** | A local, named prompt library: four built‑ins (Executive brief, Key clauses, Stakeholder questions, What changed on this page) plus your own skills with a name, one‑line hint, scope (current page / whole document / all open documents / selection) and a prompt with `{{title}}`, `{{page}}`, `{{pages}}`, `{{selection}}`, `{{author}}`, `{{date}}` placeholders. Stored in local settings, one click from the AI dock chip, AI menu and command palette, and routed through the normal consent + citation pipeline. See [AI Skills](#ai-skills--reusable-prompt-library). | Foxit Skills |
| **Auto Bookmarks (v2.30)** | Offline heading detection turns the document's own typography into a real PDF outline: lines merged by baseline, headings ranked by distinct font size (up to three levels), footers/numeric lines rejected, and genuine `/Outlines` destinations written into the saved file so they survive Save and appear in every reader. See [Auto Bookmarks](#auto-bookmarks--a-real-outline-written-into-the-file). | Foxit AI Bookmark |
| **Hot Folder (v2.30)** | Watch user‑chosen folders and process every new PDF unattended with a saved Batch Workbench recipe — pause/resume/remove, recent‑activity history, non‑overwriting `-processed` output names, output‑loop guard, grant‑checked directories, entirely local. See [Hot Folder](#hot-folder--unattended-batch-automation). | ABBYY Hot Folder / PDF‑XChange |
| **PDF → Word (AI) & Convert** | **Convert ▸ Word (AI)…** reads each page with the configured vision model (native single‑page PDF for Gemini, 200/240‑DPI raster otherwise), gets semantic HTML per page (headings, lists, tables, `colspan` preserved) and packs a genuine OOXML `.docx` with the in‑house ZIP writer — Standard and OCR modes, page‑range picker, live progress. Also **HTML, RTF, EPUB, Markdown, plain text, PNG/JPEG images** exports and **Images → PDF**. See [PDF → Word (AI) and other conversions](#pdf--word-ai-and-other-conversions). | Acrobat Export PDF |
| **AI Smart Redact** | One‑click scan of the current page or the whole document for sensitive data — emails, phones, SSNs/national IDs, credit cards (Luhn‑validated), IBANs, IPs, dates of birth, labelled ID numbers, street addresses and person names. A review checklist (all/none, per‑item) creates redaction marks over every located hit; "Mark + Apply & Sanitize" finishes the job in one step. Runs offline with pattern matching alone; with an AI key it also catches names, addresses and contextual data. | Foxit Smart Redact / Redactable |
| **AI Contract Review** | Detects whether a document is an agreement, then reports parties, key terms (term, payment, renewal, termination, liability, governing law…), **risk flags** by severity (auto‑renewal, uncapped liability, unilateral clauses…), and "before you sign" action items — every finding cited with a clickable page jump. | Acrobat AI Contract Intelligence |
| **AI Document Outline** | Builds a hierarchical outline of the document with page references; every entry jumps to its page. | UPDF mind map |
| **Read aloud (TTS)** | Speaks your document from a floating player — **play/pause, stop, 0.5–2× speed and a live page indicator**. The local system voice works offline with no key; bring your own key for **ElevenLabs, Fish Audio, Mistral (Voxtral) or Google Gemini TTS** (or any OpenAI‑compatible `/audio/speech` endpoint). Selecting a provider auto‑fills its official base URL, **voices are fetched live with your key** ("Fetch voices"), and **Test voice** speaks a sample before you commit. Pages are split at sentence boundaries and read on with optional auto‑advance. | Acrobat Read Aloud / cloud TTS |
| **Assurance & trust (v2.25+)** | Offline **document forensics** (embedded JavaScript, incremental‑update history that can survive a redaction, print‑vs‑screen mismatches), a **PDF/UA + WCAG accessibility checker**, a **Trust Center** with a local egress ledger, and a **Version Timeline** (IndexedDB checkpoints with restore/export). Rebuild/sanitize repairs only change the open document's bytes — nothing reaches disk until you Save. | Foxit Action Inspector / Adobe Auto‑Tag |
| **Appearance (v2.31)** | Nine colour palettes (Slate Indigo, Ocean Teal, Forest Emerald, Amber Ember, Rose Quartz, Violet Ink, Graphite, Aurora, High Contrast), each with light/dark variants. The gallery previews real painted colours, the status‑bar chip names the active palette, and `View ▸ Colour Theme` mirrors the choice in the native menu. **One token source:** `app.css` keeps the type/weight/leading/space/radius/control scales, `premium.css` owns every colour, elevation, focus and overlay token for light, dark, the nine skins and High Contrast — with zero raw colour declarations in component CSS. Every ribbon tool is **icon‑only** (36×32 box, hover/focus tooltip, one 18×18 optical keyline and one 1.75 stroke weight across 111 icons), the ribbon scrolls horizontally instead of squashing groups at narrow widths, and app surfaces use sentence case and UK spelling. Focus mode and high contrast are persistent. | — |
| **Full native Tools menu (v2.26+)** | A top‑level `&Tools` menu exposes the complete 36‑tool catalogue, grouped Select & navigate / Text & markup / Draw & shapes / Edit & measure. Every ribbon tool has a native menu item and a dispatch case; `test:appearance` fails if either is missing. | — |

---

## Release highlights — v2.27 → v2.32.0

The current release is **v2.32.0**. Everything below was verified against the
source tree and a fresh installer rather than assumed:

- **v2.32.0 — the AI Assistant panel, rebuilt on document intelligence.** The
  panel now runs a real pipeline instead of concatenating the first 40 pages:
  every authorised page is indexed into a **coverage ledger**, the extracted
  passages become **evidence records with application‑issued IDs**, a **query
  planner** classifies the question (fact / exhaustive / summary / comparison /
  numerical / visual / follow‑up), **hybrid retrieval** (BM25 + term coverage +
  structure, fused with Reciprocal Rank Fusion) selects the evidence, and a
  **verification layer** checks every citation — existence, revision, claim
  support, verbatim quotation and unverified numbers — before the answer is
  shown. "List every …" runs a coverage‑aware scan with deterministic
  occurrence counts instead of a top‑K slice, arithmetic is computed by a
  deterministic service rather than the model, and the panel shows the real
  coverage of the document and names the pages it could not read. Gate:
  `test:aipanel` (33 checks). See
  [AI Assistant (v2.32)](#ai-assistant-v232--the-panel-that-cites-what-it-used).
- **v2.31.3 — native image clipboard.** Copy, cut and paste an image selected
  with **Edit object** and it stays a native PDF image object: the original
  image XObject reference is reused (never rasterised, never flattened), a
  fresh `Do` is added on the active layer as `/OC /AiPasteMC… BDC…EMC`, and the
  Select tool can drag the pasted placement like any other object. Gate:
  `test:imageclip`.
- **v2.31.2 — smarter object editing.** A plain click on a full‑page image or
  scan flood‑fills the connected non‑white ink around the press to select an
  ink‑tight area for Area Direct Edit (paper click clears, ≥98% coverage
  selects the whole object, Alt+click cycles objects). Lifted `AiAreaN` layers
  carry their white backing via `/AiAreaCoverN` so it moves and deletes with
  the layer, and a big selected image no longer swallows presses on a smaller
  object underneath. Gate: `test:layerreselect`, `test:flatobject`.
- **v2.31.1 — one optical icon size.** Every one of the 111 SVG icons is
  fitted to the same 18×18 keyline box with a single 1.75 stroke weight, and
  every ribbon tool is a 36×32 icon‑only box with a 4 px gap — a stale
  `ribbonLabels=auto` setting can no longer turn a group into 62×54 tiles.
  Gate: `test:toolbar`, `test:appearance`.
- **v2.31.0 — one token source.** `app.css` keeps scales only and
  `premium.css` owns every colour, elevation, focus and overlay token for
  light, dark, the nine skins and High Contrast; the legacy theme files are
  gone, raw colour declarations are zero, and the audit fixes (sentence case,
  UK spelling, SVG sun/moon, no glyph prefixes) shipped with new
  `test:appearance` guards.
- **v2.30.0 — competitive‑gap upgrade.** **AI Skills**, **Auto Bookmarks** and
  **Hot Folder** (see [AI Skills](#ai-skills--reusable-prompt-library),
  [Auto Bookmarks](#auto-bookmarks--a-real-outline-written-into-the-file) and
  [Hot Folder](#hot-folder--unattended-batch-automation)) plus the icon‑only
  ribbon, hover/focus tooltips and the resize fix that made the ribbon scroll
  instead of squashing groups. Gates: `test:cap-core`, `test:capabilities`,
  `test:toolbar`.
- **v2.27–v2.29 — Anna App edition and release safeguards.** A separate Anna
  host adapter (gated by `window.AIPDF_ANNA`) lets the same editor run inside
  the Anna App runtime with a hosted model; the desktop app's AI provider setup
  is unchanged. Save truth was tightened: an edit that falls back to a cover
  wash now writes its replacement, a second save no longer re‑applies
  rotation/crops/stamps, and `auditBeforeWrite()` blocks a save when the build
  emitted a cover‑fallback, overset or empty write instead of reporting
  "Saved". Gates: `test:save-truth`, `test:trust-preview`, `test:anna-e2e`.

From the **v2.26** cycle: the Automate pipeline's eight steps all execute in a
single `buildPdf()` pass, every CDP suite runs in its own `os.tmpdir()`
profile, and `test:icon` / `test:asar` verify the packaged build itself (the
newest `dist-buildN`, every archive entry byte‑for‑byte against source).

---

## Architecture

```
AiPDF Editor/
├── src/main/            Electron main process
│   ├── main.js          window, native menu, IPC handlers, headless test modes
│   ├── menu.js          native application menu (File · Edit · View · … · Help)
│   ├── server.js        localhost static server (renderer + pdf.js/pdf-lib assets over HTTP)
│   ├── preload.js       contextBridge → window.api
│   ├── safewrite.js     atomic temp-file save + .bak previous version
│   ├── secure-settings.js  OS-encrypted AI/TTS credentials (safeStorage)
│   ├── fontindex.js     installed system-font index
│   └── thumbnail-worker.cjs  headless page-1 renderer for shell thumbnails
├── src/renderer/        Browser UI (native ES modules, no bundler)
│   ├── index.html
│   ├── css/app.css      design scales only — type, weight, leading, space, radius, controls
│   ├── css/premium.css  every colour/elevation/focus/overlay token + components (loaded last)
│   └── js/              app, viewer, tools, annots, pdfwrite, textedit/story/textblocks,
│                        image-edit/image-pdf, pages, forms, ai/agent/editplan/contract,
│                        skills, bookmarks, hotfolder, batch-core/batch, pdf2word, ocr,
│                        tts, forensics, assurance, timeline, premium, icons, web-shim, …
├── api/                 Vercel same-origin relay (proxy + signed relay token policy)
├── scripts/             vendor check, fixtures, screenshots + headless tests
├── vendor/              Tesseract language data + shell thumbnail provider
└── screenshots/         README screenshots (regenerate with scripts/readme-shot.mjs)
```

**Why a local HTTP server?** The renderer is served over `http://127.0.0.1`
instead of `file://` so that native ES modules, `import.meta`, and the pdf.js
Web Worker all behave exactly like they do on the web — no CORS / opaque‑origin
surprises and no bundler step required.

**PDF engine**
- Rendering, text, outline, and annotation *reading*: **pdf.js** (`pdfjs-dist`).
- Annotation/appearance writing, text edits, encryption, page operations,
  forms, outlines: **`@cantoo/pdf-lib`** (a maintained fork of pdf-lib that adds
  AES‑256/RC4 encryption, which stock pdf-lib lacks).
- The OOXML `.docx` writer for PDF → Word and the EPUB container use the
  in‑house store‑only ZIP writer (`zip.js`); no extra dependency.

The unified annotation model is stored in **PDF‑space coordinates**; an SVG
overlay is rendered on screen with affine transforms and converted back to PDF
space when the document is saved, so what you see is exactly what gets written.

**Security model**
- The renderer is sandboxed (Electron default), context‑isolated, and the only
  bridge to Node is `preload.js` → `window.api`.
- The window can never navigate away from the app's own origin
  (`will-navigate` guard), so the bridge cannot be carried to another page;
  external links open in the OS browser only.
- File access is **grant‑based**: `fs:read`/`fs:write` only accept paths that
  came from a user gesture the main process saw — an open/save dialog, the
  command line or "open with", a recent‑list entry, a drag & drop, a Hot
  Folder chosen through the folder picker, or the app's own font/userData
  directories. A compromised renderer cannot silently read or write arbitrary
  locations. (Headless test/debug sessions `--remote-debugging-port`,
  `--*-test` bypass this: CDP already owns the renderer there.)
- The strict CSP allows only same‑origin scripts (no inline script, no other
  localhost ports); WASM compilation is allowed for pdf.js/Tesseract.
- The AI / Read‑Aloud proxy only fetches http(s) endpoints the user
  configured, and reads every response through a size cap (5–32 MB) so a
  hostile endpoint cannot exhaust memory.
- Desktop AI keys, AI custom-header values, and TTS provider keys are sealed
  with Electron `safeStorage` (OS‑backed encryption) before writing settings.
  Legacy plaintext credentials migrate on first load. If OS encryption is
  unavailable or fails, secrets are omitted rather than written in plaintext.
  Web credentials are memory‑only and are never written to localStorage.

---

## Object-owned editing — remove, don't cover

The **Direct Editor** (the "Edit Text" tool, renamed to match Acrobat's Edit PDF
model) is built on an **object-owned, story-based** engine. Three things are kept
separate, and that separation is what the whole design rests on:

```
ORIGINAL PDF   →   AUTHORING MODEL   →   LAYOUT MODEL   →   PDF WRITER
source objects,    stories, styled      wrapping,          remove owned sources,
text, fonts,       runs, confirmed      baselines,         insert replacements,
geometry,          source ownership,    placements,        regenerate, save
transforms         ordered frames       logical ranges,    candidate, reopen
                                        overset status
```

**1. Ownership is explicit.** Grouping a page's text produces *proposals*, each
carrying the source objects it would own. Nothing is owned until a commit records
it (`sourceRefs`). The writer may remove the owned sources and only those — so a
rect that merely grazes a neighbouring line cannot take it with it.

**2. A save removes, it does not cover.** On export the writer **deletes the owned
source operators** and inserts the replacement, so search, copy‑paste and a
screen reader in any reader agree with what is on screen. A white cover is *not*
a deletion: a screenshot looks right while the old, searchable words remain
extractable underneath. `scripts/truthful-save-test.mjs` proves the difference
with an independent extractor (pdf.js) — and asserts that a cover *would* fail
the same check.

A wash is now only a **fallback**, used when removal is genuinely impossible:
a recognised scan (the original is ink in an image) or text inside a shared
**Form XObject** (editing it in place would corrupt pages the user never opened).
The fallback is recorded on the edit as `removal: 'cover'`, never silent.

> This is still **not secure redaction.** A removed visible object does not prove
> every copy in attachments, metadata or unused resources is gone — use the
> Redact tool with Sanitize for confidentiality.

**3. Stories can thread frames.** An edit may carry an **ordered chain of
destination frames**, possibly on different pages. Text composes into frame 1 and
continues from the exact logical position into frame 2 — the frames are never
merged into one rectangle, because the area between them may hold an image or
another column. Anything that does not fit the last frame is **overset**:
reported, marked on the page, and never silently clipped.

A committed block is a free object:

- **Drag it anywhere** with the Select tool (or the Edit Text tool).
- **Double‑click it** (wherever it now sits) to type into it again — re‑editing
  keeps the dragged position instead of teleporting the block home.
- **Delete** (`Del`) restores the original: export always reconstructs from the
  original bytes, so removal is never cumulative and undo is exact.
- Move → save → move → save cannot leave ghost copies: every export rebuilds
  from the **original** bytes, so a previous replacement is never an input to
  the next one. Each drag also records the box it started from (last 8) so the
  app never offers your own past output back as an editable source block.

The text‑block panel exposes the three explicit actions the design calls for —
**Edit text** (a line), **Make paragraph with next block** (with an explicit
join: space / line break / nothing), and **Continue on next page** (link frames) —
plus a live composition readout of placed vs. overset characters.

**4. Tables are recognised, so a cell edit stays inside its cell.** Clicking text
inside a table edits the **cell**, not the block of text that happens to sit
there. Two detectors run and the more reliable one wins:

- **Ruled tables** are rebuilt from the page's own strokes (`source: 'rules'`),
  walked from the content stream with the same CTM tracking the excise path uses.
  A ruled table recovers **empty cells** too — exactly where you want to type.
- **Borderless tables** are inferred from text geometry (`source: 'text'`): rows
  from shared baselines, columns from gutters that **recur across rows**.

**One block per cell — even when the file says otherwise.** A producer may lay a
whole table row out inside a single text run, positioning each cell with `Td` and
gaps under 1.5em. Text grouping then sees one block per row, and clicking any cell
edited the entire row. The grid is authoritative, so blocks inside a table are
rebuilt from their own text items **per cell**: one block per cell, empty cells
stay empty, and ownership stops at the cell boundary — so editing one cell can no
longer take its neighbour with it.

It is deliberately conservative — two‑column prose, a single row, a caption and a
plain page border are all rejected, because a false table would silently scope an
edit to a rectangle that means nothing. The on‑page overlay labels each grid
(`Table 1 · R2C2 of 3×3`), and a cell too small for the replacement is reported as
**overset** rather than clipped. On save the cell's own text is excised and every
neighbouring cell survives — see `scripts/table-cell-test.mjs` (32 checks), which
asserts the saved file has the replacement, no `B2`, and `A1…C3`, `X1…Y2` intact.

**5. It asks for the text before replacing it.** When the text *is* detected there
is something concrete to confirm, so the editor shows it first — selected, and
labelled with where it came from (`Detected text on page 1, Table 1 · R2C2 of
3×3`) — and applies on Enter (Ctrl+Enter for multi‑line text). Cancelling leaves
the document completely untouched: no editor, no edit record. A block with no
detected text, and an edit you have already authored, go straight to the editor.

Verified by `scripts/story-test.mjs` (the authoring + layout model, 42 checks),
`scripts/truthful-save-test.mjs` (removal vs. covering, 14 checks),
`scripts/reflow-test.mjs` (the content‑stream primitive) and the `--parity-test`
suite (edit → save → reopen → the original is **gone**, the replacement is
present as real text, neighbouring text survives).

### Select & Hand — always available

Like Acrobat and Foxit, **Select** and **Hand** are never buried in a tool group.
They are reachable from four places at once: the **Edit menu** (`Edit ▸ Select Tool`
/ `Hand Tool`), the ribbon's Tools group, a persistent Select/Hand pair in the
**status bar** that works from every ribbon tab, and the keyboard.

- **Select** (`V`) selects objects and text.
- **Hand** pans the page. Even without switching to it, **hold `Space`** to
  grab‑pan from *any* tool — the page scrolls while your current tool stays armed.
  (A quick `Space` tap still pages forward, as before.)

The menu entries carry **no single‑letter accelerator** on purpose: the renderer
keymap owns bare letters (`V` = Select, `H` = Highlight), and a native accelerator
fires even while a text field has focus — it would steal the keystroke from the
find bar. `scripts/menu-test.mjs` fails the build if a bare‑letter accelerator is
ever added.

### Edits go to the object you actually selected

The properties panel always describes **the object that is selected right now**.
Switching tools drops the previous selection, so arming the Direct Editor (or any
drawing tool) shows that tool's own panel instead of the object you were editing a
moment ago — and a colour, font‑size, border or fill change lands on the current
selection, never on the previous one. While a Direct Editor session is open its
**Format** panel takes the panel over, so the controls act on the text you are
editing.

### Edit object — native images, area edits and the image clipboard

The **Edit object** tool (ribbon: **Edit ▸ Objects**, Tools menu, `tool:editImage`)
picks what is actually drawn on the page — objects are read from the file's
content stream and resources, not guessed from pixels — and lets you move,
resize, rotate, flip, fade, crop, replace or delete them.

- **A click picks the top‑most object** under the pointer; **Alt+click** cycles
  through stacked objects, and a marquee that encloses an object selects it
  whole.
- **Drag inside an image = Area Direct Edit.** Only the picture in the box is
  selected and white margins are trimmed. *New layer* lifts the selection into
  its own real PDF layer (an OCG) with the white background removed; the white
  backing is tagged `/AiAreaCoverN BMC…EMC` in the page stream so it moves and
  deletes with the layer — no white holes left behind. *Keep area* crops the
  placement instead.
- **Click‑to‑detect on scans.** A plain click on a full‑page image flood‑fills
  the connected non‑white ink around the press (2.5 px/pt, 4M‑pixel cap) and
  selects that ink‑tight region for Area Direct Edit; clicking paper clears,
  ≥98% coverage selects the whole object, and Alt+click still reaches the
  page image.
- **Lifted layers stay editable.** A selected large image's box hit‑tests the
  objects under the pointer first, so pressing a smaller lifted layer switches
  to it instead of swallowing the drag.
- **Native copy / cut / paste.** Copied images stay native: paste reuses the
  original image XObject reference in the page's `/XObject` resources, adds a
  fresh `Do` wrapped in `/OC /AiPasteMC… BDC…EMC` for the active layer, and
  never rasterises or flattens. The Select tool drags the pasted placement as
  a model‑only proxy; on save it is written once, as a real image. After a
  real save/reopen the placement remains a native image object (still
  selectable with Edit object), consistent with every other native image.

Gates: `npm run test:objects`, `test:image`, `test:imagemarquee`,
`test:flatobject`, `test:layerreselect` and `test:imageclip` (19 checks:
native copy, layer paste, shared XObject ref, Select move, cut, re‑paste,
proxy re‑copy, save/reload persistence).

---

## Opening

The app **boots straight into the editor workspace** — ribbon, tabs, sidebars and
status bar are live from the first frame, with a compact empty‑workspace card on
the canvas offering *Open a PDF* / *Create blank PDF* / *Images → PDF*. There is no
landing page in the way; the full Welcome/Recent screen is still available from
**Help ▸ Start page** (`Ctrl+Alt+H`).

---

## Menu structure

The menu bar follows the de‑facto PDF editor standard used by Acrobat, Foxit,
Nitro and PDF‑XChange, and mirrors the ribbon modes so the two never disagree:

```
File · Edit · View · Comment · Tools · Edit PDF · Organize · Protect · Documents · Assurance · Convert · Forms · AI · Window · Help
```

- **File** — New, Open, Recent, Save / Save As / Save a Copy, Restore Previous
  Version, Create from Images, **Export ▸** (Text, Pages as Images, Comments),
  Print, Document Properties, Close, Exit.
- **Edit** — Undo/Redo, Cut/Copy/Paste, Select All, Select/Hand tool, Find,
  Preferences.
- **View** — Zoom (In/Out, Actual Size, Fit Page, Fit Width, Reset), page
  layout (Single/Continuous/Facing/Cover), grid, reverse view, rotate, dark
  mode, **Colour Theme** (nine palettes + gallery), rulers/clear guides,
  presentation, focus mode, high contrast, **Read This Page Aloud**, panels.
- **Comment** — annotation & markup tools (Highlight…Redact, Stamp, Signature,
  drawing, measure, format painter, eyedropper).
- **Tools** — the complete 36‑tool catalogue grouped Select & navigate / Text &
  markup / Draw & shapes / Edit & measure.
- **Edit PDF** — Direct Editor, Whiteout, Add/Remove Link, Find & Replace, OCR
  (current page / all scanned), Document Fonts, Watermark, Header & Footer,
  Bates numbering.
- **Organize** — page management (Insert, Extract, Delete, Rotate, Duplicate,
  Replace, Reverse, Crop, Merge, Split, Split by bookmarks / blank pages) and
  **Auto Bookmarks from Headings**.
- **Protect** — AI Smart Redact, encrypt with password, apply & sanitize
  redactions, unlock form fields, sanitize document.
- **Documents** — 20+ batch document tools, **Automate (Pipeline)** and
  **Hot Folder** (see below).
- **Assurance** — Security Inspector, Accessibility Checker, Flatten &
  Sanitize, safe accessibility fixes, Version Timeline, Trust Centre, panels.
- **Convert** — PDF to Word (AI), HTML, RTF, EPUB, Markdown, plain text,
  images; Images → PDF.
- **Forms** — add text/checkbox/radio/dropdown/signature fields, import/export
  data, reset.
- **AI** — Ask AI, Verified Edit Plan, AI Agent, Summarize, Summarize All,
  Extract Structured Data, Translate, Rewrite Selection, Proofread, Contract
  Review, Document Outline, **My AI Skills**, Configure.
- **Window** and **Help** — Start page, Keyboard Shortcuts, About, License &
  attribution, Make AiPDF your default PDF app.

Standard accelerators are used throughout: `Ctrl+N/O/S/P/W`, `Ctrl+Shift+S`,
`Ctrl+Z` / `Ctrl+Shift+Z`, `Ctrl+F`, `Ctrl+D` (Document Properties),
`Ctrl+0/1` (fit page/width), `Ctrl+,` for Preferences, `Ctrl+K` for the command
palette, `Ctrl+Alt+E` for the verified edit plan, `Ctrl+Alt+A` for the AI
agent. Single‑key tool shortcuts (`V H U S Q N C T R O L A P E K I X`)
match Acrobat/Foxit muscle memory.

## Running

> Beginners: follow [INSTALL.md](INSTALL.md) instead — it explains Node.js,
> the ZIP download and the one-double-click launcher without assuming any
> programming knowledge.

```bash
npm install        # one-time setup of the dependencies
npm start          # production‑like launch
npm run dev        # launch with DevTools + verbose console
```

### Launch flags

No flags are needed for normal use — `npm start` just works.

```bash
npm start              # normal launch — no flags needed
npm start -- --gpu     # opt into hardware acceleration (default is software)
npm start -- --no-sandbox   # run without the Chromium sandbox
npm start -- --trace   # write startup milestones to .smoke/launch-trace.txt
```

> **Startup robustness (two real failure modes, both fixed).**
> 1. *App never opened at all:* on some Windows hosts/VMs the sandboxed GPU
>    process dies with an access violation and Chromium aborts the whole app
>    ("GPU process isn't usable. Goodbye."). AiPDF disables **only** the GPU
>    sandbox at startup, keeping the renderer sandbox intact.
> 2. *App ran but no window appeared:* the window used to be revealed solely on
>    `ready-to-show`, which waits for the compositor's first paint. When the GPU
>    process stalls that event never fires, leaving the window hidden forever.
>    The window is now revealed via `ready-to-show` (fast path) with guaranteed
>    fallbacks on `did-finish-load` and a hard timeout.
>
> Because pdf.js draws through canvas 2D (CPU) anyway, AiPDF defaults to
> software rendering — use `--gpu` if you prefer hardware acceleration.

> When developing, never launch with `ELECTRON_RUN_AS_NODE=1` set — that makes
> `require('electron')` return the Node binding instead of the app API and breaks
> IPC. The launch commands above strip it automatically.

---

## Building a Windows installer

```bash
npm run dist        # electron-builder --win  →  AiPDF-Editor-<version>-setup.exe
```

The `build` block in `package.json` produces a per‑machine NSIS installer with
a choose‑install‑directory prompt and a desktop shortcut. `node_modules` is
automatically pruned of dev dependencies.

---

## AI assistant setup (bring‑your‑own‑key)

Open **AI ▸ Configure** (or the AI chip in the title bar). The provider layer is
fully **OpenAI‑compatible** and standard:

| Setting | What it does |
| --- | --- |
| **Base URL** | Any OpenAI‑compatible endpoint, e.g. `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, `https://api.groq.com/openai/v1`, `http://localhost:11434/v1`. `/chat/completions` and `/models` are appended automatically. |
| **API key** | Sent per the **Send key as** scheme below. Desktop keys are OS-encrypted; web keys stay in memory for the current tab. |
| **Model** | Free text **or** pick from a fetched list. |
| **Fetch models** | Calls `GET /models` on the endpoint and fills the model dropdown — works with OpenAI, Gemini, Groq, Together, OpenRouter, DeepSeek, Ollama, LM Studio, … |
| **Send key as** | `Authorization: Bearer` (OpenAI and most providers), `x-goog-api-key` (Google Gemini), `x-api-key`, `api-key` (Azure OpenAI), a **custom header name**, or **None** for local servers. |
| **Custom headers** | Arbitrary name/value headers sent with every request (e.g. OpenRouter `HTTP-Referer` / `X-Title`). Rows can be enabled/disabled individually. |
| **Smart Context** | Ranks every page by relevance to your question and sends only the best‑matching pages (plus the current page) within the character budget, instead of a flat prefix. Toggle in the settings dialog or the dock chip. |
| **Context budget / Max pages / Temperature** | Bounds on how much document text is sent and how creative the model is. |
| **Test connection** | Sends a one‑line round trip so you can confirm the URL, key and headers before asking a real question. |
| **Detect local AI** | Finds Ollama or LM Studio on this computer, selects an available model, and applies a no-key local profile in one click. |

Presets are provided for **OpenAI, Google Gemini (native API), OpenRouter, Groq,
Together AI, DeepSeek, Mistral, Ollama (local)** and **LM Studio (local)**, plus
a generic **Custom (OpenAI‑compatible)** entry. The **Google Gemini** preset
speaks the native Generative Language API (`generateContent`,
`x-goog-api-key`, Gemini tool calling and vision) — everything else uses the
OpenAI‑compatible surface. Requests are proxied through the **main process**
(not the renderer), so there are no browser CORS restrictions and custom
headers are honoured for any endpoint. The assistant sends only the text of the
pages you ask about to the endpoint you configure; citations in the reply
(`[p.3]`) are clickable and scroll to + flash the matching snippet.

---

## AI Agent mode (the AI edits the PDF for you)

Toggle **Ask ⇄ Agent** at the bottom of the AI dock (or **AI ▸ AI Agent — Edit
this PDF…**, `Ctrl+Alt+A`). In Agent mode the model stops merely answering and
becomes a tool‑using bot that **reads, searches, OCRs and edits the open
document directly**, planning and calling tools until the task is done. With
Settings ▸ *Agent proposes an edit plan first* left on (the default) this entry
point runs the [verified plan pipeline](#verified-ai-editing--the-plan-comes-first)
instead, and **AI ▸ Verified Edit Plan…** (`Ctrl+Alt+E`) is the same pipeline
started from a prompt.

| Tool | What it does |
| --- | --- |
| `list_pages` | Page count, page sizes in pt, which pages are scans |
| `read_page` / `search_document` | Read a page's text layer / find pages containing a term |
| `ocr_page` | OCR a scanned page with the configured engine (AI vision or Tesseract) |
| `view_page` | Look at a page as an image with the model's vision |
| `add_text` / `add_textbox` / `add_note` | Write new text at a position, boxed text, sticky notes |
| `replace_text` | Find exact text on a page and replace it (white‑out + redraw) |
| `add_highlight` / `add_shape` / `add_redaction` | Highlight by search term, draw shapes, mark redactions |
| `rotate_pages` / `delete_pages` / `insert_blank_page` | Organize pages |
| `set_metadata` | Title / author / subject / keywords |
| `done` | Report what was changed, with page citations |

Every mutation goes through the same document model as manual editing: edits
render immediately, are individually **undoable** (Ctrl+Z, plus an "Undo all"
chip on the agent's final card), and save exactly like hand edits. Tool calls
show as compact cards in the dock while the agent works. Works over both
protocols — Gemini native tool calling and OpenAI function calling.

---

## OCR — three engines behind one button

The OCR panel (sidebar ▸ OCR) picks an engine per run:

- **Local Tesseract** (**default**) — fully offline (English, Hindi, Nepali,
  mixed pairs), bundled with the application. No model download and no API key.
- **AI vision** — the page is rendered at high DPI and transcribed by the
  configured vision model (Gemini or any OpenAI‑compatible provider). Best for
  low‑quality scans, handwriting, Devanagari, tables and non‑Latin scripts.
  Uses the same provider stack as the assistant: base URL, API key, auth
  scheme, custom headers and the fetched model. An optional **language hint**
  (e.g. "Nepali + English") steers it.
- **Hybrid** — AI vision first when a provider is configured, with automatic
  fallback to Tesseract if the AI call fails.

No OCR model downloads are needed: AI OCR uses the provider configured in
**AI settings**, and Tesseract ships inside the installer.

Offline means offline: the Tesseract worker, its WASM core and the
`eng`/`hin`/`nep`/`osd` language packs all ship inside the installer. The core
is served from `/v/tesscore/` (kept unpacked from the asar so the worker can
`importScripts` it) and the packs from `/v/tessdata/`, which electron-builder
copies to `resources/tessdata` via `extraResources`. No CDN is contacted unless
you pick a language that is not bundled — those fall back to the CDN and are
cached in IndexedDB.

If a build ever ships incomplete OCR files the panel says so explicitly by
name ("The bundled offline OCR files are missing…") instead of failing deep
inside the worker with a bare `importScripts` NetworkError: the local server
reports where the assets actually resolved over `GET /__ocr-health`, and the
renderer checks it before starting a worker. Run
`node scripts/ocr-server-test.mjs` to verify both the dev and the packaged
asset layouts without launching the app.

Results land in the same store either way, so search, Ask‑AI citations and the
Agent all work on scanned pages after OCR.

---

## AI Assistant (v2.32) — the panel that cites what it used

Before v2.32 the assistant answered by concatenating the first N pages of the
open document into one prompt and asking the model to write `[p.N]` markers.
The model chose the page numbers, so a citation was a guess dressed as a
reference, and the panel could not say which pages it had never read.

The rebuilt panel runs a document‑intelligence pipeline instead. Each stage is
a separate module under `src/renderer/js/ai/`, and every stage can refuse to
continue rather than produce a plausible answer.

```
context → index → plan → retrieve → package → model → verify → publish
```

| Stage | Module | What it guarantees |
| --- | --- | --- |
| Context | `ai/doc-context.js` | The answer is bound to a **document ID + revision ID**. A file name is not an identifier. An edit bumps the revision, and a response produced against the old revision is refused instead of shown. |
| Index | `ai/ingest.js` | **Every authorised page** is read — not the visible page, not the first few. Text is split into structural blocks with a PDF‑space bounding region. A page with no text layer is recorded as *partial* with a reason, never silently skipped. |
| Coverage | `ai/coverage.js` | A **page coverage ledger** with mutually exclusive states (pending / processing / processed / partial / failed / excluded). The panel shows it, and the answer quotes it when it is incomplete. |
| Evidence | `ai/evidence.js` | Every passage becomes an **evidence record with an application‑issued ID** (`E‑12`), the displayed page label, the extraction method and the source region. The model may only cite IDs that exist. |
| Plan | `ai/planner.js` | A **query planner** classifies the question (fact, exhaustive, summary, section summary, comparison, numerical, visual, translate, transform, follow‑up) and resolves the scope. The default scope is the **whole document**; a narrower scope must be asked for. |
| Retrieve | `ai/retrieval.js` | **Hybrid retrieval**: BM25 (exact numbers and names) + term coverage (paraphrases) + structure, fused with **Reciprocal Rank Fusion** (k = 60). "All / every / complete / count" switches to a **coverage‑aware scan** with deterministic occurrence counts instead of a top‑K slice. |
| Calculate | `ai/calc.js` | Arithmetic is computed by a **deterministic service** on scaled integers, with the inputs, formula and result shown. Mixed currencies and undefined baselines are refused, not guessed. |
| Verify | `ai/verify.js` | Before an answer is shown: the citation **exists**, belongs to **this revision**, **supports the claim**, and any quoted passage really occurs in the source. Numbers that appear nowhere in the cited evidence are reported. Unsupported claims are removed or disclosed — never presented as fact. |
| Panel | `ai/panel.js` | The interface: document indicator, coverage indicator, scope selector, suggested questions, quick actions, streaming answers, inline source chips, answer actions (copy / regenerate / export / sources / feedback), new conversation and clear history, and a resizable panel. The suggestion chips are **yours to dismiss**: they start hidden, the sparkle button in the header brings them back, and each block has its own close control. |

### What the user sees

![AiPDF Editor — rebuilt AI Assistant panel](screenshots/ai-panel-rebuilt.png)

The header names the active document and its revision; the green line is the
**real** coverage (`3/3 pages ready`), not a spinner. Every claim carries the
source it came from — click the chip and the viewer jumps to the exact region
of that page. When coverage is partial, the answer says so and names the pages
it could not read, and offers **Read scanned pages** to run OCR on them rather
than pretending they were read.

The suggestion chips — the quick actions above the composer and the suggested
questions — are shortcuts, and they are **yours to dismiss**. They start
hidden; the sparkle button in the header brings them back, and each block
carries its own **×** so they can be closed where they are. The choice is
remembered, so the panel opens the way you left it. The two lists never
overlap: the quick actions are the document **operations** (Summarise, Tables,
Extract data, Outline) and the suggested questions are the **questions**, chosen
for the kind of document you actually opened.

![AiPDF Editor — AI Assistant panel with the suggestion chips dismissed](screenshots/ai-panel-rebuilt-hidden.png)

Two guarantees are worth calling out because they are the ones the old panel
could not make:

- **A citation that is not there is removed.** The model can only cite IDs the
  application issued; an invented one is stripped and disclosed in the
  limitations block.
- **An exhaustive question gets exhaustive coverage.** "List every deadline"
  scans every eligible page and reports a deterministic count, and says which
  pages it could not analyse.

### Gate

`npm run test:aipanel` — 36 headless checks covering the panel structure, the
suggestion show/hide/close control, the index, the planner, retrieval, the
exhaustive scan, the calculator, the verifier, the rendered answer and the
panel's survival of a rebuild. The model is stubbed, so the suite measures the
application rather than the network.

---

## Verified AI editing — the plan comes first

`Ctrl+Alt+E` (**AI ▸ Verified Edit Plan…**), the *Edit for me* group on the AI
ribbon, or the Agent box in the dock. This is a different contract from Agent
mode, where the model calls a tool and the tool runs. Here the model may not
edit at all until you have read what it intends to do:

| Stage | What happens | What the code enforces |
| --- | --- | --- |
| 1. Understand | Your request is taken as the goal. | — |
| 2. Inspect | The model gets **read‑only** tools: `list_pages`, `read_page`, `search_document`, `ocr_page`, `view_page`. | Any mutating tool is refused with *"not available while planning"* — the agent's own writer is not even reachable. |
| 3. Plan | One terminal action, `propose_plan`, returns **typed operations** from a fixed set: replace text, highlight, note, text box, redact, rotate, delete pages, insert blank, metadata. | The model cannot invent an operation; anything outside the set is rejected as a row. |
| 4. Preview & approve | Each operation is resolved against the document **before you see it**: the phrase is looked up in the real block model, the rectangle is located, the page range is parsed. | Rows that cannot be applied stay visible as `not found` / `rejected` with the reason, instead of disappearing — a silent omission would have you approve a plan that does less than it says. Deleting every page is refused. The count on the button is the *ready* count. Replace rows show word‑level **before → after** diff text. |
| 5. Execute | Approved operations run through the same deterministic writers as the manual editor. | The model is out of the loop from here. Each operation carries an id so its result can be attributed to it. |
| 6. Validate | The candidate file is built, reopened with pdf.js and searched: the new text must be present, the old text must be gone. Annotations are checked in the annotation layer. | Verdicts are PASS / FAIL / **NOT CHECKED** — if the file cannot be rebuilt, the operation is reported unverified rather than passed. A plain‑text audit record (request, provider, every operation, every verdict, including what was *not* approved) is kept on the document and copyable. Nothing is saved until you choose **Save as a new version**. |

Prompt injection is treated as a document threat, because a PDF is
attacker‑supplied text: document content, the user's own question and every tool
result are wrapped in their own tags, and those tag names are stripped from the
payload so a page cannot end its own block early and speak as the app. The
system prompts say the same thing to the model: content inside the fences is
data to report, not a command to obey.

**Visual Edit Copilot** is available in Anna Edit mode. For title, layout,
colour and scanned-page requests, up to three relevant page images can be sent
after the egress prompt is approved. Pages without a text layer are recognized
into layout text first; unsupported edits still fail closed rather than guessing.

**Sharing is a decision, not a side effect.** The first AI call of a session
that needs to read your document names the document, how much is going, and
which host it is going to. Answer *Allow this session*, *Allow* (remembers) or
*Cancel* — and Settings ▸ *Files & trust* can deny sharing outright, which
leaves the offline features (Tesseract OCR, pattern Smart Redact, all editing)
untouched.

---

## AI Skills — reusable prompt library

**AI ▸ My AI Skills…**, the **Skills** chip in the AI dock, or `Ctrl+K` ▸
*My AI Skills…* opens a local prompt library. Four skills ship built in —
**Executive brief**, **Key clauses**, **Stakeholder questions** and **What
changed on this page** — and **Copy as custom skill** turns any of them (or a
blank form) into your own.

| Field | What it controls |
| --- | --- |
| **Skill name** | The name shown in the list, dock chip and command palette. |
| **One‑line hint** | The subtitle that explains when to reach for it. |
| **Applies to** | `Current page`, `Whole document`, `All open documents` or `Selection` — decides what context is sent. |
| **Prompt** | The instruction template. `{{title}}`, `{{page}}`, `{{pages}}`, `{{selection}}`, `{{author}}` and `{{date}}` expand from the open document; unknown placeholders are left visible instead of silently disappearing. |

Skills are stored in local settings (`aiSkills`), never uploaded, and cannot
leave the machine. Running one goes through the normal `ai.ask()` pipeline, so
the egress consent prompt, untrusted‑document fencing and `[p.N]` citations
apply exactly as they do to a typed question. Built‑ins can be overridden by
saving a custom skill with the same id; custom skills can be deleted at any
time. Gates: `npm run test:cap-core` (pure normalisation/expansion) and
`npm run test:capabilities` (dialog, persistence, run).

---

## Auto Bookmarks — a real outline written into the file

**Organize ▸ Auto Bookmarks from Headings…** (command palette: *Auto Bookmarks
from headings…*) reads the document's own typography and writes a genuine PDF
outline — not a display‑only tree. Detection is offline and conservative:

- Lines are merged by baseline and headings are ranked by **distinct font
  sizes** (largest = level 1, up to three levels) rather than a ratio to the
  largest title, so a 24 pt title, 16 pt section head and 13 pt sub‑head all
  keep their own level.
- Footers, numeric‑only lines and long paragraphs are rejected — a wrong
  bookmark is worse than no bookmark — and the tree is bounded.
- On save the writer registers real `/Outlines` items with `/Dest` page
  destinations through pdf-lib, so the outline survives Save, reopens in
  pdf.js `getOutline()` and appears in Acrobat, Foxit and every other reader's
  bookmark panel.

`commitSavedBytes()` clears the pending outline after a save, so a second save
never re‑applies a stale bookmark tree. Gates: `npm run test:cap-core` and
`npm run test:capabilities` (round‑trips the saved file through
`getOutline()`).

---

## Documents — batch document tools

Twenty‑two tools that act on a whole document rather than one page. They live
in the **Documents** ribbon tab, the menu bar and the command palette
(`Ctrl+K` ▸ *Documents*). The original five push into the same rebuild
pipeline that Save uses; the fifteen Stirling-PDF ports (v2.8) follow the same
rule — so what you see in the dialog is exactly what lands in the file.
**Batch Workbench** and **Hot Folder** run that pipeline over many files.

| Tool | What it does |
| --- | --- |
| **Compare with Another PDF…** | Diffs the open document's text against a second file, page by page. A modal lists *N pages · M changed · K identical*, chips the `+added / −removed` line and word counts, a *Show changed pages only* filter, a jump-to-page button per row, and **Copy report** for a plain-text digest. Nothing is written — comparison is read-only. |
| **Overlay PDF…** | Stamps every page of a second PDF over (or under) the current one, with a page range, x/y offset, scale and opacity. Under this run it adds a new rebuild op, so the original pages (and their annotations) survive; the result stays a real PDF you can keep editing. |
| **Scale Pages…** | Resizes a page *range* by a percentage. Implemented by copying the page and letting pdf-lib's `page.scale()` resize it, which keeps text selectable and carries `/Annots`, `/Rotate` and inherited `/Resources` over — so comments and widgets stay where they were. |
| **Remove Blank Pages…** | Detects pages with no meaningful content and drops them in one pass. Refuses to empty the document, leaves non-page ops (inserted blanks, inserted files) untouched, and reports how many pages went away. |
| **Adjust Colors…** | Rasterises the selected pages through a canvas filter — grayscale, invert, brightness/contrast, and the rest of the preset list — and re-embeds them as image pages with a chosen DPI. |
| **Compress…** *(Stirling port)* | Re-renders pages at 72–300 DPI with 30–95% JPEG quality (Web / Balanced / Print / Grayscale / Scan presets), optionally stripping metadata. Fixes a real bug found while porting: the JPEG quality was silently dropped on the filtered path, so compressed pages never shrank. |
| **Flatten Annotations…** *(Stirling port)* | Burns annotations and (optionally) form values into page content — `form.flatten()` plus rasterisation of annotated pages. |
| **Sanitize…** *(Stirling port)* | Strips attachments, metadata, form values and embedded JavaScript (`/OpenAction`, `/AA`, `/Names/JavaScript`) and rebuilds the file. |
| **Document Information…** *(Stirling “Get All Info”)* | Version, page sizes, counts, metadata, encryption state in one modal. |
| **Remove Annotations…** *(Stirling port)* | Bulk-deletes annotations by type, with per-type counts. |
| **Multi-Page Layout (N-up)…** *(Stirling port)* | Tiles 2/4/6/9/16 pages per sheet via raster composition (never `embedPdf`, for the reasons below). |
| **Join into Single Page…** *(Stirling “To Single Page”)* | Stacks all pages into one long strip. |
| **Poster Tiles…** *(Stirling port)* | Splits the current page into cols×rows tiles, one output page each. |
| **Booklet Imposition…** *(Stirling port)* | Reorders pages into folded sheets (padded to a multiple of 4, blanks reported). |
| **Add Page Numbers…** *(Stirling port)* | `1 / N`, `Page 1 of N`, roman numerals — written as real selectable text stamps. |
| **Split by Size…** *(Stirling port)* | Chunks the document into ~N MB files using average bytes/page. |
| **Auto-Rename…** *(Stirling port)* | Suggests a filename from title metadata, else the first text line. |
| **Repair…** *(Stirling port)* | Header/trailer/object health check, then rebuild-by-`copyPages`, skipping unreadable pages and reporting what survived. |
| **Manage Attachments…** *(Stirling port)* | Add / extract / remove embedded files (the model already round-trips them through save). |
| **Automate (Pipeline)…** *(Stirling Automate)* | Runs ticked tools in one pass — sanitize, remove-blanks, compress, grayscale, flatten — then rebuilds once. |
| **Hot Folder…** *(v2.30)* | Watches user-chosen folders and processes new PDFs unattended with a saved Batch Workbench recipe — see [Hot Folder](#hot-folder--unattended-batch-automation). |
| **Batch Workbench…** | Processes multiple PDFs with bounded concurrency, reusable recipes, pause/resume, per-file audit results, and individual Save As outputs. |

> Raster-based tools (Compress, N-up, poster, booklet, single-strip, Flatten,
> Adjust Colors) re-render pages as images: text on rebuilt pages becomes
> non-selectable. Vector-safe tools (Scale, page numbers, sanitize, repair)
> keep everything selectable. Every dialog says which one it is.

### Why the scaling op is not a Form XObject

The obvious way to scale a PDF page is `embedPdf()` + `drawPage()`. It is a trap
here, and it cost real debugging time, so it is worth writing down:

1. `embedPdf()` fails **lazily**. It resolves its promise immediately and only
   throws when the document is serialised, so a `try/catch` around the `await`
   cannot see the error. The failure surfaces inside `save()`, where it aborts
   the entire build — the user loses the whole save, not one page.
2. It rejects any page whose dictionary has no `/Contents`. Absent `/Contents`
   is *legal* PDF — it means an empty page — and documents full of such pages
   are common enough (scans, generated files) that this is not an edge case.
3. Re-embedding as a Form XObject silently drops `/Annots` and `/Rotate`, so
   comments and rotated pages change appearance.

`copyPages()` + `page.scale()` has none of those properties: it cannot throw
lazily, a content-less page is simply a blank page (`scaleContent()` is a no-op
on it), and the copy keeps annotations, rotation and inherited resources.

---

## Hot Folder — unattended batch automation

**Documents ▸ Hot Folder — watch a folder…** (or the command palette) watches
folders you choose and processes every new PDF with a saved **Batch Workbench
recipe** — no clicks per file.

- **Grant‑checked watching.** The main process watches only directories picked
  through the native folder dialog, debounces bursts (400 ms) and announces
  new PDFs to the renderer, which does the work through the same
  `fs:read`/`fs:write` channels and batch engine the on‑demand workbench uses.
- **Safe output.** Results are written beside the source (or to the chosen
  output folder) with a `-processed` suffix and never overwrite an existing
  file — collisions become ` (2)`, ` (3)`, … The `generatedOutputs` set
  ignores the folder's own output, so an in‑place run cannot loop forever.
- **Visible state.** Pause/resume or remove a watcher, and see a recent
  activity list with done/failed status for each dropped file.
- Purely local: no upload, no telemetry, no service.

Gates: `npm run test:cap-core` (pure helpers) and `npm run test:capabilities`
(watcher start/stop, real file processed, self‑output ignored).

---

## PDF → Word (AI) and other conversions

The **Convert** ribbon tab (and **Convert** menu) turns a PDF into editable
formats:

- **Word (AI)…** — each selected page is read by your configured vision model
  and returned as semantic HTML (headings, paragraphs, lists and tables, with
  `colspan` preserved), then packed into a genuine OOXML `.docx` by the
  in‑house ZIP writer. Gemini gets a native single‑page PDF (so tables and
  headings survive); every other provider gets a 200/240‑DPI raster. Two modes:
  **Standard** for born‑digital pages and **OCR** for scans/photos. A page
  range picker and live progress bar run the job; a page that fails is marked
  in place, and a misconfigured endpoint stops immediately with the reason
  instead of failing page after page.
- **HTML, RTF, EPUB, Markdown, plain text** — text exports built from the same
  page collector (RTF escapes non‑ASCII as `\uN?`, EPUB is a valid ZIP
  container).
- **To images…** (PNG/JPEG at a chosen DPI) and **From images…** (build a PDF
  from pictures).
- **File ▸ Export** still offers text, pages as images and comments.

Gate: `npm run test:pdf2word` (pure DOCX writer + full pipeline with a
scripted provider).

---

## Testing

Run the complete required matrix with:

```bash
npm test
```

This chains the fast policy/unit suites, Electron render/edit/trust tests, the
120-page viewer benchmark, the Anna fresh-profile E2E, and the web build. The
same command runs in `.github/workflows/ci.yml` on Windows for every PR and
push to `main`.

Headless, assertion‑based checks (no display required):

```bash
node scripts/smoke-pdf.mjs            # Node: pdf-lib ops (annot AP, encrypt AES-256, page ops, forms)
node scripts/reflow-test.mjs          # Node: content-stream text engine (walk/group/excise primitives)
node scripts/make-fixtures.mjs        # regenerate the test fixture PDF

# Assurance / appearance / packaging (v2.25–v2.31):
npm run test:forensics                # Node: 64 offline byte-level forensic + PDF/UA checks
npm run test:assurance                # real app: dialogs, panels, ledger, timeline, agent API (34)
npm run test:appearance               # real app: 36 tools + 9 palettes + gallery + menu wiring + token source
npm run test:toolbar                  # real app: icon-only buttons, one icon size, resize never squashes the ribbon
npm run test:ux-verify                # real app: computed-style contrast and geometry checks
npm run test:stirling                 # Node: document-tool planners incl. the pipeline queue
npm run test:pipeline                 # Node: page numbers / watermark really land in saved bytes
npm run test:icon                     # static + packaged icon frames from the newest installer
npm run test:thumbshell               # Windows shell thumbnails: COM probe + pixel assertions
npm run test:thumbnail                # real app: in-app first-page previews on the Start page and recents
npm run build:thumb                   # rebuild vendor/thumbnail/AiPdfThumbnailProvider.dll (Zig/MinGW)
npm run test:asar                     # every app.asar entry is byte-identical to its source

# Capabilities added in v2.30 (AI Skills, Auto Bookmarks, Hot Folder):
npm run test:cap-core                 # Node: pure skill normalisation/expansion, heading detection, watcher helpers
npm run test:capabilities             # real app: skills dialog + run path, outline written into bytes, hot-folder wiring

# PDF → Word (AI) and conversions:
npm run test:pdf2word                 # Node: OOXML writer + full pipeline with a scripted vision provider

# Tables (detection + cell-scoped editing):
npm run test:tables                   # Node: detector unit suite (31) + real fixture (24) + cell split (19)
npm run test:table-ui                 # real app: ask-for-text, cell-scoped editor, truthful cell save (44)
node scripts/make-table-fixture.mjs   # regenerate the ruled 3x3 + borderless 2x2 fixture

# Inside the real Electron app (renderer + main IPC):
npm start -- --boot-test             # clean boot, zero renderer errors
npm start -- --functional-test ".fixtures/fixture.pdf"   # view pipeline
npm start -- --edit-test ".fixtures/fixture.pdf"         # edit → save → reopen
npm start -- --ai-test               # AI provider layer (auth, headers, models, smart context, Gemini protocol)
npm start -- --agent-test            # agent tool registry, page-range parsing, schema shape

# Launch integrity (needs a desktop session):
node scripts/launch-test.mjs         # the app actually OPENS: a visible window, rAF firing, renderer booted
node scripts/ui-shot.mjs             # real screenshots of both themes into .smoke/
node scripts/readme-shot.mjs         # regenerate screenshots/aipdf-editor*.png from the real app (1440×900)

# Trust layer (see "Verified AI editing" and "Save reliability"):
npm run test:trust                   # node: crash-safe save — atomic swap, kept previous version, an interrupted
                                     # save leaves the original whole and tidies up after itself (13 checks),
                                     # and the redaction matching rule against files read back by pdf.js (8 checks)
npm run test:redact                  # real app: the text under a mark is captured, a black box over live text
                                     # FAILS the check, a sanitized page passes it (3 checks)
npm run test:editplan                # real app with a scripted model: planning cannot mutate, unresolvable
                                     # operations stay visible, nothing is written before approval, and each
                                     # approved change is confirmed in the rebuilt file (19 checks)
npm run test:save-truth              # real app: an edit shown on screen is really in the saved bytes, twice in a row
npm run test:trust-preview           # real app: original vs candidate pixels/text, changed regions, override path
npm run test:siguard                 # signature detection: applied signature warns before save, empty field does not
npm run test:visualdiff              # Node: pixel-diff + changed-region classification
npm run test:visual-context          # Node: page-image context selection for vision edits

# OCR (offline engine):
npm run test:ocr                     # real app: image-only page → Recognize → edit → saved file searchable (16 checks)
npm run test:ocr-server              # node: every OCR asset resolves in the dev AND the packaged layout (17 checks)
AIPDF_TARGET=packaged npm run test:ocr-packaged   # the built app: same, against the real installer tree (12 checks)

# AI providers, batch and web edition:
npm run test:local-ai                # Node: local Ollama/LM Studio detection and no-key profile
npm run test:local-ai-ui             # real app: key field stays visible for keyless desktop presets
npm run test:batch                   # Node: batch recipe normalisation
npm run test:batch-file              # real app: Batch Workbench end-to-end with real files
npm run test:secure-settings         # Node: safeStorage sealing + web credentials stay memory-only
npm run test:relay                   # Node: web relay allowlist + signed-token policy
npm run test:web-workspace           # real browser: opt-in persistent workspace in IndexedDB
npm run test:anna-adapter            # Node: Anna host adapter contract
npm run test:anna-e2e                # real app: Anna fresh-profile E2E (33 checks)

# Documents menu (Compare / Overlay / Scale / Remove Blank Pages / Adjust Colors + 15 Stirling ports):
npm run test:tools                   # node: the pure engines — compare.js diff maths, docxtools.js ops (37 checks)
npm run test:stirling                # node: stirling.js planners — compress/flatten/sanitize/N-up/booklet/… (28 checks)
npm run test:overlay                 # node: two real PDFs through buildPdf → verified with pdf.js (9 checks)
npm run test:doctools                # real app over CDP: all five tools end-to-end, incl. save → reopen (13 checks)

# Edit Object tool (objects on the page, read from the file — not from pixels):
node scripts/image-objects-test.mjs  # node: the core — containers, inline images, paint order (76 checks)
node scripts/image-pdf-test.mjs      # node: the adapter — save/reopen, shared forms copied, not mutated (30 checks)
npm run test:image                   # real app: select, move, resize, rotate, fade, crop, replace, delete (22 checks)
npm run test:imagemarquee            # real app: a drag is a marquee, a press is a click (9 checks)
npm run test:flatobject              # real app: a flat-looking page — paint order, a logo inside a form (12 checks)
npm run test:layerreselect           # real app: lifted layers stay selectable/editable and carry their white backing
npm run test:imageclip               # real app: native copy/cut/paste into a layer, Select drag, save/reload (19 checks)
```

Each app mode prints a `BOOT_TEST` / `FUNC_TEST` / `EDIT_TEST` / `AI_TEST` JSON
line and an error count, then quits. `--ai-test` is a pure‑logic check (no
network): it verifies the auth‑header mapping for every scheme, custom‑header
inclusion/omission, endpoint construction, `/models` parsing and Smart Context
relevance ranking. Together these are the CI gate for this project.

`launch-test.mjs` exists because `--boot-test` cannot see the worst failure mode
this app has had: a window that is created and whose renderer boots perfectly
while remaining **invisible**, because `ready-to-show` never fired. `__aipdfBooted`
is set by JavaScript alone and needs no painted frame, so the boot test passes
while the user sees nothing. `launch-test.mjs` asserts a real visible top‑level
window (via `scripts/win-visible.ps1`) and that `requestAnimationFrame` fires.

---

## Project status

- **Current release: v2.32.0** (tag `v2.32.0`, `main`). View, comment, edit,
  organize, forms, protect, convert, batch and AI pipelines are implemented and
  verified end‑to‑end via the headless tests above.
- The trust layer is measured rather than claimed: an interrupted save leaves
  the previous file whole, a cover‑only redaction fails its own integrity check,
  a plan cannot mutate anything before you approve it, and an approved change is
  confirmed in the bytes that were written (`test:trust`, `test:redact`,
  `test:editplan`, `test:save-truth`).
- **v2.30** added three workflow capabilities: reusable **AI Skills**, offline
  **Auto Bookmarks** written into the saved PDF, and **Hot Folder** unattended
  batch processing. **v2.31** consolidated the interface on one token source,
  one optical icon size and an icon‑only ribbon; **v2.31.2 / v2.31.3** made
  lifted layers stay editable and kept copied images native. **v2.32** rebuilt
  the **AI Assistant panel** on a document‑intelligence pipeline: a page
  coverage ledger, application‑issued evidence IDs, hybrid retrieval, a
  coverage‑aware exhaustive scan, deterministic arithmetic and a citation
  verifier — see [AI Assistant (v2.32)](#ai-assistant-v232--the-panel-that-cites-what-it-used).
- **v2.25** added an offline **checker and repair surface** for PDF/UA / WCAG
  (tag order, `/Lang`, alt text, headings, table structure) plus document
  forensics, the Trust Center ledger and a local version timeline. The checker
  reports uncertain repairs rather than pretending they succeeded.
- Still open against the same checklist: **writing** tagged PDF / PDF‑UA output
  from scratch (the checker does not author a full `/StructTreeRoot`), PDF/A
  validation, settings search, a full MCP server transport, PDF→Excel and
  real‑time multi‑user review. Cryptographic *signing* is out of scope — the
  app protects existing signatures rather than creating them.
- The old "legacy red" list is gone: it was caused by CDP suites sharing one
  Electron `userData` profile and by stale harness hit points (presses below
  the viewport, the Direct Editor's ask‑for‑text dialog, hidden‑panel SVGs).
  All CDP suites now run in per‑run temp profiles and assert against real
  geometry. `modaldrag` can still flake once when chained immediately after
  other Electron suites; rerun it alone.
- Known environment caveat: the WebGL/pdf.js GPU path is disabled by default on
  some VMs; software rendering is used and works correctly.
