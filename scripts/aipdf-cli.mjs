#!/usr/bin/env node
/**
 * AiPDF Editor — `aipdf-cli`: the local, offline batch facade over the
 * editor's own automation surface (register item G13).
 *
 * Method: every in-app operation is executed by the editor itself through
 * the same `automation.js` module the in-app agent uses — openDocument →
 * callTool → exportDocument. Nothing is re-implemented here, so a CLI edit
 * is the edit a person would make in the UI, and it inherits the editor's
 * write proof: buildDocBytes → proofForSave → auditBeforeWrite → write.
 * The one operation the editor genuinely has no tool for — merging
 * documents — runs in-process with @cantoo/pdf-lib, and every manifest
 * entry says which of the two engines ran it.
 *
 * Artifact: one JSON manifest per run (default `<out>/aipdf-manifest.json`)
 * recording, for every input file, the output it produced, the byte length
 * and the SHA-256 of both the input and the output, the operation, the
 * status and — when something failed — the error. The manifest is the
 * verifiable output the release gate asks for.
 *
 * Offline by construction: this file contains no HTTP client, no telemetry
 * and no cloud service. It starts one local process (the editor) and
 * talks to it over Chromium's debugging port on 127.0.0.1. The driver
 * performs exactly one loopback HTTP GET of its own — to Chromium's
 * /json/list endpoint — to find the renderer target.
 *
 *   node scripts/aipdf-cli.mjs --help
 *   node scripts/aipdf-cli.mjs rotate --dir in --out out --degrees 90
 *
 * The full, versioned contract lives in docs/AIPDF-CLI.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { launchApp, connect, waitForBoot, listeningSockets, processTreePids } from './lib/aipdf-driver.mjs';

export const CLI_VERSION = '1.0.0';
export const CONTRACT_VERSION = '1.0.0';
export const MANIFEST_SCHEMA = 'aipdf-cli/manifest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── Tiny helpers ───────────────────────────────────────────────────────── */

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Byte length and digest of a file on disk. */
function digestOf(file) {
  const buf = fs.readFileSync(file);
  return { bytes: buf.length, sha256: sha256(buf) };
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Usage errors exit 2; they are the caller's mistake, not a failed file. */
class UsageError extends Error {}

function usage(message) {
  throw new UsageError(message);
}

/* ── Argument parsing ───────────────────────────────────────────────────── */

/**
 * Long options only (`--name value` and `--name=value`), plus the file
 * arguments that follow the command. A value that starts with `--` is
 * treated as the next flag, so `--pages 1-4` works and `--force` does not
 * swallow the file list.
 */
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { opts._.push(...argv.slice(i + 1)); break; }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const key = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
      let value = eq > 0 ? arg.slice(eq + 1) : undefined;
      if (value === undefined) {
        const next = argv[i + 1];
        if (next !== undefined && !(next.startsWith('--') && next.length > 2)) { value = next; i++; }
        else value = true;
      }
      opts[key.replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = value;
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const short = { h: 'help', v: 'version', d: 'dir', o: 'out', j: 'json', q: 'quiet' }[arg.slice(1)] || arg.slice(1);
      const next = argv[i + 1];
      if (['help', 'version', 'json', 'quiet'].includes(short)) opts[short] = true;
      else if (next !== undefined && !next.startsWith('-')) { opts[short] = next; i++; }
      else opts[short] = true;
      continue;
    }
    opts._.push(arg);
  }
  return opts;
}

/* ── Input selection ────────────────────────────────────────────────────── */

/** Every PDF of a folder, plus every explicit file, de-duplicated, sorted. */
function resolveInputs(opts) {
  const files = [];
  if (opts.dir) {
    const dir = path.resolve(String(opts.dir));
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) usage(`--dir is not a folder: ${dir}`);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /\.pdf$/i.test(entry.name)) files.push(path.join(dir, entry.name));
    }
  }
  if (opts.files) {
    for (const raw of String(opts.files).split(',')) {
      const name = raw.trim();
      if (name) files.push(path.resolve(name));
    }
  }
  for (const raw of opts._) files.push(path.resolve(raw));
  const seen = new Set();
  const unique = [];
  for (const file of files) {
    const key = path.resolve(file).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(file);
  }
  return unique.sort((a, b) => a.localeCompare(b));
}

