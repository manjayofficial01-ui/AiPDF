#!/usr/bin/env node
/**
 * Cloud-folder open gate — register item G12.
 *
 * The claim this file has to make true, against a real editor:
 *
 *   1. A mounted cloud folder is DETECTED. A folder carrying a sync marker
 *      (.onedrive / .dropbox / .icloud / .google-drive) is reported with its
 *      absolute path and its provider; a provider that is not installed is
 *      reported as `not-mounted` instead of being invented.
 *   2. A PDF inside such a mount is OPENED IN PLACE: the document keeps the
 *      absolute path it was opened from — no import, no copy.
 *   3. An edit made through the app's own automation surface is SAVED BACK TO
 *      THAT PATH. The bytes at the original path change, and they carry the
 *      edit — verified by reading the file back with an independent PDF
 *      library, never by trusting the app's own report.
 *   4. NO COPY WAS MADE: the mount folder still holds exactly one file, the
 *      original one.
 *   5. NOTHING LEFT THE MACHINE: the editor's process tree opens no listener
 *      other than the loopback debugging port, and the PDF is never fetched
 *      from a server.
 *
 * The mount is a SIMULATED one — a real directory under os.tmpdir() that
 * carries a .onedrive marker — because a real OneDrive account cannot be
 * assumed on the machine that runs the gate. The detection logic under test
 * is the shipped module (src/renderer/js/cloudopen.js), exercised with an
 * injected environment/fs probe; there is no second copy of it here.
 *
 *   node scripts/cloud-open-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchApp, connect, waitForBoot, listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';
import { chromePath, launchChromium, waitForDevTools, waitForExit } from './lib/electron-harness.mjs';
import {
  detectCloudMounts, listCloudPdfs, mountedProviderFor,
} from '../src/renderer/js/cloudopen.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Every DevTools call is bounded, so a page that never answers fails the gate
 *  instead of hanging the run. */
const CDP_TIMEOUT_MS = 60000;
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

/* ── the filesystem probe (the module's only view of the disk) ───────────── */

const nodeProbe = {
  exists: (p) => {
    try { return fs.existsSync(p); } catch { return false; }
  },
  list: (p) => {
    try {
      return fs.readdirSync(p, { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory() }));
    } catch { return []; }
  },
};

/** Every file under a folder, recursively (directories are not counted). */
function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

/* ── the simulated mount ─────────────────────────────────────────────────── */

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-cloud-'));
const MOUNT = path.join(TMP, 'OneDrive - Acme Corp');
const DOCS = path.join(MOUNT, 'Documents');
const PDF = path.join(DOCS, 'cloud-report.pdf');

const { PDFDocument, StandardFonts, PDFName, rgb } = await import('@cantoo/pdf-lib');

async function makePdf(filePath, pages = 3) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawText(`Cloud open fixture - page ${i + 1} of ${pages}`, { x: 50, y: 760, size: 16, font, color: rgb(0, 0, 0) });
    page.drawText('This text has to survive an in-place save.', { x: 50, y: 730, size: 12, font, color: rgb(0, 0, 0) });
  }
  const bytes = await doc.save({ useObjectStreams: true });
  fs.writeFileSync(filePath, bytes);
  return bytes;
}

fs.mkdirSync(path.join(MOUNT, '.onedrive'), { recursive: true });
fs.mkdirSync(DOCS, { recursive: true });
const originalBytes = await makePdf(PDF, 3);
const filesBefore = listFiles(MOUNT);

/* ── 1 — mount detection, with injected environment / fs probes ──────────── */

const fakeHome = 'C:\\Users\\Cloud User';
const oneDriveRoot = path.join(fakeHome, 'OneDrive');
const dropboxRoot = path.join(fakeHome, 'Dropbox');

const mountsOneDrive = detectCloudMounts({
  env: { USERPROFILE: fakeHome, OneDrive: oneDriveRoot },
  home: fakeHome,
  probe: { exists: (p) => p === oneDriveRoot, list: () => [] },
});
const oneDrive = mountsOneDrive.find((m) => m.provider === 'onedrive');
check('a OneDrive folder that exists is reported as mounted',
  !!oneDrive && oneDrive.exists === true && oneDrive.state === 'mounted' && oneDrive.path === oneDriveRoot,
  oneDrive ? `${oneDrive.path} (${oneDrive.source})` : 'not reported');

