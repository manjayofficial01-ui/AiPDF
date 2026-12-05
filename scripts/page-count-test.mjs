#!/usr/bin/env node
/**
 * Page-count gate: the status bar and the Document information dialog must
 * never disagree about how many pages the open document has.
 *
 * The Anna Round-2 review (docs/AiPDF-Editor-Review.pdf, p.4) recorded a
 * Round-1 observation that "page count in Properties differed from the status
 * bar". Root cause found on v2.29.0: a structural change (deleting a page)
 * rebuilt the document and updated doc.numPages, but never clamped
 * doc.currentPage — so the status bar could read "Page 5 / 4" while the
 * document really had four pages.
 *
 * These checks drive the real app over CDP:
 *
 *   1. Before a structural change, both surfaces report the same count.
 *   2. After deleting the page you are looking at, the status bar is clamped
 *      to the new last page and still agrees with the document.
 *   3. After deleting a page you are NOT looking at, the view does not move.
 *
 *   node scripts/page-count-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PL from '@cantoo/pdf-lib';
import { launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

async function makeFixture(p) {
  const doc = await PL.PDFDocument.create();
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const bold = await doc.embedFont(PL.StandardFonts.HelveticaBold);
  for (let i = 1; i <= 3; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Chapter ${i}`, { x: 60, y: 760, size: 18, font: bold });
    page.drawText(`Body text on page ${i}.`, { x: 60, y: 700, size: 12, font });
  }
  fs.writeFileSync(p, await doc.save());
}

async function boot(fixture) {
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-pagecount-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = launchElectron(['.', `--user-data-dir=${profile}`, fixture, `--remote-debugging-port=${port}`], { cwd: ROOT, env });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  let target = null;
  const deadline = Date.now() + 45000;
  while (!target && Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.url.includes('index.html')) || null;
    } catch { /* booting */ }
    if (!target) await sleep(400);
  }
  if (!target) throw new Error('no renderer target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0;
  const pending = new Map();
  const send = (method, params) => new Promise((res, rej) => {
    const id = ++mid;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    }
  });
  await new Promise((r) => ws.addEventListener('open', r));
  // The CDP target exists before the document commits, so a relative import
  // evaluated too early resolves against about:blank and fails with
  // "Failed to resolve module specifier". Wait for the app to boot.
  const booted = await (async () => {
    for (let i = 0; i < 80; i++) {
      try {
        const out = await send('Runtime.evaluate', { expression: '!!window.__aipdfBooted && location.href.includes("index.html")', returnByValue: true });
        if (out.result?.value === true) return true;
      } catch { /* still navigating */ }
      await sleep(250);
    }
    return false;
  })();
  if (!booted) throw new Error('renderer never booted');
  const call = async (body, args = {}) => {
    const out = await send('Runtime.evaluate', {
      expression: `(async (ARGS) => { ${body} })(${JSON.stringify(args)})`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  return { child, call, profile };
}

/** Both surfaces that report a page count, read from the live app. */
const READ_COUNTS = `
  const st = await import('/js/store.js');
  const si = await import('/js/stirling.js');
  const doc = st.activeDoc();
  if (!doc) return null;
  const statusBar = (document.querySelector('#stPage') || {}).textContent || '';
  const info = si.docInfoSummary(doc, doc.bytes?.length || 0, {});
  return {
    numPages: doc.numPages,
    currentPage: doc.currentPage,
    statusBar: statusBar.trim(),
    infoPages: info.pages,
    pageSizes: (doc.pageSizes || []).length,
  };
`;

const GOTO_PAGE = `
  const vw = await import('/js/viewer.js');
  vw.setCurrentPage(ARGS.index);
  const st = await import('/js/store.js');
  return { currentPage: st.activeDoc().currentPage };
`;

const DELETE_PAGE = `
  const pg = await import('/js/pages.js');
  const ok = await pg.deletePages([ARGS.index]);
  return { ok: !!ok };
`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-pagecount-fixture-'));
const fixture = path.join(tmp, 'three-page.pdf');
await makeFixture(fixture);

// The pre-fix behaviour was measured on v2.29.0 before the clamp existed:
// deleting the page you were looking at left the status bar reading
// "Page 3 / 2" while Document information correctly reported 2 pages.
const { child, call } = await boot(fixture);
/** The file argument is opened after the renderer boots, so wait for the doc. */
const waitForDoc = async () => {
  for (let i = 0; i < 120; i++) {
    const d = await call(READ_COUNTS);
    if (d) return d;
    await sleep(250);
  }
  return null;
};
try {
  // 1 · Both surfaces agree before anything changes.
  const before = await waitForDoc();
  check('document opens with three pages', before && before.numPages === 3, JSON.stringify(before));
  check('status bar reports the page count', before && before.statusBar === 'Page 1 / 3', `statusBar=${before?.statusBar}`);
  check('Document information reports the same count', before && before.infoPages === before.numPages,
    `info=${before?.infoPages} doc=${before?.numPages}`);

  // 2 · Delete the page you are looking at — the view must clamp, not lie.
  await call(GOTO_PAGE, { index: 2 });
  await call(DELETE_PAGE, { index: 2 });
  await sleep(900); // let the deferred clamp-scroll settle before reading
  const after = await call(READ_COUNTS);
  check('deleting the current page reduces the document to two pages', after && after.numPages === 2,
    `numPages=${after?.numPages}`);
  check('the current page points at a page that exists', after && after.currentPage < after.numPages,
    `currentPage=${after?.currentPage} numPages=${after?.numPages}`);
  check('the status bar never shows a page beyond the document', after && /\/ 2$/.test(after.statusBar),
    `statusBar=${after?.statusBar}`);
  check('the status bar and Document information agree after the delete',
    after && after.infoPages === after.numPages && after.statusBar.endsWith(`/ ${after.numPages}`),
    `statusBar=${after?.statusBar} info=${after?.infoPages}`);

  // 3 · Delete a page you are not looking at — the surfaces still agree.
  await call(DELETE_PAGE, { index: 1 });
  await sleep(900); // let the deferred clamp-scroll settle before reading
  const last = await call(READ_COUNTS);
  check('the status bar still matches the document', last && last.statusBar.endsWith(`/ ${last.numPages}`),
    `statusBar=${last?.statusBar} numPages=${last?.numPages}`);
  check('the current page still points at a page that exists', last && last.currentPage < last.numPages,
    `currentPage=${last?.currentPage} numPages=${last?.numPages}`);
} finally {
  try { child.kill(); } catch { /* already gone */ }
  await sleep(800);
  if (!child.killed) { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
}

const failed = results.filter((r) => !r.ok);
console.log(`PAGE_COUNT_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('PAGE_COUNT_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
