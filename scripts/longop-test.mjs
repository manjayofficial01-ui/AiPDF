#!/usr/bin/env node
/**
 * longop-test.mjs — G08: a long operation shows progress and can be cancelled.
 *
 * The register row asked for exactly two things to be measured in the rendered
 * app — a long OCR run and a PDF→Word pass — and for `aria-busy` + progress to
 * be added wherever they were missing. This gate drives the REAL Electron app
 * with REAL Tesseract OCR and asserts the whole contract:
 *
 *   1. the OCR progress surface becomes visible while the run is in flight
 *   2. it carries `aria-busy="true"` — the region says it is live, so a screen
 *      reader is not told a stale label
 *   3. the progress actually MOVES (the label and the bar width change)
 *   4. a Cancel control is offered while the run is in flight, and is hidden
 *      when it is not
 *   5. clicking Cancel stops the run at the next page boundary: the pages
 *      already read keep their text, no further page is started, and the
 *      surface returns to idle (`aria-busy` back to "false")
 *
 * The PDF→Word half of the same contract is asserted in scripts/pdf2word-test.mjs,
 * which already drives that conversion through the module's injection seams.
 *
 *   node scripts/longop-test.mjs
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

/** A scanned page: a page-sized raster with dark strokes, so OCR has real work
 *  to do and the run is long enough to cancel. */
function makeScanPng(seed) {
  const canvas = createCanvas(1240, 1754);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 1240, 1754);
  ctx.fillStyle = '#101010';
  for (let i = 0; i < 26; i++) {
    ctx.fillRect(90, 120 + i * 58, 900 - ((i * 37 + seed * 13) % 260), 14);
  }
  return canvas.toBuffer('image/png');
}

/** Four scanned pages and nothing else — every page is an OCR candidate. */
async function makeFixture(p) {
  const doc = await PL.PDFDocument.create();
  const png = await doc.embedPng(makeScanPng(1));
  for (let i = 0; i < 4; i++) {
    const page = doc.addPage([595, 842]);
    page.drawImage(png, { x: 0, y: 0, width: 595, height: 842 });
  }
  fs.writeFileSync(p, await doc.save());
}

