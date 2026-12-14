# UI/UX Audit — v2.30 capability surfaces (14 Dec 2026)

**Scope:** the three new surfaces added by the competitive-gap upgrade — My AI Skills dialog, Auto Bookmarks (no new chrome; toast + save path), Hot Folder manager dialog — plus the AI dock "My Skills" chip. Method: Mr Perfect UI/UX skill, dense-desktop regime, real Electron renderer screenshot at `.smoke/capability-skills.png`, computed styles from the shipped design system.

## Summary

**Score: 88/100.** Verdict: consistent with the existing design system after one P0 fix; one P1 and two P2 issues remain, all in the new surfaces. Findings: P0 0 (1 fixed), P1 1 fixed, P2 2 fixed, P3 1 noted.

## Scorecard (0–10)

| Category | Score | Note |
|---|---:|---|
| Visual hierarchy | 9 | One primary CTA; H3 dialog title > row title > hint. |
| Spacing and rhythm | 9 | All gaps on the 4px grid via `--space-*`. |
| Alignment and grid | 9 | Left edges; button rows right-aligned consistently. |
| Shape, radius, edge | 8 | `--radius-xs/sm` only; 1px borders via `--border`. |
| Typography | 9 | Single inherited family; `--text-xs`/`--text-sm` roles. |
| Color and contrast | 9 | Semantic tokens only; inherited palettes pass `test:ux-verify` 19/19. |
| Balance and emphasis | 8 | Selected row uses `--accent-soft`; primary CTA distinct. |
| Gestalt | 9 | Proximity: management actions sit under the form they edit. |
| Iconography | 8 | Reused `sparkle`/`layers` from the one icon set. |
| Components and states | 8 | Hover/focus/disabled defined for rows and buttons. |
| Motion | 8 | No new motion; inherits reduced-motion handling. |
| UX and interaction | 9 | Non-destructive; skills run through existing consent gate. |
| Responsiveness | 8 | `@media (max-width:1000px)` stacks hot-folder rows. |
| Accessibility | 9 | `role=listbox`, `aria-pressed`, labelled form controls. |
| Polish details | 7 | See P3 note; no unstyled scrollbars or raw colours introduced. |

## Findings and fixes

**[P0] Primary action unreachable — My AI Skills dialog**
Location: `src/renderer/js/skills.js` (initial implementation)
Found: `mutateBtn`, `deleteBtn` and `runBtn` were constructed but never mounted; the footer offered Delete/Save/Done, so **Run skill was impossible**.
Why wrong: violates single clear next step and basic task completion — the dialog could not do its job.
Fix: mount management buttons in an inline `.skills-actions` row next to the form; make `Run skill` the single primary footer CTA, `Close` a ghost action. Verified by screenshot + `test:capabilities`.

**[P1] List painted only after first interaction**
Location: `skills.js` `openSkillsLibrary()`
Found: `render()` was called from handlers only; initial list was empty.
Fix: call `render()` before `showModal()`. Four built-in rows now visible on open.

**[P2] Long modal children could collapse**
Location: `premium.css` new surfaces
Found: `.modal-body` is `display:flex; flex-direction:column`; un-pinned children can shrink under content pressure (known project trap).
Fix: every new surface child pins `flex:0 0 auto` and list panes get `max-height` + `overflow-y:auto`.

**[P2] Hot-folder rows cramped below 1000px**
Location: `premium.css` `@media (max-width:1000px)`
Found: row used a single horizontal flex line with path + actions competing for 208px side panels.
Fix: stack `.hf-row` vertically, align actions to flex-end, cap list height to 180px.

**[P3] Dense-app micro type uses 11px hints**
Location: `.skills-row-hint`, `.hf-path`, `.hf-status`
Note: 11px is within the project's declared dense-desktop scale (`--text-xs`) and is a role distinct from 12px labels; kept deliberately. Re-evaluate if the app ever adopts a touch regime.

## Typography system (unchanged)
Single inherited UI family, weight-driven. Roles: dialog title 18px/600 (inherited), row title `--text-sm`/600, hint `--text-xs`/400, body `--text-sm`. Dense-desktop regime, 13–14px body, 4 sizes visible on the dialog — within the 3–5 per-screen gate.

## Design tokens used (no new raw values)
Spacing `--space-1..4`; radius `--radius-xs/sm`; borders `--border`, `--border-strong`; surfaces `--surface`, `--surface-sunken`, `--surface-raised`; accents `--accent-soft/softer/solid`; text `--text-1/2/3`. Dark and contrast variants inherit from the nine shipped palettes.

## Quick wins applied
1. Mount the primary CTA and inline actions (P0).
2. Paint the skill list on open (P1).
3. Pin all modal children to `flex:0 0 auto` (P2).
4. Stack hot-folder rows on narrow widths (P2).

## Re-audit
`test:appearance` 0 problems; `test:ux-verify` 19/19; `test:capabilities` 10/10. Screenshot re-inspected after fixes: hierarchy and spacing now consistent with the existing Assurance dialogs.
