#!/usr/bin/env node
/**
 * perf-gate.mjs — the regression gate for the published performance budget.
 *
 * It re-measures the same scenarios as scripts/perf-probe.mjs and compares the
 * measured numbers against the budgets in docs/PERF-TARGETS.json.
 *
 *   - a metric fails when  measured > max x (1 + tolerance)
 *   - a metric that cannot be measured on this machine (for example the web
 *     edition's p75 field data, which needs production traffic) is reported as
 *     `notexercised` with its reason and is NOT counted as a pass
 *   - the final line is machine readable:
 *         PERF_GATE_RESULT pass=N fail=M notexercised=K
 *   and the exit code is non-zero whenever fail > 0
 *
 * Run counts are deliberately reduced compared with the probe (n=1 per
 * scenario against the probe's n=3/3/2/2) so the gate stays inside a CI job;
 * the 15 % tolerance in docs/PERF-TARGETS.json absorbs the machine-to-machine
 * variance that a single run cannot average out. The gate prints its run
 * counts so the reduction is never invisible.
 *
 *   npm run perf:gate
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixtures, runLaunch, aggregateRoles, median } from './perf-probe.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = process.env.AIPDF_PERF_TARGETS
  ? path.resolve(process.env.AIPDF_PERF_TARGETS)
  : path.join(ROOT, 'docs', 'PERF-TARGETS.json');

const RUNS = { cold: 2, warm: 1, textOpen: 1, imageOpen: 1 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round1 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/* ── measurements ───────────────────────────────────────────────────────── */
async function measure() {
  const fixtures = await buildFixtures();
  const freshProfile = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `aipdf-gate-${tag}-`));
  const cold = [];
  const warm = [];
  const textOpen = [];
  const imageOpen = [];

  for (let i = 0; i < RUNS.cold; i++) {
    cold.push(await runLaunch({ label: `gate-cold-${i + 1}`, profile: freshProfile('cold'), file: null, wantDoc: false }));
  }
  const warmProfile = freshProfile('warm');
  for (let i = 0; i < RUNS.warm; i++) {
    warm.push(await runLaunch({ label: `gate-warm-${i + 1}`, profile: warmProfile, file: null, wantDoc: false }));
  }
  for (let i = 0; i < RUNS.textOpen; i++) {
    textOpen.push(await runLaunch({ label: `gate-text-${i + 1}`, profile: freshProfile('text'), file: fixtures.text.path, wantDoc: true }));
  }
  for (let i = 0; i < RUNS.imageOpen; i++) {
    imageOpen.push(await runLaunch({ label: `gate-image-${i + 1}`, profile: freshProfile('image'), file: fixtures.image.path, wantDoc: true }));
  }

  const idle = [...cold, ...warm];
  const m = {
    coldBootMs: median(cold.map((r) => r.bootedMs)),
    coldFrameMs: median(cold.map((r) => r.firstFrameMs)),
    coldRendererBootMs: median(cold.map((r) => r.rendererBootMs)),
    warmBootMs: median(warm.map((r) => r.bootedMs)),
    warmFrameMs: median(warm.map((r) => r.firstFrameMs)),
    idleWorkingSetMb: median(idle.map((r) => r.workingSetMb)),
    idlePrivateMb: median(idle.map((r) => r.privateMb)),
    textOpenBootToPaintMs: median(textOpen.map((r) => r.bootToPaintMs)),
    textOpenPaintMs: median(textOpen.map((r) => r.paintMs)),
    textOpenWorkingSetMb: median(textOpen.map((r) => r.workingSetMb)),
    textOpenSettledWorkingSetMb: median(textOpen.map((r) => r.settledWorkingSetMb)),
    imageOpenBootToPaintMs: median(imageOpen.map((r) => r.bootToPaintMs)),
    imageOpenPaintMs: median(imageOpen.map((r) => r.paintMs)),
    imageOpenWorkingSetMb: median(imageOpen.map((r) => r.workingSetMb)),
    imageOpenSettledWorkingSetMb: median(imageOpen.map((r) => r.settledWorkingSetMb)),
    idleProcessCount: median(idle.map((r) => r.electronProcs)),
    imageProcessCount: median(imageOpen.map((r) => r.electronProcs)),
  };
  const settledOnly = (runs) => aggregateRoles(runs.map((r) => ({ tree: r.settledTree })).filter((r) => r.tree));
  const roleScopes = {
    idle: aggregateRoles(idle),
    'text-doc': aggregateRoles(textOpen),
    'image-doc': aggregateRoles(imageOpen),
    'text-doc-settled': settledOnly(textOpen),
    'image-doc-settled': settledOnly(imageOpen),
  };
  const roleMb = (scope, role) => {
    const hit = (roleScopes[scope] || []).find((r) => r.role === role);
    return hit ? hit.mb : null;
  };
  const roleCount = (scope, role) => {
    const hit = (roleScopes[scope] || []).find((r) => r.role === role);
    return hit ? hit.count : null;
  };
  const painted = {
    'text-open': textOpen.every((r) => r.docOpen && r.docOpen.painted),
    'image-open': imageOpen.every((r) => r.docOpen && r.docOpen.painted),
  };
  return { m, roleMb, roleCount, painted, runs: { cold, warm, textOpen, imageOpen }, roleScopes, fixtures };
}

