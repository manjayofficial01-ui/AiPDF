#!/usr/bin/env node
/**
 * Capture the README screenshots from the real running app.
 *
 * The app is launched over CDP with a fresh profile, a generated multi-page
 * sample document (so the page, thumbnails and properties panel show realistic
 * content instead of the test fixture), and a 1440x900 viewport. Only the app
 * itself is captured — Page.captureScreenshot never includes browser chrome or
 * the OS window frame.
 *
 *   node scripts/readme-shot.mjs            # writes screenshots/aipdf-editor*.png
 *   node scripts/readme-shot.mjs .smoke/x   # write somewhere else
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PL from '@cantoo/pdf-lib';
import { electronPath, launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = electronPath();
const OUT = path.resolve(ROOT, process.argv[2] || 'screenshots');
const SAMPLE = path.join(ROOT, '.smoke', 'orbit-q4-report.pdf');
const PORT = await freePort();
const VIEW = { width: 1440, height: 900, deviceScaleFactor: 1.5 };

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.dirname(SAMPLE), { recursive: true });

/* ── Sample document ─────────────────────────────────────────────────────── */

const INK = PL.rgb(0.12, 0.16, 0.24);
const MUTED = PL.rgb(0.42, 0.47, 0.55);
const ACCENT = PL.rgb(0.2, 0.35, 0.83);
const RULE = PL.rgb(0.85, 0.88, 0.93);
const PANEL = PL.rgb(0.957, 0.965, 0.98);
const WHITE = PL.rgb(1, 1, 1);

function wrap(text, font, size, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(test, size) > maxW && line) { out.push(line); line = w; } else line = test;
    }
    out.push(line);
  }
  return out;
}

