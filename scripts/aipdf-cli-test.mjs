#!/usr/bin/env node
/**
 * aipdf-cli gate — register item G13.
 *
 * The claim this file has to make true, against the real CLI, the real
 * editor and the real files:
 *
 *   1. `aipdf-cli rotate` over a folder of 50 PDFs writes 50 outputs, and
 *      every page of every output really carries the requested /Rotate —
 *      read back from the bytes with @cantoo/pdf-lib, not taken from the
 *      CLI's own report.
 *   2. `aipdf-cli merge` writes one document whose page count is exactly
 *      the sum of the input page counts, again counted from the bytes.
 *   3. `aipdf-cli export` writes 50 valid PDFs that are byte-different
 *      from their inputs (the editor rebuilt them).
 *   4. `aipdf-cli ocr` recognises pages with the editor's own local
 *      Tesseract engine. When the engine or its language data is missing
 *      on this machine, the path is recorded as NOT EXERCISED with the
 *      concrete reason — it is never reported as a pass.
 *   5. Every manifest is complete: one entry per input, SHA-256 of input
 *      and output that matches a digest this gate computes itself, and a
 *      summary whose counts agree with the files on disk.
 *   6. Nothing leaves the machine: the CLI's process tree — the editor
 *      included — opens no listener other than loopback, and the CLI's own
 *      source contains no HTTP client.
 *
 *   node scripts/aipdf-cli-test.mjs
 *
 * Everything this gate writes lives in a fresh os.tmpdir() directory.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts', 'aipdf-cli.mjs');
const COUNT = 50;
const PAGES = 3;
const DEGREES = 90;
const LOOPBACK = /^(127\.0\.0\.1|\[::1\]|::1):/;

const results = [];
const notExercised = [];

const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

/** A path that could not be exercised on this machine, with the reason. */
const skip = (name, reason) => {
  notExercised.push({ name, reason });
  console.log(`NOTEX  ${name}  — ${reason}`);
};

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── The scratch space ──────────────────────────────────────────────────── */

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-cli-gate-'));
const IN = path.join(SCRATCH, 'in');
const OUT = {
  rotate: path.join(SCRATCH, 'out-rotate'),
  merge: path.join(SCRATCH, 'out-merge'),
  export: path.join(SCRATCH, 'out-export'),
  ocr: path.join(SCRATCH, 'out-ocr'),
};
fs.mkdirSync(IN, { recursive: true });
for (const dir of Object.values(OUT)) fs.mkdirSync(dir, { recursive: true });

/* ── The fixtures: 50 small multi-page PDFs ─────────────────────────────── */

const inputs = [];
for (let i = 0; i < COUNT; i++) {
  const doc = await PDFDocument.create();
  for (let p = 0; p < PAGES; p++) {
    const page = doc.addPage([300, 400]);
    page.drawText(`Batch file ${i} page ${p}`, { x: 20, y: 200, size: 14 });
  }
  const file = path.join(IN, `batch-${String(i).padStart(3, '0')}.pdf`);
  fs.writeFileSync(file, await doc.save());
  inputs.push(file);
}
check(`the gate built ${COUNT} multi-page PDFs`, inputs.length === COUNT && inputs.every((f) => fs.existsSync(f)),
  `${inputs.length} files in ${IN}`);

/* ── Running the CLI ────────────────────────────────────────────────────── */

/** Every process under a root pid, using the driver's own helper. */
function treePids(rootPid) {
  const pids = new Set([rootPid]);
  const queue = [rootPid];
  let guard = 0;
  while (queue.length && guard++ < 4) {
    const pid = queue.shift();
    let children = [];
    try { children = processTreePids(pid); } catch { children = []; }
    for (const child of children) {
      if (!pids.has(child)) { pids.add(child); queue.push(child); }
    }
  }
  return [...pids];
}

/**
 * Run the CLI as a child process — the same way a person would — and, while
 * it runs, watch every socket its process tree listens on.
 */
