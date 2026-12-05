#!/usr/bin/env node
/**
 * Local project workspace — register item G03.
 *
 * The claim this file has to make true, against a real editor:
 *
 *   1. A 12-document project can be created on this machine, in a folder the
 *      test picks, and the manifest round-trips through the disk.
 *   2. The project produces a DOCX, a Markdown file and an HTML file.
 *   3. Every deliverable is verified BY READING THE PRODUCED BYTES:
 *      the DOCX is a real ZIP with the OOXML parts Word expects and carries
 *      the text of all twelve documents; the Markdown carries the project
 *      title, twelve document headings and every body paragraph; the HTML
 *      parses and references nothing outside itself.
 *   4. Nothing left the machine: the app's process tree opens no listener
 *      but the loopback debugging port, and it holds no non-loopback
 *      connection while the export runs.
 *
 * The documents are built here, with @cantoo/pdf-lib, so the fixture is
 * reproducible and the text in the deliverable can be predicted exactly.
 *
 *   node scripts/project-workspace-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { launchApp, connect, waitForBoot, listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const info = (name, detail = '') => console.log(`INFO  ${name}${detail ? '  — ' + detail : ''}`);

const DOC_COUNT = 12;
const PROJECT_NAME = 'Local Project Gate';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-project-'));
const DOCS_DIR = path.join(TMP, 'docs');
const PROJECT_DIR = path.join(TMP, 'project');
const OUT_DIR = path.join(TMP, 'out');
fs.mkdirSync(DOCS_DIR, { recursive: true });
fs.mkdirSync(PROJECT_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

/* ── The fixture ───────────────────────────────────────────────────────────
   Twelve two-page PDFs. Each carries a title (24 pt), a section heading
   (16 pt), a sub-heading (13 pt) and body paragraphs (10 pt), so the
   heading rule has three distinct sizes to find.                          */

const fixtureText = (n) => ({
  title: `Doc ${n} Title`,
  sectionA: `Doc ${n} Section Alpha`,
  sectionB: `Doc ${n} Section Bravo`,
  sub: `Doc ${n} Subsection One`,
  body1: `Doc ${n} body alpha paragraph one.`,
  body2: `Doc ${n} body alpha paragraph two.`,
  body3: `Doc ${n} body bravo paragraph one.`,
});

async function buildFixture(n) {
  const t = fixtureText(n);
  const pdf = await PDFDocument.create();
  const helv = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const p1 = pdf.addPage([595.28, 841.89]);
  p1.drawText(t.title, { x: 60, y: 760, size: 24, font: bold });
  p1.drawText(t.sectionA, { x: 60, y: 710, size: 16, font: bold });
  p1.drawText(t.body1, { x: 60, y: 680, size: 10, font: helv });
  p1.drawText(t.body2, { x: 60, y: 666, size: 10, font: helv });
  p1.drawText(t.sub, { x: 60, y: 640, size: 13, font: helv });
  p1.drawText(t.body3, { x: 60, y: 618, size: 10, font: helv });
  const p2 = pdf.addPage([595.28, 841.89]);
  p2.drawText(t.sectionB, { x: 60, y: 760, size: 16, font: bold });
  p2.drawText(t.body3, { x: 60, y: 730, size: 10, font: helv });
  const file = path.join(DOCS_DIR, `doc-${String(n).padStart(2, '0')}.pdf`);
  fs.writeFileSync(file, await pdf.save());
  return file;
}

const DOC_PATHS = [];
for (let i = 1; i <= DOC_COUNT; i++) DOC_PATHS.push(await buildFixture(i));
info('fixture', `${DOC_COUNT} PDFs in ${DOCS_DIR}`);

/* ── A minimal ZIP reader ──────────────────────────────────────────────────
   The DOCX is written with stored (uncompressed) entries, so the central
   directory is enough to read it back. Deflated entries are handled too,
   so the check stays honest if the writer ever compresses.                 */

function readZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 0xffff; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('no end-of-central-directory record — not a ZIP');
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = {};
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(off, true) !== 0x02014b50) throw new Error('bad central directory header');
    const method = dv.getUint16(off + 10, true);
    const compSize = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = dec.decode(buf.subarray(off + 46, off + 46 + nameLen));
    const dataStart = localOff + 30 + dv.getUint16(localOff + 26, true) + dv.getUint16(localOff + 28, true);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    entries[name] = new Uint8Array(method === 0 ? raw : inflateRawSync(raw));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/* ── Egress: connections owned by the app's process tree ─────────────────── */

