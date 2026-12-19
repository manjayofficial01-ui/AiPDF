#!/usr/bin/env node
import { electronPath, launchElectron } from './lib/electron-harness.mjs';
/**
 * Model-list fetching — proves the app pulls the *complete* catalogue, not the
 * first page. A local mock provider serves two pages (Gemini nextPageToken and
 * OpenAI has_more/last_id) and the real `ai:models` IPC handler is driven from
 * the renderer, so the pagination code in src/main/main.js is what runs.
 *
 *   node scripts/models-fetch-test.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = electronPath();
if (!fs.existsSync(ELECTRON)) { console.log('MF_FAIL missing electron'); process.exit(1); }

let geminiRequests = 0;
let openaiRequests = 0;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (body) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(body));
  };
  if (u.pathname === '/v1beta/models') {
    geminiRequests++;
    const token = u.searchParams.get('pageToken');
    if (!token) {
      send({
        models: [
          { name: 'models/gemini-alpha', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-x', supportedGenerationMethods: ['embedContent'] },
        ],
        nextPageToken: 'page2',
      });
    } else {
      send({
        models: [
          { name: 'models/gemini-beta', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-alpha', supportedGenerationMethods: ['generateContent'] }, // duplicate
        ],
      });
    }
    return;
  }
  if (u.pathname === '/openai/v1/models') {
    openaiRequests++;
    const after = u.searchParams.get('after');
    if (!after) send({ data: [{ id: 'm-one' }], has_more: true, last_id: 'm-one' });
    else send({ data: [{ id: 'm-two' }] });
    return;
  }
  // Together/Fireworks: the /models payload is a bare JSON array.
  if (u.pathname === '/together/v1/models') {
    send([{ id: 't-one', object: 'model' }, { id: 't-two', object: 'model' }]);
    return;
  }
  // llama.cpp server: { models: [{ name: display label, model: api id }] }.
  if (u.pathname === '/llamacpp/v1/models') {
    send({ object: 'list', models: [{ name: 'Llama 3.1 8B Instruct', model: 'llama-3.1-8b-instruct' }] });
    return;
  }
  // A provider that serves models at the API root the renderer normalises to
  // (bare origin completed to /v1, or a pasted endpoint suffix stripped).
  if (u.pathname === '/v1/models' || u.pathname === '/root/v1/models') {
    send({ data: [{ id: 'root-model' }] });
    return;
  }
  // A website / Cloudflare challenge answering 200 with HTML.
  if (u.pathname === '/html/v1/models') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!DOCTYPE html><html><body>Just a moment…</body></html>');
    return;
  }
  // Auth rejection with a JSON error envelope.
  if (u.pathname === '/err/v1/models') {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Incorrect API key provided' } }));
    return;
  }
  res.writeHead(404); res.end('nope');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const MOCK = `http://127.0.0.1:${server.address().port}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
const PORT = await freePort();
const UD = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-mf-ud-'));
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${UD}`], { cwd: ROOT, env });
child.stdout.on('data', () => {}); child.stderr.on('data', () => {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bail = setTimeout(() => { console.log('TIMEOUT'); try { child.kill(); } catch {} process.exit(2); }, 180000);
bail.unref?.();

let target = null;
for (let i = 0; i < 120 && !target; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    target = (await r.json()).find((t) => t.type === 'page' && t.url.includes('index.html')) || null;
  } catch { /* not up */ }
  if (!target) await sleep(400);
}
if (!target) { console.log('MF_FAIL no renderer target'); child.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0; const pending = new Map();
const send = (m, p) => new Promise((res, rej) => { const id = ++mid; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method: m, params: p })); });
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (!r || r.exceptionDetails) return undefined; return r.result ? r.result.value : undefined; };
const evJson = async (expr) => { const s = await ev(expr); try { return JSON.parse(s); } catch { return null; } };

for (let i = 0; i < 120; i++) { if (await ev('!!window.__aipdfBooted')) break; await sleep(300); }
await sleep(600);

