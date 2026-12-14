#!/usr/bin/env node
/**
 * Toolbar icon-only + resize regression gate.
 *
 * Guards the 2026-12-15 fix: tool buttons render an icon only (the tool name
 * appears in the hover/focus tooltip), and resizing the window never squashes
 * or overlaps ribbon groups — the ribbon is the single horizontal scroll
 * surface while the menu bar's quick actions and right cluster stay pinned.
 *
 *   node scripts/toolbar-layout-test.mjs
 */
import './ensure-fixture.mjs';
import { electronPath, launchElectron } from './lib/electron-harness.mjs';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

const PORT = await freePort();
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-toolbar-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', FIXTURE, `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`], { cwd: ROOT, env });
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});
process.on('exit', () => { try { child.kill(); } catch { /* gone */ } });

let target = null;
for (let i = 0; i < 120 && !target; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    target = (await r.json()).find((t) => t.type === 'page' && t.url.includes('index.html')) || null;
  } catch { /* not up */ }
  if (!target) await sleep(350);
}
if (!target) { console.log('TOOLBAR_FAIL no renderer target'); child.kill(); process.exit(1); }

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
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r && r.result ? r.result.value : null;
};

let problems = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) problems++;
};

try {
  for (let i = 0; i < 60; i++) { if (await ev('window.__aipdfBooted === true')) break; await sleep(250); }
  check('renderer booted', await ev('window.__aipdfBooted === true'));

  // 1. Icon-only: no visible static text labels on any ribbon tool button.
  const labels = await ev(`(() => {
    const nodes = Array.from(document.querySelectorAll('.ribbon .rbtn .rlabel, .ribbon .rbtn .rkey'));
    const visible = nodes.filter((n) => { const s = getComputedStyle(n); return s.display !== 'none' && s.visibility !== 'hidden' && n.getClientRects().length > 0; });
    return { total: nodes.length, visible: visible.length };
  })()`);
  check('ribbon tools carry no visible text labels', labels && labels.visible === 0, JSON.stringify(labels));

  // 2. Every tool button has a tooltip source with the tool name.
  const tips = await ev(`(() => {
    const btns = Array.from(document.querySelectorAll('.ribbon .rbtn'));
    const withTip = btns.filter((b) => (b.getAttribute('data-tip') || b.getAttribute('title') || '').trim().length > 1);
    return { total: btns.length, withTip: withTip.length };
  })()`);
  check('ribbon tools expose hover tooltips', tips && tips.total > 10 && tips.withTip === tips.total, JSON.stringify(tips));

  // 2b. Every toolbar tool icon renders at exactly one size (--ctl-ring).
  const iconSizes = await ev(`(() => {
    const sels = ['.menubar .qbtn svg', '.menubar .icon-btn svg', '.ribbon .rbtn svg', '.ribbon .icon-btn svg'];
    const sizes = {};
    let total = 0;
    for (const sel of sels) for (const e of document.querySelectorAll(sel)) {
      if (!e.getClientRects().length) continue;
      const r = e.getBoundingClientRect();
      const k = Math.round(r.width) + 'x' + Math.round(r.height);
      sizes[k] = (sizes[k] || 0) + 1;
      total++;
    }
    return { total, sizes };
  })()`);
  const sizeKeys = iconSizes ? Object.keys(iconSizes.sizes) : [];
  check('all toolbar tool icons share one size', sizeKeys.length === 1 && iconSizes.total > 20, JSON.stringify(iconSizes));

  // 3. Hover actually renders the tooltip text.
  const probe = await ev(`(() => { const b = document.querySelector('.ribbon .rbtn[data-tip]'); if (!b) return null; const r = b.getBoundingClientRect(); return { tip: b.getAttribute('data-tip'), x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (probe) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: probe.x, y: probe.y });
    await sleep(900);
    const shown = await ev(`(() => { const t = document.querySelector('.tooltip'); return t && t.getClientRects().length > 0 ? t.textContent : null; })()`);
    check('hover renders the tool name', shown && shown.includes(probe.tip.split('·')[0].trim()), `${shown}`);
  } else check('hover renders the tool name', false, 'no button with data-tip');

  // 4. Resize: groups keep natural width and the ribbon (not its children)
  //    absorbs the overflow at every width; no group is squashed.
  for (const [w, h] of [[1400, 900], [1100, 760], [940, 620], [800, 600]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(450);
    const geo = await ev(`(() => {
      const groups = Array.from(document.querySelectorAll('.ribbon .rgroup'));
      const squashed = groups.filter((g) => g.scrollWidth - g.clientWidth > 2).length;
      const rb = document.querySelector('.ribbon');
      const md = document.querySelector('.menubar .modes');
      return {
        squashed,
        ribbonOverflows: rb ? rb.scrollWidth - rb.clientWidth > 0 : false,
        bodyNoOverflow: document.documentElement.scrollWidth <= innerWidth,
        groupCount: groups.length,
        modeScrolls: md ? md.scrollWidth > md.clientWidth : false,
      };
    })()`);
    check(`${w}px: groups never squash`, geo && geo.squashed === 0, JSON.stringify(geo));
    check(`${w}px: no page-level horizontal scroll`, geo && geo.bodyNoOverflow);
  }
} catch (e) {
  console.log('FAIL  harness exception — ' + (e && e.message ? e.message : e));
  problems++;
} finally {
  try { await send('Emulation.clearDeviceMetricsOverride'); } catch { /* ignore */ }
  try { ws.close(); } catch { /* ignore */ }
  try { child.kill(); } catch { /* ignore */ }
}

console.log(problems ? `\nTOOLBAR_FAIL ${problems} problem(s)` : '\nTOOLBAR_PASS all checks green');
process.exitCode = problems ? 1 : 0;
