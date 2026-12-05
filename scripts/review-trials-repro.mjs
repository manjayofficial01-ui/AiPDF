#!/usr/bin/env node
/**
 * Reproduction of the Anna App Store Round-2 review P0 (docs/AiPDF-Editor-Review.pdf):
 *
 *   Trial A — fresh two-page source: Direct Editor replaces "USD 4,200" with
 *             "USD 4,250" on page 1, page 2 rotated 90°, Save. The saved file
 *             must contain the NEW amount and the rotation.
 *   Trial B — fresh source: Direct Editor on page 2 changes "18 December 2026"
 *             to "19 December 2026" through the explicit Edit dialog, Save.
 *             The saved file must contain the NEW date.
 *
 * Both trials drive the real app over CDP (same harness style as
 * text-tool-test.mjs): the ask dialog is answered, the inline editor is
 * committed with Ctrl+Enter, the real saveDoc() runs (Trust Preview answered
 * when it appears), and the written file is re-read with pdf.js — an
 * independent extractor, exactly like the reviewer's pypdf/Poppler check.
 *
 *   node scripts/review-trials-repro.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PL from '@cantoo/pdf-lib';
import { launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ── Optional evidence capture ───────────────────────────────────────────────
 * When AIPDF_REPRO_OUT_DIR is set, the harness also copies its artefacts into
 * that directory — samples/ the pristine source, results/ the saved file,
 * screenshots/ the edited page as the app renders it — so an evidence package
 * can be assembled without a second run. With the variable unset none of this
 * runs and the 12-check output is byte-identical.
 */
const OUT_DIR = process.env.AIPDF_REPRO_OUT_DIR || '';

function copyOut(src, ...parts) {
  if (!OUT_DIR) return null;
  const dest = path.join(OUT_DIR, ...parts);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log(`evidence: ${parts.join('/')}`);
  return dest;
}

/* ── The reviewer-style synthetic two-page fixture ────────────────────────── */

async function makeFixture(p) {
  const doc = await PL.PDFDocument.create();
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const fontB = await doc.embedFont(PL.StandardFonts.HelveticaBold);
  const p1 = doc.addPage([595, 842]);
  p1.drawText('Quarterly Budget Report', { x: 60, y: 760, size: 18, font: fontB });
  p1.drawText('Synthetic sample prepared for review.', { x: 60, y: 738, size: 10, font });
  p1.drawText('Amount approved: USD 4,200', { x: 60, y: 700, size: 12, font });
  p1.drawText('This amount is final and binding.', { x: 60, y: 680, size: 12, font });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('Schedule', { x: 60, y: 760, size: 18, font: fontB });
  p2.drawText('The deadline is 18 December 2026.', { x: 60, y: 700, size: 12, font });
  p2.drawText('Please confirm receipt.', { x: 60, y: 680, size: 12, font });
  fs.writeFileSync(p, await doc.save());
}

/* ── Independent extractor (pdf.js in Node) ───────────────────────────────── */

async function extract(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const d = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  const texts = [];
  const rotations = [];
  for (let i = 1; i <= d.numPages; i++) {
    const pg = await d.getPage(i);
    const tc = await pg.getTextContent();
    texts.push(tc.items.map((it) => it.str).join('\n'));
    rotations.push(pg.rotate || 0);
  }
  await d.destroy?.();
  return { texts, rotations };
}

/* ── CDP plumbing ─────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(fixture) {
  const PORT = await freePort();
  const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-review-repro-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = launchElectron(['.', `--user-data-dir=${PROFILE}`, fixture, `--remote-debugging-port=${PORT}`], { cwd: ROOT, env });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  let page = null;
  const deadline = Date.now() + 45000;
  while (!page && Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      page = (await r.json()).find((t) => t.type === 'page' && t.url.includes('index.html')) || null;
    } catch { /* port not up yet */ }
    if (!page) await sleep(400);
  }
  if (!page) { console.log('REPRO_FAIL no renderer target'); child.kill(); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0;
  const pending = new Map();
  function send(method, params) {
    return new Promise((res, rej) => {
      const id = ++mid;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  });
  await new Promise((r) => ws.addEventListener('open', r));

  const unwrap = (out) => {
    if (out.exceptionDetails) {
      const d = out.exceptionDetails;
      throw new Error(`${d.text || 'exception'}: ${d.exception?.description || d.exception?.value || ''}`);
    }
    return out.result.value;
  };
  /** Evaluate an async function body with JSON args, surfacing exceptions. */
  const call = async (body, args = {}) =>
    unwrap(await send('Runtime.evaluate', {
      expression: `(async (ARGS) => { ${body} })(${JSON.stringify(args)})`,
      returnByValue: true,
      awaitPromise: true,
    }));
  const ev = async (expression) =>
    unwrap(await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }));
  return { child, call, ev, send, PROFILE };
}

