/**
 * Local driver for the AiPDF Editor automation surface.
 *
 * One channel, used by both external surfaces:
 *   - the MCP stdio server  (scripts/aipdf-mcp.mjs)
 *   - the aipdf-cli facade   (scripts/aipdf-cli.mjs)
 *
 * The driver starts the editor with Chromium's debugging port on 127.0.0.1
 * only (`--remote-debugging-address=127.0.0.1`, port 0 so the OS picks a
 * free one) and talks to the renderer over CDP. The editor itself opens no
 * listener of its own — this is the same loopback-only channel the test
 * harness uses, and it dies with the process.
 *
 * The port is read from Chromium's DevToolsActivePort file in the profile,
 * so nothing has to guess or reserve a port number.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchElectron, waitForDevTools, stopProcessTree } from './electron-harness.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Start the editor and return a handle with its loopback CDP port. */
export async function launchApp({ file = null, profile = null, extraArgs = [], env = process.env } = {}) {
  const dir = profile || fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-driver-'));
  const childEnv = { ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const args = [
    '.',
    `--user-data-dir=${dir}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--window-size=1440,900',
  ];
  if (file) args.push(file);
  args.push(...extraArgs);
  const child = launchElectron(args, { cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  const devtools = await waitForDevTools(dir, child);
  return {
    port: devtools.port,
    profile: dir,
    child,
    async close() {
      stopProcessTree(child);
      await sleep(600);
    },
  };
}

/** Find the renderer target of a running editor. */
export async function findTarget(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('the editor never exposed a renderer target');
}

/** Open a CDP session against the editor's renderer. */
export async function connect(port) {
  const target = await findTarget(port);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++mid;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout ${method}`)); }, 120000);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && (d.exception.description || d.exception.value)) || d.text || 'evaluation failed');
    }
    return r && r.result ? r.result.value : null;
  };
  return {
    target,
    evaluate,
    /** Call a function of the renderer's automation module. */
    call: (fn, ...args) => evaluate(
      `(async () => { const a = await import('/js/automation.js'); return await a.${fn}(${args.map((x) => JSON.stringify(x === undefined ? null : x)).join(', ')}); })()`,
    ),
    close: () => { try { ws.close(); } catch { /* already closed */ } },
  };
}

/** Wait until the renderer reports a booted app. */
export async function waitForBoot(cdp, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if (await cdp.evaluate('!!window.__aipdfBooted')) return true; } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('the renderer never reported __aipdfBooted');
}

/**
 * Every TCP socket the editor's process tree is listening on, with the local
 * address. Used to prove that the automation surfaces do not open a network
 * listener: anything not on 127.0.0.1 / ::1 would fail the check.
 */
export function listeningSockets(pids) {
  const out = [];
  const ps = spawnSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true });
  for (const line of (ps.stdout || '').split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+(\S+)\s+(\S+)\s+LISTENING\s+(\d+)/);
    if (!m) continue;
    if (!pids.includes(Number(m[3]))) continue;
    out.push({ local: m[1], pid: Number(m[3]) });
  }
  return out;
}

/** The pids of a launched editor's process tree. */
export function processTreePids(rootPid) {
  const ps = spawnSync('powershell', ['-NoProfile', '-Command',
    `$ids=@(${rootPid}); $all=Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${rootPid} -or $ids -contains $_.ParentProcessId };`
    + `$all.ProcessId -join ','`], { encoding: 'utf8', windowsHide: true });
  return String(ps.stdout || '').trim().split(',').map((n) => Number(n.trim())).filter(Boolean);
}
