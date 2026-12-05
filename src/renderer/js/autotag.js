/**
 * autotag.js — offline PDF/UA auto-tagging.
 *
 * Turns an untagged PDF into a tagged one, entirely on this machine. No
 * network, no cloud service, no model API: the structure is inferred from
 * what the file already knows — the geometry and the font sizes of its own
 * text runs — and written as a real structure tree whose leaves are marked
 * content identifiers (MCIDs) that actually exist in the page content
 * streams.
 *
 * The rule this module lives by: a tag is only written where the file really
 * contains the content it claims. There is no /MarkInfo flip on an untagged
 * document. Every structure element points at an MCID that a reader will
 * find in the page the element names, and every MCID written into a content
 * stream wraps a text-showing operator that was already there.
 *
 * Two layers:
 *
 *   1. A PURE core with no imports at all — run grouping, table-grid
 *      detection, role inference, content-stream tokenising and the text
 *      state machine. It can be unit-checked on its own (the gate does this
 *      through the running renderer).
 *   2. The plumbing that needs pdf.js (to read the text) and pdf-lib (to
 *      write the result). Both are loaded on demand so the pure core stays
 *      importable outside the renderer.
 *
 * The pdf.js / pdf-lib handles are injectable (`opts.pdfjs`, `opts.pdfLib`)
 * purely as a test seam. The shipped path — the one the gate drives through
 * the real app — passes neither and therefore uses './viewer.js' and
 * '/v/pdf-lib.js'.
 */

/* ── Structure types used ───────────────────────────────────────────────── */

export const TAG = {
  DOCUMENT: 'Document',
  P: 'P',
  H1: 'H1',
  H2: 'H2',
  H3: 'H3',
  TABLE: 'Table',
  TR: 'TR',
  TH: 'TH',
  TD: 'TD',
};

/** Every standard structure type this module can emit. No custom tags. */
export const STRUCTURE_TYPES = ['Document', 'P', 'H1', 'H2', 'H3', 'Table', 'TR', 'TH', 'TD'];

/* ── Tunables ───────────────────────────────────────────────────────────── */

/**
 * The inference thresholds. They are ratios against the document's own body
 * size, not absolute point sizes, because a document set in 8pt needs the
 * same decisions as one set in 14pt.
 */
export const DEFAULTS = {
  /** A run at least this much larger than body size is a heading. */
  headingRatio: 1.15,
  /** A run at most this much smaller than body size is a sub-heading. */
  subRatio: 0.85,
  /** Runs this close to a threshold are reported as ambiguous. */
  nearRatio: 0.03,
  /** pt — how far apart two x positions may be and still be one column. */
  colTolerance: 3,
  /** pt — how far apart two y positions may be and still be one line. */
  rowTolerance: 2.5,
  /** A table needs at least this many columns … */
  minColumns: 2,
  /** … and at least this many rows. */
  minRows: 2,
  /** pt — how far a text-showing operator may sit from a text run. */
  matchTolerance: 3,
  /** Minimum spacing between two grid columns, pt (keeps one column from
   *  being counted twice). */
  minColumnGap: 4,
};

/* ── 1. Pure core ───────────────────────────────────────────────────────── */

/** Round a font size so 10.02 and 10.04 land in the same bucket. */
export function sizeKey(size) {
  return Math.round(Number(size || 0) * 10) / 10;
}

/**
 * The body size of a set of runs: the most common font size. Ties are broken
 * by the larger total character count, then by the smaller size (body text
 * is more often small than large).
 */
export function modalSize(runs) {
  const buckets = new Map();
  for (const r of runs) {
    const key = sizeKey(r.size);
    if (!key) continue;
    const b = buckets.get(key) || { size: key, count: 0, chars: 0 };
    b.count += 1;
    b.chars += String(r.text || '').length;
    buckets.set(key, b);
  }
  let best = null;
  for (const b of buckets.values()) {
    if (!best) { best = b; continue; }
    if (b.count > best.count) { best = b; continue; }
    if (b.count === best.count && b.chars > best.chars) { best = b; continue; }
    if (b.count === best.count && b.chars === best.chars && b.size < best.size) best = b;
  }
  return best ? best.size : 0;
}

/**
 * Group text runs into visual lines: runs whose baselines are within
 * `rowTolerance` of each other are one line, ordered top to bottom and left
 * to right.
 */
export function groupLines(runs, opts = {}) {
  const tol = opts.rowTolerance ?? DEFAULTS.rowTolerance;
  const sorted = [...runs].sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  for (const run of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - run.y) <= tol) { line.runs.push(run); continue; }
    lines.push({ y: run.y, runs: [run] });
  }
  for (const line of lines) line.runs.sort((a, b) => a.x - b.x);
  return lines;
}

/** The runs of `line` whose x matches a run of `other`, within tolerance. */
function alignLines(line, other, tol) {
  const used = new Set();
  const pairs = [];
  for (const run of line.runs) {
    let best = -1;
    let bestD = tol;
    other.runs.forEach((o, i) => {
      if (used.has(i)) return;
      const d = Math.abs(o.x - run.x);
      if (d <= bestD) { bestD = d; best = i; }
    });
    if (best >= 0) { used.add(best); pairs.push({ x: run.x, a: run, b: other.runs[best] }); }
  }
  return pairs;
}

/**
 * Find tabular grids on one page.
 *
 * The detector is deliberately simple and says so: a grid is two or more
 * consecutive lines that share two or more column x positions (within
 * `colTolerance`). The first row of the grid is the header row.
 *
 * What it cannot do: tell a real table from text that merely happens to
 * line up in columns, tell a header row from a repeated first row, or see a
 * table whose cells are drawn as vector graphics instead of text.
 */
