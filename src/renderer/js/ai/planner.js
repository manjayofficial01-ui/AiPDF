/**
 * Query planner.
 *
 * Blueprint §10: decide HOW to answer before asking the model to answer.
 * A retrieval strategy, a scope and a set of constraints are chosen from the
 * question's wording, the explicit scope the user picked in the panel, and the
 * conversation so far.
 *
 * Two rules from the blueprint are enforced here rather than in the prompt,
 * because a prompt cannot enforce them:
 *
 *  • "all", "every", "entire", "complete" and "count" switch the operation to
 *    a coverage-aware scan instead of top-K retrieval (§06.7).
 *  • The default scope is the WHOLE document. A narrower scope must be asked
 *    for — by wording or by the scope selector — never assumed.
 */
import { queryTerms } from './retrieval.js';

export const INTENT = {
  FACT: 'FACT',
  KEYWORD: 'KEYWORD',
  SUMMARY: 'SUMMARY',
  SECTION_SUMMARY: 'SECTION_SUMMARY',
  EXHAUSTIVE: 'EXHAUSTIVE',
  COMPARISON: 'COMPARISON',
  NUMERICAL: 'NUMERICAL',
  VISUAL: 'VISUAL',
  TRANSLATE: 'TRANSLATE',
  TRANSFORM: 'TRANSFORM',
  EXPLAIN_SELECTION: 'EXPLAIN_SELECTION',
  QUESTION_GEN: 'QUESTION_GEN',
  FOLLOW_UP: 'FOLLOW_UP',
};

/** Words that signal an exhaustive ("list every …") request. */
const EXHAUSTIVE_PATTERNS = [
  /\b(all|every|each)\b[^.?]{0,40}\b(dates?|deadlines?|amounts?|fees?|penalt\w+|risks?|terms?|clauses?|pages?|items?|steps?|requirements?|obligations?|payments?|invoices?|figures?|numbers?)\b/i,
  /\b(list|enumerate|extract|identify|find|collect|gather)\b[^.?]{0,30}\b(all|every|each)\b/i,
  /\b(entire|whole|complete|full)\b[^.?]{0,20}\b(document|pdf|report|agreement|contract|file|book)\b/i,
  /\bcount\b/i,
  /\bhow many\b/i,
  /\bwhat (is|are) all\b/i,
];

/** Words that signal a comparison. */
const COMPARISON_PATTERNS = [
  /\bcompare\b/i, /\bversus\b/i, /\bvs\.?\b/i, /\bdifference between\b/i,
  /\bcompared (to|with)\b/i, /\bcontrast\b/i, /\bchanged between\b/i,
];

/** Words that signal a calculation. */
const NUMERICAL_PATTERNS = [
  /\b(percent(age)?|per cent)\b/i, /\b(total|sum|average|mean|median|difference|increase|decrease|growth|ratio|margin)\b/i,
  /\bcalculate|compute\b/i, /\bhow much (more|less|higher|lower)\b/i, /\b\d+\s*%\b/,
];

/** Words that signal a visual question. */
const VISUAL_PATTERNS = [
  /\b(chart|graph|diagram|figure|image|photo|screenshot|illustration|plot|table)\b/i,
  /\b(axis|legend|caption|visual)\b/i,
];

/** Words that signal a rewrite / transformation. */
const TRANSFORM_PATTERNS = [
  /\b(rewrite|rephrase|reword|simplify|draft|compose|write (an?|me) )\b/i,
  /\b(email|letter|outline|bullet points?|summary report|press release)\b/i,
  /\bturn (this|it) into\b/i,
];

/** Words that signal question generation / study material. */
const QUESTION_GEN_PATTERNS = [
  /\b(quiz|flashcards?|study notes?|revision notes?|practice questions?|test (me|yourself))\b/i,
  /\b(generate|create|make|write)\b[^.?]{0,30}\bquestions?\b/i,
];

/** Words that signal a translation. */
const TRANSLATE_PATTERNS = [/\btranslate\b/i, /\bin (nepali|hindi|spanish|french|german|japanese|chinese|arabic)\b/i];