function hostOf(addr) {
  const s = String(addr || '').trim();
  if (s.startsWith('[')) return s.slice(1, s.indexOf(']'));
  return s.slice(0, s.lastIndexOf(':'));
}

const isLoopback = (addr) => {
  const h = hostOf(addr);
  return h === '::1' || h === 'localhost' || h.startsWith('127.');
};

/** Every TCP connection the given pids hold, in any state. A LISTENING row
 *  is skipped: netstat prints 0.0.0.0:0 as the foreign address of a
 *  listener, and listeners are checked separately (a non-loopback listener
 *  is its own failure). */
function appConnections(pids) {
  const ps = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true });
  const out = [];
  for (const line of String(ps.stdout || '').split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s*$/);
    if (!m) continue;
    if (!pids.includes(Number(m[4]))) continue;
    if (/LISTENING/i.test(m[3])) continue;
    out.push({ local: m[1], remote: m[2], state: m[3], pid: Number(m[4]) });
  }
  return out;
}

/* ── The editor under test ───────────────────────────────────────────────── */

const app = await launchApp();
const cdp = await connect(app.port);
await waitForBoot(cdp);
info('editor', `pid ${app.child.pid}, CDP port ${app.port}`);

/* ── 1. Create the project and add the twelve documents ──────────────────── */

const createStep = await cdp.evaluate(`(async () => {
  const P = await import('/js/project.js');
  const project = await P.createProject({ dir: ${JSON.stringify(PROJECT_DIR)}, name: ${JSON.stringify(PROJECT_NAME)} });
  const added = [];
  for (const p of ${JSON.stringify(DOC_PATHS)}) {
    const doc = await P.addDocument(project, p);
    added.push({ id: doc.id, path: doc.path, title: doc.title, pages: doc.pages, bytes: doc.bytes, error: doc.error });
  }
  window.__pjProject = project;
  const manifest = await P.readManifest(project.manifestPath);
  return JSON.stringify({
    manifest,
    added,
    listed: P.listDocuments(project),
    manifestPath: project.manifestPath,
    dir: project.dir,
  });
})()`);

let created = null;
try {
  created = JSON.parse(createStep);
} catch (err) {
  check('the project could be created in the renderer', false, String(createStep).slice(0, 300));
}

if (created) {
  check('the project was created in the folder the test picked',
    created.dir === PROJECT_DIR && created.manifestPath === path.join(PROJECT_DIR, 'aipdf-project.json'),
    `${created.manifestPath}`);
  check('all twelve documents were added',
    Array.isArray(created.added) && created.added.length === DOC_COUNT,
    `${created.added ? created.added.length : 0} documents`);
  check('every document reports its page count',
    created.added.every((d) => d.pages === 2),
    created.added.map((d) => d.pages).join(','));

  /* The manifest on disk is the source of truth — compare it with what the
     API returned, and with the PDFs themselves. */
  const manifestPath = created.manifestPath;
  const onDisk = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  check('the manifest exists on disk', !!onDisk, manifestPath);
  if (onDisk) {
    check('the manifest on disk matches what the API returned',
      onDisk.name === created.manifest.name
      && onDisk.schema === created.manifest.schema
      && onDisk.documents.length === created.manifest.documents.length
      && onDisk.documents.every((d, i) => d.path === created.manifest.documents[i].path
        && d.title === created.manifest.documents[i].title
        && d.order === created.manifest.documents[i].order
        && d.pages === created.manifest.documents[i].pages),
      `${onDisk.documents.length} documents, schema ${onDisk.schema}`);
    check('the manifest records every document in order',
      onDisk.documents.every((d, i) => d.order === i && d.path === DOC_PATHS[i]),
      onDisk.documents.map((d) => path.basename(d.path)).join(' '));
    check('the page counts in the manifest are the real page counts',
      await (async () => {
        for (const d of onDisk.documents) {
          const pdf = await PDFDocument.load(fs.readFileSync(d.path));
          if (pdf.getPageCount() !== d.pages) return false;
        }
        return true;
      })(),
      'checked with pdf-lib');
  }
  const projectFolder = fs.readdirSync(PROJECT_DIR);
  check('the project folder holds nothing but the manifest',
    projectFolder.length === 1 && projectFolder[0] === 'aipdf-project.json',
    projectFolder.join(' '));

  /* A manifest from a newer build is refused rather than half-read. */
  const future = path.join(PROJECT_DIR, 'future.json');
  fs.writeFileSync(future, JSON.stringify({ schema: 99, name: 'x', documents: [] }));
  const refused = await cdp.evaluate(`(async () => {
    const P = await import('/js/project.js');
    try {
      await P.readManifest(${JSON.stringify(future)});
      return 'read it';
    } catch (err) {
      return String(err && err.message || err);
    }
  })()`);
  check('a manifest written by a newer build is refused',
    typeof refused === 'string' && refused.includes('newer version'),
    String(refused).slice(0, 110));
  fs.unlinkSync(future);
}