export function detectTables(runs, opts = {}) {
  const colTol = opts.colTolerance ?? DEFAULTS.colTolerance;
  const minCols = opts.minColumns ?? DEFAULTS.minColumns;
  const minRows = opts.minRows ?? DEFAULTS.minRows;
  const minGap = opts.minColumnGap ?? DEFAULTS.minColumnGap;
  if (!runs.length) return [];

  const lines = groupLines(runs, opts);
  const grids = [];
  let i = 0;
  while (i < lines.length - 1) {
    const grid = growGrid(lines, i, { colTol, minCols, minRows, minGap });
    if (!grid) { i += 1; continue; }
    grids.push(grid);
    i = grid.endLine + 1;
  }
  return grids;
}

function growGrid(lines, start, o) {
  const first = lines[start];
  const second = lines[start + 1];
  const cols = alignLines(first, second, o.colTol);
  if (cols.length < o.minCols) return null;

  // Distinct columns, at least minGap apart, otherwise one column counted twice.
  const columnX = [];
  for (const c of cols) {
    if (!columnX.some((x) => Math.abs(x - c.x) <= o.colTol)) columnX.push(c.x);
  }
  if (columnX.length < o.minCols) return null;
  const sortedX = columnX.sort((a, b) => a - b);
  for (let k = 1; k < sortedX.length; k++) {
    if (sortedX[k] - sortedX[k - 1] < o.minGap) return null;
  }

  // Extend downwards while the next line still matches the same columns.
  let end = start + 1;
  for (let k = start + 2; k < lines.length; k++) {
    const hit = alignLines(first, lines[k], o.colTol)
      .filter((c) => sortedX.some((x) => Math.abs(x - c.x) <= o.colTol));
    if (hit.length < o.minCols) break;
    end = k;
  }
  if (end - start + 1 < o.minRows) return null;

  // Rows of a grid are evenly spaced; a wild gap means we grabbed two
  // unrelated blocks of text.
  const gaps = [];
  for (let k = start; k < end; k++) gaps.push(lines[k].y - lines[k + 1].y);
  const firstGap = Math.abs(gaps[0]);
  if (firstGap <= 0) return null;
  for (const g of gaps) {
    if (Math.abs(g) <= 0) return null;
    if (Math.abs(g) > firstGap * 4 || Math.abs(g) < firstGap / 4) return null;
  }

  const rows = [];
  for (let k = start; k <= end; k++) {
    const cells = [];
    for (const x of sortedX) {
      let best = null;
      let bestD = o.colTol;
      for (const run of lines[k].runs) {
        const d = Math.abs(run.x - x);
        if (d <= bestD) { bestD = d; best = run; }
      }
      if (best) cells.push(best);
    }
    if (cells.length < o.minCols) return null;
    rows.push(cells);
  }

  return {
    startLine: start,
    endLine: end,
    columns: sortedX,
    rows,
    headerRows: 1,
    rowCount: rows.length,
    columnCount: sortedX.length,
  };
}

/**
 * Assign a structural role to every text run.
 *
 * The rules, in order:
 *   1. A run inside a detected table grid is a table cell: /TH in the
 *      header row, /TD in the body rows.
 *   2. The body size is the modal font size of the runs that are NOT table
 *      cells — body text is what is left over once the tables are taken out.
 *   3. Distinct sizes above the body size are heading tiers: the largest is
 *      /H1, the next one down /H2, anything below that /H2 as well.
 *   4. A run at most `subRatio` of the body size is a sub-heading: /H3.
 *   5. Everything else is body copy: /P.
 */
export function inferRoles(runs, opts = {}) {
  const headingRatio = opts.headingRatio ?? DEFAULTS.headingRatio;
  const subRatio = opts.subRatio ?? DEFAULTS.subRatio;
  const nearRatio = opts.nearRatio ?? DEFAULTS.nearRatio;

  const bodyRuns = runs.filter((r) => !r.cell);
  const pool = bodyRuns.length ? bodyRuns : runs;
  const bodySize = modalSize(pool);

  const tiers = [];
  for (const r of pool) {
    const key = sizeKey(r.size);
    if (key <= bodySize) continue;
    if (!tiers.some((t) => t === key)) tiers.push(key);
  }
  tiers.sort((a, b) => b - a);

  const ambiguous = [];
  const out = runs.map((run) => {
    const key = sizeKey(run.size);
    let role = TAG.P;
    let reason = 'same size as body copy';
    if (run.cell) {
      role = run.cell.header ? TAG.TH : TAG.TD;
      reason = run.cell.header
        ? 'inside a detected table grid, header row'
        : 'inside a detected table grid, body row';
    } else if (!bodySize) {
      role = TAG.P;
      reason = 'no body size could be established';
    } else {
      const ratio = key / bodySize;
      if (ratio >= headingRatio) {
        const tier = tiers.indexOf(key);
        role = tier === 0 ? TAG.H1 : TAG.H2;
        reason = `${key}pt is ${Math.round(ratio * 100 - 100)}% above the ${bodySize}pt body size`;
        if (tier > 0) reason += ` (heading tier ${tier + 1})`;
      } else if (ratio <= subRatio) {
        role = TAG.H3;
        reason = `${key}pt is ${Math.round(100 - ratio * 100)}% below the ${bodySize}pt body size`;
      } else {
        role = TAG.P;
        reason = `${key}pt matches the ${bodySize}pt body size`;
      }
      if (Math.abs(ratio - headingRatio) <= nearRatio || Math.abs(ratio - subRatio) <= nearRatio) {
        ambiguous.push({
          reason: `run size ${key}pt sits within ${Math.round(nearRatio * 100)}% of a role threshold`,
          page: run.page, x: Math.round(run.x), y: Math.round(run.y),
          text: String(run.text || '').slice(0, 80), assigned: role,
        });
      }
    }
    return { run, role, reason };
  });

  return { bodySize, tiers, assignments: out, ambiguous };
}

/* ── Content stream: tokenising and the text state machine ─────────────── */