/** Words that signal a summary. */
const SUMMARY_PATTERNS = [
  /\b(summar\w+|tldr|overview|brief me|key points?|main ideas?|gist)\b/i,
  /\bwhat (is|are) this (document|pdf|report) about\b/i,
];

const SECTION_SUMMARY_PATTERNS = [
  /\bchapter[- ]by[- ]chapter\b/i, /\bsection[- ]by[- ]section\b/i,
  /\bper section\b/i, /\beach section\b/i, /\bsummary of each\b/i,
];

/** Words that signal a follow-up that refers to earlier context. */
const FOLLOWUP_PATTERNS = [
  /\b(it|that|this|those|these|the same|as (well|above))\b/i,
  /\bwhat about\b/i, /\band (it|that)\b/i, /\bthe (first|second|third|last|previous) one\b/i,
];

export const SCOPE = {
  DOCUMENT: 'document',
  PAGE: 'page',
  SELECTION: 'selection',
  RANGE: 'range',
};

/**
 * Plan the execution of one question.
 *
 * @param {string} question
 * @param {object} ctx        document context
 * @param {object} options
 * @param {string} options.requestedScope  the panel's scope selector value
 * @param {string|null} options.selectionText
 * @param {Array<object>} options.history   prior turns (user + assistant)
 * @param {number} options.currentPage
 * @returns {object} plan
 */
export function planQuery(question, ctx, options = {}) {
  const q = String(question || '').trim();
  const requested = options.requestedScope || SCOPE.DOCUMENT;
  const hasSelection = !!options.selectionText;
  const history = options.history || [];

  const scope = resolveScope(q, requested, {
    hasSelection,
    currentPage: options.currentPage ?? (ctx ? ctx.currentPageIndex : 0),
  });

  const intent = classify(q, { scope, history, hasSelection });

  const plan = {
    question: q,
    intent,
    scope,
    terms: queryTerms(q),
    resolvedSubject: resolveSubject(q, history, options),
    documentId: ctx ? ctx.documentId : null,
    revisionId: ctx ? ctx.revisionId : null,
    /** Operation the retrieval layer should run. */
    operation: operationFor(intent),
    requiresFullScan: intent === INTENT.EXHAUSTIVE,
    documentOnly: options.documentOnly !== false,
    detail: options.detail || 'standard',
  };

  if (intent === INTENT.FOLLOW_UP && history.length) {
    plan.contextSubject = history[history.length - 1]?.question || null;
  }
  return plan;
}

/**
 * Classify the question into one of the supported query categories.
 */