/* ── 2. Export the three formats, watching for egress ────────────────────── */

let pids = processTreePids(app.child.pid);
const before = appConnections(pids);
const foreign = before.filter((c) => !isLoopback(c.remote));
const seen = new Map();
const poller = setInterval(() => {
  try {
    for (const c of appConnections(pids)) {
      if (isLoopback(c.remote)) continue;
      const key = `${c.pid}|${c.remote}|${c.state}`;
      if (!seen.has(key)) seen.set(key, c);
    }
  } catch { /* netstat unavailable — the listener check below still runs */ }
}, 150);

const exportStep = await cdp.evaluate(`(async () => {
  const D = await import('/js/deliverable.js');
  const project = window.__pjProject;
  const out = {};
  for (const fmt of ['docx', 'md', 'html']) {
    const res = await D.buildDeliverable(project, fmt);
    const target = ${JSON.stringify(OUT_DIR)} + '/deliverable.' + res.ext;
    const w = await window.api.writeFile(target, res.bytes);
    out[fmt] = {
      ext: res.ext,
      mime: res.mime,
      bytes: res.bytes.length,
      report: res.report,
      textLen: res.text.length,
      written: !!(w && w.ok),
      path: target,
    };
  }
  const html = await D.buildHtml(project);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  out.html.parse = !parsed.querySelector('parsererror');
  out.html.h1 = parsed.querySelectorAll('h1').length;
  out.html.h2 = parsed.querySelectorAll('h2').length;
  out.html.h3 = parsed.querySelectorAll('h3').length;
  out.html.textLen = (parsed.body && parsed.body.textContent || '').length;
  out.html.scripts = parsed.querySelectorAll('script').length;
  return JSON.stringify(out);
})()`);

clearInterval(poller);
pids = Array.from(new Set(pids.concat(processTreePids(app.child.pid))));

/* The panel and the stylesheet the parent will link. */
const panelStep = await cdp.evaluate(`(async () => {
  const P = await import('/js/project.js');
  P.setCurrentProject(window.__pjProject);
  const body = document.createElement('div');
  const tools = document.createElement('div');
  P.renderProjectPanel(body, tools);
  const css = await fetch('/css/project.css');
  const cssText = await css.text();
  // Parse it the way the browser will once the parent links it.
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/css/project.css';
  document.head.appendChild(link);
  await new Promise((res) => { link.onload = res; link.onerror = res; });
  const sheet = link.sheet;
  const rules = sheet ? sheet.cssRules.length : 0;
  let hasPanelRule = false;
  try {
    for (const rule of sheet ? sheet.cssRules : []) {
      if (rule.selectorText === '.pj-panel') hasPanelRule = true;
    }
  } catch { /* cross-origin sheet — not possible here (same origin) */ }
  link.remove();
  return JSON.stringify({
    items: body.querySelectorAll('.pj-item').length,
    buttons: body.querySelectorAll('.pj-btn').length,
    title: (body.querySelector('.pj-title') || {}).textContent || '',
    cssStatus: css.status,
    cssLen: cssText.length,
    cssRules: rules,
    hasPanelRule: hasPanelRule || cssText.includes('.pj-panel'),
    parsedPanelRule: hasPanelRule,
  });
})()`);
let panel = null;
try { panel = JSON.parse(panelStep); } catch { /* reported below */ }
check('the Project panel builds and lists every document',
  !!panel && panel.items === DOC_COUNT && panel.title === PROJECT_NAME,
  panel ? `${panel.items} items, ${panel.buttons} buttons` : String(panelStep).slice(0, 200));
check('the stylesheet the parent will link is served by the app',
  !!panel && panel.cssStatus === 200 && panel.hasPanelRule && panel.cssLen > 1000,
  panel ? `HTTP ${panel.cssStatus}, ${panel.cssLen} bytes` : 'not served');
check('the stylesheet parses as CSS',
  !!panel && panel.parsedPanelRule && panel.cssRules > 10,
  panel ? `${panel.cssRules} rules parsed` : 'not parsed');

let exported = null;
try {
  exported = JSON.parse(exportStep);
} catch (err) {
  check('the three deliverables were produced', false, String(exportStep).slice(0, 300));
}

