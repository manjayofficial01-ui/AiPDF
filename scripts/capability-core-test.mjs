#!/usr/bin/env node
/**
 * v2.30 capability core — pure, offline checks for the three new features:
 *   - AI Skills: normalise / merge / expand templates deterministically
 *   - Auto Bookmarks: heading detection, nesting and bounded planning
 *   - Hot Folder: watcher normalisation, collision-safe paths, run summaries
 *
 * No Electron, no DOM, no network.   node scripts/capability-core-test.mjs
 */
import {
  BUILTIN_SKILLS, normalizeSkill, normalizeSkills, expandTemplate, skillContext,
} from '../src/renderer/js/skills.js';
import { linesFromItems, headingsFromItems, nestHeadings, planOutline } from '../src/renderer/js/bookmarks.js';
import { normalizeWatcher, summarizeRun, nextOutputPath } from '../src/renderer/js/hotfolder.js';

let problems = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) problems++;
};

// ── Skills ───────────────────────────────────────────────────────────────
check('built-in skills present', BUILTIN_SKILLS.length === 4 && BUILTIN_SKILLS.every((s) => s.id && s.prompt));
check('invalid skill rejected', normalizeSkill({ name: '', prompt: 'x' }) === null);
check('skill scope falls back to doc', normalizeSkill({ id: 'x', name: 'X', prompt: 'p', scope: 'bogus' }).scope === 'doc');
const merged = normalizeSkills([{ id: 'builtin:brief', name: 'Overridden', prompt: 'custom' }, { id: 's1', name: 'Mine', prompt: 'Do {{title}} on {{page}}' }]);
check('built-ins merged with custom', merged.length === 5 && merged.some((s) => s.name === 'Overridden'));
check('custom shadows built-in once', merged.filter((s) => s.id === 'builtin:brief').length === 1);
check('template expands known keys', expandTemplate('Do {{title}} p{{page}}', { title: 'Report', page: 3 }) === 'Do Report p3');
check('template keeps unknown keys', expandTemplate('A {{missing}} B', {}) === 'A {{missing}} B');
const ctx = skillContext({ name: 'Doc.pdf', numPages: 7, currentPage: 2, meta: { author: 'A' } }, 'sel');
check('skill context derived from doc', ctx.title === 'Doc.pdf' && ctx.page === 3 && ctx.pages === 7 && ctx.selection === 'sel');

// ── Bookmarks ────────────────────────────────────────────────────────────
const item = (str, size, y) => ({ str, height: size, width: str.length * size * 0.5, transform: [size, 0, 0, size, 50, y] });
const items = [
  item('ANNUAL REPORT', 24, 760),
  item('Body text that repeats and repeats across the page.', 11, 720),
  item('Body text that repeats and repeats across the page.', 11, 700),
  item('1. Introduction', 16, 660),
  item('Body text that repeats and repeats across the page.', 11, 640),
  item('1.1 Scope', 13, 620),
  item('Body text that repeats and repeats across the page.', 11, 600),
];
const lines = linesFromItems(items);
check('baseline items merge into lines', lines.length === 7 && lines[0].text === 'ANNUAL REPORT');
const heads = headingsFromItems(items);
check('headings detected by size', heads.length === 3 && heads[0].title === 'ANNUAL REPORT' && heads[0].level === 0);
check('body text not a heading', !heads.some((h) => h.title.startsWith('Body text')));
const nested = nestHeadings(heads.map((h) => ({ ...h, page: 0 })));
check('nesting builds hierarchy', nested.length === 1 && nested[0].children.length === 1 && nested[0].children[0].children.length === 1);
const plan = planOutline(nested, { maxNodes: 2 });
check('outline plan is bounded', plan.count === 2 && plan.truncated === true);
const pageFooter = headingsFromItems([item('123', 11, 20)]);
check('numeric footer rejected', pageFooter.length === 0);

// ── Hot Folder ───────────────────────────────────────────────────────────
check('watcher needs a directory', normalizeWatcher({ dir: '' }) === null);
const w = normalizeWatcher({ dir: '/in', outDir: '/out', recipe: { id: 'r', name: 'R', steps: [{ id: 'sanitize', params: {} }] } });
check('watcher normalised with recipe', w.dir === '/in' && w.recipe.steps.length === 1 && w.enabled === true);
const sum = summarizeRun({ results: [{ status: 'done' }, { status: 'failed' }, { status: 'done' }] });
check('run summary counts results', sum.total === 3 && sum.done === 2 && sum.failed === 1);
const used = new Set();
const p1 = await nextOutputPath('/out', 'a.pdf', '-processed', async (p) => used.has(p));
check('first output path is collision-free', p1 === '/out/a-processed.pdf', p1);
used.add(p1);
const p2 = await nextOutputPath('/out', 'a.pdf', '-processed', async (p) => used.has(p));
check('collision adds a numeric suffix', p2 === '/out/a-processed (2).pdf', p2);


// ── Bug-hunter regressions ───────────────────────────────────────────────
const fs = await import('node:fs');
const appSrc = fs.readFileSync(new URL('../src/renderer/js/app.js', import.meta.url), 'utf8');
const commitFn = appSrc.slice(appSrc.indexOf('function commitSavedBytes'), appSrc.indexOf('function commitSavedBytes') + 900);
check('save resets autoOutline (no re-apply on 2nd save)', /doc\.autoOutline\s*=\s*null/.test(commitFn));
const hfSrc = fs.readFileSync(new URL('../src/renderer/js/hotfolder.js', import.meta.url), 'utf8');
check('hot folder ignores files it just wrote (no self-loop)', /generatedOutputs\.has/.test(hfSrc) && /generatedOutputs\.add\(outPath\)/.test(hfSrc));

console.log(problems ? `\nCAPABILITY_CORE_FAIL ${problems} problem(s)` : '\nCAPABILITY_CORE_PASS all checks green');
process.exitCode = problems ? 1 : 0;