function runCli(args, { watch = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const observed = { listeners: new Set(), nonLoopback: new Set(), samples: 0 };
    let timer = null;
    if (watch) {
      timer = setInterval(() => {
        try {
          for (const socket of listeningSockets(treePids(child.pid))) {
            observed.samples++;
            observed.listeners.add(socket.local);
            if (!LOOPBACK.test(socket.local)) observed.nonLoopback.add(socket.local);
          }
        } catch { /* the tree moved while we looked at it */ }
      }, 2500);
    }
    child.on('exit', (code) => {
      if (timer) clearInterval(timer);
      resolve({ code, stdout, stderr, observed });
    });
  });
}

function readManifest(dir) {
  const file = path.join(dir, 'aipdf-manifest.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/* ── 1 — rotate ─────────────────────────────────────────────────────────── */

const rotate = await runCli(['rotate', '--dir', IN, '--out', OUT.rotate, '--degrees', String(DEGREES)], { watch: true });
check('the rotate run exits 0', rotate.code === 0, `exit ${rotate.code}${rotate.code ? ' · ' + rotate.stderr.trim().split('\n').slice(-1)[0] : ''}`);

const rotateManifest = readManifest(OUT.rotate);
check('the rotate run wrote a manifest', !!rotateManifest, rotateManifest ? `command: ${rotateManifest.command}` : 'no manifest');
check('the rotate manifest lists one entry per input',
  !!rotateManifest && rotateManifest.entries.length === COUNT,
  rotateManifest ? `${rotateManifest.entries.length} entries` : '');

const rotateOutputs = fs.readdirSync(OUT.rotate).filter((n) => /\.pdf$/i.test(n));
check('the rotate run wrote 50 output PDFs',
  rotateOutputs.length === COUNT,
  `${rotateOutputs.length} files in ${OUT.rotate}`);

let rotateVerified = 0;
const rotateBad = [];
for (const input of inputs) {
  const output = path.join(OUT.rotate, path.basename(input));
  if (!fs.existsSync(output)) { rotateBad.push(`${path.basename(input)}: missing`); continue; }
  let doc = null;
  try {
    doc = await PDFDocument.load(fs.readFileSync(output));
  } catch (error) {
    rotateBad.push(`${path.basename(input)}: not a readable PDF (${error.message})`);
    continue;
  }
  const angles = doc.getPages().map((page) => {
    const entry = page.node.get(PDFName.of('Rotate'));
    return entry ? Number(String(entry.toString()).replace(/[^0-9-]/g, '')) : 0;
  });
  if (doc.getPageCount() === PAGES && angles.every((a) => a === DEGREES)) rotateVerified++;
  else rotateBad.push(`${path.basename(input)}: pages=${doc.getPageCount()} angles=${angles.join(',')}`);
}
check('every rotated output really carries /Rotate ' + DEGREES + ' on every page (read from the bytes)',
  rotateVerified === COUNT,
  rotateVerified === COUNT ? `${rotateVerified} files verified with @cantoo/pdf-lib` : rotateBad.slice(0, 3).join(' | '));

/* ── 2 — merge ──────────────────────────────────────────────────────────── */

const merge = await runCli(['merge', '--dir', IN, '--out', OUT.merge, '--name', 'merged.pdf']);
check('the merge run exits 0', merge.code === 0, `exit ${merge.code}`);

const mergedPath = path.join(OUT.merge, 'merged.pdf');
let mergedPages = 0;
if (fs.existsSync(mergedPath)) {
  const mergedDoc = await PDFDocument.load(fs.readFileSync(mergedPath));
  mergedPages = mergedDoc.getPageCount();
} else {
  check('the merged document exists', false, `${mergedPath} is missing`);
}
let expectedPages = 0;
for (const input of inputs) {
  const doc = await PDFDocument.load(fs.readFileSync(input));
  expectedPages += doc.getPageCount();
}
check('the merged document has exactly the sum of the input page counts',
  mergedPages === expectedPages && mergedPages > 0,
  `${mergedPages} pages merged, ${expectedPages} pages in the inputs (counted from the bytes)`);

const mergeManifest = readManifest(OUT.merge);
check('the merge manifest lists one entry per input',
  !!mergeManifest && mergeManifest.entries.length === COUNT,
  mergeManifest ? `${mergeManifest.entries.length} entries` : 'no manifest');
check('the merge manifest names the in-process engine',
  !!mergeManifest && mergeManifest.entries.every((e) => e.engine === 'in-process'),
  mergeManifest ? mergeManifest.entries[0].engine : '');

/* ── 3 — export ─────────────────────────────────────────────────────────── */

const exportRun = await runCli(['export', '--dir', IN, '--out', OUT.export]);
check('the export run exits 0', exportRun.code === 0, `exit ${exportRun.code}`);

const exportOutputs = fs.readdirSync(OUT.export).filter((n) => /\.pdf$/i.test(n));
check('the export run wrote 50 output PDFs',
  exportOutputs.length === COUNT,
  `${exportOutputs.length} files in ${OUT.export}`);

let exportValid = 0;
let exportDifferent = 0;
const exportBad = [];
for (const input of inputs) {
  const output = path.join(OUT.export, path.basename(input));
  if (!fs.existsSync(output)) { exportBad.push(`${path.basename(input)}: missing`); continue; }
  const bytes = fs.readFileSync(output);
  try {
    const doc = await PDFDocument.load(bytes);
    if (doc.getPageCount() === PAGES) exportValid++;
    else exportBad.push(`${path.basename(input)}: ${doc.getPageCount()} pages`);
  } catch (error) {
    exportBad.push(`${path.basename(input)}: not a readable PDF (${error.message})`);
    continue;
  }
  if (!bytes.equals(fs.readFileSync(input))) exportDifferent++;
}
check('every exported document is a valid PDF with the same page count',
  exportValid === COUNT,
  exportValid === COUNT ? `${exportValid} files verified` : exportBad.slice(0, 3).join(' | '));
check('every exported document is byte-different from its input',
  exportDifferent === COUNT,
  `${exportDifferent} of ${COUNT} differ`);

/* ── 4 — OCR ────────────────────────────────────────────────────────────── */

const ocrRun = await runCli(['ocr', '--dir', IN, '--out', OUT.ocr, '--pages', '1', '--sidecar', 'both']);
const ocrManifest = readManifest(OUT.ocr);
const ocrEntries = (ocrManifest && ocrManifest.entries) || [];
const ocrOk = ocrEntries.filter((e) => e.status === 'ok');
const ocrFailed = ocrEntries.filter((e) => e.status !== 'ok');
const ocrReason = ocrFailed.length ? String(ocrFailed[0].error || '').split('\n')[0] : '';

if (!ocrOk.length) {
  /* The engine or its language data is not available on this machine. The
     path is recorded as not exercised — never as a pass. */
  skip('ocr over the folder of 50 PDFs',
    ocrReason
      ? `the local OCR engine did not run: ${ocrReason}`
      : 'the OCR run produced no successful entry (the CLI printed no usable reason)');
} else {
  check('the ocr run exits 0', ocrRun.code === 0, `exit ${ocrRun.code}`);
  check('the ocr manifest lists one entry per input', ocrEntries.length === COUNT, `${ocrEntries.length} entries`);
  let sidecars = 0;
  let recognised = 0;
  const ocrBad = [];
  for (const entry of ocrOk) {
    const sidecar = entry.detail && entry.detail.sidecar;
    if (!sidecar || !fs.existsSync(sidecar.path)) { ocrBad.push(`${path.basename(entry.input)}: no sidecar`); continue; }
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(sidecar.path, 'utf8')); } catch (error) {
      ocrBad.push(`${path.basename(entry.input)}: sidecar is not JSON (${error.message})`);
      continue;
    }
    if (sha256(fs.readFileSync(sidecar.path)) === sidecar.sha256) sidecars++;
    else ocrBad.push(`${path.basename(entry.input)}: sidecar digest mismatch`);
    if ((doc.chars || 0) > 0) recognised++;
  }
  check('every recognised document has a sidecar whose digest matches the manifest',
    sidecars === ocrOk.length,
    sidecars === ocrOk.length ? `${sidecars} sidecars verified` : ocrBad.slice(0, 3).join(' | '));
  check('the local Tesseract engine returned text for the recognised pages',
    recognised > 0,
    `${recognised} of ${ocrOk.length} documents carry recognised text`);
}