const mountsDropbox = detectCloudMounts({
  env: { USERPROFILE: fakeHome, Dropbox: dropboxRoot },
  home: fakeHome,
  probe: { exists: (p) => p === dropboxRoot, list: () => [] },
});
const dropbox = mountsDropbox.find((m) => m.provider === 'dropbox');
check('a Dropbox folder that exists is reported as mounted',
  !!dropbox && dropbox.exists === true && dropbox.state === 'mounted' && dropbox.path === dropboxRoot,
  dropbox ? `${dropbox.path} (${dropbox.source})` : 'not reported');

const mountsNone = detectCloudMounts({
  env: { USERPROFILE: fakeHome },
  home: fakeHome,
  probe: { exists: () => false, list: () => [] },
});
check('nothing installed means every provider is reported as not-mounted',
  mountsNone.length > 0 && mountsNone.every((m) => m.exists === false && m.state === 'not-mounted'),
  `${mountsNone.length} candidate(s), ${mountsNone.filter((m) => m.exists).length} mounted`);

const emptyMount = path.join(TMP, 'Dropbox - Empty');
fs.mkdirSync(emptyMount, { recursive: true });
const mountsEmpty = detectCloudMounts({
  env: { USERPROFILE: fakeHome, Dropbox: emptyMount },
  home: fakeHome,
  probe: nodeProbe,
});
const emptyRecord = mountsEmpty.find((m) => m.path === emptyMount);
const emptyPdfs = listCloudPdfs({ mountPath: emptyMount, probe: nodeProbe });
check('a provider folder that exists but holds no PDF is mounted with zero PDFs',
  !!emptyRecord && emptyRecord.exists === true && emptyPdfs.length === 0,
  `${emptyRecord ? emptyRecord.state : 'not reported'}, ${emptyPdfs.length} PDF(s)`);

const mountsReal = detectCloudMounts({
  env: process.env,
  home: os.homedir(),
  scanRoots: [TMP],
  probe: nodeProbe,
});
const simulated = mountsReal.find((m) => m.path === MOUNT);
check('the simulated mount is detected from its .onedrive marker folder',
  !!simulated && simulated.exists === true && simulated.state === 'mounted'
  && simulated.marker === '.onedrive' && simulated.provider === 'onedrive',
  simulated ? `${simulated.path} (${simulated.source})` : 'not reported');

const simulatedPdfs = listCloudPdfs({ mountPath: MOUNT, probe: nodeProbe });
check('the PDF inside the mount is found by the mount listing',
  simulatedPdfs.length === 1 && simulatedPdfs[0].path === PDF,
  simulatedPdfs.map((p) => p.path).join(', ') || 'none');

const resolved = mountedProviderFor(PDF, mountsReal);
check('the PDF resolves to the provider of the mount it lives in',
  !!resolved && resolved.provider === 'onedrive' && resolved.mount === MOUNT,
  JSON.stringify(resolved));

const observed = detectCloudMounts({ env: process.env, home: os.homedir(), probe: nodeProbe });
console.log(`INFO  this machine: ${observed.filter((m) => m.exists).map((m) => `${m.provider} -> ${m.path}`).join(' | ') || 'no cloud mount found'}`);

/* ── 2 — the real editor: open from the mount, edit, save in place ──────── */

