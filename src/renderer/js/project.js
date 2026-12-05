/**
 * Local project workspace — the project model and its storage.
 *
 * A project is a FOLDER on the user's disk plus one manifest file inside it
 * (`aipdf-project.json`). The manifest is the single source of truth: the
 * project's name, the document list (path, title, order) and a schema version
 * live there and nowhere else. Nothing is written to a hidden location —
 * the user picks the folder and the manifest lands inside it.
 *
 * Everything here is local. There is no account, no server, no telemetry and
 * no sync. The text that ends up in a deliverable is extracted on this
 * machine with pdf.js (`extractDocument`); no model and no service is
 * involved, so a project can be built and exported with the network off.
 *
 * The text extraction keeps the font size and the position of every run, so
 * a deliverable can preserve heading levels instead of flattening the
 * document to body text. See `shapeDocument` for the rule.
 */

import { loadPdfBytes } from './viewer.js';
import { el, toast, uid } from './util.js';
import { showModal, formRow } from './dialog.js';

export const PROJECT_MANIFEST = 'aipdf-project.json';
export const PROJECT_SCHEMA = 1;

/* ── Path helpers ──────────────────────────────────────────────────────────
   The renderer has no Node `path`, and it has to work for Windows paths and
   POSIX paths alike (the same module ships in the web edition).            */

export function dirName(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  if (i < 0) return '.';
  if (i === 0) return s.slice(0, 1);
  return s.slice(0, i);
}

export function baseName(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i < 0 ? s : s.slice(i + 1);
}

export function joinPath(dir, name) {
  const d = String(dir || '');
  if (!d) return String(name || '');
  if (d.endsWith('/') || d.endsWith('\\')) return d + String(name || '');
  const sep = d.includes('\\') && !d.includes('/') ? '\\' : '/';
  return d + sep + String(name || '');
}

export function isAbsolutePath(p) {
  const s = String(p || '');
  return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/') || s.startsWith('\\\\');
}

/** "report.pdf" → "report" — the title a document carries before the user
 *  renames it. */
function titleFromPath(p) {
  return baseName(p).replace(/\.pdf$/i, '') || baseName(p) || 'Document';
}

/* ── Filesystem adapter ───────────────────────────────────────────────────
   The renderer reaches the disk through the Electron bridge (`window.api`).
   That bridge already replaces a file atomically: main.js writes a temp
   sibling, flushes it and renames it onto the target, so a manifest write
   is crash-safe without a second rename of our own. A Node adapter can be
   injected (tests, the headless gates); it does the temp+rename dance
   itself and is the only path that renames explicitly.                   */

let adapter = null;

export function setProjectFs(next) {
  adapter = next || null;
}

function bridge() {
  return (typeof window !== 'undefined' && window.api) ? window.api : null;
}

function fs() {
  if (adapter) return adapter;
  const api = bridge();
  if (!api) throw new Error('No filesystem bridge is available.');
  return {
    async readBytes(p) {
      const res = await api.readFile(p);
      if (!res || !res.ok) throw new Error((res && res.error) || `Could not read ${p}.`);
      return new Uint8Array(res.data);
    },
    async writeBytes(p, bytes) {
      const res = await api.writeFile(p, bytes);
      if (!res || !res.ok) throw new Error((res && res.error) || `Could not write ${p}.`);
      return res;
    },
    async exists(p) {
      return !!(await api.fileExists(p));
    },
  };
}

const encoder = new TextEncoder();

export function encodeText(text) {
  return encoder.encode(String(text == null ? '' : text));
}

