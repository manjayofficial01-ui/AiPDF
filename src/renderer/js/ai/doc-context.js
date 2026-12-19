/**
 * Document Context Manager.
 *
 * The blueprint's rule (§8.2, §8.3): the assistant must always know WHICH
 * document it is talking about, WHICH revision of it is authorised for
 * analysis, and WHICH editor session the answer belongs to. A file name is
 * not an identifier — two PDFs can share a name and one PDF can have several
 * unsaved revisions — so identity is carried by the document id plus a
 * monotonic revision counter that the store advances on every mutation
 * (`touchDoc`, driven by the `dirty` event).
 *
 * Every retrieval request, background job, model response and citation is
 * bound to this context. A response started against PDF A can therefore never
 * be published as an answer about PDF B.
 */
import { settings, activeDoc, on } from '../store.js';
import { uid } from '../util.js';

/** One id per renderer lifetime: the editor session an answer belongs to. */
export const EDITOR_SESSION_ID = uid('sess');

/** Page-state names, mirrored by the coverage ledger. */
export const PROCESSING_STATES = ['idle', 'indexing', 'ready', 'partial', 'failed'];

/**
 * The authoritative snapshot of the active document.
 * @returns {null|{
 *   documentId: string, revisionId: string, revision: number,
 *   editorSessionId: string, fileName: string, pageCount: number,
 *   currentPageIndex: number, permissions: object, processingState: string
 * }}
 */
export function documentContext() {
  const doc = activeDoc();
  if (!doc) return null;
  return {
    documentId: doc.id,
    // The revision id is what makes stale answers detectable: any edit bumps
    // `doc.revision`, so an index built for r7 cannot answer for r8.
    revisionId: `${doc.id}:r${Number(doc.revision) || 0}`,
    revision: Number(doc.revision) || 0,
    editorSessionId: EDITOR_SESSION_ID,
    fileName: doc.name || 'Untitled.pdf',
    pageCount: doc.numPages || 0,
    currentPageIndex: doc.currentPage ?? 0,
    permissions: {
      canRead: true,
      // Password-protected files are opened before the reader sees them, so a
      // document in front of the user is always readable. Analysis and cloud
      // egress stay separately gated.
      canAnalyze: true,
      canUseCloudProcessing: !isEgressDenied(),
    },
    processingState: 'idle',
  };
}

/** True when the user has switched AI sharing off entirely. */
export function isEgressDenied() {
  return (settings.aiEgress || 'ask') === 'deny';
}

/**
 * The user's current text selection, with the page it came from.
 * @returns {null|{text: string, pageIndex: number}}
 */
export function currentSelection() {
  const sel = window.getSelection();
  const text = sel ? String(sel.toString() || '').trim() : '';
  if (!text) return null;
  const doc = activeDoc();
  return { text, pageIndex: doc?.currentPage ?? 0 };
}

/**
 * Subscribe to the editor events the assistant depends on.
 *
 * The blueprint lists thirteen (§8.1). The app already emits the four that
 * matter for correctness of the answer surface — document opened / switched
 * (`doc`), content mutated (`dirty`), selection changed (`selection`) and
 * page changed (`view`) — so this wires those rather than inventing a second
 * event bus.
 *
 * @param {(reason: string, ctx: null|object) => void} fn
 * @returns {() => void} unsubscribe
 */
export function watchDocument(fn) {
  const offs = [];
  offs.push(on('doc', () => fn('document-changed', documentContext())));
  offs.push(on('dirty', () => fn('document-edited', documentContext())));
  offs.push(on('selection', () => fn('selection-changed', documentContext())));
  offs.push(on('view', () => fn('view-changed', documentContext())));
  return () => { for (const off of offs) { try { off(); } catch { /* ignore */ } } };
}

/**
 * True when two contexts describe the same authorised document revision.
 * Used to cancel in-flight work and to reject stale answers.
 */
export function sameRevision(a, b) {
  if (!a || !b) return false;
  return a.documentId === b.documentId && a.revisionId === b.revisionId;
}

/**
 * True when the context still matches the live editor. A model response that
 * arrives after the user switched tabs or edited the file must not be shown.
 */
export function isCurrent(ctx) {
  const live = documentContext();
  return sameRevision(ctx, live) && live.editorSessionId === ctx.editorSessionId;
}
