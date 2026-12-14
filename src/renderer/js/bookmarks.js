/**
 * Auto Bookmarks — generate a real PDF outline from local text heuristics and
 * write it into the saved file (Foxit AI Bookmark, implemented offline).
 *
 * The planner (headingsFromItems / nestHeadings / planOutline) is pure so it is
 * unit-testable in Node with no DOM. The writer lives in pdfwrite.js and uses
 * the same low-level pdf-lib pattern as writeOCProperties.
 *
 * Detection is deliberately conservative: only items clearly larger than the
 * page's body text, short enough to be a title, and not a footer/header become
 * bookmarks. A wrong bookmark is worse than no bookmark.
 */

/** Merge text items that share a baseline into lines. */
export function linesFromItems(items) {
  const lines = [];
  for (const it of Array.isArray(items) ? items : []) {
    const str = String(it.str || '');
    if (!str.trim()) continue;
    const t = it.transform || [0, 0, 0, 0, 0, 0];
    const y = Math.round(Number(t[5]) || 0);
    const height = Math.abs(Number(it.height) || 0);
    let line = lines.find((l) => Math.abs(l.y - y) <= 2);
    if (!line) { line = { y, height, parts: [] }; lines.push(line); }
    line.parts.push({ str, x: Number(t[4]) || 0, width: Math.abs(Number(it.width) || 0) });
    line.height = Math.max(line.height, height);
  }
  for (const l of lines) {
    l.parts.sort((a, b) => a.x - b.x);
    l.text = l.parts.map((p) => p.str).join('').replace(/\s+/g, ' ').trim();
    delete l.parts;
  }
  return lines.sort((a, b) => b.y - a.y).filter((l) => l.text);
}

/** Detect heading candidates from one page's pdf.js textContent items. */
export function headingsFromItems(items, opts = {}) {
  const minRatio = Number(opts.minRatio) > 0 ? Number(opts.minRatio) : 1.12;
  const maxLen = Number(opts.maxLen) > 0 ? Number(opts.maxLen) : 110;
  const maxLevel = Number(opts.maxLevel) >= 0 ? Math.min(Number(opts.maxLevel), 3) : 3;
  const lines = linesFromItems(items);
  if (!lines.length) return [];
  const sizes = lines.map((l) => l.height).filter((h) => h > 0).sort((a, b) => a - b);
  if (!sizes.length) return [];
  // Median is robust to a few large title lines.
  const body = sizes[Math.floor(sizes.length / 2)] || sizes[0];
  const candidates = [];
  for (const l of lines) {
    if (!l.text || l.text.length > maxLen) continue;
    if (l.height < body * minRatio) continue;
    // Reject runaway headers/footers made only of numbers or punctuation.
    if (!/[A-Za-z\u0900-\u097F\u4e00-\u9fff]/.test(l.text)) continue;
    if (/^[\d\s./:|—-]+$/.test(l.text)) continue;
    candidates.push(l);
  }
  // Level = rank among DISTINCT heading sizes, largest first. Comparing each
  // size to the single largest (the old approach) collapsed a 24pt title, a
  // 16pt H1 and a 13pt H2 all into "level 2" whenever the title was large.
  const buckets = Array.from(new Set(candidates.map((l) => Math.round(l.height * 2) / 2)))
    .sort((a, b) => b - a);
  const out = candidates.map((l) => ({
    title: l.text.slice(0, 140),
    y: l.y,
    size: l.height,
    level: Math.min(buckets.indexOf(Math.round(l.height * 2) / 2), maxLevel),
  }));
  // Keep document order (top to bottom) and drop near-duplicate consecutive lines.
  const kept = [];
  for (const h of out.sort((a, b) => b.y - a.y)) {
    if (kept.length && kept[kept.length - 1].title === h.title) continue;
    kept.push(h);
  }
  return kept;
}

/** Nest flat headings into an outline tree. */
export function nestHeadings(headings) {
  const roots = [];
  const stack = [];
  for (const h of headings) {
    const node = { title: h.title, page: h.page, y: h.y, level: h.level, children: [] };
    while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  return roots;
}

/** Build a model of a bounded outline (depth + count capped for safety). */
export function planOutline(roots, opts = {}) {
  const maxNodes = Number(opts.maxNodes) > 0 ? Number(opts.maxNodes) : 200;
  let count = 0;
  let truncated = false;
  const walk = (nodes, depth) => {
    const out = [];
    for (const n of nodes || []) {
      if (count >= maxNodes) { truncated = true; break; }
      count++;
      out.push({
        title: String(n.title || 'Untitled').slice(0, 140),
        page: Number(n.page) || 0,
        y: Number(n.y) || 0,
        level: Math.min(depth, 3),
        children: walk(n.children || [], depth + 1),
      });
    }
    return out;
  };
  const planned = walk(roots, 0);
  return { nodes: planned, count, truncated };
}

/** Collect headings across all pages of a pdf.js proxy. */
export async function detectOutline(pdf, opts = {}) {
  const all = [];
  const numPages = Math.min(Number(pdf.numPages) || 0, Number(opts.maxPages) > 0 ? Number(opts.maxPages) : 400);
  for (let p = 1; p <= numPages; p++) {
    let items = [];
    try {
      const page = await pdf.getPage(p);
      const content = page.getTextContent ? await page.getTextContent() : null;
      items = content && Array.isArray(content.items) ? content.items : [];
    } catch { items = []; }
    for (const h of headingsFromItems(items, opts)) all.push({ ...h, page: p - 1 });
  }
  if (!opts.flat) {
    // Reduce duplicate top-level headings that appear as running titles.
    const seen = new Set();
    const unique = all.filter((h) => {
      const key = `${h.title.toLowerCase()}|${h.level}`;
      if (seen.has(key) && h.level === 0) return false;
      seen.add(key);
      return true;
    });
    return planOutline(nestHeadings(unique), opts);
  }
  return planOutline(nestHeadings(all), opts);
}
