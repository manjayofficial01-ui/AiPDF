#!/usr/bin/env node
/**
 * Settings search gate — the G02 item of the competitive gap analysis
 * (Pillar 4, Settings; "any setting findable in ≤2 keystrokes").
 *
 * The claim this file has to make true, in the real rendered app:
 *
 *   1. The search field takes focus when the dialog opens, so reaching it
 *      costs no keystrokes at all.
 *   2. Typing the first TWO characters of a setting's label surfaces that
 *      setting — for every labelled preference in all ten sections, not a
 *      hand-picked few.
 *   3. A result can be opened, and the row it points at is the one that gets
 *      highlighted.
 *   4. Clearing the search restores the section the user was looking at.
 *   5. A value changed in the dialog survives navigating away and back
 *      (the sections are built once and cached — this is the regression that
 *      cache could have introduced).
 *   6. Escape clears the search without closing the dialog; a second Escape
 *      closes it.
 *
 * Facts are measured in the running app over CDP, not asserted from source.
 *
 *   node scripts/settings-search-test.mjs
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
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-settings-search-'));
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
if (!target) { console.log('SETTINGS_FAIL no renderer target'); child.kill(); process.exit(1); }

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
  if (r && r.exceptionDetails) {
    throw new Error((r.exceptionDetails.text || '') + ' ' + (r.exceptionDetails.exception?.description || ''));
  }
  return r && r.result ? r.result.value : null;
};

/** A real key press, so the field's own handlers see a real keystroke. */
const key = async (k, code, vk, text) => {
  const p = { key: k, code: code || k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  if (text !== undefined) { p.text = text; p.unmodifiedText = text; }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
};
const typeText = async (text) => {
  for (const ch of text) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch, key: ch });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
    await sleep(40);
  }
};

