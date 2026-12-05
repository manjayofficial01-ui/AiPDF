# Cloud-folder open: edit a PDF where it lives

> **Register item G12.** "A user opens a PDF from a mounted Drive/Dropbox folder
> and edits it with no import or copy step." Release gate: "One confirmed path
> from a mounted cloud folder to a saved edit."

## Scope

A PDF that lives in a mounted cloud folder (OneDrive, Dropbox, Google Drive,
iCloud Drive, Box, pCloud) can be opened in the editor, edited, and saved
**back to the same absolute path**. There is no import step, no download step
and no re-export step: the file is edited where it lives, and the sync client
that already owns the folder syncs the result the way it syncs anything else.

This adds:

    src/renderer/js/cloudopen.js    the module: mount detection + open in place + the web half
    src/renderer/js/web-shim.js     the web edition now keeps the picked file's handle
    scripts/cloud-open-test.mjs     the end-to-end gate
    docs/CLOUD-OPEN.md              this file

No cloud API, no account, no OAuth, no new dependency, no upload. The editor
still talks to nothing but the local disk.

## The desktop half: finding a mounted folder

`detectCloudMounts()` in `src/renderer/js/cloudopen.js` answers one question:
**which cloud folders does this machine have, and where are they?** It is a
pure function — the environment and the filesystem arrive as arguments — so it
can be exercised without touching the machine it runs on.

Two sources are merged:

1. **Where the clients say they are.** Every client publishes its own root, or
   has a well-known one:

   | Provider | Detected from |
   | --- | --- |
   | OneDrive | `OneDrive`, `OneDriveCommercial`, `OneDriveConsumer` environment variables; `%USERPROFILE%\OneDrive` |
   | Dropbox | `Dropbox`, `DropboxRoot` environment variables; `%USERPROFILE%\Dropbox`; `%OneDrive%\Dropbox` (Dropbox inside OneDrive) |
   | Google Drive | `GoogleDrive`, `GoogleDriveFS` environment variables; `%USERPROFILE%\Google Drive`; `%LOCALAPPDATA%\Google\DriveFS` |
   | iCloud Drive | `iCloudDrive` environment variable; `%USERPROFILE%\iCloudDrive` |
   | Box | `Box` environment variable; `%USERPROFILE%\Box` |
   | pCloud | `pCloudDrive` environment variable; `%USERPROFILE%\pCloudDrive` |

2. **The sync marker folder.** A client that syncs a folder leaves a marker
   inside it — `.onedrive`, `.dropbox`, `.icloud`, `.google-drive`. A bounded
   scan (depth 3, 400 folders) reports the folder that *contains* the marker as
   the mount root. This is what finds a business OneDrive called
   `OneDrive - Acme Corp`, which no environment variable points at.

Each detection is reported with its **absolute path**, its **provider**, and
whether the path **exists on disk** — observed, never assumed:

    { provider: 'onedrive', label: 'OneDrive',
      path: 'C:\\Users\\Rogen\\OneDrive - Acme Corp',
      exists: true, state: 'mounted',
      marker: '.onedrive', source: 'marker:.onedrive', kind: 'marker' }

A client that is not installed is reported as `state: 'not-mounted'`. No path
is invented for a provider that does not exist on the machine.

`mountedProviderFor(path, mounts)` answers the reverse question — which provider
does this file belong to? The deepest matching mount wins, so a file in
`OneDrive\Dropbox` is a Dropbox file that happens to sit inside a OneDrive
folder.

## The flow: mount → open → edit → save in place

    openFromCloudMount(filePath)                 // src/renderer/js/cloudopen.js
      └─ app.openDocFromPath(filePath)           // app.js — the app's own open
           └─ window.api.readFile(path)          // main.js fs:read
           └─ openDocFromBytes(bytes, name, path)
                └─ doc.path = path              // the absolute path is kept

The document now holds the absolute path it was opened from. A save is the
app's own save:

    Ctrl+S  →  app.saveDoc(doc)                  // app.js
      └─ buildDocBytes(doc) → proofForSave → auditBeforeWrite
      └─ window.api.writeFile(doc.path, bytes)   // main.js fs:write
           └─ safewrite.js safeWrite()           // temp file + rename, same folder

`safeWrite` writes a sibling temp file, flushes it, and renames it onto the
target — so the folder ends up with the original file, changed in place, and
no leftover temp file. Nothing is copied anywhere.

`saveToOriginalPath(doc)` in the module is **not** a second save path: it calls
the app's own `saveDoc()` and adds the answer to "which cloud folder is this?".
The only extra behaviour worth knowing: *Settings ▸ Keep the previous version
on save* writes a `name.pdf.bak` next to the file. That is a deliberate
version backup (off by default), not a step of the editing workflow.

**The gesture still matters.** The editor's filesystem bridge only accepts paths
that came from a user gesture the main process can see — the Open dialog, a
command-line file, the recents list, a real drag & drop. That is why opening a
file from a mounted folder through **File ▸ Open** works and why the path stays
writable for the whole session.

## The web half: File System Access

A browser has no paths, so the web edition cannot write "to `C:\Users\…`". It
can, however, keep the **FileSystemFileHandle** of the file the user picked —
a live reference to that exact file — and write the edited bytes back through
`createWritable()`.

`src/renderer/js/web-shim.js` now:

* uses `window.showOpenFilePicker()` for the PDF open, keeps the handle, and
  registers it under the document's path — so a later save writes to the
  picked file, in place, through `handle.createWritable()`;
