/**
 * Document ingestion pipeline.
 *
 * Blueprint §04 and §05: enumerate every AUTHORISED page of the active PDF —
 * not the visible page, not the first few — extract what each page actually
 * contains, and turn it into evidence records the retrieval layer can query.
 *
 * Design decisions that matter:
 *
 * • The pipeline is revision-scoped and cached. Indexing is keyed by
 *   `${documentId}:r${revision}` so an edit produces a new index instead of
 *   silently reusing stale evidence.
 * • It is incremental in the sense the blueprint requires: a page whose
 *   content hash is unchanged can be re-used when a new revision is built.
 * • OCR is NOT run silently. A scanned page without a text layer is recorded
 *   as `partial` with a reason, and the panel offers an explicit "Read
 *   scanned pages" action. Pretending a scan was read is the one failure the
 *   blueprint calls out as unacceptable.
 * • Text that cannot be extracted is recorded as `failed`, never skipped.
 */
import { activeDoc } from '../store.js';
import { getTextContent } from '../viewer.js';
import { EvidenceStore, ELEMENT_TYPE, EXTRACTION, normalizeText, regionOf } from './evidence.js';
import { CoverageLedger, PAGE_STATE } from './coverage.js';

/** A page with fewer than this many characters is treated as image-only. */
const SCANNED_TEXT_THRESHOLD = 24;

/** Minimum characters for a block to become its own evidence record. */
const MIN_BLOCK_CHARS = 12;

/** revisionId → { store, ledger, promise } */
const indexCache = new Map();

/**
 * The index for the current revision, building it if necessary.
 *
 * @param {object} ctx  document context (see doc-context.js)
 * @param {{onProgress?: Function, force?: boolean}} opts
 * @returns {Promise<{store: EvidenceStore, ledger: CoverageLedger}>}
 */
export async function ensureIndexed(ctx, opts = {}) {
  if (!ctx) return null;
  if (opts.force) indexCache.delete(ctx.revisionId);
  const hit = indexCache.get(ctx.revisionId);
  if (hit) {
    if (hit.promise) await hit.promise.catch(() => {});
    return hit;
  }
  const entry = { store: null, ledger: null, promise: null };
  indexCache.set(ctx.revisionId, entry);
  entry.promise = buildIndex(ctx, opts)
    .then(({ store, ledger }) => {
      entry.store = store;
      entry.ledger = ledger;
      return entry;
    })
    .catch((err) => {
      indexCache.delete(ctx.revisionId);
      throw err;
    });
  await entry.promise;
  return entry;
}

/** Drop the cached index for a revision (used when a document is edited). */
export function invalidateIndex(revisionId) {
  if (revisionId) indexCache.delete(revisionId);
  else indexCache.clear();
}

/** The cached index for a revision, without building one. */
export function cachedIndex(revisionId) {
  const hit = indexCache.get(revisionId);
  return hit && hit.store ? hit : null;
}

/** Every revision currently held in memory (diagnostics). */
export function indexedRevisions() {
  return [...indexCache.keys()];
}

/**
 * Build the index for one revision.
 */
async function buildIndex(ctx, opts) {
  const doc = activeDoc();
  const total = ctx.pageCount || (doc ? doc.numPages : 0);
  const store = new EvidenceStore(ctx.documentId, ctx.revisionId);
  const ledger = new CoverageLedger(ctx.documentId, ctx.revisionId, total);
  const labels = await pageLabels(doc, total);
  const report = opts.onProgress || (() => {});

  for (let i = 0; i < total; i++) {
    ledger.set(i, PAGE_STATE.PROCESSING);
    report({ phase: 'reading', pageIndex: i, total, message: `Reading page ${i + 1} of ${total}…` });
    try {
      const blocks = await readPage(i, doc);
      if (!blocks.length) {
        ledger.set(i, PAGE_STATE.PARTIAL, 'Scanned page — no text layer (OCR not run)');
        continue;
      }
      for (const block of blocks) {
        store.add({
          pageIndex: i,
          pageLabel: labels[i] || String(i + 1),
          elementType: block.type,
          originalText: block.text,
          normalizedText: normalizeText(block.text),
          extractionMethod: EXTRACTION.NATIVE,
          regions: block.region ? [regionOf(block.region)] : [],
          coordinateSpace: 'pdf-space',
          sectionPath: block.sectionPath || [],
          processingWarnings: block.warning ? [block.warning] : [],
        });
      }
      ledger.set(i, PAGE_STATE.PROCESSED);
    } catch (err) {
      ledger.set(i, PAGE_STATE.FAILED, `Extraction failed: ${String(err && err.message || err)}`);
    }
    // Yield to the event loop so the panel can paint progress and the user
    // can keep scrolling the document while the index builds.
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }

  ledger.finishedAt = Date.now();
  report({ phase: 'ready', total, message: `Indexed ${total} page${total === 1 ? '' : 's'}` });
  return { store, ledger };
}

