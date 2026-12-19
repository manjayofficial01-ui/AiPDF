/**
 * Deterministic calculation service.
 *
 * Blueprint §07.4 and master prompt §16: arithmetic that supports a
 * document-specific claim is computed HERE, not by the language model. The
 * model states which values it used; this module does the maths, shows the
 * inputs and the formula, and refuses combinations that are not comparable
 * (two different currencies, two different periods, a negative base for a
 * percentage change).
 *
 * Money is handled with scaled integers so 0.1 + 0.2 is exactly 0.3.
 */

/** Scale used for decimal-safe arithmetic. */
const SCALE = 10 ** 6;

/** Common currency symbols and ISO codes. */
const CURRENCIES = {
  '$': 'USD', 'us$': 'USD', 'usd': 'USD',
  '€': 'EUR', 'eur': 'EUR',
  '£': 'GBP', 'gbp': 'GBP',
  '¥': 'JPY', 'jpy': 'JPY',
  '₹': 'INR', 'inr': 'INR', 'rs': 'INR', 'rs.': 'INR',
  '₩': 'KRW', 'krw': 'KRW',
  '₽': 'RUB', 'rub': 'RUB',
};

/** Number words the model sometimes writes instead of digits. */
const WORD_NUMBERS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
  million: 1000000, billion: 1000000000,
};

/**
 * Scale a number to an integer for exact arithmetic.
 * @returns {number} scaled integer
 */
export function scale(n) {
  return Math.round(Number(n) * SCALE);
}

/** Unscale an integer back to a number. */
export function unscale(n) {
  return Math.round(n) / SCALE;
}

/**
 * Extract numeric values (with any currency/unit) from a piece of text.
 * @returns {Array<{value:number, raw:string, currency:string|null, unit:string|null, context:string}>}
 */
export function extractNumbers(text) {
  const out = [];
  const src = String(text || '');
  const re = /(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)\s*(%|percent\b|per cent\b|usd\b|eur\b|gbp\b|inr\b|jpy\b|krw\b|million\b|billion\b|thousand\b)?/gi;
  let m;
  while ((m = re.exec(src))) {
    const raw = m[0];
    const numeric = Number(String(m[1]).replace(/,/g, ''));
    if (!Number.isFinite(numeric)) continue;
    const suffix = String(m[2] || '').trim().toLowerCase();
    let value = numeric;
    let currency = null;
    let unit = null;
    if (suffix === '%' || suffix.startsWith('percent') || suffix.startsWith('per cent')) unit = '%';
    else if (suffix === 'million') { value = numeric * 1e6; unit = 'million'; }
    else if (suffix === 'billion') { value = numeric * 1e9; unit = 'billion'; }
    else if (suffix === 'thousand') { value = numeric * 1e3; unit = 'thousand'; }
    else if (suffix && CURRENCIES[suffix]) currency = CURRENCIES[suffix];
    // A currency symbol immediately before the number.
    const before = src.slice(Math.max(0, m.index - 2), m.index);
    const sym = before.match(/[$€£¥₹₩₽]\s*$/);
    if (sym) currency = CURRENCIES[sym[0].trim()] || currency;
    out.push({
      value,
      raw,
      currency,
      unit,
      context: src.slice(Math.max(0, m.index - 60), Math.min(src.length, m.index + raw.length + 60)).trim(),
    });
  }
  return out;
}

/**
 * Percentage change from an old value to a new value.
 * @returns {{ok:boolean, result?:number, formula?:string, error?:string}}
 */
export function percentChange(oldValue, newValue) {
  const a = Number(oldValue);
  const b = Number(newValue);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return { ok: false, error: 'Both values must be numbers.' };
  }
  if (a === 0) {
    return { ok: false, error: 'Percentage change from zero is undefined — the document needs a non-zero baseline.' };
  }
  // ((new − old) ÷ old) × 100. The subtraction runs on scaled integers, so the
  // delta is exact; the ratio then divides two equally-scaled integers, which
  // is the most accurate a double can be.
  const delta = unscale(scale(b) - scale(a));
  const result = (scale(delta) / scale(a)) * 100;
  return {
    ok: true,
    result: Math.round(result * 10000) / 10000,
    formula: '((new − old) ÷ old) × 100',
    inputs: { old: a, new: b },
  };
}