/** Where an operation writes its result. */
function outputDirFor(opts, command) {
  if (!opts.out) {
    if (command === 'page list') return null;
    usage(`--out <dir> is required for "${command}" — the CLI never writes into the input folder by default.`);
  }
  const dir = path.resolve(String(opts.out));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* ── The editor session ─────────────────────────────────────────────────── */

/**
 * One editor for the whole run. The driver starts it with Chromium's
 * debugging port bound to 127.0.0.1 only, in a fresh temporary profile.
 * `AIPDF_CDP_PORT` attaches to an editor that is already running instead.
 */
class EditorSession {
  constructor() {
    this.app = null;
    this.cdp = null;
    this.owned = false;
    this.port = 0;
    this.appVersion = null;
  }

  async ensure() {
    if (this.cdp) return this.cdp;
    const attach = Number(process.env.AIPDF_CDP_PORT || 0);
    if (attach) {
      this.cdp = await connect(attach);
      await waitForBoot(this.cdp);
      this.port = attach;
      this.owned = false;
    } else {
      this.app = await launchApp({});
      this.cdp = await connect(this.app.port);
      await waitForBoot(this.cdp);
      this.port = this.app.port;
      this.owned = true;
    }
    this.appVersion = await this.appVersionOf();
    return this.cdp;
  }

  async appVersionOf() {
    try {
      const version = await this.cdp.evaluate('(window.aipdf && window.aipdf.version) ? window.aipdf.version : null');
      if (version) return String(version);
    } catch { /* fall through to the package version */ }
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || null;
    } catch { return null; }
  }

  /** Let the editor's filesystem bridge accept a path it did not see. */
  async grant(file) {
    try {
      return await this.cdp.evaluate(
        `(window.api && window.api.grantDroppedFile) ? window.api.grantDroppedFile(${JSON.stringify(file)}).then(() => true, () => false) : false`,
      );
    } catch { return false; }
  }

  /** The editor's own operation catalogue — one description of every tool. */
  async catalogue() {
    return (await this.cdp.call('toolCatalog')) || [];
  }

  /** The sockets the editor's process tree listens on. */
  listeners() {
    if (!this.app || !this.app.child) return [];
    return listeningSockets(processTreePids(this.app.child.pid));
  }

  async close() {
    try { this.cdp && this.cdp.close(); } catch { /* already closed */ }
    if (this.app) await this.app.close();
  }
}

/* ── Manifest ───────────────────────────────────────────────────────────── */

function newManifest(command, opts) {
  return {
    schema: MANIFEST_SCHEMA,
    contractVersion: CONTRACT_VERSION,
    tool: { name: 'aipdf-cli', version: CLI_VERSION },
    command,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    elapsedMs: 0,
    appVersion: null,
    offline: true,
    options: {},
    session: null,
    summary: { total: 0, ok: 0, failed: 0, outputFiles: 0, inputBytes: 0, outputBytes: 0, pages: 0 },
    entries: [],
  };
}

/** Fold the per-file records into the run summary. */
function summarise(manifest) {
  let ok = 0;
  let failed = 0;
  let inputBytes = 0;
  let outputBytes = 0;
  let pages = 0;
  const outputs = new Set();
  for (const entry of manifest.entries) {
    if (entry.status === 'ok') ok++;
    else failed++;
    inputBytes += entry.inputBytes || 0;
    outputBytes += entry.outputBytes || 0;
    pages += entry.pages || 0;
    if (entry.status === 'ok' && entry.output) outputs.add(entry.output.toLowerCase());
  }
  manifest.summary = {
    total: manifest.entries.length,
    ok,
    failed,
    outputFiles: outputs.size,
    inputBytes,
    outputBytes,
    pages,
  };
  return manifest.summary;
}

function writeManifest(manifest, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return target;
}

/* ── Human-readable output ──────────────────────────────────────────────── */

function report(manifest, opts, manifestPath) {
  const s = manifest.summary;
  const lines = [];
  for (const entry of manifest.entries) {
    if (opts.quiet) break;
    const where = entry.output ? `${path.basename(entry.input)} -> ${path.basename(entry.output)}` : path.basename(entry.input);
    const extra = entry.status === 'ok'
      ? `${entry.pages || 0}p${entry.outputBytes ? ', ' + entry.outputBytes + 'B' : ''}`
      : `FAILED: ${entry.error}`;
    lines.push(`  ${entry.status === 'ok' ? 'ok  ' : 'fail'}  ${where}  ${extra}`);
  }
  if (!opts.quiet) {
    for (const line of lines) console.log(line);
    console.log(`${manifest.command}: ${s.ok} ok, ${s.failed} failed, ${s.outputFiles} output file(s), ${manifest.elapsedMs} ms`);
  }
  console.log(`Manifest: ${manifestPath}`);
}

