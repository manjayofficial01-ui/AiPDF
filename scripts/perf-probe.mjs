#!/usr/bin/env node
/**
 * perf-probe.mjs — measured native performance for the competitive gap analysis.
 *
 * Method (native Electron app, so CWV do not apply; startup / RSS / document-open
 * are the comparable measures):
 *   - cold start : fresh os.tmpdir() profile, launch -> __aipdfBooted -> first rAF
 *   - warm start : the SAME profile reused across runs
 *   - large doc  : 300-page PDF, launch with the file -> doc opened -> page 1 painted
 *   - memory     : working set of the whole electron.exe process tree
 *
 * Artifact: docs/PERF-BASELINE.json  (evidence id E-PERF-*).
 * Override the output with AIPDF_PERF_OUT. The 300-page fixture is written to
 * the OS temp directory, never into the repository.
 *
 *   npm run perf:probe
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { electronPath, launchElectron, freePort, stopProcessTree } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.AIPDF_PERF_OUT
  ? path.resolve(process.env.AIPDF_PERF_OUT)
  : path.join(ROOT, 'docs', 'PERF-BASELINE.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/* ── build a 300-page stress document ───────────────────────────────────── */
async function buildLargePdf(pages = 300) {
  const out = path.join(os.tmpdir(), `aipdf-perf-${pages}p.pdf`);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`AiPDF Editor performance fixture - page ${i} of ${pages}`, { x: 56, y: 780, size: 14, font, color: rgb(0.1, 0.1, 0.1) });
    for (let l = 0; l < 28; l++) {
      p.drawText(`Row ${l + 1}: The quick brown fox jumps over the lazy dog. 0123456789 - measurement line for rendering load.`, { x: 56, y: 740 - l * 20, size: 9, font, color: rgb(0.25, 0.25, 0.25) });
    }
  }
  fs.writeFileSync(out, await doc.save());
  return { path: out, bytes: fs.statSync(out).size, pages };
}

