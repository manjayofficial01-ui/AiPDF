#!/usr/bin/env node
/**
 * OCR-badge gate: an empty page must not be labelled a scanned page.
 *
 * The Anna Round-2 review (docs/AiPDF-Editor-Review.pdf, p.5) carried a
 * Round-1 observation that the blank-page OCR label needed clarification: the
 * thumbnail badge said "OCR — No selectable text, run OCR" on pages that had
 * nothing on them at all.
 *
 * These checks drive the real app over CDP and assert the three states the
 * badge has to tell apart:
 *
 *   1. A page with selectable text      → no badge.
 *   2. A genuinely empty page           → "Empty", and NOT offered to OCR.
 *   3. A page carrying an image, no text → "OCR", and still offered to OCR.
 *
 *   node scripts/ocr-badge-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PL from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

/** A small PNG with a few dark strokes, so the page has an image to OCR. */
function makePng() {
  const canvas = createCanvas(240, 160);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 240, 160);
  ctx.fillStyle = '#101010';
  for (let i = 0; i < 6; i++) ctx.fillRect(24, 20 + i * 22, 190 - i * 12, 9);
  return canvas.toBuffer('image/png');
}

async function makeFixture(p) {
  const doc = await PL.PDFDocument.create();
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const p1 = doc.addPage([595, 842]);
  p1.drawText('A page with selectable text.', { x: 60, y: 700, size: 14, font });
  const p2 = doc.addPage([595, 842]); // deliberately empty
  const p3 = doc.addPage([595, 842]);
  const png = await doc.embedPng(makePng());
  p3.drawImage(png, { x: 60, y: 560, width: 240, height: 160 });
  fs.writeFileSync(p, await doc.save());
}

async function boot(fixture) {
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-ocrbadge-'));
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
  for (let i = 0; i < 80; i++) {
    try {
      const out = await send('Runtime.evaluate', { expression: '!!window.__aipdfBooted && location.href.includes("index.html")', returnByValue: true });
      if (out.result?.value === true) break;
    } catch { /* still navigating */ }
    await sleep(250);
  }
  const call = async (body, args = {}) => {
    const out = await send('Runtime.evaluate', {
      expression: `(async (ARGS) => { ${body} })(${JSON.stringify(args)})`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  return { child, call };
}

const CLASSIFY = `
  const st = await import('/js/store.js');
  const ocr = await import('/js/ocr.js');
  const doc = st.activeDoc();
  if (!doc) return null;
  const scanned = await ocr.detectScannedPages(doc);
  return {
    pages: doc.numPages,
    scanned: [...scanned].sort((a, b) => a - b),
    blank: [...(doc.blankPages || [])].sort((a, b) => a - b),
  };
`;

const BADGES = `
  const sb = await import('/js/sidebar.js');
  sb.renderSidebar();
  const thumbs = [...document.querySelectorAll('.thumb')];
  return thumbs.map((t) => {
    const i = Number(t.dataset.i);
    const badge = t.querySelector('.scanbadge') ? 'OCR' : (t.querySelector('.blankbadge') ? 'Empty' : 'none');
    return { i, badge, title: (t.querySelector('.blankbadge') || t.querySelector('.scanbadge') || {}).title || '' };
  });
`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-ocrbadge-fixture-'));
const fixture = path.join(tmp, 'mixed-pages.pdf');
await makeFixture(fixture);

const { child, call } = await boot(fixture);
try {
  let state = null;
  for (let i = 0; i < 120; i++) {
    state = await call(CLASSIFY);
    if (state) break;
    await sleep(250);
  }
  check('the three-page fixture opens', !!state && state.pages === 3, JSON.stringify(state));
  if (!state) throw new Error('document never opened');

  check('a page with text is not scanned', state.scanned.includes(0) === false, `scanned=${JSON.stringify(state.scanned)}`);
  check('an empty page is not offered to OCR', state.scanned.includes(1) === false, `scanned=${JSON.stringify(state.scanned)}`);
  check('an empty page is recorded as empty', state.blank.includes(1) === true, `blank=${JSON.stringify(state.blank)}`);
  check('an image page with no text is still an OCR candidate', state.scanned.includes(2) === true, `scanned=${JSON.stringify(state.scanned)}`);
  check('an image page is not recorded as empty', state.blank.includes(2) === false, `blank=${JSON.stringify(state.blank)}`);

  const badges = await call(BADGES);
  const byIndex = Object.fromEntries((badges || []).map((b) => [b.i, b]));
  check('the text page carries no OCR badge', byIndex[0]?.badge === 'none', JSON.stringify(byIndex[0] || null));
  check('the empty page is badged "Empty", not "OCR"', byIndex[1]?.badge === 'Empty', JSON.stringify(byIndex[1] || null));
  check('the empty-page badge explains itself', /nothing for OCR/i.test(byIndex[1]?.title || ''),
    byIndex[1]?.title || '(no title)');
  check('the image page is badged "OCR"', byIndex[2]?.badge === 'OCR', JSON.stringify(byIndex[2] || null));
} finally {
  try { child.kill(); } catch { /* already gone */ }
  await sleep(800);
  if (!child.killed) { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
}

const failed = results.filter((r) => !r.ok);
console.log(`OCR_BADGE_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('OCR_BADGE_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
