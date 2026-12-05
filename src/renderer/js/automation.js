/* ── Local automation surface (MCP server · command-line facade) ──────────
   The operations an external agent drives the editor through: the MCP
   server (G01) and the `aipdf-cli` facade (G13) both speak to this module.

   Two rules make an automated edit trustworthy:

   1. It runs the SAME code the UI runs. The annotation factory, the
      rotation, the page operations and the write audit are the app's own
      functions — not a second implementation that can drift from the one a
      person uses.
   2. It is verified the same way. An automated export goes through
      proofForSave() and auditBeforeWrite() exactly like a manual save, and
      an automated save that cannot prove itself is refused, never written.

   Nothing here touches the network. The module is loaded on demand by the
   local driver; the app never imports it on its own. */

import { activeDoc, pushHistory, markDirty } from './store.js';
import { TOOLS, TOOL_SPECS } from './agent.js';
import { openDocFromPath, buildDocBytes, proofForSave, auditBeforeWrite } from './app.js';
import { drainExportWarnings } from './pdfwrite.js';

/** The catalogue an external agent can call — the same specs the in-app
 *  agent uses, so there is one description of every operation. */
export function toolCatalog() {
  return TOOL_SPECS.map((t) => ({
    name: t.name,
    description: t.descr,
    inputSchema: t.parameters || { type: 'object', properties: {} },
  }));
}

/** What is open right now. */
export function documentInfo() {
  const doc = activeDoc();
  if (!doc) return null;
  return {
    name: doc.name,
    path: doc.path || null,
    pages: doc.numPages,
    currentPage: (doc.currentPage ?? 0) + 1,
    annotations: (doc.annots || []).length,
    dirty: !!doc.dirty,
    bytes: doc.bytes ? doc.bytes.length : 0,
  };
}

/**
 * Run one catalogue operation against the open document.
 * Mirrors the in-app agent's call contract: the operation gets the document,
 * the arguments and a commit callback, and every mutation lands in the
 * normal undo history.
 */
export async function callTool({ name, args = {} } = {}) {
  const doc = activeDoc();
  if (!doc || !doc.pdf) throw new Error('No document is open.');
  const fn = TOOLS[name];
  if (!fn) throw new Error(`Unknown operation '${name}'.`);
  const commits = [];
  const commit = (label, opts = {}) => {
    commits.push(label);
    if (!opts.noHistory) {
      try { pushHistory('automation: ' + label, doc); } catch { /* history full */ }
    }
    markDirty('automation', doc);
  };
  const result = await fn(doc, args || {}, { commit, progress: () => {} });
  return { result: result === undefined ? null : result, commits };
}

/** Open a document by absolute path. */
export async function openDocument({ path: filePath } = {}) {
  if (!filePath) throw new Error('A file path is required.');
  await openDocFromPath(filePath);
  const doc = activeDoc();
  if (!doc) throw new Error(`Could not open ${filePath}.`);
  return { name: doc.name, path: doc.path || filePath, pages: doc.numPages };
}

/**
 * Build the document's bytes, verify them and write them to `filePath`.
 * The order mirrors a manual save: build → trust proof → write audit →
 * write. `auditBeforeWrite` runs non-interactively, so an export that cannot
 * prove its own edits is refused instead of quietly written.
 */
export async function exportDocument({ path: filePath } = {}) {
  const doc = activeDoc();
  if (!doc) throw new Error('No document is open.');
  const built = await buildDocBytes(doc);
  const warnings = drainExportWarnings();
  const checked = await proofForSave(doc, built, undefined, { interactive: false });
  if (!checked) throw new Error('The save was blocked by the redaction / trust check.');
  await auditBeforeWrite(doc, checked, warnings, { interactive: false });
  if (!filePath) return { bytes: checked.length, written: false };
  const res = await window.api.writeFile(filePath, checked);
  if (!res || !res.ok) throw new Error(`Could not write ${filePath}: ${(res && res.error) || 'unknown error'}`);
  return { path: filePath, bytes: checked.length, written: true };
}

/** Every command the ribbon, the menu and the palette can dispatch. */
export async function commandCatalog() {
  if (window.aipdf && typeof window.aipdf.actions === 'function') return window.aipdf.actions();
  return [];
}

/** Dispatch any command by id — the same dispatch the ribbon buttons use. */
export async function runCommand(action, payload) {
  const app = await import('./app.js');
  const result = await app.onMenuAction(action, payload);
  return { action, result: result === undefined ? null : result };
}
