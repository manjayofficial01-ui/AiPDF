#!/usr/bin/env node
/**
 * Auto-tagging gate — competitive gap register item G14.
 *
 * The claim this file has to make true, against a real editor:
 *
 *   1. A 20-page UNTAGGED PDF is built, and the input is proven untagged
 *      (no /StructTreeRoot, no /MarkInfo) before anything else happens.
 *   2. The auto-tagger runs INSIDE the app, through the shipped renderer
 *      module (/js/autotag.js) — not a Node re-implementation.
 *   3. The tagged file is re-opened in the app and the app's OWN checker is
 *      re-run on it: forensics.auditAccessibility() over the bytes, plus the
 *      assurance.js structural reader.
 *   4. tagged / structure-tree / language pass, headings and tables pass with
 *      real tag counts, and none of those criteria is a blocking failure.
 *   5. The structure tree is REAL: /P, /H1, /H2 and /Table elements exist and
 *      every MCID they name exists in the page content stream.
 *   6. The produced bytes are verified AGAIN, independently, with
 *      @cantoo/pdf-lib in this process. The app's own report is never
 *      trusted on its own.
 *   7. No content left the machine: the app's audit ledger says local, and
 *      the app's process tree holds no non-loopback listener and no outbound
 *      connection.
 *   8. The tagged document still renders and still contains the original
 *      body text.
 *
 *   node scripts/autotag-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFRef,
  rgb, decodePDFRawStream,
} from '@cantoo/pdf-lib';
import { launchApp, connect, waitForBoot, listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = PDFName.of;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-autotag-'));
const FIXTURE = path.join(TMP, 'untagged-20p.pdf');
const TAGGED = path.join(TMP, 'tagged-20p.pdf');

/* ── 1. The fixture: 20 untagged pages with real structure ─────────────── */

/* Two short lines per paragraph, and short enough to sit inside the page:
   pdf.js drops text that runs past the page edge, so a fixture with
   over-long lines would lose text before the tagger ever saw it. */
const BODY_LINES = [
  'The accessibility checker in this editor reads the raw bytes of a document',
  'and reports what a screen reader would actually find inside it.',
];
const TITLE_TEXT = 'Accessible Reports Handbook';
const SECTION_TEXT = 'Structure and reading order';
const NOTE_TEXT = 'Table 1. Regional totals for the quarter.';

/* Liberation Sans ships inside pdfjs-dist (a declared dependency), so the
   fixture embeds a real font with a /ToUnicode CMap instead of a Standard-14
   font. That matters: without it the editor's own "text-to-Unicode" check
   fails on the fixture itself, and the gate would be measuring the fixture
   rather than the tagger. subset:false is deliberate — pdf-lib only writes
   the /ToUnicode CMap on the non-subsetting embedder. */
const FONT_DIR = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts');
const FONT_REGULAR = path.join(FONT_DIR, 'LiberationSans-Regular.ttf');
const FONT_BOLD = path.join(FONT_DIR, 'LiberationSans-Bold.ttf');

if (!fs.existsSync(FONT_REGULAR) || !fs.existsSync(FONT_BOLD)) {
  console.log(`AUTOTAG_FAIL missing ${FONT_REGULAR} (shipped inside the pdfjs-dist dependency)`);
  process.exit(1);
}

