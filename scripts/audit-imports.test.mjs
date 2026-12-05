/* Negative control for scripts/audit-imports.mjs.
 *
 * The audit went green after it learned three binding forms. A gate that
 * passes because it stopped looking is worse than a red one, so this proves
 * the rewritten auditor still reports what it is supposed to report.
 *
 *   node scripts/audit-imports.test.mjs
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-audit-control-'));

const cases = [
  {
    name: 'a call to a name that is bound nowhere',
    files: {
      'helper.js': 'export function helper() { return 1; }\n',
      'bad.js': 'import { helper } from "./helper.js";\nexport function use() { return helper() + missingThing(); }\n',
    },
    expect: /call to 'missingThing' is not imported or declared here/,
  },
  {
    name: 'an import of a name the target module does not export',
    files: {
      'helper.js': 'export function helper() { return 1; }\n',
      'bad.js': 'import { helper, notThere } from "./helper.js";\nexport function use() { return helper(); }\n',
    },
    expect: /imports 'notThere' from \.\/helper\.js - NOT EXPORTED/,
  },
  {
    name: 'an import from a module that does not exist',
    files: {
      'bad.js': 'import { thing } from "./nope.js";\nexport function use() { return thing(); }\n',
    },
    expect: /imports from missing file \.\/nope\.js/,
  },
  {
    name: 'a call to a name bound by a parameter default',
    files: {
      'good.js': 'export function use(fn = () => 1) { return fn(); }\n',
    },
    expect: null,
  },
  {
    name: 'a call to a name bound by a renamed destructuring',
    files: {
      'helper.js': 'export function helper() { return 1; }\n',
      'good.js': 'import * as PL from "./helper.js";\nconst { helper: renamed } = PL;\nexport function use() { return renamed(); }\n',
    },
    expect: null,
  },
  {
    name: 'a call to a name bound by a named function expression',
    files: {
      'good.js': 'export function use() { const cb = function onFocus() { return 1; }; return onFocus(); }\n',
    },
    expect: null,
  },
];

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

for (const c of cases) {
  const dir = path.join(DIR, c.name.replace(/[^a-z0-9]+/gi, '-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, body] of Object.entries(c.files)) fs.writeFileSync(path.join(dir, f), body);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'audit-imports.mjs'), dir], { encoding: 'utf8' });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (c.expect) {
    check(c.name, c.expect.test(out), out.trim().split('\n')[0]);
  } else {
    check(c.name, /AUDIT OK/.test(out) && r.status === 0, out.trim().split('\n')[0]);
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`AUDIT_CONTROL_RESULT pass=${results.length - failed.length} fail=${failed.length}`);
process.exit(failed.length ? 1 : 0);
