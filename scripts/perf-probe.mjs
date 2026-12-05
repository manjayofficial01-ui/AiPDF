#!/usr/bin/env node
/**
 * perf-probe.mjs — measured native performance for the competitive gap analysis.
 *
 * Method (native Electron app, so CWV do not apply; startup / working set /
 * document-open are the comparable measures):
 *   - cold start : fresh os.tmpdir() profile, launch -> __aipdfBooted -> first rAF
 *   - warm start : the SAME profile reused across runs
 *   - cold open  : fresh profile, the PDF passed on the command line ->
 *                  __aipdfBooted -> the document canvas carries real ink
 *   - memory     : working set of the WHOLE electron.exe process tree, walked
 *                  recursively, plus a per-process / per-role breakdown
 *
 * Two fixtures are measured, both written to the OS temp directory (never into
 * the repository):
 *   - text  : the comparable 300-page text fixture (unchanged)
 *   - image : a 300-page image-heavy fixture — every page carries a real
 *              1240x1754 JPEG raster (scan-like content + grain), no text layer
 *
 * Artifact: docs/PERF-BASELINE.json  (evidence id E-PERF-*).
 * Override the output with AIPDF_PERF_OUT.
 *
 *   npm run perf:probe
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { electronPath, launchElectron, freePort, stopProcessTree } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.AIPDF_PERF_OUT
  ? path.resolve(process.env.AIPDF_PERF_OUT)
  : path.join(ROOT, 'docs', 'PERF-BASELINE.json');

export const FIXTURE_DIR = path.join(os.tmpdir(), 'aipdf-perf-fixtures');
export const PAGES = 300;
export const IMAGE_W = 1240;
export const IMAGE_H = 1754;
export const JPEG_QUALITY = 55;
/* How long the app is given to settle after the first painted frame before the
 * footprint is measured a second time (document scenarios only). */