/* ── The in-app operations ──────────────────────────────────────────────── */

/**
 * One document, end to end: open it, run the editor's operation on it,
 * export it through the editor's writer. The editor's write proof runs
 * inside `exportDocument`, so an edit that cannot prove itself is refused
 * and nothing is written.
 */
async function runInApp(session, { input, output, tool, args, wantExport = true }) {
  await session.grant(input);
  const opened = await session.cdp.call('openDocument', { path: input });
  if (!opened || !opened.pages) throw new Error(`the editor could not open ${path.basename(input)}`);
  if (output) await session.grant(output);

  let toolResult = null;
  if (tool) {
    const callArgs = typeof args === 'function' ? args(opened) : args;
    toolResult = await session.cdp.call('callTool', { name: tool, args: callArgs });
    const result = toolResult && toolResult.result;
    if (result && result.ok === false) throw new Error(result.error || `${tool} refused the change`);
    if (result && result.error) throw new Error(result.error);
  }

  let exported = null;
  if (wantExport && output) {
    exported = await session.cdp.call('exportDocument', { path: output });
    if (!exported || !exported.written) throw new Error(`the editor did not write ${path.basename(output)}`);
  }
  return { opened, toolResult, exported };
}

/** A page range the editor understands ("3", "1-4"). */
function rangeArg(pages, total) {
  if (!pages) return `1-${total}`;
  const raw = String(pages).trim();
  if (raw === 'all') return `1-${total}`;
  return raw;
}

/* ── Commands ───────────────────────────────────────────────────────────── */