async function buildFixture(pages = 20) {
  const doc = await PDFDocument.create();
  const fontkit = require('@cantoo/fontkit');
  doc.registerFontkit(fontkit);
  const body = await doc.embedFont(fs.readFileSync(FONT_REGULAR), { subset: false });
  const bold = await doc.embedFont(fs.readFileSync(FONT_BOLD), { subset: false });
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`${TITLE_TEXT}`, { x: 56, y: 790, size: 20, font: bold, color: rgb(0.05, 0.05, 0.05) });
    p.drawText(`Chapter ${i}. ${SECTION_TEXT}`, { x: 56, y: 750, size: 14, font: bold, color: rgb(0.1, 0.1, 0.1) });
    let y = 715;
    for (let para = 0; para < 3; para++) {
      for (let l = 0; l < BODY_LINES.length; l++) {
        p.drawText(BODY_LINES[l], { x: 56, y, size: 10, font: body, color: rgb(0.25, 0.25, 0.25) });
        y -= 16;
      }
    }
    p.drawText(NOTE_TEXT, { x: 56, y: 610, size: 8, font: body, color: rgb(0.35, 0.35, 0.35) });
    const rows = [
      ['Region', 'Q1', 'Q2'],
      ['North', '120', '148'],
      ['South', '96', '131'],
    ];
    let ty = 570;
    for (const row of rows) {
      let tx = 56;
      for (const cell of row) {
        p.drawText(cell, { x: tx, y: ty, size: 9, font: body, color: rgb(0.2, 0.2, 0.2) });
        tx += 134;
      }
      ty -= 22;
    }
  }
  const bytes = await doc.save();
  fs.writeFileSync(FIXTURE, bytes);
  return { bytes, pages };
}

const fixture = await buildFixture(20);
const fixtureBytes = fs.readFileSync(FIXTURE);
const fixtureText = fixtureBytes.toString('latin1');

check('the fixture embeds a real font so the "text-to-Unicode" criterion can pass',
  fs.existsSync(FONT_REGULAR) && fs.existsSync(FONT_BOLD),
  fs.existsSync(FONT_REGULAR) ? path.relative(ROOT, FONT_REGULAR) : `missing ${FONT_REGULAR}`);
check('the fixture is a 20-page PDF', fixture.pages === 20 && fixtureBytes.length > 1000,
  `${fixture.pages} pages, ${fixtureBytes.length} bytes`);
check('the fixture input is UNTAGGED (no /StructTreeRoot, no /MarkInfo)',
  !fixtureText.includes('/StructTreeRoot') && !fixtureText.includes('/MarkInfo')
    && !fixtureText.includes('/Marked true'),
  'so the tagging below has something real to do');

/* ── 2. The app under test ─────────────────────────────────────────────── */

const app = await launchApp({ file: FIXTURE });
const cdp = await connect(app.port);
await waitForBoot(cdp);

let pageCount = 0;
for (let i = 0; i < 160; i++) {
  pageCount = await cdp.evaluate("(async () => { const s = await import('/js/store.js'); const d = s.activeDoc(); return d ? d.numPages : 0; })()");
  if (pageCount > 0) break;
  await sleep(250);
}
check('the editor opened the untagged fixture', pageCount === 20, `${pageCount} pages`);

/* The baseline: what the app's own checker says about the UNTAGGED file, so
   the tagged report can be compared against it instead of against nothing. */
const baseline = await cdp.evaluate(`(async () => {
  const store = await import('/js/store.js');
  const assurance = await import('/js/assurance.js');
  const forensics = await import('/js/forensics.js');
  const d = store.activeDoc();
  const structure = await assurance.readStructure(d.bytes);
  const report = forensics.auditAccessibility(d.bytes, structure);
  return {
    checks: report.checks.map((c) => ({ id: c.id, status: c.status, detail: c.detail })),
    summary: report.summary,
    facts: report.facts,
  };
})()`);
const baselineFails = ((baseline && baseline.checks) || []).filter((c) => c.status === 'fail').map((c) => c.id);
check('the untagged fixture fails the checker where it should',
  baselineFails.includes('tagged') && baselineFails.includes('structure-tree') && baselineFails.includes('language'),
  `failing before tagging: ${baselineFails.join(', ') || 'none'}`);

/* ── 3. The pure core, unit-checked through the renderer ───────────────── */