async function buildSample(file) {
  const doc = await PL.PDFDocument.create();
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const bold = await doc.embedFont(PL.StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(PL.StandardFonts.HelveticaOblique);
  const W = 595.28, H = 841.89, M = 56, CW = W - M * 2;
  const pages = [];

  const addPage = () => { const p = doc.addPage([W, H]); pages.push(p); return p; };
  const text = (p, s, x, y, opts = {}) => {
    const f = opts.font || font, sz = opts.size || 10.5;
    p.drawText(s, { x, y, size: sz, font: f, color: opts.color || INK, lineHeight: opts.lineHeight || sz * 1.42, maxWidth: opts.maxWidth });
    return y - (opts.advance ?? (opts.lineHeight || sz * 1.42));
  };
  const para = (p, s, y, opts = {}) => {
    const f = opts.font || font, sz = opts.size || 10.5, lh = opts.lineHeight || sz * 1.45;
    const lines = wrap(s, f, sz, opts.maxWidth || CW);
    lines.forEach((ln, i) => p.drawText(ln, { x: opts.x ?? M, y: y - i * lh, size: sz, font: f, color: opts.color || INK }));
    return y - lines.length * lh;
  };
  const footer = (p, n) => {
    p.drawLine({ start: { x: M, y: 52 }, end: { x: W - M, y: 52 }, thickness: 0.7, color: RULE });
    p.drawText('Orbit Studio · Quarterly Product Report · Confidential', { x: M, y: 38, size: 8, font, color: MUTED });
    const label = `Page ${n} of 4`;
    p.drawText(label, { x: W - M - font.widthOfTextAtSize(label, 8), y: 38, size: 8, font, color: MUTED });
  };
  const eyebrow = (p, s, y) => {
    p.drawText(s, { x: M, y, size: 8.5, font: bold, color: ACCENT });
    return y - 30;
  };
  const table = (p, y, cols, rows, widths) => {
    const x0 = M;
    p.drawRectangle({ x: x0, y: y - 22, width: CW, height: 22, color: PANEL });
    let x = x0 + 8;
    cols.forEach((c, i) => { p.drawText(c, { x, y: y - 15, size: 8.5, font: bold, color: MUTED }); x += widths[i]; });
    y -= 22;
    for (const row of rows) {
      let cx = x0 + 8;
      row.forEach((cell, i) => {
        p.drawText(String(cell), { x: cx, y: y - 16, size: 9.5, font: i === 0 ? bold : font, color: i === 0 ? INK : MUTED });
        cx += widths[i];
      });
      y -= 26;
      p.drawLine({ start: { x: x0, y: y + 6 }, end: { x: x0 + CW, y: y + 6 }, thickness: 0.6, color: RULE });
    }
    return y;
  };

  /* Page 1 */
  {
    const p = addPage();
    let y = eyebrow(p, 'ORBIT STUDIO   ·   PRODUCT REPORT', 782);
    y = text(p, 'Quarterly Product Report', M, y, { font: bold, size: 27, advance: 30 });
    y = text(p, 'Q4 2026  ·  Prepared for the leadership team', M, y, { size: 11, color: MUTED, advance: 24 });
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: RULE });
    y -= 30;
    y = text(p, 'Executive summary', M, y, { font: bold, size: 14.5, advance: 24 });
    y = para(p, 'Orbit Studio closed the fourth quarter with the strongest engagement numbers of the year. Teams opened 2,480 documents in December, and the share of sessions that reached a first edit rose to 64 percent. The release of the unified review workspace is the main driver: comments, markups and version history now live in one panel instead of three.', y, { color: INK });
    y -= 8;
    y = para(p, 'Retention held steady across paid plans while expansion revenue grew 12 percent quarter over quarter. Support volume fell 9 percent after the onboarding checklist shipped in November, and median resolution time dropped to under six hours.', y, { color: INK });
    y -= 22;
    const callout = 'Momentum to protect: activation is up 18 percent and time-to-first-edit is now under two minutes.';
    p.drawRectangle({ x: M, y: y - 54, width: CW, height: 58, color: PANEL });
    p.drawRectangle({ x: M, y: y - 54, width: 3, height: 58, color: ACCENT });
    para(p, callout, y - 17, { x: M + 18, size: 10.5, font: bold, maxWidth: CW - 34, color: INK });
    y -= 84;
    y = text(p, 'Key metrics', M, y, { font: bold, size: 11.5, advance: 22 });
    y = table(p, y, ['Metric', 'Q4 2026', 'Q3 2026', 'Change'], [
      ['Weekly active teams', '1,184', '1,042', '+13.6%'],
      ['Documents edited', '2,480', '2,190', '+13.2%'],
      ['Median time to first edit', '1m 52s', '2m 41s', '−30.4%'],
      ['Support tickets per 100 teams', '3.1', '3.4', '−8.8%'],
    ], [220, 100, 100, 90]);
    footer(p, 1);
  }

  /* Page 2 */
  {
    const p = addPage();
    let y = eyebrow(p, 'SECTION 1', 782);
    y = text(p, 'Product highlights', M, y, { font: bold, size: 20, advance: 30 });
    y = text(p, 'A calmer, faster editing surface', M, y, { font: bold, size: 12, color: ACCENT, advance: 22 });
    y = para(p, 'The workspace was rebuilt around three everyday jobs: reading, marking up and shipping a clean final copy. The ribbon now shows icons only, with the tool name on hover, so the page stays the focus of the window. Every tool is reachable from the command palette, the native menu and a single keystroke.', y);
    y -= 14;
    const bullets = [
      ['Native objects stay native.', 'Copied images keep their original object reference, so pasting into another layer never flattens or recompresses them.'],
      ['Edits land on the object you selected.', 'The properties panel always describes the current selection, and switching tools clears the previous one.'],
      ['Tables are recognised, not guessed.', 'Ruled and borderless tables are rebuilt from their own grid, so editing one cell leaves its neighbours untouched.'],
    ];
    for (const [lead, body] of bullets) {
      p.drawCircle({ x: M + 4, y: y - 3, size: 2.2, color: ACCENT });
      const lines = wrap(lead + ' ' + body, font, 10.5, CW - 20);
      // Bold lead-in on the first line, regular continuation.
      let cx = M + 16, first = true;
      for (const ln of lines) {
        if (first) {
          p.drawText(lead, { x: cx, y, size: 10.5, font: bold, color: INK });
          const lw = bold.widthOfTextAtSize(lead + ' ', 10.5);
          p.drawText(ln.slice(lead.length).trim(), { x: cx + lw, y, size: 10.5, font, color: INK });
          first = false;
        } else {
          p.drawText(ln, { x: cx, y, size: 10.5, font, color: INK });
        }
        y -= 15.2;
      }
      y -= 8;
    }
    y -= 8;
    y = text(p, 'Built for long documents', M, y, { font: bold, size: 12, color: ACCENT, advance: 22 });
    y = para(p, 'Large files open lazily: only the pages near the viewport are rendered, and thumbnails fill in as you scroll. A 120-page report stays responsive on a laptop, and structural edits — reordering, rotating, extracting — are applied as one rebuild so repeated saves never stack.', y);
    footer(p, 2);
  }

  /* Page 3 */
  {
    const p = addPage();
    let y = eyebrow(p, 'SECTION 2', 782);
    y = text(p, 'Customer research', M, y, { font: bold, size: 20, advance: 30 });
    y = para(p, 'We interviewed 24 teams across legal, design and operations during November. The clearest theme was trust: people want to know exactly what changed in a document before they send it, and they want the original file to remain recoverable if something goes wrong.', y);
    y -= 12;
    p.drawRectangle({ x: M, y: y - 76, width: CW, height: 84, color: PANEL });
    p.drawRectangle({ x: M, y: y - 76, width: 3, height: 84, color: ACCENT });
    para(p, '“I do not need another place to store files. I need the edit I just made to be verifiably in the file I send, and to be able to get yesterday’s copy back.”', y - 18, { x: M + 18, size: 11, font: italic, maxWidth: CW - 36, color: INK });
    p.drawText('— Operations lead, 140-person logistics team', { x: M + 18, y: y - 66, size: 8.5, font, color: MUTED });
    y -= 104;
    y = text(p, 'What teams asked for', M, y, { font: bold, size: 11.5, advance: 22 });
    y = table(p, y, ['Request', 'Priority', 'Status'], [
      ['Proof that redactions removed the text', 'High', 'Shipped in Q4'],
      ['Reusable prompts for repeat reviews', 'High', 'Shipped in Q4'],
      ['Unattended batch processing', 'Medium', 'Shipped in Q4'],
      ['Archive-ready PDF/A export', 'Medium', 'Planned for Q1'],
    ], [270, 100, 140]);
    y -= 14;
    y = para(p, 'The pattern is consistent: teams value verification over automation. Features that show their work — page citations, before-and-after previews, a readable audit trail — are adopted faster than features that hide the steps.', y);
    footer(p, 3);
  }

  /* Page 4 */
  {
    const p = addPage();
    let y = eyebrow(p, 'SECTION 3', 782);
    y = text(p, 'Priorities for Q1', M, y, { font: bold, size: 20, advance: 30 });
    y = para(p, 'The first quarter focuses on finishing the trust story and removing the remaining rough edges in conversion and accessibility workflows.', y);
    y -= 18;
    const items = [
      ['Accessibility authoring.', 'Complete the checker with safe repairs and an accessible export profile, then validate against real assistive technology.'],
      ['Conversion fidelity.', 'Improve table and list recovery in the Word converter, and add a side-by-side preview before the file is written.'],
      ['Review at scale.', 'Let reviewers compare two versions of the same document visually, with changed regions highlighted beside the text diff.'],
      ['Onboarding.', 'Add three guided recipes — redact, compare, and convert — that open a sample file and walk through the steps in place.'],
    ];
    let n = 1;
    for (const [lead, body] of items) {
      p.drawText(String(n), { x: M, y: y - 1, size: 12, font: bold, color: ACCENT });
      const lines = wrap(lead + ' ' + body, font, 10.5, CW - 26);
      let first = true;
      for (const ln of lines) {
        if (first) {
          p.drawText(lead, { x: M + 22, y, size: 10.5, font: bold, color: INK });
          const lw = bold.widthOfTextAtSize(lead + ' ', 10.5);
          p.drawText(ln.slice(lead.length).trim(), { x: M + 22 + lw, y, size: 10.5, font, color: INK });
          first = false;
        } else {
          p.drawText(ln, { x: M + 22, y, size: 10.5, font, color: INK });
        }
        y -= 15.2;
      }
      y -= 10;
      n++;
    }
    y -= 12;
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: RULE });
    y -= 22;
    y = para(p, 'Thank you to every team that shared their workflow this quarter. The full data appendix and interview notes are available in the shared workspace.', y, { color: MUTED, size: 9.5 });
    footer(p, 4);
  }

  doc.setTitle('Quarterly Product Report — Q4 2026');
  doc.setAuthor('Orbit Studio');
  doc.setSubject('Q4 2026 product report');
  doc.setKeywords(['product', 'report', 'Q4 2026']);
  doc.setCreator('Orbit Studio');
  doc.setProducer('Orbit Studio');
  fs.writeFileSync(file, await doc.save());
}