/* ── Screenshot capture (evidence runs only) ───────────────────────────────── */

const writeShot = (file, buf) => {
  if (!buf) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  console.log(`evidence: ${path.relative(OUT_DIR, file).split(path.sep).join('/')}`);
  return true;
};

/** PNG of the edited page as the app renders it, clipped to what is on screen. */
async function capturePageShot(send, call, pageIndex) {
  /* Bring the page to the top of the canvas viewport. scrollIntoView alone is
   * not enough: the pages live in an inner scroller (#canvasWrap), so the
   * scroll offset is set directly and the page top is aligned with the
   * container top. */
  const found = await call(`
    var p = document.querySelectorAll('.page')[ARGS.pageIndex];
    if (!p) return false;
    var el = p;
    var wrap = null;
    while (el && el.parentElement) {
      el = el.parentElement;
      var oy = getComputedStyle(el).overflowY;
      if (oy === 'auto' || oy === 'scroll') { wrap = el; break; }
    }
    if (wrap) {
      var pr = p.getBoundingClientRect();
      var wr = wrap.getBoundingClientRect();
      wrap.scrollTop += (pr.top - wr.top);
    } else {
      p.scrollIntoView({ block: 'start', inline: 'center', behavior: 'instant' });
    }
    return true;
  `, { pageIndex }).catch(() => false);
  if (!found) return null;
  await sleep(900);
  const clip = await call(`
    var p = document.querySelectorAll('.page')[ARGS.pageIndex];
    if (!p) return null;
    var r = p.getBoundingClientRect();
    var vw = window.innerWidth, vh = window.innerHeight;
    var x = Math.max(0, r.left + window.scrollX);
    var y = Math.max(0, r.top + window.scrollY);
    return {
      x: x, y: y,
      width: Math.min(r.width, vw - x),
      height: Math.min(r.height, vh - y),
    };
  `, { pageIndex }).catch(() => null);
  if (!clip || !(clip.width > 10) || !(clip.height > 10)) return null;
  /* No captureBeyondViewport: expanding the viewport resets the app's inner
   * scroller, which would move the page out of the captured region. */
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 2 },
  }).catch(() => null);
  return shot && shot.data ? Buffer.from(shot.data, 'base64') : null;
}

/** PNG of the whole app window as the reviewer sees it. */
async function captureWindowShot(send) {
  const shot = await send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
  return shot && shot.data ? Buffer.from(shot.data, 'base64') : null;
}