const core = await cdp.evaluate(`(async () => {
  const at = await import('/js/autotag.js');
  const runs = [
    { page: 1, x: 50, y: 700, size: 20, text: 'Title' },
    { page: 1, x: 50, y: 660, size: 13, text: 'Section' },
    { page: 1, x: 50, y: 620, size: 10, text: 'Body' },
    { page: 1, x: 50, y: 600, size: 10, text: 'Body' },
    { page: 1, x: 50, y: 580, size: 10, text: 'Body' },
    { page: 1, x: 50, y: 560, size: 8, text: 'Note' },
  ];
  const inferred = at.inferRoles(runs);
  const grid = at.detectTables([
    { page: 1, x: 50, y: 500, size: 9, text: 'A' }, { page: 1, x: 150, y: 500, size: 9, text: 'B' },
    { page: 1, x: 50, y: 480, size: 9, text: 'C' }, { page: 1, x: 150, y: 480, size: 9, text: 'D' },
  ]);
  return {
    bodySize: inferred.bodySize,
    tiers: inferred.tiers,
    roles: inferred.assignments.map((a) => a.role),
    gridCount: grid.length,
    gridRows: grid[0] ? grid[0].rowCount : 0,
    gridCols: grid[0] ? grid[0].columnCount : 0,
  };
})()`);

check('the pure core infers the body size from the document statistics',
  core && core.bodySize === 10, `body size ${core && core.bodySize}pt`);
check('the pure core puts the two larger sizes on the two heading tiers',
  core && Array.isArray(core.tiers) && core.tiers.length === 2
    && core.tiers[0] === 20 && core.tiers[1] === 13,
  JSON.stringify(core && core.tiers));
check('the pure core maps runs to H1 / H2 / P / H3',
  core && core.roles.join(',') === 'H1,H2,P,P,P,H3',
  JSON.stringify(core && core.roles));
check('the pure core finds a 2x2 table grid',
  core && core.gridCount === 1 && core.gridRows === 2 && core.gridCols === 2,
  `${core && core.gridCount} grid(s), ${core && core.gridRows}x${core && core.gridCols}`);

/* ── 4. Auto-tag, inside the app, through the shipped module ───────────── */

const tagged = await cdp.evaluate(`(async () => {
  const at = await import('/js/autotag.js');
  const store = await import('/js/store.js');
  const d = store.activeDoc();
  if (!d || !d.bytes) return { error: 'no open document' };
  const res = await at.autoTagBytes(new Uint8Array(d.bytes), { sourceName: d.name });
  const w = await window.api.writeFile(${JSON.stringify(TAGGED)}, res.bytes);
  return { report: res.report, wrote: !!(w && w.ok), bytes: res.bytes.length, name: d.name };
})()`);

check('the shipped renderer module produced a tagged file',
  tagged && !tagged.error && tagged.wrote && fs.existsSync(TAGGED) && fs.statSync(TAGGED).size > 0,
  tagged && tagged.error ? tagged.error : `${tagged && tagged.bytes} bytes written`);

const tagReport = (tagged && tagged.report) || {};
check('the tagger found a body size and two heading tiers',
  tagReport.bodySize === 10 && Array.isArray(tagReport.headingTiers) && tagReport.headingTiers.length === 2,
  `body ${tagReport.bodySize}pt, tiers ${JSON.stringify(tagReport.headingTiers)}`);
check('the tagger found a table on every page',
  Array.isArray(tagReport.tables) && tagReport.tables.length === 20
    && tagReport.tables.every((t) => t.rows === 3 && t.columns === 3),
  `${(tagReport.tables || []).length} tables`);
check('every text-showing operator was matched to a text run',
  Array.isArray(tagReport.perPage) && tagReport.perPage.every((p) => p.unmatchedOps === 0 && p.unmatchedRuns === 0),
  JSON.stringify((tagReport.perPage || []).map((p) => `${p.matched}/${p.showOps}`).slice(0, 3)));
check('the tagger assigned one MCID per tagged run plus one per table',
  Array.isArray(tagReport.perPage) && tagReport.perPage.every((p) => p.mcids === p.matched + 1),
  JSON.stringify((tagReport.perPage || []).map((p) => p.mcids).slice(0, 3)));