export function classify(question, context = {}) {
  const q = String(question || '');
  if (!q) return INTENT.FACT;
  if (context.scope && context.scope.type === SCOPE.SELECTION) return INTENT.EXPLAIN_SELECTION;
  if (TRANSLATE_PATTERNS.some((re) => re.test(q))) return INTENT.TRANSLATE;
  if (QUESTION_GEN_PATTERNS.some((re) => re.test(q))) return INTENT.QUESTION_GEN;
  if (TRANSFORM_PATTERNS.some((re) => re.test(q))) return INTENT.TRANSFORM;
  if (EXHAUSTIVE_PATTERNS.some((re) => re.test(q))) return INTENT.EXHAUSTIVE;
  if (SECTION_SUMMARY_PATTERNS.some((re) => re.test(q))) return INTENT.SECTION_SUMMARY;
  if (COMPARISON_PATTERNS.some((re) => re.test(q))) return INTENT.COMPARISON;
  if (NUMERICAL_PATTERNS.some((re) => re.test(q))) return INTENT.NUMERICAL;
  if (VISUAL_PATTERNS.some((re) => re.test(q))) return INTENT.VISUAL;
  if (SUMMARY_PATTERNS.some((re) => re.test(q))) return INTENT.SUMMARY;
  if (/(^|\W)(what|when|where|who|which|how much|how many)\b/i.test(q)) return INTENT.FACT;
  if (/[A-Z]{2,}[-_#]?\d/.test(q)) return INTENT.KEYWORD;
  const history = context.history || [];
  if (history.length && FOLLOWUP_PATTERNS.some((re) => re.test(q))) return INTENT.FOLLOW_UP;
  return INTENT.FACT;
}

/**
 * Resolve the scope of the question.
 *
 * Explicit user intent wins: a selected scope in the panel beats any wording
 * inference, and wording inference beats the default.
 */
export function resolveScope(question, requested, context = {}) {
  const q = String(question || '').toLowerCase();

  // 1. A live selection is the narrowest scope and is never widened.
  if (context.hasSelection && /\b(this|selected|selection|highlighted)\b/.test(q)) {
    return { type: SCOPE.SELECTION };
  }
  if (requested === SCOPE.SELECTION && context.hasSelection) {
    return { type: SCOPE.SELECTION };
  }
  // 2. Explicit page range in the wording: "pages 5-9", "page 12".
  const range = q.match(/\bpages?\s+(\d+)\s*(?:-|–|to|through|and)\s*(\d+)/);
  if (range) {
    return { type: SCOPE.RANGE, from: Number(range[1]) - 1, to: Number(range[2]) - 1 };
  }
  const single = q.match(/\bpage\s+(\d+)\b/);
  if (single) return { type: SCOPE.PAGE, pageIndex: Number(single[1]) - 1 };
  // 3. Wording that names the current page.
  if (/\b(this|current|shown|visible|displayed) page\b/.test(q)) {
    return { type: SCOPE.PAGE, pageIndex: context.currentPage ?? 0 };
  }
  // 4. The panel's selector.
  if (requested === SCOPE.PAGE) return { type: SCOPE.PAGE, pageIndex: context.currentPage ?? 0 };
  if (requested === SCOPE.RANGE && context.range) {
    return { type: SCOPE.RANGE, from: context.range.from, to: context.range.to };
  }
  // 5. Default: the whole document.
  return { type: SCOPE.DOCUMENT };
}

/** The retrieval operation for an intent. */
export function operationFor(intent) {
  switch (intent) {
    case INTENT.EXHAUSTIVE: return 'FULL_SCAN';
    case INTENT.SUMMARY: return 'GLOBAL_SUMMARY';
    case INTENT.SECTION_SUMMARY: return 'SECTION_SUMMARY';
    case INTENT.NUMERICAL: return 'NUMERICAL';
    case INTENT.VISUAL: return 'VISUAL';
    case INTENT.COMPARISON: return 'COMPARISON';
    case INTENT.FOLLOW_UP: return 'HYBRID';
    default: return 'HYBRID';
  }
}

/**
 * Resolve what a follow-up refers to ("it", "the second one").
 * Uses the last question in the conversation and the current viewer context.
 */
export function resolveSubject(question, history, options = {}) {
  const q = String(question || '').toLowerCase();
  if (!/\b(it|that|this|those|these|the same|one)\b/.test(q)) return null;
  const last = [...(history || [])].reverse().find((h) => h && h.role === 'user' && h.question);
  if (!last) return null;
  const ordinal = q.match(/\bthe (first|second|third|fourth|last) one\b/);
  if (ordinal) {
    const items = last.items || [];
    const idx = { first: 0, second: 1, third: 2, fourth: 3, last: items.length - 1 }[ordinal[1]];
    if (items[idx]) return items[idx];
  }
  return last.question;
}

/** Human label for an intent, used in the panel's status line. */
export function intentLabel(intent) {
  switch (intent) {
    case INTENT.EXHAUSTIVE: return 'Exhaustive search';
    case INTENT.SUMMARY: return 'Document summary';
    case INTENT.SECTION_SUMMARY: return 'Section summary';
    case INTENT.COMPARISON: return 'Comparison';
    case INTENT.NUMERICAL: return 'Calculation';
    case INTENT.VISUAL: return 'Visual analysis';
    case INTENT.TRANSLATE: return 'Translation';
    case INTENT.TRANSFORM: return 'Rewrite';
    case INTENT.QUESTION_GEN: return 'Study material';
    case INTENT.EXPLAIN_SELECTION: return 'Selection';
    case INTENT.FOLLOW_UP: return 'Follow-up';
    case INTENT.KEYWORD: return 'Exact search';
    default: return 'Document question';
  }
}