const WHITESPACE = new Set([' ', '\n', '\r', '\t', '\f', '\0']);
const DELIMITERS = '()<>[]{}/%';

function isDelimiter(ch) {
  return WHITESPACE.has(ch) || DELIMITERS.includes(ch);
}

function isNumberStart(ch) {
  return (ch >= '0' && ch <= '9') || ch === '+' || ch === '-' || ch === '.';
}

/** Scan a literal string "( ... )", honouring escapes and nesting. */
function scanLiteral(src, i) {
  let depth = 0;
  let j = i;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') { j += 2; continue; }
    if (ch === '(') { depth += 1; j += 1; continue; }
    if (ch === ')') {
      depth -= 1;
      j += 1;
      if (depth <= 0) return j;
      continue;
    }
    j += 1;
  }
  return j;
}

/** Scan an array "[ ... ]", honouring nested arrays and literal strings. */
function scanArray(src, i) {
  let depth = 1;
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') { j += 2; continue; }
    if (ch === '(') { j = scanLiteral(src, j); continue; }
    if (ch === '[') { depth += 1; j += 1; continue; }
    if (ch === ']') {
      depth -= 1;
      j += 1;
      if (depth <= 0) return j;
      continue;
    }
    j += 1;
  }
  return j;
}

/**
 * Split a decoded content stream into tokens.
 *
 * The scanner is deliberately forgiving: an unknown byte becomes part of an
 * operator token rather than throwing, because a content stream is allowed
 * to contain things this module does not model (inline images, PostScript
 * calculator functions, vendor extensions). Inline images are skipped whole,
 * so their binary payload never confuses the operator stream.
 */
export function tokenizeContent(src) {
  const tokens = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (WHITESPACE.has(ch)) { i += 1; continue; }
    if (ch === '%') {
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i += 1;
      continue;
    }
    if (ch === '(') {
      const end = scanLiteral(src, i);
      tokens.push({ type: 'string', start: i, end, value: src.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') {
      const close = src.indexOf('>>', i + 2);
      const end = close < 0 ? n : close + 2;
      tokens.push({ type: 'dict', start: i, end });
      i = end;
      continue;
    }
    if (ch === '<') {
      const close = src.indexOf('>', i + 1);
      const end = close < 0 ? n : close + 1;
      tokens.push({ type: 'hexstring', start: i, end });
      i = end;
      continue;
    }
    if (ch === '[') {
      const end = scanArray(src, i);
      tokens.push({ type: 'array', start: i, end });
      i = end;
      continue;
    }
    if (ch === ']' || ch === ')' || ch === '{' || ch === '}') { i += 1; continue; }
    if (ch === '/') {
      let j = i + 1;
      while (j < n && !isDelimiter(src[j])) j += 1;
      tokens.push({ type: 'name', start: i, end: j, value: src.slice(i + 1, j) });
      i = j;
      continue;
    }
    if (isNumberStart(ch)) {
      let j = i;
      while (j < n && !isDelimiter(src[j])) j += 1;
      const raw = src.slice(i, j);
      const value = Number.parseFloat(raw);
      tokens.push({ type: 'number', start: i, end: j, value: Number.isFinite(value) ? value : 0, raw });
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !isDelimiter(src[j])) j += 1;
    if (j === i) { i += 1; continue; }
    const op = src.slice(i, j);
    tokens.push({ type: 'op', start: i, end: j, value: op });
    i = j;
    if (op === 'BI') {
      // Inline image: skip the binary payload up to the EI keyword.
      const idAt = src.indexOf('ID', i);
      if (idAt < 0) break;
      const ei = /EI[\s\]/<]/.exec(src.slice(idAt));
      if (!ei) break;
      i = idAt + ei.index + 2;
    }
  }
  return tokens;
}

/** Translate a matrix by (tx, ty): m' = translate × m. */
function translate(m, tx, ty) {
  return [
    m[0], m[1], m[2], m[3],
    tx * m[0] + ty * m[2] + m[4],
    tx * m[1] + ty * m[3] + m[5],
  ];
}

/**
 * Walk the operators of a content stream and report every text-showing
 * operation: where the text starts, how big it is, and exactly which bytes
 * of the stream it occupies.
 *
 * Only the text state is modelled — enough to know the origin of every
 * text run. Glyph advances are not needed for that: `Td` and `T*` move the
 * *line* matrix, and `Tm` sets both matrices outright.
 */
export function textShowOps(tokens) {
  const ops = [];
  const stack = [];
  let operandStart = -1;
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let fontSize = 0;
  let rise = 0;

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const tail = (k) => stack[stack.length - k];
  const nextLine = () => {
    tlm = translate(tlm, 0, -leading);
    tm = tlm.slice();
  };

  for (const token of tokens) {
    if (token.type !== 'op') {
      if (operandStart < 0) operandStart = token.start;
      stack.push(token);
      continue;
    }
    const op = token.value;
    if (op === 'BT') {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (op === 'Tm') {
      const a = num(tail(6)?.value); const b = num(tail(5)?.value);
      const c = num(tail(4)?.value); const d = num(tail(3)?.value);
      const e = num(tail(2)?.value); const f = num(tail(1)?.value);
      tm = [a, b, c, d, e, f];
      tlm = tm.slice();
    } else if (op === 'Td') {
      const tx = num(tail(2)?.value); const ty = num(tail(1)?.value);
      tlm = translate(tlm, tx, ty);
      tm = tlm.slice();
    } else if (op === 'TD') {
      const tx = num(tail(2)?.value); const ty = num(tail(1)?.value);
      leading = -ty;
      tlm = translate(tlm, tx, ty);
      tm = tlm.slice();
    } else if (op === 'T*') {
      nextLine();
    } else if (op === 'TL') {
      leading = num(tail(1)?.value);
    } else if (op === 'Tf') {
      fontSize = num(tail(1)?.value);
    } else if (op === 'Ts') {
      rise = num(tail(1)?.value);
    } else if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
      if (op === "'" || op === '"') nextLine();
      if (operandStart >= 0) {
        ops.push({
          op,
          opStart: token.start,
          opEnd: token.end,
          operandStart,
          x: tm[4],
          y: tm[5] + rise,
          size: fontSize * Math.hypot(tm[0], tm[1]),
        });
      }
    }
    stack.length = 0;
    operandStart = -1;
  }
  return ops;
}

