/**
 * Hybrid retrieval.
 *
 * Blueprint §06: a single vector search is not enough. Exact identifiers
 * (invoice numbers, clause references, dates) need lexical matching;
 * paraphrases need semantic matching; section and page structure need
 * metadata filtering. Results from independent ranked lists are merged with
 * Reciprocal Rank Fusion (Cormack et al., 2009) so scores from different
 * methods are never treated as if they were comparable.
 *
 * The implementation is deliberately local-first: no embeddings service is
 * required for the panel to work. A term-overlap "semantic" channel, a BM25
 * keyword channel and a structural channel are fused; when an embedding
 * provider IS configured the vector channel is added as a fourth list.
 */
import { tokenize } from './evidence.js';

/** RRF smoothing constant — the value the original paper uses by default. */
export const RRF_K = 60;

/** Words that carry no retrieval signal. */
const STOPWORDS = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are',
  'was', 'were', 'be', 'been', 'this', 'that', 'these', 'those', 'with', 'as', 'at', 'by', 'from',
  'it', 'its', 'what', 'which', 'who', 'how', 'when', 'where', 'why', 'do', 'does', 'did', 'can',
  'could', 'should', 'would', 'about', 'into', 'over', 'please', 'tell', 'me', 'any', 'document',
  'documents', 'pdf', 'file', 'files', 'does', 'there', 'their', 'they', 'them']);

/** Extract meaningful search terms from a question. */
export function queryTerms(question) {
  const words = tokenize(question);
  const out = [];
  for (const w of words) {
    if (w.length < 2) continue;
    if (STOPWORDS.has(w)) continue;
    out.push(w);
  }
  // Numeric identifiers matter more than prose words: "INV-2024-0193" should
  // survive tokenisation intact.
  const ids = String(question || '').match(/[A-Z]{2,}[-_#]?\d[\w\-]*/g) || [];
  for (const id of ids) out.push(id.toLowerCase());
  return [...new Set(out)];
}

/**
 * BM25 over the evidence records.
 * @returns {Map<string, number>} evidence id → score
 */
export function bm25Scores(records, terms) {
  const scores = new Map();
  if (!terms.length || !records.length) return scores;
  const docs = records.map((r) => ({ id: r.id, tokens: tokenize(r.normalizedText) }));
  const df = new Map();
  for (const t of terms) {
    let n = 0;
    for (const d of docs) if (d.tokens.includes(t)) n++;
    df.set(t, n);
  }
  const N = docs.length;
  const avgdl = docs.reduce((s, d) => s + d.tokens.length, 0) / (N || 1);
  const k1 = 1.2;
  const b = 0.75;
  for (const d of docs) {
    const dl = d.tokens.length;
    const tf = new Map();
    for (const tok of d.tokens) tf.set(tok, (tf.get(tok) || 0) + 1);
    let score = 0;
    for (const t of terms) {
      const f = tf.get(t);
      if (!f) continue;
      const n = df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (dl / (avgdl || 1)))));
    }
    if (score > 0) scores.set(d.id, score);
  }
  return scores;
}

/**
 * A semantic-ish channel: term coverage and phrase proximity, which catches
 * paraphrases and questions phrased in the document's own words.
 * @returns {Map<string, number>}
 */
export function coverageScores(records, terms) {
  const scores = new Map();
  if (!terms.length) return scores;
  for (const r of records) {
    const tokens = tokenize(r.normalizedText);
    if (!tokens.length) continue;
    const set = new Set(tokens);
    let hit = 0;
    for (const t of terms) if (set.has(t)) hit++;
    if (!hit) continue;
    // Reward records that cover most of the question, and records where the
    // terms sit close together (a real passage, not a scattered page).
    const coverage = hit / terms.length;
    const text = r.normalizedText.toLowerCase();
    let proximity = 0;
    for (const t of terms) {
      const at = text.indexOf(t);
      if (at >= 0) {
        const before = text.lastIndexOf(' ', Math.max(0, at - 40));
        proximity += 1 / (1 + (at - before) / 40);
      }
    }
    scores.set(r.id, coverage * 2 + (proximity / terms.length));
  }
  return scores;
}

