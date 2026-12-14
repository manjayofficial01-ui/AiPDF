/**
 * Hot Folder — unattended batch processing of files dropped into a folder.
 *
 * Pure helpers (normalizeWatcher / summarizeRun / nextOutputPath) are
 * dependency-free for Node tests. The main-process watcher only announces
 * files in user-chosen, grant-checked directories; this module does the work
 * through the same fs:read / fs:write channels and batch recipe engine the
 * on-demand Batch Workbench uses. Purely local — nothing is uploaded.
 */

import { normalizeRecipe } from './batch-core.js';

const MAX_HISTORY = 40;

/** Coerce a stored watcher into a valid one, or null. */
export function normalizeWatcher(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const dir = String(raw.dir || '').trim();
  if (!dir) return null;
  const recipe = normalizeRecipe(raw.recipe);
  return {
    id: String(raw.id || `hot-${Date.now().toString(36)}`).slice(0, 60),
    name: String(raw.name || dir.split(/[\\/]/).pop() || 'Hot folder').slice(0, 80),
    dir,
    outDir: String(raw.outDir || '').trim(),
    recipe,
    enabled: raw.enabled !== false,
    suffix: String(raw.suffix || '-processed').slice(0, 40) || '-processed',
  };
}

export function summarizeRun(result) {
  if (!result) return { done: 0, failed: 0, total: 0 };
  const rows = Array.isArray(result.results) ? result.results : [];
  return {
    total: rows.length,
    done: rows.filter((r) => r.status === 'done').length,
    failed: rows.filter((r) => r.status === 'failed').length,
  };
}

/** `report.pdf` + `-processed` → `report-processed.pdf`, never overwriting.
 *  A collision adds ` (2)`, ` (3)`, … up to a bounded loop. */
export async function nextOutputPath(outDir, name, suffix, exists) {
  const base = String(name || 'document.pdf').replace(/\.pdf$/i, '');
  const cleanSuffix = String(suffix || '-processed');
  const candidate = (n) => `${outDir.replace(/[\\/]$/, '')}/${base}${cleanSuffix}${n > 1 ? ` (${n})` : ''}.pdf`;
  for (let n = 1; n <= 999; n++) {
    const p = candidate(n);
    // `exists` may be sync (tests) or async (fs:exists IPC); await both.
    if (typeof exists !== 'function' || !(await exists(p))) return p;
  }
  return candidate(1000);
}

/* ── Runtime (renderer only) ────────────────────────────────────────────── */

let watchers = [];
let history = [];
let started = false;
let eventOff = null;
let onUpdate = null;
// A processed file written into the watched folder is itself a new *.pdf and
// the main-process watcher will announce it back. Track our own outputs so we
// never reprocess them — without this, a Hot Folder in-place run loops forever
// producing `a-processed-processed.pdf` until the disk fills.
const generatedOutputs = new Set();

export function hotfolderState() {
  return { watchers: watchers.slice(), history: history.slice(), running: started };
}

export function subscribeHotfolder(fn) { onUpdate = typeof fn === 'function' ? fn : null; }
const changed = () => { try { onUpdate && onUpdate(hotfolderState()); } catch { /* ignore UI errors */ } };

async function persist() {
  try { await window.api.storeSet('hotfolders', watchers); } catch { /* in-memory only */ }
}

export async function initHotfolder() {
  if (started) return;
  started = true;
  try {
    const stored = (await window.api.storeGet('hotfolders', [])) || [];
    watchers = (Array.isArray(stored) ? stored : []).map(normalizeWatcher).filter(Boolean);
  } catch { watchers = []; }
  eventOff = window.api.on('hotfolder:file', handleFile);
  for (const w of watchers) if (w.enabled) await window.api.hotfolderStart(w.id, w.dir);
  changed();
}

export async function addWatcher(raw) {
  const w = normalizeWatcher(raw);
  if (!w) throw new Error('A watched folder needs a directory.');
  watchers = watchers.filter((x) => x.id !== w.id);
  watchers.push(w);
  await persist();
  if (w.enabled) {
    const res = await window.api.hotfolderStart(w.id, w.dir);
    if (res && res.ok === false) throw new Error(res.error);
  }
  changed();
  return w;
}

export async function removeWatcher(id) {
  try { await window.api.hotfolderStop(id); } catch { /* ignore */ }
  watchers = watchers.filter((w) => w.id !== id);
  await persist();
  changed();
}

export async function toggleWatcher(id, enabled) {
  const w = watchers.find((x) => x.id === id);
  if (!w) return;
  w.enabled = !!enabled;
  if (w.enabled) await window.api.hotfolderStart(w.id, w.dir);
  else await window.api.hotfolderStop(w.id);
  await persist();
  changed();
}

async function handleFile(payload) {
  // A file we just wrote to the watched folder is not new input. Consume the
  // marker once and stop — this is the self-loop guard.
  if (generatedOutputs.has(payload.path)) { generatedOutputs.delete(payload.path); return; }
  const w = watchers.find((x) => x.id === payload.id && x.enabled);
  if (!w) return;
  const record = {
    id: payload.path, file: payload.name, watcher: w.name,
    status: 'running', summary: '', error: '', at: Date.now(),
  };
  history.unshift(record);
  history = history.slice(0, MAX_HISTORY);
  changed();
  try {
    const { runBatchFile } = await import('./batch.js');
    const result = await runBatchFile(payload.path, w.recipe);
    if (result.ok === false) throw new Error(result.error || 'Processing failed.');
    const outDir = w.outDir || w.dir;
    const outPath = await nextOutputPath(outDir, payload.name, w.suffix, async (p) => {
      try { return !!(await window.api.fileExists(p)); } catch { return false; }
    });
    const save = await window.api.writeFile(outPath, result.bytes || new Uint8Array(), { backup: false });
    if (save && save.ok === false) throw new Error(save.error || 'Could not write output.');
    // Mark before recording: the watcher may fire within its 400 ms debounce.
    if (outPath !== payload.path) generatedOutputs.add(outPath);
    record.status = 'done';
    record.summary = `${result.summary || 'Processed'} → ${outPath.split(/[\\/]/).pop()}`;
  } catch (e) {
    record.status = 'failed';
    record.error = String(e && e.message ? e.message : e);
  }
  changed();
}

export function clearHotfolderHistory() {
  history = [];
  changed();
}

export function disposeHotfolder() {
  if (eventOff) { try { eventOff(); } catch { /* ignore */ } eventOff = null; }
  started = false;
}
