#!/usr/bin/env node
/* Edit object clipboard: copy/cut the NATIVE image object, paste it into any
 * layer without rasterising it, then move the pasted object with the Select
 * tool exactly like a normal shape.
 *
 *   node scripts/image-clipboard-test.mjs
 */
import { launchElectron, freePort } from './lib/electron-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, '.smoke', 'image-clipboard-fixture.pdf');
{
  const { PDFDocument } = require('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const img = await doc.embedPng(fs.readFileSync(path.join(ROOT, 'assets', 'icon.png')));
  page.drawImage(img, { x: 40, y: 180, width: 120, height: 90 });
  fs.writeFileSync(FIXTURE, await doc.save());
}
const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-imgclip-'));
const PORT = await freePort();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', FIXTURE, `--remote-debugging-port=${PORT}`, `--user-data-dir=${UD}`], { cwd: ROOT, env });
child.stderr.on('data', () => {}); child.stdout.on('data', () => {});
setTimeout(() => { console.log('TIMEOUT'); try { child.kill(); } catch { /* gone */ } process.exit(2); }, 240000).unref?.();

const target = await (async () => {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const t = (await r.json()).find((x) => x.type === 'page' && x.url.includes('index.html'));
      if (t) return t;
    } catch { /* not up */ }
    await sleep(400);
  }
  return null;
})();
if (!target) { console.log('FAIL no target'); child.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0; const pending = new Map(); const errs = [];
const send = (method, params) => new Promise((res, rej) => {
  const id = ++mid; pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails?.exception?.description || '').slice(0, 220));
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push((m.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 220));
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
});
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
async function ev(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (!r || r.exceptionDetails) { console.log('EV_EXC', JSON.stringify(r?.exceptionDetails || {}).slice(0, 400)); return undefined; }
  return r.result ? r.result.value : undefined;
}
let problems = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) problems++;
};
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, buttons: type === 'mouseMoved' ? 1 : undefined });
const ctrl = async (letter, code, vk) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: letter, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: 2 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: letter, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: 2 });
};