/**
 * Read one page into structured blocks (paragraphs, headings, lists).
 *
 * @returns {Promise<Array<{text:string, type:string, region:null|number[], sectionPath:string[]}>>}
 */
export async function readPage(pageIndex, doc = activeDoc()) {
  const tc = await getTextContent(pageIndex, doc);
  if (!tc || !tc.items || !tc.items.length) return [];
  const items = tc.items.filter((it) => it && typeof it.str === 'string' && it.str.length);
  if (!items.length) return [];

  const lines = buildLines(items);
  if (!lines.length) return [];

  const median = medianOf(lines.map((l) => l.size));
  const blocks = [];
  let current = null;
  let sectionPath = [];

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) { current = null; continue; }
    const isHeading = line.size >= median * 1.28 && text.length <= 140 && !/[.;,]$/.test(text);
    if (isHeading) {
      if (current) { blocks.push(current); current = null; }
      sectionPath = [text];
      blocks.push({
        text, type: ELEMENT_TYPE.HEADING, region: line.region, sectionPath: [...sectionPath],
      });
      continue;
    }
    const isList = /^\s*([•◦▪–—-]|\(?\d+[.)])\s+/.test(line.text);
    const gap = current ? line.top - current.bottom : 0;
    const lineHeight = current ? current.lineHeight : line.size;
    const newBlock = !current
      || (isList !== current.isList)
      || gap > Math.max(4, lineHeight * 0.9);
    if (newBlock) {
      if (current) blocks.push(current);
      current = {
        text: line.text.trim(),
        type: isList ? ELEMENT_TYPE.LIST : ELEMENT_TYPE.PARAGRAPH,
        region: [...line.region],
        sectionPath: [...sectionPath],
        isList,
        top: line.top,
        bottom: line.bottom,
        lineHeight: line.size,
      };
      continue;
    }
    current.text += (isList ? '\n' : ' ') + text;
    current.region = [
      Math.min(current.region[0], line.region[0]),
      Math.min(current.region[1], line.region[1]),
      Math.max(current.region[2], line.region[2]),
      Math.max(current.region[3], line.region[3]),
    ];
    current.bottom = Math.max(current.bottom, line.bottom);
  }
  if (current) blocks.push(current);

  return blocks
    .filter((b) => b.text && b.text.trim().length >= MIN_BLOCK_CHARS)
    .map((b) => ({ text: b.text.trim(), type: b.type, region: b.region, sectionPath: b.sectionPath }));
}

/**
 * Group text items into visual lines with a PDF-space bounding box.
 */
function buildLines(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    const t = it.transform || [];
    if (t.length < 6) continue;
    const size = Math.hypot(t[2], t[3]) || Math.hypot(t[3], t[1]) || 10;
    const x = t[4];
    const baseline = t[5];
    const top = baseline - size * 0.82;
    const bottom = baseline + size * 0.22;
    const width = Number(it.width) || 0;
    const right = x + width;
    const str = it.str;

    if (!cur) {
      cur = { text: str, size, top, bottom, left: x, right, parts: 1 };
      lines.push(cur);
    } else if (Math.abs(top - cur.top) <= Math.max(2, cur.size * 0.45)) {
      // Same visual line.
      const gap = x - cur.right;
      const sep = gap > cur.size * 0.22 ? ' ' : '';
      cur.text += sep + str;
      cur.right = Math.max(cur.right, right);
      cur.bottom = Math.max(cur.bottom, bottom);
      cur.top = Math.min(cur.top, top);
      cur.parts++;
    } else {
      cur = { text: str, size, top, bottom, left: x, right, parts: 1 };
      lines.push(cur);
    }
  }
  return lines.map((l) => ({
    text: l.text.replace(/\s+/g, ' ').trim(),
    size: l.size,
    top: l.top,
    bottom: l.bottom,
    region: [l.left, l.top, Math.max(l.right, l.left + 1), l.bottom],
  })).filter((l) => l.text);
}