* falls back to the previous behaviour everywhere else: a hidden
  `<input type=file>` pick, and the updated file comes back as a **download**
  (`{ mode: 'download-fallback' }`).

`openWithFileSystemAccess()` in `cloudopen.js` reports which one happened:

    { mode: 'picker', handle, handles, file, name }   // Chromium: keep the handle
    { mode: 'download-fallback', reason }             // no File System Access API
    { mode: 'cancelled' }                             // the user closed the dialog

The web edition's *workspace* mode (Settings ▸ Keep working copies in this
browser) deliberately keeps a copy in IndexedDB instead, so it keeps the old
pick path — that mode is an explicit request for a working copy.

Nothing is uploaded in either edition. The web edition's only network calls are
the AI and text-to-speech endpoints the user configures themselves.

## Limitations

* **Windows only.** The detection is built on Windows' environment variables and
  folder names. macOS and Linux have no equivalent here.
* **Provider paths change.** A client can be moved, a business OneDrive can
  replace a personal one, a Dropbox folder can be relocated. The environment
  variables and the marker scan cover the common cases; a client syncing to an
  unusual location is not detected. The plain **File ▸ Open** dialog always
  works, whatever the path is.
* **A mount that is offline is still just a local file.** If the client is not
  running, the file is read and written on disk normally and the client syncs
  it later. If the client uses Files On-Demand, a placeholder that is not
  local may fail to open — that error comes from Windows, not from this app.
* **Saving rewrites the whole file.** That is how a PDF is edited; the sync
  client sees a new revision of the same file, not a second file.
* **The renderer cannot list directories yet.** `detectMountsInApp()` asks the
  bridge for a directory listing (`window.api.listDir`) and for the cloud
  environment variables (`window.api.cloudEnv`). Without those channels it can
  only check the well-known candidates, and only through `fileExists`, which
  the grant model makes unreliable in a production session. The two channels
  are specified below; the detection logic itself stays in one place
  (`cloudopen.js`) so there is no second implementation to drift.
* **The web edition needs Chromium for the in-place save.** Firefox and Safari
  have no File System Access API, so they get the download path.

## Wiring the desktop surface (for the parent)

Two small main-process channels make the app-side detection complete. The
renderer side is already written against this contract (`cloudopen.js` uses it
when present, and degrades honestly when it is not):

    // src/main/preload.js
    listDir: (dirPath) => ipcRenderer.invoke('fs:list', dirPath),
    cloudEnv: () => ipcRenderer.invoke('env:cloud'),

    // src/main/main.js
    // 'fs:list'  (dirPath) ->
    //   { ok: true, entries: [{ name: 'Documents', dir: true }, { name: 'a.pdf', dir: false }] }
    //   { ok: false, error: '…' }
    //   — names only, one level, no full paths; apply the same policy the
    //     fs:read grant set applies (the user's own folders).
    //
    // 'env:cloud' () ->
    //   { ok: true, env: { OneDrive, OneDriveCommercial, OneDriveConsumer,
    //                      GoogleDrive, GoogleDriveFS, Dropbox, iCloudDrive,
    //                      Box, pCloudDrive, USERPROFILE, LOCALAPPDATA } }
    //   — a fixed allow-list; the renderer never sees the whole environment.

And one menu action in `app.js` (the modal itself is app.js's `showModal`):

    import { detectMountsInApp, openFromCloudMount } from './cloudopen.js';
    // case 'file:openCloud': list the mounted folders, let the user pick a
    // PDF (listCloudPdfs), then openFromCloudMount(path, { mounts }).

`openFromCloudMount()` imports `app.js` lazily, so `app.js` may import this
module without an import cycle.

## Tests and current status

    node scripts/cloud-open-test.mjs

The gate creates a simulated mount in a fresh `os.tmpdir()` —
`<tmp>\OneDrive - Acme Corp\Documents\cloud-report.pdf` with a `.onedrive`
marker — and then:

* exercises the detection with an injected environment/fs probe: OneDrive
  present, Dropbox present, nothing present, and a provider folder that exists
  but holds no PDF;
* drives the **real editor** over CDP: opens the file from the mount through
  the app, checks `documentInfo().path` is the original absolute path, makes a
  real edit through the app's own automation surface (`callTool` →
  `rotate_pages`), and saves back to that path (`exportDocument`);
* reads the bytes back **independently** with `@cantoo/pdf-lib` and checks the
  saved file carries the edit (page 1 `/Rotate 90`) and still has all three
  pages — the app's own report is never trusted;
* checks the mount folder still holds exactly one file — no copy, no `(1)`, no
  temp duplicate;
* checks the editor's process tree opens no listener other than the loopback
  debugging port;
* drives the **web edition** in headless Chromium against a stubbed File
  System Access API: the pick keeps the handle, a read goes through it, a save
  writes back to that same file, and with the API removed the shim falls back
  to the download path.

Final line: `CLOUD_OPEN_RESULT pass=N fail=M` (non-zero exit when `fail>0`).

**Not exercised here.** The File System Access *dialog* itself is an OS dialog
and cannot be driven headlessly — the gate stubs the API and tests the wiring
around it. A real OneDrive/Dropbox account cannot be assumed on a gate
machine, so the mount is simulated; the detection logic under test is the
shipped module, not a copy of it. On a machine with a real client installed the
gate prints what it found (`INFO this machine: …`).
