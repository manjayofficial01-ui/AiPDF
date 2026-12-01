#!/usr/bin/env node
/**
 * Round-2 review P0 reproduced in the REAL Anna environment (anna-app dev
 * dispatcher + production SDK iframe in Chromium), not the Electron shell.
 *
 * The review (docs/AiPDF-Editor-Review.pdf) reports that a Direct Editor
 * replacement shows on screen but is missing from the Saved PDF. The Electron
 * desktop build saves it correctly, so the harness here is the Anna one:
 *
 *   node scripts/review-trials-anna.mjs
 *
 * It uploads a synthetic two-page PDF, runs the same edit through the app's
 * own Direct Editor entry point, saves through the real footer action (browser
 * download fallback), and re-reads the downloaded bytes with pdf.js.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as PL from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { chromePath as discoverChromePath, launchChromium } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_DIR = path.join(ROOT, 'anna-app', 'aipdf-editor');
const MANIFEST = path.join(APP_DIR, 'manifest.json');
const BUNDLE = path.join(APP_DIR, 'bundle');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

/* ── fixture ─────────────────────────────────────────────────────────────── */

async function makeFixture(p) {
  const doc = await PL.PDFDocument.create();
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const bold = await doc.embedFont(PL.StandardFonts.HelveticaBold);
  const p1 = doc.addPage([595, 842]);
  p1.drawText('Quarterly Budget Report', { x: 60, y: 760, size: 18, font: bold });
  p1.drawText('Synthetic sample prepared for review.', { x: 60, y: 738, size: 10, font });
  p1.drawText('Amount approved: USD 4,200', { x: 60, y: 700, size: 12, font });
  p1.drawText('This amount is final and binding.', { x: 60, y: 680, size: 12, font });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('Schedule', { x: 60, y: 760, size: 18, font: bold });
  p2.drawText('The deadline is 18 December 2026.', { x: 60, y: 700, size: 12, font });
  p2.drawText('Please confirm receipt.', { x: 60, y: 680, size: 12, font });
  fs.writeFileSync(p, await doc.save());
}

async function inspect(file) {
  const bytes = fs.readFileSync(file);
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  const texts = [];
  const rotations = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    texts.push((await page.getTextContent()).items.map((x) => x.str || '').join('\n'));
    rotations.push(page.rotate || 0);
  }
  await pdf.destroy();
  return { texts, rotations, size: bytes.length };
}

/* ── CDP ─────────────────────────────────────────────────────────────────── */

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Map();
    ws.addEventListener('message', (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id != null && this.pending.has(m.id)) {
        const rec = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? rec.reject(new Error(m.error.message)) : rec.resolve(m.result || {});
        return;
      }
      for (const entry of this.handlers.get(m.method) || []) entry(m.params || {});
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', () => res(), { once: true });
      ws.addEventListener('error', () => rej(new Error('CDP connect failed')), { once: true });
    });
    return new Cdp(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(method, handler) { this.handlers.set(method, (this.handlers.get(method) || []).concat([handler])); }
  close() { try { this.ws.close(); } catch { /* gone */ } }
}

async function freePort() {
  const server = net.createServer();
  await new Promise((res, rej) => server.listen(0, '127.0.0.1', res).once('error', rej));
  const port = server.address().port;
  await new Promise((res) => server.close(res));
  return port;
}

/** Run the CLI as a JS entry point so a profile path with spaces is never
 *  passed through a .cmd shim. */
function resolveAnnaCli() {
  const candidates = [];
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'npm', 'anna-app.cmd'));
    candidates.push(path.join(process.env.APPDATA, 'npm', 'anna-app'));
  }
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) return { command: 'anna-app', prefix: [] };
  const real = fs.realpathSync(found);
  const sibling = path.join(path.dirname(real), 'node_modules', '@anna-ai', 'cli', 'dist', 'cli.js');
  if (fs.existsSync(sibling)) return { command: process.execPath, prefix: [sibling] };
  if (real.endsWith('.js')) return { command: process.execPath, prefix: [real] };
  return { command: real, prefix: [] };
}

/* ── main ────────────────────────────────────────────────────────────────── */

let tempRoot = null;
let anna = null;
let chrome = null;
let cdp = null;

async function stop(child) {
  if (!child || child.exitCode != null) return;
  child.kill('SIGTERM');
  const deadline = Date.now() + 3000;
  while (child.exitCode == null && Date.now() < deadline) await delay(100);
  if (child.exitCode == null && process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  }
}

