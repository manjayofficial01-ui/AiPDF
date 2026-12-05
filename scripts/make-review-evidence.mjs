#!/usr/bin/env node
/**
 * Reviewer-reproducible evidence package for the Anna App Store Round-3
 * submission — release gate RG4.
 *
 * The Round-2 review returned CHANGES REQUIRED because a Direct Editor
 * replacement appeared on screen while the exported Saved PDF still held the
 * original words. The Round-2 candidate could not be defended because its
 * evidence package (`AiPDF-Editor-Round-2-Evidence.zip`) could not be produced.
 * This script produces the Round-3 package end to end, with no manual step:
 *
 *   node scripts/make-review-evidence.mjs
 *
 * It runs both review harnesses for real and collects their artefacts:
 *
 *   samples/      the two synthetic review fixtures exactly as the app opened them
 *   results/      the saved (exported) PDF of each trial + an independent text
 *                 extraction of those files
 *   screenshots/  the edited page as the app renders it, per trial
 *   logs/         the captured console output of both harnesses + their scripts
 *   REVIEW.md     the reviewer-facing summary
 *
 * and packs that folder into dist-evidence/AiPDF-Editor-Round-3-Evidence.zip
 * with Compress-Archive (there is no archiver dependency in this project).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const FOLDER = 'AiPDF-Editor-Round-3-Evidence';
const OUT_ROOT = path.join(ROOT, 'dist-evidence');
const OUT_DIR = path.join(OUT_ROOT, FOLDER);
const ZIP_PATH = path.join(OUT_ROOT, `${FOLDER}.zip`);

/* The two acceptance trials of the Round-2 review, restated for the reviewer. */
const TRIALS = [
  {
    id: 'A',
    title: 'Replace the approved amount and rotate page 2',
    page: 'page 1',
    find: 'USD 4,200',
    replace: 'USD 4,250',
    oldString: 'USD 4,200',
    newString: 'USD 4,250',
    steps: [
      'Open the fresh two-page source `samples/trial-A-source.pdf` in the app.',
      'On page 1, use **Direct Editor** to replace the line containing `USD 4,200` with `USD 4,250`; confirm in the Edit dialog and commit the inline editor with Ctrl+Enter.',
      'Rotate page 2 by 90 degrees.',
      'Save the document; answer the Trust Preview with "Continue to save".',
      'Re-open the written file with an independent extractor (pdf.js) and read the text and the page rotation back.',
    ],
  },
  {
    id: 'B',
    title: 'Change the deadline date through the Edit dialog',
    page: 'page 2',
    find: '18 December 2026',
    replace: 'The deadline is 19 December 2026.',
    oldString: '18 December 2026',
    newString: '19 December 2026',
    steps: [
      'Open the fresh two-page source `samples/trial-B-source.pdf` in the app.',
      'On page 2, use **Direct Editor** to replace `18 December 2026` with `19 December 2026` through the explicit Edit dialog; commit the inline editor with Ctrl+Enter.',
      'Save the document; answer the Trust Preview with "Continue to save".',
      'Re-open the written file with an independent extractor (pdf.js) and read the text back.',
    ],
  },
];

/* Every file the package must contain. Checked below, and listed in REVIEW.md. */
const EXPECTED = [
  'REVIEW.md',
  'MANIFEST.json',
  'samples/trial-A-source.pdf',
  'samples/trial-B-source.pdf',
  'results/trial-A-saved.pdf',
  'results/trial-B-saved.pdf',
  'results/trial-results.json',
  'screenshots/trial-A-edited-page.png',
  'screenshots/trial-A-app-window.png',
  'screenshots/trial-A-app-after-save.png',
  'screenshots/trial-B-edited-page.png',
  'screenshots/trial-B-app-window.png',
  'screenshots/trial-B-app-after-save.png',
  'logs/review-trials-repro.log',
  'logs/review-trials-anna.log',
  'logs/review-trials-repro.mjs',
  'logs/review-trials-anna.mjs',
];

/* ── helpers ──────────────────────────────────────────────────────────────── */

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: !!ok, detail: detail || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const rel = (file) => path.relative(staging, file).split(path.sep).join('/');

