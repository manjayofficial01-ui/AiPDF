/**
 * Answer verification layer.
 *
 * Blueprint §07.2 and master prompt §15: a valid citation is not automatically
 * a correct citation. This module runs between the model and the screen and
 * checks, separately:
 *
 *   1. EXISTENCE   — was the identifier actually issued by this store?
 *   2. REVISION    — does it belong to the revision the answer was made for?
 *   3. SUPPORT     — does the cited text actually support the claim attached
 *                     to it?
 *   4. QUOTATION   — does a verbatim quotation really occur in the source?
 *   5. NUMBERS     — do the numbers in the answer occur in the cited evidence?
 *
 * The result is an answer that can be shown with honest badges, plus a list
 * of limitations that the panel renders under the answer.
 */
import { tokenize } from './evidence.js';

/** The citation marker the model is told to use. */
export const CITATION_RE = /\[\[E-(\d+)\]\]/g;

/** Words that carry no support signal. */
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was',
  'were', 'be', 'this', 'that', 'these', 'those', 'with', 'as', 'at', 'by', 'from', 'it', 'its',
  'will', 'shall', 'must', 'may', 'can', 'not', 'no', 'any', 'all', 'each', 'every', 'which',
  'there', 'their', 'they', 'them', 'has', 'have', 'had', 'been', 'would', 'should', 'could',
  'within', 'under', 'about', 'after', 'before', 'during', 'per', 'such', 'other', 'than',
  'been', 'if', 'then', 'else', 'when', 'where', 'while', 'also', 'more', 'most', 'some',
  'one', 'two', 'three', 'first', 'second', 'third', 'last', 'same', 'new', 'old']);

/** Meaningful tokens of a string. */
function keywords(s) {
  return tokenize(s).filter((t) => t.length > 2 && !STOP.has(t));
}

/**
 * Verify a raw model answer against the evidence package.
 *
 * @param {string} rawText
 * @param {{store: object, revisionId: string}} ctx
 * @param {Array<string>} allowedIds identifiers that were supplied to the model
 * @returns {{
 *   text: string, citations: Array<object>, limitations: string[],
 *   stats: {total:number, supported:number, weak:number, unsupported:number}
 * }}
 */
