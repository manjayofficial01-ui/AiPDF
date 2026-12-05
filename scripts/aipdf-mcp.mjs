#!/usr/bin/env node
/**
 * AiPDF Editor — MCP server (Model Context Protocol, stdio transport).
 *
 * Register it with an MCP client like this:
 *
 *   { "mcpServers": { "aipdf": { "command": "node",
 *       "args": ["/path/to/AiPDF/scripts/aipdf-mcp.mjs"] } } }
 *
 * What it exposes: every operation the in-app AI agent can perform
 * (read a page, search, OCR, add text, replace text, rotate pages, redact,
 * …) plus four editor-level tools — open_document, export_document,
 * document_info and list_commands. The catalogue is read from the running
 * editor at run time, so the server and the app can never disagree about
 * what an operation does or what it needs.
 *
 * Guarantees:
 *   - Local only. The editor is started with Chromium's debugging port bound
 *     to 127.0.0.1 (port 0, so the OS picks a free one); the server opens no
 *     listening socket of its own and never talks to a cloud service.
 *   - The same write audit as the UI. export_document runs the app's own
 *     proofForSave() and auditBeforeWrite(); an export that cannot prove its
 *     edits is refused, never written.
 *   - stdout is protocol-only. Every log line goes to stderr, so a client
 *     reading stdout sees clean JSON-RPC.
 *
 * Environment:
 *   AIPDF_CDP_PORT   attach to an already-running editor on this port
 *   AIPDF_DOCUMENT   a PDF to open at start-up
 */
import readline from 'node:readline';
import { launchApp, connect, waitForBoot } from './lib/aipdf-driver.mjs';

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'aipdf-editor', version: '3.0.0' };

const log = (...args) => console.error('[aipdf-mcp]', ...args);

/* ── The editor session ─────────────────────────────────────────────────── */

let session = null;

async function ensureSession() {
  if (session) return session;
  const port = Number(process.env.AIPDF_CDP_PORT || 0);
  if (port) {
    const cdp = await connect(port);
    await waitForBoot(cdp);
    session = { cdp, owned: false };
    log('attached to the editor on port', port);
    return session;
  }
  const app = await launchApp({ file: process.env.AIPDF_DOCUMENT || null });
  const cdp = await connect(app.port);
  await waitForBoot(cdp);
  session = { app, cdp, owned: true };
  log('editor started on port', app.port);
  return session;
}

/* ── Tool catalogue ─────────────────────────────────────────────────────── */

const EDITOR_TOOLS = [
  {
    name: 'open_document',
    description: 'Open a PDF from disk (absolute path) in the editor. Every other tool works on the open document.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'absolute path to the PDF' } },
      required: ['path'],
    },
  },
  {
    name: 'export_document',
    description: 'Write the current document to disk. The bytes go through the same trust proof and write audit as a manual save — if the edits cannot be verified, the export is refused and nothing is written.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'absolute path to write the PDF to' } },
      required: ['path'],
    },
  },
  {
    name: 'document_info',
    description: 'Name, path, page count, annotation count and dirty state of the open document.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_commands',
    description: 'Every command the ribbon, the menu bar and the command palette can dispatch, with its id.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_command',
    description: 'Dispatch any editor command by id (the same dispatch the ribbon buttons use).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'command id, e.g. docs:compare' },
        payload: { type: 'object', description: 'optional command payload' },
      },
      required: ['action'],
    },
  },
];

async function catalogue() {
  const { cdp } = await ensureSession();
  const tools = await cdp.call('toolCatalog');
  return [...EDITOR_TOOLS, ...tools];
}

/* ── JSON-RPC plumbing ──────────────────────────────────────────────────── */

const send = (message) => {
  process.stdout.write(JSON.stringify(message) + '\n');
};

const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

function textResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
    isError,
  };
}

async function callTool(name, args = {}) {
  const { cdp } = await ensureSession();
  switch (name) {
    case 'open_document':
      return cdp.call('openDocument', { path: args.path });
    case 'export_document':
      return cdp.call('exportDocument', { path: args.path });
    case 'document_info':
      return cdp.call('documentInfo');
    case 'list_commands':
      return cdp.call('commandCatalog');
    case 'run_command':
      return cdp.call('runCommand', args.action, args.payload);
    default:
      return cdp.call('callTool', { name, args });
  }
}

async function handle(message) {
  const { id, method, params } = message || {};
  if (!method) return;
  const isRequest = id !== undefined && id !== null;

  switch (method) {
    case 'initialize':
      return reply(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'AiPDF Editor runs locally on this machine. Open a PDF with open_document, then use the document tools. export_document writes the file through the editor\'s own write audit.',
      });
    case 'notifications/initialized':
    case 'initialized':
      return undefined;
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      try {
        return reply(id, { tools: await catalogue() });
      } catch (e) {
        log('tools/list failed:', e.message);
        return reply(id, { tools: EDITOR_TOOLS });
      }
    case 'tools/call': {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      try {
        const result = await callTool(name, args);
        return reply(id, textResult(result));
      } catch (e) {
        log('tool', name, 'failed:', e.message);
        return reply(id, textResult({ error: String(e.message || e) }, true));
      }
    }
    default:
      if (isRequest) return fail(id, -32601, `Method not found: ${method}`);
      return undefined;
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try { message = JSON.parse(trimmed); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  try {
    await handle(message);
  } catch (e) {
    log('handler failed:', e && e.message);
    if (message && message.id !== undefined && message.id !== null) fail(message.id, -32603, String(e && e.message || e));
  }
});

rl.on('close', async () => {
  if (session && session.owned && session.app) await session.app.close();
  process.exit(0);
});

log('ready — protocol', PROTOCOL_VERSION);