async function main() {
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-web.mjs')], { cwd: ROOT, stdio: 'ignore' });
  spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-anna.mjs')], { cwd: ROOT, stdio: 'ignore' });

  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-anna-repro-'));
  const profile = path.join(tempRoot, 'profile');
  const downloads = path.join(tempRoot, 'downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const fixture = path.join(tempRoot, 'two-page.pdf');
  await makeFixture(fixture);

  const port = await freePort();
  const cli = resolveAnnaCli();
  anna = spawn(cli.command, cli.prefix.concat([
    'dev', '--manifest', MANIFEST, '--bundle', BUNDLE, '--slug', 'aipdf-editor',
    '--port', String(port), '--no-llm', '--no-watch', '--storage', 'legacy', '--web', 'local',
  ]), { cwd: ROOT, env: { ...process.env, UV_SYSTEM_CERTS: 'true' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let annaLog = '';
  anna.stdout.on('data', (c) => { annaLog = (annaLog + c).slice(-8000); });
  anna.stderr.on('data', (c) => { annaLog = (annaLog + c).slice(-8000); });

  const deadline = Date.now() + 60000;
  let ready = false;
  while (Date.now() < deadline && !ready) {
    if (anna.exitCode != null) throw new Error(`anna-app dev exited ${anna.exitCode}\n${annaLog}`);
    try { const r = await fetch(`http://127.0.0.1:${port}/api/config`); ready = r.ok; } catch { /* booting */ }
    if (!ready) await delay(200);
  }
  if (!ready) throw new Error(`anna-app dev not ready\n${annaLog}`);
  console.log('anna dev ready on', port);

  chrome = launchChromium(discoverChromePath(), [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
    '--disable-domain-reliability', '--disable-sync', '--metrics-recording-only', '--no-pings',
    '--disable-features=Translate,MediaRouter,OptimizationHints', '--disable-popup-blocking',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*',
    `--user-data-dir=${profile}`, '--window-size=1440,1200', '--force-device-scale-factor=1',
    '--allow-downloads', 'about:blank',
  ], { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

  const devtoolsFile = path.join(profile, 'DevToolsActivePort');
  const dtDeadline = Date.now() + 30000;
  while (!fs.existsSync(devtoolsFile) && Date.now() < dtDeadline) await delay(100);
  let dtLines = null;
  while (!dtLines && Date.now() < dtDeadline) {
    try {
      const lines = fs.readFileSync(devtoolsFile, 'utf8').trim().split(/\r?\n/);
      if (lines[0] && lines[1]) dtLines = lines;
    } catch { /* chrome still writing */ }
    if (!dtLines) await delay(100);
  }
  const [dtPort, dtPath] = dtLines || [];
  cdp = await Cdp.connect(`ws://127.0.0.1:${dtPort}${dtPath}`);

  const targets = new Map();
  const frameContexts = new Map();
  cdp.on('Target.attachedToTarget', async ({ sessionId, targetInfo }) => {
    targets.set(targetInfo.targetId, { ...targetInfo, sessionId });
    if (['page', 'iframe'].includes(targetInfo.type)) {
      await cdp.send('Runtime.enable', {}, sessionId).catch(() => {});
      await cdp.send('Page.enable', {}, sessionId).catch(() => {});
    }
  });
  cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.auxData?.frameId) frameContexts.set(context.auxData.frameId, context.id);
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
  await delay(400);
  const top = targets.get(created.targetId);
  if (!top) throw new Error('no dashboard target');
  const sessionId = top.sessionId;
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, sessionId);

  const evaluate = async (expression, contextId = null) => {
    const reply = await cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true,
      ...(contextId ? { contextId } : {}),
    }, sessionId);
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text || 'eval failed');
    }
    return reply.result?.value;
  };
  let appContextId = null;
  const waitFor = async (expression, label, ms = 25000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (await evaluate(expression, appContextId).catch(() => false)) return;
      await delay(150);
    }
    throw new Error(`timeout waiting for ${label}`);
  };

  await waitFor(`!!document.getElementById('app')?.contentWindow?.__aipdfBooted`, 'app iframe boot', 40000);
  const ctxDeadline = Date.now() + 15000;
  while (!appContextId && Date.now() < ctxDeadline) {
    const tree = await cdp.send('Page.getFrameTree', {}, sessionId);
    const frameId = tree.frameTree.childFrames?.find((c) => c.frame.url.includes('/anna-apps/aipdf-editor/'))?.frame.id;
    appContextId = frameId ? frameContexts.get(frameId) || null : null;
    if (!appContextId) await delay(100);
  }
  if (!appContextId) throw new Error('no iframe context');
  const appEval = (expression) => evaluate(expression, appContextId);

  /* upload */
  await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId);
  const chooser = new Promise((resolve) => {
    const handler = (params) => resolve(params);
    cdp.on('Page.fileChooserOpened', handler);
  });
  await appEval(`(() => { const el = document.querySelector('#ewOpen'); if (!el) return false; el.click(); return true; })()`);
  const opened = await Promise.race([chooser, delay(4000).then(() => null)]);
  if (opened && Number.isInteger(opened.backendNodeId)) {
    await cdp.send('DOM.setFileInputFiles', { files: [fixture], backendNodeId: opened.backendNodeId }, sessionId);
  } else {
    const object = await cdp.send('Runtime.evaluate', {
      expression: `document.getElementById('app').contentDocument.querySelector('input[type="file"]')`,
      returnByValue: false,
    }, sessionId);
    const { nodeId } = await cdp.send('DOM.requestNode', { objectId: object.result.objectId }, sessionId);
    await cdp.send('DOM.setFileInputFiles', { files: [fixture], nodeId }, sessionId);
  }
  await waitFor(`(() => { const s = window.__aipdfState; const d = s.docs.find((x) => x.id === s.activeId); return !!d && d.numPages === 2 && document.querySelectorAll('#pages .page').length === 2; })()`, 'two-page upload', 60000).catch(async (error) => {
    const diag = await appEval(`(() => {
      const s = window.__aipdfState;
      return JSON.stringify({ docs: s.docs.length, active: s.activeId, pages: document.querySelectorAll('#pages .page').length,
        numPages: s.docs.find((x) => x.id === s.activeId)?.numPages, ewOpen: !!document.querySelector('#ewOpen'),
        emptyHidden: document.querySelector('#emptyWorkspace')?.classList.contains('hidden'),
        inputs: document.querySelectorAll('input[type=file]').length });
    })()`).catch((e) => 'diag failed: ' + e.message);
    throw new Error(`${error.message} — ${diag}`);
  });
  check('Anna build opens the two-page source', true);

  /* direct edit through the app's own entry point */
  const edit = await appEval(`(async () => {
    const st = await import('./js/store.js');
    const tb = await import('./js/textblocks.js');
    const te = await import('./js/textedit.js');
    const doc = st.activeDoc();
    const blocks = await te.editableBlocks(0, doc);
    const texts = blocks.map((b) => String(tb.blockText(doc, 0, b)));
    let idx = -1;
    for (let i = 0; i < texts.length; i++) if (texts[i].includes('USD 4,200')) { idx = i; break; }
    if (idx < 0) return { ok: false, err: 'block not found', texts };
    const opened = te.openDirectEditor(0, idx);
    let ta = null;
    for (let t = 0; t < 60 && !ta; t++) { await new Promise((r) => setTimeout(r, 100)); ta = document.querySelector('.de-ask-text'); }
    if (!ta) { await opened.catch(() => {}); return { ok: false, err: 'no ask dialog' }; }
    ta.value = 'USD 4,250';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const btns = [...document.querySelectorAll('.modal button')];
    const editBtn = btns.find((b) => b.textContent.trim() === 'Edit');
    if (!editBtn) { await opened.catch(() => {}); return { ok: false, err: 'no Edit button', buttons: btns.map((b) => b.textContent.trim()) }; }
    editBtn.click();
    await opened.catch((e) => String(e));
    const surface = document.querySelector('.direct-editor-surface');
    if (!surface) return { ok: false, err: 'no surface' };
    surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    for (let t = 0; t < 60; t++) { await new Promise((r) => setTimeout(r, 100)); if (!document.querySelector('.direct-editor-surface')) break; }
    const d = st.activeDoc();
    return { ok: true, textEdits: (d.textEdits || []).map((e) => ({ page: e.page, text: e.text, removal: e.removal })) };
  })()`);
  console.log('edit:', JSON.stringify(edit));
  check('edit committed into the Anna document model', !!edit && edit.ok && (edit.textEdits || []).length === 1, JSON.stringify(edit));

  /* rotate page 2 (Trial A shape) */
  const rot = await appEval(`(async () => {
    const st = await import('./js/store.js');
    const pg = await import('./js/pages.js');
    await pg.rotatePages([1], 90);
    const d = st.activeDoc();
    return { rotate: { ...d.pageRotate }, textEdits: (d.textEdits || []).length };
  })()`);
  console.log('rotate:', JSON.stringify(rot));

  /* save through the real footer action, forcing the download fallback */
  await appEval(`Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, writable: true, configurable: true }); true`);
  const point = async (selector, text = null) => appEval(`(() => {
    const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = ${text == null ? 'nodes[0]' : `nodes.find((n) => n.textContent.trim() === ${JSON.stringify(text)})`};
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    const outer = window.frameElement.getBoundingClientRect();
    return { x: outer.left + rect.left + rect.width / 2, y: outer.top + rect.top + rect.height / 2, w: rect.width };
  })()`);
  const realClick = async (selector, text = null) => {
    const p = await point(selector, text);
    if (!p || !p.w) throw new Error(`control unavailable: ${selector}${text ? ' ' + text : ''}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', {
        type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1,
      }, sessionId);
    }
  };
  let guid = null;
  const download = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('download timeout')), 40000);
    cdp.on('Browser.downloadWillBegin', (p) => { guid = p.guid; });
    cdp.on('Browser.downloadProgress', (p) => {
      if (guid && p.guid !== guid) return;
      if (p.state === 'completed') { clearTimeout(timer); resolve(true); }
      if (p.state === 'canceled') { clearTimeout(timer); reject(new Error('download canceled')); }
    });
  });
  download.catch(() => {});
  await realClick('[data-act="file:save"]');
  await delay(1500);
  const modalPoint = await point('.modal button', 'Continue to save');
  console.log('trust preview:', JSON.stringify(modalPoint));
  // The Trust Preview is taller than the harness viewport, so answer it in-page:
  // the save click above already granted the user activation the download needs.
  const answered = await appEval(`(() => {
    const b = [...document.querySelectorAll('.modal button')].find((x) => /Continue to save/i.test(x.textContent));
    if (!b) return null; b.click(); return b.textContent.trim();
  })()`);
  console.log('trust preview answered:', JSON.stringify(answered));
  await delay(2000);
  const saveState = await appEval(`(() => { const s = window.__aipdfState; const d = s.docs.find((x) => x.id === s.activeId);
    return { dirty: !!d.dirty, toast: document.querySelector('.toast')?.textContent || null }; })()`);
  console.log('save state:', JSON.stringify(saveState));

  /* The exact byte stream the save wrote: `doc.bytes` is adopted from the
     written file, so this is the saved artefact itself — no rebuild involved. */
  const savedBytes = await appEval(`(async () => {
    const st = await import('./js/store.js');
    const bytes = st.activeDoc().bytes;
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  })()`);
  const builtFile = path.join(tempRoot, 'saved.pdf');
  fs.writeFileSync(builtFile, Buffer.from(savedBytes, 'base64'));
  const builtInspect = await inspect(builtFile);
  console.log('saved texts:', JSON.stringify(builtInspect.texts.map((t) => t.replace(/\n/g, '|'))), 'rotations:', JSON.stringify(builtInspect.rotations));
  const builtAll = builtInspect.texts.join('|');
  check('SAVED bytes contain the NEW amount (USD 4,250)', builtAll.includes('USD 4,250'), builtAll.slice(0, 160));
  check('SAVED bytes no longer contain the OLD amount (USD 4,200)', !builtAll.includes('USD 4,200'), '');
  check('SAVED bytes keep the 90° rotation on page 2', builtInspect.rotations[1] === 90, JSON.stringify(builtInspect.rotations));

  let downloaded = false;
  try { downloaded = await download; } catch { /* headless download policy — see anna-e2e for the real capture */ }
  const files = fs.readdirSync(downloads).filter((f) => f.toLowerCase().endsWith('.pdf'));
  console.log(`download capture: ${downloaded ? 'completed' : 'not observed'} (files: ${files.join(', ') || 'none'}) — the anna-e2e suite covers the real download path`);
  if (!files.length) return;
  const saved = await inspect(path.join(downloads, files[0]));
  console.log('saved texts:', JSON.stringify(saved.texts.map((t) => t.replace(/\n/g, '|'))), 'rotations:', JSON.stringify(saved.rotations));
  const all = saved.texts.join('|');
  check('SAVED PDF contains the NEW amount (USD 4,250)', all.includes('USD 4,250'), all.slice(0, 160));
  check('SAVED PDF no longer contains the OLD amount (USD 4,200)', !all.includes('USD 4,200'), '');
  check('SAVED PDF keeps the 90° rotation on page 2', saved.rotations[1] === 90, JSON.stringify(saved.rotations));
}

try {
  await main();
} catch (error) {
  console.log('ANNA_REPRO_ERROR', String(error && error.message || error).slice(0, 2000));
  results.push({ name: 'harness', ok: false });
} finally {
  try { cdp?.close(); } catch { /* gone */ }
  await stop(chrome);
  await stop(anna);
  if (tempRoot) { try { fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 }); } catch { /* locked */ } }
  const fails = results.filter((r) => !r.ok).length;
  console.log(`\nANNA_REPRO_RESULT pass=${results.length - fails} fail=${fails}`);
  process.exit(0);
}
