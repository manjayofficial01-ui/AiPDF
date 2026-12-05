# `aipdf-cli` — the local batch facade

**Contract version 1.0.0** · CLI version 1.0.0 · register item **G13**

> **Scope note.** `aipdf-cli` is a command-line facade over the editor's own
> automation surface. Every in-app operation it performs is executed by the
> editor itself, through `src/renderer/js/automation.js` — the same module the
> in-app agent uses. The CLI adds a folder walk, a manifest and an exit code;
> it does not add a second implementation of anything the editor can already
> do. The one operation the editor genuinely has no tool for — merging
> documents — runs in-process with `@cantoo/pdf-lib` and is labelled as such
> in the manifest (`"engine": "in-process"`).

## What it is

    node scripts/aipdf-cli.mjs <command> [options]

A batch tool for folders of PDFs. It reads a folder (or a list of files),
applies one operation to each document, writes the results into an output
folder, and writes a **JSON manifest** that records, for every input file, the
output it produced, the byte length and the SHA-256 of both the input and the
output, the operation, the status and — when something went wrong — the
error. The manifest is the verifiable output the release gate asks for: a
reader can hash the files themselves and compare.

The commands are:

| Command | What it does | Runs in |
| --- | --- | --- |
| `page list` | Lists the pages of every input document (read-only). | the editor |
| `rotate` | Rotates pages of every input document. | the editor |
| `merge` | Merges every input document into one PDF. | in-process (`@cantoo/pdf-lib`) |
| `export` | Re-exports every input document through the editor's writer. | the editor |
| `ocr` | Recognises pages and writes the text as a JSON sidecar. | the editor |
| `batch` | Runs a recipe of editor operations over every input document. | the editor |

## Not a cloud API

There is **no server, no account, no API key and no outbound network** in
this tool.

- The CLI contains no HTTP client: `scripts/aipdf-cli.mjs` has no `fetch(`
  call and no `http://` or `https://` URL in it. It talks to the editor over
  the Chrome DevTools Protocol, through a WebSocket.
- The only process the CLI starts is the editor on this machine
  (`electron .`), launched by `scripts/lib/aipdf-driver.mjs` with a fresh
  temporary profile and Chromium's debugging port bound to **127.0.0.1
  only** (`--remote-debugging-address=127.0.0.1`, `--remote-debugging-port=0`
  so the OS picks a free port).
- The only sockets that open are loopback: the editor's own local asset
  server (127.0.0.1) and Chromium's debugging port (127.0.0.1). The driver
  performs exactly one loopback HTTP GET of its own — to Chromium's
  `/json/list` endpoint — to find the renderer target.
- The OCR engine is the **local** Tesseract build bundled with the app
  (`vendor/tessdata`, `tesseract.js-core`). The CLI never enables the AI
  vision engine and never calls an AI provider.
- Every run records the sockets the editor's process tree was listening on
  in the manifest (`offline.listeners`, `offline.nonLoopback`). The gate
  asserts independently that no non-loopback listener appears.

## Options

Global:

| Option | Meaning |
| --- | --- |
| `--dir <path>` | Folder of PDFs to process (every `*.pdf` in it, sorted by name). |
| `--files <a,b,c>` | Explicit input files, comma separated. |
| `--out <dir>` | Output folder. **Required** for every writing command; the CLI never writes into the input folder by default. |
| `--manifest <path>` | Manifest file. Default: `<out>/aipdf-manifest.json`; for `page list` (which has no output folder) it goes to the operating system's temp directory. |
| `--json` | Print the manifest to stdout instead of the human-readable report. |
| `--quiet` | Do not print the per-file report. |
| `--force` | Allow writing over an existing file (and over the input). |
| `--help`, `-h` | Print the help. Works without starting the editor. |
| `--version` | Print the version. Works without starting the editor. |

Environment:

| Variable | Meaning |
| --- | --- |
| `AIPDF_CDP_PORT` | Attach to an editor that is already running on this loopback port instead of starting a new one. The manifest's `session.launchedByCli` says which happened. |

Per command:

| Command | Option | Meaning |
| --- | --- | --- |
| `rotate` | `--degrees <90\|180\|270>` | Clockwise rotation. Default `90`. |
| `rotate` | `--pages <range>` | Pages to rotate, e.g. `3`, `1-4`, `1-4,7`, `all`. Default: every page. |
| `merge` | `--name <file.pdf>` | Name of the merged document. Default `merged.pdf`. |
| `ocr` | `--pages <range>` | Pages to recognise. Default: every page. |
| `ocr` | `--lang <eng>` | Recognition language. Only `eng` — see *Known limits*. |
| `ocr` | `--sidecar <json\|txt\|both>` | Sidecar format. Default `json`. |
| `ocr` | `--no-export` | Write the sidecar only; do not export a PDF. |
| `batch` | `--recipe <file.json>` | The recipe to run (required). |