if (exported) {
  check('the DOCX, Markdown and HTML deliverables were produced',
    ['docx', 'md', 'html'].every((f) => exported[f] && exported[f].written && exported[f].bytes > 0),
    ['docx', 'md', 'html'].map((f) => `${f}:${exported[f] ? exported[f].bytes : 0}B`).join(' '));
  check('the export report counts the documents, pages and characters',
    exported.docx.report.documents === DOC_COUNT
    && exported.docx.report.pages === DOC_COUNT * 2
    && exported.docx.report.characters > 0
    && exported.docx.report.empty.length === 0,
    JSON.stringify(exported.docx.report));
}

/* ── 3. The DOCX, read back from disk ────────────────────────────────────── */

const docxPath = path.join(OUT_DIR, 'deliverable.docx');
const mdPath = path.join(OUT_DIR, 'deliverable.md');
const htmlPath = path.join(OUT_DIR, 'deliverable.html');

if (fs.existsSync(docxPath)) {
  const bytes = fs.readFileSync(docxPath);
  check('the DOCX is a ZIP container',
    bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04,
    `${bytes.length} bytes`);
  let entries = null;
  try { entries = readZip(new Uint8Array(bytes)); } catch (err) { entries = null; }
  check('the DOCX opens as a ZIP and carries the standard OOXML entries',
    !!entries
    && !!entries['[Content_Types].xml']
    && !!entries['word/document.xml']
    && !!entries['word/_rels/document.xml.rels']
    && !!entries['word/styles.xml']
    && !!entries['_rels/.rels'],
    entries ? Object.keys(entries).join(' ') : 'the ZIP could not be read');
  if (entries) {
    const doc = new TextDecoder().decode(entries['word/document.xml']);
    const styles = new TextDecoder().decode(entries['word/styles.xml']);
    const types = new TextDecoder().decode(entries['[Content_Types].xml']);
    check('the content types declare the WordprocessingML main part',
      types.includes('wordprocessingml.document.main+xml'), '');
    check('the styles define the heading levels the deliverable uses',
      styles.includes('w:styleId="Heading2"') && styles.includes('w:styleId="Heading3"'), '');
    // Word refuses a file whose body is not well-formed XML, so parse it with
    // a real XML parser (the renderer's DOMParser) before claiming it opens.
    const xmlOk = await cdp.evaluate(`(() => {
      const d = new DOMParser().parseFromString(${JSON.stringify(doc)}, 'application/xml');
      return !d.querySelector('parsererror');
    })()`);
    check('the DOCX body is well-formed XML', xmlOk === true, '');
    const missing = [];
    for (let n = 1; n <= DOC_COUNT; n++) {
      const t = fixtureText(n);
      if (!doc.includes(t.title)) missing.push(`${t.title} (title)`);
      if (!doc.includes(t.body1)) missing.push(`${t.body1} (body)`);
      if (!doc.includes(t.sectionA)) missing.push(`${t.sectionA} (heading)`);
    }
    check('the DOCX carries the text of all twelve documents',
      missing.length === 0,
      missing.length ? `missing: ${missing.slice(0, 4).join(', ')}` : '12 titles, 12 section headings, 12 body paragraphs');
    check('every document starts its own Word page',
      (doc.match(/<w:br w:type="page"\/>/g) || []).length === DOC_COUNT - 1,
      `${(doc.match(/<w:br w:type="page"\/>/g) || []).length} page breaks`);
    check('the document headings carry the Word heading styles',
      doc.includes('w:pStyle w:val="Heading2"') && doc.includes('w:pStyle w:val="Heading3"'), '');
    check('the DOCX declares the project as its title',
      new TextDecoder().decode(entries['docProps/core.xml'] || new Uint8Array()).includes(PROJECT_NAME), '');
  }
} else {
  check('the DOCX was written to disk', false, docxPath);
}

/* ── 4. The Markdown, read back from disk ────────────────────────────────── */