let problems = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`); if (!ok) problems++; };

// Gemini-style: nextPageToken, pageSize honoured, embedding filtered, deduped.
const gem = await evJson(`(async function(){
  const r = await window.api.aiModels({ url: ${JSON.stringify(MOCK + '/v1beta/models')}, headers: {} });
  return JSON.stringify(r);
})()`);
check('gemini models request succeeds', !!gem && gem.ok === true, JSON.stringify(gem).slice(0, 160));
check('gemini catalogue is complete across pages',
  !!gem && JSON.stringify(gem.models) === JSON.stringify(['gemini-alpha', 'gemini-beta']),
  gem ? gem.models.join(',') : 'none');
check('gemini pagination made two requests', geminiRequests === 2, `requests=${geminiRequests}`);
check('embedding-only model is filtered out', !!gem && !gem.models.includes('text-embedding-x'));

// OpenAI-style: has_more + last_id → after.
const oa = await evJson(`(async function(){
  const r = await window.api.aiModels({ url: ${JSON.stringify(MOCK + '/openai/v1/models')}, headers: {} });
  return JSON.stringify(r);
})()`);
check('openai models request succeeds', !!oa && oa.ok === true, JSON.stringify(oa).slice(0, 160));
check('openai catalogue is complete across pages',
  !!oa && JSON.stringify(oa.models) === JSON.stringify(['m-one', 'm-two']),
  oa ? oa.models.join(',') : 'none');
check('openai pagination made two requests', openaiRequests === 2, `requests=${openaiRequests}`);

// ── OpenAI-compatible providers through the renderer's fetchModels() ──────
const viaRenderer = async (baseUrl) => evJson(`(async function(){
  const ai = await import('/js/ai.js');
  const cfg = { provider: 'custom', baseUrl: ${JSON.stringify(baseUrl)}, apiKey: 'sk-test', authMode: 'bearer', customHeaders: [] };
  const r = await ai.fetchModels(cfg);
  return JSON.stringify(r);
})()`);

const together = await viaRenderer(MOCK + '/together/v1');
check('bare-array /models payload is parsed',
  !!together && together.ok === true && JSON.stringify(together.models) === JSON.stringify(['t-one', 't-two']),
  together ? JSON.stringify(together.models) : 'none');

const llamacpp = await viaRenderer(MOCK + '/llamacpp/v1');
check('{models:[{name, model}]} uses the API id, not the display name',
  !!llamacpp && llamacpp.ok === true && JSON.stringify(llamacpp.models) === JSON.stringify(['llama-3.1-8b-instruct']),
  llamacpp ? JSON.stringify(llamacpp.models) : 'none');

// Bare host / missing /v1 must be completed to /v1 before GET /models.
const bareHost = await viaRenderer(MOCK);
check('base URL without /v1 is completed to /v1',
  !!bareHost && bareHost.ok === true && JSON.stringify(bareHost.models) === JSON.stringify(['root-model']),
  bareHost ? JSON.stringify(bareHost) : 'none');

// A pasted full endpoint must be stripped back to the API root.
const pastedChat = await viaRenderer(MOCK + '/root/v1/chat/completions');
check('pasted /chat/completions base URL is stripped',
  !!pastedChat && pastedChat.ok === true && JSON.stringify(pastedChat.models) === JSON.stringify(['root-model']),
  pastedChat ? JSON.stringify(pastedChat) : 'none');
const pastedModels = await viaRenderer(MOCK + '/root/v1/models');
check('pasted /models base URL is stripped',
  !!pastedModels && pastedModels.ok === true && JSON.stringify(pastedModels.models) === JSON.stringify(['root-model']),
  pastedModels ? JSON.stringify(pastedModels) : 'none');

// HTML 200 from a website/Cloudflare must be an error, not "0 models".
const html = await viaRenderer(MOCK + '/html/v1');
check('HTML response is reported as an error', !!html && html.ok === false, html ? String(html.error).slice(0, 80) : 'none');

// 401 keeps the provider's JSON error body so the dialog can show its message.
const err = await viaRenderer(MOCK + '/err/v1');
check('provider auth error is surfaced', !!err && err.ok === false && err.status === 401 && /Incorrect API key/.test(String(err.error)),
  err ? `${err.status} ${String(err.error).slice(0, 80)}` : 'none');

try { child.kill(); } catch { /* gone */ }
server.close();
clearTimeout(bail);
console.log(problems ? `\nMF_FAIL ${problems} problem(s)` : '\nMF_PASS model fetching: complete catalogue across pages');
process.exit(problems ? 1 : 0);