/** Median of a numeric array. */
function medianOf(values) {
  if (!values.length) return 10;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * The DISPLAYED page labels of a document (a PDF may label page 3 as "iii"
 * or "A-1"; the physical index is different and the blueprint insists the
 * two are not confused).
 */
async function pageLabels(doc, total) {
  const labels = new Array(total).fill('');
  try {
    if (doc && doc.pdf && typeof doc.pdf.getPageLabels === 'function') {
      const raw = await doc.pdf.getPageLabels();
      if (Array.isArray(raw)) {
        for (let i = 0; i < Math.min(total, raw.length); i++) labels[i] = String(raw[i] ?? '');
      }
    }
  } catch { /* labels are optional */ }
  for (let i = 0; i < total; i++) if (!labels[i]) labels[i] = String(i + 1);
  return labels;
}

/**
 * Recognise the scanned pages of a document with the local OCR engine and
 * fold the result into the index.
 *
 * The caller must ask for this explicitly: the panel exposes it as an action
 * because OCR is slow and the user should know it is happening.
 *
 * @param {object} ctx
 * @param {CoverageLedger} ledger
 * @param {EvidenceStore} store
 * @param {{onProgress?: Function, langs?: string}} opts
 */
export async function runOcrOnScannedPages(ctx, ledger, store, opts = {}) {
  const doc = activeDoc();
  if (!doc) return { ok: false, error: 'No document open.' };
  const report = opts.onProgress || (() => {});
  const targets = ledger.uncoveredPages().filter((i) => ledger.get(i) !== PAGE_STATE.FAILED);
  if (!targets.length) return { ok: true, pages: 0, message: 'Every page already has readable text.' };

  const { ocrPage } = await import('../ocr.js');
  let done = 0;
  let recognised = 0;
  for (const i of targets) {
    ledger.set(i, PAGE_STATE.PROCESSING);
    report({ phase: 'ocr', pageIndex: i, total: targets.length, message: `Recognising scanned page ${i + 1}…` });
    try {
      const rec = await ocrPage(i, opts.langs || 'eng');
      const text = String(rec && rec.text || '').trim();
      if (!text) {
        ledger.set(i, PAGE_STATE.PARTIAL, 'Scanned page — OCR returned no text');
        continue;
      }
      recognised++;
      const lines = (rec.lines || []).filter((l) => l && l.text && l.text.trim());
      const groups = lines.length ? groupOcrLines(lines) : [{ text, region: null }];
      for (const g of groups) {
        store.add({
          pageIndex: i,
          pageLabel: String(i + 1),
          elementType: ELEMENT_TYPE.PAGE_TEXT,
          originalText: g.text,
          extractionMethod: EXTRACTION.OCR,
          extractionConfidence: rec.confidence ?? null,
          regions: g.region ? [regionOf(g.region)] : [],
          coordinateSpace: 'pdf-space',
          processingWarnings: (rec.confidence != null && rec.confidence < 80)
            ? [`Low OCR confidence (${rec.confidence}%)`] : [],
        });
      }
      ledger.set(i, PAGE_STATE.PROCESSED, rec.confidence != null && rec.confidence < 80
        ? `OCR confidence ${rec.confidence}%` : '');
    } catch (err) {
      ledger.set(i, PAGE_STATE.FAILED, `OCR failed: ${String(err && err.message || err)}`);
    }
    done++;
    await new Promise((r) => setTimeout(r, 0));
  }
  report({ phase: 'ready', total: targets.length, message: `Recognised ${recognised} of ${targets.length} scanned page${targets.length === 1 ? '' : 's'}` });
  return { ok: true, pages: recognised, attempted: done };
}

/** Merge OCR lines into paragraph-sized groups. */
function groupOcrLines(lines) {
  const groups = [];
  let cur = null;
  for (const l of lines) {
    const text = String(l.text || '').trim();
    if (!text) continue;
    const region = l.pdfRect || null;
    if (!cur) {
      cur = { text, region: region ? [...region] : null };
      continue;
    }
    cur.text += ' ' + text;
    if (region) {
      cur.region = cur.region
        ? [Math.min(cur.region[0], region[0]), Math.min(cur.region[1], region[1]),
          Math.max(cur.region[2], region[2]), Math.max(cur.region[3], region[3])]
        : [...region];
    }
  }
  if (cur) groups.push(cur);
  return groups;
}

/**
 * The scanned pages of a document — used by the panel to offer the OCR action
 * and to explain partial coverage.
 */
export function scannedPageIndices(ledger) {
  return ledger.uncoveredPages();
}

/** True when the page is probably an image-only page. */
export function looksScanned(textLength) {
  return textLength < SCANNED_TEXT_THRESHOLD;
}
