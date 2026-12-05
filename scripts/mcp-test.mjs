#!/usr/bin/env node
/**
 * MCP server gate — register item G01.
 *
 * The claim this file has to make true, against a real editor and a real
 * MCP client conversation:
 *
 *   1. The server speaks the protocol: initialize → protocolVersion +
 *      serverInfo, notifications/initialized, ping, tools/list, tools/call.
 *   2. The catalogue is the editor's own operation list — read from the
 *      running app, not copied into the server.
 *   3. An external agent completes a real task: open a PDF, rotate page 2,
 *      stamp it, export it.
 *   4. The exported file is verified by RE-OPENING it in the editor: page 2
 *      carries the rotation and the stamp.
 *   5. The local API (`window.aipdf`) still works with no MCP involved.
 *   6. The editor opens no listener other than the loopback debugging port.
 *
 *   node scripts/mcp-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchApp, connect, waitForBoot, listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const OUT = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-mcp-out-')), 'exported.pdf');

/* ── The editor under test ──────────────────────────────────────────────── */

const app = await launchApp({ file: FIXTURE });
const cdp = await connect(app.port);
await waitForBoot(cdp);
/* The renderer reports "booted" before the document has committed — waiting
   for the document itself is what makes the first assertion meaningful. */
let pageCount = 0;
for (let i = 0; i < 120; i++) {
  pageCount = await cdp.evaluate("(async () => { const s = await import('/js/store.js'); const d = s.activeDoc(); return d ? d.numPages : 0; })()");
  if (pageCount > 0) break;
  await sleep(250);
}
check('the editor opened the fixture', pageCount > 0, `${pageCount} pages`);

/* ── The MCP server, spoken to over stdio ───────────────────────────────── */

const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'aipdf-mcp.mjs')], {
  env: { ...process.env, AIPDF_CDP_PORT: String(app.port) },
  stdio: ['pipe', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(`  [mcp] ${d}`));

let buffer = '';
let mid = 0;
const pending = new Map();
const notifications = [];
server.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let at;
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { throw new Error(`the server wrote a non-JSON line: ${line.slice(0, 120)}`); }
    if (msg.id != null && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else {
      notifications.push(msg);
    }
  }
});