export const SETTLE_MS = 10000;
/* Bump when the fixture generator changes so the cached copy is rebuilt. */
export const FIXTURE_VERSION = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const median = (a) => {
  const s = [...a].filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((x, y) => x - y);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const round1 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/* ── fixture cache ──────────────────────────────────────────────────────── */
const manifestPath = () => path.join(FIXTURE_DIR, 'manifest.json');
const spec = () => ({ version: FIXTURE_VERSION, pages: PAGES, imageWidth: IMAGE_W, imageHeight: IMAGE_H, jpegQuality: JPEG_QUALITY, generator: 'perf-probe.mjs' });

function readManifest() {
  try { return JSON.parse(fs.readFileSync(manifestPath(), 'utf8')); } catch { return null; }
}

function fixtureUsable(entry) {
  if (!entry || !entry.path) return false;
  try {
    const st = fs.statSync(entry.path);
    return st.isFile() && st.size === entry.bytes;
  } catch { return false; }
}

/* ── the comparable 300-page text fixture ───────────────────────────────── */
async function buildTextFixture(pages = PAGES) {
  const out = path.join(FIXTURE_DIR, `text-${pages}p.pdf`);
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
  return { path: out, bytes: fs.statSync(out).size, pages, kind: 'text' };
}

/* ── the 300-page image-heavy fixture ───────────────────────────────────── */
/* A deterministic PRNG so the fixture is byte-reproducible. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* One canvas is reused for every page: a fresh 1240x1754 canvas is ~8.7 MB of
 * native (skia) memory, and 300 of them alive at once exhausts it. */
let pageCanvas = null;
function pageContext() {
  if (!pageCanvas) pageCanvas = createCanvas(IMAGE_W, IMAGE_H);
  return pageCanvas.getContext('2d');
}

/** One scan-like page: paper, text blocks, and per-pixel grain (so JPEG cannot
 *  collapse it to nothing). No transparency — JPEG has no alpha channel. */
function scannedPage(seed) {
  const rnd = mulberry32(seed);
  const ctx = pageContext();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#f3f0e7';
  ctx.fillRect(0, 0, IMAGE_W, IMAGE_H);
  ctx.fillStyle = 'rgba(28,28,30,0.86)';
  ctx.fillRect(120, 104, 380 + Math.floor(rnd() * 220), 20);
  let y = 176;
  for (let l = 0; l < 52 && y < IMAGE_H - 150; l++) {
    const w = 320 + Math.floor(rnd() * 760);
    ctx.fillStyle = `rgba(24,24,26,${(0.45 + rnd() * 0.45).toFixed(3)})`;
    ctx.fillRect(120, y, w, 6 + Math.floor(rnd() * 5));
    y += 24 + Math.floor(rnd() * 7);
  }
  /* scanner grain: per-pixel luminance jitter over the whole page */
  const img = ctx.getImageData(0, 0, IMAGE_W, IMAGE_H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 52;
    const r = d[i] + n;
    const g = d[i + 1] + n;
    const b = d[i + 2] + n;
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  ctx.putImageData(img, 0, 0);
  return pageCanvas;
}

async function buildImageFixture(pages = PAGES) {
  const out = path.join(FIXTURE_DIR, `image-${pages}p.pdf`);
  const doc = await PDFDocument.create();
  const perPage = [];
  for (let i = 1; i <= pages; i++) {
    const canvas = scannedPage(1000 + i);
    const jpg = canvas.encodeSync('jpeg', JPEG_QUALITY);
    perPage.push(jpg.length);
    const img = await doc.embedJpg(jpg);
    const p = doc.addPage([595, 842]);
    p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  }
  const bytes = await doc.save();
  fs.writeFileSync(out, bytes);
  const sorted = [...perPage].sort((a, b) => a - b);
  return {
    path: out,
    bytes: fs.statSync(out).size,
    pages,
    kind: 'image-heavy',
    imageWidth: IMAGE_W,
    imageHeight: IMAGE_H,
    jpegQuality: JPEG_QUALITY,
    textLayerBytes: 0,
    perPageImageBytes: {
      min: sorted[0],
      median: median(sorted),
      max: sorted[sorted.length - 1],
      total: perPage.reduce((a, b) => a + b, 0),
    },
    bytesPerPage: Math.round(fs.statSync(out).size / pages),
  };
}

/** Build both fixtures, reusing the cached copies when they are intact. */
export async function buildFixtures({ rebuild = false } = {}) {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const man = readManifest();
  const sameSpec = man && JSON.stringify(man.spec) === JSON.stringify(spec());
  let text = sameSpec && !rebuild && fixtureUsable(man.fixtures?.text) ? man.fixtures.text : null;
  let image = sameSpec && !rebuild && fixtureUsable(man.fixtures?.image) ? man.fixtures.image : null;
  if (!text) text = await buildTextFixture(PAGES);
  if (!image) image = await buildImageFixture(PAGES);
  const out = { spec: spec(), fixtures: { text, image }, builtAt: new Date().toISOString() };
  fs.writeFileSync(manifestPath(), JSON.stringify(out, null, 2));
  return out.fixtures;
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

export async function connect(wsUrl, timeoutMs = 180000) {
  const ws = new WebSocket(wsUrl);
  let mid = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    }
  });
  await new Promise((r) => ws.addEventListener('open', r));
  const send = (method, params, callTimeoutMs = timeoutMs) => new Promise((res, rej) => {
    const id = ++mid;
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`CDP timeout ${method}`)); }, callTimeoutMs);
    pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const out = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  };
  return { ws, ev, send, close: () => ws.close() };
}