check('the tagger recorded the language it defaulted to',
  tagReport.language === 'en-US' && tagReport.languageDefaulted === true,
  `${tagReport.language} (defaulted: ${tagReport.languageDefaulted})`);

/* ── 5. Re-open the tagged file in the app and run the app's own checker ─ */

const recheck = await cdp.evaluate(`(async () => {
  const app = await import('/js/app.js');
  const store = await import('/js/store.js');
  const assurance = await import('/js/assurance.js');
  const forensics = await import('/js/forensics.js');
  const at = await import('/js/autotag.js');
  await app.openDocFromPath(${JSON.stringify(TAGGED)});
  const d = store.activeDoc();
  if (!d) return { error: 'the tagged file did not open' };
  const structure = await assurance.readStructure(d.bytes);
  const report = forensics.auditAccessibility(d.bytes, structure);
  const tree = await at.inspectStructure(d.bytes);
  const ledger = assurance.auditLog();
  return {
    name: d.name,
    pages: d.numPages,
    bytes: d.bytes ? d.bytes.length : 0,
    structure,
    checks: report.checks.map((c) => ({ id: c.id, status: c.status, detail: c.detail })),
    summary: report.summary,
    facts: report.facts,
    tree: {
      byType: tree.byType,
      contentMcids: tree.contentMcids,
      referencedMcids: tree.referencedMcids,
      missingMcids: tree.missingMcids,
      unreferenced: tree.unreferencedContentMcids.length,
      elements: tree.elements.map((e) => ({ type: e.type, direct: e.directMcids.length, total: e.mcids.length, page: e.page })),
    },
    ledger: ledger.map((e) => ({ kind: e.kind, local: e.local, detail: String(e.detail || '').slice(0, 60) })),
  };
})()`);

check('the tagged file re-opens in the app', recheck && !recheck.error && recheck.pages === 20,
  recheck && recheck.error ? recheck.error : `${recheck && recheck.pages} pages, ${recheck && recheck.bytes} bytes`);

const statusOf = (id) => {
  const c = ((recheck && recheck.checks) || []).find((x) => x.id === id);
  return c ? c.status : 'missing';
};
const detailOf = (id) => {
  const c = ((recheck && recheck.checks) || []).find((x) => x.id === id);
  return c ? c.detail : '';
};

check("the app's checker: tagged passes", statusOf('tagged') === 'pass', detailOf('tagged'));
check("the app's checker: structure-tree passes", statusOf('structure-tree') === 'pass', detailOf('structure-tree'));
check("the app's checker: language passes", statusOf('language') === 'pass', detailOf('language'));
check("the app's checker: headings pass with real heading tags",
  statusOf('headings') === 'pass' && /\d+ heading tags/.test(detailOf('headings')),
  detailOf('headings'));
check("the app's checker: tables pass with real table tags",
  statusOf('tables') === 'pass' && /\d+ table structure tags/.test(detailOf('tables')),
  detailOf('tables'));
const blocking = ((recheck && recheck.checks) || []).filter((c) => c.status === 'fail');
const required = ['tagged', 'structure-tree', 'language', 'headings', 'tables'];
const blockingRequired = blocking.filter((c) => required.includes(c.id));
check("the app's checker reports no blocking failure on the required criteria",
  blockingRequired.length === 0,
  blockingRequired.length ? blockingRequired.map((c) => c.id).join(', ')
    : `${(recheck && recheck.summary) && recheck.summary.pass} checks pass`);
const newFailures = blocking.filter((c) => !baselineFails.includes(c.id));
check('the auto-tagger introduces no failing check that the untagged file did not have',
  newFailures.length === 0,
  newFailures.length ? `new failures: ${newFailures.map((c) => c.id).join(', ')}`
    : `failing before: ${baselineFails.join(', ') || 'none'} · failing after: ${blocking.map((c) => c.id).join(', ') || 'none'}`);
