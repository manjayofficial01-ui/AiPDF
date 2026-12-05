#!/usr/bin/env node
/**
 * Local model discovery gate — the G04 item of the competitive gap analysis
 * (Pillar: AI assistant; "a user reaches a working offline AI session with no
 * pasted URL").
 *
 * The claim this file has to make true, in the real app:
 *
 *   1. The detection runs in the MAIN process. The renderer may not fetch
 *      http://localhost itself — the page CSP (connect-src 'self' https:
 *      data: blob:) blocks it — so a probe that only works from the page is
 *      not a probe at all. The gate shows both halves: the in-page fetch is
 *      refused, the IPC probe finds the server.
 *   2. The probe reports the provider, the …/v1 base URL and the model sizes
 *      (Ollama /api/tags `size`, LM Studio /api/v0/models `sizeBytes`, and
 *      the /v1/models fallback of an older LM Studio).
 *   3. The Settings ▸ AI assistant panel renders, lists a detected model with
 *      its size, and one click writes provider, base URL, model, authMode and
 *      an empty API key — no URL pasted, no key typed.
 *   4. The manual (BYO) rows are still there and still usable, and the model
 *      download is offered as the exact command to run when the Ollama CLI is
 *      not installed.
 *
 * Facts are measured in the running app over CDP, not asserted from source.
 *
 *   node scripts/local-models-test.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchElectron, freePort } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

/* ── Fake model servers ────────────────────────────────────────────────────
   Ollama answers /api/tags with the model name and its size in bytes; LM
   Studio answers /api/v0/models with the same. A second LM Studio server
   only knows the older /v1/models route, so the fallback is exercised too. */

const OLLAMA_MODEL = { name: 'llama3.2:latest', size: 2019393189 };
const LM_MODEL = { id: 'local-model', sizeBytes: 52428800 };

function json(res, body, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const ollamaServer = await startServer((req, res) => {
  if (req.url === '/api/tags') return json(res, { models: [OLLAMA_MODEL] });
  return json(res, {}, 404);
});
const lmServer = await startServer((req, res) => {
  if (req.url === '/api/v0/models') return json(res, { data: [LM_MODEL] });
  if (req.url === '/v1/models') return json(res, { data: [{ id: LM_MODEL.id }] });
  return json(res, {}, 404);
});
const lmLegacyServer = await startServer((req, res) => {
  if (req.url === '/v1/models') return json(res, { data: [{ id: 'legacy-model' }] });
  return json(res, {}, 404);
});

const ollamaUrl = `http://127.0.0.1:${ollamaServer.address().port}`;
const lmUrl = `http://127.0.0.1:${lmServer.address().port}`;
const lmLegacyUrl = `http://127.0.0.1:${lmLegacyServer.address().port}`;
/* A port nothing listens on: the probe has to give up on it quickly. */
const deadUrl = `http://127.0.0.1:${await freePort()}`;

/* ── The app ──────────────────────────────────────────────────────────────── */

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-local-models-'));
const PORT = await freePort();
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
if (!target) {
  console.log('LOCAL_MODELS_FAIL no renderer target');
  child.kill();
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0;
const pending = new Map();
const send = (m, p) => new Promise((res, rej) => {
  const id = ++mid;
  const timer = setTimeout(() => { pending.delete(id); rej(new Error(`CDP timeout ${m}`)); }, 30000);
  pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej });
  ws.send(JSON.stringify({ id, method: m, params: p }));
});
ws.addEventListener('message', (e) => {
  let m;
  try { m = JSON.parse(e.data); } catch { return; }
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
  }
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r && r.exceptionDetails) {
    throw new Error((r.exceptionDetails.text || '') + ' ' + (r.exceptionDetails.exception?.description || ''));
  }
  return r && r.result ? r.result.value : undefined;
};
const evJson = async (expr) => {
  const s = await ev(expr);
  try { return JSON.parse(s); } catch { return null; }
};

