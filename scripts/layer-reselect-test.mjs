#!/usr/bin/env node
/* Edit object: a layer lifted with "New layer" must stay selectable and
 * editable at any later time — including while the page-sized source image
 * is selected, and after the file has been saved and reopened.
 *
 *   node scripts/layer-reselect-test.mjs
 *
 * The old failure: the full-page image's selection box covered the whole
 * page, so a press on the lifted layer started a move of the page image
 * instead of picking the small object on top of it.
 */
import { launchElectron, freePort } from './lib/electron-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, '.fixtures', 'scan.pdf');
const FIXTURE = path.join(ROOT, '.smoke', 'scan-reselect.pdf');
if (!fs.existsSync(SRC)) { console.log('FAIL missing fixture: ' + SRC); process.exit(1); }
fs.copyFileSync(SRC, FIXTURE);
const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-layerreselect-'));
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
    } catch { /* not up yet */ }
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
const mouse = (type, x, y, modifiers = 0) => send('Input.dispatchMouseEvent', { type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers });
const key = async (k) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: k === 'Escape' ? 27 : 0 });
};
const installHelpers = () => ev(`window.__it = {
  async vp(i) {
    const { activeDoc } = await import('/js/store.js');
    const p = await activeDoc().pdf.getPage(i + 1), d = activeDoc();
    return p.getViewport({ scale: 1, rotation: (p.rotate || 0) + ((d.pageRotate || {})[i] || 0) });
  },
  async point(i, x, y) {
    const v = await this.vp(i);
    const cv = document.querySelector('.page[data-i="' + i + '"] canvas.pdf');
    const r = cv.getBoundingClientRect(), q = v.convertToViewportPoint(x, y);
    return { x: r.left + (q[0] / v.width) * r.width, y: r.top + (q[1] / v.height) * r.height };
  },
  async bounds() {
    const { activeDoc } = await import('/js/store.js');
    const { openNativeImagePage, closeNativeImageSession } = await import('/js/image-pdf-browser.mjs');
    const s = await openNativeImagePage(activeDoc().bytes, 0);
    const out = s.objects.map(im => ({ name: im.name, bounds: im.bounds, order: im.order, clipped: im.clipped }));
    closeNativeImageSession(s);
    return out;
  }
}; 'ok'`);
const bounds = async () => JSON.parse((await ev(`__it.bounds().then(JSON.stringify)`)) || '[]');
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
async function pointsAt(list) {
  for (let attempt = 0; attempt < 6; attempt++) {
    await settle();
    const before = await rectOf();
    const pts = JSON.parse(await ev(`Promise.all([${list.map(([x, y]) => `__it.point(0, ${x}, ${y})`).join(',')}]).then(a => JSON.stringify(a))`));
    if ((await rectOf()) !== before) continue;
    return pts;
  }
  return [];
}
const boxInfo = () => ev(`(function(){ var b = document.querySelector('.img-edit-box'); if(!b) return null; var r=b.getBoundingClientRect(); var t=document.querySelector('.img-toolbar'); return JSON.stringify({x:r.left,y:r.top,w:r.width,h:r.height,area:b.classList.contains('img-edit-area'),bar:t?[...t.querySelectorAll('button')].map(x=>x.textContent.trim()):[],note:t?(t.querySelector('.img-crop-note')?.textContent||''):''}); })()`);
const box = async () => JSON.parse((await boxInfo()) || 'null');
const centerOf = (o) => [(o.bounds[0] + o.bounds[2]) / 2, (o.bounds[1] + o.bounds[3]) / 2];
async function drag(from, dx, dy) {
  await mouse('mousePressed', from.x, from.y); await sleep(60);
  for (let s = 1; s <= 6; s++) { await mouse('mouseMoved', from.x + dx * s / 6, from.y + dy * s / 6); await sleep(45); }
  await mouse('mouseReleased', from.x + dx, from.y + dy);
}
async function arm() {
  await ev(`(function(){ var b=document.querySelector('#ribbon button[aria-label="Edit object"]'); if(b)b.click(); return !!b; })()`);
  await sleep(400);
}
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;
const pageScale = async () => (await ev(`document.querySelector('.page[data-i="0"] canvas.pdf').getBoundingClientRect().width`)) / 595.28;