const app = await launchApp({});
try {
  const cdp = await connect(app.port);
  await waitForBoot(cdp);

  const opened = await cdp.evaluate(`(async () => {
    const cloud = await import('/js/cloudopen.js');
    try {
      return await cloud.openFromCloudMount(${JSON.stringify(PDF)}, { mounts: ${JSON.stringify(mountsReal)} });
    } catch (err) {
      return { error: String(err && err.message ? err.message : err) };
    }
  })()`);
  check('the editor opens the PDF from the mount and keeps its absolute path',
    !!opened && !opened.error && opened.path === PDF && opened.pages === 3 && opened.provider === 'onedrive',
    JSON.stringify(opened));

  const info = await cdp.call('documentInfo');
  check('the open document reports the original absolute path',
    !!info && info.path === PDF,
    JSON.stringify(info));

  const edit = await cdp.call('callTool', { name: 'rotate_pages', args: { pages: '1', degrees: 90 } });
  check('a real edit lands in the open document',
    !!edit && !edit.error && Array.isArray(edit.commits) && edit.commits.length > 0,
    JSON.stringify(edit));

  const saved = await cdp.call('exportDocument', { path: PDF });
  check('the save writes to the original path, not to a copy',
    !!saved && saved.written === true && saved.path === PDF && saved.bytes > 0,
    JSON.stringify(saved));

  /* ── 3 — the bytes on disk, read back independently of the app ─────────── */

  const savedBytes = fs.readFileSync(PDF);
  check('the bytes at the original path changed',
    digest(savedBytes) !== digest(originalBytes),
    `${originalBytes.length} -> ${savedBytes.length} bytes`);

  const reread = await PDFDocument.load(savedBytes);
  const rotateEntry = reread.getPage(0).node.get(PDFName.of('Rotate'));
  const rotate = rotateEntry ? Number(String(rotateEntry.toString()).replace(/[^0-9-]/g, '')) : 0;
  check('the saved file carries the edit (page 1 rotated by 90 degrees)',
    rotate === 90,
    `/Rotate = ${rotate}`);
  check('the saved file still has every page',
    reread.getPageCount() === 3,
    `${reread.getPageCount()} pages`);

  const filesAfter = listFiles(MOUNT);
  check('the mount folder still holds exactly one file - no copy was made',
    filesAfter.length === filesBefore.length && filesAfter.length === 1 && filesAfter[0] === PDF,
    `${filesBefore.length} -> ${filesAfter.length}: ${filesAfter.map((f) => path.basename(f)).join(', ')}`);
  check('no temporary, numbered or "copy" duplicate was left behind',
    !filesAfter.some((f) => /copy|\(\d+\)|aipdf-tmp|\.bak$/i.test(path.basename(f))),
    filesAfter.map((f) => path.basename(f)).join(', '));

  /* ── 4 — nothing left the machine ──────────────────────────────────────── */

  const pids = processTreePids(app.child.pid);
  const sockets = listeningSockets(pids);
  const nonLoopback = sockets.filter((s) => !/^(127\.0\.0\.1|\[::1\]|::1):/.test(s.local));
  check('the editor opens no listener other than the loopback debugging port',
    nonLoopback.length === 0,
    `listening: ${sockets.map((s) => s.local).join(', ') || 'none'}`);
} finally {
  await app.close();
  await sleep(500);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* scratch dir */ }
}

/* ── 5 — the web edition: the File System Access path ──────────────────────
   The browser has no paths, so the web edition keeps the FileSystemFileHandle
   of the file the user picked and writes the edited bytes back through it.
   The picker itself is an OS dialog and cannot be driven headlessly, so the
   API is stubbed here: what is under test is the WIRING — that the pick keeps
   the handle, that a read goes through it, and that a save writes back to
   that same file instead of downloading a copy.                          */

const WEB_ROOT = path.join(ROOT, 'web-dist');
const webTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-cloud-web-'));
const webMime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.otf': 'font/otf', '.bcmap': 'application/octet-stream',
};

const webBuild = spawnSync(process.execPath, ['scripts/build-web.mjs'], { cwd: ROOT, encoding: 'utf8' });
check('the web edition builds with the cloud-open module in it',
  webBuild.status === 0 && fs.existsSync(path.join(WEB_ROOT, 'js', 'cloudopen.js')),
  webBuild.status === 0 ? 'web-dist ready' : String(webBuild.stderr || webBuild.stdout).slice(0, 200));

