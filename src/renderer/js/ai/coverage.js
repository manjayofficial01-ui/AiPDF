/**
 * Page coverage ledger.
 *
 * Blueprint §5.4 and master prompt §04: every eligible page of the active
 * PDF must carry a recorded, MUTUALLY EXCLUSIVE processing state, and the
 * counters must be reachable from the UI and from the answer pipeline.
 *
 * "Completed processing" is not the same claim as "complete successful
 * understanding", so the ledger keeps the two apart: a page can be
 * `processed` (the text was extracted) while the document still carries
 * quality warnings about that extraction. The answer text quotes the ledger
 * when coverage is incomplete — it never silently implies full coverage.
 */

export const PAGE_STATE = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  PARTIAL: 'partial',
  FAILED: 'failed',
  EXCLUDED: 'excluded',
};

/** The terminal states — a page in one of these will not change again. */
export const TERMINAL_STATES = new Set([
  PAGE_STATE.PROCESSED, PAGE_STATE.PARTIAL, PAGE_STATE.FAILED, PAGE_STATE.EXCLUDED,
]);

export class CoverageLedger {
  /**
   * @param {string} documentId
   * @param {string} revisionId
   * @param {number} totalPages
   */
  constructor(documentId, revisionId, totalPages) {
    this.documentId = documentId;
    this.revisionId = revisionId;
    this.totalPages = totalPages || 0;
    /** @type {Map<number,string>} pageIndex → state */
    this.states = new Map();
    /** @type {Map<number,string>} pageIndex → human reason */
    this.reasons = new Map();
    /** @type {Array<{pageIndex:number, reason:string, kind:string}>} */
    this.warnings = [];
    this.startedAt = Date.now();
    this.finishedAt = 0;
    for (let i = 0; i < this.totalPages; i++) this.states.set(i, PAGE_STATE.PENDING);
  }

  /** Record the state of one page. */
  set(pageIndex, state, reason = '') {
    if (pageIndex < 0 || pageIndex >= this.totalPages) return;
    this.states.set(pageIndex, state);
    if (reason) this.reasons.set(pageIndex, reason);
    else this.reasons.delete(pageIndex);
    if (state === PAGE_STATE.PARTIAL || state === PAGE_STATE.FAILED) {
      this.warnings.push({ pageIndex, reason: reason || state, kind: state });
    }
  }

  /** The state of one page. */
  get(pageIndex) {
    return this.states.get(pageIndex) || PAGE_STATE.PENDING;
  }

  /** Mutually exclusive counters. A page is counted in exactly one bucket. */
  counts() {
    const c = {
      total: this.totalPages,
      pending: 0, processing: 0, processed: 0, partial: 0, failed: 0, excluded: 0,
    };
    for (const s of this.states.values()) {
      if (s === PAGE_STATE.PENDING) c.pending++;
      else if (s === PAGE_STATE.PROCESSING) c.processing++;
      else if (s === PAGE_STATE.PROCESSED) c.processed++;
      else if (s === PAGE_STATE.PARTIAL) c.partial++;
      else if (s === PAGE_STATE.FAILED) c.failed++;
      else if (s === PAGE_STATE.EXCLUDED) c.excluded++;
    }
    return c;
  }

  /** Pages that carry usable text (fully or partially). */
  coveredPages() {
    const out = [];
    for (const [i, s] of this.states) {
      if (s === PAGE_STATE.PROCESSED || s === PAGE_STATE.PARTIAL) out.push(i);
    }
    return out;
  }

  /** Pages that are not usable yet — the honest answer to "is it all read?". */
  uncoveredPages() {
    const out = [];
    for (const [i, s] of this.states) {
      if (s === PAGE_STATE.PENDING || s === PAGE_STATE.PROCESSING
        || s === PAGE_STATE.FAILED || s === PAGE_STATE.PARTIAL) out.push(i);
    }
    return out;
  }

  /** 0…1 — how much of the document is usable right now. */
  get fraction() {
    const c = this.counts();
    if (!c.total) return 0;
    return (c.processed + c.partial) / c.total;
  }

  /** True when every eligible page reached a terminal, usable state. */
  get complete() {
    const c = this.counts();
    return c.pending === 0 && c.processing === 0 && c.failed === 0 && c.partial === 0;
  }

  /** One-line status for the panel header. */
  summary() {
    const c = this.counts();
    if (!c.total) return 'No pages';
    if (this.complete) return `${c.processed}/${c.total} pages ready`;
    const parts = [];
    if (c.pending || c.processing) parts.push(`${c.pending + c.processing} pending`);
    if (c.partial) parts.push(`${c.partial} partial`);
    if (c.failed) parts.push(`${c.failed} failed`);
    if (c.excluded) parts.push(`${c.excluded} excluded`);
    return `${c.processed + c.partial}/${c.total} pages ready${parts.length ? ' · ' + parts.join(' · ') : ''}`;
  }

  /** The completeness statement an answer must carry when coverage is partial. */
  completenessNote() {
    const c = this.counts();
    if (this.complete) return '';
    const missing = this.uncoveredPages();
    const shown = missing.slice(0, 12).map((i) => i + 1);
    const more = missing.length > shown.length ? ` and ${missing.length - shown.length} more` : '';
    return `This analysis covers ${c.processed + c.partial} of ${c.total} pages. `
      + `Not fully analysed: page${shown.length === 1 ? '' : 's'} ${shown.join(', ')}${more}. `
      + 'Additional findings may exist on those pages.';
  }

  /** Serialisable snapshot, matching the blueprint's ledger example. */
  toJSON() {
    const c = this.counts();
    return {
      documentId: this.documentId,
      revisionId: this.revisionId,
      totalPages: c.total,
      processedPages: c.processed,
      partialPages: c.partial,
      failedPages: c.failed,
      pendingPages: c.pending + c.processing,
      excludedPages: c.excluded,
      status: this.complete ? 'complete' : (c.processed + c.partial ? 'partial' : 'pending'),
      warnings: this.warnings.slice(0, 50),
    };
  }
}