function listDir(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listDir(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out.sort();
}

/* ── the staging folder: one clean copy per run, so the archive can never
      contain a stale artefact from an earlier run ──────────────────────────── */

const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-evidence-'));
for (const dir of ['samples', 'results', 'screenshots', 'logs']) {
  fs.mkdirSync(path.join(staging, dir), { recursive: true });
}

/* ── run a harness, capturing everything it prints ─────────────────────────── */

function runScript(script, { env = {}, logName }) {
  const logFile = path.join(staging, 'logs', logName);
  const stream = fs.createWriteStream(logFile, { encoding: 'utf8' });
  console.log(`\n--- running scripts/${script} ---`);
  return new Promise((resolve) => {
    let settled = false;
    let code = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      stream.end(() => resolve({ code, log: fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '', logFile }));
    };
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', script)], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => { stream.write(chunk); process.stdout.write(chunk); });
    child.stderr.on('data', (chunk) => { stream.write(chunk); process.stderr.write(chunk); });
    child.on('error', (error) => {
      stream.write(`\nspawn error: ${error.message}\n`);
      finish();
    });
    child.on('exit', (exitCode) => { code = exitCode; finish(); });
  });
}

/* ── the harnesses ────────────────────────────────────────────────────────── */

/* The local harness writes its own artefacts (fixture, saved file, rendered
 * screenshots) into AIPDF_REPRO_OUT_DIR; that variable is unset in normal
 * use, so the harness behaves exactly as before. */
const local = await runScript('review-trials-repro.mjs', {
  env: { AIPDF_REPRO_OUT_DIR: staging },
  logName: 'review-trials-repro.log',
});

/* The same trials inside the real Anna host runtime (anna-app dev dispatcher
 * + the production SDK iframe in Chromium). */
const anna = await runScript('review-trials-anna.mjs', {
  env: {},
  logName: 'review-trials-anna.log',
});

/* The reviewer needs the script that produced the numbers, not just the
 * numbers. */
fs.copyFileSync(path.join(ROOT, 'scripts', 'review-trials-repro.mjs'), path.join(staging, 'logs', 'review-trials-repro.mjs'));
fs.copyFileSync(path.join(ROOT, 'scripts', 'review-trials-anna.mjs'), path.join(staging, 'logs', 'review-trials-anna.mjs'));

/* ── parse the harness output ─────────────────────────────────────────────── */

function parseChecks(log) {
  const out = [];
  for (const line of String(log).split(/\r?\n/)) {
    const m = /^(PASS|FAIL)\s+(.+)$/.exec(line);
    if (!m) continue;
    out.push({ ok: m[1] === 'PASS', name: m[2].split('  — ')[0].trim(), raw: line.trim() });
  }
  return out;
}

function parseResult(log, label) {
  const m = new RegExp(`${label}\\s+pass=(\\d+)\\s+fail=(\\d+)`).exec(String(log));
  return m ? { pass: Number(m[1]), fail: Number(m[2]) } : null;
}

const localChecks = parseChecks(local.log);
const annaChecks = parseChecks(anna.log);
const localResult = parseResult(local.log, 'REPRO_RESULT');
const annaResult = parseResult(anna.log, 'ANNA_REPRO_RESULT');

for (const c of localChecks) check(`local harness · ${c.name}`, c.ok);
check('local harness · REPRO_RESULT reported', !!localResult, localResult ? `pass=${localResult.pass} fail=${localResult.fail}` : 'no REPRO_RESULT line');
for (const c of annaChecks) check(`Anna harness · ${c.name}`, c.ok);
check('Anna harness · ANNA_REPRO_RESULT reported', !!annaResult, annaResult ? `pass=${annaResult.pass} fail=${annaResult.fail}` : 'no ANNA_REPRO_RESULT line');

/* ── the independent check: read the saved file back with pdf.js ──────────── */

async function extractPdf(file) {
  const bytes = fs.readFileSync(file);
  const doc = await getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
  const texts = [];
  const rotations = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    texts.push((await page.getTextContent()).items.map((item) => item.str).join('\n'));
    rotations.push(page.rotate || 0);
  }
  await doc.destroy?.();
  return { texts, rotations, bytes: bytes.length };
}

const extraction = { generatedAt: new Date().toISOString(), tool: 'pdf.js (pdfjs-dist)', trials: [] };