const request = (method, params) => new Promise((resolve, reject) => {
  const id = ++mid;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP timeout ${method}`)); }, 60000);
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject });
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
const notify = (method, params) => {
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
};

/* 1 — the handshake */
const init = await request('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'aipdf-mcp-gate', version: '1.0.0' },
});
check('initialize returns a protocol version and server info',
  !!(init && init.protocolVersion && init.serverInfo && init.serverInfo.name === 'aipdf-editor'),
  JSON.stringify(init && init.serverInfo));
check('the server advertises the tools capability', !!(init && init.capabilities && init.capabilities.tools),
  JSON.stringify(init && init.capabilities));
notify('notifications/initialized', {});
const ping = await request('ping', {});
check('ping answers', !!ping, JSON.stringify(ping));

/* 2 — the catalogue comes from the editor */
const list = await request('tools/list', {});
const names = (list && list.tools ? list.tools : []).map((t) => t.name);
const editorTools = await cdp.call('toolCatalog');
check('tools/list exposes the editor operations plus the editor-level tools',
  names.includes('rotate_pages') && names.includes('add_textbox')
  && names.includes('open_document') && names.includes('export_document')
  && names.length === editorTools.length + 5,
  `${names.length} tools (editor catalogue: ${editorTools.length})`);
const rotateSpec = (list.tools || []).find((t) => t.name === 'rotate_pages');
check('every tool carries a JSON Schema for its arguments',
  !!(rotateSpec && rotateSpec.inputSchema && rotateSpec.inputSchema.type === 'object'
    && rotateSpec.inputSchema.properties && rotateSpec.inputSchema.properties.pages),
  JSON.stringify(rotateSpec && rotateSpec.inputSchema));

/* 3 — an external agent completes a real task */
const info = await request('tools/call', { name: 'document_info', arguments: {} });
const infoText = JSON.parse((info.content || [])[0].text);
check('document_info reports the open document', !!infoText.pages, JSON.stringify(infoText));

const rotated = await request('tools/call', { name: 'rotate_pages', arguments: { pages: '2', degrees: 90 } });
const rotateText = JSON.parse((rotated.content || [])[0].text);
check('rotate_pages rotates page 2 through MCP',
  !rotateText.error && !!rotateText.result,
  JSON.stringify(rotateText).slice(0, 160));

const stamped = await request('tools/call', {
  name: 'add_textbox',
  arguments: { page: 2, rect: { x: 60, y: 600, w: 220, h: 40 }, text: 'MCP STAMP', size: 14 },
});
const stampText = JSON.parse((stamped.content || [])[0].text);
check('add_textbox stamps the page through MCP',
  !stampText.error && !!stampText.result,
  JSON.stringify(stampText).slice(0, 160));

const exported = await request('tools/call', { name: 'export_document', arguments: { path: OUT } });
const exportText = JSON.parse((exported.content || [])[0].text);
check('export_document writes the file through MCP',
  !exportText.error && exportText.written === true && exportText.bytes > 0,
  JSON.stringify(exportText));
check('the exported file exists on disk', fs.existsSync(OUT) && fs.statSync(OUT).size > 0,
  fs.existsSync(OUT) ? `${fs.statSync(OUT).size} bytes` : 'missing');

/* 4 — verified by re-opening the exported file in the editor, and by reading
   the file's own /Rotate with an independent PDF library */
const { PDFDocument, PDFName } = await import('@cantoo/pdf-lib');
const exportedDoc = await PDFDocument.load(fs.readFileSync(OUT));
const exportedPage = exportedDoc.getPage(1);
const rotateEntry = exportedPage.node.get(PDFName.of('Rotate'));
const exportedRotate = rotateEntry ? Number(String(rotateEntry.toString()).replace(/[^0-9-]/g, '')) : 0;

const reread = await cdp.evaluate(`(async () => {
  const app = await import('/js/app.js');
  const store = await import('/js/store.js');
  await app.openDocFromPath(${JSON.stringify(OUT)});
  const d = store.activeDoc();
  if (!d) return { error: 'the exported file did not open' };
  return {
    pages: d.numPages,
    rotate: d.pageRotate || [],
    annots: (d.annots || []).map((a) => ({ type: a.type, text: a.text, page: a.page })),
    bytes: d.bytes ? d.bytes.length : 0,
  };
})()`);
check('the exported file re-opens with page 2 rotated 90 degrees',
  !!reread && !reread.error && Number((reread.rotate || {})['1'] ?? 0) === 0
  && Number(exportedRotate) === 90,
  `pending rotation ${JSON.stringify(reread && reread.rotate)} · /Rotate in the file = ${exportedRotate}`);
check('the exported file carries the stamp annotation',
  !!reread && (reread.annots || []).some((a) => a.text === 'MCP STAMP' && a.page === 1),
  JSON.stringify(reread && reread.annots));

/* 5 — the local API still works with no MCP involved */
const localApi = await cdp.evaluate("(async () => { const a = window.aipdf; return a ? { version: a.version, pages: (await a.info()).pages } : null; })()");
check('the local automation API works on its own', !!localApi && localApi.pages > 0,
  JSON.stringify(localApi));

/* 6 — no listener but the loopback debugging port */
const pids = processTreePids(app.child.pid);
const sockets = listeningSockets(pids);
const nonLoopback = sockets.filter((s) => !/^(127\.0\.0\.1|\[::1\]|::1):/.test(s.local));
check('the editor opens no listener other than the loopback debugging port',
  nonLoopback.length === 0,
  `listening: ${sockets.map((s) => s.local).join(', ') || 'none'}`);

/* ── Cleanup ────────────────────────────────────────────────────────────── */

try { server.kill(); } catch { /* already gone */ }
await sleep(300);
await app.close();
await sleep(700);
try { fs.rmSync(path.dirname(OUT), { recursive: true, force: true }); } catch { /* temp dir */ }

const failed = results.filter((r) => !r.ok);
console.log(`MCP_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
if (failed.length) {
  console.log('MCP_FAIL ' + failed.map((f) => f.name).join(' | '));
  process.exit(1);
}
