#!/usr/bin/env node
/**
 * Capture the AI Assistant panel in both suggestion states, so the
 * show / hide / close control can be checked by eye — a headless test proves
 * the behaviour, not the look.
 *
 *   node scripts/ai-panel-shot.mjs
 *
 * Writes:
 *   screenshots/ai-panel-rebuilt.png         — the panel with the chips shown
 *   screenshots/ai-panel-rebuilt-hidden.png  — the panel with them dismissed
 */
import { electronPath, launchElectron, freePort } from './lib/electron-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = electronPath();
const PORT = await freePort();
const OUT = path.join(ROOT, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
// Per-run profile: a shared one can keep the renderer stuck mid-boot and make
// consecutive runs depend on each other's persisted state.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-ai-panel-shot-'));

const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', path.join(ROOT, '.fixtures', 'fixture.pdf'), `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`], {
  cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});

let target = null;
const deadline = Date.now() + 40000;
while (!target && Date.now() < deadline) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    target = (await r.json()).find((x) => x.type === 'page' && x.url.includes('index.html')) || null;
  } catch { /* not up yet */ }
  if (!target) await new Promise((r) => setTimeout(r, 250));
}
if (!target) { child.kill(); console.error('AI_PANEL_SHOT_FAIL no renderer target'); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++mid;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const ev = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 80; i++) {
  if (await ev('!!window.__aipdfBooted')) break;
  await wait(300);
}
await wait(1500);
await ev(`(async () => { const ai = await import('/js/ai.js'); ai.openAIDock(); return true; })()`);
await wait(1200);

const box = JSON.parse(await ev(`JSON.stringify((() => {
  const p = document.querySelector('.aip-panel');
  if (!p) return '{}';
  const r = p.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
})())`));

const shot = async (name) => {
  const r = await send('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: false,
    clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 2 },
  });
  fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  console.log(`WROTE ${path.join(OUT, name)}`);
};

const probe = await ev(`JSON.stringify((function () {
  var row = document.querySelector('.aip-quick');
  var chips = Array.prototype.slice.call(row.querySelectorAll('.aip-chip-suggest'));
  var cs = getComputedStyle(row);
  return {
    rowClient: row.clientWidth,
    rowPadRight: cs.paddingRight,
    chipWidths: chips.map(function (c) { return Math.round(c.getBoundingClientRect().width); }),
    chipTotal: chips.reduce(function (n, c) { return n + c.getBoundingClientRect().width; }, 0),
    gap: cs.gap,
    panel: Math.round(document.querySelector('.aip-panel').getBoundingClientRect().width),
  };
})())`);
console.log('PROBE', probe);
const state = async () => JSON.parse(await ev(`JSON.stringify({
  quickHidden: document.querySelector('.aip-quick').hidden === true,
  suggestHidden: document.querySelector('.aip-suggest').hidden === true,
})`));

console.log('state 1 (dismissed):', JSON.stringify(await state()));
await shot('ai-panel-rebuilt-hidden.png');

await ev(`(() => { document.querySelector('.aip-suggest-toggle').click(); return true; })()`);
await wait(400);
console.log('state 2 (shown):', JSON.stringify(await state()));
await shot('ai-panel-rebuilt.png');

await ev(`(() => { document.querySelector('.aip-quick-close').click(); return true; })()`);
await wait(400);
console.log('state 3 (closed again):', JSON.stringify(await state()));

ws.close();
child.kill();
await wait(600);
console.log('AI_PANEL_SHOTS_DONE');
process.exit(0);


