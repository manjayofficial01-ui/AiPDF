/* ── Cloud-folder open (register item G12) ────────────────────────────────
   Open a PDF that lives in a mounted cloud folder (OneDrive, Dropbox, Google
   Drive, iCloud Drive, Box, pCloud) and edit it WHERE IT LIVES.

   The word that matters is "in place". The document keeps the absolute path it
   was opened from, so a save writes back to that exact file: no download, no
   import, no re-export, no second copy of the user's document. The cloud
   client's own sync engine then does whatever it does with the file it
   already owns — this app never talks to a cloud API.

   The module is dependency-free on purpose. It is loaded by the renderer (a
   browser, no node:path, no node:fs) and by the gate in plain Node, so every
   question it asks about the filesystem goes through an injectable probe.

   Two halves, deliberately kept apart:

     DESKTOP — detect the mounted folders, and open a file from one in place.
     WEB     — File System Access: keep the FileSystemFileHandle so the
               browser can write the edited file back to its own location.     */

/* ── provider catalogue ─────────────────────────────────────────────────── */

export const CLOUD_PROVIDERS = [
  { id: 'onedrive', label: 'OneDrive' },
  { id: 'dropbox', label: 'Dropbox' },
  { id: 'googledrive', label: 'Google Drive' },
  { id: 'icloud', label: 'iCloud Drive' },
  { id: 'box', label: 'Box' },
  { id: 'pcloud', label: 'pCloud Drive' },
  { id: 'cloud', label: 'Cloud folder' },
];

const PROVIDER_LABEL = Object.fromEntries(CLOUD_PROVIDERS.map((p) => [p.id, p.label]));

/** Marker folders a sync client leaves inside the folder it syncs. */
export const CLOUD_MARKERS = ['.dropbox', '.onedrive', '.icloud', '.google-drive'];

const MARKER_PROVIDER = {
  '.dropbox': 'dropbox',
  '.onedrive': 'onedrive',
  '.icloud': 'icloud',
  '.google-drive': 'googledrive',
};

/** Environment variables each client is known to publish. */
const ENV_SOURCES = {
  onedrive: ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer'],
  dropbox: ['Dropbox', 'DropboxRoot'],
  googledrive: ['GoogleDrive', 'GoogleDriveFS'],
  icloud: ['iCloudDrive'],
  box: ['Box'],
  pcloud: ['pCloudDrive'],
};

/* ── Windows path helpers ──────────────────────────────────────────────────
   Written by hand instead of importing node:path: this file has to load in a
   browser. Detection is a Windows feature, so the helpers are Windows-shaped
   ('C:\\Users\\x\\OneDrive'), and '/' is accepted as a separator because
   people paste both.                                                    */

const SEP = '\\';

export function isAbsolutePath(p) {
  const s = String(p || '');
  return /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s) || s.startsWith('/');
}

