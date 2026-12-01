#!/usr/bin/env node
/**
 * Save-truth gate: the app may not report "Saved" for a file that does not
 * contain the edit it just showed.
 *
 * Round-2 review (docs/AiPDF-Editor-Review.pdf) rejected v2.27.1 because a
 * Direct Editor replacement appeared on screen and the exported checkpoint still
 * held the original words. These checks drive the real app over CDP and read the
 * written file with pdf.js — the same extractor the reviewer's pypdf/Poppler
 * check stands in for.
 *
 *   1. Trial A  — edit + rotate + save lands both changes in the file.
 *   2. Idempotency — saving twice must not rotate twice or duplicate the text.
 *   3. Gate — an edit that cannot be drawn is reported and blocks the save.
 *
 *   node scripts/save-truth-test.mjs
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
  const p1 = doc.addPage([595, 842]);
  p1.drawText('Quarterly Budget Report', { x: 60, y: 760, size: 18, font: bold });
  p1.drawText('Amount approved: USD 4,200', { x: 60, y: 700, size: 12, font });
  p1.drawText('This amount is final and binding.', { x: 60, y: 680, size: 12, font });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('Schedule', { x: 60, y: 760, size: 18, font: bold });
  p2.drawText('The deadline is 18 December 2026.', { x: 60, y: 700, size: 12, font });
  fs.writeFileSync(p, await doc.save());
}

async function extract(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const bytes = fs.readFileSync(file);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
  const texts = [];
  const rotations = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    texts.push((await page.getTextContent()).items.map((x) => x.str || '').join('\n'));
    rotations.push(page.rotate || 0);
  }
  await pdf.destroy?.();
  return { texts, rotations };
}

async function boot(fixture) {
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-savetruth-'));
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

const BOOT = `
  const st = await import('./js/store.js');
  const doc = st.activeDoc();
  return doc ? { pages: doc.numPages, name: doc.name } : null;
`;

const EDIT = `
  const st = await import('./js/store.js');
  const tb = await import('./js/textblocks.js');
  const te = await import('./js/textedit.js');
  const doc = st.activeDoc();
  const blocks = await te.editableBlocks(ARGS.page, doc);
  const texts = blocks.map((b) => String(tb.blockText(doc, ARGS.page, b)));
  const idx = texts.findIndex((t) => t.includes(ARGS.find));
  if (idx < 0) return { ok: false, texts };
  const opened = te.openDirectEditor(ARGS.page, idx);
  let ta = null;
  for (let t = 0; t < 60 && !ta; t++) { await new Promise((r) => setTimeout(r, 100)); ta = document.querySelector('.de-ask-text'); }
  if (ta) {
    ta.value = ARGS.replace;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const b = [...document.querySelectorAll('.modal button')].find((x) => x.textContent.trim() === 'Edit');
    if (b) b.click();
  }
  await opened.catch(() => {});
  for (let t = 0; t < 80 && !document.querySelector('.direct-editor-surface'); t++) await new Promise((r) => setTimeout(r, 100));
  const surface = document.querySelector('.direct-editor-surface');
  if (!surface) return { ok: false, err: 'no surface' };
  surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  for (let t = 0; t < 80; t++) { await new Promise((r) => setTimeout(r, 100)); if (!document.querySelector('.direct-editor-surface')) break; }
  return { ok: true, edits: (st.activeDoc().textEdits || []).map((e) => e.text) };
`;

const ROTATE = `
  const st = await import('./js/store.js');
  const pg = await import('./js/pages.js');
  await pg.rotatePages([1], 90);
  return { rotate: { ...st.activeDoc().pageRotate } };
`;

/** Save and answer any dialog: ARGS.choice decides which button wins. */
const SAVE = `
  const app = await import('./js/app.js');
  // A toast from an earlier save lingers ~2s; clear it so the assertion below
  // reads THIS save's outcome and not the previous one.
  for (const n of document.querySelectorAll('.toast')) n.remove();
  let settled = false;
  const p = app.saveDoc().then(
    (v) => { settled = true; return v; },
    (e) => { settled = true; throw e; },
  );
  const seen = [];
  for (let t = 0; t < 300 && !settled; t++) {
    await new Promise((r) => setTimeout(r, 100));
    const btns = [...document.querySelectorAll('.modal button')];
    if (!btns.length) continue;
    const labels = btns.map((b) => b.textContent.trim());
    const wanted = ARGS.choice === 'proceed'
      ? labels.find((l) => /Continue to save|Save anyway|^Continue$/i.test(l))
      : (seen.length ? null : labels.find((l) => /Cancel save/i.test(l)));
    if (!wanted) continue;
    seen.push(wanted);
    btns.find((b) => b.textContent.trim() === wanted).click();
  }
  const ok = await p.catch((e) => ({ err: String(e && e.message || e) }));
  const toast = document.querySelector('.toast')?.textContent || null;
  const doc = (await import('./js/store.js')).activeDoc();
  return { ok, seen, toast, dirty: !!doc.dirty, rotate: { ...doc.pageRotate }, edits: (doc.textEdits || []).length };
`;

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-savetruth-fix-'));
  const fixture = path.join(tmp, 'budget.pdf');
  await makeFixture(fixture);
  const { child, call, profile } = await boot(fixture);
  try {
    let ready = null;
    for (let i = 0; i < 80; i++) {
      await sleep(400);
      ready = await call(BOOT).catch(() => null);
      if (ready) break;
    }
    check('fixture opens', !!ready && ready.pages === 2, JSON.stringify(ready));

    const edit = await call(EDIT, { page: 0, find: 'USD 4,200', replace: 'USD 4,250' });
    check('edit commits into the model', !!edit.ok, JSON.stringify(edit).slice(0, 200));
    const rot = await call(ROTATE);
    check('page 2 rotation queued', rot.rotate['1'] === 90, JSON.stringify(rot));

    const first = await call(SAVE, { choice: 'proceed' });
    check('first save completes', first.ok === true, JSON.stringify(first).slice(0, 300));
    let saved = await extract(fixture);
    check('SAVED file contains the replacement', saved.texts.join('|').includes('USD 4,250'), saved.texts.join('|').slice(0, 160));
    check('SAVED file no longer contains the original', !saved.texts.join('|').includes('USD 4,200'));
    check('SAVED file carries the 90° rotation', saved.rotations[1] === 90, JSON.stringify(saved.rotations));
    check('save left no pending model state', first.rotate && Object.keys(first.rotate).length === 0 && first.edits === 0,
      JSON.stringify({ rotate: first.rotate, edits: first.edits }));

    const second = await call(SAVE, { choice: 'proceed' });
    check('second save completes', second.ok === true, JSON.stringify(second).slice(0, 300));
    saved = await extract(fixture);
    const occurrences = (saved.texts.join('|').match(/USD 4,250/g) || []).length;
    check('second save does not duplicate the replacement', occurrences === 1, `count=${occurrences}`);
    check('second save does not rotate again', saved.rotations[1] === 90, JSON.stringify(saved.rotations));

    // A replacement that cannot be drawn: a block edit with no vertical room.
    const broken = await call(`
      const st = await import('./js/store.js');
      const te = await import('./js/textedit.js');
      const tb = await import('./js/textblocks.js');
      const doc = st.activeDoc();
      const blocks = await te.editableBlocks(1, doc);
      const texts = blocks.map((b) => String(tb.blockText(doc, 1, b)));
      const idx = texts.findIndex((t) => t.includes('Please confirm') || t.includes('deadline'));
      if (idx < 0) return { ok: false, texts };
      const opened = te.openDirectEditor(1, idx);
      let ta = null;
      for (let t = 0; t < 60 && !ta; t++) { await new Promise((r) => setTimeout(r, 100)); ta = document.querySelector('.de-ask-text'); }
      if (ta) {
        ta.value = 'The deadline is 19 December 2026.';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        const b = [...document.querySelectorAll('.modal button')].find((x) => x.textContent.trim() === 'Edit');
        if (b) b.click();
      }
      await opened.catch(() => {});
      for (let t = 0; t < 80 && !document.querySelector('.direct-editor-surface'); t++) await new Promise((r) => setTimeout(r, 100));
      const surface = document.querySelector('.direct-editor-surface');
      if (!surface) return { ok: false, err: 'no surface' };
      surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      for (let t = 0; t < 80; t++) { await new Promise((r) => setTimeout(r, 100)); if (!document.querySelector('.direct-editor-surface')) break; }
      const e = (st.activeDoc().textEdits || []).at(-1);
      // Squeeze the box so nothing fits: the writer cannot place a line.
      e.maxHeight = 1;
      e.lineHeight = 40;
      return { ok: true, text: e.text, maxHeight: e.maxHeight };
    `);
    check('unwritable edit prepared', !!broken.ok, JSON.stringify(broken).slice(0, 200));

    const blocked = await call(SAVE, { choice: 'cancel' });
    check('save reports a blocking problem instead of "Saved"',
      blocked.ok === false && (blocked.seen || []).includes('Cancel save'),
      JSON.stringify(blocked).slice(0, 400));
    check('no "Saved" toast after a blocked save', !/^Saved/.test(String(blocked.toast || '')), String(blocked.toast));
    const afterBlock = await extract(fixture);
    check('blocked save left the file untouched', !afterBlock.texts.join('|').includes('19 December 2026'),
      afterBlock.texts.join('|').slice(0, 160));

    // "Save anyway" is the explicit override: it must write, and say so.
    const override = await call(SAVE, { choice: 'proceed' });
    check('explicit override saves after the warning', override.ok === true && /^Saved/.test(String(override.toast || '')),
      JSON.stringify(override).slice(0, 300));
  } finally {
    try { child.kill(); } catch { /* gone */ }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* locked */ }
  }
}

try {
  await run();
} catch (e) {
  console.log('SAVE_TRUTH_ERROR', String(e && e.message || e).slice(0, 1200));
  results.push({ name: 'harness', ok: false });
}
const fails = results.filter((r) => !r.ok).length;
console.log(`\nSAVE_TRUTH_RESULT pass=${results.length - fails} fail=${fails}`);
process.exit(fails ? 1 : 0);