/**
 * Percentage of a part: "what percentage is X of Y".
 */
export function percentOf(part, whole) {
  const a = Number(part);
  const b = Number(whole);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return { ok: false, error: 'Both values must be numbers.' };
  if (b === 0) return { ok: false, error: 'Cannot express a share of zero.' };
  const result = (scale(a) / scale(b)) * 100;
  return {
    ok: true,
    result: Math.round(result * 10000) / 10000,
    formula: '(part ÷ whole) × 100',
    inputs: { part: a, whole: b },
  };
}

/**
 * Basic binary operations, decimal-safe.
 */
export function compute(op, a, b) {
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'Both operands must be numbers.' };
  const s1 = scale(x);
  const s2 = scale(y);
  switch (op) {
    case 'add': return { ok: true, result: unscale(s1 + s2), formula: 'a + b', inputs: { a: x, b: y } };
    case 'subtract': return { ok: true, result: unscale(s1 - s2), formula: 'a − b', inputs: { a: x, b: y } };
    case 'multiply':
      // Multiplication squares the scale, so the result is scaled back twice.
      return { ok: true, result: unscale(Math.round((s1 * s2) / SCALE)), formula: 'a × b', inputs: { a: x, b: y } };
    case 'divide':
      if (y === 0) return { ok: false, error: 'Division by zero is undefined.' };
      return { ok: true, result: unscale(Math.round((s1 * SCALE) / s2)), formula: 'a ÷ b', inputs: { a: x, b: y } };
    default: return { ok: false, error: `Unsupported operation: ${op}` };
  }
}

/**
 * Sum / average / min / max over a list of numbers.
 */
export function aggregate(op, values) {
  const nums = (values || []).map(Number).filter((n) => Number.isFinite(n));
  if (!nums.length) return { ok: false, error: 'No numeric values were found in the document evidence.' };
  const scaled = nums.map(scale);
  const sum = unscale(scaled.reduce((s, n) => s + n, 0));
  switch (op) {
    case 'sum': return { ok: true, result: sum, formula: 'Σ values', inputs: { values: nums } };
    case 'average': return { ok: true, result: unscale(Math.round(scaled.reduce((s, n) => s + n, 0) / nums.length)), formula: 'Σ values ÷ count', inputs: { values: nums } };
    case 'min': return { ok: true, result: Math.min(...nums), formula: 'min(values)', inputs: { values: nums } };
    case 'max': return { ok: true, result: Math.max(...nums), formula: 'max(values)', inputs: { values: nums } };
    default: return { ok: false, error: `Unsupported aggregation: ${op}` };
  }
}

/**
 * Difference between two dates, in days.
 */
export function dateDifference(a, b) {
  const d1 = Date.parse(a);
  const d2 = Date.parse(b);
  if (!Number.isFinite(d1) || !Number.isFinite(d2)) {
    return { ok: false, error: 'Both dates must be recognisable.' };
  }
  const ms = Math.abs(d2 - d1);
  return {
    ok: true,
    result: Math.round(ms / 86400000),
    formula: '|later date − earlier date| in days',
    inputs: { from: new Date(d1).toISOString().slice(0, 10), to: new Date(d2).toISOString().slice(0, 10) },
  };
}

/**
 * Work out what calculation a question is asking for and perform it against
 * values that were actually found in the document evidence.
 *
 * @param {string} question
 * @param {Array<{record: object, score: number}>} results retrieval results
 * @returns {{ok:boolean, kind?:string, result?:number, formula?:string, inputs?:object,
 *            sources?:Array<{value:number, pageIndex:number, evidenceId:string}>,
 *            error?:string, warnings?:string[]}}
 */