export function normalizePath(input) {
  let p = String(input || '').trim().replace(/\//g, SEP);
  if (!p) return '';
  const unc = p.startsWith(SEP + SEP);
  p = p.replace(/\\{2,}/g, SEP);
  if (unc) p = SEP + p;
  p = p.replace(/\\+$/, '');
  if (/^[a-zA-Z]:$/.test(p)) p += SEP;          // keep the drive root 'C:\'
  return p;
}

export function joinPath(base, ...rest) {
  let p = normalizePath(base);
  for (const part of rest) {
    if (!part) continue;
    const q = normalizePath(part);
    if (isAbsolutePath(q)) { p = q; continue; }
    p = p ? p.replace(/\\+$/, '') + SEP + q : q;
  }
  return normalizePath(p);
}

export function baseName(p) {
  const s = normalizePath(p);
  const i = s.lastIndexOf(SEP);
  return i >= 0 ? s.slice(i + 1) : s;
}

export function parentPath(p) {
  const s = normalizePath(p);
  const i = s.lastIndexOf(SEP);
  if (i < 0) return s;
  if (i === 2 && /^[a-zA-Z]:/.test(s)) return s.slice(0, 3);   // 'C:\'
  return s.slice(0, i);
}

/** Case-insensitive on Windows, where the filesystem itself is. */
export function pathKey(p) {
  return normalizePath(p).toLowerCase();
}

/** True when `child` is `root` itself or lives under it. */
export function pathStartsWith(child, root) {
  const c = pathKey(child);
  const r = pathKey(root);
  if (!c || !r) return false;
  if (c === r) return true;
  return c.startsWith(r.endsWith(SEP) ? r : r + SEP);
}

/* ── the probe contract ───────────────────────────────────────────────────
   The detection asks the outside world exactly two questions: does this path
   exist, and what is inside this directory. A probe answers them; everything
   else in this file is pure.                                          */

/** A probe that knows nothing: every candidate is reported as not mounted. */
export const NULL_PROBE = Object.freeze({
  exists: () => false,
  list: () => [],
});

function safeExists(probe, p) {
  try { return !!(probe && typeof probe.exists === 'function' && probe.exists(p)); } catch { return false; }
}

function safeList(probe, p) {
  try {
    const entries = probe && typeof probe.list === 'function' ? probe.list(p) : null;
    return Array.isArray(entries) ? entries : [];
  } catch { return []; }
}

/** Normalise one directory entry to `{ name, dir }`. */
function entryOf(entry) {
  if (typeof entry === 'string') return { name: entry, dir: false };
  if (!entry || typeof entry !== 'object') return null;
  const name = String(entry.name || '');
  if (!name) return null;
  return { name, dir: !!entry.dir };
}

/* ── candidates ─────────────────────────────────────────────────────────── */

/**
 * Every location a cloud client is known to use, derived from the environment
 * and from the well-known per-user locations. Nothing here is fabricated: a
 * candidate is a path the client itself publishes or that Windows documents,
 * and whether it exists on this machine is answered by the probe, never
 * assumed.
 */
export function cloudMountCandidates({ env = {}, home = '' } = {}) {
  const out = [];
  const add = (provider, path, source) => {
    const p = normalizePath(path);
    if (!p) return;
    out.push({ provider, label: PROVIDER_LABEL[provider] || provider, path: p, source });
  };
  const H = normalizePath(home || env.USERPROFILE || env.HOME || '');
  for (const [provider, names] of Object.entries(ENV_SOURCES)) {
    for (const name of names) {
      const value = env[name];
      if (value) add(provider, value, `env:${name}`);
    }
  }
  if (H) {
    add('onedrive', joinPath(H, 'OneDrive'), 'wellknown:%USERPROFILE%\\OneDrive');
    add('dropbox', joinPath(H, 'Dropbox'), 'wellknown:%USERPROFILE%\\Dropbox');
    add('googledrive', joinPath(H, 'Google Drive'), 'wellknown:%USERPROFILE%\\Google Drive');
    add('googledrive', joinPath(H, 'AppData', 'Local', 'Google', 'DriveFS'), 'wellknown:%LOCALAPPDATA%\\Google\\DriveFS');
    add('icloud', joinPath(H, 'iCloudDrive'), 'wellknown:%USERPROFILE%\\iCloudDrive');
    add('box', joinPath(H, 'Box'), 'wellknown:%USERPROFILE%\\Box');
    add('pcloud', joinPath(H, 'pCloudDrive'), 'wellknown:%USERPROFILE%\\pCloudDrive');
  }
  // Dropbox and OneDrive can live side by side: the business client keeps its
  // folder inside the personal OneDrive root.
  const oneDrive = env.OneDrive || env.OneDriveCommercial || env.OneDriveConsumer;
  if (oneDrive) add('dropbox', joinPath(oneDrive, 'Dropbox'), 'wellknown:%OneDrive%\\Dropbox');
  // One path, one candidate: the same folder found twice is one mount.
  const seen = new Set();
  return out.filter((c) => {
    const key = pathKey(c.path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The provider a folder name suggests ('OneDrive - Acme Corp' → onedrive). */
export function providerForName(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('onedrive')) return 'onedrive';
  if (n.includes('dropbox')) return 'dropbox';
  if (n.includes('google drive') || n.includes('googledrive') || n.includes('gdrive')) return 'googledrive';
  if (n.includes('icloud')) return 'icloud';
  if (n.includes('pcloud')) return 'pcloud';
  if (/(^|[\s\-_])box($|[\s\-_])/.test(n)) return 'box';
  return 'cloud';
}

/* ── detection ──────────────────────────────────────────────────────────── */

/**
 * Find the cloud folders this machine has.
 *
 * Two sources, merged:
 *   1. the locations the clients publish (env vars, well-known paths) — each
 *      one is reported with the observed answer to "does it exist";
 *   2. a bounded scan for a sync marker folder (`.onedrive`, `.dropbox`,
 *      `.icloud`, `.google-drive`) — the folder that CONTAINS the marker is
 *      the mount root, which is how a business OneDrive named
 *      "OneDrive - Acme Corp" is found even when no env var points at it.
 *
 * Pure: the environment and the filesystem arrive as arguments, so the whole
 * detection can be exercised without touching the machine it runs on.
 *
 * @returns {Array<{provider:string,label:string,path:string,exists:boolean,
 *                  state:'mounted'|'not-mounted',marker:string|null,
 *                  source:string,kind:'provider'|'marker'}>}
 */
export function detectCloudMounts({
  env = {},
  home = '',
  scanRoots = [],
  probe = NULL_PROBE,
  maxDepth = 3,
  maxDirs = 400,
} = {}) {
  const mounts = [];
  const seen = new Set();
  const add = (mount) => {
    const key = `${mount.provider}|${pathKey(mount.path)}`;
    if (seen.has(key)) return;
    seen.add(key);
    mounts.push(mount);
  };
  for (const cand of cloudMountCandidates({ env, home })) {
    const exists = safeExists(probe, cand.path);
    add({
      provider: cand.provider,
      label: cand.label,
      path: cand.path,
      exists,
      state: exists ? 'mounted' : 'not-mounted',
      marker: null,
      source: cand.source,
      kind: 'provider',
    });
  }
  for (const root of scanRoots || []) {
    for (const hit of scanForMarkers(root, { probe, maxDepth, maxDirs })) {
      const exists = safeExists(probe, hit.path);
      add({
        provider: hit.provider,
        label: PROVIDER_LABEL[hit.provider] || hit.provider,
        path: hit.path,
        exists,
        state: exists ? 'mounted' : 'not-mounted',
        marker: hit.marker,
        source: `marker:${hit.marker}`,
        kind: 'marker',
      });
    }
  }
  return mounts;
}

/** Walk a tree looking for a sync marker folder; report its container. */
function scanForMarkers(root, { probe, maxDepth, maxDirs }) {
  const found = [];
  const start = normalizePath(root);
  if (!start) return found;
  let visited = 0;
  const walk = (dir, depth) => {
    if (depth > maxDepth || visited >= maxDirs) return;
    visited++;
    const entries = safeList(probe, dir).map(entryOf).filter(Boolean);
    const names = entries.map((e) => e.name.toLowerCase());
    for (const marker of CLOUD_MARKERS) {
      if (!names.includes(marker)) continue;
      found.push({ path: dir, marker, provider: MARKER_PROVIDER[marker] || providerForName(baseName(dir)) });
    }
    if (depth === maxDepth) return;
    for (const e of entries) {
      if (!e.dir) continue;
      walk(joinPath(dir, e.name), depth + 1);
    }
  };
  walk(start, 0);
  return found;
}

/**
 * Which provider a file belongs to, given the mounts that were detected.
 * The deepest matching mount wins: a file in OneDrive\\Dropbox is a Dropbox
 * file that happens to sit inside a OneDrive folder.
 *
 * @returns {{provider:string,label:string,mount:string}|null}
 */
export function mountedProviderFor(filePath, mounts = null) {
  const target = normalizePath(filePath || '');
  if (!target) return null;
  let best = null;
  for (const m of mounts || []) {
    if (!m || !m.path || !m.exists) continue;
    if (!pathStartsWith(target, m.path)) continue;
    if (!best || normalizePath(m.path).length > normalizePath(best.path).length) best = m;
  }
  return best ? { provider: best.provider, label: best.label, mount: best.path } : null;
}

/** Every PDF under a mount folder, for the "open from a cloud folder" list. */
export function listCloudPdfs({ mountPath = '', probe = NULL_PROBE, maxDepth = 4, limit = 200 } = {}) {
  const root = normalizePath(mountPath);
  if (!root) return [];
  const out = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || out.length >= limit) return;
    for (const entry of safeList(probe, dir).map(entryOf).filter(Boolean)) {
      const full = joinPath(dir, entry.name);
      if (entry.dir) {
        if (!entry.name.startsWith('.')) walk(full, depth + 1);
        continue;
      }
      if (/\.pdf$/i.test(entry.name)) out.push({ path: full, name: entry.name });
    }
  };
  walk(root, 0);
  return out.slice(0, limit);
}

/* ── the app-facing detection ──────────────────────────────────────────────
   The renderer cannot list a directory by itself, so the bridge is asked for
   the two things it can know: the cloud environment variables and whether a
   path exists. When the main process exposes a directory listing
   (window.api.listDir) the marker scan runs too; without it only the
   well-known candidates can be checked, and the answer says so.          */

/** The environment the main process is willing to share, cloud vars only. */
async function readCloudEnv(api) {
  if (api && typeof api.cloudEnv === 'function') {
    try {
      const res = await api.cloudEnv();
      if (res && res.env && typeof res.env === 'object') return res.env;
    } catch { /* the bridge does not offer it */ }
  }
  return {};
}

async function bridgeExists(api, p) {
  if (!api) return false;
  // A mount root is a folder the sync client publishes, not a user file, so it
  // is checked through the dedicated bridge: `fs:exists` needs a prior grant
  // (the user opened or dropped the file) and a mount root never has one.
  if (typeof api.cloudPathExists === 'function') {
    try { return !!(await api.cloudPathExists(p)); } catch { /* fall through */ }
  }
  if (typeof api.fileExists !== 'function') return false;
  try { return !!(await api.fileExists(p)); } catch { return false; }
}

/**
 * Detect the mounts from inside the running app.
 * @returns {Promise<Array<{provider,label,path,exists,state,marker,source,kind}>>}
 */
export async function detectMountsInApp({ scanRoots = [], maxDepth = 3, maxDirs = 400 } = {}) {
  const api = (typeof window !== 'undefined' && window.api) || null;
  if (!api) return [];
  const env = await readCloudEnv(api);
  const home = env.USERPROFILE || env.HOME || '';
  const candidates = cloudMountCandidates({ env, home });
  const known = new Map();
  for (const cand of candidates) known.set(pathKey(cand.path), await bridgeExists(api, cand.path));
  const listDir = typeof api.listDir === 'function' ? api.listDir : null;
  const tree = listDir ? await collectTree(scanRoots, listDir, { maxDepth, maxDirs }) : { dirs: new Set(), files: new Set(), entries: new Map() };
  const probe = {
    exists: (p) => {
      const key = pathKey(p);
      if (known.has(key)) return known.get(key);
      return tree.dirs.has(key) || tree.files.has(key);
    },
    list: (p) => tree.entries.get(pathKey(p)) || [],
  };
  return detectCloudMounts({ env, home, scanRoots, probe, maxDepth, maxDirs });
}

/** Collect a directory tree asynchronously, so the pure detection can use it. */
async function collectTree(roots, listDir, { maxDepth, maxDirs }) {
  const dirs = new Set();
  const files = new Set();
  const entries = new Map();
  let visited = 0;
  const walk = async (dir, depth) => {
    if (depth > maxDepth || visited >= maxDirs) return;
    visited++;
    let list = [];
    try { list = (await listDir(dir)) || []; } catch { return; }
    const parsed = list.map(entryOf).filter(Boolean);
    entries.set(pathKey(dir), parsed);
    dirs.add(pathKey(dir));
    for (const e of parsed) {
      const full = joinPath(dir, e.name);
      if (e.dir) await walk(full, depth + 1);
      else files.add(pathKey(full));
    }
  };
  for (const root of roots || []) await walk(normalizePath(root), 0);
  return { dirs, files, entries };
}

/**
 * Every PDF inside a mounted cloud folder, listed from the running app.
 *
 * The bridge can only list one directory at a time and it is asynchronous, so
 * the tree is collected first and the (synchronous) pure lister is then fed
 * from that snapshot.
 *
 * @returns {Promise<Array<{path:string,name:string}>>}
 */
export async function listCloudPdfsInApp({ mountPath = '', maxDepth = 3, limit = 100 } = {}) {
  const root = normalizePath(mountPath);
  const api = (typeof window !== 'undefined' && window.api) || null;
  if (!root || !api || typeof api.listDir !== 'function') return [];
  const tree = await collectTree([root], (dir) => api.listDir(dir), { maxDepth, maxDirs: 400 });
  const probe = {
    exists: (p) => tree.dirs.has(pathKey(p)) || tree.files.has(pathKey(p)),
    list: (p) => tree.entries.get(pathKey(p)) || [],
  };
  return listCloudPdfs({ mountPath: root, probe, maxDepth, limit });
}

/* ── DESKTOP half — open in place ───────────────────────────────────────── */

/**
 * Open a PDF that lives in a mounted cloud folder, and keep its path.
 *
 * The path is the whole point: the document is opened through the app's own
 * openDocFromPath (imported lazily, so app.js may import this module without
 * an import cycle), which stores the absolute path on the document. A later
 * save writes back to that same path — no copy is made anywhere.
 *
 * openDocFromPath resolves with nothing, so the opened document is read from
 * the store — the same way automation.js does it — and the path it carries is
 * checked against the file that was asked for.
 *
 * @returns {Promise<{path:string,name:string,pages:number,provider:string|null}>}
 */
export async function openFromCloudMount(filePath, { app = null, mounts = null, provider = null } = {}) {
  const target = String(filePath || '');
  if (!target) throw new Error('A file path is required.');
  const mod = app || await import('./app.js');
  await mod.openDocFromPath(target);
  const { activeDoc } = await import('./store.js');
  const doc = activeDoc();
  if (!doc) throw new Error(`Could not open ${target}.`);
  const resolved = doc.path || target;
  if (pathKey(resolved) !== pathKey(target)) {
    throw new Error(`The document that opened is ${resolved}, not ${target}.`);
  }
  let found = provider ? { provider } : null;
  if (!found) {
    const list = mounts || await detectMountsInApp();
    found = mountedProviderFor(resolved, list);
  }
  return {
    path: resolved,
    name: doc.name || baseName(resolved),
    pages: doc.numPages || 0,
    provider: found ? found.provider : null,
  };
}

/**
 * Save the document back to the path it was opened from.
 *
 * This is NOT a second save path: it calls the app's own saveDoc(), which
 * already writes to doc.path (app.js: writeFile(doc.path, bytes)). The only
 * thing added here is the answer to "which cloud folder is this?" so the UI
 * can say where the file went.
 */
export async function saveToOriginalPath(doc, { app = null, mounts = null } = {}) {
  const mod = app || await import('./app.js');
  const target = doc && doc.path;
  if (!target) {
    return { saved: false, path: null, provider: null, reason: 'This document has no path — choose a location with Save As.' };
  }
  const saved = await mod.saveDoc(doc);
  const list = mounts || await detectMountsInApp();
  const found = mountedProviderFor(target, list);
  return { saved: !!saved, path: target, provider: found ? found.provider : null };
}

/* ── WEB half — File System Access ───────────────────────────────────────── */

export const PDF_ACCEPT = { 'application/pdf': ['.pdf'] };

/**
 * Ask the browser for a PDF and keep the handle to it.
 *
 * A FileSystemFileHandle is a live reference to the file the user picked, so
 * the edited bytes can be written back to that same file with
 * createWritable() — the browser's equivalent of saving in place. Nothing is
 * uploaded: the file never leaves the machine.
 *
 * @returns {Promise<{mode:'picker'|'download-fallback'|'cancelled',
 *                    handle?:FileSystemFileHandle,handles?:FileSystemFileHandle[],
 *                    file?:File,name?:string,reason?:string}>}
 */
export async function openWithFileSystemAccess({
  accept = PDF_ACCEPT,
  multiple = false,
  win = (typeof window !== 'undefined' ? window : null),
} = {}) {
  if (!win || typeof win.showOpenFilePicker !== 'function') {
    return {
      mode: 'download-fallback',
      reason: 'This browser has no File System Access API (Firefox and Safari do not implement it), so the file is edited in the browser and downloaded back.',
    };
  }
  let handles = [];
  try {
    handles = await win.showOpenFilePicker({
      multiple,
      types: [{ description: 'PDF Document', accept }],
    });
  } catch (err) {
    if (err && err.name === 'AbortError') return { mode: 'cancelled' };
    return { mode: 'download-fallback', reason: String(err && err.message ? err.message : err) };
  }
  const list = Array.isArray(handles) ? handles : [handles].filter(Boolean);
  const first = list[0];
  if (!first) return { mode: 'cancelled' };
  let file = null;
  try { file = await first.getFile(); } catch { file = null; }
  return {
    mode: 'picker',
    handle: first,
    handles: list,
    file,
    name: first.name || (file && file.name) || 'document.pdf',
  };
}

/**
 * Write bytes back to the file a handle points at — in place, in the folder
 * the file already lives in.
 */
export async function writeBackInPlace(handle, bytes) {
  if (!handle || typeof handle.createWritable !== 'function') {
    return { ok: false, error: 'There is no file handle to write back to.' };
  }
  let writable = null;
  try {
    writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  } catch (err) {
    try { if (writable && typeof writable.abort === 'function') await writable.abort(); } catch { /* already closed */ }
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return { ok: true, bytes: bytes ? bytes.length : 0, path: handle.name || null };
}

/* ── the menu action ─────────────────────────────────────────────────────── */

/**
 * File ▸ Open from Cloud Folder…
 *
 * Lists the PDFs inside every mounted cloud folder and opens the chosen one
 * in place. The document keeps its absolute path, so a save writes back to the
 * same file — the whole point of this feature.
 */
export async function openCloudFromMenu() {
  /* Two separate awaited imports rather than one Promise.all: the audit
     script (scripts/audit-imports.mjs) binds the names of
     `const { x } = await import(...)` but cannot see the names inside an
     array pattern, and a false positive here would add a finding to a
     pre-existing gate. Both modules are already in the renderer's module
     graph, so the two awaits cost nothing. */
  const { showModal } = await import('./dialog.js');
  const { el, toast } = await import('./util.js');
  const mounts = (await detectMountsInApp()).filter((m) => m.exists);
  if (!mounts.length) {
    toast('No cloud folder is mounted on this machine', 'info');
    return null;
  }
  // Ask the bridge for each mount's contents, then list the PDFs inside it.
  const rows = [];
  for (const m of mounts) {
    let pdfs = [];
    try { pdfs = await listCloudPdfsInApp({ mountPath: m.path, maxDepth: 3, limit: 100 }); } catch { pdfs = []; }
    for (const pdf of pdfs) rows.push({ ...pdf, provider: m.label, mount: m.path });
  }
  let chosen = null;
  const picked = await showModal({
    title: 'Open from a cloud folder',
    width: 'wide',
    body: (b) => {
      b.appendChild(el('p', {
        class: 'cloud-hint',
        text: 'The file is edited where it lives — a save writes back to the same folder. Nothing is uploaded.',
      }));
      if (!rows.length) {
        b.appendChild(el('p', {
          class: 'cloud-hint',
          text: `No PDF was found in ${mounts.map((m) => m.label).join(', ')}.`,
        }));
        return;
      }
      const list = el('div', { class: 'cloud-list' });
      for (const row of rows) {
        const btn = el('button', { class: 'cloud-item', type: 'button' }, [
          el('span', { class: 'cloud-name', text: row.name }),
          el('span', { class: 'cloud-meta', text: `${row.provider} · ${row.path}` }),
        ]);
        btn.onclick = () => {
          chosen = row;
          list.querySelectorAll('.cloud-item').forEach((n) => n.classList.remove('is-picked'));
          btn.classList.add('is-picked');
        };
        list.appendChild(btn);
      }
      b.appendChild(list);
    },
    buttons: [
      { label: 'Cancel', value: null },
      { label: 'Open', value: 'open', kind: 'primary', default: true },
    ],
  });
  if (picked !== 'open' || !chosen) {
    if (picked === 'open') toast('Pick a file first', 'info');
    return null;
  }
  return openFromCloudMount(chosen.path);
}