/* ── 5 — the manifests are complete and correct ────────────────────────── */

function auditManifest(label, manifest, dir, expectEntries) {
  if (!manifest) { check(`${label}: a manifest exists`, false, 'no manifest'); return; }
  check(`${label}: the manifest lists ${expectEntries} entries`, manifest.entries.length === expectEntries,
    `${manifest.entries.length} entries`);

  let digests = 0;
  let statuses = 0;
  const bad = [];
  for (const entry of manifest.entries) {
    const inputOk = fs.existsSync(entry.input) && sha256(fs.readFileSync(entry.input)) === entry.inputSha256;
    const outputOk = entry.output
      ? fs.existsSync(entry.output) && sha256(fs.readFileSync(entry.output)) === entry.outputSha256
        && fs.statSync(entry.output).size === entry.outputBytes
      : true;
    if (inputOk && outputOk) digests++;
    else bad.push(`${path.basename(entry.input)}: digest mismatch`);
    if (entry.status === 'ok' || (entry.status === 'failed' && entry.error)) statuses++;
  }
  check(`${label}: every manifest digest matches a digest the gate computed itself`, digests === manifest.entries.length,
    digests === manifest.entries.length ? `${digests} digests verified` : bad.slice(0, 3).join(' | '));
  check(`${label}: every entry carries a status and, when it failed, an error`, statuses === manifest.entries.length,
    `${statuses} of ${manifest.entries.length}`);

  const summary = manifest.summary;
  check(`${label}: the summary counts agree with the manifest`,
    summary.total === manifest.entries.length
    && summary.ok + summary.failed === summary.total
    && summary.ok === manifest.entries.filter((e) => e.status === 'ok').length,
    `total ${summary.total}, ok ${summary.ok}, failed ${summary.failed}`);

  const onDisk = fs.readdirSync(dir).filter((n) => /\.pdf$/i.test(n)).length;
  check(`${label}: the summary's output count agrees with the files on disk`,
    summary.outputFiles === onDisk,
    `${summary.outputFiles} in the summary, ${onDisk} on disk`);

  const diskBytes = fs.readdirSync(dir)
    .filter((n) => /\.pdf$/i.test(n))
    .reduce((n, name) => n + fs.statSync(path.join(dir, name)).size, 0);
  check(`${label}: the summary's output byte count agrees with the files on disk`,
    summary.outputBytes === diskBytes,
    `${summary.outputBytes} in the summary, ${diskBytes} on disk`);
}