for (let i = 0; i < 100; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
for (let i = 0; i < 100; i++) { if (await ev("document.querySelectorAll('#pages .page').length > 0")) break; await sleep(300); }
await sleep(800);

/* ── Open the dialog ─────────────────────────────────────────────────────── */
await ev("document.querySelector('#btnPrefs').click(); true");
for (let i = 0; i < 60; i++) { if (await ev("!!document.querySelector('.set-search-input')")) break; await sleep(150); }
await sleep(500);

/* ── 1. The search field is focused the moment the dialog opens ────────── */
const focused = await ev(`(() => {
  const i = document.querySelector('.set-search-input');
  return { exists: !!i, focused: document.activeElement === i, type: i ? i.type : null, label: i ? i.getAttribute('aria-label') : null };
})()`);
check('the settings dialog opens with the search field focused',
  focused.exists && focused.focused && focused.label === 'Search settings',
  JSON.stringify(focused));

/* ── 2. The inventory: every labelled preference in all ten sections ───── */
const inventory = await ev(`(async () => {
  const out = [];
  const nav = [...document.querySelectorAll('.settings-nav-btn')];
  for (const b of nav) {
    b.click();
    await new Promise((r) => setTimeout(r, 60));
    for (const row of [...document.querySelectorAll('.settings-pane .set-row')]) {
      const l = row.querySelector('.set-label');
      if (!l) continue;
      out.push({ section: b.dataset.section, label: l.textContent.trim() });
    }
  }
  return out;
})()`);
const sections = new Set(inventory.map((i) => i.section));
check('all ten settings sections render their labelled preferences',
  sections.size === 10 && inventory.length >= 40,
  `${inventory.length} settings across ${sections.size} sections`);

/* ── 3. Two real keystrokes rank the intended setting first ───────────── */
await ev("document.querySelector('.set-search-input').focus(); true");
await typeText('th');
await sleep(300);
const typed = await ev(`(() => ({
  labels: [...document.querySelectorAll('.set-result-label')].map((n) => n.textContent.trim()),
  count: (document.querySelector('.set-search-count') || {}).textContent || '',
}))()`);
check('two real keystrokes ("th") put the intended setting first',
  typed.labels[0] === 'Theme',
  `${typed.labels.slice(0, 4).join(' / ')} (${typed.count})`);

/* ── 3b. Results are grouped under the section they belong to ─────────── */
const grouped = await ev(`(() => {
  const secs = [...document.querySelectorAll('.set-results-sec')].map((n) => n.textContent.trim());
  return { secs, empty: secs.filter((s) => !s).length };
})()`);
check('results are grouped under the name of the section they belong to',
  grouped.secs.length > 0 && grouped.empty === 0,
  JSON.stringify(grouped.secs));

/* ── 4. Every setting is surfaced by the first two characters of its label ─ */
const sweep = await ev(`(async () => {
  const input = document.querySelector('.set-search-input');
  const items = ${JSON.stringify(inventory)};
  const out = [];
  for (const item of items) {
    const q = item.label.slice(0, 2).toLowerCase();
    input.value = q;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const labels = [...document.querySelectorAll('.set-result-label')].map((n) => n.textContent.trim());
    out.push({ label: item.label, q, rank: labels.indexOf(item.label) });
  }
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return out;
})()`);
const missed = sweep.filter((s) => s.rank < 0);
check('every setting is surfaced by the first two characters of its label',
  missed.length === 0,
  missed.length ? missed.slice(0, 10).map((m) => `${m.label} ("${m.q}")`).join(' | ') : `${sweep.length} settings checked`);

/* ── 5. A result opens its section and highlights the row ──────────────── */
const jumped = await ev(`(() => {
  const input = document.querySelector('.set-search-input');
  input.value = 'tesseract';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const first = document.querySelector('.set-result');
  const label = first ? first.querySelector('.set-result-label').textContent.trim() : null;
  first.click();
  const hit = document.querySelector('.settings-pane .set-row.is-hit');
  const r = hit ? hit.getBoundingClientRect() : null;
  const active = document.querySelector('.settings-nav-btn.active');
  return {
    label,
    hitLabel: hit ? hit.querySelector('.set-label').textContent.trim() : null,
    visible: !!r && r.height > 0,
    section: active ? active.dataset.section : null,
    hiddenRows: [...document.querySelectorAll('.settings-pane .set-row')].filter((x) => x.hidden).length,
    visibleRows: [...document.querySelectorAll('.settings-pane .set-row')].filter((x) => !x.hidden).length,
  };
})()`);
check('clicking a result opens its section and highlights that setting',
  jumped.hitLabel === jumped.label && jumped.visible && jumped.visibleRows >= 1,
  JSON.stringify(jumped));

/* ── 6. Clearing the search restores the section and the whole rail ───── */
const cleared = await ev(`(() => {
  const input = document.querySelector('.set-search-input');
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const rows = [...document.querySelectorAll('.settings-pane .set-row')];
  const nav = [...document.querySelectorAll('.settings-nav-btn')];
  return {
    hiddenRows: rows.filter((r) => r.hidden).length,
    visibleRows: rows.length,
    navVisible: nav.filter((b) => !b.hidden).length,
    navTotal: nav.length,
    count: (document.querySelector('.set-search-count') || {}).textContent || '',
  };
})()`);
check('clearing the search restores the full section and the whole rail',
  cleared.hiddenRows === 0 && cleared.visibleRows > 0 && cleared.navVisible === cleared.navTotal && cleared.navTotal === 10,
  JSON.stringify(cleared));

/* ── 7. The rail keeps only matching sections, and counts them ────────── */
const rail = await ev(`(() => {
  const input = document.querySelector('.set-search-input');
  /* "Tesseract" is a word that only the OCR engine row carries — it lives in
     the control's own option text, which the index searches too. */
  input.value = 'tesseract';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const btns = [...document.querySelectorAll('.settings-nav-btn')];
  const shown = btns.filter((b) => !b.hidden);
  return {
    shown: shown.map((b) => b.dataset.section + ':' + (b.querySelector('.settings-nav-count') || {}).textContent),
    hiddenCount: btns.filter((b) => b.hidden).length,
    total: btns.length,
  };
})()`);
check('while searching, the rail keeps only matching sections and counts them',
  rail.hiddenCount === rail.total - 1 && rail.shown.length === 1 && Number(rail.shown[0].split(':')[1]) > 0,
  JSON.stringify(rail));

/* ── 8. Keyboard only: ArrowDown into the list, Enter opens the match ─── */
await ev(`(() => {
  const i = document.querySelector('.set-search-input');
  i.focus();
  i.value = 'ocr';
  i.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
await key('ArrowDown', 'ArrowDown', 40);
await sleep(200);
const inList = await ev("document.activeElement && document.activeElement.classList.contains('set-result')");
check('ArrowDown moves focus from the field into the result list', inList === true, String(inList));
await key('Enter', 'Enter', 13, '\r');
await sleep(300);
const activated = await ev(`(() => {
  const hit = document.querySelector('.settings-pane .set-row.is-hit');
  return { hit: !!hit, label: hit ? hit.querySelector('.set-label').textContent.trim() : null };
})()`);
check('Enter opens the focused match and highlights its row', activated.hit === true, JSON.stringify(activated));

/* ── 9. A changed value survives navigating away and back ─────────────── */
const persisted = await ev(`(async () => {
  const input = document.querySelector('.set-search-input');
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const nav = [...document.querySelectorAll('.settings-nav-btn')];
  const bySection = (id) => nav.find((b) => b.dataset.section === id);
  bySection('markup').click();
  await new Promise((r) => setTimeout(r, 150));
  const rowOf = (label) => [...document.querySelectorAll('.settings-pane .set-row')]
    .find((r) => (r.querySelector('.set-label') || {}).textContent === label);
  const range = rowOf('Default opacity').querySelector('input[type="range"]');
  range.value = '0.45';
  range.dispatchEvent(new Event('input', { bubbles: true }));
  const store = await import('/js/store.js');
  const written = store.settings.opacity;
  bySection('general').click();
  await new Promise((r) => setTimeout(r, 150));
  bySection('markup').click();
  await new Promise((r) => setTimeout(r, 150));
  const again = rowOf('Default opacity').querySelector('input[type="range"]');
  return { written, shown: again.value, sameNode: again === range };
})()`);
check('a value changed in the dialog survives navigating away and back',
  persisted.written === 0.45 && persisted.shown === '0.45',
  JSON.stringify(persisted));

/* ── 10. Escape clears the search, then closes the dialog ─────────────── */
await ev(`(() => {
  const i = document.querySelector('.set-search-input');
  i.focus();
  i.value = 'theme';
  i.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
await key('Escape', 'Escape', 27);
await sleep(300);
const afterEsc = await ev(`(() => ({
  value: (document.querySelector('.set-search-input') || {}).value,
  dialogOpen: !!document.querySelector('.settings-pane'),
  results: document.querySelectorAll('.set-result').length,
}))()`);
check('Escape clears the search and leaves the dialog open',
  afterEsc.value === '' && afterEsc.dialogOpen && afterEsc.results === 0,
  JSON.stringify(afterEsc));
await key('Escape', 'Escape', 27);
await sleep(400);
const closed = await ev("!document.querySelector('.settings-pane')");
check('a second Escape closes the dialog', closed === true, String(closed));

try { child.kill(); } catch { /* already gone */ }
await sleep(700);
if (!child.killed) { try { child.kill('SIGKILL'); } catch { /* ignore */ } }

const failed = results.filter((r) => !r.ok);
console.log(`SETTINGS_SEARCH_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('SETTINGS_SEARCH_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
