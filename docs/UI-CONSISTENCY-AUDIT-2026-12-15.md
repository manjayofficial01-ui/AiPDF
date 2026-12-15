# Visual Consistency Audit — whole-app (15 Dec 2026)

**Scope:** the entire renderer UI — all four stylesheets (`app.css`, `theme-professional.css`, `theme-claude.css`, `premium.css`), the inline icon set (`icons.js`), the nine colour palettes (`premium.js` + `premium.css`), and user-facing strings in `src/renderer/js/*.js` + `index.html`.
**Method:** static parse of 4,965 CSS lines / 5,659 declarations (custom block walker), scripted scans of `svgIcon()` calls and 563 UI label literals, plus a live Electron probe reading computed styles across default / dark / contrast / ocean / rose.
**Verdict:** the design system is genuinely well designed on paper — and then bypassed in practice by the layer that actually renders. The cascade ships **two parallel token systems**; the newer one (`premium.css`) wins, the older one (`app.css` + two theme files) is mostly dead weight, and the winner itself ignores the declared type, spacing, radius and weight scales.

**Score: 48/100.** Findings: P0 0 · P1 5 · P2 5 · P3 3. No code changed — this is the report-first pass; fixes are specified, not applied.

---

## 1. Design-system baseline (what the code declares)

| Foundation | Declared in | Values |
|---|---|---|
| Colour | `app.css` §1–2d (3 layers: primitive → semantic → component) and `premium.css` §1–2 (semantic only, raw hex) | 9 palettes: `default` (Slate Indigo) + 7 hue skins sharing one 23-token mapping + `contrast` hand-written (47 light / 44 dark) |
| Type | `app.css:104-129` | 7 sizes `11 / 12 / 13 / 14 / 17 / 21 / 26`; weights `400 / 500 / 600` only ("550/650/680 snapped unpredictably … nothing may use them any more"); 3 stacks (sans / serif / mono); 4 leadings |
| Space | `app.css:131-145` | 14 steps on a 4px grid + 2px half-steps: `0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 56, 80` |
| Radius | `app.css:147-152`, overridden `premium.css:131-135` | `4 / 7 / 12 / 18 / 999` |
| Elevation | `--elev-1..4`, `--page-shadow` | 4-step diffuse family, warm ink light / black dark |
| Motion | `--dur-instant/fast/base/slow`, 3 easings | global `prefers-reduced-motion` block (`premium.css:1099`) |
| Icons | `icons.js` | 118 stroke icons, 24×24 grid, `fill:none`, round caps/joins, default stroke 1.7, single `svgIcon()` factory |
| Focus | `--ring`, `--ring-w`, `--ring-offset` | one global `:focus-visible` rule with `!important` (`premium.css:414`) |

**Cascade order (the fact that drives half the findings):** `index.html:12-15` loads `app.css` → `theme-professional.css` → `theme-claude.css` → `premium.css`. No JS ever disables a sheet. Same-specificity later rules win, so `premium.css` shadows everything before it.

---

## 2. Scorecard (0–10)

| Checklist area | Score | One-line reason |
|---|---:|---|
| One icon family / grid / stroke | 6 | One family, 24px grid, one factory — but 12 sizes, 11 stroke overrides, 4 duplicate glyphs, glyph characters in labels |
| Palette roles / tokens only | 5 | Token roles are clean; 12 hard-coded indigo/teal literals in components break every non-default palette |
| Typography scale | 4 | 86 of 94 font sizes and 44 of 52 weights in `premium.css` are raw; 49 labels below the 11px floor |
| Spacing on scale | 4 | `premium.css`: 23 token uses vs 222 raw px (100 off-scale); `app.css` is healthy (348 token uses) |
| Radius / border / shadow | 4 | 20 distinct raw radii (4 token refs); 42 of 80 box-shadows raw |
| Components & states | 7 | Shared control family, global focus ring, reduced-motion, disabled states exist; duplicated layers |
| Continuity across themes | 5 | 9 palettes wired and structurally consistent — except hard-coded indigo and 26–29 tokens the contrast skin never overrides |
| Terminology / casing / spelling | 5 | "…" is 100% consistent (76/76); casing is split (32 Title vs 263 sentence); US/UK spelling mixed |
| Architecture / continuity | 4 | Three token layers stacked; `theme-claude` 100% dead, `app.css` palette 100% shadowed, 2 legacy tokens leak live geometry |

---

## 3. Findings (ranked)

### P1-1 — Legacy theme layers are still live in the cascade (dead code + live leaks)
**Location:** `theme-professional.css:13`, `theme-professional.css:31-47`, `theme-claude.css`, `app.css` §2b–2d, `premium.css:1321-1335`, `src/main/main.js:38-42,165,178`.