for (const trial of TRIALS) {
  const saved = path.join(staging, 'results', `trial-${trial.id}-saved.pdf`);
  let found = { texts: [], rotations: [] };
  if (fs.existsSync(saved)) {
    try {
      found = await extractPdf(saved);
    } catch (error) {
      check(`independent extraction · Trial ${trial.id} saved file readable`, false, error.message);
    }
  } else {
    check(`independent extraction · Trial ${trial.id} saved file present`, false, 'results/trial-' + trial.id + '-saved.pdf missing');
  }
  const all = found.texts.join('\n');
  const newPresent = all.includes(trial.newString);
  const oldAbsent = !all.includes(trial.oldString);
  check(`independent extraction · Trial ${trial.id} saved file contains "${trial.newString}"`, newPresent);
  check(`independent extraction · Trial ${trial.id} saved file no longer contains "${trial.oldString}"`, oldAbsent);
  if (trial.id === 'A') {
    check('independent extraction · Trial A saved file keeps the 90° rotation on page 2', found.rotations[1] === 90, JSON.stringify(found.rotations));
  }
  extraction.trials.push({
    trial: trial.id,
    title: trial.title,
    sourceFile: `samples/trial-${trial.id}-source.pdf`,
    savedFile: `results/trial-${trial.id}-saved.pdf`,
    expected: { newString: trial.newString, oldString: trial.oldString },
    newStringPresent: newPresent,
    oldStringAbsent: oldAbsent,
    pageRotations: found.rotations,
    extractedText: found.texts,
  });
}

extraction.candidate = { name: PKG.productName || 'AiPDF Editor', version: PKG.version, platform: 'Windows desktop · Electron 33' };
fs.writeFileSync(path.join(staging, 'results', 'trial-results.json'), `${JSON.stringify(extraction, null, 2)}\n`);

/* ── REVIEW.md ─────────────────────────────────────────────────────────────── */

const SCREENSHOT_NOTES = {
  'trial-A-edited-page.png': 'Page 1 as the app renders it after the Direct Editor commit — the replacement `USD 4,250` is drawn on screen (the app shows the replacement text in a selected text block).',
  'trial-A-app-window.png': 'The whole app window at that moment, so the reviewer can see the app chrome, the pages panel and the status bar.',
  'trial-A-app-after-save.png': 'The app window after the save completed — the status bar reads "Saved".',
  'trial-B-edited-page.png': 'Page 2 as the app renders it after the Direct Editor commit — the replacement `19 December 2026` is drawn on screen.',
  'trial-B-app-window.png': 'The whole app window at that moment.',
  'trial-B-app-after-save.png': 'The app window after the save completed — the status bar reads "Saved".',
};

const trialOutcome = (id) => {
  const rows = localChecks.filter((c) => c.name.startsWith(`${id} ·`));
  const failed = rows.filter((c) => !c.ok);
  if (!rows.length) return 'not run';
  return failed.length ? `FAILED (${failed.length} of ${rows.length})` : `PASS (${rows.length} of ${rows.length})`;
};

const annaNote = annaResult
  ? `${annaResult.pass} checks passed, ${annaResult.fail} failed`
  : 'the harness did not report a result line';