/**
 * A structural channel: records that look like the answer's shape
 * (a heading when the question asks "what section", a list when it asks
 * "list all").
 * @returns {Map<string, number>}
 */
export function structuralScores(records, plan) {
  const scores = new Map();
  const wantsLists = /list|enumerate|all |every|each|extract/i.test(plan.question || '');
  for (const r of records) {
    let s = 0;
    if (plan.intent === 'EXHAUSTIVE' && wantsLists && r.elementType === 'list') s += 0.6;
    if (plan.intent === 'SUMMARY' && r.elementType === 'heading') s += 0.5;
    if (r.extractionMethod === 'ocr' && r.processingWarnings.length) s -= 0.2;
    if (s) scores.set(r.id, s);
  }
  return scores;
}

/**
 * Reciprocal Rank Fusion.
 * @param {Array<Map<string, number>>} lists ranked id → score maps
 * @param {number} k smoothing constant
 * @returns {Map<string, number>} fused id → score
 */
export function reciprocalRankFusion(lists, k = RRF_K) {
  const fused = new Map();
  for (const list of lists) {
    const ranked = [...list.entries()].sort((a, b) => b[1] - a[1]);
    ranked.forEach(([id], index) => {
      fused.set(id, (fused.get(id) || 0) + 1 / (k + index + 1));
    });
  }
  return fused;
}

/**
 * Filter records to the authorised scope.
 * @param {Array<object>} records
 * @param {object} scope { type: 'document'|'page'|'selection'|'range', pageIndex?, from?, to? }
 */
export function filterByScope(records, scope) {
  if (!scope || scope.type === 'document') return records;
  if (scope.type === 'page') return records.filter((r) => r.pageIndex === scope.pageIndex);
  if (scope.type === 'range') {
    const from = Math.min(scope.from, scope.to);
    const to = Math.max(scope.from, scope.to);
    return records.filter((r) => r.pageIndex >= from && r.pageIndex <= to);
  }
  return records;
}

/**
 * Hybrid retrieval over the evidence store.
 *
 * @param {import('./evidence.js').EvidenceStore} store
 * @param {object} plan  query plan (see planner.js)
 * @param {{limit?: number, budget?: number, onProgress?: Function}} opts
 * @returns {{results: Array, total: number, truncated: boolean, pages: number[]}}
 */
export function retrieve(store, plan, opts = {}) {
  const terms = plan.terms && plan.terms.length ? plan.terms : queryTerms(plan.question || '');
  let records = filterByScope(store.all(), plan.scope);

  // The selection scope is not in the evidence store: it is the user's live
  // text, injected by the caller as a synthetic record.
  if (plan.extraRecords) records = records.concat(plan.extraRecords);

  if (!records.length) {
    return { results: [], total: 0, truncated: false, pages: [], terms };
  }

  const keyword = bm25Scores(records, terms);
  const coverage = coverageScores(records, terms);
  const structural = structuralScores(records, plan);

  const lists = [keyword, coverage, structural].filter((l) => l.size);
  let fused = reciprocalRankFusion(lists);

  // An optional embedding channel, when a vector provider is configured.
  if (plan.vectors && plan.vectors.size) {
    fused = reciprocalRankFusion([...lists, plan.vectors]);
  }

  const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]);
  const byId = new Map(records.map((r) => [r.id, r]));

  const limit = opts.limit || 24;
  const budget = opts.budget || 26000;
  const results = [];
  let chars = 0;
  let truncated = false;
  for (const [id, score] of ranked) {
    const rec = byId.get(id);
    if (!rec) continue;
    const cost = rec.originalText.length;
    if (results.length && chars + cost > budget) { truncated = true; break; }
    results.push({ record: rec, score, reason: explain(rec, keyword, coverage, structural) });
    chars += cost;
    if (results.length >= limit) { truncated = truncated || ranked.length > results.length; break; }
  }

  const pages = [...new Set(results.map((r) => r.record.pageIndex))].sort((a, b) => a - b);
  return { results, total: ranked.length, truncated, pages, terms };
}