async function cmdPageList(ctx) {
  const { session, opts, manifest } = ctx;
  await session.ensure();
  for (const input of ctx.inputs) {
    const entry = ctx.newEntry(input, null, 'page_list', 'in-app');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      await session.grant(input);
      const info = await session.cdp.call('openDocument', { path: input });
      if (!info || !info.pages) throw new Error('the editor could not open the document');
      const listed = await session.cdp.call('callTool', { name: 'list_pages', args: {} });
      entry.pages = info.pages;
      entry.status = 'ok';
      entry.detail = { pages: info.pages, listed: (listed && listed.result && listed.result.detail) || '' };
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
}

async function cmdRotate(ctx) {
  const { session, opts, manifest } = ctx;
  await session.ensure();
  const degrees = opts.degrees === undefined ? 90 : Number(opts.degrees);
  if (![90, 180, 270].includes(degrees)) usage(`--degrees must be 90, 180 or 270 (got ${opts.degrees}).`);
  for (const input of ctx.inputs) {
    const output = ctx.outputFor(input);
    const entry = ctx.newEntry(input, output, 'rotate', 'in-app');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      const done = await runInApp(session, {
        input,
        output,
        tool: 'rotate_pages',
        args: (opened) => ({ pages: rangeArg(opts.pages, opened.pages), degrees }),
        wantExport: true,
      });
      entry.pages = done.opened.pages;
      entry.detail = { degrees, pages: rangeArg(opts.pages, done.opened.pages), rotated: (done.toolResult.result || {}).pages || [] };
      entry.status = 'ok';
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
}

async function cmdExport(ctx) {
  const { session, opts, manifest } = ctx;
  await session.ensure();
  for (const input of ctx.inputs) {
    const output = ctx.outputFor(input);
    const entry = ctx.newEntry(input, output, 'export', 'in-app');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      const done = await runInApp(session, { input, output, tool: null, args: {}, wantExport: true });
      entry.pages = done.opened.pages;
      entry.detail = { bytes: (done.exported || {}).bytes || 0 };
      entry.status = 'ok';
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
}

/**
 * OCR. The editor keeps recognition in its runtime layer (`doc.ocr`), not
 * in the PDF stream, so the recognised text is delivered as a JSON sidecar
 * next to the exported document — the same text the editor's own OCR panel
 * shows, from the same engine.
 */
async function cmdOcr(ctx) {
  const { session, opts, manifest } = ctx;
  await session.ensure();
  const lang = String(opts.lang || 'eng');
  if (lang !== 'eng') usage(`--lang must be "eng" — the editor's ocr_page operation recognises with the English pack (other packs are set in the app's OCR panel).`);
  const sidecarKind = String(opts.sidecar || 'json');
  if (!['json', 'txt', 'both'].includes(sidecarKind)) usage('--sidecar must be json, txt or both.');
  for (const input of ctx.inputs) {
    const output = ctx.outputFor(input);
    const entry = ctx.newEntry(input, output, 'ocr', 'in-app');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      const opened = await session.cdp.call('openDocument', { path: input });
      if (!opened || !opened.pages) throw new Error('the editor could not open the document');
      const pages = [];
      const wanted = rangeArg(opts.pages, opened.pages);
      for (let page = 1; page <= opened.pages; page++) {
        if (!inRange(page, wanted, opened.pages)) continue;
        const rec = await session.cdp.call('callTool', { name: 'ocr_page', args: { page } });
        const result = (rec && rec.result) || {};
        pages.push({ page, engine: result.engine || null, text: result.text || '', note: result.note || null });
      }
      const sidecarDoc = {
        schema: 'aipdf-cli/ocr',
        contractVersion: CONTRACT_VERSION,
        input,
        pages,
        chars: pages.reduce((n, p) => n + p.text.length, 0),
      };
      const sidecarPaths = ctx.sidecarPaths(input);
      if (sidecarKind === 'json' || sidecarKind === 'both') {
        fs.writeFileSync(sidecarPaths.json, JSON.stringify(sidecarDoc, null, 2) + '\n', 'utf8');
      }
      if (sidecarKind === 'txt' || sidecarKind === 'both') {
        fs.writeFileSync(sidecarPaths.txt, pages.map((p) => p.text).join('\n\n'), 'utf8');
      }
      const written = sidecarKind === 'txt' ? sidecarPaths.txt : sidecarPaths.json;
      let exported = null;
      if (!opts.noExport && output) {
        await session.grant(output);
        exported = await session.cdp.call('exportDocument', { path: output });
        if (!exported || !exported.written) throw new Error('the editor did not write the exported document');
      } else {
        // Without an exported PDF the sidecar is the output of this file.
        entry.output = written;
      }
      entry.pages = opened.pages;
      entry.detail = {
        recognisedPages: pages.length,
        chars: sidecarDoc.chars,
        engines: [...new Set(pages.map((p) => p.engine).filter(Boolean))],
        sidecar: { path: written, bytes: fs.statSync(written).size, sha256: digestOf(written).sha256 },
      };
      entry.status = 'ok';
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
}

/**
 * Merge. The editor has no "merge documents" operation, so this runs
 * in-process with @cantoo/pdf-lib. Every input is still listed in the
 * manifest, and the manifest says `engine: "in-process"`.
 */
async function cmdMerge(ctx) {
  const { opts, manifest } = ctx;
  const output = ctx.mergedOutput;
  const merged = await PDFDocument.create();
  const copied = [];
  let pages = 0;
  for (const input of ctx.inputs) {
    const entry = ctx.newEntry(input, output, 'merge', 'in-process');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      const source = await PDFDocument.load(fs.readFileSync(input), { ignoreEncryption: false });
      const indices = source.getPageIndices();
      if (!indices.length) throw new Error('the document has no pages');
      const parts = await merged.copyPages(source, indices);
      for (const page of parts) merged.addPage(page);
      pages += parts.length;
      copied.push(input);
      entry.pages = parts.length;
      entry.detail = { mergedInto: output, order: copied.length, pageCount: parts.length };
      entry.status = 'ok';
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
  if (copied.length) {
    const bytes = await merged.save();
    fs.writeFileSync(output, bytes);
    for (const entry of manifest.entries) {
      if (entry.operation !== 'merge' || entry.status !== 'ok') continue;
      entry.outputBytes = bytes.length;
      entry.outputSha256 = sha256(bytes);
    }
  }
}

/**
 * Batch. A recipe is a list of editor operations; each step is applied to
 * the open document through the editor's own tool, so the batch is exactly
 * a sequence of things a person could do in the UI.
 */
async function cmdBatch(ctx) {
  const { session, opts, manifest } = ctx;
  await session.ensure();
  if (!opts.recipe) usage('--recipe <file.json> is required for "batch".');
  const recipePath = path.resolve(String(opts.recipe));
  if (!fs.existsSync(recipePath)) usage(`the recipe file does not exist: ${recipePath}`);
  let recipe;
  try {
    recipe = JSON.parse(fs.readFileSync(recipePath, 'utf8'));
  } catch (error) {
    usage(`the recipe file is not valid JSON: ${error.message}`);
  }
  const steps = Array.isArray(recipe.steps) ? recipe.steps : [];
  if (!steps.length) usage('the recipe has no steps.');
  const catalogue = await session.catalogue();
  const known = new Set(catalogue.map((t) => t.name));
  for (const step of steps) {
    const op = step && step.op;
    if (!op) usage('every recipe step needs an "op".');
    if (known.size && !known.has(op)) usage(`"${op}" is not an editor operation. Known: ${[...known].sort().join(', ')}`);
  }
  manifest.options.recipe = { id: recipe.id || null, name: recipe.name || null, steps: steps.length };
  for (const input of ctx.inputs) {
    const output = ctx.outputFor(input);
    const entry = ctx.newEntry(input, output, 'batch', 'in-app');
    manifest.entries.push(entry);
    const stop = ctx.tick(entry);
    try {
      await session.grant(input);
      const opened = await session.cdp.call('openDocument', { path: input });
      if (!opened || !opened.pages) throw new Error('the editor could not open the document');
      const applied = [];
      for (const step of steps) {
        const args = { ...(step.args && typeof step.args === 'object' ? step.args : {}) };
        for (const [key, value] of Object.entries(step)) {
          if (key !== 'op' && key !== 'args' && key !== 'id') args[key] = value;
        }
        const rec = await session.cdp.call('callTool', { name: step.op, args });
        const result = (rec && rec.result) || {};
        if (result.ok === false) throw new Error(result.error || `${step.op} refused the change`);
        applied.push({ op: step.op, result });
      }
      if (output) await session.grant(output);
      const exported = await session.cdp.call('exportDocument', { path: output });
      if (!exported || !exported.written) throw new Error('the editor did not write the exported document');
      entry.pages = opened.pages;
      entry.detail = { steps: applied.map((a) => a.op) };
      entry.status = 'ok';
    } catch (error) {
      entry.status = 'failed';
      entry.error = String(error && error.message ? error.message : error);
    } finally {
      stop();
    }
  }
}

/* ── Page ranges ────────────────────────────────────────────────────────── */

/** "3" / "1-4" / "1-4,7" / "all" → a predicate over 1-based page numbers. */
function inRange(page, range, total) {
  const raw = String(range || '').trim();
  if (!raw || raw === 'all') return true;
  return raw.split(',').some((part) => {
    const chunk = part.trim();
    if (!chunk) return false;
    if (chunk.includes('-')) {
      const [from, to] = chunk.split('-').map((n) => Number(n.trim()));
      if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
      return page >= Math.min(from, to) && page <= Math.max(from, to);
    }
    const n = Number(chunk);
    return Number.isFinite(n) && page === n;
  });
}

/* ── Help ───────────────────────────────────────────────────────────────── */

const HELP = `aipdf-cli ${CLI_VERSION} — local batch facade for AiPDF Editor (contract ${CONTRACT_VERSION})

Usage:
  node scripts/aipdf-cli.mjs <command> [options]

Commands:
  page list        List the pages of every input document (read-only).
  rotate           Rotate pages of every input document.
  merge            Merge every input document into one PDF.
  export           Re-export every input document through the editor's writer.
  ocr              Recognise every input document and write a text sidecar.
  batch            Run a recipe of editor operations over every input document.

Options:
  --dir <path>       folder of PDFs to process
  --files <a,b>      explicit input files (comma separated)
  --out <dir>        output folder (required for every writing command)
  --manifest <path>  manifest file (default: <out>/aipdf-manifest.json)
  --json             print the manifest to stdout instead of the report
  --quiet            do not print the per-file report
  --force            allow writing over an existing file
  rotate:
  --degrees <90|180|270>  clockwise rotation (default 90)
  --pages <range>         pages to rotate (default: all)
  merge:
  --name <file.pdf>       merged file name (default merged.pdf)
  ocr:
  --pages <range>         pages to recognise (default: all)
  --lang <eng>            recognition language (the editor operation uses eng)
  --sidecar <json|txt|both>  sidecar format (default json)
  --no-export             write the sidecar only, no PDF
  batch:
  --recipe <file.json>    recipe of editor operations

Exit codes:
  0  every requested file succeeded
  1  one or more files failed (the manifest says which)
  2  usage error

Offline by construction: no HTTP client, no telemetry, no cloud service. The
CLI starts the editor on this machine and talks to it over Chromium's
debugging port on 127.0.0.1 only. The full contract is in docs/AIPDF-CLI.md.
`;

/**
 * Command-specific option checks, done before the editor is started so an
 * unusable request never costs a launch.
 */
function validateOptions(command, opts) {
  if (command === 'rotate') {
    const degrees = opts.degrees === undefined ? 90 : Number(opts.degrees);
    if (![90, 180, 270].includes(degrees)) usage(`--degrees must be 90, 180 or 270 (got ${opts.degrees}).`);
  }
  if (command === 'ocr') {
    const lang = String(opts.lang || 'eng');
    if (lang !== 'eng') usage('--lang must be "eng" — the editor\'s ocr_page operation recognises with the English pack (other packs are set in the app\'s OCR panel).');
    const sidecar = String(opts.sidecar || 'json');
    if (!['json', 'txt', 'both'].includes(sidecar)) usage('--sidecar must be json, txt or both.');
  }
  if (command === 'batch' && !opts.recipe) usage('--recipe <file.json> is required for "batch".');
}

/* ── Main ───────────────────────────────────────────────────────────────── */

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseArgs(argv);
  if (opts.help || opts.h || (opts._.length === 0 && !opts.version)) {
    console.log(HELP);
    return 0;
  }
  if (opts.version || opts.v) {
    console.log(`aipdf-cli ${CLI_VERSION} (contract ${CONTRACT_VERSION})`);
    return 0;
  }

  const words = opts._.slice();
  let command = words.shift();
  if (command === 'page') {
    const sub = words.shift();
    if (sub !== 'list') usage('the only "page" subcommand is "list" (aipdf-cli page list).');
    command = 'page list';
  }
  opts._ = words;

  const known = ['page list', 'rotate', 'merge', 'export', 'ocr', 'batch'];
  if (!known.includes(command)) usage(`unknown command "${command}". Known: ${known.join(', ')}.`);
  validateOptions(command, opts);

  const manifest = newManifest(command, opts);
  const started = Date.now();
  const inputs = resolveInputs(opts);
  if (!inputs.length) usage('no input files — give --dir <folder> or file names.');
  for (const file of inputs) {
    if (!fs.existsSync(file)) usage(`input file does not exist: ${file}`);
  }
  const outDir = outputDirFor(opts, command);
  const manifestPath = path.resolve(String(opts.manifest || path.join(outDir || os.tmpdir(), 'aipdf-manifest.json')));

  /* Every output path is decided and checked before anything runs, so a
     refusal ("that would overwrite the input") is a usage error rather
     than a half-finished batch. */
  const outputs = new Map();
  const writes = new Set(['rotate', 'export', 'ocr', 'batch']);
  if (writes.has(command)) {
    for (const input of inputs) {
      const target = path.join(outDir, path.basename(input));
      if (samePath(target, input) && !opts.force) {
        usage(`the output would overwrite the input (${path.basename(input)}) — pick a different --out, or pass --force.`);
      }
      if (fs.existsSync(target) && !opts.force) {
        usage(`the output already exists (${target}) — pass --force to replace it.`);
      }
      outputs.set(input, target);
      if (command === 'ocr') {
        const stem = path.basename(input).replace(/\.pdf$/i, '');
        for (const name of [stem + '.ocr.json', stem + '.ocr.txt']) {
          const sidecar = path.join(outDir, name);
          if (fs.existsSync(sidecar) && !opts.force) {
            usage(`the OCR sidecar already exists (${sidecar}) — pass --force to replace it.`);
          }
        }
      }
    }
  }
  let mergedOutput = null;
  if (command === 'merge') {
    const name = String(opts.name || 'merged.pdf');
    mergedOutput = path.join(outDir, name.endsWith('.pdf') ? name : name + '.pdf');
    if (fs.existsSync(mergedOutput) && !opts.force) {
      usage(`the merged output already exists (${mergedOutput}) — pass --force to replace it.`);
    }
  }

  const session = new EditorSession();
  const ctx = {
    session,
    opts,
    manifest,
    inputs,
    outDir,
    mergedOutput,
    newEntry(input, output, operation, engine) {
      const entry = {
        index: manifest.entries.length,
        input,
        output: output || null,
        operation,
        engine,
        status: 'failed',
        error: null,
        inputBytes: 0,
        inputSha256: null,
        outputBytes: 0,
        outputSha256: null,
        pages: 0,
        durationMs: 0,
        detail: null,
      };
      try {
        const digest = digestOf(input);
        entry.inputBytes = digest.bytes;
        entry.inputSha256 = digest.sha256;
      } catch (error) {
        entry.error = String(error && error.message ? error.message : error);
      }
      return entry;
    },
    outputFor(input) {
      return outputs.get(input) || path.join(outDir, path.basename(input));
    },
    /** The JSON and plain-text sidecar paths for one input document. */
    sidecarPaths(input) {
      const stem = path.basename(input).replace(/\.pdf$/i, '');
      return {
        json: path.join(outDir, stem + '.ocr.json'),
        txt: path.join(outDir, stem + '.ocr.txt'),
      };
    },
    sidecarFor(input) {
      return this.sidecarPaths(input).json;
    },
    /** A per-file stopwatch, so every entry carries its own duration. */
    tick(entry) {
      const started = Date.now();
      return () => { entry.durationMs = Date.now() - started; };
    },
  };

  manifest.options = {
    dir: opts.dir ? path.resolve(String(opts.dir)) : null,
    out: outDir,
    degrees: opts.degrees === undefined ? null : Number(opts.degrees),
    pages: opts.pages ? String(opts.pages) : null,
    lang: opts.lang ? String(opts.lang) : null,
    sidecar: opts.sidecar ? String(opts.sidecar) : null,
    name: opts.name ? String(opts.name) : null,
    force: !!opts.force,
    inputCount: inputs.length,
  };

  const runner = {
    'page list': cmdPageList,
    rotate: cmdRotate,
    merge: cmdMerge,
    export: cmdExport,
    ocr: cmdOcr,
    batch: cmdBatch,
  }[command];

  let exitCode = 0;
  let sockets = [];
  try {
    await runner(ctx);
    // Fill in the output digests of every successful entry.
    for (const entry of manifest.entries) {
      if (entry.status !== 'ok' || !entry.output) continue;
      try {
        const digest = digestOf(entry.output);
        entry.outputBytes = digest.bytes;
        entry.outputSha256 = digest.sha256;
      } catch (error) {
        entry.status = 'failed';
        entry.error = `the output file could not be read back: ${error.message}`;
      }
    }
  } catch (error) {
    // A usage error is the caller's mistake, not a failed run: it must not be
    // swallowed into the manifest as a run-level failure.
    if (error instanceof UsageError) throw error;
    // A run-level failure (the editor could not start, the recipe was
    // broken) still produces a manifest, so the failure is verifiable.
    manifest.error = String(error && error.message ? error.message : error);
    exitCode = 1;
  } finally {
    // The sockets are read while the editor is still alive — afterwards the
    // process tree is gone and the check would see nothing.
    try { sockets = session.listeners(); } catch { /* the editor never started */ }
    await session.close();
  }

  manifest.finishedAt = new Date().toISOString();
  manifest.elapsedMs = Date.now() - started;
  if (session.appVersion) manifest.appVersion = session.appVersion;
  manifest.session = {
    launchedByCli: session.owned,
    cdpPort: session.port || null,
    offline: true,
  };
  try {
    manifest.offline = {
      localOnly: true,
      listeners: sockets.map((s) => s.local),
      nonLoopback: sockets.filter((s) => !/^(127\.0\.0\.1|\[::1\]|::1):/.test(s.local)).map((s) => s.local),
    };
  } catch { /* the editor is already gone — the manifest keeps `offline: true` */ }

  summarise(manifest);
  writeManifest(manifest, manifestPath);

  if (opts.json) {
    process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
  } else {
    report(manifest, opts, manifestPath);
  }
  if (manifest.summary.failed > 0 || exitCode !== 0) {
    console.error(`aipdf-cli: ${manifest.summary.failed} of ${manifest.summary.total} file(s) failed. Manifest: ${manifestPath}`);
    return 1;
  }
  return exitCode;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`aipdf-cli: ${error.message}`);
    console.error('Run `node scripts/aipdf-cli.mjs --help` for the contract.');
    process.exitCode = 2;
  } else {
    console.error(`aipdf-cli: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 1;
  }
}