## Commands

### `page list`

Read-only. Opens each document in the editor and asks the editor's own
`list_pages` operation for the page count and the per-page dimensions.

    node scripts/aipdf-cli.mjs page list --dir ./pdfs

### `rotate`

Rotates pages with the editor's `rotate_pages` operation, then exports the
document through the editor's writer.

    node scripts/aipdf-cli.mjs rotate --dir ./pdfs --out ./rotated --degrees 90
    node scripts/aipdf-cli.mjs rotate --dir ./pdfs --out ./rotated --pages 1-2 --degrees 180

### `merge`

Merges the inputs into one document, in name order. The editor has no
"merge documents" operation, so this is the one command that runs
in-process with `@cantoo/pdf-lib`. Every input still gets its own manifest
entry, and all of them point at the merged output.

    node scripts/aipdf-cli.mjs merge --dir ./pdfs --out ./merged --name all.pdf

### `export`

Opens each document and writes it back out through the editor's writer, with
no edit applied. This is the editor's own save path: the bytes go through
`buildDocBytes` → `proofForSave` → `auditBeforeWrite` → write, exactly like
a manual save, so the output is a document the editor itself would write.

    node scripts/aipdf-cli.mjs export --dir ./pdfs --out ./exported

### `ocr`

Recognises pages with the editor's `ocr_page` operation and writes the
recognised text to a sidecar next to the exported document
(`<name>.ocr.json`, and `<name>.ocr.txt` with `--sidecar both`).

The editor keeps recognition in its runtime layer (`doc.ocr`), not in the
PDF stream — the recognised text is what the editor's OCR panel shows and
what search and the agent read, but it is not burned into the page
content. The sidecar is therefore the honest deliverable; the exported PDF
is the document as it stands after recognition.

    node scripts/aipdf-cli.mjs ocr --dir ./pdfs --out ./read --pages 1 --sidecar both

### `batch`

Runs a recipe of editor operations over every input document. A recipe is a
JSON file:

    {
      "id": "rotate-and-stamp",
      "name": "Rotate page 1 and stamp it",
      "steps": [
        { "op": "rotate_pages", "args": { "pages": "1", "degrees": 90 } },
        { "op": "add_textbox", "args": { "page": 1, "rect": { "x": 30, "y": 320, "w": 200, "h": 30 }, "text": "Reviewed", "size": 12 } }
      ]
    }

Each step's `op` is a name from the editor's own operation catalogue (read
at run time from the running editor, so the recipe cannot drift from the
app), and each step's `args` are that operation's arguments. A step may also
carry its arguments inline instead of under `args`. An unknown `op` is a
usage error (exit 2), not a silent no-op.

    node scripts/aipdf-cli.mjs batch --dir ./pdfs --out ./done --recipe ./recipe.json

## The manifest

One JSON file per run. The top level:

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | Always `aipdf-cli/manifest`. |
| `contractVersion` | string | The contract this manifest conforms to (`1.0.0`). |
| `tool` | object | `{ name: "aipdf-cli", version }` — the CLI that wrote it. |
| `command` | string | The command that was run (`rotate`, `merge`, …). |
| `startedAt` | string | ISO-8601 timestamp of the start of the run. |
| `finishedAt` | string | ISO-8601 timestamp of the end of the run. |
| `elapsedMs` | number | Wall-clock duration of the run in milliseconds. |
| `appVersion` | string \| null | The editor's version, read from the running app. |
| `offline` | object | `{ localOnly, listeners[], nonLoopback[] }` — the sockets the editor's process tree was listening on when the run ended. `nonLoopback` is empty in a healthy run. |
| `options` | object | The effective options of the run (`dir`, `out`, `degrees`, `pages`, `lang`, `sidecar`, `name`, `force`, `inputCount`, and `recipe` for `batch`). |
| `session` | object | `{ launchedByCli, cdpPort, offline }` — whether the CLI started the editor or attached to a running one, and the loopback port it used. |
| `summary` | object | See below. |
| `entries` | array | One entry per input file, in input order. |
| `error` | string | Present only when the run itself failed (the editor could not start, the recipe was broken). Per-file failures do **not** set this. |

`summary`:

| Field | Meaning |
| --- | --- |
| `total` | Number of entries. |
| `ok` | Entries with `status: "ok"`. |
| `failed` | Entries with `status: "failed"`. |
| `outputFiles` | Distinct output files produced by successful entries. |
| `inputBytes` | Sum of the input byte lengths. |
| `outputBytes` | Sum of the output byte lengths. |
| `pages` | Sum of the page counts of the processed documents. |

Each entry:

| Field | Type | Meaning |
| --- | --- | --- |
| `index` | number | Position of the entry in the run. |
| `input` | string | Absolute path of the input file. |
| `output` | string \| null | Absolute path of the output file (`null` for `page list`). For `merge` every entry points at the merged document. For `ocr --no-export` it points at the sidecar, because the sidecar is then the only artefact of that file. |
| `operation` | string | `rotate`, `merge`, `export`, `ocr`, `batch` or `page_list`. |
| `engine` | string | `in-app` (the editor performed it) or `in-process` (`@cantoo/pdf-lib` performed it). |
| `status` | string | `ok` or `failed`. |
| `error` | string \| null | The failure message when `status` is `failed`, otherwise `null`. |
| `inputBytes` | number | Byte length of the input file. |
| `inputSha256` | string | SHA-256 (hex) of the input file. |
| `outputBytes` | number | Byte length of the output file (`0` when there is none). |
| `outputSha256` | string \| null | SHA-256 (hex) of the output file. |
| `pages` | number | Page count of the document. |
| `durationMs` | number | How long this file took. |
| `detail` | object \| null | Command-specific extra data (see below). |

`detail` by command:

- `rotate` — `{ degrees, pages, rotated[] }`
- `export` — `{ bytes }`
- `merge` — `{ mergedInto, order, pageCount }`
- `ocr` — `{ recognisedPages, chars, engines[], sidecar: { path, bytes, sha256 } }`
- `batch` — `{ steps[] }` (the operations that were applied)
- `page list` — `{ pages, listed }`

**Determinism.** The entries are a function of the inputs and the options:
same inputs, same options, same entry records. The only run-level values
that change between two identical runs are `startedAt`, `finishedAt` and
`elapsedMs` (and `durationMs` per entry).

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every requested file succeeded. |
| `1` | One or more files failed. The manifest says which, and why. The summary is also printed to stderr. |
| `2` | Usage error: unknown command, missing `--out`, an output that would overwrite the input, an existing output without `--force`, an unusable option value. Nothing was written. |

A per-file failure never aborts the batch: the failure is recorded in the
manifest, the remaining files are processed, and the process exits `1` at the
end.

## What is guaranteed

- **Local only.** No server, no account, no telemetry, no outbound network.
  The only listener is Chromium's loopback debugging port on 127.0.0.1 (and
  the editor's own loopback asset server).
- **The edit is the editor's edit.** In-app operations run through
  `automation.js` → the editor's own `TOOLS`, so they are the same code the
  in-app agent runs.
- **The write proof is inherited.** Every export runs `buildDocBytes` →
  `proofForSave` → `auditBeforeWrite` → write, non-interactively. An export
  that cannot prove its own edits is **refused and nothing is written**,
  exactly as in the UI.
- **The manifest is verifiable.** The SHA-256 values are of the bytes on
  disk; a reader can recompute them and compare.
- **Inputs are never overwritten** unless `--force` is given, and `--out`
  is always required for a writing command.

## What is not guaranteed

- **The output is not byte-identical to a manual save.** The editor rebuilds
  the document, so the bytes differ from the input even when nothing was
  edited. The content is equivalent, not the byte stream.
- **Sequential by design.** The editor has one active document, so a batch
  runs one file at a time. There is no `--concurrency` option, because
  parallel edits inside one editor are not possible.
- **OCR text is not written into the PDF.** It is delivered as a sidecar.
- **OCR uses the English pack.** The editor's `ocr_page` operation
  recognises with `eng`; the other packs (Hindi, Nepali) are selected in the
  app's OCR panel, not from the command line.
- **Encrypted documents are not handled.** The editor asks for a password in
  the UI; the CLI has no way to supply one.
- **Merging is in-process.** A merged document is written by
  `@cantoo/pdf-lib`, not by the editor, so it does not inherit the editor's
  write proof. The manifest says so (`"engine": "in-process"`).
- **The editor's own bugs are inherited.** A CLI call runs the editor's
  operation implementations; if one of them is broken, the CLI reports the
  editor's error rather than working around it.

## Known limits (observed on this machine, 2026-12-05)

- The editor's `add_text` operation throws
  `TypeError: Spread syntax requires ...iterable[Symbol.iterator] to be a
  function` (`src/renderer/js/agent.js:499`). The `batch` command surfaces
  that error and records the file as failed; use `add_textbox` instead. This
  is an editor defect, not a CLI defect, and it is not worked around here.

## The gate

    node scripts/aipdf-cli-test.mjs

The gate builds 50 multi-page PDFs in a fresh temporary directory and runs
the real CLI over them. It verifies the rotated `/Rotate` values, the merged
page count, the exported bytes and the manifest digests **by reading the
files back with `@cantoo/pdf-lib` and computing the hashes itself** — never
by trusting the CLI's own report. It also watches the CLI's process tree
while the run is in progress and asserts that no non-loopback listener
appears. Its last line is:

    AIPDF_CLI_RESULT pass=N fail=M notexercised=K

`notexercised` counts the paths that could not be run on this machine (for
example, OCR when the local Tesseract engine or its language data is
missing). A path in that state is never reported as a pass.