/**
 * Pair every text-showing operation with the text run it draws.
 *
 * Position is the primary signal (the content stream and pdf.js agree on
 * PDF user space once the viewport transform is undone). When the two sides
 * disagree — text that lives in a Form XObject, or a `TJ` that pdf.js splits
 * into several items — the leftover runs are matched by order instead, and
 * the report says which mode was used.
 */
export function matchShowOps(showOps, runs, opts = {}) {
  const tol = opts.matchTolerance ?? DEFAULTS.matchTolerance;
  const used = new Set();
  const pairs = [];
  let matched = 0;

  for (const op of showOps) {
    let best = -1;
    let bestD = tol;
    runs.forEach((run, i) => {
      if (used.has(i)) return;
      const d = Math.hypot(run.x - op.x, run.y - op.y);
      if (d <= bestD) { bestD = d; best = i; }
    });
    if (best >= 0) { used.add(best); matched += 1; }
    pairs.push({ op, run: best >= 0 ? runs[best] : null, distance: best >= 0 ? bestD : null });
  }

  const leftover = runs.filter((_, i) => !used.has(i));
  if (leftover.length && showOps.length) {
    // Order fallback for whatever geometry could not place.
    let k = 0;
    for (const pair of pairs) {
      if (pair.run) continue;
      if (k >= leftover.length) break;
      pair.run = leftover[k];
      pair.distance = null;
      pair.fallback = 'order';
      k += 1;
    }
  }

  const placed = pairs.filter((p) => p.run).length;
  return {
    pairs,
    matched: placed,
    unmatchedOps: pairs.length - placed,
    unmatchedRuns: runs.length - placed,
    mode: matched ? 'position' : (pairs.some((p) => p.fallback) ? 'order' : 'none'),
  };
}

/**
 * Insert marked-content sequences into a decoded content stream.
 *
 * `marks` is a list of { at, text } insertions, applied at the given byte
 * offsets. Nothing else in the stream is touched: the original operators
 * stay byte for byte, so the page keeps rendering exactly as it did.
 */
export function spliceContent(src, marks) {
  const ordered = [...marks].sort((a, b) => (a.at - b.at) || (a.order - b.order));
  let out = '';
  let cursor = 0;
  for (const mark of ordered) {
    if (mark.at < cursor) continue;
    out += src.slice(cursor, mark.at);
    out += mark.text;
    cursor = mark.at;
  }
  out += src.slice(cursor);
  return out;
}

/* ── 2. Reading the source document ─────────────────────────────────────── */

/** Load pdf.js (the renderer's own copy) unless one was injected. */
async function loadPdfjs(opts) {
  if (opts.pdfjs) return opts.pdfjs;
  const view = await import('./viewer.js');
  return view.pdfjs;
}

/** Load pdf-lib (the renderer's own bundle) unless one was injected. */
async function loadPdfLib(opts) {
  if (opts.pdfLib) return opts.pdfLib;
  return import('/v/pdf-lib.js');
}

/**
 * Read every page's text runs with pdf.js.
 *
 * The run positions are converted back into PDF user space by undoing the
 * page viewport transform, so they can be compared with the positions the
 * content stream itself reports.
 */
export async function readDocumentRuns(bytes, opts = {}) {
  const pdfjs = await loadPdfjs(opts);
  /* The CMap and standard-font paths only exist in the renderer; outside it
     (unit checks) pdf.js must not be pointed at a URL that cannot be read. */
  const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  const doc = await pdfjs.getDocument({
    data: bytes.slice(0),
    ...(inBrowser ? {
      cMapUrl: '/v/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/v/stdfonts/',
    } : {}),
    isEvalSupported: false,
    disableAutoFetch: true,
  }).promise;

  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const text = await page.getTextContent({ normalizeWhitespace: false, includeMarkedContent: false });
      const runs = [];
      for (const item of text.items || []) {
        if (!item || !item.str || !item.str.trim()) continue;
        if (item.type && item.type !== 'glyph') continue;
        /* pdf.js reports the text item transform in PDF user space — the
           viewport transform is what maps it to screen coordinates — so it
           can be compared with the content stream's own text matrix
           directly. (The rest of the editor reads these the same way; see
           search.js itemRect() and textblocks.js textRuns().) */
        const t = item.transform || [1, 0, 0, 1, 0, 0];
        runs.push({
          page: n,
          x: t[4],
          y: t[5],
          size: Math.hypot(t[2], t[3]) || Math.hypot(t[3], t[1]) || 0,
          width: item.width || 0,
          height: item.height || 0,
          text: item.str,
        });
      }
      pages.push({ page: n, width: viewport.width, height: viewport.height, runs });
    }
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
  return pages;
}

/* ── 3. Reading and writing the PDF with pdf-lib ────────────────────────── */

/** Decode a raw stream into its content bytes. */
function decodeStream(stream, PL) {
  if (!stream) return null;
  try {
    if (typeof PL.decodePDFRawStream === 'function') {
      const decoded = PL.decodePDFRawStream(stream);
      const bytes = decoded.decode();
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    }
  } catch { /* unsupported filter */ }
  try {
    if (typeof stream.getContents === 'function') return stream.getContents();
  } catch { /* not a stream */ }
  return null;
}