try {
  for (let i = 0; i < 120; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(250); }
  await sleep(600);

  /* ── 1. The renderer really cannot reach a local server ────────────────── */
  const inPage = await evJson(`(async function () {
    try {
      const res = await fetch(${JSON.stringify(ollamaUrl + '/api/tags')});
      return JSON.stringify({ ok: res.ok, status: res.status });
    } catch (err) {
      return JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) });
    }
  })()`);
  check('the renderer cannot fetch a local model server (the page CSP blocks it)',
    !!inPage && inPage.ok === false, JSON.stringify(inPage));

  /* ── 2. The main-process probe finds Ollama, with the model size ───────── */
  const ollama = await evJson(`(async function () {
    const found = await window.api.detectLocalAi({
      ollamaUrl: ${JSON.stringify(ollamaUrl)},
      lmStudioUrl: ${JSON.stringify(deadUrl)},
      timeoutMs: 1500,
    });
    return JSON.stringify(found);
  })()`);
  check('the main process detects Ollama and reports the model size',
    !!ollama && ollama.provider === 'ollama'
      && ollama.baseUrl === ollamaUrl + '/v1'
      && ollama.models.length === 1
      && ollama.models[0].name === 'llama3.2:latest'
      && ollama.models[0].sizeBytes === 2019393189,
    JSON.stringify(ollama));

  /* ── 3. …and LM Studio ─────────────────────────────────────────────────── */
  const lm = await evJson(`(async function () {
    const found = await window.api.detectLocalAi({
      ollamaUrl: ${JSON.stringify(deadUrl)},
      lmStudioUrl: ${JSON.stringify(lmUrl)},
      timeoutMs: 1500,
    });
    return JSON.stringify(found);
  })()`);
  check('the main process detects LM Studio and reports the model size',
    !!lm && lm.provider === 'lmstudio'
      && lm.baseUrl === lmUrl + '/v1'
      && lm.models.length === 1
      && lm.models[0].name === 'local-model'
      && lm.models[0].sizeBytes === 52428800,
    JSON.stringify(lm));

  /* ── 4. The /v1/models fallback of an older LM Studio ──────────────────── */
  const legacy = await evJson(`(async function () {
    const found = await window.api.detectLocalAi({
      ollamaUrl: ${JSON.stringify(deadUrl)},
      lmStudioUrl: ${JSON.stringify(lmLegacyUrl)},
      timeoutMs: 1500,
    });
    return JSON.stringify(found);
  })()`);
  check('an older LM Studio (no /api/v0/models) is still detected, size unknown',
    !!legacy && legacy.provider === 'lmstudio'
      && legacy.models.length === 1
      && legacy.models[0].name === 'legacy-model'
      && legacy.models[0].sizeBytes === null,
    JSON.stringify(legacy));

  /* ── 5. Nothing running → nothing found ────────────────────────────────── */
  const none = await evJson(`(async function () {
    const found = await window.api.detectLocalAi({
      ollamaUrl: ${JSON.stringify(deadUrl)},
      lmStudioUrl: ${JSON.stringify(deadUrl)},
      timeoutMs: 800,
    });
    return JSON.stringify(found);
  })()`);
  check('no local server means no result (the panel says so instead of guessing)',
    none === null, String(none));

  /* ── 6. The Settings ▸ AI assistant panel ───────────────────────────────── */
  await ev("document.querySelector('#btnPrefs').click(); true");
  for (let i = 0; i < 60; i++) { if (await ev("!!document.querySelector('.settings-pane')")) break; await sleep(150); }
  await ev(`(() => {
    const btn = [...document.querySelectorAll('.settings-nav-btn')].find((b) => b.dataset.section === 'ai');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  await sleep(400);
  const panel = await evJson(`(() => {
    const box = document.querySelector('.local-models');
    if (!box) return JSON.stringify({ exists: false });
    const btn = [...box.querySelectorAll('button')].find((b) => /Detect local models/i.test(b.textContent || ''));
    return JSON.stringify({
      exists: true,
      detectButton: !!btn,
      title: (box.querySelector('.local-models-title') || {}).textContent || '',
    });
  })()`);
  check('the Local models panel is in Settings ▸ AI assistant',
    !!panel && panel.exists === true && panel.detectButton === true && /Local models/i.test(panel.title),
    JSON.stringify(panel));

  /* ── 7. The panel detects the fake server and lists the model + its size ── */
  const override = await ev(`(async function () {
    const la = await import('/js/local-ai.js');
    la.setLocalAiProbeOverrides({
      ollamaUrl: ${JSON.stringify(ollamaUrl)},
      lmStudioUrl: ${JSON.stringify(lmUrl)},
    });
    return true;
  })()`);
  check('the panel can be pointed at a known endpoint', override === true, String(override));

  await ev(`(() => {
    const box = document.querySelector('.local-models');
    const btn = [...box.querySelectorAll('button')].find((b) => /Detect local models/i.test(b.textContent || ''));
    btn.click();
    return true;
  })()`);
  let listed = null;
  for (let i = 0; i < 60; i++) {
    listed = await evJson(`(() => {
      const item = document.querySelector('.local-models .local-model');
      if (!item) return JSON.stringify({ ready: false });
      return JSON.stringify({
        ready: true,
        name: (item.querySelector('.local-model-name') || {}).textContent || '',
        size: (item.querySelector('.local-model-size') || {}).textContent || '',
        status: (document.querySelector('.local-models-status') || {}).textContent || '',
        buttons: [...item.querySelectorAll('button')].map((b) => (b.textContent || '').trim()),
      });
    })()`);
    if (listed && listed.ready) break;
    await sleep(150);
  }
  check('the panel lists the detected model with its size',
    !!listed && listed.ready === true && listed.name === 'llama3.2:latest' && /1\.9 GB/.test(listed.size),
    JSON.stringify(listed));
  check('the detected endpoint is shown, and every model has Use and Get',
    !!listed && listed.status.includes(ollamaUrl + '/v1')
      && listed.buttons.includes('Use') && listed.buttons.includes('Get'),
    JSON.stringify(listed && listed.status));

  /* ── 8. One click wires the model in ───────────────────────────────────── */
  await ev(`(() => {
    const item = document.querySelector('.local-models .local-model');
    const btn = [...item.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Use');
    btn.click();
    return true;
  })()`);
  await sleep(400);
  const ai = await evJson(`(async function () {
    const store = await import('/js/store.js');
    return JSON.stringify(store.settings.ai);
  })()`);
  check('one click sets the provider, the base URL, the model and no credentials',
    !!ai && ai.provider === 'ollama' && ai.baseUrl === ollamaUrl + '/v1'
      && ai.model === 'llama3.2:latest' && ai.authMode === 'none' && ai.apiKey === '',
    JSON.stringify(ai));

  /* ── 9. The manual (BYO) rows are untouched and still usable ───────────── */
  const manual = await evJson(`(() => {
    const rows = [...document.querySelectorAll('.settings-pane .set-row')];
    const rowFor = (label) => rows.find((r) => (r.querySelector('.set-label') || {}).textContent === label);
    const value = (label) => {
      const ctl = rowFor(label) && rowFor(label).querySelector('.set-ctl');
      const input = ctl && (ctl.querySelector('input') || ctl.querySelector('select'));
      return input ? input.value : null;
    };
    return JSON.stringify({
      provider: value('Provider'),
      baseUrl: value('Base URL'),
      model: value('Model'),
      authMode: value('Auth mode'),
      hasKeyRow: !!rowFor('API key'),
    });
  })()`);
  check('the manual provider / base URL / model / key rows are still there and editable',
    !!manual && manual.hasKeyRow === true
      && manual.provider === 'ollama' && manual.baseUrl === ollamaUrl + '/v1'
      && manual.model === 'llama3.2:latest' && manual.authMode === 'none',
    JSON.stringify(manual));

  /* ── 10. The download is offered as the exact command to run ───────────── */
  const pull = await evJson(`(async function () {
    const res = await window.api.pullLocalAiModel({ model: '' });
    return JSON.stringify(res);
  })()`);
  check('the pull handler refuses an empty model and names the command it would run',
    !!pull && pull.ok === false && pull.reason === 'no-model' && /ollama pull/.test(pull.command || ''),
    JSON.stringify(pull));

  /* Clicking "Get" starts a real download when the Ollama CLI is installed,
     so the gate only does it when the CLI is absent (the copyable command
     path). The CLI is looked up the same way the app looks it up. */
  const cli = (process.env.PATH || '').split(path.delimiter)
    .map((dir) => path.join(dir, process.platform === 'win32' ? 'ollama.exe' : 'ollama'))
    .find((candidate) => { try { return fs.statSync(candidate).isFile(); } catch { return false; } });
  if (cli) {
    console.log('SKIP  the "Get" button would start a real download (the Ollama CLI is installed)');
  } else {
    await ev(`(() => {
      const item = document.querySelector('.local-models .local-model');
      const btn = [...item.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Get');
      btn.click();
      return true;
    })()`);
    let command = null;
    for (let i = 0; i < 60; i++) {
      command = await ev(`(() => {
        const cmd = document.querySelector('.local-models-cmd');
        if (!cmd || cmd.hidden) return '';
        return cmd.textContent || '';
      })()`);
      if (command) break;
      await sleep(150);
    }
    check('without the Ollama CLI the panel shows the exact command to copy',
      /ollama pull llama3\.2:latest/.test(String(command || '')), String(command));
  }
} finally {
  try { send('Browser.close').catch(() => {}); } catch { /* already closed */ }
  try { ws.close(); } catch { /* already closed */ }
  try { child.kill(); } catch { /* already gone */ }
  await sleep(400);
  for (const server of [ollamaServer, lmServer, lmLegacyServer]) {
    try { server.close(); } catch { /* already closed */ }
  }
  fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const failed = results.filter((r) => !r.ok);
console.log(`LOCAL_MODELS_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('LOCAL_MODELS_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
process.exit(0);