const webServer = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(WEB_ROOT, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(WEB_ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  res.writeHead(200, { 'content-type': webMime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => webServer.listen(0, '127.0.0.1', resolve));
const webPort = webServer.address().port;

const chromeBin = chromePath();
if (!chromeBin) {
  check('the web edition opens a picked file in place (File System Access)', false, 'Chrome not found on this machine');
} else {
  const chrome = launchChromium(chromeBin, [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*',
    `--user-data-dir=${path.join(webTemp, 'profile')}`, '--window-size=1440,900', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  chrome.stdout.on('data', () => {});
  chrome.stderr.on('data', () => {});
  try {
    const devtools = await waitForDevTools(path.join(webTemp, 'profile'), chrome);
    const list = await (await fetch(`http://127.0.0.1:${devtools.port}/json/list`)).json();
    const target = list.find((item) => item.type === 'page');
    if (!target) throw new Error('no renderer target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let mid = 0;
    const pending = new Map();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id == null || !pending.has(message.id)) return;
      const record = pending.get(message.id);
      pending.delete(message.id);
      message.error ? record.reject(new Error(message.error.message)) : record.resolve(message.result || {});
    });
    await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++mid;
      /* A page-side promise that never settles (for example a file chooser
         that no one answers) would otherwise hang the whole gate with no
         output. Every call is bounded so a stuck page becomes a failed
         check instead of an endless wait. */
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${CDP_TIMEOUT_MS} ms`));
      }, CDP_TIMEOUT_MS);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result?.value;
    };

    await send('Page.navigate', { url: `http://127.0.0.1:${webPort}/` });
    for (let i = 0; i < 200; i++) {
      try { if (await evaluate('!!window.__aipdfBooted')) break; } catch { /* not up yet */ }
      await sleep(100);
    }

    const webResult = await evaluate(`(async () => {
      const base64 = ${JSON.stringify(Buffer.from(originalBytes).toString('base64'))};
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const state = { pickerCalls: 0, written: null, closed: false };
      window.showOpenFilePicker = async function (opts) {
        state.pickerCalls++;
        state.pickerOptions = opts;
        return [{
          name: 'cloud-report.pdf',
          kind: 'file',
          getFile: async () => new File([bytes], 'cloud-report.pdf', { type: 'application/pdf' }),
          createWritable: async () => ({
            write: async (data) => { state.written = data; },
            close: async () => { state.closed = true; },
            abort: async () => {},
          }),
        }];
      };
      const paths = await window.api.openDialog({ title: 'Open PDF', filters: [{ name: 'PDF Document', extensions: ['pdf'] }] });
      const picked = Array.isArray(paths) ? paths[0] : null;
      const read = picked ? await window.api.readFile(picked) : { ok: false };
      const edited = new Uint8Array(bytes.length + 7);
      edited.set(bytes);
      edited.set([1, 2, 3, 4, 5, 6, 7], bytes.length);
      const write = picked ? await window.api.writeFile(picked, edited) : { ok: false };
      window.showOpenFilePicker = undefined;
      const fallback = await (await import('/js/cloudopen.js')).openWithFileSystemAccess();
      try { window.api.openDialog({ title: 'Open PDF', filters: [{ name: 'PDF Document', extensions: ['pdf'] }] }); } catch (e) { /* the legacy path */ }
      await new Promise((r) => setTimeout(r, 200));
      return {
        picked, pickerCalls: state.pickerCalls, closed: state.closed,
        writtenLength: state.written ? state.written.length : 0,
        readOk: !!read.ok, readLength: read.data ? read.data.length : 0,
        writeOk: !!write.ok, writeLength: write.size || 0,
        fallbackMode: fallback.mode,
        legacyInput: !!document.querySelector('input[type=file]'),
      };
    })()`);

    check('the web edition picks the PDF through the File System Access API',
      webResult.pickerCalls === 1 && webResult.picked === '/web/cloud-report.pdf',
      JSON.stringify({ pickerCalls: webResult.pickerCalls, picked: webResult.picked }));
    check('the web edition reads the picked file back through its handle',
      webResult.readOk && webResult.readLength === originalBytes.length,
      `${webResult.readLength} bytes`);
    check('the web edition writes the edit back to the picked file, not to a copy',
      webResult.writeOk && webResult.closed && webResult.writtenLength === originalBytes.length + 7,
      JSON.stringify({ writeOk: webResult.writeOk, closed: webResult.closed, writtenLength: webResult.writtenLength }));
    check('without the File System Access API the web edition falls back to the download path',
      webResult.fallbackMode === 'download-fallback' && webResult.legacyInput,
      JSON.stringify({ fallbackMode: webResult.fallbackMode, legacyInput: webResult.legacyInput }));

    await send('Browser.close').catch(() => {});
    try { ws.close(); } catch { /* already closed */ }
  } catch (err) {
    check('the web edition opens a picked file in place (File System Access)', false, String(err && err.message ? err.message : err));
  } finally {
    try { chrome.kill('SIGTERM'); } catch { /* already gone */ }
    await waitForExit(chrome, 3000);
    if (chrome.exitCode == null && chrome.signalCode == null) { try { chrome.kill('SIGKILL'); } catch { /* gone */ } }
    await waitForExit(chrome, 3000);
  }
}
webServer.close();
try { fs.rmSync(webTemp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* scratch dir */ }

const failed = results.filter((r) => !r.ok);
console.log(`CLOUD_OPEN_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('CLOUD_OPEN_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}