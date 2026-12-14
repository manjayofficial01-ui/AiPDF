# Bug Hunter Report: AiPDF Editor v2.29.0 → 2.30.0 capability upgrade

## Project Profile
Electron 33 + pdf.js + pdf-lib, vanilla ES modules (`src/renderer/js`, `src/main`). Entry points: `src/main/main.js` (main), `src/renderer/js/app.js` (renderer). Sealed revision: `01a23043d7fb8c7dd49e0d110b62d93b0cd162f7` plus the working-tree change set listed below. Tools: `npm run test:*` gates, CDP via `scripts/lib/electron-harness.mjs`, static audit `scripts/audit-imports.mjs`.

## Summary
**5 confirmed defects, all fixed.** Severity: High 2 (save re-apply, infinite output loop), Medium 1 (audit gate false positives), Low 2 (unreachable CTA found in UI phase / dead imports). Coverage: 16 files in scope (9 modified/new source, 3 scripts, 4 config/docs) — 16 reviewed, 0 skipped, 0 blocked. Baseline gates: 14 green, `test:audit` red. After: 12/12 swept green (plus `test:launch`, `test:redesign-shot` green in the earlier sweep).

## Coverage Ledger
| Path | Status | Reason | Group |
|---|---|---|---|
| `src/renderer/js/skills.js` | reviewed | new module, full read | capability |
| `src/renderer/js/bookmarks.js` | reviewed | new module, full read | capability |
| `src/renderer/js/hotfolder.js` | reviewed | new module, full read | capability |
| `src/renderer/js/app.js` | reviewed | dispatch + dialog + save path | capability |
| `src/renderer/js/pdfwrite.js` | reviewed | outline writer + save hook | capability |
| `src/renderer/js/ai.js` | reviewed | chip + dynamic dispatch | capability |
| `src/main/main.js` | reviewed | watcher + folder grants | capability |
| `src/main/preload.js` | reviewed | IPC bridge | capability |
| `src/main/menu.js` | reviewed | three new items | capability |
| `src/renderer/css/premium.css` | reviewed | new surface styles | capability |
| `scripts/audit-imports.mjs` | reviewed | binding parser | gates |
| `scripts/capability-core-test.mjs` | reviewed | new gate | gates |
| `scripts/capability-test.mjs` | reviewed | new gate | gates |
| `package.json` | reviewed | script registration | config |

## Findings

### [BH-01] Auto bookmarks re-applied on every Save | High | Confirmed | Correctness | Fixed
- **Location:** `src/renderer/js/app.js:2324` (`commitSavedBytes`)
- **Evidence:** `commitSavedBytes` resets `doc.stamps`, `doc.pageRotate`, `doc.crops` but not `doc.autoOutline`; `buildPdf` writes `/Outlines` whenever `doc.autoOutline` is set. A second Save therefore rebuilt the outline from the model with stale page indices after any page operation.
- **Fix:** `doc.autoOutline = null` in `commitSavedBytes`, next to `doc.stamps = []` — same class of fix as the 2.28.1 rotate/stamps re-apply defect.
- **Verification:** regression assertion in `scripts/capability-core-test.mjs`; `test:save-truth`, `test:capabilities` green.

### [BH-02] Hot Folder reprocessed its own output forever | High | Confirmed | Correctness / data loss | Fixed
- **Location:** `src/renderer/js/hotfolder.js` (`handleFile`)
- **Evidence:** the main watcher announces every new `*.pdf` in the watched folder; `handleFile` wrote `a-processed.pdf` back into that same folder (`outDir` defaults to the input dir), so the watcher announced it again → `a-processed-processed.pdf` → unbounded disk growth.
- **Fix:** a `generatedOutputs` Set marks each output path before recording success; `handleFile` consumes and skips an announced path present in that set. Marked before `record.status = 'done'` because the watcher's 400 ms debounce can fire immediately.
- **Verification:** regression assertion in `capability-core-test.mjs`; `test:cap-core`, `test:capabilities` green.

### [BH-03] `test:audit` reported 6–7 false positives | Medium | Confirmed | Test infrastructure | Fixed
- **Location:** `scripts/audit-imports.mjs:148` parameter binding extraction
- **Evidence:** `rgFn = /\(([^()]*)\)/` could not span nested `()` defaults (`{ worker, shouldPause = async () => false }`), and splitting `name = default` on whitespace bound the *default* (`verifyRedactions`) instead of the parameter (`verify`). Named function expressions (`function onFocus(){}`) and object-literal methods (`async ocr_page(doc,a,{progress}){}`) were also missed. Every flagged name existed in HEAD.
- **Fix:** depth-counted parenthesis scanner that expands destructured parameter groups recursively, cuts defaults at the first top-level `=`, and recognises functions, arrows, named function expressions and methods.
- **Verification:** `npm run test:audit` → `AUDIT OK: 2584 call sites checked across 57 files` (was 6 problems). No source file was changed to silence the gate.

### [BH-04] AI Skills primary action was never mounted | High | Confirmed | UX blocker | Fixed in UI phase
- **Location:** `src/renderer/js/skills.js` (`openSkillsLibrary`) — initial implementation
- **Evidence:** `runBtn`, `mutateBtn`, `deleteBtn` were constructed but not appended to any container; the modal footer had only Delete/Save/Done, so no path invoked `runSkill()`. Screenshot confirmed no inline actions.
- **Fix:** mount the management actions inline under the form; make `Run skill` the single primary footer CTA; call `render()` before `showModal()` so the built-ins list paints on open.
- **Verification:** `test:capabilities` asserts ≥4 rendered rows; screenshot re-inspected.

### [BH-05] Two dead imports / one dead export in the skills integration | Low | Confirmed | Dead code | Fixed
- **Location:** `src/renderer/js/app.js:61`, `src/renderer/js/skills.js`
- **Evidence:** `runSkillById` and `loadSkills` were imported into `app.js` but referenced only on the import line; `runSkillById` was exported but had no caller anywhere in `src/` or `scripts/`.
- **Fix:** narrowed the import to the three names actually used; removed the unused export. `loadSkills` stays exported because the gate and dialog use it.
- **Verification:** `npm run test:audit` green; `test:capabilities` green.

## Behavior & Impact
| Area | Before | After | Evidence |
|---|---|---|---|
| Save after Auto Bookmarks | stale outline re-written on 2nd save | outline written once, model cleared | `cap-core-test` |
| Hot Folder in-place | infinite `-processed` chain | output marked and skipped | `cap-core-test` |
| `test:audit` | 6 false failures | green, 2584 sites checked | gate output |
| Skills dialog | no way to run a skill | one primary CTA + inline management | screenshot + gate |

## Not Covered / Limitations
- Hot Folder was exercised through its pure helpers and IPC surface, not a full OS-level file-drop in a real watched directory (that requires a user-chosen path and native dialog). The watcher grant path was read, not executed with a dialog.
- `test:audit` is a static approximation; its parser now covers the four binding shapes present in this repo but is not a full JS parser.
- No independent reviewer examined the security rows; none are claimed as audited.

## Recommended Follow-ups
1. Add an OS-level Hot Folder integration test using a temp dir and a stubbed `dialog:folder` grant.
2. Consider replacing `audit-imports.mjs` with a real parser (e.g. acorn) to eliminate heuristic false positives permanently.
3. Cap `generatedOutputs` size (currently unbounded within a session) if long-running watchers are expected.
