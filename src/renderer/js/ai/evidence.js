/**
 * Evidence store.
 *
 * Blueprint §5.2 / §7.1: the model may only cite identifiers the APPLICATION
 * issued. A language model that writes "page 12" is guessing; a model that
 * writes "[[E-104]]" is pointing at a record the app built from the actual
 * PDF, and the app can check that the record exists, that it belongs to the
 * current revision, and that it really supports the claim.
 *
 * Each record keeps BOTH representations the blueprint insists on:
 *   • originalText    — what the PDF says, for verbatim quotation
 *   • normalizedText  — de-hyphenated, whitespace-collapsed, for retrieval
 * and the source region in PDF space, so a citation can highlight the exact
 * words the answer relied on.
 */
import { uid } from '../util.js';

/** Evidence element types (blueprint §5.2). */
export const ELEMENT_TYPE = {
  HEADING: 'heading',
  PARAGRAPH: 'paragraph',
  LIST: 'list',
  TABLE: 'table',
  TABLE_CELL: 'table_cell',
  FIGURE: 'figure',
  EQUATION: 'equation',
  FORM_FIELD: 'form_field',
  ANNOTATION: 'annotation',
  PAGE_TEXT: 'page_text',
  SELECTION: 'selection',
};

/** How the text was obtained. */
export const EXTRACTION = {
  NATIVE: 'native',
  OCR: 'ocr',
  VISION: 'vision',
  STRUCTURED: 'structured',
};

/**
 * Normalise text for search: join hyphenated line breaks, collapse
 * whitespace, unify quotes/dashes. The ORIGINAL is never modified.
 */
export function normalizeText(s) {
  return String(s || '')
    .replace(/-\s*\n\s*/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Tokenise for lexical scoring: lowercase word/number tokens.
 *
 * A dot may sit BETWEEN two word characters ("3.14", "u.s.a") but a trailing
 * dot is punctuation — "extraction." must match the term "extraction", and
 * keeping the dot would silently break exact-term retrieval.
 */
export function tokenize(s) {
  return String(s || '').toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}'’-]*)*/gu) || [];
}

/**
 * Convert a region record into the `[x0, y0, x1, y1]` rectangle the viewer
 * expects (PDF user space, which its own `rectToCss` maps through rotation,
 * zoom and the crop box).
 */
export function rectOf(region) {
  if (!region) return null;
  if (Array.isArray(region)) return region;
  return [region.x, region.y, region.x + (region.width || 0), region.y + (region.height || 0)];
}

/** Convert a `[x0, y0, x1, y1]` rectangle into the region record shape. */
export function regionOf(rect) {
  if (!rect) return null;
  if (!Array.isArray(rect)) return rect;
  return { x: rect[0], y: rect[1], width: rect[2] - rect[0], height: rect[3] - rect[1] };
}

/**
 * A store of evidence records for ONE document revision.
 */
export class EvidenceStore {
  /**
   * @param {string} documentId
   * @param {string} revisionId
   */
  constructor(documentId, revisionId) {
    this.documentId = documentId;
    this.revisionId = revisionId;
    /** @type {Map<string, object>} evidence id → record */
    this.records = new Map();
    /** @type {Map<number, string[]>} pageIndex → evidence ids */
    this.byPage = new Map();
    this._next = 1;
  }

  /**
   * Issue a trusted identifier and store the record.
   * The id is minted here — never by the model.
   */
  add(record) {
    const id = 'E-' + (this._next++);
    const full = {
      id,
      documentId: this.documentId,
      revisionId: this.revisionId,
      pageIndex: -1,
      pageLabel: '',
      elementType: ELEMENT_TYPE.PARAGRAPH,
      originalText: '',
      normalizedText: '',
      extractionMethod: EXTRACTION.NATIVE,
      extractionConfidence: null,
      /** @type {Array<{x:number,y:number,width:number,height:number}>} */
      regions: [],
      coordinateSpace: 'pdf-space',
      sectionPath: [],
      isDerived: false,
      processingWarnings: [],
      ...record,
    };
    full.normalizedText = full.normalizedText || normalizeText(full.originalText);
    this.records.set(id, full);
    if (full.pageIndex >= 0) {
      const list = this.byPage.get(full.pageIndex) || [];
      list.push(id);
      this.byPage.set(full.pageIndex, list);
    }
    return full;
  }

  /** @returns {object|null} */
  get(id) {
    return this.records.get(id) || null;
  }

  /** True when the id was issued by this store for this revision. */
  has(id) {
    return this.records.has(id);
  }

  /** All records for a page. */
  forPage(pageIndex) {
    return (this.byPage.get(pageIndex) || []).map((id) => this.records.get(id)).filter(Boolean);
  }

  /** Every record, in insertion order. */
  all() {
    return [...this.records.values()];
  }

  /** Records whose text contains the needle (case-insensitive). */
  search(needle, limit = 40) {
    const q = String(needle || '').toLowerCase();
    if (!q) return [];
    const out = [];
    for (const r of this.records.values()) {
      if (r.normalizedText.toLowerCase().includes(q)) {
        out.push(r);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /** Total characters of evidence text — used for context budgeting. */
  get size() {
    let n = 0;
    for (const r of this.records.values()) n += r.originalText.length;
    return n;
  }

  /**
   * Remove every record of one element type.
   *
   * Used for the live selection: the selection changes between questions, so
   * a stale selection record must never be retrievable.
   */
  removeByType(elementType) {
    for (const [id, rec] of [...this.records]) {
      if (rec.elementType !== elementType) continue;
      this.records.delete(id);
      const list = this.byPage.get(rec.pageIndex);
      if (list) {
        const next = list.filter((x) => x !== id);
        if (next.length) this.byPage.set(rec.pageIndex, next);
        else this.byPage.delete(rec.pageIndex);
      }
    }
  }

  /** Drop everything — used when a revision is invalidated. */
  clear() {
    this.records.clear();
    this.byPage.clear();
    this._next = 1;
  }
}

/** Fresh, unique id for anything that is not an evidence record. */
export function newId(prefix = 'x') {
  return uid(prefix);
}