await buildSample(SAMPLE);

/* ── Launch the app ──────────────────────────────────────────────────────── */

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-readme-shot-'));
const childEnv = { ...process.env };
delete childEnv.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`, SAMPLE], { cwd: ROOT, env: childEnv });
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});

const list = await (async () => {
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const t = (await r.json()).find((x) => x.type === 'page' && x.url.includes('index.html'));
      if (t) return t;
    } catch { /* port not up yet */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
})();
if (!list) { console.log('SHOT_FAIL no renderer target'); child.kill(); process.exit(1); }

const ws = new WebSocket(list.webSocketDebuggerUrl);
let mid = 0;
const pending = new Map();
function send(method, params) {
  return new Promise((res, rej) => {
    const id = ++mid;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  }
});
await new Promise((r) => ws.addEventListener('open', r));
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 80; i++) {
  if (await ev('!!window.__aipdfBooted')) break;
  await sleep(300);
}
// Wait until the sample document is open and painted.
for (let i = 0; i < 80; i++) {
  const ready = await ev(`(() => {
    const c = [...document.querySelectorAll('.page canvas')].find(x => x.width > 0);
    return !!c && (document.querySelector('.tab.active')?.textContent || '').includes('orbit');
  })()`);
  if (ready) break;
  await sleep(300);
}

// A desktop-sized viewport — the app's native default window is 1440x900.
await send('Emulation.setDeviceMetricsOverride', { ...VIEW, mobile: false });
await sleep(2600);

// Fresh profile starts light; make sure.
for (let i = 0; i < 3; i++) {
  if ((await ev('document.documentElement.dataset.theme')) === 'light') break;
  await ev(`document.getElementById('btnTheme').click()`);
  await sleep(700);
}
await sleep(900);

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  console.log('WROTE ' + file + ' (' + fs.statSync(file).size + ' bytes)');
}

console.log('STATE ' + await ev(`JSON.stringify({
  pages: document.querySelectorAll('.page').length,
  tab: (document.querySelector('.tab.active')?.textContent || '').trim(),
  ver: (document.getElementById('brandVer') || {}).textContent,
  theme: document.documentElement.dataset.theme,
  vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio,
})`));

await shot('aipdf-editor.png');

// Dark theme through the real title-bar button.
await ev(`document.getElementById('btnTheme').click()`);
await sleep(1400);
await shot('aipdf-editor-dark.png');

// Documents ribbon tab (light) — shows the batch / automation tool catalogue.
await ev(`document.getElementById('btnTheme').click()`);
await sleep(1100);
await ev(`(() => { const b = [...document.querySelectorAll('#modeTabs .mode-tab')].find(x => x.textContent.trim() === 'Documents'); if (b) b.click(); })()`);
await sleep(900);
await shot('aipdf-editor-documents.png');

ws.close();
child.kill();
process.exit(0);
