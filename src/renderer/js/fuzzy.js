/* ── Fuzzy matching ────────────────────────────────────────────────────────
   One ranking rule for every fuzzy list in the app: the command palette
   (Ctrl+K) and the settings search. Two copies of these bands would be two
   different answers to "what did the user mean", so they live in one place.

   The band order is the whole point. A name that CONTAINS the query must
   always beat one that merely contains its letters scattered across a longer
   word — scoring them in the same band is what let "Compare with another PDF"
   outrank "Sticky note" when you typed "note". */

/** Score a scattered-character match. Higher is better; 0 means no match. */
export function subsequenceScore(query, text) {
  let ti = 0, score = 0, streak = 0;
  for (const ch of query) {
    const f = text.indexOf(ch, ti);
    if (f < 0) return 0;
    streak = f === ti ? streak + 1 : 0;
    score += 12 - Math.min(10, f - ti) + streak * 6;
    ti = f + 1;
  }
  return score;
}

/**
 * Rank a list entry against a query. 0 means "no match".
 *
 * The bands matter more than the numbers: a name that CONTAINS the query must
 * always beat one that merely contains its letters scattered across a longer
 * word. Scoring them in the same band is what let "Compare with another PDF"
 * outrank "Sticky note" when you typed "note".
 *
 *   exact name            → strongest
 *   name starts with it
 *   name contains it
 *   group name contains it
 *   scattered characters in the name
 *   scattered characters across name + group   → weakest
 *
 * `query` must already be lower-cased; `label` and `group` are lower-cased
 * here so callers can pass the strings exactly as they are written.
 */
export function fuzzyScore(query, label, group) {
  if (!query) return 1;
  const l = String(label || '').toLowerCase();
  const g = String(group || '').toLowerCase();
  if (l === query) return 100000;
  let i = l.indexOf(query);
  if (i === 0) return 90000;
  if (i > 0) return 70000 - i;
  i = g.indexOf(query);
  if (i >= 0) return 30000 - i;
  const s = subsequenceScore(query, l);
  if (s > 0) return 10000 + s;
  const s2 = subsequenceScore(query, `${g} ${l}`);
  return s2 > 0 ? 1000 + s2 : 0;
}