/* ── the whole process tree, walked recursively ─────────────────────────── */
function processSnapshot() {
  return new Promise((resolve) => {
    const ps = spawn('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize,PrivatePageCount,CommandLine | ConvertTo-Json -Compress -Depth 2'],
    { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    let out = '';
    ps.stdout.on('data', (d) => { out += d; });
    ps.on('close', () => {
      try {
        const j = JSON.parse(out.trim());
        resolve(Array.isArray(j) ? j : [j]);
      } catch { resolve([]); }
    });
  });
}

function descendants(snapshot, rootPid) {
  const byParent = new Map();
  for (const p of snapshot) {
    const parent = Number(p.ParentProcessId);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(p);
  }
  const out = [];
  const seen = new Set();
  const stack = [Number(rootPid)];
  while (stack.length) {
    const pid = stack.pop();
    for (const child of byParent.get(pid) || []) {
      const cid = Number(child.ProcessId);
      if (seen.has(cid)) continue;
      seen.add(cid);
      out.push(child);
      stack.push(cid);
    }
  }
  return out;
}

/** Role from the Chromium `--type=` switch. Never guessed: a process whose
 *  command line does not name a type (and is not the root) is `unknown`. */
export function classifyRole(proc, rootPid) {
  const pid = Number(proc.ProcessId);
  if (pid === Number(rootPid)) return 'main';
  const cmd = String(proc.CommandLine || '');
  const m = cmd.match(/--type=([a-z0-9_-]+)/i);
  if (!m) return 'unknown';
  const type = m[1].toLowerCase();
  if (type === 'renderer') return 'renderer';
  if (type === 'gpu-process') return 'gpu';
  if (type === 'utility' || type === 'broker' || type === 'zygote') return 'utility';
  return 'other';
}

/** Re-query until the descendant set stops growing, then report the tree. */
export async function measureTree(rootPid) {
  let snap = await processSnapshot();
  let tree = descendants(snap, rootPid);
  const root = snap.find((p) => Number(p.ProcessId) === Number(rootPid));
  let stable = false;
  for (let i = 0; i < 4 && !stable; i++) {
    await sleep(200);
    const next = await processSnapshot();
    const nextTree = descendants(next, rootPid);
    const a = tree.map((p) => Number(p.ProcessId)).sort().join(',');
    const b = nextTree.map((p) => Number(p.ProcessId)).sort().join(',');
    snap = next;
    tree = nextTree;
    stable = a === b;
  }
  const all = root ? [root, ...tree] : tree;
  const processes = all.map((p) => {
    const cmd = String(p.CommandLine || '');
    const typeMatch = cmd.match(/--type=([a-z0-9_-]+)/i);
    return {
      pid: Number(p.ProcessId),
      parentPid: Number(p.ParentProcessId),
      name: p.Name || null,
      chromiumType: typeMatch ? typeMatch[1] : null,
      role: classifyRole(p, rootPid),
      workingSetMb: round1(Number(p.WorkingSetSize || 0) / 1048576),
      privateMb: round1(Number(p.PrivatePageCount || 0) / 1048576),
      exe: (cmd.match(/^"([^"]+)"/) || cmd.match(/^(\S+\.exe)/i) || [])[1] || null,
      cmdTail: cmd.length > 220 ? cmd.slice(0, 220) + '…' : cmd,
    };
  });
  const totalWorkingSetMb = round1(processes.reduce((a, p) => a + (p.workingSetMb || 0), 0));
  const totalPrivateMb = round1(processes.reduce((a, p) => a + (p.privateMb || 0), 0));
  const byRole = new Map();
  for (const p of processes) {
    if (!byRole.has(p.role)) byRole.set(p.role, { role: p.role, mb: 0, privateMb: 0, count: 0 });
    const r = byRole.get(p.role);
    r.mb += p.workingSetMb || 0;
    r.privateMb += p.privateMb || 0;
    r.count += 1;
  }
  const roles = [...byRole.values()].map((r) => ({
    role: r.role,
    mb: round1(r.mb),
    privateMb: round1(r.privateMb),
    count: r.count,
    share: totalWorkingSetMb ? Math.round((r.mb / totalWorkingSetMb) * 1000) / 1000 : null,
  })).sort((a, b) => (b.mb || 0) - (a.mb || 0));
  return {
    totalWorkingSetMb,
    totalPrivateMb,
    procs: processes.length,
    roles,
    processes: processes.sort((a, b) => (b.workingSetMb || 0) - (a.workingSetMb || 0)),
  };
}

/* ── one launch ─────────────────────────────────────────────────────────── */
/* Waits until the document canvas carries real ink (a rendered page, not an
 * empty canvas). Returns the wall-clock ms at which the ink appeared. */
const INK_WATCHER = (timeoutMs) => `(async () => {
  const deadline = Date.now() + ${timeoutMs};
  while (Date.now() < deadline) {
    const c = document.querySelector('canvas.pdf');
    if (c && c.width > 8 && c.height > 8) {
      try {
        const g = c.getContext('2d');
        const w = Math.min(c.width, 600), h = Math.min(c.height, 600);
        const px = g.getImageData(0, 0, w, h).data;
        let ink = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] < 245 || px[i+1] < 245 || px[i+2] < 245) ink++;
        if (ink > 50) return { painted: true, ink, at: Date.now(), canvas: [c.width, c.height] };
      } catch (e) { /* not readable yet */ }
    }
    await new Promise((r) => requestAnimationFrame(r));
  }
  return { painted: false, ink: 0, at: Date.now(), canvas: null };
})()`;

export async function runLaunch({ label, profile, file, wantDoc, extraArgs = [] }) {
  const port = await freePort();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  // Argument order matters: the file must follow the flags, matching the
  // working pattern in scripts/review-trials-repro.mjs.
  const args = ['.', `--user-data-dir=${profile}`, ...extraArgs];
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
  let rendererBootMs = null;
  for (let i = 0; i < 250 && tBooted === null; i++) {
    try {
      const s = await cdp.ev('(() => ({ booted: !!window.__aipdfBooted, now: performance.now(), origin: performance.timeOrigin }))()');
      if (s && s.booted) {
        tBooted = Date.now();
        /* The renderer's own clock from the start of the document load to the
         * app being ready. Unlike the wall clock it excludes the OS paging in
         * the ~250 MB Electron distribution, so it is the app's own work and
         * stays stable when the machine is busy. It over-reports by at most
         * the 100 ms poll interval. */
        rendererBootMs = Math.round(s.now);
      } else await sleep(100);
    } catch { await sleep(150); }
  }

  let raf = null;
  let tFrame = null;
  if (!wantDoc) {
    raf = await cdp.ev('new Promise((res) => { const t = setTimeout(() => res("NO-RAF"), 8000); requestAnimationFrame(() => { clearTimeout(t); res("rafOK"); }); })');
    tFrame = Date.now();
  }

  let docOpen = null;
  let tPaint = null;
  if (wantDoc) {
    // Start the ink watcher first, so the first real paint is caught even if it
    // lands before the document-open bookkeeping below has finished. Opening a
    // document from the command line reloads the renderer, which destroys the
    // execution context, so a failed evaluation is retried.
    const inkPromise = (async () => {
      let last = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const ink = await cdp.ev(INK_WATCHER(180000));
          if (ink && ink.painted) return ink;
          last = ink;
          if (ink && ink.at && !ink.painted) break;
        } catch (e) {
          last = { painted: false, ink: 0, at: null, error: String(e.message || e) };
          await sleep(300);
        }
      }
      return last;
    })();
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
    const ink = await inkPromise;
    if (ink && ink.at) tPaint = ink.at;
    const jsHeap = await cdp.ev('(() => { const m = performance.memory; return m ? { usedJsHeapMb: Math.round(m.usedJSHeapSize / 1048576 * 10) / 10, totalJsHeapMb: Math.round(m.totalJSHeapSize / 1048576 * 10) / 10 } : null; })()').catch(() => null);
    docOpen = {
      ...opened,
      painted: !!(ink && ink.painted),
      inkPixels: ink ? ink.ink : 0,
      canvas: ink ? ink.canvas : null,
      paintError: ink && ink.error ? ink.error : null,
      jsHeap: jsHeap || null,
    };
  }

  const tree = await measureTree(child.pid);
  /* A document scenario keeps working after the first paint (the thumbnail
   * strip renders page rasters), so the footprint is measured a second time
   * after a settle window. For the image-heavy fixture that window holds the
   * transient peak; the text fixture is flat across it. */
  let settledTree = null;
  if (wantDoc) {
    await sleep(SETTLE_MS);
    settledTree = await measureTree(child.pid);
  }
  cdp.close();
  stopProcessTree(child);
  await sleep(1200);
  return {
    label,
    bootedMs: tBooted ? tBooted - t0 : null,
    rendererBootMs,
    firstFrameMs: tFrame ? tFrame - t0 : null,
    bootToPaintMs: tPaint && tBooted ? tPaint - tBooted : null,
    paintMs: tPaint ? tPaint - t0 : null,
    cdpReadyMs: tCdp - t0,
    raf,
    docOpen,
    workingSetMb: tree.totalWorkingSetMb,
    privateMb: tree.totalPrivateMb,
    settledWorkingSetMb: settledTree ? settledTree.totalWorkingSetMb : null,
    settledPrivateMb: settledTree ? settledTree.totalPrivateMb : null,
    electronProcs: tree.procs,
    tree,
    settledTree,
  };
}