/* ── CDP plumbing ───────────────────────────────────────────────────────── */
async function findPage(port) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const page = (await r.json()).find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (page) return page;
    } catch { /* port not up yet */ }
    await sleep(200);
  }
  return null;
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let mid = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  });
  await new Promise((r) => ws.addEventListener('open', r));
  const send = (method, params) => new Promise((res, rej) => { const id = ++mid; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => {
    const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  return { ws, ev, close: () => ws.close() };
}

/* ── working set of the whole electron tree ─────────────────────────────── */
function treeWorkingSetMb(pid) {
  return new Promise((resolve) => {
    const ps = spawn('powershell', ['-NoProfile', '-Command',
      `$ids=@(${pid}); $all=Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${pid} -or $ids -contains $_.ParentProcessId };` +
      `$sum=0; $n=0; foreach($p in $all){ $sum += $p.WorkingSetSize; $n++ };` +
      `[pscustomobject]@{ mb=[math]::Round($sum/1MB,1); procs=$n } | ConvertTo-Json -Compress`], { windowsHide: true });
    let out = '';
    ps.stdout.on('data', (d) => { out += d; });
    ps.on('close', () => {
      try { const j = JSON.parse(out.trim().split('\n').pop()); resolve({ mb: Number(j.mb), procs: Number(j.procs) }); }
      catch { resolve({ mb: null, procs: null }); }
    });
  });
}

/* ── one launch ─────────────────────────────────────────────────────────── */
async function runLaunch({ label, profile, file, wantDoc }) {
  const port = await freePort();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // Argument order matters: the file must follow the flags, matching the
  // working pattern in scripts/review-trials-repro.mjs.
  const args = ['.', `--user-data-dir=${profile}`];
  if (file) args.push(file);
  args.push(`--remote-debugging-port=${port}`);
  const t0 = Date.now();
  const child = launchElectron(args, { cwd: ROOT, env });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const page = await findPage(port);
  const tCdp = Date.now();
  if (!page) { stopProcessTree(child); return { label, error: 'no renderer target' }; }
  const cdp = await connect(page.webSocketDebuggerUrl);

  let tBooted = null;
  for (let i = 0; i < 250 && tBooted === null; i++) {
    try { if (await cdp.ev('!!window.__aipdfBooted')) tBooted = Date.now(); else await sleep(100); }
    catch { await sleep(150); }
  }
  const raf = await cdp.ev('new Promise((res) => { const t = setTimeout(() => res("NO-RAF"), 8000); requestAnimationFrame(() => { clearTimeout(t); res("rafOK"); }); })');
  const tFrame = Date.now();

  let docOpen = null;
  if (wantDoc) {
    // Wait for the document to actually load before timing anything.
    let loaded = null;
    for (let i = 0; i < 150; i++) {
      try {
        loaded = await cdp.ev(`(async () => {
          const st = await import('/js/store.js');
          const d = st.activeDoc();
          return d && d.numPages ? { pages: d.numPages, name: d.name } : null;
        })()`);
      } catch { /* module still loading */ }
      if (loaded) break;
      await sleep(200);
    }
    const opened = await cdp.ev(`(async () => {
      const st = await import('/js/store.js');
      const d = st.activeDoc();
      return { pages: d ? d.numPages : 0, name: d ? d.name : null };
    })()`);
    // page 1 painted?
    const painted = await cdp.ev(`(async () => {
      const t = performance.now();
      const c = document.querySelector('canvas');
      if (!c) return { painted: false, ms: null, inkPixels: 0, canvas: null };
      const g = c.getContext('2d');
      const px = g.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 400)).data;
      let nonWhite = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] < 250 || px[i + 1] < 250 || px[i + 2] < 250) nonWhite++;
      return { painted: nonWhite > 50, ms: Math.round(performance.now() - t), inkPixels: nonWhite, canvas: [c.width, c.height] };
    })()`);
    docOpen = { ...opened, ...painted };
  }

  const mem = await treeWorkingSetMb(child.pid);
  cdp.close();
  stopProcessTree(child);
  await sleep(1200);
  return {
    label,
    bootedMs: tBooted ? tBooted - t0 : null,
    firstFrameMs: tFrame - t0,
    cdpReadyMs: tCdp - t0,
    raf,
    docOpen,
    workingSetMb: mem.mb,
    electronProcs: mem.procs,
  };
}

/* ── main ───────────────────────────────────────────────────────────────── */
const large = await buildLargePdf(300);
const results = { meta: { when: new Date().toISOString(), platform: `${process.platform} ${process.arch}`, node: process.version, electron: path.basename(electronPath()), fixture: { pages: large.pages, bytes: large.bytes } }, cold: [], warm: [], large: [] };

// cold: brand-new profile each time
if (!process.env.SKIP_BASELINE) {
  for (let i = 0; i < 3; i++) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-perf-cold-'));
    results.cold.push(await runLaunch({ label: `cold-${i + 1}`, profile, file: null, wantDoc: false }));
  }
  // warm: the same profile, three times
  const warmProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-perf-warm-'));
  for (let i = 0; i < 3; i++) {
    results.warm.push(await runLaunch({ label: `warm-${i + 1}`, profile: warmProfile, file: null, wantDoc: false }));
  }
}
// large document: fresh profile, file passed on the command line
for (let i = 0; i < 2; i++) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-perf-doc-'));
  results.large.push(await runLaunch({ label: `large-${i + 1}`, profile, file: large.path, wantDoc: true }));
}

const pick = (arr, k) => arr.map((r) => r[k]).filter((v) => typeof v === 'number');
results.summary = {
  coldBootMsMedian: median(pick(results.cold, 'bootedMs')),
  coldFrameMsMedian: median(pick(results.cold, 'firstFrameMs')),
  warmBootMsMedian: median(pick(results.warm, 'bootedMs')),
  warmFrameMsMedian: median(pick(results.warm, 'firstFrameMs')),
  idleWorkingSetMbMedian: median([...pick(results.cold, 'workingSetMb'), ...pick(results.warm, 'workingSetMb')]),
  largeDocOpenMs: pick(results.large, 'bootedMs'),
  largeDocPages: results.large.map((r) => r.docOpen?.pages ?? null),
  largeDocWorkingSetMb: pick(results.large, 'workingSetMb'),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.summary, null, 2));
console.log('PERF_PROBE_WRITTEN ' + OUT);