/* ── The trials ───────────────────────────────────────────────────────────── */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-review-fixture-'));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const EDIT_BODY = `
  const st = await import('./js/store.js');
  const tb = await import('./js/textblocks.js');
  const te = await import('./js/textedit.js');
  const doc = st.activeDoc();
  if (!doc) return { ok: false, err: 'no active doc' };
  const blocks = await te.editableBlocks(ARGS.pageIndex, doc);
  const texts = blocks.map((b) => String(tb.blockText(doc, ARGS.pageIndex, b)));
  let idx = -1;
  for (let i = 0; i < texts.length; i++) if (texts[i].includes(ARGS.find)) { idx = i; break; }
  if (idx < 0) return { ok: false, err: 'block not found', texts };
  const opened = te.openDirectEditor(ARGS.pageIndex, idx);
  let ta = null;
  for (let t = 0; t < 60 && !ta; t++) {
    await new Promise((r) => setTimeout(r, 100));
    ta = document.querySelector('.de-ask-text');
  }
  if (!ta) { await opened.catch(() => {}); return { ok: false, err: 'ask dialog did not appear', texts }; }
  ta.value = ARGS.replace;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  const btns = [...document.querySelectorAll('.modal button')];
  const editBtn = btns.find((b) => b.textContent.trim() === 'Edit');
  if (!editBtn) { await opened.catch(() => {}); return { ok: false, err: 'Edit button not found', buttons: btns.map((b) => b.textContent.trim()) }; }
  editBtn.click();
  await opened.catch((e) => String(e));
  const surface = document.querySelector('.direct-editor-surface');
  if (!surface) return { ok: false, err: 'editor surface did not open', texts };
  surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  for (let t = 0; t < 60; t++) {
    await new Promise((r) => setTimeout(r, 100));
    if (!document.querySelector('.direct-editor-surface')) break;
  }
  return {
    ok: true,
    stillOpen: !!document.querySelector('.direct-editor-surface'),
    textEdits: window.__aipdfGetTextEdits ? window.__aipdfGetTextEdits() : null,
    numPages: doc.numPages,
  };
`;

const ROTATE_BODY = `
  const st = await import('./js/store.js');
  const pg = await import('./js/pages.js');
  const doc = st.activeDoc();
  await pg.rotatePages([1], 90);
  return { pageRotate: { ...doc.pageRotate }, pageOps: doc.pageOps ? 'set' : null };
`;

const DIAG_BODY = `
  const st = await import('./js/store.js');
  const app = await import('./js/app.js');
  const pw = await import('./js/pdfwrite.js');
  const vd = await import('./js/visualdiff.js');
  const doc = st.activeDoc();
  let bytes = null, buildErr = null;
  try { bytes = await app.buildDocBytes(doc); } catch (e) { buildErr = String(e && e.message || e); }
  let warnings = null;
  try { warnings = pw.drainExportWarnings(); } catch (e) { warnings = [{ err: String(e) }]; }
  let summary = null;
  try {
    const cmp = await vd.buildVisualComparison(doc.bytes, bytes, { doc, scale: 1 });
    summary = cmp.summary;
  } catch (e) { summary = { err: String(e && e.message || e) }; }
  let texts = null;
  if (bytes) {
    const V = await import('./js/viewer.js');
    const pdf = await V.pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
    texts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i);
      const tc = await pg.getTextContent();
      texts.push(tc.items.map((it) => it.str).join('\\n'));
    }
    await pdf.destroy?.();
  }
  return { buildErr, warnings, summary, texts, edits: window.__aipdfGetTextEdits ? window.__aipdfGetTextEdits() : null };
`;

const SAVE_BODY = `
  const app = await import('./js/app.js');
  const p = app.saveDoc();
  let modal = null;
  for (let t = 0; t < 200; t++) {
    await new Promise((r) => setTimeout(r, 100));
    modal = [...document.querySelectorAll('.modal button')].find((b) => /Continue to save|Save anyway|Save changes/.test(b.textContent));
    if (modal) break;
  }
  if (modal) modal.click();
  const ok = await p.catch((e) => ({ err: String(e && e.message || e) }));
  return { ok, modalSeen: !!modal, modalLabel: modal ? modal.textContent.trim() : null };
`;

const BOOT_BODY = `
  const st = await import('./js/store.js');
  const doc = st.activeDoc();
  return doc ? { name: doc.name, numPages: doc.numPages, textEdits: window.__aipdfGetTextEdits ? window.__aipdfGetTextEdits() : null, path: doc.path } : { err: 'no doc' };