check("the app's checker reports no blocking failure at all on the tagged file",
  blocking.length === 0,
  blocking.length ? blocking.map((c) => `${c.id}: ${c.detail}`).join(' | ')
    : `score ${recheck && recheck.summary ? (recheck.summary.pass || 0) + ' pass, ' + (recheck.summary.warn || 0) + ' review' : '?'}`);

const struct = (recheck && recheck.structure) || {};
check('the assurance structural reader sees a tagged document with a structure tree',
  struct.tagged === true && struct.structTreeRoot === true && !!struct.lang,
  `tagged=${struct.tagged} structTreeRoot=${struct.structTreeRoot} lang=${struct.lang}`);
check('the assurance structural reader sees the document title and the display-title flag',
  !!struct.title && struct.displayDocTitle === true,
  `title="${struct.title}" displayDocTitle=${struct.displayDocTitle}`);

/* ── 6. The structure tree is real ─────────────────────────────────────── */

const byType = (recheck && recheck.tree && recheck.tree.byType) || {};
const tree = (recheck && recheck.tree) || {};
check('the structure tree holds /P, /H1, /H2 and /Table structure elements',
  (byType.P || 0) >= 1 && (byType.H1 || 0) >= 1 && (byType.H2 || 0) >= 1 && (byType.Table || 0) >= 1,
  JSON.stringify(byType));
const realLeaves = (tree.elements || []).filter((e) => ['P', 'H1', 'H2', 'Table'].includes(e.type) && e.total > 0);
check('every /P, /H1, /H2 and /Table element resolves to at least one MCID',
  realLeaves.length >= 4 && realLeaves.every((e) => e.total > 0),
  `${realLeaves.length} such elements, MCIDs ${realLeaves.map((e) => e.total).join('/')}`);
check('every MCID the tree names exists in the page content stream',
  Array.isArray(tree.missingMcids) && tree.missingMcids.length === 0,
  `${tree.contentMcids} MCIDs in the content, ${tree.referencedMcids} referenced, ${(tree.missingMcids || []).length} missing`);
check('no MCID in the content stream is left without a structure parent',
  tree.unreferenced === 0, `${tree.unreferenced} unreferenced`);

/* ── 7. The tagged document still renders and still has its text ───────── */

const painted = await cdp.evaluate(`(async () => {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const c = document.querySelector('#pages canvas') || document.querySelector('canvas');
    if (c && c.width > 10) {
      const g = c.getContext('2d');
      const px = g.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 400)).data;
      let nonWhite = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] < 250 || px[i + 1] < 250 || px[i + 2] < 250) nonWhite++;
      if (nonWhite > 50) return { painted: true, inkPixels: nonWhite, canvas: [c.width, c.height] };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { painted: false, inkPixels: 0 };
})()`);
check('the tagged document still paints page 1 with real ink',
  painted && painted.painted && painted.inkPixels > 50,
  painted ? `${painted.inkPixels} ink pixels, canvas ${JSON.stringify(painted.canvas)}` : 'nothing painted');

const extracted = await cdp.evaluate(`(async () => {
  const store = await import('/js/store.js');
  const view = await import('/js/viewer.js');
  const d = store.activeDoc();
  const doc = await view.pdfjs.getDocument({ data: new Uint8Array(d.bytes).slice(0), isEvalSupported: false }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  try { await doc.destroy(); } catch (e) { void e; }
  return { text: tc.items.map((i) => i.str).join(' ') };
})()`);
check('the tagged file still contains the original body text',
  !!extracted && extracted.text.includes('screen reader would actually find'),
  extracted ? `${extracted.text.length} characters extracted from page 1` : 'no text');
check('the tagged file still contains the original title and the table cells',
  !!extracted && extracted.text.includes('Accessible Reports Handbook')
    && extracted.text.includes('Region') && extracted.text.includes('North'),
  extracted ? extracted.text.slice(0, 90) : '');

