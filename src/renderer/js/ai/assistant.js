/**
 * Grounded question pipeline.
 *
 * This is the spine of the rebuilt assistant:
 *
 *   context → index → plan → retrieve → package → model → verify → publish
 *
 * Every stage is a separate module with a single job, and every stage can
 * refuse to continue: an unavailable index, an empty evidence package or a
 * failed verification stops the pipeline instead of producing a plausible
 * answer.
 */
import { documentContext, currentSelection, isCurrent } from './doc-context.js';
import { ensureIndexed, runOcrOnScannedPages } from './ingest.js';
import { planQuery, SCOPE, INTENT } from './planner.js';
import { retrieve, exhaustiveScan, expandNeighbours } from './retrieval.js';
import { resolveCalculation } from './calc.js';
import { buildEvidencePackage, buildGroundedMessages } from './prompt.js';
import { verifyAnswer } from './verify.js';
import { conversations } from './conversation.js';
import { ELEMENT_TYPE } from './evidence.js';

/** Raised when the pipeline cannot honestly produce an answer. */
export class GroundedError extends Error {
  constructor(message, kind = 'error', detail = '') {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

/**
 * The scope object used to key conversations.
 */
export function scopeKey(ctx) {
  return { type: 'document', documentId: ctx ? ctx.documentId : 'none' };
}

/**
 * Prepare everything a grounded answer needs: the index, the plan, the
 * retrieved evidence and the prompt package.
 *
 * @param {object} options
 * @param {string} options.question
 * @param {string} options.requestedScope  'document' | 'page' | 'selection'
 * @param {boolean} options.documentOnly
 * @param {Function} options.onProgress
 * @returns {Promise<object>}
 */
export async function prepareAnswer(options) {
  const {
    question, requestedScope = SCOPE.DOCUMENT, documentOnly = true,
    onProgress = () => {}, history = null,
  } = options;

  const ctx = options.ctx || documentContext();
  if (!ctx) throw new GroundedError('Open a PDF first — the assistant answers questions about the active document.', 'no-document');

  const report = (p) => onProgress({ ...p, phase: p.phase || 'preparing' });

  // ── 1. Index ────────────────────────────────────────────────────────────
  report({ phase: 'indexing', message: 'Reading document…' });
  const { store, ledger } = await ensureIndexed(ctx, {
    onProgress: (p) => report({ ...p, message: p.message || 'Reading document…' }),
  });

  // ── 2. Plan ─────────────────────────────────────────────────────────────
  const selection = currentSelection();
  const selectionText = options.selectionText !== undefined ? options.selectionText : (selection ? selection.text : null);
  const convoScope = scopeKey(ctx);
  const turns = history || conversations.history(convoScope);
  const plan = planQuery(question, ctx, {
    requestedScope,
    selectionText,
    history: turns,
    currentPage: ctx.currentPageIndex,
    documentOnly,
  });

  // The live selection becomes a real evidence record so the model can cite
  // it — and it is replaced (never accumulated) on every question.
  store.removeByType(ELEMENT_TYPE.SELECTION);
  if (plan.scope.type === SCOPE.SELECTION && selectionText) {
    store.add({
      pageIndex: selection ? selection.pageIndex : ctx.currentPageIndex,
      pageLabel: String((selection ? selection.pageIndex : ctx.currentPageIndex) + 1),
      elementType: ELEMENT_TYPE.SELECTION,
      originalText: selectionText,
      extractionMethod: 'structured',
      sectionPath: [],
    });
  }

  // ── 3. Retrieve ─────────────────────────────────────────────────────────
  const extras = {
    selectionText: plan.scope.type === SCOPE.SELECTION ? selectionText : null,
    selectionPage: selection ? selection.pageIndex : ctx.currentPageIndex,
  };

  let results = [];
  let scan = null;
  report({ phase: 'retrieving', message: 'Searching relevant sections…' });

  if (plan.requiresFullScan) {
    scan = exhaustiveScan(store, plan);
    results = scan.hits.map((h) => ({ record: h.record, score: h.score, reason: 'full scan' }));
    extras.counts = scan.counts;
    // The scan answer needs the WHOLE scope, not a context-budgeted slice.
    results = results.slice(0, 400);
  } else {
    const budget = options.budget || 26000;
    const retrieved = retrieve(store, plan, { budget, limit: options.limit || 28 });
    results = retrieved.results;
    if (options.expandNeighbours !== false) {
      results = expandNeighbours(store, results, 1).slice(0, 40);
    }
  }

  // ── 4. Verified calculation ─────────────────────────────────────────────
  if (plan.intent === INTENT.NUMERICAL || /\b(percent(age)?|calculate|compute|total|average|difference)\b/i.test(question)) {
    const calc = resolveCalculation(question, results);
    if (calc.ok) extras.calculation = calc;
    else if (plan.intent === INTENT.NUMERICAL) extras.calcError = calc.error;
  }

  // ── 5. Package ──────────────────────────────────────────────────────────
  report({ phase: 'checking', message: 'Checking supporting sources…' });
  const pkg = buildEvidencePackage(results, plan, ledger, extras);

  return { ctx, store, ledger, plan, results, scan, extras, pkg, scopeKey: convoScope };
}

/**
 * Run the whole grounded pipeline, calling back with progress.
 *
 * @param {object} options  see prepareAnswer, plus:
 * @param {Function} options.callAI  (messages, onDelta) => Promise<string>
 * @param {Function} options.consent  (info) => Promise<boolean>
 * @param {Function} options.onDelta
 * @param {Function} options.onProgress
 * @returns {Promise<{verified: object, plan: object, ledger: object}>}
 */
export async function runGroundedAnswer(options) {
  const prepared = await prepareAnswer(options);
  const { ctx, store, ledger, plan, pkg } = prepared;

  if (!prepared.results.length) {
    throw new GroundedError(
      ledger.complete
        ? 'No passage in this document matched the question.'
        : `No passage matched yet — only ${ledger.summary()}.`,
      'no-evidence',
      ledger.completenessNote(),
    );
  }

  const allowed = options.consent ? await options.consent({
    pages: prepared.results.length,
    chars: pkg.text.length,
    purpose: 'Answering from your document',
  }) : true;
  if (!allowed) {
    throw new GroundedError('Nothing was sent to the AI — the question stayed on this machine.', 'declined');
  }

  const messages = buildGroundedMessages(options.question, pkg, plan, options.history);
  (options.onProgress || (() => {}))({ phase: 'answering', message: 'Preparing your answer…' });

  const raw = await options.callAI(messages, options.onDelta);

  // A document edited while the model was answering invalidates the answer.
  if (!isCurrent(ctx)) {
    throw new GroundedError('The document changed while the answer was being prepared. Ask again to use the current revision.', 'stale');
  }

  const verified = verifyAnswer(raw, { store, revisionId: ctx.revisionId }, pkg.ids);
  return { ...prepared, verified, raw };
}

/**
 * Recognise the scanned pages of the current document, so the panel can offer
 * the action that turns "partial" coverage into real coverage.
 */
export async function readScannedPages(onProgress) {
  const ctx = documentContext();
  if (!ctx) throw new GroundedError('Open a PDF first.', 'no-document');
  const { store, ledger } = await ensureIndexed(ctx, { onProgress });
  return runOcrOnScannedPages(ctx, ledger, store, { onProgress });
}