/* ── role aggregation over several runs ─────────────────────────────────── */
export function aggregateRoles(runs) {
  const perRole = new Map();
  for (const r of runs) {
    if (!r || !r.tree) continue;
    for (const role of r.tree.roles) {
      if (!perRole.has(role.role)) perRole.set(role.role, { role: role.role, mb: [], share: [], privateMb: [], count: [] });
      const e = perRole.get(role.role);
      e.mb.push(role.mb);
      e.share.push(role.share);
      e.privateMb.push(role.privateMb);
      e.count.push(role.count);
    }
  }
  return [...perRole.values()].map((e) => ({
    role: e.role,
    mb: round1(median(e.mb)),
    privateMb: round1(median(e.privateMb)),
    share: Math.round((median(e.share) || 0) * 1000) / 1000,
    count: median(e.count),
  })).sort((a, b) => (b.mb || 0) - (a.mb || 0));
}

/* ── idle-footprint experiments (G15) ───────────────────────────────────── */
/* Each candidate is a Chromium command-line switch set. None of them change
 * application source: they are exactly what a parent-owned main.js change
 * would append, measured before anybody touches the app. */
export const FOOTPRINT_CANDIDATES = [
  { label: 'baseline', switches: [] },
  { label: 'disable-gpu', switches: ['--disable-gpu'] },
  { label: 'disable-gpu-compositing', switches: ['--disable-gpu', '--disable-gpu-compositing', '--disable-software-rasterizer'] },
  { label: 'in-process-gpu', switches: ['--in-process-gpu'] },
  { label: 'single-renderer', switches: ['--renderer-process-limit=1'] },
  { label: 'no-background-services', switches: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-default-browser-check', '--disable-domain-reliability', '--disable-client-side-phishing-detection'] },
];

/* ── the summary block (a pure function of the raw runs) ────────────────── */
export function deriveSummary(results) {
  const pick = (arr, k) => arr.map((r) => r[k]).filter((v) => typeof v === 'number');
  const idleRuns = [...results.cold, ...results.warm];
  return {
    /* kept from the committed baseline so the numbers stay comparable */
    coldBootMsMedian: median(pick(results.cold, 'bootedMs')),
    coldFrameMsMedian: median(pick(results.cold, 'firstFrameMs')),
    coldRendererBootMsMedian: median(pick(results.cold, 'rendererBootMs')),
    warmBootMsMedian: median(pick(results.warm, 'bootedMs')),
    warmFrameMsMedian: median(pick(results.warm, 'firstFrameMs')),
    warmRendererBootMsMedian: median(pick(results.warm, 'rendererBootMs')),
    idleWorkingSetMbMedian: round1(median([...pick(results.cold, 'workingSetMb'), ...pick(results.warm, 'workingSetMb')])),
    largeDocOpenMs: pick(results.large, 'bootedMs'),
    largeDocPages: results.large.map((r) => r.docOpen?.pages ?? null),
    largeDocWorkingSetMb: pick(results.large, 'workingSetMb'),
    /* new: the 300-page text fixture, measured boot -> first painted frame */
    textOpenBootMs: pick(results.large, 'bootedMs'),
    textOpenPaintMs: pick(results.large, 'paintMs'),
    textOpenBootToPaintMs: pick(results.large, 'bootToPaintMs'),
    textOpenWorkingSetMb: pick(results.large, 'workingSetMb'),
    textOpenPrivateMb: pick(results.large, 'privateMb'),
    /* new: the 300-page image-heavy fixture */
    imageOpenBootMs: pick(results.imageOpen, 'bootedMs'),
    imageOpenPaintMs: pick(results.imageOpen, 'paintMs'),
    imageOpenBootToPaintMs: pick(results.imageOpen, 'bootToPaintMs'),
    imageOpenWorkingSetMb: pick(results.imageOpen, 'workingSetMb'),
    imageOpenPrivateMb: pick(results.imageOpen, 'privateMb'),
    imageOpenPages: results.imageOpen.map((r) => r.docOpen?.pages ?? null),
    imageOpenPainted: results.imageOpen.map((r) => !!r.docOpen?.painted),
    /* new: idle-footprint breakdown */
    idlePrivateMbMedian: round1(median([...pick(results.cold, 'privateMb'), ...pick(results.warm, 'privateMb')])),
    idleRoles: aggregateRoles(idleRuns),
    imageDocRoles: aggregateRoles(results.imageOpen),
    textDocRoles: aggregateRoles(results.large),
    /* new: the same numbers 10 s after the first painted frame — the transient
     * peak of a document scenario (the image-heavy fixture keeps rendering
     * page rasters after the first paint) */
    textOpenSettledWorkingSetMb: pick(results.large, 'settledWorkingSetMb'),
    textOpenSettledPrivateMb: pick(results.large, 'settledPrivateMb'),
    imageOpenSettledWorkingSetMb: pick(results.imageOpen, 'settledWorkingSetMb'),
    imageOpenSettledPrivateMb: pick(results.imageOpen, 'settledPrivateMb'),
    textDocSettledRoles: aggregateRoles(results.large.map((r) => ({ tree: r.settledTree })).filter((r) => r.tree)),
    imageDocSettledRoles: aggregateRoles(results.imageOpen.map((r) => ({ tree: r.settledTree })).filter((r) => r.tree)),
  };
}

/* ── machine description ────────────────────────────────────────────────── */function machineInfo() {
  try {
    const ps = spawnSync('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model,TotalPhysicalMemory | ConvertTo-Json -Compress;'
      + 'Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfLogicalProcessors | ConvertTo-Json -Compress;'
      + 'Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version | ConvertTo-Json -Compress']);
    const lines = String(ps.stdout || '').split(/\r?\n/).filter(Boolean);
    const parsed = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const sys = parsed[0] || {};
    const cpu = parsed[1] || {};
    const osInfo = parsed[2] || {};
    return {
      manufacturer: sys.Manufacturer || null,
      model: sys.Model || null,
      ramGb: sys.TotalPhysicalMemory ? Math.round((sys.TotalPhysicalMemory / 1073741824) * 10) / 10 : null,
      cpu: cpu.Name || null,
      logicalCores: cpu.NumberOfLogicalProcessors || null,
      os: osInfo.Caption ? `${osInfo.Caption} ${osInfo.Version || ''}`.trim() : null,
    };
  } catch { return null; }
}