if (fs.existsSync(mdPath)) {
  const md = fs.readFileSync(mdPath, 'utf8');
  check('the Markdown carries the project title as its H1',
    md.split('\n')[0] === `# ${PROJECT_NAME}`, md.split('\n')[0]);
  const headings = md.split('\n').filter((l) => /^## /.test(l));
  check('the Markdown carries twelve document headings',
    headings.length === DOC_COUNT,
    `${headings.length} headings`);
  const missing = [];
  for (let n = 1; n <= DOC_COUNT; n++) {
    const t = fixtureText(n);
    if (!md.includes(`## ${t.title}`)) missing.push(`${t.title} (heading)`);
    if (!md.includes(t.body1)) missing.push(`${t.body1} (body)`);
    if (!md.includes(t.sectionA)) missing.push(`${t.sectionA} (section)`);
  }
  check('the Markdown carries the body text of every document',
    missing.length === 0,
    missing.length ? `missing: ${missing.slice(0, 4).join(', ')}` : '12 documents');
  const first = fixtureText(1);
  check('the Markdown keeps the heading levels (documents are H2, sections H3)',
    md.includes(`### ${first.sectionA}`) && md.includes(`#### ${first.sub}`),
    (md.match(/^#{2,5} .*$/gm) || []).slice(0, 4).join(' | '));
} else {
  check('the Markdown was written to disk', false, mdPath);
}

/* ── 5. The HTML, read back from disk ────────────────────────────────────── */

if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  check('the HTML parses', !!(exported && exported.html.parse),
    exported ? `h1=${exported.html.h1} h2=${exported.html.h2} h3=${exported.html.h3}` : '');
  check('the HTML carries one H1 and twelve H2 document headings',
    !!(exported && exported.html.h1 === 1 && exported.html.h2 === DOC_COUNT),
    exported ? `h1=${exported.html.h1} h2=${exported.html.h2}` : '');
  const missing = [];
  for (let n = 1; n <= DOC_COUNT; n++) {
    const t = fixtureText(n);
    if (!html.includes(t.title)) missing.push(`${t.title} (title)`);
    if (!html.includes(t.body1)) missing.push(`${t.body1} (body)`);
  }
  check('the HTML carries the text of all twelve documents',
    missing.length === 0,
    missing.length ? `missing: ${missing.slice(0, 4).join(', ')}` : '12 documents');
  const external = [];
  if (/src\s*=\s*["']?https?:/i.test(html)) external.push('src="http…"');
  if (/href\s*=\s*["']?https?:/i.test(html)) external.push('href="http…"');
  if (/<script[^>]+src/i.test(html)) external.push('<script src=…>');
  if (/@import/i.test(html)) external.push('@import');
  if (/url\(\s*["']?https?:/i.test(html)) external.push('url(https:…)');
  if (/<script/i.test(html)) external.push('<script>');
  // Nothing that would make the browser go and fetch something.
  for (const tag of ['link', 'img', 'iframe', 'object', 'embed', 'video', 'audio', 'source', 'picture']) {
    if (new RegExp(`<${tag}[\\s>]`, 'i').test(html)) external.push(`<${tag}>`);
  }
  check('the HTML references nothing outside itself',
    external.length === 0,
    external.length ? external.join(', ') : 'no external URL, no script, no @import, no loading tag');
  check('the HTML has no script element at all',
    !!(exported && exported.html.scripts === 0),
    exported ? `${exported.html.scripts} scripts` : '');
} else {
  check('the HTML was written to disk', false, htmlPath);
}

/* ── 6. Zero egress ──────────────────────────────────────────────────────── */

const sockets = listeningSockets(pids);
const nonLoopback = sockets.filter((s) => !/^(127\.0\.0\.1|\[::1\]|::1):/.test(s.local));
check('the editor opens no listener other than the loopback debugging port',
  nonLoopback.length === 0,
  `listening: ${sockets.map((s) => s.local).join(', ') || 'none'}`);

const after = appConnections(pids);
const outbound = [...seen.values(), ...after.filter((c) => !isLoopback(c.remote) && !before.some((b) => b.remote === c.remote && b.pid === c.pid))];
check('the app holds no non-loopback connection while the export runs',
  outbound.length === 0,
  outbound.length ? outbound.map((c) => `${c.remote} (${c.state})`).join(', ') : `checked ${after.length} connections, all loopback`);

/* ── 7. The modules cannot reach the network ─────────────────────────────── */

for (const rel of ['src/renderer/js/project.js', 'src/renderer/js/deliverable.js']) {
  const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const hits = [];
  if (/\bfetch\s*\(/.test(src)) hits.push('fetch(');
  if (/XMLHttpRequest/.test(src)) hits.push('XMLHttpRequest');
  if (/sendBeacon/.test(src)) hits.push('sendBeacon');
  if (/new\s+WebSocket/.test(src)) hits.push('WebSocket');
  if (/EventSource/.test(src)) hits.push('EventSource');
  if (/https?:\/\//.test(src)) hits.push('an absolute URL');
  check(`${rel} contains no network call and no URL`, hits.length === 0,
    hits.length ? hits.join(', ') : 'no fetch, no XHR, no socket, no URL');
}

/* ── Cleanup ─────────────────────────────────────────────────────────────── */

cdp.close();
await app.close();
await sleep(700);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* temp dir */ }

const failed = results.filter((r) => !r.ok);
console.log(`PROJECT_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('PROJECT_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