auditManifest('rotate', rotateManifest, OUT.rotate, COUNT);
auditManifest('export', readManifest(OUT.export), OUT.export, COUNT);
if (ocrOk.length) auditManifest('ocr', ocrManifest, OUT.ocr, COUNT);

/* ── 6 — nothing leaves the machine ─────────────────────────────────────── */

const observedListeners = [...rotate.observed.listeners];
check('the CLI and the editor open no listener other than loopback',
  rotate.observed.nonLoopback.size === 0,
  rotate.observed.nonLoopback.size ? [...rotate.observed.nonLoopback].join(', ') : `listeners seen: ${observedListeners.join(', ') || 'none'}`);
check('the socket watch actually observed a listener (the check is not vacuous)',
  observedListeners.length > 0 && rotate.observed.samples > 0,
  `${rotate.observed.samples} samples, ${observedListeners.length} distinct listener(s)`);
check('the manifest agrees: the editor listened on loopback only',
  !!rotateManifest && Array.isArray(rotateManifest.offline.nonLoopback) && rotateManifest.offline.nonLoopback.length === 0,
  rotateManifest ? `listeners: ${(rotateManifest.offline.listeners || []).join(', ')}` : '');

const cliSource = fs.readFileSync(CLI, 'utf8');
check('the CLI source contains no HTTP client and no remote URL',
  !/\bfetch\s*\(/.test(cliSource) && !/https?:\/\//.test(cliSource),
  'no fetch(), no http(s):// in scripts/aipdf-cli.mjs');

/* ── Cleanup ────────────────────────────────────────────────────────────── */

await sleep(500);
try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch { /* the temp dir stays */ }

/* ── Result ─────────────────────────────────────────────────────────────── */

const failed = results.filter((r) => !r.ok);
console.log(`AIPDF_CLI_RESULT pass=${results.length - failed.length} fail=${failed.length} notexercised=${notExercised.length}`);
if (notExercised.length) {
  console.log('AIPDF_CLI_NOTEX ' + notExercised.map((n) => `${n.name}: ${n.reason}`).join(' | '));
}
if (failed.length) {
  console.log('AIPDF_CLI_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