for (let i = 0; i < 80; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
for (let i = 0; i < 60; i++) { if (await ev(`document.querySelectorAll('#pages .page').length > 0`)) break; await sleep(300); }
await sleep(2000);
await ev(`window.__it = {
  async vp() {
    const { activeDoc } = await import('/js/store.js');
    return (await activeDoc().pdf.getPage(1)).getViewport({ scale: 1 });
  },
  async point(x, y) {
    const v = await this.vp();
    const cv = document.querySelector('.page[data-i="0"] canvas.pdf');
    const r = cv.getBoundingClientRect(), q = v.convertToViewportPoint(x, y);
    return { x: r.left + (q[0] / v.width) * r.width, y: r.top + (q[1] / v.height) * r.height };
  },
  async images() {
    const { activeDoc } = await import('/js/store.js');
    const { openNativeImagePage, closeNativeImageSession } = await import('/js/image-pdf-browser.mjs');
    const s = await openNativeImagePage(activeDoc().bytes, 0);
    const out = s.objects.map(o => ({ name: o.name, bounds: o.bounds, ref: o.resource?.ref, smask: !!o.resource?.smask }));
    closeNativeImageSession(s);
    return out;
  }
}; 'ok'`);
const stateOf = () => ev(`(async () => { const s = await import('/js/store.js'); const d = s.activeDoc(); return JSON.stringify({ tool: s.state.tool, selection: s.state.selection, activeLayer: d.activeLayer || null, annots: (d.annots || []).map(a => ({ id: a.id, type: a.type, layer: a.layer || null, rect: a.rect, proxy: !!a.fromNativeObject, nativeName: a.nativeName || null, nativeMatrix: a.nativeMatrix || null, image: !!a.image })) }); })()`);
const state = async () => JSON.parse((await stateOf()) || '{}');
const rectOf = () => ev(`(function(){ var cv=document.querySelector('.page[data-i="0"] canvas.pdf'); if(!cv) return ''; var r=cv.getBoundingClientRect(); return [r.left,r.top,r.width,r.height].join(','); })()`);
async function settle() {
  let last = null, same = 0;
  for (let i = 0; i < 40; i++) {
    const now = await rectOf();
    same = (now && now === last) ? same + 1 : 0;
    if (same >= 3) return true;
    last = now; await sleep(200);
  }
  return false;
}
async function point(x, y) {
  for (let n = 0; n < 6; n++) {
    await settle(); const before = await rectOf();
    const q = JSON.parse(await ev(`__it.point(${x}, ${y}).then(JSON.stringify)`));
    if ((await rectOf()) === before) return q;
  }
  return JSON.parse(await ev(`__it.point(${x}, ${y}).then(JSON.stringify)`));
}
async function drag(from, dx, dy) {
  await mouse('mousePressed', from.x, from.y); await sleep(60);
  for (let s = 1; s <= 6; s++) { await mouse('mouseMoved', from.x + dx * s / 6, from.y + dy * s / 6); await sleep(45); }
  await mouse('mouseReleased', from.x + dx, from.y + dy);
}
async function selectNative(x, y) {
  for (let n = 0; n < 4; n++) {
    await ev(`(function(){ var b=document.querySelector('#ribbon button[aria-label="Edit object"]'); if(b)b.click(); return !!b; })()`);
    await sleep(400);
    const q = await point(x, y);
    await mouse('mousePressed', q.x, q.y); await sleep(60); await mouse('mouseReleased', q.x, q.y);
    await sleep(1000);
    if (await ev(`!!document.querySelector('.img-edit-box')`)) return true;
  }
  return false;
}
const toasts = () => ev(`[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' | ')`) || '';
const images = async () => JSON.parse((await ev(`__it.images().then(JSON.stringify)`)) || '[]');
const waitImages = async (count) => {
  for (let i = 0; i < 60; i++) { const list = await images(); if (list.length === count) return list; await sleep(250); }
  return images();
};
const proxyOf = async (name) => (await state()).annots.find((a) => a.proxy && a.nativeName === name);

check('fixture starts with one native image and no model annotations',
  (await images()).length === 1 && (await state()).annots.length === 0);
check('Edit object selects the native image', await selectNative(100, 225));
await ctrl('c', 'KeyC', 67);
let copied = false;
for (let i = 0; i < 40; i++) { if (/Image object copied/i.test(await toasts())) { copied = true; break; } await sleep(200); }
check('Ctrl+C copies the native image object', copied, await toasts());

await ev(`(async () => { const L = await import('/js/layers.js'); const d = (await import('/js/store.js')).activeDoc(); L.addLayer(d, 'Pasted'); return 'ok'; })()`);
await sleep(500);
const before = await images();
await ctrl('v', 'KeyV', 86);
const pastedList = await waitImages(2);
const pastedObj = pastedList.find((o) => o.name !== before[0].name);
let st = await state();
for (let i = 0; i < 30; i++) { st = await state(); if (st.annots.some((a) => a.proxy)) break; await sleep(250); }
check('Ctrl+V pastes a second native image placement', pastedList.length === 2 && !!pastedObj,
  JSON.stringify(pastedList.map((o) => ({ name: o.name, ref: o.ref }))));
check('the paste reuses the original image stream (not a rendered copy)', pastedObj?.ref === before[0].ref,
  `${pastedObj?.ref} vs ${before[0].ref}`);
check('the paste has an Edit-object proxy in the active layer',
  st.annots.length === 1 && st.annots[0].proxy && st.annots[0].layer === 'Pasted' && !st.annots[0].image,
  JSON.stringify(st.annots));
check('pasting arms the Select tool', st.tool === 'select', st.tool);

/* Move the proxy with the Select tool: the real page object must travel. */
const proxy = st.annots[0];
const ppp = (await ev(`document.querySelector('.page[data-i="0"] canvas.pdf').getBoundingClientRect().width`)) / 400;
const centre = { x: (proxy.rect[0] + proxy.rect[2]) / 2, y: (proxy.rect[1] + proxy.rect[3]) / 2 };
const mp = await point(centre.x, centre.y);
await drag(mp, 20 * ppp, 12 * ppp);
await sleep(2500);
const movedList = await images();
const movedObj = movedList.find((o) => o.name === pastedObj.name);
check('the Select tool moves the pasted native image, not just a box',
  !!movedObj && Math.abs(movedObj.bounds[0] - pastedObj.bounds[0]) > 10,
  `${JSON.stringify(pastedObj.bounds)} -> ${JSON.stringify(movedObj?.bounds)}`);
check('the proxy follows the moved object', !!(await proxyOf(pastedObj.name)));

/* Cut the original native object, then paste it again. */
check('the original image can be re-selected with Edit object', await selectNative(45, 185));
await ctrl('x', 'KeyX', 88);
const cutList = await waitImages(1);
check('Ctrl+X cuts the native image out of the page', cutList.length === 1 && !cutList.some((o) => o.name === before[0].name),
  JSON.stringify(cutList.map((o) => o.name)));
await ctrl('v', 'KeyV', 86);
const repasted = await waitImages(2);
check('the cut native image pastes into the active layer', repasted.length === 2 && (await state()).annots.filter((a) => a.proxy).length === 2,
  JSON.stringify(repasted.map((o) => o.name)));

/* A proxy can itself be copied: still no raster copy. */
await ev(`(async () => { const s = await import('/js/store.js'); s.state.selection = [s.activeDoc().annots.find(a=>a.fromNativeObject).id]; return 'ok'; })()`);
await ctrl('c', 'KeyC', 67);
await sleep(800);
await ctrl('v', 'KeyV', 86);
await waitImages(3);
check('copying a pasted object pastes the native object again', (await images()).length === 3,
  JSON.stringify((await images()).map((o) => o.name)));

/* A real save keeps every placement native, still sharing one image stream,
 * and carries the active layer into the file. Proxies are intentionally
 * model-only: the pasted object stays editable with Edit object after reopen. */
const persisted = JSON.parse((await ev(`(async () => {
  const { activeDoc } = await import('/js/store.js');
  const { buildPdf } = await import('/js/pdfwrite.js');
  const { openNativeImagePage, closeNativeImageSession } = await import('/js/image-pdf-browser.mjs');
  const { loadDocLayers } = await import('/js/layers.js');
  const { loadPdfBytes } = await import('/js/viewer.js');
  const bytes = await buildPdf(activeDoc(), {});
  const s = await openNativeImagePage(bytes, 0);
  const placements = s.objects.filter(o => o.kind === 'image')
    .map(o => ({ name: o.name, ref: String(o.resource && o.resource.ref), bounds: o.bounds }));
  closeNativeImageSession(s);
  const tmp = { pdf: await loadPdfBytes(bytes), layers: [], activeLayer: null };
  try { await loadDocLayers(tmp); } catch { /* best effort */ }
  return JSON.stringify({ placements, layers: (tmp.layers || []).map(l => l.name) });
})()`)) || '{}');
check('saved file keeps every native placement', (persisted.placements || []).length === 3,
  `placements=${(persisted.placements || []).length}`);
check('saved file keeps one shared image stream (no flattening)',
  new Set((persisted.placements || []).map((o) => o.ref)).size === 1,
  JSON.stringify((persisted.placements || []).map((o) => o.ref)));
check('saved file keeps the paste layer', (persisted.layers || []).includes('Pasted'),
  JSON.stringify(persisted.layers));
check('saved file adds no flattened image annotations',
  (await state()).annots.every((a) => !a.image), JSON.stringify((await state()).annots));
check('no console errors', errs.length === 0, JSON.stringify(errs.slice(0, 4)));
console.log(problems ? `IMAGE_CLIPBOARD_FAIL ${problems} problem(s)` : 'IMAGE_CLIPBOARD_PASS all checks green');
try { ws.close(); } catch { /* gone */ }
try { child.kill(); } catch { /* gone */ }
process.exit(problems ? 1 : 0);