/* ── main ───────────────────────────────────────────────────────────────── */
async function main() {
  if (!fs.existsSync(TARGETS)) {
    console.error(`PERF_GATE_RESULT pass=0 fail=1 notexercised=0`);
    console.error(`perf-gate: budgets not found at ${TARGETS}`);
    process.exit(1);
  }
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(TARGETS, 'utf8'));
  } catch (e) {
    console.error(`PERF_GATE_RESULT pass=0 fail=1 notexercised=0`);
    console.error(`perf-gate: ${TARGETS} is not readable JSON (${e.message})`);
    process.exit(1);
  }
  const budgets = spec.budgets || [];
  const tolerance = typeof spec.tolerance === 'number' ? spec.tolerance : 0.15;

  console.log(`perf-gate — budgets from ${path.relative(ROOT, TARGETS)}`);
  console.log(`perf-gate — default tolerance ${(tolerance * 100).toFixed(0)} % (fail when measured > budget x ${(1 + tolerance).toFixed(2)}); a budget may carry its own band`);
  console.log(`perf-gate — run counts: cold ${RUNS.cold}, warm ${RUNS.warm}, 300-page text open ${RUNS.textOpen}, 300-page image-heavy open ${RUNS.imageOpen} (reduced from the probe's 3/3/2/2 to keep the gate CI-sized)`);
  console.log('perf-gate — the cold scenario is measured twice and reduced by the median: the first launch of a process pays the OS page-in cost for the ~250 MB Electron distribution, which a shared host can stretch by seconds');

  const { m, roleMb, roleCount, painted, roleScopes } = await measure();

  let pass = 0;
  let fail = 0;
  let notexercised = 0;
  const rows = [];

  for (const b of budgets) {
    const id = b.id || b.metric;
    let measured = null;
    let reason = b.reason || null;

    if (b.measurable === false) {
      notexercised += 1;
      rows.push({ id, label: b.label, measured: null, budget: b.max, unit: b.unit, verdict: 'notexercised', reason: reason || 'not measurable on this machine' });
      continue;
    }

    if (b.metric === 'roleWorkingSetMb') {
      measured = roleMb(b.scope, b.role);
      if (measured == null) reason = `no process classified as role "${b.role}" in the ${b.scope} tree`;
    } else if (b.metric === 'roleProcessCount') {
      measured = roleCount(b.scope, b.role);
      if (measured == null) reason = `no process classified as role "${b.role}" in the ${b.scope} tree`;
    } else if (Object.prototype.hasOwnProperty.call(m, b.metric)) {
      measured = m[b.metric];
      const openScope = b.metric.startsWith('textOpen') ? 'text-open'
        : b.metric.startsWith('imageOpen') ? 'image-open' : null;
      if (openScope && !painted[openScope]) {
        measured = null;
        reason = 'the document canvas never carried ink — the open did not complete';
      }
    } else {
      reason = `the gate does not know the metric "${b.metric}"`;
    }

    if (measured == null || !Number.isFinite(measured)) {
      fail += 1;
      rows.push({ id, label: b.label, measured: null, budget: b.max, unit: b.unit, verdict: 'FAIL', reason: reason || 'measurement failed' });
      continue;
    }

    const tol = typeof b.tolerance === 'number' ? b.tolerance : tolerance;
    const limit = b.max * (1 + tol);
    const ok = measured <= limit;
    if (ok) pass += 1; else fail += 1;
    rows.push({
      id,
      label: b.label,
      measured: round1(measured),
      budget: b.max,
      unit: b.unit,
      verdict: ok ? 'PASS' : 'FAIL',
      reason: ok ? null : `measured ${round1(measured)} ${b.unit} exceeds budget ${b.max} ${b.unit} x ${(1 + tol).toFixed(2)} = ${round1(limit)} ${b.unit}`,
    });
  }

  console.log('');
  for (const r of rows) {
    const measuredText = r.measured == null ? '  not measured' : `${String(r.measured).padStart(9)} ${r.unit || ''}`.trimEnd();
    const budgetText = r.budget == null ? 'not measurable' : `${String(r.budget).padStart(9)} ${r.unit || ''}`.trimEnd();
    console.log(`PERF_GATE ${r.id.padEnd(22)} ${measuredText.padEnd(22)} budget ${budgetText.padEnd(18)} ${r.verdict}${r.reason ? ` — ${r.reason}` : ''}`);
  }

  console.log('');
  console.log('idle role breakdown (measured, working set):');
  for (const r of roleScopes.idle || []) {
    console.log(`  ${String(r.role).padEnd(10)} ${String(r.mb).padStart(8)} mb   share ${(r.share * 100).toFixed(1)} %   processes ${r.count}`);
  }
  console.log('300-page image-heavy role breakdown (measured, working set at the first painted frame):');
  for (const r of roleScopes['image-doc'] || []) {
    console.log(`  ${String(r.role).padEnd(10)} ${String(r.mb).padStart(8)} mb   share ${(r.share * 100).toFixed(1)} %   processes ${r.count}`);
  }
  console.log('300-page image-heavy role breakdown (10 s after the first painted frame — the transient peak):');
  for (const r of roleScopes['image-doc-settled'] || []) {
    console.log(`  ${String(r.role).padEnd(10)} ${String(r.mb).padStart(8)} mb   private ${String(r.privateMb).padStart(7)} mb   processes ${r.count}`);
  }

  console.log('');
  console.log(`PERF_GATE_RESULT pass=${pass} fail=${fail} notexercised=${notexercised}`);
  await sleep(50);
  process.exit(fail > 0 ? 1 : 0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