/* ── main ───────────────────────────────────────────────────────────────── */
export async function main() {
  const fixtures = await buildFixtures({ rebuild: process.env.AIPDF_PERF_REBUILD === '1' });
  const results = {
    meta: {
      when: new Date().toISOString(),
      platform: `${process.platform} ${process.arch}`,
      node: process.version,
      electron: path.basename(electronPath()),
      electronVersion: process.env.npm_package_devDependencies_electron || 'see package.json (electron ^33.4.11)',
      machine: machineInfo(),
      runs: { cold: 3, warm: 3, textOpen: 2, imageOpen: 2, footprintCandidates: FOOTPRINT_CANDIDATES.length, footprintRunsPerCandidate: 2 },
      fixture: { pages: fixtures.text.pages, bytes: fixtures.text.bytes },
      fixtures: {
        text: fixtures.text,
        image: fixtures.image,
      },
      method: {
        cold: 'fresh os.tmpdir() profile per run; launch -> __aipdfBooted -> first requestAnimationFrame',
        warm: 'one profile reused for all warm runs',
        open: 'fresh os.tmpdir() profile per run; the PDF is passed on the command line; the clock stops when the document canvas carries real ink',
        memory: 'working set (WorkingSetSize) and private bytes (PrivatePageCount) of the whole electron.exe tree, descendants walked recursively and re-queried until the set stopped growing',
        median: 'median over the runs of a scenario',
      },
    },
    cold: [],
    warm: [],
    large: [],
    imageOpen: [],
    footprint: { baseline: null, candidates: [] },
  };

  const freshProfile = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `aipdf-perf-${tag}-`));

  if (!process.env.SKIP_BASELINE) {
    for (let i = 0; i < 3; i++) {
      results.cold.push(await runLaunch({ label: `cold-${i + 1}`, profile: freshProfile('cold'), file: null, wantDoc: false }));
    }
    const warmProfile = freshProfile('warm');
    for (let i = 0; i < 3; i++) {
      results.warm.push(await runLaunch({ label: `warm-${i + 1}`, profile: warmProfile, file: null, wantDoc: false }));
    }
  }

  // 300-page TEXT fixture (the comparable baseline).
  for (let i = 0; i < 2; i++) {
    results.large.push(await runLaunch({ label: `large-${i + 1}`, profile: freshProfile('doc'), file: fixtures.text.path, wantDoc: true }));
  }
  // 300-page IMAGE-HEAVY fixture.
  for (let i = 0; i < 2; i++) {
    results.imageOpen.push(await runLaunch({ label: `image-${i + 1}`, profile: freshProfile('img'), file: fixtures.image.path, wantDoc: true }));
  }

  /* ── idle footprint candidates (G15): before/after, measured ─────────── */
  const idleRuns = [...results.cold, ...results.warm];
  const baselineMb = median(idleRuns.map((r) => r.workingSetMb));
  results.footprint.baseline = {
    label: 'baseline (no extra switches)',
    idleWorkingSetMbMedian: round1(baselineMb),
    idlePrivateMbMedian: round1(median(idleRuns.map((r) => r.privateMb))),
    roles: aggregateRoles(idleRuns),
    note: 'the idle tree of the shipped app — the number the >= 25% target is measured against',
  };
  if (!process.env.SKIP_FOOTPRINT) {
    for (const cand of FOOTPRINT_CANDIDATES) {
      const runs = [];
      for (let i = 0; i < 2; i++) {
        runs.push(await runLaunch({ label: `${cand.label}-${i + 1}`, profile: freshProfile('fp'), file: null, wantDoc: false, extraArgs: cand.switches }));
      }
      const mb = median(runs.map((r) => r.workingSetMb));
      results.footprint.candidates.push({
        label: cand.label,
        switches: cand.switches,
        idleWorkingSetMbMedian: round1(mb),
        idlePrivateMbMedian: round1(median(runs.map((r) => r.privateMb))),
        procs: median(runs.map((r) => r.electronProcs)),
        roles: aggregateRoles(runs),
        deltaPct: baselineMb ? Math.round(((mb - baselineMb) / baselineMb) * 1000) / 10 : null,
        runs,
      });
    }
    /* If a candidate wins by >= 25%, prove the 300-page open does not regress
     * under it before it is called a safe fix. */
    const best = results.footprint.candidates
      .filter((c) => c.label !== 'baseline' && c.idleWorkingSetMbMedian != null)
      .sort((a, b) => a.idleWorkingSetMbMedian - b.idleWorkingSetMbMedian)[0];
    if (best && baselineMb && best.idleWorkingSetMbMedian <= baselineMb * 0.75) {
      const openRuns = [];
      for (let i = 0; i < 2; i++) {
        openRuns.push(await runLaunch({ label: `${best.label}-image-${i + 1}`, profile: freshProfile('fpo'), file: fixtures.image.path, wantDoc: true, extraArgs: best.switches }));
      }
      results.footprint.regressionCheck = {
        candidate: best.label,
        switches: best.switches,
        imageOpenBootToPaintMs: openRuns.map((r) => r.bootToPaintMs),
        imageOpenWorkingSetMb: openRuns.map((r) => r.workingSetMb),
        baselineImageOpenBootToPaintMs: results.imageOpen.map((r) => r.bootToPaintMs),
        baselineImageOpenWorkingSetMb: results.imageOpen.map((r) => r.workingSetMb),
        verdict: 'measured — see the numbers above',
      };
    }
  }

  results.summary = deriveSummary(results);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results.summary, null, 2));
  console.log('PERF_PROBE_WRITTEN ' + OUT);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