**Evidence (live computed, default light):**
- `--ctl-ring` resolves to **20px**, not the 16px that `premium.css:1321` documents ("`--ctl-ring` (16px) is the size JS already passes to `svgIcon()`"). `theme-professional.css:13` sets `--ctl-ring: 20px` and `premium.css` never redefines it, so `.ribbon .rbtn svg` and `.menubar .icon-btn svg` both compute **20×20**.
- `--ctl-rbtn: 36px` (same line) plus `.rbtn,.mini-btn{min-width:36px;border-radius:8px}` (`theme-professional.css:35`, never overridden) makes ribbon buttons compute **36×32** with radius **7px** (premium's radius wins, legacy `min-width` does not get overridden) — a mixed result of two layers.
- `theme-claude.css`: **84 of 84** tokens are shadowed by `premium.css` (0 live). `theme-professional.css`: **60 of 62** tokens shadowed; only `--ctl-ring` and `--ctl-rbtn` leak, and 14 of its component rules still apply.
- `app.css`: of 223 light tokens, 97 are shadowed by premium; the surviving 126 are the `--c-*` primitives (referenced only by shadowed app.css rules), the type/space/z/motion scales, and 9 aliases — of which `--ok-halo`, `--redact-pending`, `--border-soft`, `--canvas-bg`, `--hl` are referenced nowhere. In dark mode every app.css dark token is shadowed by premium's light `:root` or dark block **except** `--grid-line` (live, `app.css:1199-1200`) and unused `--ok-halo`.
- **Native shell mismatch:** `main.js` paints the window `#f3eddf` (light) / `#15120e` (dark) from `ATELIER`, copied from `theme-claude.css`; the real `--bg-app` is premium's `#e9edf4` / `#0f141d` (live body bg `rgb(233,237,244)`). Every launch flashes cream → slate (light) or `#15120e` → `#0f141d` (dark).

**Why it breaks consistency:** geometry and colour of the shipped app are partly decided by files that look retired. The rendered result is coherent today (all toolbar icons measure 20px, which `test:toolbar` asserts), so this is not a visual bug yet — but the documented contract ("`--ctl-ring` (16px)") is false, and anyone "fixing" `app.css`, `theme-claude.css` or the `--ctl-ring` value in `premium.css` changes nothing on screen. The startup flash is user-visible on every launch.

**Fix:** delete `theme-claude.css` and the token blocks of `theme-professional.css` (move its 14 live component rules into `premium.css` or `app.css`, folded into existing rules); or, if they are meant as selectable themes, wire a real switch. Move the two leaked tokens into `premium.css` §1 (`--ctl-ring: 16px; --ctl-rbtn: 34px` — or update the comment to the intended 20/36), then re-run `test:toolbar` at 1400/1100/940/800px. Point `main.js` `ATELIER` at premium's real `--bg-app` values.

---

### P1-2 — Hard-coded indigo (and teal) literals don't follow the eight alternate palettes
**Location:** `premium.css` lines 436, 500, 681, 747, 808, 814, 866, 982, 1013, 1014, 1015 (and `rgba(19,32,58,…)` shadow tints at 456, 568).

**Evidence:** 12 component declarations hard-code the default Slate Indigo accent as `rgba(51,88,212,…)` even though `--accent-rgb` exists and every skin overrides it (live: ocean `13,116,144`, rose `194,65,95`, contrast `0,0,0` / `255,230,0`). Affected: `.brand-mark` glow (436), `.mode-tab.active` (500), `.welcome/.empty-workspace` radial gradient (681 — also a hard-coded **teal** `rgba(15,138,131,.09)` second stop), `button.primary` (747), `.welcome-logo` (808, 814), `.ew-logo` (866), `.trust-seal` (982), `.asr-pbar > i` (1013, 1014 green), `.asr-pbar > span` (1015).

**Why it breaks consistency:** switching to Ocean, Rose, Amber, Violet, Graphite, Aurora or Contrast leaves indigo halos on primary buttons, active tabs, the welcome screen and the Assurance bar — the skin feature is visibly half-applied. The same file's own header promises "One confident indigo accent … state colours only for state".

**Fix:** replace every `rgba(51,88,212,α)` with `rgba(var(--accent-rgb), α)`; replace `rgba(15,138,131,.09)` with `rgba(var(--accent-rgb), .06)` or drop the second stop; `.asr-pbar.a11y > i` → `var(--ok-solid)` gradient using `color-mix(in srgb, var(--ok-solid) 55%, transparent)`; `#fff` on accent fills → `var(--accent-text)`.

---

### P1-3 — The High Contrast skin leaks the Slate Indigo palette (26 light / 29 dark tokens not overridden)
**Location:** `premium.css:227-264` (contrast blocks) vs `:root` / dark at 24-210.

**Evidence (live computed in `skin=contrast`):**
- Light: `--field-border: #3358d4` (indigo), `--ok-solid: #178a56` (green), `--danger-solid: #c73643` (red), `--tooltip-bg: #161f31` (navy).
- Dark: `--field-border: #87a8ff` (indigo), `--ok-solid: #1f8a5c`, `--danger-solid: #c03949`, and `--elev-1: 0 0 0 1px #000` — the light skin's black outline stays in the black theme, so card/modal elevation disappears.
- Not overridden in light (26): `--text-inverse`, `--ok-solid`, `--warn-solid`, `--warn-line`, `--danger-solid`, `--danger-line`, `--scrim`, `--overlay-ink`, `--page-bg`, `--page-line`, `--field-bg`, `--field-border`, `--field-fill`, `--field-fill-hover`, `--field-fill-box`, `--field-ring`, `--dropzone-fill`, `--highlight`, `--highlight-ink`, `--redact-fill`, `--present-bg`, `--swatch-line`, `--handle-fill`, `--tooltip-bg`, `--tooltip-text`, `--tooltip-border`.
- Not overridden in dark (29): the same list minus `--page-bg/--page-line`, plus `--elev-1..4`, `--page-shadow`.

**Why it breaks consistency:** the accessibility skin is advertised as "pure black/white, safety yellow, WCAG AAA", but form-field widgets over the page draw indigo, Assurance's ring and progress bars draw green/amber/red, tooltips stay navy, and dark-mode cards lose their edge. The 7 hue skins are consistent because they share one 23-token mapping; `contrast` is the only hand-written outlier and it drifts.

**Fix:** add the missing state and field tokens to both contrast blocks (`--field-border:#000` / `#ffe600`, `--field-fill*` from `--accent-*`, `--ok/warn/danger-solid:#000` light / `#ffe600` dark, `--*-line` black/yellow, `--scrim`/`--overlay-ink` black-alpha, `--tooltip-*` inverted black/white, `--highlight` safety yellow), and re-declare `--elev-*` / `--page-shadow` in contrast dark as `0 0 0 2px #ffe600` (or `#fff`). Extend `appearance-test.mjs` to assert contrast covers every semantic token that the hue mapping covers.

---

### P1-4 — Typography contract broken in `premium.css` (sizes, floor, weights)
**Location:** `premium.css` (94 `font-size`, 56 `font-weight` declarations) vs `app.css:104-117`.

**Evidence:**
- **Font sizes:** 86 of 94 are raw literals; **20 distinct values** against the 7-step scale: `8.5px×3, 9px×12, 9.5px×12, 10px×13, 10.5px×9, 11px×8, 11.5px×10, 12px×5, 13px×2, 14px×2, 15px×2, 16px, 17px, 19px, 20px, 25px×2, 27px, 31px`. **49 declarations sit below the declared 11px floor** (`.brand-ver` 9.5, `.rtitle` 9, `.rbtn.large .rlabel` 10, `.rkey` 9, `.focus-exit kbd` 8.5, `.asr-ledger-local` 8.5, `.statusbar` 10.5, `.chip` 10.5 …). `app.css` is clean by comparison (14 raw values, 9px×4, 10px×4) but has `var(--text-sm, 13px)` — a wrong fallback, `--text-sm` is 12px.
- **Font weights:** 44 of 52 raw weights are off-token: `700×14, 650×12, 680×4, 550×3, 750×3, 800×3, 720×2, 570, 640, 760`. `app.css:113-114` explicitly bans 550/650/680. Live: `.brand-name` computes `font-weight: 680`.
- **Undefined token:** `app.css:2832` uses `font-weight: var(--weight-bold)` — `--weight-bold` is defined nowhere (`--weight-regular/medium/semibold` only). Live: the custom property resolves to empty, so `.ci-sev` falls back to inherited weight.
- **Font stack:** `premium.css:119` leads with `"Inter"`, but no `@font-face` or bundled font exists; live `font-family` lists Inter and renders with Segoe UI Variable. On machines without the variable font, the 550–760 weights snap to the nearest static weight — the exact failure `app.css` warns about.

**Fix:** either add the missing steps to the scale as tokens (`--text-2xs: 10px`, `--text-2xs-plus…`) or snap the 49 micro labels to `--text-xs` (11px) / `--text-sm`; promote the weights actually used to `--weight-*` tokens (e.g. `--weight-bold: 700`) and delete 550/570/640/650/680/720/750/760 in favour of 500/600/700; define `--weight-bold: 700` or switch `.ci-sev` to `--weight-semibold`. Decide whether Inter ships or is dropped from the stack.

---

### P1-5 — Spacing and radius scales are abandoned in the layer that renders
**Location:** `premium.css` components (189 spacing decls, 61 radius decls) vs `app.css:131-152`.

**Evidence:**
- **Spacing:** only **23 `var(--space-*)` uses** in `premium.css`; **222 raw px values** in 189 spacing declarations — **100 of them off the declared scale** (`7px×17, 9px×14, 5px×14, 14px×11, 11px×11, 18px×9, 1px×4, 3px×4, 22px×3, 13px×2, 26px×2, 28px×2, 34px×2, 30px, 36px, 44px, 50px, -6px`). `app.css` by contrast uses 348 `--space-*` values against 99 raw px (47 off-scale).
- **Radius:** 20 distinct raw values with only **4 token references** (`--radius-*` used only by the four new `.skills-*` / `.hf-*` rows). `7px×10` (`.brand-mark`, `.qbtn`, `.mode-tab`, `.rbtn`), `8px×10` (`.tab-add`, `.findbar`, `.rail-btn`, `.zoom-pill`), `9px×6` (`.tab`, `.rbtn.large`, `.asr-stat`, `.trust-row`), `10px×7` (`.toast`, `.ctx-menu`, `.wf`), `11px×3`, `12px×3`, `13px`, `14px×2`, `15px` (`.modal`), `16px`, `18px`, `20px`, plus `2/3/5/6px`.
- **Shadows:** 29 of 41 `box-shadow` declarations in `premium.css` and 13 of 39 in `app.css` are raw (the rest use `--elev-*`).

**Why it breaks consistency:** sibling controls that should look identical carry different corner radii (`.rbtn` 7, `.rail-btn` 8, `.rbtn.large` 9, `.ctx-menu` 10, `.modal` 15) and paddings 1–3px apart, which is exactly the "random paddings (13px, 17px, 22px)" anti-pattern the skill rejects. Every one of these values is repeated 3+ times, so by the skill's own rule they should already be tokens.

**Fix:** mechanical sweep: map raw radii to the nearest token (7→`--radius-sm`, 8/9/10→`--radius-md` or add `--radius-2xs: 8px`), raw paddings/gaps to the nearest `--space-*` step (7→8, 9→8/10, 11→12, 5→4/6, 14→12/16, 18→16/20), raw shadows to `--elev-1..4` or a new `--elev-focus` token for accent glows.

---

### P2-1 — Raw colour literals in component rules (beyond the accent case)
**Location:** `premium.css` 52 literals in 43 declarations (41 after discounting `white-space` false hits); `app.css` 64 literals in 60 declarations; `theme-claude.css:64`.

**Evidence:**
- `premium.css`: `#fff` ×11 on coloured fills (`.brand-mark`, `.tool-pair button.active`, `.welcome-logo`, `.ew-logo`, `.trust-seal`, `.asr-pbar > span`, `.th-mode-btn.active`, `.th-check`) where `--accent-text` exists; `rgba(19,32,58,…)` and `rgba(0,0,0,…)` shadow tints (456, 568, 1015, 1075, 1082, 1089, 1137, 1200, 1208, 1221); `#0e131c` focus-mode canvas (1073) and the focus-exit chip palette (1080-1089) which stay navy in every skin; `.th-prev-page` `#fff` (1206).
- `app.css`: one-off status hexes that never reach the semantic tokens — `#b8860b` (OCR block border ×3), `#b3261e` (`.cnone::after`, `.msg.tool .tool-result.err`), `#b45309` (`.hint.warn`, `.ci-sev.medium`), `#15803d` (`.ci-verdict.ok`), `#b91c1c` (`.ci-sev.high`), `#52525b` (`.ci-sev.low`), `#d43c3c` (`.guide-kill`), `rgba(255,176,32,.16)` / `#8a5a00` (agent-mode pill) — these keep light-theme hues in dark and contrast skins.
- JS inline: `pii.js:17` `color: '#b91c1c'`; `sidebar.js:295,403` fallback `var(--accent, #4a7)` — `#4a7` is 3-digit `#44aa77`, not the brand colour.

**Fix:** route `#fff`-on-fill through `--accent-text`; map the app.css status hexes to `--ok-ink`, `--warn-ink`, `--danger-ink`, `--ok-soft`, `--warn-soft`, `--danger-soft`; give focus mode tokens (`--focus-desk`, `--focus-chip-bg`); replace `#4a7` with `var(--accent)` (no fallback needed).

---

### P2-2 — Icon sizing and stroke are ad hoc, and CSS contradicts the JS size
**Location:** `icons.js:141`, 84 explicit-size `svgIcon()` calls, `app.css:758-980,3145`, `theme-professional.css:32-33`, `premium.css:490,586,604,639,707,1321-1335`.

**Evidence:**
- **12 explicit sizes** passed from JS: `14×16, 16×15, 26×13, 15×12, 13×11, 12×5, 11×4, 18×2, 20×2, 24×1, 30×1`, plus `large ? 20 : 17` and `section.icon,15`. There is no icon-size token scale (only `--ctl-ring`).
- **11 call sites override stroke width** against the 1.7 default: `2` ×7 (`x` close buttons, `play`/`pause`/`stop`), `1.8` ×2 (`star`, `measure`), `1.6` (`ai` chip), `1.9` (`settings`). No documented optical-compensation rule.
- **Three layers disagree on the same selector:** `.rbtn svg` = 18px (app) → 20px (professional) → 17px (premium:586) → 20px via the scoped `var(--ctl-ring)` rule (premium:1333). `.pitem svg` 15 → 16; `.rail-btn svg` 18 → 17; `.wf svg` `var(--ctl-ring)` → 15. Final computed values are coherent only because premium is last.

**Fix:** define `--icon-xs/sm/md/lg` (e.g. 12/14/16/20, with 26/30 reserved for empty states), delete per-selector px overrides in favour of those tokens, and codify the stroke rule (`1.7` at ≥16px, `2` at ≤13px) inside `svgIcon()` so call sites stop passing magic numbers.

---

### P2-3 — Icon concept collisions and duplicate glyphs
**Location:** `icons.js:51,74,87,93,94,101,102,103`.

**Evidence:** identical path data under two names — `grid` = `areaHighlight` (the same 2×2 squares are both the *Area highlight* drawing tool and the glyph for Facing / Grid / N-up / Poster / split-by-blank in `app.js:1332-1467`), `download` = `import`, `speaker` = `readAloud`, `duplicate` = `dupe2` (`dupe2` is used for Duplicate in `app.js:1451`; `duplicate` is unused). Six names are never referenced literally: `minus`, `chevronLeft`, `speaker`, `import`, `dots`, `keyboard`.

**Fix:** give `areaHighlight` its own glyph (e.g. dashed rect + marker) so it stops meaning "grid"; collapse aliases to one name each; drop or wire the six unreferenced names.

---

### P2-4 — Text glyphs used as icons alongside the SVG set
**Location:** `premium.js:124-125`, `app.js:4200`, `ai.js:853`, `ai.js:1461`, `timeline.js:301`, `sidebar.js:439`.

**Evidence:** `☀  Light` / `☾  Dark` theme buttons (double space, text glyphs) even though `sun` and `moon` exist in `icons.js:38-39` and are used in the titlebar; `★ Favourites` as an `<optgroup label>`; `✎ Do it — plan this edit`; `+ Checkpoint`; `+ Add header`; `+ New layer`.

**Fix:** `sun`/`moon` SVG + label in the mode buttons; use the `star` icon in a rendered group header (or drop the glyph); replace leading `+`/`✎` with the existing `plus`/`wand`/`editText` icons or remove them. One family, everywhere.

---

### P2-5 — Raw shadows bypass the elevation family
**Location:** `premium.css` 29 raw `box-shadow` of 41; `app.css` 13 of 39.

**Evidence:** accent glows (`0 2px 6px rgba(51,88,212,.26)`), inset highlights (`inset 0 1px 0 rgba(255,255,255,.18)`), ad-hoc black shadows in focus mode (1075, 1082, 1208, 1221). Elevation is supposed to be "one geometry family, four steps".

**Fix:** add `--glow-accent` and `--edge-highlight` tokens (derived from `--accent-rgb` and `--accent-text`), and use `--elev-*` for the focus-mode chip/page shadows.

---

### P3-1 — Label casing is split; the same action has two names
**Location:** `app.js:5890-5915` (page context menu) vs `app.js:1322-1328` (View menu); `app.js:4823` vs `textedit.js:858`; `editplan.js:63-64` vs `app.js:5900,6279`.

**Evidence:** 32 Title Case labels against 263 sentence-case ones. Concrete conflicts: `Fit Page` / `Fit Width` / `Actual Size` / `Rotate Clockwise` / `Rotate Counter-clockwise` / `Insert Blank Page After` / `Extract Page…` / `Delete Page…` / `Document Properties…` in the page context menu vs `Fit page` / `Fit width` / `Zoom in` / `Zoom out` in the View menu; `Delete Page…` vs `Delete pages`; `Insert Blank Page After` vs `Insert blank page`; `Recognize Text` (button, `app.js:4823`) vs `Recognize Text…` (button, `textedit.js:858`); `Export JSON` vs `Export data…` / `Export…`.

**Fix:** sentence case is the established convention (89% of labels) — convert the page context menu and the handful of Title Case buttons ("Delete Page", "Blank Page", "Trust Center" can stay as a proper noun if the feature is branded). Standardise on `…` whenever a dialog/step follows (already true for 76 labels; `Recognize Text` in `app.js:4823` triggers work inline, so no ellipsis is correct there — keep both, just align wording).

---

### P3-2 — US and UK spelling are mixed in visible strings
**Location:** `app.js:1379,1823`, `index.html:66`, `app.js:3043-3045`, `textedit.js:858` vs `textedit.js:856`, `app.js:4823`.

**Evidence:** the UI is UK-dominant — `Colour` 156 occurrences, `Favourites`, `Recognise` 59, `customiser` — but ships `Recognize Text` (`app.js:4823`, `textedit.js:858`) beside `recognised` in the same file (`textedit.js:856`), `Customize quick access` (`app.js:1823`, `index.html:66`) beside `openQuickAccessCustomizer` / "customiser", `Trust Center` (`app.js:1379`), `Footer · centered` / `Header · centered` (`app.js:3043-3045`), `Grayscale`.

**Fix:** pick one locale (UK matches the majority and the brand voice) and normalise the ~6 visible US pockets: Recognise, Customise, Centre, Colour. Keep `Grayscale` (it is the filter name in both locales).

---

### P3-3 — Token hygiene nits
- `app.css:2832` `var(--weight-bold)` undefined (see P1-4).
- `app.css` uses `var(--text-sm, 13px)` — wrong fallback (12px) and `var(--text-xs, 11px)` — fallback duplicates the value; drop fallbacks on tokens that always exist.
- `--h-ribbon` declared three times (62 / 72 / 78); only the last matters. `--panel-3` is defined in premium directly and also aliased in app.css.
- `premium.css` header claims "Only tokens are overridden. No DOM id/class is renamed" — true, but §3–12 then add 1,388 component declarations, which is where most raw values live. The header should describe the file as it is.

---

## 4. What is already consistent (keep it)

- **One icon family:** 118 icons, one `svgIcon()` factory, 24×24 grid, `fill:none; stroke:currentColor; stroke-linecap/linejoin:round`; the only non-icon SVG is the Assurance score ring (a chart, not an icon).
- **Focus ring:** a single global `:focus-visible` rule using `--ring-w`/`--ring` with `!important` (`premium.css:414`); contrast skin thickens it deliberately (3px).
- **Reduced motion:** one global `prefers-reduced-motion` block neutralising animation/transition durations.
- **Dark parity in `premium.css`:** 102 light tokens vs 70 dark; the 32 not re-declared are genuinely theme-independent (fonts, radii, heights, chrome bands mixed from accent) or intentional constants (`--page-bg` white, `--accent-text` white on solid). No dark token is missing from light.
- **Palette structure:** the 7 hue skins share one 23-token mapping and 3 dark overrides, so they cannot drift from each other; `test:appearance` guards the four wiring paths.
- **Ellipsis discipline:** 76 labels use `…`, zero use `...`.
- **Control family:** `.icon-btn/.qbtn/.tbtn/.rail-btn/.rbtn/.mini-btn/.mode-tab/…` share one base rule with `--ctl-*` size tokens and grouped hover/disabled handling; 46 `:disabled` rules exist.

---

## 5. Pre-delivery checklist status (skill Step 3)

| Check | Status |
|---|---|
| Exactly one icon family, same stroke/fill/size grid | ⚠ Family yes; stroke (11 overrides), size (12 sizes), duplicates, 6 glyph-char labels |
| Only palette colours; roles used consistently | ❌ 12 indigo/teal literals; contrast leaks; one-off status hexes |
| ≤ 2 typefaces; only scale sizes | ⚠ 3 declared stacks (sans/serif/mono — serif/mono are for content); 20 sizes, 49 sub-floor, off-token weights |
| All spacing on the base-unit scale; aligned to grid | ❌ 100 off-scale spacing values in premium.css; 11% token adoption |
| Uniform radius, borders, shadows | ❌ 20 raw radii, 42 raw shadows |
| Repeated components identical; states defined | ⚠ Good states; legacy layer mutates `.rbtn` geometry |
| Imagery/illustration share one style | n/a (no illustration system) |
| Terminology, capitalisation, tone uniform | ⚠ Casing split in context menu; US/UK mix |
| Logo/brand usage correct | ✅ `.brand-mark`/`.ew-logo` consistent, contrast flips ink correctly |
| Screens/pages/assets feel like one family | ⚠ Default Slate Indigo yes; 8 other palettes and High Contrast have leaks |

---

## 6. Suggested fix order

1. **Decide the source of truth** (P1-1): retire `theme-claude.css` + `theme-professional.css` tokens, move `--ctl-ring`/`--ctl-rbtn` into premium, fix `main.js` `ATELIER`. One afternoon, removes the biggest "why did that change?" class of bug.
2. **Skin correctness** (P1-2, P1-3): `rgba(var(--accent-rgb), …)` sweep (12 edits) + complete the two contrast blocks. Small diff, visible on every palette switch.
3. **Typography tokens** (P1-4): add 2–3 micro tokens or snap 49 labels; define `--weight-bold`; replace 550–760 weights. Needs a screenshot pass on dialogs/status bar.
4. **Spacing/radius/shadow sweep** (P1-5, P2-5): scripted replace to nearest scale value, then `test:toolbar` + `test:appearance` + visual diff.
5. **Icons** (P2-2/3/4): size tokens, stroke rule in `svgIcon`, unique `areaHighlight` glyph, replace glyph labels.
6. **Voice** (P3-1/2): context-menu sentence case, UK spelling normalisation.

Re-run after: `npm run test:appearance`, `test:toolbar`, `test:ux-verify`, `test:capabilities`, `test:audit`.

---

## 7. Reproducibility

Scratch scripts and raw output used for this audit: `.workbuddy-ai/audit/` (`analyze.mjs`, `analyze2.mjs`, `icons.mjs`, `strings.mjs`, `probe.mjs`, `decls.json`, `run.log`). The live probe boots Electron with a per-run `os.tmpdir()` profile against `.fixtures/fixture.pdf` and only reads computed styles.

---

## 8. Implementation — 15 Dec (all P1/P2/P3 applied)

The recommendations above were implemented in one pass. `premium.css` is now the single source of truth: every colour, elevation, focus and overlay token for light, dark, the 9 skins and High Contrast lives there, and `index.html` loads only `app.css → premium.css`.

### 8.1 Tokens chosen (stated up front, per the skill)

| Family | Scale |
|---|---|
| Type sizes | `--text-2xs:10 · xs:11 · sm:12 · base:13 · md:14 · lg:17 · xl:21 · 2xl:26 · 3xl:32` |
| Weights | `--weight-regular:400 · medium:500 · semibold:600 · bold:700` |
| Leading | `--leading-tight:1.2 · snug:1.35 · normal:1.5 · relaxed:1.65` |
| Spacing | `--space-0 · 05:2 · 1:4 · 15:6 · 2:8 · 25:10 · 3:12 · 4:16 · 5:20 · 6:24 · 7:32 · 8:40 · 9:56 · 10:80` |
| Radius | `--radius-xs:4 · sm:7 · md:12 · lg:18 · pill:999px` |
| Icons | `--icon-xs:12 · sm:14 · md:16 · lg:20 · xl:26 · 2xl:30`, one stroke weight `ICON_STROKE = 1.75` |
| Controls | `--ctl-micro:16 · xs:22 · sm:26 · md:28 · lg:34 · xl:38 · rbtn:36 · ring:20` |
| Motion | `--dur-instant:80ms · fast:120 · base:220 · slow:280` + the existing easings |
| Focus | `--ring-w:2px · offset:2px · inset:-2px` (High Contrast: 3px) |

New semantic tokens added so no component needs a literal: `--ok-line`, `--ok-halo`, `--neutral-solid`, `--grid-line`, `--redact-pending`, `--overlay-text`, `--focus-desk`, `--focus-chip-{bg,text,line,key}`, `--edge-highlight`, `--edge-highlight-soft`, `--shadow-band`, `--shadow-text-on-fill`, `--glow-accent`, `--glow-accent-lg`, `--sel`. Each has a dark value; the contrast skins re-declare or neutralise the decorative ones (glows, edge highlights, band shadows → `none`/`transparent`).

### 8.2 Finding-by-finding

| Finding | What changed |
|---|---|
| **P1-1 dead theme layers** | Deleted `theme-claude.css` and `theme-professional.css`; `index.html` loads only `app.css → premium.css`. `app.css`'s `:root` now holds scales only (no palette, no `--c-ivory-*`). `main.js` `ATELIER` matches `--bg-app`/`--text-1` (`#e9edf4`/`#111827` light, `#0f141d`/`#eef3fb` dark). `--ctl-ring`/`--ctl-rbtn`/`--h-ribbon` live in premium only. Header comment rewritten. |
| **P1-2 indigo/teal literals** | All 12 hue-skin component literals replaced with `rgba(var(--accent-rgb), …)` / `var(--accent-solid)` / `var(--accent-text)` (`.brand-mark`, `.tab.active`, `.mode-tab.active`, `.welcome`/`.empty-workspace` glows, `.welcome-logo`, `.ew-logo`, `.trust-seal`, `.asr-pbar`, `.focus-exit`, `button.primary`, `.th-check`, `.tool-pair button.active`). `test:appearance` now asserts no indigo/teal literal survives anywhere in the component layer (§3 onward). |
| **P1-3 contrast leaks** | Both High Contrast blocks fully restated: every semantic state token, field widget, tooltip, elevation (outline rings instead of shadows), overlays, chip colours. Local `#fff`/`#000` overrides on `.brand-mark`/`.ew-logo` removed — they take `--accent-text`, which the contrast skins flip. `--edge-highlight`/`--edge-highlight-soft`/`--shadow-band`/`--shadow-text-on-fill` neutralised in contrast. |
| **P1-4 typography** | Every raw `font-size`, `font-weight` and `line-height` in both stylesheets snapped to the scale (0 raw sizes/weights remain; line-height keeps only unitless `1` for icon glyphs, three px values for inline badges and one `inherit`). `--weight-bold` defined. Composite `font:` shorthands converted. |
| **P1-5 / P2-5 spacing, radius, shadows** | All spacing on the 2/4px grid (only negative optical offsets like `-1px`, `-5px`, `-4.5px`, `-6px` kept exact). Radii snapped to 5 steps (only `0`, `50%`, `inherit`, `.page` 1px kept). Raw component shadows replaced with `--elev-1…4`, `--shadow-band`, `--glow-accent(-lg)`, `--edge-highlight(-soft)`. |
| **P2-1 raw colours** | Status hexes (`#16a34a`, `#dc2626`, `#d97706` …) → `--ok/--warn/--danger/--neutral` tokens; `.table-tag`, `.de-handle`, `.edit-region-tag`, `.tts-btn.primary`, `.ci-sev` etc. → `--accent-solid` + `--accent-text`. `--ok-solid` darkened to `#14804f` light / `#1c7f54` dark (4.96:1 / 4.98:1 with white), `--warn-solid` to `#9c6209` / `#96650e` (5.04:1), `--neutral-solid` `#52525b` / `#4b566a`. Inline JS colours (`dialog.js`, `sidebar.js`, `smartredact.js`, `app.js`) → tokens. Result: **0 raw colour declarations** in either CSS file (excluding token blocks). |
| **P2-2/3/4 icons** | One stroke weight: `ICON_STROKE = 1.75` in `svgIcon()`; the 11 per-call stroke overrides deleted. Sizes snapped to `--icon-xs…2xl` in CSS and to `12/14/16/20/26/30` in JS (36 call sites). Icon set pruned to 111 used icons; `areaHighlight` given a unique marquee+hatching path; `'chevron-right'` → `'chevronRight'`, `'dupe2'` → `'duplicate'`. Glyph-char labels replaced with real icons: Light/Dark switch uses `sun`/`moon` SVG; Favourites `★ ` prefix removed; `↩`, `+`, `—` prefixes removed from Undo all / Add header / New checkpoint / New layer. |
| **P3-1 casing** | In-app page context menu, dialogs and quick-access list switched to sentence case (`Rotate clockwise`, `Extract page…`, `Insert blank page after`, `Fit width`, `Actual size`, `Document properties…`, `Delete page`, `Save unprotected`, `Keep password`, `Crop pages`, `Customise quick access`, `Footer · centred`…). Native menu (`src/main/menu.js`) stays Title Case per Windows convention; only the `Trust Center` → `Trust Centre` typo was fixed there. |
| **P3-2 US/UK** | Visible strings normalised to UK: `Recognise Text`, `Customise`, `Trust Centre`, `Colour`, `centred` (app.js, assurance.js, textedit.js, premium.js, index.html). `Grayscale` kept (filter name). |
| **P3-3 token nits** | `var(--x, fallback)` removed from tokens that always exist; dead aliases (`--surface-1/2/3`, `--line`, `--err-ink`, `--text-muted`, `--hover`) replaced with real tokens; duplicate `--h-ribbon` declarations in app.css removed; `--panel-3` defined once. |

### 8.3 Tests

Added to `scripts/appearance-test.mjs`:
1. `premium.css` is the last stylesheet and the legacy theme layers are gone.
2. `app.css` carries no palette (scales only).
3. No raw indigo/teal literal in the component layer (§3 onward) of `premium.css`.

Updated expectations for the renamed labels: `scripts/assurance-test.mjs` (`Trust Centre`), `scripts/crop-preview-test.mjs` (`Crop pages`).

Gate results after the change:

| Gate | Result |
|---|---|
| `test:appearance` | PASS — 0 problems (incl. 3 new checks) |
| `test:toolbar` | PASS (`TOOLBAR_PASS`) — labels/icons/resize at 1400/1100/940/800px |
| `test:ux-verify` | 19/19 PASS |
| `test:capabilities` | PASS |
| `test:cap-core` | PASS |
| `test:assurance` | PASS |
| `test:resize` | PASS (8/8 handles) |
| `crop-preview-test` | PASS |
| `test:audit` | PASS (2582 call sites) |
| `test:wiring` | PASS |
| `test:menu` | PASS |
| `test:icon` | 12 passed |
| `test:harness` | 10/10 |

Computed-style snapshots before/after (`.workbuddy-ai/audit/snapshot.mjs` over light, dark, contrast-light, contrast-dark, ocean-light, rose-dark + gallery): no element added or removed in the six app states, no display changes, no new overflow. The only >14px deltas are expected refinements from snapping type/spacing (sidebar quick-tools column −15px height; status-bar item cluster −33.5px width). Screenshots: `.workbuddy-ai/audit/shots-after/` (16 surfaces) and `.smoke/appearance/theme-gallery.png`.

### 8.4 Deliberate deviations / notes

- **Toolbar icon size** stays `--ctl-ring: 20px` for every tool button — `test:toolbar` requires one rendered size across the ribbon.
- **Theme gallery cards** remain `div.th-card` with `role="button"`; converting them to `<button>` was rejected because the card preview geometry and the `test:appearance` card assertions depend on the current structure.
- **Amber (`#b26a09`) and Aurora (`#0f8a83`) accent text on white** measure 4.24:1 and 4.21:1 — pre-existing, left unchanged because the palette identity is user-visible; flag if strict AA on accent text is required (darken to `#9a5a05` / `#0b7a74`).
- **Native application menu** keeps Title Case (Windows convention); sentence case applies to in-app surfaces only.
- The High Contrast skin intentionally overrides `--accent-text` (white on black in light, black on `#ffe600` in dark); brand marks now follow it instead of forcing white.
- `docs/UI-UX-REDESIGN-2026.md:279` still mentions the retired theme files; left as a historical record.

### 8.5 Follow-up (v2.31.1) — optical icon size and ribbon pitch

The first pass equalised the SVG box (20px) and stroke weight, but glyph ink inside the 24×24 grid still ranged 9.2–16.7px at 20px, so tool icons still read as different sizes with uneven gaps. And a saved `ribbonLabels: 'auto'` gave `style: 'large'` groups (Tools, Annotate) a 62×54 button box while their labels were hidden, spacing those tools 66px apart against 40px elsewhere.

- **`icons.js` FIT table** (generated by `scripts/icon-bounds.mjs`): each path is wrapped in `<g transform="translate(tx ty) scale(s)">` so its ink spans the same **18×18 keyline box**, centred on (12,12); `stroke-width = 1.75 / s` keeps the rendered stroke equal. Measured live: every ribbon/quick icon is 15.00–15.01px of ink (was 9.2–16.7), centre offset 0, ink gaps 25–27.8px.
- **`premium.css` icon-only layer** neutralises `.ribbon .rbtn.large` (36×32, 4px gap, same active ring, incl. compact density); `ribbonLabelMode()` defaults to `never`; the dead "Ribbon labels" dropdown was removed from Settings → Appearance.
- **Gates**: `test:appearance` asserts all 111 glyphs fit the 18×18 keyline; `test:toolbar` asserts one ink size, even ink gaps, one button box and 4px pitch (and that injecting `.large` changes nothing).
- Shipped as **v2.31.1** (`27a6193`, tag `v2.31.1`), installer `dist-build/AiPDF-Editor-2.31.1-setup.exe` (asar 2525/2525, icon 12/12).