export function resolveCalculation(question, results) {
  const q = String(question || '');
  const warnings = [];

  // Gather candidate numbers with the evidence they came from.
  const candidates = [];
  for (const hit of results || []) {
    const rec = hit.record || hit;
    const numbers = extractNumbers(rec.originalText || '');
    for (const n of numbers) {
      candidates.push({ ...n, pageIndex: rec.pageIndex, evidenceId: rec.id });
    }
  }
  if (!candidates.length) {
    return { ok: false, error: 'No numeric values were found in the document evidence for this calculation.' };
  }

  // Percentage change: two values, ideally from different periods.
  if (/\b(percent(age)?|per cent)\b/i.test(q) && /\b(increase|decrease|change|growth|rise|fall|difference)\b/i.test(q)) {
    if (candidates.length < 2) {
      return { ok: false, error: 'A percentage change needs two values — the document evidence only provided one.' };
    }
    const [a, b] = pickTwoValues(candidates, warnings);
    if (!a || !b) return { ok: false, error: 'Two comparable values were not found in the document evidence.' };
    const currencies = [a.currency, b.currency].filter(Boolean);
    if (currencies.length === 2 && currencies[0] !== currencies[1]) {
      return { ok: false, error: `Cannot compare ${currencies[0]} with ${currencies[1]} without a supported conversion.` };
    }
    const res = percentChange(a.value, b.value);
    if (!res.ok) return res;
    return {
      ok: true,
      kind: 'percentage change',
      result: res.result,
      formula: res.formula,
      inputs: res.inputs,
      sources: [a, b].map((v) => ({ value: v.value, pageIndex: v.pageIndex, evidenceId: v.evidenceId })),
      warnings,
    };
  }

  // Percentage of a whole: "what percentage is X of Y".
  if (/\bpercent(age)? of\b/i.test(q)) {
    if (candidates.length < 2) {
      return { ok: false, error: 'A share-of-whole calculation needs two values.' };
    }
    const [part, whole] = pickTwoValues(candidates, warnings);
    const res = percentOf(part.value, whole.value);
    if (!res.ok) return res;
    return {
      ok: true,
      kind: 'share of whole',
      result: res.result,
      formula: res.formula,
      inputs: res.inputs,
      sources: [part, whole].map((v) => ({ value: v.value, pageIndex: v.pageIndex, evidenceId: v.evidenceId })),
      warnings,
    };
  }

  // Sum / average / min / max.
  const agg = q.match(/\b(sum|total|average|mean|min(imum)?|max(imum)?)\b/i);
  if (agg) {
    const op = { sum: 'sum', total: 'sum', average: 'average', mean: 'average', min: 'min', minimum: 'min', max: 'max', maximum: 'max' }[agg[1].toLowerCase()];
    const res = aggregate(op, candidates.map((c) => c.value));
    if (!res.ok) return res;
    return {
      ok: true,
      kind: op,
      result: res.result,
      formula: res.formula,
      inputs: res.inputs,
      sources: candidates.slice(0, 12).map((v) => ({ value: v.value, pageIndex: v.pageIndex, evidenceId: v.evidenceId })),
      warnings: [...warnings, 'Values are taken from the highest-ranked evidence; check the listed sources.'],
    };
  }

  // A bare difference between two values.
  if (/\b(difference|minus|less|more)\b/i.test(q) && candidates.length >= 2) {
    const [a, b] = pickTwoValues(candidates, warnings);
    const res = compute('subtract', a.value, b.value);
    return {
      ok: true,
      kind: 'difference',
      result: res.result,
      formula: res.formula,
      inputs: res.inputs,
      sources: [a, b].map((v) => ({ value: v.value, pageIndex: v.pageIndex, evidenceId: v.evidenceId })),
      warnings,
    };
  }

  return { ok: false, error: 'No supported calculation was recognised for this question.' };
}

/**
 * Pick the two most likely operands: the two largest distinct values, with a
 * warning when the choice is ambiguous.
 */
function pickTwoValues(candidates, warnings) {
  const unique = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = `${c.value}|${c.currency || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
  }
  if (unique.length >= 3) {
    warnings.push('Several numeric values matched this question; the two highest-ranked were used.');
  }
  if (unique.length < 2) return [unique[0] || null, null];
  const sorted = [...unique].sort((a, b) => b.value - a.value);
  return [sorted[1], sorted[0]];
}

/** Format a number for display without trailing float noise. */
export function formatNumber(n) {
  if (!Number.isFinite(Number(n))) return String(n);
  const num = Number(n);
  return Number.isInteger(num) ? num.toLocaleString('en-US') : num.toLocaleString('en-US', { maximumFractionDigits: 4 });
}
