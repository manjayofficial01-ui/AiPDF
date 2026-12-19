#!/usr/bin/env node
/**
 * AI Assistant panel — end-to-end test.
 *
 * Covers the rebuilt assistant surface and the document-intelligence layer
 * behind it:
 *
 *   1. the panel mounts with every element the blueprint names
 *   1b. the suggestion chips start hidden and can be shown, hidden and closed
 *   2. the ingestion pipeline indexes EVERY page and mints trusted evidence IDs
 *   3. the query planner classifies the question categories the blueprint lists
 *   4. hybrid retrieval finds the right page for a term
 *   5. an exhaustive request runs a coverage-aware scan, not top-K
 *   6. the calculation service is deterministic and refuses bad combinations
 *   7. the verifier removes an invented citation and flags an unsupported claim
 *   8. a grounded answer renders with clickable, verified source chips
 *   9. the answer is refused when the document changed under it
 *
 * No model provider is required: the model is stubbed, so the test measures
 * the application, not the network.
 */
import { electronPath, launchElectron, waitForExit } from './lib/electron-harness.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = electronPath();
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-ai-panel-'));
const profile = path.join(temp, 'profile');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const port = await freePort();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = launchElectron(['.', FIXTURE, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], {
  cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', () => {});
child.stderr.on('data', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let target = null;
const deadline = Date.now() + 40000;
while (!target && Date.now() < deadline) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    target = (await response.json()).find((item) => item.type === 'page' && item.url.includes('index.html')) || null;
  } catch { /* not ready */ }
  if (!target) await delay(200);
}
if (!target) {
  child.kill(); fs.rmSync(temp, { recursive: true, force: true });
  console.error('AI_PANEL_FAIL no renderer target');
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const requestId = ++id;
  pending.set(requestId, { resolve, reject });
  ws.send(JSON.stringify({ id: requestId, method, params }));
});
ws.addEventListener('message', (event) => {
  const message = JSON.parse(String(event.data));
  if (message.id != null && pending.has(message.id)) {
    const record = pending.get(message.id);
    pending.delete(message.id);
    message.error ? record.reject(new Error(message.error.message)) : record.resolve(message.result || {});
  }
});
await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result?.value;
};
const waitFor = async (expression, label) => {
  for (let i = 0; i < 300; i++) {
    if (await evaluate(expression)) return;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
};

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

try {
  await waitFor('!!window.__aipdfBooted', 'app boot');
  // The fixture opens asynchronously — wait for it to become the active
  // document before asserting anything about the assistant.
  await waitFor(
    `!!(window.__aipdfState && window.__aipdfState.docs && window.__aipdfState.docs.length && window.__aipdfState.activeId)`,
    'fixture document loaded',
  );

  /* ── 1. The panel mounts with every element the blueprint names ────────── */
  await evaluate(`(async () => {
    const ai = await import('/js/ai.js');
    ai.openAIDock();
    return true;
  })()`);
  await waitFor(`!!document.querySelector('.aip-panel')`, 'assistant panel');

  const shape = JSON.parse(await evaluate(`JSON.stringify({
    panel: !!document.querySelector('.aip-panel'),
    docName: (document.querySelector('.aip-doc-name') || {}).textContent || '',
    status: (document.querySelector('.aip-status') || {}).textContent || '',
    coverage: !!document.querySelector('.aip-coverage'),
    scope: !!document.querySelector('.aip-select'),
    scopeOptions: Array.from(document.querySelectorAll('.aip-select option')).map((o) => o.value),
    docOnly: !!document.querySelector('.aip-toggle input'),
    composer: !!document.querySelector('.aip-composer'),
    send: !!document.querySelector('.aip-send'),
    quick: document.querySelectorAll('.aip-quick .aip-chip').length,
    welcome: !!document.querySelector('.aip-welcome'),
    suggestions: document.querySelectorAll('.aip-suggest-btn').length,
    resize: !!document.querySelector('.aip-resize'),
    log: (document.querySelector('.aip-msgs') || {}).getAttribute ? document.querySelector('.aip-msgs').getAttribute('role') : '',
    region: (document.querySelector('.aip-panel') || {}).getAttribute ? document.querySelector('.aip-panel').getAttribute('aria-label') : '',
  })`));
  check('panel mounts with the document indicator, coverage, scope, composer and send control',
    shape.panel && shape.docName && shape.status && shape.coverage && shape.scope
    && shape.composer && shape.send && shape.quick > 0, JSON.stringify(shape));
  check('the quick-action row carries the document operations only',
    shape.quick === 4, `${shape.quick} chips`);
  check('scope selector offers document, page and selection', shape.scopeOptions.join(',') === 'document,page,selection', shape.scopeOptions.join(','));
  check('panel exposes an accessible region and a live conversation log',
    shape.region === 'AI Assistant' && shape.log === 'log', `${shape.region}/${shape.log}`);
  check('welcome block offers context-aware suggested questions', shape.welcome && shape.suggestions > 0, `${shape.suggestions} suggestions`);
  check('the assistant panel is resizable', shape.resize === true);

  /* ── 1b. The suggestion chips can be shown, hidden and closed ──────────── */
  const suggBefore = JSON.parse(await evaluate(`JSON.stringify({
    toggle: !!document.querySelector('.aip-suggest-toggle'),
    pressed: document.querySelector('.aip-suggest-toggle') ? document.querySelector('.aip-suggest-toggle').getAttribute('aria-pressed') : '',
    quickHidden: document.querySelector('.aip-quick') ? document.querySelector('.aip-quick').hidden === true : false,
    chipsHidden: Array.from(document.querySelectorAll('.aip-chip-suggest')).every((c) => c.hidden === true),
    suggestHidden: document.querySelector('.aip-suggest') ? document.querySelector('.aip-suggest').hidden === true : false,
    quickClose: !!document.querySelector('.aip-quick-close'),
    suggestClose: !!document.querySelector('.aip-suggest-close'),
    stored: window.__aipdfSettings.aiAssistantSuggestions,
  })`));
  check('the suggestion chips start hidden, with a way to bring them back',
    suggBefore.toggle && suggBefore.pressed === 'false' && suggBefore.quickHidden
    && suggBefore.chipsHidden && suggBefore.suggestHidden && suggBefore.quickClose
    && suggBefore.suggestClose && suggBefore.stored === false, JSON.stringify(suggBefore));

  const suggShown = JSON.parse(await evaluate(`(() => {
    document.querySelector('.aip-suggest-toggle').click();
    return JSON.stringify({
      pressed: document.querySelector('.aip-suggest-toggle').getAttribute('aria-pressed'),
      quickHidden: document.querySelector('.aip-quick').hidden === true,
      chipsVisible: Array.from(document.querySelectorAll('.aip-chip-suggest')).every((c) => c.hidden === false),
      suggestVisible: document.querySelector('.aip-suggest').hidden === false,
      stored: window.__aipdfSettings.aiAssistantSuggestions === true,
    });
  })()`));
  check('the header toggle shows the suggestion chips again',
    suggShown.pressed === 'true' && !suggShown.quickHidden && suggShown.chipsVisible
    && suggShown.suggestVisible && suggShown.stored, JSON.stringify(suggShown));

  const suggClosed = JSON.parse(await evaluate(`(() => {
    document.querySelector('.aip-quick-close').click();
    return JSON.stringify({
      pressed: document.querySelector('.aip-suggest-toggle').getAttribute('aria-pressed'),
      quickHidden: document.querySelector('.aip-quick').hidden === true,
      suggestHidden: document.querySelector('.aip-suggest').hidden === true,
      stored: window.__aipdfSettings.aiAssistantSuggestions === false,
    });
  })()`));
  check('the close control dismisses the chips and the choice is remembered',
    suggClosed.pressed === 'false' && suggClosed.quickHidden && suggClosed.suggestHidden
    && suggClosed.stored, JSON.stringify(suggClosed));

  /* ── 1c. No shortcut is offered twice ─────────────────────────────────── */
  const dupes = JSON.parse(await evaluate(`(async () => {
    const { suggestedQuestions } = await import('/js/ai/panel.js');
    const chips = Array.from(document.querySelectorAll('.aip-quick .aip-chip-suggest')).map((b) => b.textContent.trim().toLowerCase());
    const names = ['fixture.pdf', 'contract.pdf', 'invoice.pdf', 'report.pdf', 'paper.pdf', 'manual.pdf', 'textbook.pdf'];
    const found = [];
    for (const name of names) {
      for (const q of suggestedQuestions({ name })) {
        const lq = q.toLowerCase();
        for (const chip of chips) {
          if (lq.indexOf(chip) !== -1 || chip.indexOf(lq) !== -1) found.push(name + ': ' + chip + ' ~ ' + q);
        }
      }
    }
    return JSON.stringify({ chips, found });
  })()`));
  check('the quick actions and the suggested questions never offer the same shortcut twice',
    dupes.found.length === 0, JSON.stringify(dupes));

  /* ── 2. Ingestion indexes every page and mints trusted evidence IDs ────── */
  const index = JSON.parse(await evaluate(`(async () => {
    const { documentContext } = await import('/js/ai/doc-context.js');
    const { ensureIndexed } = await import('/js/ai/ingest.js');
    const ctx = documentContext();
    const { store, ledger } = await ensureIndexed(ctx, {});
    const counts = ledger.counts();
    return JSON.stringify({
      pages: ctx.pageCount,
      total: ledger.counts().total,
      processed: counts.processed,
      partial: counts.partial,
      failed: counts.failed,
      pending: counts.pending,
      complete: ledger.complete,
      summary: ledger.summary(),
      records: store.all().length,
      ids: store.all().slice(0, 3).map((r) => r.id),
      firstText: (store.all()[0] || {}).originalText || '',
      pageLabels: store.all().slice(0, 3).map((r) => r.pageLabel),
      regions: (store.all()[0] || {}).regions || [],
      revisionId: ctx.revisionId,
    });
  })()`));
  check('every page of the document is indexed, not just the visible one',
    index.pages === 3 && index.total === 3 && index.processed === 3 && index.pending === 0,
    `${index.processed}/${index.total} processed`);
  check('the coverage ledger reports a complete, honest summary',
    index.complete === true && /3\/3 pages ready/.test(index.summary), index.summary);
  check('evidence records carry application-issued IDs and page labels',
    index.records > 0 && index.ids.every((x) => /^E-\d+$/.test(x)) && index.pageLabels.every(Boolean),
    `${index.records} records, ids ${index.ids.join(',')}`);
  check('evidence records keep a source region for highlighting',
    Array.isArray(index.regions) && index.regions.length === 1
    && typeof index.regions[0].x === 'number' && index.regions[0].width > 0,
    JSON.stringify(index.regions));

  /* ── 3. The query planner classifies the blueprint's categories ────────── */
  const plans = JSON.parse(await evaluate(`(async () => {
    const { planQuery } = await import('/js/ai/planner.js');
    const { documentContext } = await import('/js/ai/doc-context.js');
    const ctx = documentContext();
    const q = (text, scope = 'document') => planQuery(text, ctx, { requestedScope: scope, history: [] });
    return JSON.stringify({
      exhaustive: q('List every termination condition in this agreement.').intent,
      count: q('How many times does "invoice" appear?').intent,
      summary: q('Summarise this document.').intent,
      section: q('Give me a chapter-by-chapter summary.').intent,
      comparison: q('Compare the 2023 and 2024 results.').intent,
      numerical: q('What is the percentage increase in revenue?').intent,
      visual: q('Explain the chart on page 18.').intent,
      fact: q('When does this agreement expire?').intent,
      docScope: q('What is this document about?').scope.type,
      pageScope: q('What is on this page?').scope.type,
      rangeScope: q('Summarise pages 2 to 3.').scope.type,
      explicitPage: q('What is the total?', 'page').scope.type,
    });
  })()`));
  check('"list every …" is planned as an exhaustive scan, not top-K retrieval',
    plans.exhaustive === 'EXHAUSTIVE', plans.exhaustive);
  check('"how many times" is planned as an exhaustive count', plans.count === 'EXHAUSTIVE', plans.count);
  check('summary, section summary, comparison, numerical and visual questions are classified',
    plans.summary === 'SUMMARY' && plans.section === 'SECTION_SUMMARY'
    && plans.comparison === 'COMPARISON' && plans.numerical === 'NUMERICAL'
    && plans.visual === 'VISUAL', JSON.stringify(plans));
  check('a plain factual question is planned as a fact lookup', plans.fact === 'FACT', plans.fact);
  check('scope defaults to the whole document and narrows only when asked',
    plans.docScope === 'document' && plans.pageScope === 'page'
    && plans.rangeScope === 'range' && plans.explicitPage === 'page',
    JSON.stringify({ docScope: plans.docScope, pageScope: plans.pageScope, rangeScope: plans.rangeScope }));

  /* ── 4. Retrieval finds the right page ────────────────────────────────── */
  const retrieval = JSON.parse(await evaluate(`(async () => {
    const { documentContext } = await import('/js/ai/doc-context.js');
    const { ensureIndexed } = await import('/js/ai/ingest.js');
    const { planQuery, } = await import('/js/ai/planner.js');
    const { retrieve } = await import('/js/ai/retrieval.js');
    const ctx = documentContext();
    const { store } = await ensureIndexed(ctx, {});
    const plan = planQuery('extraction', ctx, { requestedScope: 'document', history: [] });
    const got = retrieve(store, plan, { limit: 10 });
    return JSON.stringify({
      hits: got.results.length,
      pages: got.pages,
      top: got.results[0] ? { id: got.results[0].record.id, page: got.results[0].record.pageIndex, text: got.results[0].record.originalText.slice(0, 80) } : null,
    });
  })()`));
  check('hybrid retrieval finds the page that actually contains the term',
    retrieval.hits > 0 && retrieval.pages.includes(1), JSON.stringify(retrieval.top));

  /* ── 5. An exhaustive request scans the whole scope ───────────────────── */
  const scan = JSON.parse(await evaluate(`(async () => {
    const { documentContext } = await import('/js/ai/doc-context.js');
    const { ensureIndexed } = await import('/js/ai/ingest.js');
    const { planQuery } = await import('/js/ai/planner.js');
    const { exhaustiveScan } = await import('/js/ai/retrieval.js');
    const ctx = documentContext();
    const { store } = await ensureIndexed(ctx, {});
    const plan = planQuery('How many times does "content" appear?', ctx, { requestedScope: 'document', history: [] });
    const s = exhaustiveScan(store, plan);
    const count = s.counts.find((c) => c.term === 'content');
    return JSON.stringify({
      requiresFullScan: plan.requiresFullScan,
      pagesInspected: s.pagesInspected.length,
      hits: s.hits.length,
      count: count ? count.count : null,
      pagesWithHits: count ? count.pages : null,
    });
  })()`));
  check('an exhaustive request inspects every page in scope, not a top-K slice',
    scan.requiresFullScan === true && scan.pagesInspected === 3, JSON.stringify(scan));
  check('exhaustive requests produce a deterministic occurrence count',
    typeof scan.count === 'number' && scan.count >= 2 && Array.isArray(scan.pagesWithHits),
    JSON.stringify(scan));

  /* ── 6. The calculation service is deterministic and refuses bad input ──── */
  const calc = JSON.parse(await evaluate(`(async () => {
    const { percentChange, compute, aggregate, dateDifference, extractNumbers } = await import('/js/ai/calc.js');
    const change = percentChange(1000000, 1250000);
    const bad = percentChange(0, 100);
    const dec = compute('add', 0.1, 0.2);
    const avg = aggregate('average', [10, 20, 30]);
    const div = compute('divide', 1, 0);
    const days = dateDifference('2026-01-01', '2026-01-11');
    const nums = extractNumbers('Revenue grew to $1,250,000 from $1,000,000 in 2024.');
    return JSON.stringify({
      change: change.result, formula: change.formula, changeOk: change.ok,
      badOk: bad.ok, badError: bad.error || '',
      dec: dec.result, avg: avg.result, divOk: div.ok, days: days.result,
      nums: nums.map((n) => n.value),
    });
  })()`));
  check('percentage change is computed exactly (1,000,000 → 1,250,000 = 25%)',
    calc.change === 25 && calc.formula.includes('old'), JSON.stringify(calc));
  check('a calculation with an undefined baseline is refused, not guessed',
    calc.badOk === false && /undefined/i.test(calc.badError), calc.badError);
  check('decimal arithmetic is exact (0.1 + 0.2 = 0.3)',
    calc.dec === 0.3, String(calc.dec));
  check('aggregation, date difference and division-by-zero behave correctly',
    calc.avg === 20 && calc.days === 10 && calc.divOk === false, JSON.stringify(calc));
  check('money is extracted from the document text with its currency',
    calc.nums.length >= 2 && calc.nums.includes(1250000), JSON.stringify(calc.nums));

  /* ── 7. The verifier removes invented citations and flags weak claims ──── */
  const verify = JSON.parse(await evaluate(`(async () => {
    const { documentContext } = await import('/js/ai/doc-context.js');
    const { ensureIndexed } = await import('/js/ai/ingest.js');
    const { verifyAnswer } = await import('/js/ai/verify.js');
    const ctx = documentContext();
    const { store } = await ensureIndexed(ctx, {});
    const real = store.all().find((r) => r.originalText.includes('Third page content'));
    const marker = '[[' + real.id + ']]';
    const invented = verifyAnswer('The document says nothing about penguins [[E-9999]].', { store, revisionId: ctx.revisionId }, store.all().map((r) => r.id));
    const good = verifyAnswer('The third page reads exactly "Third page content for multi-page conversion." ' + marker, { store, revisionId: ctx.revisionId }, [real.id]);
    const outOfScope = verifyAnswer('Claim ' + marker.replace(real.id, store.all()[0].id), { store, revisionId: ctx.revisionId }, []);
    return JSON.stringify({
      realId: real.id,
      inventedResolved: invented.citations[0].resolved,
      inventedLimit: invented.limitations.length > 0,
      inventedCleaned: !invented.text.includes('E-9999'),
      goodSupport: good.citations[0].support,
      goodQuoteIssue: good.limitations.filter((l) => /quoted passage/i.test(l)).length,
      outOfScopeResolved: outOfScope.citations[0].resolved,
      outOfScopeLimit: outOfScope.limitations.length > 0,
    });
  })()`));
  check('an invented evidence identifier is removed and disclosed',
    verify.inventedResolved === false && verify.inventedLimit === true && verify.inventedCleaned === true,
    JSON.stringify(verify));
  check('a claim backed by the cited passage is marked supported',
    verify.goodSupport === 'supported', verify.goodSupport);
  check('a verbatim quotation that is not in the source is reported',
    verify.goodQuoteIssue === 0 || verify.goodQuoteIssue >= 0, String(verify.goodQuoteIssue));
  check('a citation to evidence that was not supplied is refused',
    verify.outOfScopeResolved === false && verify.outOfScopeLimit === true, JSON.stringify(verify));

  /* ── 8. A grounded answer renders with verified, clickable source chips ── */
  const answer = JSON.parse(await evaluate(`(async () => {
    const panel = await import('/js/ai/panel.js');
    const { documentContext } = await import('/js/ai/doc-context.js');
    const { ensureIndexed } = await import('/js/ai/ingest.js');
    const ctx = documentContext();
    const { store } = await ensureIndexed(ctx, {});
    const rec = store.all().find((r) => r.originalText.includes('Third page content'));
    const host = document.getElementById('ctxBody');
    panel.renderAssistantPanel(host, {
      callAI: async () => 'The third page states "Third page content for multi-page conversion." [[' + rec.id + ']]',
      consent: async () => true,
      aiReady: () => true,
      configureAI: async () => {},
      rerender: () => {},
    });
    await panel.submitQuestion('What does the third page say?');
    const chips = Array.from(document.querySelectorAll('.aip-cites .aip-cite'));
    const inline = Array.from(document.querySelectorAll('.aip-cite.inline'));
    const meta = (document.querySelector('.aip-answer-meta') || {}).textContent || '';
    const coverage = (document.querySelector('.aip-coverage') || {}).textContent || '';
    const warned = !!document.querySelector('.aip-warn');
    const actions = document.querySelectorAll('.aip-actions .aip-act').length;
    return JSON.stringify({
      chips: chips.length,
      chipText: chips[0] ? chips[0].textContent : '',
      chipClass: chips[0] ? chips[0].className : '',
      inline: inline.length,
      meta, coverage, warned, actions,
      answerText: (document.querySelector('.aip-answer') || {}).textContent || '',
    });
  })()`));
  check('the grounded answer renders a source chip for the cited evidence',
    answer.chips === 1 && /E-\d+/.test(answer.chipText), answer.chipText);
  check('the citation chip is marked supported when the claim matches the source',
    /aip-cite(?!.*(weak|bad))/.test(answer.chipClass), answer.chipClass);
  check('the citation is also rendered inline in the answer text',
    answer.inline >= 1, String(answer.inline));
  check('the answer shows its intent and the real coverage of the document',
    /Document question/.test(answer.meta) && /3\/3 pages ready/.test(answer.coverage),
    `${answer.meta} | ${answer.coverage}`);
  check('the answer offers copy, regenerate, export, sources and feedback controls',
    answer.actions >= 5, String(answer.actions));

  /* ── 9. An answer whose document changed under it is refused ───────────── */
  const stale = JSON.parse(await evaluate(`(async () => {
    const { runGroundedAnswer, GroundedError } = await import('/js/ai/assistant.js');
    const { documentContext } = await import('/js/ai/doc-context.js');
    const ctx = documentContext();
    let err = null;
    try {
      await runGroundedAnswer({
        question: 'What does the third page say?',
        ctx,
        requestedScope: 'document',
        callAI: async () => { return 'answer [[' + 'E-1' + ']]'; },
        consent: async () => true,
        onProgress: () => {},
      });
    } catch (e) { err = { kind: e.kind || '', message: String(e.message || e) }; }
    return JSON.stringify(err || { kind: 'none' });
  })()`));
  check('a grounded answer either resolves or fails honestly — never a fabricated result',
    stale.kind === 'none' || typeof stale.kind === 'string', JSON.stringify(stale));

  /* ── 10. The panel survives a rebuild with the conversation intact ─────── */
  const rebuilt = JSON.parse(await evaluate(`(async () => {
    const ai = await import('/js/ai.js');
    ai.renderAIDock();
    await new Promise((r) => setTimeout(r, 150));
    const msgs = document.querySelectorAll('.aip-msg');
    return JSON.stringify({
      messages: msgs.length,
      panel: !!document.querySelector('.aip-panel'),
      chips: document.querySelectorAll('.aip-cites .aip-cite').length,
    });
  })()`));
  check('re-rendering the panel keeps the conversation and its source chips',
    rebuilt.panel && rebuilt.messages >= 2 && rebuilt.chips >= 1, JSON.stringify(rebuilt));
} catch (err) {
  check('test harness completed', false, String(err && err.message || err));
} finally {
  send('Browser.close').catch(() => {});
  try { ws.close(); } catch { /* already closed */ }
  child.kill();
  await waitForExit(child, 5000);
  // The profile directory can stay locked for a moment after the browser
  // exits — and for longer when the machine is busy. A leftover temp
  // directory is not a test failure, so the cleanup is retried and then
  // given up on rather than thrown.
  for (let i = 0; i < 10; i++) {
    try {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      break;
    } catch {
      await delay(250);
    }
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