/** Write a file so a crash can never leave a half-written manifest. */
async function writeAtomic(path, bytes) {
  const f = fs();
  if (typeof f.rename === 'function') {
    const tmp = `${path}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await f.writeBytes(tmp, bytes);
    await f.rename(tmp, path);
    return;
  }
  await f.writeBytes(path, bytes);
}

/* ── Manifest ───────────────────────────────────────────────────────────────
   The manifest is the project's only state. Reading it back is the same
   operation the panel and the export use, so what the API returns and what
   is on disk cannot drift.                                               */

function emptyManifest(name) {
  const now = new Date().toISOString();
  return {
    schema: PROJECT_SCHEMA,
    name: name || 'Untitled project',
    created: now,
    updated: now,
    documents: [],
  };
}

function normalizeManifest(raw, manifestPath) {
  const m = raw && typeof raw === 'object' ? raw : {};
  const schema = Number(m.schema) || PROJECT_SCHEMA;
  // A manifest written by a newer build is refused rather than half-read:
  // the field names it uses may not mean what this build expects.
  if (schema > PROJECT_SCHEMA) {
    throw new Error(`This project was written by a newer version of AiPDF Editor (manifest schema ${schema}; this build reads ${PROJECT_SCHEMA}).`);
  }
  const docs = Array.isArray(m.documents) ? m.documents : [];
  return {
    schema,
    name: String(m.name || 'Untitled project'),
    created: m.created || new Date().toISOString(),
    updated: m.updated || new Date().toISOString(),
    manifestPath: manifestPath || m.manifestPath || null,
    dir: manifestPath ? dirName(manifestPath) : (m.dir || null),
    documents: docs.map((d, i) => ({
      id: String(d.id || uid('doc')),
      path: String(d.path || ''),
      title: String(d.title || titleFromPath(d.path || '')),
      order: Number.isFinite(Number(d.order)) ? Number(d.order) : i,
      pages: Number(d.pages) || 0,
      bytes: Number(d.bytes) || 0,
      added: d.added || new Date().toISOString(),
    })).sort((a, b) => a.order - b.order),
  };
}

/** Read a manifest off disk. Throws when it is missing or unreadable. */
export async function readManifest(manifestPath) {
  const p = String(manifestPath || '');
  if (!p) throw new Error('A manifest path is required.');
  const bytes = await fs().readBytes(p);
  let raw = null;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch (err) {
    throw new Error(`The project manifest at ${p} is not valid JSON: ${err.message}`);
  }
  return normalizeManifest(raw, p);
}

/** Write the manifest back. The project object is updated in place. */
export async function saveProject(project) {
  if (!project) throw new Error('A project is required.');
  project.updated = new Date().toISOString();
  const manifest = {
    schema: project.schema || PROJECT_SCHEMA,
    name: project.name,
    created: project.created,
    updated: project.updated,
    documents: project.documents.map((d, i) => ({
      id: d.id,
      path: d.path,
      title: d.title,
      order: Number.isFinite(Number(d.order)) ? Number(d.order) : i,
      pages: d.pages || 0,
      bytes: d.bytes || 0,
      added: d.added,
    })),
  };
  await writeAtomic(project.manifestPath, encodeText(JSON.stringify(manifest, null, 2)));
  return project;
}

/* ── Project lifecycle ──────────────────────────────────────────────────── */

/** Create a project in a folder the user picked. The manifest is written
 *  inside that folder; nothing is created anywhere else. `manifestPath`
 *  overrides the default name, so a user who renamed the file in the save
 *  dialog still gets the manifest written exactly where they pointed. */
export async function createProject({ dir, name, manifestPath } = {}) {
  const folder = String(dir || '').trim();
  if (!folder) throw new Error('A project folder is required.');
  if (!isAbsolutePath(folder)) throw new Error('The project folder must be an absolute path.');
  const mp = manifestPath ? String(manifestPath) : joinPath(folder, PROJECT_MANIFEST);
  const manifest = emptyManifest(name || baseName(folder) || 'Untitled project');
  const project = normalizeManifest(manifest, mp);
  await writeAtomic(mp, encodeText(JSON.stringify({
    schema: project.schema,
    name: project.name,
    created: project.created,
    updated: project.updated,
    documents: [],
  }, null, 2)));
  return project;
}

/** Open an existing project — by its folder or by its manifest path. */
export async function openProject({ dir, manifestPath } = {}) {
  const p = manifestPath ? String(manifestPath) : joinPath(String(dir || ''), PROJECT_MANIFEST);
  return readManifest(p);
}

/* ── Documents ───────────────────────────────────────────────────────────── */

/** Add a document by absolute path. The page count is read locally with
 *  pdf.js and cached in the manifest. A file that cannot be read (moved,
 *  refused by the filesystem grant) is still recorded, with the reason, so
 *  one bad path never takes the rest of the project down. */
export async function addDocument(project, filePath) {
  if (!project) throw new Error('A project is required.');
  const p = String(filePath || '').trim();
  if (!p) throw new Error('A document path is required.');
  let bytes = null;
  let error = '';
  try {
    bytes = await fs().readBytes(p);
  } catch (err) {
    error = String((err && err.message) || err);
  }
  let pages = 0;
  if (bytes) {
    try {
      pages = await pageCount(bytes);
    } catch (err) {
      error = String((err && err.message) || err);
    }
  }
  const doc = {
    id: uid('doc'),
    path: p,
    title: titleFromPath(p),
    order: project.documents.length,
    pages,
    bytes: bytes ? bytes.length : 0,
    added: new Date().toISOString(),
    error,
  };
  project.documents.push(doc);
  project.documents.sort((a, b) => a.order - b.order);
  await saveProject(project);
  return doc;
}

/** Remove a document from the project. The file on disk is untouched. */
export async function removeDocument(project, id) {
  if (!project) throw new Error('A project is required.');
  const before = project.documents.length;
  project.documents = project.documents.filter((d) => d.id !== id);
  if (project.documents.length === before) return false;
  project.documents.forEach((d, i) => { d.order = i; });
  await saveProject(project);
  return true;
}

/** Reorder the documents. `ids` is the wanted order; anything left out keeps
 *  its relative position at the end. */
export async function reorderDocuments(project, ids) {
  if (!project) throw new Error('A project is required.');
  const want = Array.isArray(ids) ? ids.map(String) : [];
  const byId = new Map(project.documents.map((d) => [d.id, d]));
  const ordered = [];
  for (const id of want) {
    const d = byId.get(id);
    if (d && !ordered.includes(d)) { ordered.push(d); byId.delete(id); }
  }
  for (const d of project.documents) if (byId.has(d.id)) ordered.push(d);
  project.documents = ordered;
  project.documents.forEach((d, i) => { d.order = i; });
  await saveProject(project);
  return project;
}

/** The document list, with the page count each document has. */
export function listDocuments(project) {
  if (!project) return [];
  return project.documents.map((d) => ({
    id: d.id,
    path: d.path,
    title: d.title,
    order: d.order,
    pages: d.pages || 0,
    bytes: d.bytes || 0,
    added: d.added,
    error: d.error || '',
  }));
}

/* ── Text extraction (local, pdf.js) ─────────────────────────────────────── */

/** How many pages a PDF has. Read locally; no service is contacted. */
export async function pageCount(bytes) {
  const pdf = await loadPdfBytes(bytes.slice(0));
  try {
    return pdf.numPages;
  } finally {
    try { await pdf.destroy(); } catch { /* already gone */ }
  }
}

/** The font size of a text run, taken from the PDF text matrix. pdf.js uses
 *  the very same value for its text layer (‖(c, d)‖ of the matrix). */
function runSize(item) {
  const t = item.transform;
  if (!t) return Number(item.height) || 10;
  const size = Math.hypot(t[2], t[3]);
  return size > 0.01 ? size : (Number(item.height) || 10);
}

/** Join two runs of one line. PDF text usually carries its own spaces; the
 *  gap test is the fallback for producers that position each word on its
 *  own. */
function needsSpace(line, item) {
  const prev = line.runs[line.runs.length - 1];
  if (!prev) return false;
  if (/\s$/.test(prev.text)) return false;
  if (/^\s/.test(item.str)) return false;
  const prevEnd = prev.x + (prev.width || 0);
  const gap = item.x - prevEnd;
  return gap > line.size * 0.16;
}

/** Group the text runs of a page into lines. The stream order is the reading
 *  order; a line breaks when the baseline moves or the producer says so. */
function groupLines(items) {
  const lines = [];
  let cur = null;
  for (const item of items || []) {
    const str = String(item.str == null ? '' : item.str);
    if (!str) {
      if (item.hasEOL) cur = null;
      continue;
    }
    const t = item.transform || [1, 0, 0, 1, 0, 0];
    const size = runSize(item);
    const x = t[4];
    const y = t[5];
    const tol = Math.max(1.2, size * 0.45);
    const moved = cur && (cur.y == null || Math.abs(y - cur.y) > tol);
    if (!cur || moved) {
      cur = { y, x, size, text: '', runs: [] };
      lines.push(cur);
    }
    if (needsSpace(cur, { ...item, x })) cur.text += ' ';
    cur.text += str;
    cur.runs.push({ text: str, size, x, y, width: Number(item.width) || 0 });
    if (size > cur.size) cur.size = size;
    if (item.hasEOL) cur = null;
  }
  return lines
    .map((l) => ({ ...l, text: l.text.replace(/[ \t]{2,}/g, ' ').trim() }))
    .filter((l) => l.text.length > 0);
}

/** The document's body size: the font size that carries the most characters
 *  (sizes bucketed to half a point so near-identical sizes agree). */
export function bodySize(lines) {
  const buckets = new Map();
  for (const l of lines) {
    const key = Math.round(l.size * 2) / 2;
    buckets.set(key, (buckets.get(key) || 0) + l.text.length);
  }
  let best = null;
  let bestChars = 0;
  for (const [size, chars] of buckets) {
    if (chars > bestChars) { bestChars = chars; best = size; }
  }
  return best || 10;
}

/** Heading thresholds, as multiples of the document's body size. A run has
 *  to be MATERIALLY larger to count as a heading, or the body of a dense
 *  page would break into headings at every hair's breadth. */
export const HEADING_RATIOS = { 1: 1.9, 2: 1.45, 3: 1.15 };

/** Turn the extracted lines into the block list a deliverable is built from.
 *  The first level-1 heading of a document is its title and is consumed by
 *  the caller; the remaining headings drop one level so the hierarchy sits
 *  under the document. */
export function shapeDocument(doc, pages) {
  const lines = [];
  for (const page of pages || []) {
    for (const line of page.lines || []) {
      lines.push({ ...line, page: page.number });
    }
  }
  const body = bodySize(lines);
  const blocks = [];
  let title = '';
  for (const line of lines) {
    const ratio = body > 0 ? line.size / body : 1;
    let level = 0;
    if (ratio >= HEADING_RATIOS[1]) level = 1;
    else if (ratio >= HEADING_RATIOS[2]) level = 2;
    else if (ratio >= HEADING_RATIOS[3]) level = 3;
    const text = line.text.trim();
    if (!text) continue;
    if (level === 1 && !title) {
      title = text;
      continue;
    }
    if (level > 0) {
      blocks.push({ type: 'heading', level: Math.max(1, level - 1), text, page: line.page, size: line.size });
      continue;
    }
    const prev = blocks[blocks.length - 1];
    if (prev && prev.type === 'paragraph') {
      prev.text += ' ' + text;
      continue;
    }
    blocks.push({ type: 'paragraph', text, page: line.page, size: line.size });
  }
  const chars = blocks.reduce((n, b) => n + b.text.length, 0);
  return {
    id: doc && doc.id,
    title: title || (doc && doc.title) || 'Document',
    path: doc && doc.path,
    pages: (pages || []).length,
    blocks,
    chars,
    bodySize: body,
  };
}

/** Extract one document: text, heading levels and page count, all read
 *  locally from the PDF's own text layer. */
export async function extractDocument(project, doc) {
  const bytes = await fs().readBytes(doc.path);
  const pdf = await loadPdfBytes(bytes.slice(0));
  const pages = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent({ normalizeWhitespace: false, includeMarkedContent: false });
      pages.push({ number: i, lines: groupLines(tc.items || []) });
    }
  } finally {
    try { await pdf.destroy(); } catch { /* already gone */ }
  }
  return shapeDocument(doc, pages);
}

/* ── Collecting a project for export ───────────────────────────────────────
   Extraction is the slow part, so the result is cached per manifest
   revision. The manifest's `updated` stamp changes on every edit, so a
   changed project is never served from the cache.                          */

const collectCache = new Map();
const COLLECT_CACHE_MAX = 4;

/** Read every document of the project and shape it into blocks. */
export async function collectProject(project, opts = {}) {
  if (!project) throw new Error('A project is required.');
  const key = `${project.manifestPath}|${project.updated || ''}`;
  const hit = collectCache.get(key);
  if (hit && !opts.fresh) return hit;

  const documents = [];
  for (const doc of project.documents) {
    let extracted = null;
    let error = '';
    try {
      extracted = await extractDocument(project, doc);
    } catch (err) {
      error = String((err && err.message) || err);
    }
    documents.push({
      id: doc.id,
      path: doc.path,
      title: (extracted && extracted.title) || doc.title,
      pages: (extracted && extracted.pages) || doc.pages || 0,
      chars: (extracted && extracted.chars) || 0,
      blocks: (extracted && extracted.blocks) || [],
      error,
    });
  }

  const report = {
    documents: documents.length,
    pages: documents.reduce((n, d) => n + (d.pages || 0), 0),
    characters: documents.reduce((n, d) => n + (d.chars || 0), 0),
    empty: documents.filter((d) => !d.chars).map((d) => d.title),
    errors: documents.filter((d) => d.error).map((d) => `${d.title}: ${d.error}`),
  };
  const value = { title: project.name, documents, report };
  collectCache.set(key, value);
  while (collectCache.size > COLLECT_CACHE_MAX) {
    collectCache.delete(collectCache.keys().next().value);
  }
  return value;
}

/** Forget the cached extraction of a project (after an edit). */
export function invalidateProject(project) {
  if (!project) return;
  collectCache.delete(`${project.manifestPath}|${project.updated || ''}`);
}

/* ── The current project (panel state) ───────────────────────────────────── */

let currentProject = null;

export function getCurrentProject() {
  return currentProject;
}

export function setCurrentProject(project) {
  currentProject = project || null;
  invalidateProject(currentProject);
  return currentProject;
}

/* ── Panel ─────────────────────────────────────────────────────────────────
   The Project panel. It is registered through the global side-panel table
   (the same convention assurance.js uses), so sidebar.js never has to
   import this module.                                                   */

function panelButton(label, title, onClick, cls = '') {
  const b = el('button', { class: `pj-btn ${cls}`.trim(), type: 'button', title, 'aria-label': title, text: label });
  b.onclick = onClick;
  return b;
}

async function pickFolder() {
  const api = (typeof window !== 'undefined' && window.api) ? window.api : null;
  if (!api) return null;
  // The project is a FOLDER, so the folder picker is the right one: the main
  // process grants that folder for the session, which is what keeps the
  // documents inside it readable after the project is reopened.
  if (typeof api.openDirDialog === 'function') {
    const dir = await api.openDirDialog({ title: 'Choose the project folder' });
    return dir ? { dir: String(dir), manifestPath: joinPath(String(dir), PROJECT_MANIFEST) } : null;
  }
  // The browser edition has no folder picker: the user points at the manifest
  // itself instead.
  const picked = await api.openDialog({
    title: 'Open a project — choose its aipdf-project.json',
    filters: [{ name: 'AiPDF project', extensions: ['json'] }, { name: 'All Files', extensions: ['*'] }],
  });
  if (!picked || !picked.length) return null;
  return { dir: dirName(String(picked[0])), manifestPath: String(picked[0]) };
}

async function askProjectName(defaultName) {
  const input = el('input', { type: 'text', value: defaultName || '', placeholder: 'Project name' });
  const ok = await showModal({
    title: 'New project',
    body: (b) => {
      b.appendChild(el('div', { class: 'hint', text: 'The project is a folder on your disk. The manifest is written inside it — nothing is stored anywhere else.' }));
      b.appendChild(formRow('Name', input).row);
    },
    buttons: [
      { label: 'Cancel', value: false },
      { label: 'Create', value: true, kind: 'primary', default: true },
    ],
  });
  return ok ? String(input.value || '').trim() : null;
}

/** Render the Project panel into the sidebar body / tools row. */
export function renderProjectPanel(body, tools) {
  if (!body) return;
  body.innerHTML = '';
  if (tools) tools.innerHTML = '';

  const draw = () => {
    body.innerHTML = '';
    const project = getCurrentProject();
    const panel = el('div', { class: 'pj-panel' });

    if (!project) {
      panel.appendChild(el('div', { class: 'pj-empty' }, [
        el('div', { class: 'pj-empty-title', text: 'No project open' }),
        el('div', { class: 'pj-note', text: 'A project turns a set of documents into one editable deliverable — DOCX, Markdown or HTML — generated on this machine. No account, no server, no upload.' }),
      ]));
      const create = panelButton('New project…', 'Create a project folder on this machine', async () => {
        const api = (typeof window !== 'undefined' && window.api) ? window.api : null;
        if (!api) return;
        // The project lives in a folder the user picks. That folder is granted
        // for the session, so the documents inside it stay readable.
        let dir = null;
        if (typeof api.openDirDialog === 'function') {
          dir = await api.openDirDialog({ title: 'New project — choose the project folder' });
        } else {
          const target = await api.saveDialog({
            title: 'New project — choose where the project folder lives',
            defaultPath: PROJECT_MANIFEST,
            filters: [{ name: 'AiPDF project', extensions: ['json'] }],
          });
          if (target) dir = dirName(target);
        }
        if (!dir) return;
        const name = await askProjectName(baseName(dir));
        if (name == null) return;
        try {
          // The manifest is written INSIDE the folder the user chose.
          const created = await createProject({ dir, name: name || baseName(dir) });
          setCurrentProject(created);
          toast('Project created — add your documents to it', 'ok');
          draw();
        } catch (err) {
          toast('Could not create the project: ' + (err.message || err), 'err', 6000);
        }
      }, 'primary');
      panel.appendChild(el('div', { class: 'pj-actions' }, [create]));
      body.appendChild(panel);
      return;
    }

    panel.appendChild(el('div', { class: 'pj-head' }, [
      el('div', { class: 'pj-title', text: project.name }),
      el('div', { class: 'pj-path', text: project.manifestPath }),
    ]));

    const list = el('div', { class: 'pj-list' });
    if (!project.documents.length) {
      list.appendChild(el('div', { class: 'pj-note', text: 'No documents yet. Add the PDFs that make up this project.' }));
    }
    project.documents.forEach((doc, i) => {
      const item = el('div', { class: 'pj-item' }, [
        el('div', { class: 'pj-item-main' }, [
          el('div', { class: 'pj-item-title', text: doc.title }),
          el('div', { class: 'pj-item-meta', text: `${doc.pages || 0} page${doc.pages === 1 ? '' : 's'}${doc.error ? ' · unreadable' : ''}` }),
        ]),
      ]);
      const up = panelButton('↑', 'Move up', async () => {
        if (i === 0) return;
        const ids = project.documents.map((d) => d.id);
        const tmp = ids[i - 1]; ids[i - 1] = ids[i]; ids[i] = tmp;
        await reorderDocuments(project, ids);
        invalidateProject(project);
        draw();
      });
      up.disabled = i === 0;
      const down = panelButton('↓', 'Move down', async () => {
        if (i === project.documents.length - 1) return;
        const ids = project.documents.map((d) => d.id);
        const tmp = ids[i + 1]; ids[i + 1] = ids[i]; ids[i] = tmp;
        await reorderDocuments(project, ids);
        invalidateProject(project);
        draw();
      });
      down.disabled = i === project.documents.length - 1;
      const rm = panelButton('✕', 'Remove from the project', async () => {
        await removeDocument(project, doc.id);
        invalidateProject(project);
        draw();
      });
      item.appendChild(el('div', { class: 'pj-item-actions' }, [up, down, rm]));
      list.appendChild(item);
    });
    panel.appendChild(list);

    panel.appendChild(el('div', { class: 'pj-actions' }, [
      panelButton('Add documents…', 'Add PDFs to this project', async () => {
        const api = (typeof window !== 'undefined' && window.api) ? window.api : null;
        if (!api) return;
        const picked = await api.openDialog({
          title: 'Add documents to the project',
          multiSelections: true,
          filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
        });
        if (!picked || !picked.length) return;
        const failed = [];
        for (const p of picked) {
          const added = await addDocument(project, p);
          if (added && added.error) failed.push(`${baseName(p)}: ${added.error}`);
        }
        if (failed.length) {
          toast('Some documents could not be read: ' + failed[0], 'err', 7000);
        }
        invalidateProject(project);
        draw();
      }, 'primary'),
      panelButton('Export…', 'Export the project as DOCX, Markdown or HTML', async () => {
        const { exportProject } = await import('./deliverable.js');
        await exportProject(project, { pick: true });
      }),
      panelButton('Close', 'Close the project', () => {
        setCurrentProject(null);
        draw();
      }),
    ]));

    panel.appendChild(el('div', { class: 'pj-note', text: 'Generated on this machine. No account, no server, no upload.' }));
    body.appendChild(panel);
  };

  if (tools) {
    tools.appendChild(panelButton('Open…', 'Open a project from this machine', async () => {
      const picked = await pickFolder();
      if (!picked) return;
      try {
        const opened = await openProject({ dir: picked.dir, manifestPath: picked.manifestPath });
        setCurrentProject(opened);
        draw();
      } catch (err) {
        toast('Could not open the project: ' + (err.message || err), 'err', 6000);
      }
    }));
  }

  draw();
}

/** Register the panel with the app's side-panel table. The host app calls
 *  this once at boot; sidebar.js then finds the panel by its key. */
export function initProjectPanel() {
  window.__aipdfSidePanels = window.__aipdfSidePanels || {};
  window.__aipdfSidePanels.project = renderProjectPanel;
}