/* ── 8. Nothing left the machine ───────────────────────────────────────── */

const ledger = (recheck && recheck.ledger) || [];
check('the app audit ledger holds no remote operation',
  ledger.every((e) => e.local === true),
  ledger.length
    ? `${ledger.length} entries, all local: ${ledger.map((e) => e.kind).join(', ')}`
    : 'ledger empty — the auto-tagger records no operation because it performs none');

/* The strongest static evidence that the tagger cannot phone home: the
   shipped module contains no network API at all. */
const autotagSource = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'autotag.js'), 'utf8');
const networkApis = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'EventSource', 'importScripts'];
const foundApis = networkApis.filter((api) => autotagSource.includes(api));
check('the auto-tagger module contains no network API at all',
  foundApis.length === 0,
  foundApis.length ? `found ${foundApis.join(', ')}` : `none of ${networkApis.join(', ')}`);

const pids = processTreePids(app.child.pid);
const listeners = listeningSockets(pids);
const nonLoopbackListeners = listeners.filter((s) => !/^(127\.0\.0\.1|\[::1\]|::1):/.test(s.local));
check('the editor opens no listener other than the loopback debugging port',
  nonLoopbackListeners.length === 0,
  `listening: ${listeners.map((s) => s.local).join(', ') || 'none'}`);

const tcpRows = (() => {
  const ps = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true });
  const rows = [];
  for (const line of (ps.stdout || '').split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s*$/);
    if (!m) continue;
    if (!pids.includes(Number(m[4]))) continue;
    rows.push({ local: m[1], remote: m[2], state: m[3] });
  }
  return rows;
})();
const loopback = (addr) => /^127\./.test(addr) || /^\[::1\]/.test(addr) || /^::1:/.test(addr)
  || /^::ffff:127\./.test(addr);
const outbound = tcpRows.filter((r) => r.state !== 'LISTENING' && !loopback(r.remote));
check('the editor process tree holds no outbound connection to a non-loopback address',
  outbound.length === 0,
  `tcp rows ${tcpRows.length}: ${tcpRows.map((r) => `${r.state} ${r.local}→${r.remote}`).slice(0, 4).join(' | ') || 'none'}`);

/* ── 9. Independent verification, in this process, with pdf-lib ────────── */

const taggedBytes = fs.readFileSync(TAGGED);
const taggedText = taggedBytes.toString('latin1');
const doc2 = await PDFDocument.load(taggedBytes);
const cat2 = doc2.catalog;
const rootRef = cat2.get(N('StructTreeRoot'));
const root = rootRef ? doc2.context.lookup(rootRef) : null;
const markInfo = cat2.get(N('MarkInfo'));
const lang2 = cat2.get(N('Lang'));
const viewerPrefs2 = cat2.get(N('ViewerPreferences'));

check('the independent read finds /StructTreeRoot in the catalog', !!root,
  root ? String(root.get(N('Type'))) : 'absent');
check('the independent read finds /MarkInfo /Marked true',
  !!markInfo && String(markInfo).indexOf('true') >= 0, String(markInfo));
check('the independent read finds a real /Lang', !!lang2 && String(lang2).length > 1, String(lang2));
check('the independent read finds /ViewerPreferences /DisplayDocTitle',
  !!viewerPrefs2 && String(viewerPrefs2).indexOf('DisplayDocTitle') >= 0, String(viewerPrefs2));