/** The page's content stream(s) as one decoded latin1 string. */
function pageContent(page, PL) {
  const contents = page.node.Contents();
  const streams = contents instanceof PL.PDFArray ? contents.asArray() : (contents ? [contents] : []);
  let text = '';
  for (const raw of streams) {
    const stream = raw instanceof PL.PDFRef ? page.node.context.lookup(raw) : raw;
    const bytes = decodeStream(stream, PL);
    if (!bytes) continue;
    text += latin1(bytes);
  }
  return { text, streams, array: contents instanceof PL.PDFArray };
}

/** Bytes → a latin1 string, one char per byte, so offsets stay byte offsets. */
export function latin1(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return out;
}

/** A latin1 string back into bytes. */
export function latin1ToBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

/**
 * Replace a page's content with `bytes`.
 *
 * The page's existing content stream is rewritten in place when there is
 * exactly one, so the tagged file keeps the original object graph and does
 * not carry a dead copy of the page content. A page with several content
 * streams is merged into the first one and the others are emptied.
 */
function writePageContent(pdf, page, PL, bytes) {
  const N = PL.PDFName.of;
  const packed = pdf.context.flateStream(bytes);
  const raw = packed.getContents();
  const contents = page.node.Contents();

  if (contents instanceof PL.PDFArray) {
    const items = contents.asArray()
      .map((r) => (r instanceof PL.PDFRef ? pdf.context.lookup(r) : r))
      .filter(Boolean);
    items.forEach((stream, i) => {
      if (!stream || typeof stream.updateContents !== 'function') return;
      if (i === 0) {
        stream.updateContents(raw);
        stream.dict.set(N('Filter'), N('FlateDecode'));
        stream.dict.delete(N('DecodeParms'));
      } else {
        stream.updateContents(new Uint8Array(0));
        stream.dict.delete(N('Filter'));
        stream.dict.delete(N('DecodeParms'));
      }
    });
    return;
  }

  if (contents && typeof contents.updateContents === 'function') {
    contents.updateContents(raw);
    contents.dict.set(N('Filter'), N('FlateDecode'));
    contents.dict.delete(N('DecodeParms'));
    return;
  }

  // No content stream at all: give the page one.
  const ref = pdf.context.register(pdf.context.flateStream(bytes));
  page.node.set(N('Contents'), ref);
}

/* ── 4. The structure tree ─────────────────────────────────────────────── */

/**
 * Write a structure element and return its reference.
 */
function structElem(PL, pdf, { type, parent, page, kids }) {
  const N = PL.PDFName.of;
  const dict = PL.PDFDict.withContext(pdf.context);
  dict.set(N('Type'), N('StructElem'));
  dict.set(N('S'), N(type));
  if (parent) dict.set(N('P'), parent);
  if (page) dict.set(N('Pg'), page);
  dict.set(N('K'), pdf.context.obj(kids));
  return pdf.context.register(dict);
}

/**
 * Read a structure tree back out of a PDF and check every MCID it names
 * against the MCIDs that really occur in the page content streams.
 *
 * This is the module's own honesty check: it does not trust the writer, it
 * re-reads the bytes.
 */