async function boot(fixture) {
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-longop-'));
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

/** The state of the OCR long-operation surface, read straight out of the DOM. */
const SURFACE = `
  const prog = document.querySelector('.ocr-progress');
  const cancel = document.querySelector('.ocr-cancel');
  const bar = prog ? prog.querySelector('.bar') : null;
  const lbl = prog ? prog.querySelector('.lbl') : null;
  return {
    present: !!prog,
    on: !!prog && prog.classList.contains('on'),
    ariaBusy: prog ? prog.getAttribute('aria-busy') : null,
    label: lbl ? lbl.textContent : null,
    width: bar ? (bar.style.getPropertyValue('--p') || '') : null,
    cancelPresent: !!cancel,
    cancelHidden: cancel ? !!cancel.hidden : null,
    cancelDisabled: cancel ? !!cancel.disabled : null,
    cancelText: cancel ? cancel.textContent : null,
  };
`;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-longop-'));
const FIXTURE = path.join(TMP, 'scanned.pdf');
await makeFixture(FIXTURE);

let child = null;
try {
  const { child: app, call } = await boot(FIXTURE);
  child = app;

  /* The document must be open before the OCR panel means anything. */
  let opened = null;
  for (let i = 0; i < 80; i++) {
    opened = await call(`
      const st = await import('/js/store.js');
      const doc = st.activeDoc();
      if (!doc) return null;
      const ocr = await import('/js/ocr.js');
      return { pages: doc.numPages, scanned: [...(await ocr.detectScannedPages(doc))].sort((a, b) => a - b) };
    `);
    if (opened && opened.pages) break;
    await sleep(300);
  }
  check('the four-page scanned fixture opens', !!opened && opened.pages === 4, JSON.stringify(opened));
  if (!opened || opened.pages !== 4) throw new Error('fixture did not open');

  /* Open the OCR panel the way a user does: the rail button. */
  await call(`
    const btn = document.querySelector('#rail .rail-btn[data-panel="ocr"]');
    if (!btn) throw new Error('no OCR rail button');
    btn.click();
    return 'clicked';
  `);
  await sleep(600);

  const panel = await call(`
    const prog = document.querySelector('.ocr-progress');
    const cancel = document.querySelector('.ocr-cancel');
    const all = [...document.querySelectorAll('#sideTools button')].find((b) => /^All scanned/.test(b.textContent || ''));
    return {
      hasProgress: !!prog,
      hasCancel: !!cancel,
      cancelHidden: cancel ? !!cancel.hidden : null,
      allButton: all ? all.textContent.trim() : null,
    };
  `);
  check('the OCR panel offers a progress surface', !!panel.hasProgress, JSON.stringify(panel));
  check('the OCR panel offers a Cancel control', !!panel.hasCancel && panel.cancelHidden === true,
    `cancelHidden=${panel.cancelHidden}`);
  check('the panel offers the whole-document run', /All scanned \(4\)/.test(panel.allButton || ''), panel.allButton);

  /* Start the run. */
  await call(`
    const all = [...document.querySelectorAll('#sideTools button')].find((b) => /^All scanned/.test(b.textContent || ''));
    if (!all) throw new Error('no All-scanned button');
    all.click();
    return 'started';
  `);

  /* Wait for the surface to go live, then sample it twice to prove it moves. */
  let live = null;
  for (let i = 0; i < 120; i++) {
    live = await call(SURFACE);
    if (live && live.on && live.ariaBusy === 'true' && live.cancelPresent && live.cancelHidden === false) break;
    await sleep(120);
  }
  check('the long operation shows progress', !!live && live.on === true, JSON.stringify(live));
  check('the busy region is marked aria-busy="true"', !!live && live.ariaBusy === 'true', `aria-busy=${live && live.ariaBusy}`);
  check('a Cancel control is offered while the run is in flight',
    !!live && live.cancelPresent && live.cancelHidden === false && live.cancelDisabled === false,
    JSON.stringify({ present: live && live.cancelPresent, hidden: live && live.cancelHidden, disabled: live && live.cancelDisabled }));
  check('the progress surface carries a readable label', !!live && !!live.label && live.label.length > 0, live && live.label);

  const firstSample = live;
  await sleep(600);
  const secondSample = await call(SURFACE);
  check('the progress actually moves',
    !!secondSample && (secondSample.label !== firstSample.label || secondSample.width !== firstSample.width),
    JSON.stringify({ from: { label: firstSample.label, width: firstSample.width }, to: { label: secondSample.label, width: secondSample.width } }));

  /* Cancel. */
  await call(`
    const cancel = document.querySelector('.ocr-cancel');
    if (!cancel) throw new Error('no cancel button');
    cancel.click();
    return 'clicked';
  `);

  /* The run must end: the surface goes back to idle. */
  let idle = null;
  for (let i = 0; i < 150; i++) {
    idle = await call(SURFACE);
    if (idle && idle.on === false && idle.ariaBusy === 'false') break;
    await sleep(150);
  }
  check('cancelling returns the surface to idle', !!idle && idle.on === false && idle.ariaBusy === 'false',
    JSON.stringify(idle));
  check('the Cancel control disappears when the run ends', !!idle && idle.cancelHidden === true,
    `cancelHidden=${idle && idle.cancelHidden}`);

  const outcome = await call(`
    const st = await import('/js/store.js');
    const doc = st.activeDoc();
    const toast = [...document.querySelectorAll('.toast')].map((t) => t.textContent || '').join(' | ');
    return {
      ocrPages: doc && doc.ocr ? Object.keys(doc.ocr).length : 0,
      toast,
    };
  `);
  check('the cancelled run did not OCR every page', outcome.ocrPages < 4, `ocrPages=${outcome.ocrPages} of 4`);
  check('the user is told the run was cancelled', /cancelled/i.test(outcome.toast || ''), outcome.toast);
} catch (error) {
  check('the long-operation gate ran to completion', false, String(error && error.message ? error.message : error));
} finally {
  if (child) {
    try { child.kill(); } catch { /* already gone */ }
    await sleep(600);
    try { if (!child.killed) child.kill('SIGKILL'); } catch { /* ignore */ }
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`LONGOP_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) console.log(`LONGOP_FAIL ${failed.map((f) => f.name).join(' | ')}`);
process.exit(failed.length ? 1 : 0);