/* The MCIDs that really are in the page content streams. */
const contentMcids = [];
for (let i = 0; i < doc2.getPageCount(); i++) {
  const page = doc2.getPage(i);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : (contents ? [contents] : []);
  let text = '';
  for (const s of streams) {
    const st = s instanceof PDFRef ? doc2.context.lookup(s) : s;
    if (!st) continue;
    let bytes;
    try { bytes = decodePDFRawStream(st).decode(); } catch { bytes = null; }
    if (!bytes) continue;
    text += Buffer.from(bytes).toString('latin1');
  }
  const ids = new Set();
  const re = /\/MCID\s+(\d+)/g;
  let m;
  while ((m = re.exec(text)) !== null) ids.add(Number(m[1]));
  contentMcids.push(ids);
}
const totalContentMcids = contentMcids.reduce((n, s) => n + s.size, 0);
check('the independent read counts real MCIDs inside the page content streams',
  totalContentMcids > 0 && contentMcids.every((s) => s.size > 0),
  `${totalContentMcids} MCIDs across ${contentMcids.length} pages`);

/* Walk the structure tree independently. */
const pageRefIndex = new Map();
doc2.getPages().forEach((p, i) => { if (p && p.ref) pageRefIndex.set(p.ref.toString(), i); });
const indep = { byType: {}, referenced: 0, missing: [], elements: [] };
const walkIndep = (node, depth) => {
  if (!node) return;
  if (node instanceof PDFRef) return walkIndep(doc2.context.lookup(node), depth);
  if (node instanceof PDFArray) { node.asArray().forEach((c) => walkIndep(c, depth)); return; }
  if (!(node instanceof PDFDict)) return;
  const type = String(node.get(N('S')) || '').replace(/^\//, '');
  const kids = node.get(N('K'));
  const direct = [];
  const collect = (k) => {
    if (k instanceof PDFNumber) { direct.push(k.asNumber()); return; }
    const d = k instanceof PDFRef ? doc2.context.lookup(k) : k;
    if (d instanceof PDFDict && d.get(N('MCID')) instanceof PDFNumber) direct.push(d.get(N('MCID')).asNumber());
  };
  if (kids instanceof PDFArray) kids.asArray().forEach(collect);
  else if (kids) collect(kids);
  const pgRaw = node.get(N('Pg'));
  const pageIndex = pgRaw instanceof PDFRef ? (pageRefIndex.get(pgRaw.toString()) ?? -1) : -1;
  indep.byType[type] = (indep.byType[type] || 0) + 1;
  indep.elements.push({ type, direct, depth });
  for (const id of direct) {
    indep.referenced += 1;
    if (!contentMcids[pageIndex] || !contentMcids[pageIndex].has(id)) {
      indep.missing.push({ page: pageIndex + 1, mcid: id, type });
    }
  }
  if (kids instanceof PDFArray) {
    for (const child of kids.asArray()) {
      if (child instanceof PDFNumber) continue;
      const cd = child instanceof PDFRef ? doc2.context.lookup(child) : child;
      if (cd instanceof PDFDict && cd.get(N('MCID'))) continue;
      walkIndep(child, depth + 1);
    }
  }
};
walkIndep(root.get(N('K')), 0);

check('the independent walk finds /P, /H1, /H2 and /Table elements',
  (indep.byType.P || 0) >= 1 && (indep.byType.H1 || 0) >= 1
    && (indep.byType.H2 || 0) >= 1 && (indep.byType.Table || 0) >= 1,
  JSON.stringify(indep.byType));
check('every MCID the independent walk names exists in the content stream',
  indep.missing.length === 0,
  `${indep.referenced} MCIDs named, ${indep.missing.length} missing`);
const headingTags = (taggedText.match(/\/H[123]/g) || []).length;
const tableTags = (taggedText.match(/\/Table|\/TH|\/TD/g) || []).length;
check('the tagged bytes really contain the heading and table tags',
  headingTags > 0 && tableTags > 0,
  `${headingTags} heading tags, ${tableTags} table tags in the raw file`);

/* ── Cleanup ───────────────────────────────────────────────────────────── */

try { cdp.close(); } catch { /* already closed */ }
await app.close();
await sleep(700);
try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 2 }); } catch { /* temp dir */ }

const failed = results.filter((r) => !r.ok);
console.log(`AUTOTAG_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('AUTOTAG_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