export async function inspectStructure(bytes, opts = {}) {
  const PL = await loadPdfLib(opts);
  const N = PL.PDFName.of;
  const out = {
    ok: false,
    hasStructTreeRoot: false,
    hasMarkInfo: false,
    lang: '',
    title: '',
    displayDocTitle: false,
    elements: [],
    byType: {},
    referencedMcids: 0,
    contentMcids: 0,
    missingMcids: [],
    unreferencedContentMcids: [],
    pages: [],
    error: null,
  };
  let pdf;
  try {
    pdf = await PL.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch (e) {
    out.error = String((e && e.message) || e);
    return out;
  }
  const ctx = pdf.context;
  const lookup = (ref) => { try { return ref ? ctx.lookup(ref) : null; } catch { return null; } };
  const cat = pdf.catalog || ctx.lookup(ctx.trailerInfo.Root);
  out.hasStructTreeRoot = !!(cat && cat.get && cat.get(N('StructTreeRoot')));
  const markInfo = lookup(cat && cat.get && cat.get(N('MarkInfo')));
  out.hasMarkInfo = !!(markInfo && markInfo.get && markInfo.get(N('Marked')));
  const langRef = lookup(cat && cat.get && cat.get(N('Lang')));
  out.lang = langRef ? String(langRef).replace(/^\(|\)$/g, '').trim() : '';
  try { out.title = pdf.getTitle() || ''; } catch { out.title = ''; }
  const vp = lookup(cat && cat.get && cat.get(N('ViewerPreferences')));
  out.displayDocTitle = !!(vp && vp.get && vp.get(N('DisplayDocTitle')));

  // The MCIDs that really exist, per page.
  const contentMcids = [];
  for (let i = 0; i < pdf.getPageCount(); i++) {
    const page = pdf.getPage(i);
    const { text } = pageContent(page, PL);
    const ids = new Set();
    const re = /\/MCID\s+(\d+)/g;
    let m;
    while ((m = re.exec(text)) !== null) ids.add(Number(m[1]));
    contentMcids.push(ids);
  }

  const root = lookup(cat && cat.get && cat.get(N('StructTreeRoot')));
  const referenced = new Set();
  const elements = [];

  /* Page reference → page number, so a /Pg can be resolved. */
  const pageIndexByRef = new Map();
  try {
    pdf.getPages().forEach((p, i) => { if (p && p.ref) pageIndexByRef.set(p.ref.toString(), i); });
  } catch { /* pages unavailable */ }

  const walk = (node, depth, parentIndex) => {
    if (!node) return;
    if (node instanceof PL.PDFRef) { walk(ctx.lookup(node), depth, parentIndex); return; }
    if (node instanceof PL.PDFArray) {
      for (const child of node.asArray()) walk(child, depth, parentIndex);
      return;
    }
    if (!(node instanceof PL.PDFDict)) return;
    const type = node.get(N('S'));
    const typeName = type ? String(type).replace(/^\//, '') : '?';
    const kids = node.get(N('K'));
    const direct = [];
    const collect = (k) => {
      if (k instanceof PL.PDFNumber) { direct.push(k.asNumber()); return; }
      const d = k instanceof PL.PDFRef ? ctx.lookup(k) : k;
      if (d instanceof PL.PDFDict && d.get(N('MCID'))) {
        const id = d.get(N('MCID'));
        if (id instanceof PL.PDFNumber) direct.push(id.asNumber());
      }
    };
    if (kids instanceof PL.PDFArray) kids.asArray().forEach(collect);
    else if (kids) collect(kids);
    const pgRaw = node.get(N('Pg'));
    const pgRef = pgRaw instanceof PL.PDFRef ? pgRaw : null;
    const pageIndex = pgRef ? (pageIndexByRef.get(pgRef.toString()) ?? -1) : -1;
    const elem = {
      type: typeName,
      depth,
      parent: parentIndex,
      directMcids: direct,
      mcids: [],
      page: pageIndex >= 0 ? pageIndex + 1 : null,
      children: 0,
    };
    const index = elements.length;
    elements.push(elem);
    out.byType[typeName] = (out.byType[typeName] || 0) + 1;
    direct.forEach((id) => referenced.add(`${pageIndex}:${id}`));

    const childKids = [];
    if (kids instanceof PL.PDFArray) {
      for (const child of kids.asArray()) {
        if (child instanceof PL.PDFNumber) continue;
        const cd = child instanceof PL.PDFRef ? ctx.lookup(child) : child;
        if (cd instanceof PL.PDFDict && cd.get(N('MCID'))) continue;
        childKids.push(child);
      }
    }
    elem.children = childKids.length;
    childKids.forEach((child) => walk(child, depth + 1, index));
  };
  if (root) walk(root.get(N('K')), 0, -1);

  // Roll descendant MCIDs up so every element reports what it covers.
  for (const elem of elements) {
    const all = new Set(elem.directMcids);
    elements.forEach((other) => {
      if (other === elem) return;
      let p = other.parent;
      while (p >= 0) {
        if (p === elements.indexOf(elem)) { other.directMcids.forEach((id) => all.add(id)); break; }
        p = elements[p].parent;
      }
    });
    elem.mcids = [...all];
  }
  out.elements = elements;
  out.referencedMcids = referenced.size;
  out.contentMcids = contentMcids.reduce((n, s) => n + s.size, 0);

  out.missingMcids = [];
  out.pages = [];
  for (let i = 0; i < contentMcids.length; i++) {
    const ids = contentMcids[i];
    const pageRefs = [...referenced].filter((k) => k.startsWith(`${i}:`)).map((k) => Number(k.split(':')[1]));
    const missing = pageRefs.filter((id) => !ids.has(id));
    const unreferenced = [...ids].filter((id) => !pageRefs.includes(id));
    out.pages.push({
      page: i + 1,
      contentMcids: ids.size,
      referencedMcids: pageRefs.length,
      missingMcids: missing,
      unreferencedMcids: unreferenced,
    });
    if (missing.length) out.missingMcids.push(...missing.map((id) => ({ page: i + 1, mcid: id })));
    out.unreferencedContentMcids.push(...unreferenced.map((id) => ({ page: i + 1, mcid: id })));
  }

  out.ok = out.hasStructTreeRoot && out.elements.length > 0;
  return out;
}

/* ── 5. The auto-tagger ─────────────────────────────────────────────────── */

/**
 * Auto-tag a PDF.
 *
 * @param {Uint8Array} bytes the source file
 * @param {object} opts thresholds plus optional {pdfjs, pdfLib, sourceName, language}
 * @returns {Promise<{bytes: Uint8Array, report: object}>}
 */
export async function autoTagBytes(bytes, opts = {}) {
  const PL = await loadPdfLib(opts);
  const N = PL.PDFName.of;

  const pdf = await PL.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

  /* 5.1 — what the source already says */
  const ctx = pdf.context;
  const lookup = (ref) => { try { return ref ? ctx.lookup(ref) : null; } catch { return null; } };
  const cat = pdf.catalog || ctx.lookup(ctx.trailerInfo.Root);
  const wasTagged = !!(cat && cat.get && cat.get(N('StructTreeRoot')));
  const langRef = lookup(cat && cat.get && cat.get(N('Lang')));
  const sourceLang = langRef ? String(langRef).replace(/^\(|\)$/g, '').trim() : '';
  let sourceTitle = '';
  try { sourceTitle = pdf.getTitle() || ''; } catch { sourceTitle = ''; }

  /* 5.2 — the text, with geometry */
  const pages = await readDocumentRuns(bytes, opts);

  /* 5.3 — tables first: the body size must not be taken from table cells */
  const allRuns = [];
  const pageGrids = [];
  const tables = [];
  for (const page of pages) {
    const grids = detectTables(page.runs, opts);
    pageGrids.push(grids);
    grids.forEach((grid) => {
      const cells = [];
      grid.rows.forEach((row, rowIndex) => {
        for (const run of row) {
          run.cell = { header: rowIndex < grid.headerRows, row: rowIndex, grid: tables.length };
          cells.push(run);
        }
      });
      tables.push({
        page: page.page,
        rows: grid.rowCount,
        columns: grid.columnCount,
        headerRows: grid.headerRows,
        cells: cells.length,
      });
    });
    allRuns.push(...page.runs);
  }

  /* 5.4 — roles, from the document's own statistics */
  const inferred = inferRoles(allRuns, opts);
  const roleByRun = new Map();
  inferred.assignments.forEach((a, i) => roleByRun.set(allRuns[i], a.role));

  /* 5.5 — per page: match the operators, wrap them, write the content */
  const plans = [];
  let order = 0;

  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    const plan = {
      page: page.page,
      pageRef: pdf.getPage(p).ref,
      structParents: p,
      mcidCount: 0,
      mcidForRun: new Map(),
      groups: [],
      groupOfRun: new Map(),
      readingRuns: [...page.runs].sort((a, b) => (b.y - a.y) || (a.x - b.x)),
      matching: null,
      note: '',
    };
    plans.push(plan);

    const pdfPage = pdf.getPage(p);
    const { text } = pageContent(pdfPage, PL);
    if (!text) { plan.note = 'the page has no content stream'; continue; }

    const tokens = tokenizeContent(text);
    const showOps = textShowOps(tokens);
    const matching = matchShowOps(showOps, page.runs, opts);
    plan.matching = {
      showOps: showOps.length,
      matched: matching.matched,
      unmatchedOps: matching.unmatchedOps,
      unmatchedRuns: matching.unmatchedRuns,
      mode: matching.mode,
    };

    /* One MCID per text run. */
    const marks = [];
    const mcidOfOp = new Map();
    for (const pair of matching.pairs) {
      if (!pair.run) continue;
      const mcid = plan.mcidCount++;
      plan.mcidForRun.set(pair.run, mcid);
      mcidOfOp.set(pair.op, mcid);
    }

    for (const pair of matching.pairs) {
      if (!pair.run) continue;
      const mcid = mcidOfOp.get(pair.op);
      const role = roleByRun.get(pair.run) || TAG.P;
      const tag = role === TAG.H1 || role === TAG.H2 || role === TAG.H3
        || role === TAG.P || role === TAG.TH || role === TAG.TD ? role : TAG.P;
      marks.push({ at: pair.op.operandStart, text: `/${tag} <</MCID ${mcid}>> BDC `, order: order++ });
      marks.push({ at: pair.op.opEnd, text: ' EMC ', order: order++ });
    }

    /* Headings: consecutive runs of the same heading role, in reading order. */
    let heading = null;
    for (const run of plan.readingRuns) {
      const role = roleByRun.get(run) || TAG.P;
      const isHeading = role === TAG.H1 || role === TAG.H2 || role === TAG.H3;
      if (!isHeading) { heading = null; continue; }
      if (!heading || heading.role !== role) {
        heading = { role, runs: [], mcids: [], kind: 'heading' };
        plan.groups.push(heading);
      }
      heading.runs.push(run);
      const mcid = plan.mcidForRun.get(run);
      if (mcid !== undefined) heading.mcids.push(mcid);
      plan.groupOfRun.set(run, heading);
    }

    /* Tables: one element per detected grid, with rows and cells. */
    const opOfRun = new Map();
    for (const pair of matching.pairs) if (pair.run) opOfRun.set(pair.run, pair.op);
    for (const grid of pageGrids[p]) {
      const rows = [];
      grid.rows.forEach((row, rowIndex) => {
        const cells = [];
        for (const run of row) {
          const mcid = plan.mcidForRun.get(run);
          if (mcid === undefined) continue;
          cells.push({ role: rowIndex < grid.headerRows ? TAG.TH : TAG.TD, mcid, run });
        }
        if (cells.length) rows.push(cells);
      });
      if (!rows.length) continue;
      const group = { role: TAG.TABLE, rows, mcids: [], kind: 'table' };
      plan.groups.push(group);
      for (const row of rows) for (const cell of row) plan.groupOfRun.set(cell.run, group);
    }

    /* The /Table envelope, when the table's cells are contiguous in the
       stream, so the table has marked content of its own as well. */
    for (const group of plan.groups) {
      if (group.kind !== 'table') continue;
      const ops = [];
      for (const row of group.rows) {
        for (const cell of row) {
          const op = opOfRun.get(cell.run);
          if (op) ops.push(op);
        }
      }
      if (!ops.length) continue;
      const contiguous = ops.every((op, i) => i === 0 || op.opStart > ops[i - 1].opEnd);
      if (!contiguous) continue;
      const mcid = plan.mcidCount++;
      group.mcid = mcid;
      group.mcids.push(mcid);
      marks.push({ at: ops[0].operandStart, text: `/Table <</MCID ${mcid}>> BDC `, order: order++ });
      marks.push({ at: ops[ops.length - 1].opEnd, text: ' EMC ', order: order++ });
    }

    /* Assemble the new content stream: the original operators, untouched,
       with the marked-content sequences spliced in around them. */
    const spliced = spliceContent(text, marks);
    writePageContent(pdf, pdfPage, PL, latin1ToBytes(spliced));
  }

  /* 5.6 — the structure tree */
  const docElem = structElem(PL, pdf, { type: TAG.DOCUMENT, kids: [] });
  const pageElemRefs = [];
  const nums = [];

  for (const plan of plans) {
    const parentByMcid = new Map();

    /* Child elements: headings and tables. */
    for (const group of plan.groups) {
      if (group.kind === 'heading') {
        const ref = structElem(PL, pdf, { type: group.role, kids: group.mcids, page: plan.pageRef });
        group.ref = ref;
        group.mcids.forEach((id) => parentByMcid.set(id, ref));
        continue;
      }
      if (group.kind !== 'table') continue;
      const trRefs = [];
      for (const row of group.rows) {
        const cellRefs = [];
        for (const cell of row) {
          const ref = structElem(PL, pdf, { type: cell.role, kids: [cell.mcid], page: plan.pageRef });
          cellRefs.push(ref);
          parentByMcid.set(cell.mcid, ref);
        }
        if (!cellRefs.length) continue;
        trRefs.push(structElem(PL, pdf, { type: TAG.TR, kids: cellRefs, page: plan.pageRef }));
      }
      if (!trRefs.length) continue;
      const tableRef = structElem(PL, pdf, {
        type: TAG.TABLE,
        kids: [...group.mcids, ...trRefs],
        page: plan.pageRef,
      });
      group.ref = tableRef;
      group.mcids.forEach((id) => parentByMcid.set(id, tableRef));
    }

    /* The page element: body MCIDs sit directly in it, headings and tables
       are child elements, all in reading order. */
    const kids = [];
    const pushed = new Set();
    for (const run of plan.readingRuns) {
      const mcid = plan.mcidForRun.get(run);
      if (mcid === undefined) continue;
      const role = roleByRun.get(run) || TAG.P;
      if (role === TAG.P) { kids.push(mcid); continue; }
      const group = plan.groupOfRun.get(run);
      if (!group || pushed.has(group)) continue;
      pushed.add(group);
      kids.push(group.ref);
    }
    const pageElem = structElem(PL, pdf, { type: TAG.P, kids, page: plan.pageRef });
    pageElemRefs.push(pageElem);
    plan.pageElemRef = pageElem;
    for (const run of plan.readingRuns) {
      if ((roleByRun.get(run) || TAG.P) !== TAG.P) continue;
      const mcid = plan.mcidForRun.get(run);
      if (mcid !== undefined) parentByMcid.set(mcid, pageElem);
    }

    /* The parent tree entry for this page: one slot per MCID, holding the
       structure element that MCID belongs to. */
    const slots = [];
    for (let i = 0; i < plan.mcidCount; i++) slots.push(parentByMcid.get(i) || PL.PDFNull);
    nums.push(plan.structParents);
    nums.push(pdf.context.obj(slots));
  }

  /* The document element adopts the per-page elements. */
  ctx.lookup(docElem).set(N('K'), pdf.context.obj(pageElemRefs));

  const parentTree = PL.PDFDict.withContext(ctx);
  parentTree.set(N('Nums'), pdf.context.obj(nums));

  const structRoot = PL.PDFDict.withContext(ctx);
  structRoot.set(N('Type'), N('StructTreeRoot'));
  structRoot.set(N('K'), pdf.context.obj([docElem]));
  structRoot.set(N('ParentTree'), pdf.context.register(parentTree));
  structRoot.set(N('ParentTreeNextKey'), PL.PDFNumber.of(plans.length));
  const roleMap = PL.PDFDict.withContext(ctx);
  for (const type of STRUCTURE_TYPES) roleMap.set(N(type), N(type));
  structRoot.set(N('RoleMap'), roleMap);

  /* 5.7 — the catalog */
  cat.set(N('StructTreeRoot'), pdf.context.register(structRoot));
  cat.set(N('MarkInfo'), pdf.context.obj({ Marked: true }));
  const language = sourceLang || (opts.language || 'en-US');
  cat.set(N('Lang'), PL.PDFString.of(language));
  const viewerPrefs = PL.PDFDict.withContext(ctx);
  viewerPrefs.set(N('DisplayDocTitle'), PL.PDFBool.True);
  cat.set(N('ViewerPreferences'), viewerPrefs);
  const title = sourceTitle || String(opts.sourceName || 'Untitled').replace(/\.pdf$/i, '');
  try {
    /* A literal string, not a hex string: the editor's byte-level checker
       reads /Title (…) out of the raw file, and so does every other tool
       that does not parse the document. */
    pdf.getInfoDict().set(N('Title'), PL.PDFString.of(title));
  } catch { /* the Info dict is not writable */ }

  /* Every page carries the /StructParents key its parent-tree entry uses. */
  for (const plan of plans) {
    pdf.getPage(plan.page - 1).node.set(N('StructParents'), PL.PDFNumber.of(plan.structParents));
  }

  const out = await pdf.save({ useObjectStreams: false });
  const bytesOut = out instanceof Uint8Array ? out : new Uint8Array(out);

  /* 5.8 — the report */
  const totals = {};
  let mcids = 0;
  for (const plan of plans) {
    const counts = {};
    for (const run of plan.readingRuns) {
      const mcid = plan.mcidForRun.get(run);
      if (mcid === undefined) continue;
      const role = roleByRun.get(run) || TAG.P;
      counts[role] = (counts[role] || 0) + 1;
    }
    for (const group of plan.groups) {
      if (group.kind === 'table') counts[TAG.TABLE] = (counts[TAG.TABLE] || 0) + 1;
    }
    for (const [k, v] of Object.entries(counts)) totals[k] = (totals[k] || 0) + v;
    mcids += plan.mcidCount;
  }

  const headings = [];
  for (const plan of plans) {
    for (const group of plan.groups) {
      if (group.kind !== 'heading') continue;
      headings.push({
        page: plan.page,
        level: group.role,
        text: group.runs.map((r) => String(r.text || '').trim()).join(' ').slice(0, 160),
      });
    }
  }

  const report = {
    ok: true,
    pages: plans.length,
    bodySize: inferred.bodySize,
    headingTiers: inferred.tiers,
    language,
    languageDefaulted: !sourceLang,
    title,
    sourceWasTagged: wasTagged,
    tables,
    headings,
    ambiguous: inferred.ambiguous,
    totals: { ...totals, mcids, runs: allRuns.length },
    perPage: plans.map((plan) => ({
      page: plan.page,
      mcids: plan.mcidCount,
      showOps: plan.matching ? plan.matching.showOps : 0,
      matched: plan.matching ? plan.matching.matched : 0,
      unmatchedOps: plan.matching ? plan.matching.unmatchedOps : 0,
      unmatchedRuns: plan.matching ? plan.matching.unmatchedRuns : 0,
      matchMode: plan.matching ? plan.matching.mode : 'none',
      groups: plan.groups.map((g) => ({ role: g.role, kind: g.kind, mcids: g.mcids.length })),
      note: plan.note,
    })),
    limitations: [
      'Roles are inferred from geometry and font size only; authorial intent is not recoverable from a PDF.',
      'Text inside Form XObjects is not tagged: those operators live in another stream.',
      'Pages with no text layer (scans) contribute no structure until OCR has run.',
      'Alternative text for figures is not produced — that remains a human task.',
    ],
  };
  return { bytes: bytesOut, report };
}