/**
 * Why a record was retrieved — surfaced in the source preview so the user can
 * see the retrieval reasoning rather than trusting a black box.
 */
function explain(rec, keyword, coverage, structural) {
  const bits = [];
  if (keyword.has(rec.id)) bits.push('keyword match');
  if (coverage.has(rec.id)) bits.push('term coverage');
  if (structural.has(rec.id)) bits.push('structure');
  if (!bits.length) bits.push('ranked');
  return bits.join(' · ');
}

/**
 * Coverage-aware scan — the exhaustive path.
 *
 * Blueprint §06.7: a question containing "all", "every", "entire",
 * "complete" or "count" must NOT be answered from a fixed top-K result.
 * This returns EVERY matching record across the authorised scope, plus the
 * set of pages that were inspected, so the answer can state its coverage.
 *
 * @param {import('./evidence.js').EvidenceStore} store
 * @param {object} plan
 * @param {{maxChars?: number}} opts
 */
export function exhaustiveScan(store, plan, opts = {}) {
  const terms = plan.terms && plan.terms.length ? plan.terms : queryTerms(plan.question || '');
  let records = filterByScope(store.all(), plan.scope);
  if (plan.extraRecords) records = records.concat(plan.extraRecords);

  const hits = [];
  for (const rec of records) {
    const text = rec.normalizedText.toLowerCase();
    const matched = terms.filter((t) => text.includes(t));
    if (!matched.length) continue;
    hits.push({ record: rec, matched, score: matched.length / (terms.length || 1) });
  }
  hits.sort((a, b) => b.score - a.score || a.record.pageIndex - b.record.pageIndex);

  const pagesSeen = new Set(records.map((r) => r.pageIndex));
  const hitPages = [...new Set(hits.map((h) => h.record.pageIndex))].sort((a, b) => a - b);

  // Deterministic occurrence counting — "how many times does X appear?" is a
  // counting question, and counting is not a thing a language model should
  // be trusted to do.
  const counts = countOccurrences(records, terms);

  return {
    hits,
    terms,
    pagesInspected: [...pagesSeen].sort((a, b) => a - b),
    pagesWithHits: hitPages,
    counts,
    total: hits.length,
  };
}

/**
 * Deterministic, word-boundary occurrence counts across the scoped records.
 * @returns {Array<{term: string, count: number, pages: number[]}>}
 */
export function countOccurrences(records, terms) {
  const out = [];
  for (const term of terms) {
    let count = 0;
    const pages = new Set();
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`, 'giu');
    for (const rec of records) {
      const text = rec.originalText;
      const m = text.match(re);
      if (m && m.length) {
        count += m.length;
        pages.add(rec.pageIndex);
      }
    }
    out.push({ term, count, pages: [...pages].sort((a, b) => a - b) });
  }
  return out;
}

/** Escape a string for use inside a RegExp. */
export function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Expand a result set with the neighbouring records of the same page, so a
 * clause that continues on the next line is not cut in half.
 */
export function expandNeighbours(store, results, window = 1) {
  const out = [];
  const seen = new Set();
  for (const hit of results) {
    const rec = hit.record;
    for (let d = -window; d <= window; d++) {
      const page = rec.pageIndex + d;
      if (page < 0) continue;
      const siblings = store.forPage(page);
      for (const sib of siblings) {
        if (seen.has(sib.id)) continue;
        seen.add(sib.id);
        out.push({ record: sib, score: hit.score * (d === 0 ? 1 : 0.55), reason: 'neighbour' });
      }
    }
  }
  out.sort((a, b) => b.score - a.score || a.record.pageIndex - b.record.pageIndex);
  return out;
}