`;

async function runTrial(name, { pageIndex, find, replace, rotate }) {
  console.log(`\n===== ${name} =====`);
  const fixture = path.join(TMP, `trial-${name}.pdf`);
  await makeFixture(fixture);
  copyOut(fixture, 'samples', `trial-${name}-source.pdf`);
  const { child, call, send, PROFILE } = await boot(fixture);
  try {
    let bs = null;
    for (let i = 0; i < 60; i++) {
      await sleep(400);
      bs = await call(BOOT_BODY).catch(() => null);
      if (bs && bs.numPages) break;
    }
    console.log('boot:', JSON.stringify(bs));
    if (pageIndex === 1) {
      await call(`var p = document.querySelectorAll('.page')[1]; if (p) p.scrollIntoView(); return !!p;`);
      await sleep(600);
    }
    const edit = await call(EDIT_BODY, { pageIndex, find, replace });
    console.log('edit:', JSON.stringify(edit).slice(0, 1200));
    if (rotate) {
      const rot = await call(ROTATE_BODY);
      console.log('rotate:', JSON.stringify(rot));
    }
    if (OUT_DIR) {
      await sleep(700);
      writeShot(path.join(OUT_DIR, 'screenshots', `trial-${name}-edited-page.png`), await capturePageShot(send, call, pageIndex));
      writeShot(path.join(OUT_DIR, 'screenshots', `trial-${name}-app-window.png`), await captureWindowShot(send));
    }
    const diag = await call(DIAG_BODY);
    console.log('diag:', JSON.stringify({ buildErr: diag.buildErr, warnings: diag.warnings, summary: diag.summary, edits: diag.edits }).slice(0, 2000));
    console.log('built texts:', JSON.stringify(diag.texts));
    const save = await call(SAVE_BODY);
    console.log('save:', JSON.stringify(save));
    await sleep(1200);
    const saved = await extract(fs.readFileSync(fixture));
    console.log('saved file on disk:', JSON.stringify(saved.texts.map((t) => t.replace(/\n/g, '|'))), 'rotations:', JSON.stringify(saved.rotations));
    if (OUT_DIR) {
      writeShot(path.join(OUT_DIR, 'screenshots', `trial-${name}-app-after-save.png`), await captureWindowShot(send));
      copyOut(fixture, 'results', `trial-${name}-saved.pdf`);
    }
    return { diag, save, saved };
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

try {
  const A = await runTrial('A', { pageIndex: 0, find: 'USD 4,200', replace: 'USD 4,250', rotate: true });
  check('A · edit committed into the model', (A.diag.edits || []).length === 1, JSON.stringify(A.diag.edits));
  check('A · Trust Preview would report a text change', !!A.diag.summary && A.diag.summary.textChanged === 1, JSON.stringify(A.diag.summary));
  check('A · built output contains the NEW amount', !!A.diag.texts && A.diag.texts.join('|').includes('USD 4,250'), '');
  check('A · built output no longer contains the OLD amount', !!A.diag.texts && !A.diag.texts.join('|').includes('USD 4,200'), '');
  const savedAll = A.saved.texts.join('|');
  check('A · SAVED FILE contains the NEW amount', savedAll.includes('USD 4,250'), savedAll.slice(0, 200));
  check('A · SAVED FILE no longer contains the OLD amount', !savedAll.includes('USD 4,200'), '');
  check('A · SAVED FILE keeps the 90° rotation', A.saved.rotations[1] === 90, JSON.stringify(A.saved.rotations));
} catch (e) {
  console.log('TRIAL A ERROR', e.message);
  results.push({ name: 'A · harness', ok: false });
}

try {
  const B = await runTrial('B', { pageIndex: 1, find: '18 December 2026', replace: 'The deadline is 19 December 2026.', rotate: false });
  check('B · edit committed into the model', (B.diag.edits || []).length === 1, JSON.stringify(B.diag.edits));
  check('B · built output contains the NEW date', !!B.diag.texts && B.diag.texts.join('|').includes('19 December 2026'), '');
  check('B · built output no longer contains the OLD date', !!B.diag.texts && !B.diag.texts.join('|').includes('18 December 2026'), '');
  const savedB = B.saved.texts.join('|');
  check('B · SAVED FILE contains the NEW date', savedB.includes('19 December 2026'), savedB.slice(0, 200));
  check('B · SAVED FILE no longer contains the OLD date', !savedB.includes('18 December 2026'), '');
} catch (e) {
  console.log('TRIAL B ERROR', e.message);
  results.push({ name: 'B · harness', ok: false });
}

const fails = results.filter((r) => !r.ok).length;
console.log(`\nREPRO_RESULT pass=${results.length - fails} fail=${fails}`);
process.exit(0);