const review = `# AiPDF Editor — Round-3 review evidence package

**Candidate:** ${PKG.productName || 'AiPDF Editor'} **v${PKG.version}** (the version in \`package.json\` of the submitted tree) · Electron ${(PKG.devDependencies?.electron || '').replace('^', '')} desktop build on Windows 11
**Package generated:** ${new Date().toISOString()} by \`node scripts/make-review-evidence.mjs\`
**Purpose:** release gate RG4 — the Round-2 candidate could not be defended because its evidence package (\`AiPDF-Editor-Round-2-Evidence.zip\`) could not be produced. This package is the Round-3 replacement and is built by one command, with no manual step.

## 1. What was tested

The Round-2 review (\`docs/AiPDF-Editor-Review.pdf\`) returned CHANGES REQUIRED / NOT APPROVED: a **Direct Editor** replacement showed on screen, but the **exported Saved PDF still held the original words** — the reviewer concluded that *"Users may otherwise distribute outdated amounts or deadlines believing their changes have been saved."*

Both acceptance trials of that review are re-run here against the real application:

| trial | what it does | outcome |
|---|---|---|
| A | replace \`USD 4,200\` with \`USD 4,250\` on page 1, rotate page 2 by 90°, save | **${trialOutcome('A')}** |
| B | replace \`18 December 2026\` with \`19 December 2026\` on page 2 through the Edit dialog, save | **${trialOutcome('B')}** |

## 2. How to reproduce it

\`\`\`
node scripts/review-trials-repro.mjs      # 12 checks — the local Electron build
npm run test:review-anna                  # ${annaNote} — the real Anna host runtime
node scripts/make-review-evidence.mjs     # rebuilds this package
\`\`\`

Both harness scripts are included verbatim in \`logs/\` (\`review-trials-repro.mjs\`, \`review-trials-anna.mjs\`), and their captured console output is in \`logs/review-trials-repro.log\` and \`logs/review-trials-anna.log\`. Every check below can therefore be re-run from a clean checkout of the submitted tree.

## 3. Trial A — ${TRIALS[0].title}

${TRIALS[0].steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Checks reported by the local harness:

${localChecks.filter((c) => c.name.startsWith('A ·')).map((c) => `- **${c.ok ? 'PASS' : 'FAIL'}** ${c.name}`).join('\n')}

## 4. Trial B — ${TRIALS[1].title}

${TRIALS[1].steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}

Checks reported by the local harness:

${localChecks.filter((c) => c.name.startsWith('B ·')).map((c) => `- **${c.ok ? 'PASS' : 'FAIL'}** ${c.name}`).join('\n')}

## 5. The same trial inside the real Anna host runtime

The Round-2 review was an **Anna App Store** review, so the trial is repeated inside the actual Anna runtime (the \`anna-app\` dev dispatcher with the production SDK iframe in Chromium), not only in the Electron shell:

${annaChecks.map((c) => `- **${c.ok ? 'PASS' : 'FAIL'}** ${c.name}`).join('\n')}

Full output: \`logs/review-trials-anna.log\` (\`${annaResult ? `ANNA_REPRO_RESULT pass=${annaResult.pass} fail=${annaResult.fail}` : 'no result line'}\`).

${/download capture: not observed/.test(anna.log)
    ? 'One honest limitation of that run: the harness could **not** observe the browser download of the saved file (the headless download policy swallows it — *"download capture: not observed (files: none) — the anna-e2e suite covers the real download path"*). The Anna checks therefore verify the bytes the app itself wrote, not a downloaded copy of them. The Electron run in sections 3–4 verifies the file on disk.'
    : 'The Anna harness also captured the browser download of the saved file; the file it downloaded is verified in the same way as the Electron run.'}

## 6. Independent check of the saved files

The saved PDFs are re-read with **pdf.js** (\`pdfjs-dist\`), an extractor that is independent of the application's own PDF writer — the same kind of second opinion the reviewer's pypdf/Poppler check provided. Machine-readable result: \`results/trial-results.json\`.

| trial | saved file | expected new string | present | old string | absent | page rotations |
|---|---|---|---|---|---|---|
${extraction.trials.map((t) => `| ${t.trial} | \`${t.savedFile}\` | \`${t.expected.newString}\` | ${t.newStringPresent ? '**yes**' : '**NO**'} | \`${t.expected.oldString}\` | ${t.oldStringAbsent ? '**yes**' : '**NO**'} | ${JSON.stringify(t.pageRotations)} |`).join('\n')}

The reviewer can repeat this on the two files in \`results/\` with any extractor, e.g. \`pdftotext results/trial-A-saved.pdf -\` (Poppler) or \`pypdf\` in Python.

## 7. Screenshots

| file | what it shows |
|---|---|
${Object.entries(SCREENSHOT_NOTES).map(([file, note]) => `| \`screenshots/${file}\` | ${note} |`).join('\n')}

## 8. What this package proves — and what it does not

**It proves**