for (let i = 0; i < 80; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
for (let i = 0; i < 60; i++) { if (await ev(`document.querySelectorAll('#pages .page').length > 0`)) break; await sleep(300); }
await sleep(2000);
await installHelpers();
const initial = await bounds();
check('the scan fixture holds one full-page image', initial.length === 1, JSON.stringify(initial.map((o) => o.bounds)));
await arm();

/* Click-to-detect on a scanned page: the press lands on ink, and the tool
 * must detect its edge rather than take the whole page image. */
const dark = JSON.parse((await ev(`(async function(){
  const v = await __it.vp(0);
  const cv = document.querySelector('.page[data-i="0"] canvas.pdf');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const sx = cv.width / v.width, sy = cv.height / v.height;
  let best = null, lowest = 999;
  for (let y = 715; y <= 766; y += 4) for (let x = 80; x <= 390; x += 6) {
    const p = v.convertToViewportPoint(x, y);
    const d = ctx.getImageData(Math.round(p[0]*sx), Math.round(p[1]*sy), 1, 1).data;
    const lum = (d[0]+d[1]+d[2])/3;
    if (lum < lowest) { lowest = lum; best = [x, y]; }
  }
  return JSON.stringify({pt:best, lum:lowest});
})()`)) || 'null');
const [cp] = await pointsAt([dark.pt]);
await mouse('mousePressed', cp.x, cp.y); await sleep(60); await mouse('mouseReleased', cp.x, cp.y);
await sleep(2000);
const detected = await box();
const pageBoxW0 = (await ev(`document.querySelector('.page[data-i="0"] canvas.pdf').getBoundingClientRect().width`));
check('clicking a scan detects the object edge, not the whole page',
  !!detected && detected.area && detected.w < pageBoxW0 * 0.7,
  detected ? `${Math.round(detected.w)}x${Math.round(detected.h)} vs page ${Math.round(pageBoxW0)}px` : 'no selection');
check('the detected edge offers New layer / Keep area / Whole image',
  !!detected && ['New layer', 'Keep area', 'Whole image'].every((b) => detected.bar.includes(b)),
  JSON.stringify(detected?.bar));
const clicked = await ev(`(function(){ var b=[...document.querySelectorAll('.img-toolbar button')].find(x=>x.textContent.trim()==='New layer'); if(b){b.click();return true;} return false; })()`);
check('New layer was clicked', clicked === true);
let lifted = null;
for (let i = 0; i < 80; i++) {
  await sleep(300);
  const list = await bounds();
  lifted = list.find((o) => o.name.startsWith('AiArea') && !o.clipped);
  if (lifted && list.length === 2) break;
}
check('a separate lifted image object was created', !!lifted, JSON.stringify((await bounds()).map((o) => o.name)));
await key('Escape'); await sleep(500);

/* 1. Later, ordinary re-selection. */
let [p] = await pointsAt([centerOf(lifted)]);
await mouse('mousePressed', p.x, p.y); await sleep(60); await mouse('mouseReleased', p.x, p.y);
await sleep(1200);
let sel = await box();
const pageBoxW = (await ev(`document.querySelector('.page[data-i="0"] canvas.pdf').getBoundingClientRect().width`));
check('the lifted layer can be re-selected later by clicking it', !!sel && !sel.area && sel.w < pageBoxW * 0.7,
  sel ? `${Math.round(sel.w)}x${Math.round(sel.h)} vs page ${Math.round(pageBoxW)}px` : 'no selection');
await key('Escape'); await sleep(500);

/* White paper is not an object: a click there must select nothing. */
const whitePt = JSON.parse((await ev(`(async function(){
  const v = await __it.vp(0);
  const cv = document.querySelector('.page[data-i="0"] canvas.pdf');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const sx = cv.width / v.width, sy = cv.height / v.height;
  const tries = [[300,420],[250,400],[350,400],[100,400],[500,400],[300,500],[80,80],[500,80],[300,300]];
  for (const [x,y] of tries) {
    const p = v.convertToViewportPoint(x,y);
    const d = ctx.getImageData(Math.round(p[0]*sx), Math.round(p[1]*sy), 1, 1).data;
    if ((d[0]+d[1]+d[2])/3 > 250) return JSON.stringify([x,y]);
  }
  return 'null';
})()`)) || 'null');
check('a white paper point exists on the fixture', !!whitePt, JSON.stringify(whitePt));
if (whitePt) {
  [ p ] = await pointsAt([whitePt]);
  await mouse('mousePressed', p.x, p.y); await sleep(60); await mouse('mouseReleased', p.x, p.y);
  await sleep(1200);
  check('clicking white paper selects nothing', !(await box()), JSON.stringify(await box()));
}

/* Alt+click cycles down from the lifted layer to the page-sized image: that
 * is the state whose full-page box used to swallow presses on the layer. */
[ p ] = await pointsAt([dark.pt]);
for (let n = 0; n < 2; n++) {
  await mouse('mousePressed', p.x, p.y, 1); await sleep(60); await mouse('mouseReleased', p.x, p.y, 1);
  await sleep(1200);
}
const pageSelected = await box();
check('Alt+click reaches the page-sized source image', !!pageSelected && pageSelected.w > pageBoxW * 0.9,
  pageSelected ? `${Math.round(pageSelected.w)}x${Math.round(pageSelected.h)}` : 'no selection');

const beforeSwitch = await bounds();
const pageBefore = beforeSwitch.find((o) => o.name.startsWith('Image-'));
const targetBefore = beforeSwitch.find((o) => o.name.startsWith('AiArea'));
const [lx, ly] = centerOf(targetBefore);
[ p ] = await pointsAt([[lx, ly]]);
const sc = await pageScale();
await drag(p, 10 * sc, 6 * sc);
await sleep(2200);
const afterSwitch = await bounds();
const pageAfter = afterSwitch.find((o) => o.name.startsWith('Image-'));
const targetAfter = afterSwitch.find((o) => o.name.startsWith('AiArea'));
check('pressing the lifted layer while the page image is selected switches selection',
  (await box())?.w < pageBoxW * 0.7, JSON.stringify(await box()));
check('the drag moves the lifted layer, not the page image',
  !!pageAfter && near(pageAfter.bounds[0], pageBefore.bounds[0]) && near(pageAfter.bounds[1], pageBefore.bounds[1])
  && !!targetAfter && !near(targetAfter.bounds[0], targetBefore.bounds[0]),
  `page ${JSON.stringify(pageAfter?.bounds)} / layer ${JSON.stringify(targetAfter?.bounds)}`);

/* 3. Save, reopen and do it again: the layer must stay editable "anytime". */
await ev(`(async () => { const app = await import('/js/app.js'); window.__saveRes = null; app.saveDoc().then(v => { window.__saveRes = v; }, e => { window.__saveRes = 'ERR ' + e.message; }); return true; })()`);
let saved = null;
for (let i = 0; i < 80; i++) { await sleep(300); saved = await ev('window.__saveRes'); if (saved !== null && saved !== undefined) break; }
check('the layer edit was saved', saved === true, String(saved));
await ev('location.reload()');
await sleep(1500);
for (let i = 0; i < 80; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
for (let i = 0; i < 60; i++) { if (await ev(`document.querySelectorAll('#pages .page').length > 0`)) break; await sleep(300); }
await sleep(2500);
await installHelpers(); await arm();
const reopened = await bounds();
const layer2 = reopened.find((o) => o.name.startsWith('AiArea'));
check('the saved file still holds the lifted layer', !!layer2, JSON.stringify(reopened.map((o) => o.name)));
if (layer2) {
  const [x2, y2] = centerOf(layer2);
  [ p ] = await pointsAt([[x2, y2]]);
  await mouse('mousePressed', p.x, p.y); await sleep(60); await mouse('mouseReleased', p.x, p.y);
  await sleep(1200);
  const sel2 = await box();
  check('the saved layer is still selectable', !!sel2 && sel2.w < pageBoxW * 0.7, JSON.stringify(sel2));
  const sc2 = await pageScale();
  await drag(p, 12 * sc2, 8 * sc2);
  await sleep(2200);
  const after2 = await bounds();
  const layer3 = after2.find((o) => o.name.startsWith('AiArea'));
  check('the saved layer is still movable', !!layer3 && !near(layer3.bounds[0], layer2.bounds[0]),
    `${JSON.stringify(layer2.bounds)} -> ${JSON.stringify(layer3?.bounds)}`);
}
check('no console errors', errs.length === 0, JSON.stringify(errs.slice(0, 4)));
console.log(problems ? `LAYER_RESELECT_FAIL ${problems} problem(s)` : 'LAYER_RESELECT_PASS all checks green');
try { ws.close(); } catch { /* gone */ }
try { child.kill(); } catch { /* gone */ }
process.exit(problems ? 1 : 0);
