#!/usr/bin/env node
/**
 * Chrome layout gate — the three ribbon/chrome defects the competitive gap
 * analysis tracked as G06, G07 and G09.
 *
 *   G06  A ribbon group must never be squeezed below the width its buttons
 *        need. Shrinking let the buttons spill out of their group and land on
 *        top of the next group's labels ("Add link" over "Highlight" on Home,
 *        100 px of spill on Comment).
 *   G07  Every interactive chrome control needs a pointer target of at least
 *        24x24 CSS px (WCAG 2.2 AA, 2.5.8 Target Size (Minimum)); the app's
 *        own icon-button family keeps its 32x32 convention.
 *   G09  No information-bearing chrome label may sit below 10.5 px.
 *
 * These are pointer-and-geometry facts, so they are measured in the real
 * rendered app over CDP rather than asserted from source.
 *
 *   node scripts/chrome-layout-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const PORT = await freePort();
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-chrome-layout-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', FIXTURE, `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`], { cwd: ROOT, env });
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});

let target = null;
for (let i = 0; i < 120 && !target; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((t) => t.type === 'page' && t.url.includes('index.html')) || null;
  } catch { /* not up yet */ }
  if (!target) await sleep(350);
}
if (!target) { console.log('CHROME_FAIL no renderer target'); child.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  let m;
  try { m = JSON.parse(e.data); } catch { return; }
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id); pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  }
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++mid;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, 30000);
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) throw new Error((r.exceptionDetails.text || '') + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r && r.result ? r.result.value : null;
};
const viewport = async (w, h) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
};