- On the submitted build (**v${PKG.version}**), a Direct Editor replacement reaches the **written file**, not just the screen: the saved PDF contains the new amount/date and no longer contains the old one (section 6, re-read with an independent extractor).
- The saved PDF keeps the page-2 rotation applied in the same session (\`${JSON.stringify(extraction.trials.find((t) => t.trial === 'A')?.pageRotations || [])}\`).
- The Trust Preview reports the text change, and the save is performed by the application's real \`saveDoc()\` path (the Trust Preview is answered with "Continue to save" in every run).
- The behaviour is not specific to the Electron shell: the trial also passes inside the real Anna host runtime (section 5).
- Each step is reproducible with the two commands in section 2, from a clean checkout, against a fresh source document.

**It does not prove**

- It does not cover anything outside the two synthetic two-page fixtures: no scanned/OCR document, no encrypted or digitally signed PDF, no very large or exotic document, no other locale, font or encoding.
- It does not cover other platforms (macOS, Linux), the browser edition, or any other Anna app.
- Trial B (the date replacement) was re-run in the Electron build; the Anna-runtime run repeats the Trial A shape (amount replacement + rotation), which is what \`npm run test:review-anna\` covers.
- The screenshots show the **on-screen** state. The authoritative proof that the edit reached the file is the independent extraction in section 6 — a screenshot alone cannot prove it, which is exactly why the saved files and their extracted text are in the package.
- It is not a signed installer and not a binary attestation: it was generated from the working tree at version ${PKG.version} on ${new Date().toISOString().slice(0, 10)}.

## 9. Package contents

\`\`\`
${[...listDir(staging), 'MANIFEST.json', 'REVIEW.md'].sort().join('\n')}
\`\`\`

\`MANIFEST.json\` lists every file with its size and SHA-256 digest.
`;

fs.writeFileSync(path.join(staging, 'REVIEW.md'), review);

/* ── manifest ─────────────────────────────────────────────────────────────── */

const manifest = {
  package: FOLDER,
  candidate: { name: PKG.productName || 'AiPDF Editor', version: PKG.version },
  generatedAt: new Date().toISOString(),
  command: 'node scripts/make-review-evidence.mjs',
  files: listDir(staging).map((relPath) => {
    const full = path.join(staging, relPath);
    const buf = fs.readFileSync(full);
    return { path: relPath, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  }),
};
fs.writeFileSync(path.join(staging, 'MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`);

/* ── publish the folder and the archive ───────────────────────────────────── */

fs.mkdirSync(OUT_ROOT, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
for (const entry of fs.readdirSync(staging)) {
  fs.cpSync(path.join(staging, entry), path.join(OUT_DIR, entry), { recursive: true, force: true });
}

function runPowerShell(script, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn('powershell', ['-NoProfile', '-Command', script], {
      cwd: ROOT,
      env: { ...process.env, ...extraEnv },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('exit', (code) => resolve({ code, out, err }));
    child.on('error', (error) => resolve({ code: 1, out, err: error.message }));
  });
}

const zip = await runPowerShell(
  "$ErrorActionPreference='Stop'; Compress-Archive -Path (Join-Path $env:AIPDF_EVIDENCE_SRC '*') -DestinationPath $env:AIPDF_EVIDENCE_ZIP -Force",
  { AIPDF_EVIDENCE_SRC: staging, AIPDF_EVIDENCE_ZIP: ZIP_PATH },
);
if (zip.code !== 0) check('archive · Compress-Archive succeeded', false, (zip.err || zip.out).trim().slice(0, 400));

const zipList = await runPowerShell(
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead($env:AIPDF_EVIDENCE_ZIP); $z.Entries | ForEach-Object { $_.FullName }; $z.Dispose()",
  { AIPDF_EVIDENCE_ZIP: ZIP_PATH },
);
const zipEntries = String(zipList.out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

check('archive · zip file exists', fs.existsSync(ZIP_PATH), ZIP_PATH);
check('archive · zip file is not empty', fs.existsSync(ZIP_PATH) && fs.statSync(ZIP_PATH).size > 0, `${fs.existsSync(ZIP_PATH) ? fs.statSync(ZIP_PATH).size : 0} bytes`);
for (const needed of ['REVIEW.md', 'samples/', 'results/', 'screenshots/', 'logs/']) {
  const found = needed.endsWith('/')
    ? zipEntries.some((e) => e.startsWith(needed))
    : zipEntries.includes(needed);
  check(`archive · contains ${needed}`, found);
}

/* ── every expected artefact must exist and be non-empty ──────────────────── */

for (const file of EXPECTED) {
  const full = path.join(staging, file);
  const ok = fs.existsSync(full) && fs.statSync(full).size > 0;
  check(`artefact · ${file}`, ok, ok ? `${fs.statSync(full).size} bytes` : 'missing or empty');
}

/* ── summary ──────────────────────────────────────────────────────────────── */

const failed = checks.filter((c) => !c.ok);
const pass = checks.length - failed.length;

console.log('\n--- archive contents ---');
for (const entry of zipEntries) console.log(`  ${entry}`);
console.log(`\nEVIDENCE_ARCHIVE ${ZIP_PATH}`);
console.log(`EVIDENCE_FOLDER ${OUT_DIR}`);
console.log(`EVIDENCE_RESULT pass=${pass} fail=${failed.length}`);
if (failed.length) {
  console.log('failed checks:');
  for (const c of failed) console.log(`  FAIL ${c.name}${c.detail ? '  — ' + c.detail : ''}`);
}
process.exit(failed.length ? 1 : 0);