export function verifyAnswer(rawText, ctx, allowedIds) {
  const text = String(rawText || '');
  const store = ctx && ctx.store;
  const allowed = new Set(allowedIds || []);
  const citations = [];
  const limitations = [];
  const seen = new Set();

  // 1 + 2: existence and revision.
  CITATION_RE.lastIndex = 0;
  let m;
  while ((m = CITATION_RE.exec(text))) {
    const id = `E-${m[1]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const record = store ? store.get(id) : null;
    if (!record) {
      limitations.push(`A source reference (${id}) did not resolve to any record in this document and was removed.`);
      citations.push({ evidenceId: id, resolved: false, support: 'unsupported', reason: 'No such evidence record.' });
      continue;
    }
    if (!allowed.has(id)) {
      limitations.push(`A source reference (${id}) was not part of the evidence supplied for this answer and was removed.`);
      citations.push({ evidenceId: id, resolved: false, support: 'unsupported', reason: 'Outside the supplied evidence.' });
      continue;
    }
    if (ctx.revisionId && record.revisionId !== ctx.revisionId) {
      limitations.push(`A source reference (${id}) belongs to an earlier revision of the document and was removed.`);
      citations.push({ evidenceId: id, resolved: false, support: 'unsupported', reason: 'Stale revision.' });
      continue;
    }
    citations.push({
      evidenceId: id,
      resolved: true,
      pageIndex: record.pageIndex,
      pageLabel: record.pageLabel,
      elementType: record.elementType,
      extractionMethod: record.extractionMethod,
      // The source region travels with the citation so the viewer can
      // highlight the exact passage, not just the page.
      regions: record.regions || [],
      snippet: excerptAround(record.originalText, id),
      support: 'supported',
      reason: '',
    });
  }

  // 3: claim support — the sentence that carries the marker must overlap the
  // cited record meaningfully.
  for (const cite of citations) {
    if (!cite.resolved) continue;
    const record = store.get(cite.evidenceId);
    const claim = sentenceAround(text, cite.evidenceId);
    const score = supportScore(claim, record.originalText);
    if (score >= 0.34) {
      cite.support = 'supported';
    } else if (score >= 0.12) {
      cite.support = 'weak';
      cite.reason = 'The cited passage shares few words with the claim.';
    } else {
      cite.support = 'unsupported';
      cite.reason = 'The cited passage does not support this claim.';
      limitations.push(`One statement could not be verified against ${cite.evidenceId} (page ${(cite.pageIndex ?? 0) + 1}).`);
    }
  }

  // 4: verbatim quotations.
  const quoteIssues = checkQuotations(text, citations, store);
  for (const issue of quoteIssues) limitations.push(issue);

  // 5: numbers.
  const numberIssues = checkNumbers(text, citations, store);
  for (const issue of numberIssues) limitations.push(issue);

  // Two renderings of the same answer:
  //   `marked` keeps the VALID markers, so the panel can turn them into
  //   clickable source chips;
  //   `text`   has every marker removed, for copying, exporting and for the
  //   conversation memory.
  const valid = new Set(citations.filter((c) => c.resolved).map((c) => c.evidenceId));
  const marked = text.replace(CITATION_RE, (whole, n) => {
    const id = `E-${n}`;
    return valid.has(id) ? whole : '';
  });
  const cleaned = text.replace(CITATION_RE, '').replace(/[ \t]{2,}/g, ' ').replace(/ +([,.;:!?])/g, '$1');

  const stats = {
    total: citations.length,
    supported: citations.filter((c) => c.support === 'supported').length,
    weak: citations.filter((c) => c.support === 'weak').length,
    unsupported: citations.filter((c) => c.support === 'unsupported').length,
  };

  return { text: cleaned, marked, citations, limitations: [...new Set(limitations)], stats };
}

/**
 * How strongly does a claim overlap its evidence? 0…1.
 */
export function supportScore(claim, evidence) {
  const a = new Set(keywords(claim));
  const b = new Set(keywords(evidence || ''));
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  const coverage = hit / a.size;
  const density = hit / b.size;
  // Coverage dominates; density breaks ties between a short exact quote and a
  // long page that happens to contain the same words.
  return coverage * 0.75 + Math.min(1, density * 4) * 0.25;
}

/**
 * The claim a citation marker is attached to.
 *
 * The marker usually sits at the END of the sentence, right after its full
 * stop — so splitting on ". " would return an empty string. A window of the
 * text immediately before the marker is used instead, which also keeps the
 * comparison honest: only the words immediately around the claim count.
 */
export function sentenceAround(text, evidenceId) {
  const at = text.indexOf(`[[${evidenceId}]]`);
  if (at < 0) return '';
  const window = text.slice(Math.max(0, at - 280), at);
  const cleaned = window
    .replace(/\[\[E-\d+\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s,;:.!?]+$/, '');
  return cleaned;
}

/** A short excerpt of the evidence around its own first words. */
function excerptAround(original, evidenceId) {
  const text = String(original || '').replace(/\s+/g, ' ').trim();
  if (text.length <= 160) return text;
  return text.slice(0, 157).trimEnd() + '…';
}

/**
 * Quoted text in the answer should occur in the evidence. A quotation that
 * does not exist is a fabricated quotation.
 */
function checkQuotations(text, citations, store) {
  const issues = [];
  const quotes = String(text).match(/“([^”]{4,200})”|"([^"\n]{4,200})"/g) || [];
  if (!quotes.length || !store) return issues;
  const corpus = citations.filter((c) => c.resolved)
    .map((c) => String(store.get(c.evidenceId)?.originalText || '').toLowerCase())
    .join(' ')
    .replace(/\s+/g, ' ');
  for (const raw of quotes) {
    const q = raw.replace(/[“”"]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (q.length < 6) continue;
    if (!corpus.includes(q)) {
      issues.push(`A quoted passage could not be found in the cited source text: “${raw.replace(/[“”]/g, '').slice(0, 80)}”.`);
    }
  }
  return issues;
}

/**
 * Numbers stated in the answer should appear in the cited evidence. A number
 * that appears nowhere is either arithmetic the application did not verify or
 * a fabrication.
 */
function checkNumbers(text, citations, store) {
  const issues = [];
  if (!store) return issues;
  const cited = citations.filter((c) => c.resolved)
    .map((c) => String(store.get(c.evidenceId)?.originalText || '')).join(' ');
  if (!cited) return issues;
  const corpus = cited.replace(/\s+/g, ' ');
  const answerNumbers = String(text).match(/-?\d[\d,]*(?:\.\d+)?/g) || [];
  const seen = new Set();
  for (const raw of answerNumbers) {
    const key = raw.replace(/,/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    if (key.length < 2) continue; // single digits are usually part of prose
    const variants = [key, key.replace(/\.0+$/, ''), key.replace(/(\.\d)0+$/, '$1')];
    if (variants.some((v) => corpus.includes(v))) continue;
    if (key.length >= 4) {
      issues.push(`The value ${raw} does not appear in the cited source text — check it against the document.`);
    }
  }
  return issues;
}

/**
 * Detect a stale answer: the document was edited after the evidence package
 * was built. A stale answer must not be presented as current.
 *
 * @param {string} revisionIdAtBuild
 * @param {string} revisionIdNow
 */
export function isStale(revisionIdAtBuild, revisionIdNow) {
  return !!revisionIdAtBuild && !!revisionIdNow && revisionIdAtBuild !== revisionIdNow;
}