for (let i = 0; i < 100; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
for (let i = 0; i < 100; i++) { if (await ev("document.querySelectorAll('#pages .page').length > 0")) break; await sleep(300); }
await sleep(800);

/* ── G06: ribbon groups never spill into each other ─────────────────────── */
const ribbon = await ev(`(async () => {
  const out = [];
  const tabs = [...document.querySelectorAll('.mode-tab')];
  for (const tab of tabs) {
    tab.click();
    await new Promise((r) => setTimeout(r, 220));
    const labels = [...document.querySelectorAll('.rbtn.large .rlabel')]
      .map((l) => ({ l, r: l.getBoundingClientRect() }))
      .filter((x) => x.r.width > 0 && x.r.height > 0);
    const collisions = [];
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i].r, b = labels[j].r;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) {
          collisions.push({ a: labels[i].l.textContent.trim(), b: labels[j].l.textContent.trim(), ox: Math.round(ox * 10) / 10, oy: Math.round(oy * 10) / 10 });
        }
      }
    }
    let spill = 0;
    for (const g of document.querySelectorAll('.rgroup')) {
      const gr = g.getBoundingClientRect();
      const kids = [...g.querySelectorAll('.rbtn')].map((b) => b.getBoundingClientRect());
      if (kids.length) spill = Math.max(spill, Math.round((Math.max(...kids.map((k) => k.right)) - gr.right) * 10) / 10);
    }
    const rib = document.querySelector('.ribbon');
    out.push({
      tab: (tab.textContent || '').trim(),
      collisions,
      spill,
      scrollW: rib.scrollWidth,
      clientW: rib.clientWidth,
      overflowButton: !!document.querySelector('#ribbonOverflow'),
      fading: rib.classList.contains('is-overflowing'),
    });
  }
  return out;
})()`);
console.log('RIBBON ' + JSON.stringify(ribbon));
check('no ribbon label collides with another label', ribbon.every((r) => r.collisions.length === 0),
  ribbon.flatMap((r) => r.collisions.map((c) => `${r.tab}: "${c.a}" / "${c.b}" ${c.ox}x${c.oy}px`)).join(' | '));
check('no ribbon group spills into the next group', ribbon.every((r) => r.spill <= 0.5),
  ribbon.filter((r) => r.spill > 0.5).map((r) => `${r.tab}: ${r.spill}px`).join(' | '));
check('a ribbon that scrolls offers the overflow button and the edge fade',
  ribbon.every((r) => (r.scrollW > r.clientW + 4) ? (r.overflowButton && r.fading) : true),
  ribbon.filter((r) => r.scrollW > r.clientW + 4 && !(r.overflowButton && r.fading)).map((r) => r.tab).join(' | '));

/* ── G07: pointer targets ───────────────────────────────────────────────── */
await viewport(1440, 900);
const targets = await ev(`(function(){
  var sel = 'button, select, input[type="text"], input[type="number"], [role="button"], a[href]';
  var out = [];
  var nodes = Array.prototype.slice.call(document.querySelectorAll(sel));
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
    var label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 26);
    /* The pointer target is what a click can reach: the element's own box
       plus any out-of-flow ::after that expands it. */
    var after = getComputedStyle(el, '::after');
    var grow = { top: 0, right: 0, bottom: 0, left: 0 };
    if (after && after.content && after.content !== 'none' && after.position === 'absolute') {
      var ins = after.inset || '';
      var px = function(v){ var n = parseFloat(v); return isNaN(n) ? 0 : n; };
      /* A negative inset grows the pseudo-element OUTWARD, so the growth is
         the negation of the computed inset. */
      if (ins) {
        var parts = ins.split(/\\s+/);
        if (parts.length === 1) { grow.top = grow.right = grow.bottom = grow.left = -px(parts[0]); }
        else if (parts.length === 2) { grow.top = grow.bottom = -px(parts[0]); grow.left = grow.right = -px(parts[1]); }
        else if (parts.length === 3) { grow.top = -px(parts[0]); grow.left = grow.right = -px(parts[1]); grow.bottom = -px(parts[2]); }
        else { grow.top = -px(parts[0]); grow.right = -px(parts[1]); grow.bottom = -px(parts[2]); grow.left = -px(parts[3]); }
      }
    }
    var box = { left: r.left - grow.left, top: r.top - grow.top, right: r.right + grow.right, bottom: r.bottom + grow.bottom };
    var w = box.right - box.left, h = box.bottom - box.top;
    /* A control that is only this wide is inline text, not a pointer target. */
    out.push({
      label: label, cls: (el.className || '').toString().slice(0, 40),
      parent: (el.parentElement ? (el.parentElement.className || '') : '').toString().slice(0, 30),
      rect: [Math.round(r.width), Math.round(r.height)],
      target: [Math.round(w * 10) / 10, Math.round(h * 10) / 10],
      ok: w >= 24 && h >= 24,
    });
  }
  return out;
})()`);
const badTargets = targets.filter((t) => !t.ok);
console.log('TARGETS ' + JSON.stringify({ total: targets.length, failing: badTargets.length }));
for (const t of badTargets) console.log(`  TARGET ${t.target[0]}x${t.target[1]} .${t.cls} (in .${t.parent}) :: ${t.label}`);
check('every interactive chrome control has a >= 24x24 CSS px pointer target',
  badTargets.length === 0,
  badTargets.slice(0, 12).map((t) => `${t.label || t.cls} ${t.target[0]}x${t.target[1]}`).join(' | '));

/* ── G09: the chrome type floor ─────────────────────────────────────────── */
const small = await ev(`(function(){
  var out = [];
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  var n;
  while ((n = walker.nextNode())) {
    var txt = (n.textContent || '').trim();
    if (!txt) continue;
    var el = n.parentElement;
    if (!el) continue;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.bottom < 0 || r.top > innerHeight) continue;
    var size = parseFloat(cs.fontSize) || 0;
    if (size && size < 10.5) out.push({ text: txt.slice(0, 22), size: size, cls: (el.className || '').toString().slice(0, 40) });
  }
  return out;
})()`);
console.log('SMALL_TEXT ' + JSON.stringify(small));
for (const t of small) console.log(`  SMALL ${t.size}px .${t.cls} :: ${t.text}`);
check('no visible chrome label is below 10.5px', small.length === 0,
  small.slice(0, 12).map((t) => `"${t.text}" ${t.size}px .${t.cls}`).join(' | '));

try { child.kill(); } catch { /* already gone */ }
await sleep(700);
if (!child.killed) { try { child.kill('SIGKILL'); } catch { /* ignore */ } }

const failed = results.filter((r) => !r.ok);
console.log(`CHROME_LAYOUT_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('CHROME_LAYOUT_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
