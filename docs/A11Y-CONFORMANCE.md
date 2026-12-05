# AiPDF Editor — Web Edition Accessibility Conformance Statement

**Register item:** G10 · **Release gate:** RG6 · **Published:** 5 December 2026 (updated same day, after the fix pass and again after the v3.0.0 rebuild)
**Build audited:** browser edition **v3.0.0** (`web-dist/`, stamped `3.0.0-web`, produced from `src/renderer/` by `npm run build:web`)
**Result:** 7 of 7 criteria pass · 0 fail · 0 untested — **0 blocking failures at 320 CSS px**
**Verdict:** the G10 success metric ("conformance statement published; zero blocking failures at 320 px") is **met**.

This statement covers the **web edition** only. The Electron desktop chrome is a different surface and was not re-measured here (the 2026-11-11 desktop audit lives in `docs/UI-UX-AUDIT-2026-11-11.md`; the desktop chrome gates `npm run test:chrome-layout` and `npm run test:ux-verify` were re-run after the fix pass and are green).

> **Earlier run (same day, before the fix pass):** `WEB_A11Y_RESULT pass=3 fail=4 nottested=0`, `WEB_A11Y_BLOCKING 19`. The failing list and the root causes are kept in §6 so the change is auditable, not just asserted.

---

## 1. What was audited, and how

| Item | Value |
|---|---|
| Artifact | `web-dist/` — the browser edition built by `scripts/build-web.mjs` (`npm run build:web`) |
| Source of truth | `src/renderer/` (the build is a copy; the audit ran against a build that matched `src/renderer/` byte-for-byte) |
| Server | a local static HTTP server over `web-dist/`, the same pattern as `scripts/web-workspace-test.mjs` |
| Browser | Google Chrome, headless (`--headless=new`), driven over the DevTools protocol — real key events, real rendering |
| Document state | the fixture `.fixtures/fixture.pdf` (3 pages) opened through the web workspace, so the ribbon, the mode tabs and the page canvas carried real content |
| Theme | light theme, default skin (the only theme measured — see §5) |
| Viewports | **320 × 640 CSS px** (the governing width) and **1280 × 800 CSS px** (comparison), `deviceScaleFactor: 1` |
| Date | 5 December 2026 |

### Reproducing it

```bash
npm install          # once — node_modules/ is required for the web build
npm run build:web    # required: the audit measures the built artifact
node scripts/web-a11y-audit.mjs
```

Prerequisites: **Node ≥ 22** (the script uses the global `WebSocket`), **Chrome or Chromium** on the machine (`AIPDF_CHROME` / `CHROME_PATH` override it), **node_modules/** (only for the web build), and the fixture `.fixtures/fixture.pdf` (`node scripts/ensure-fixture.mjs` creates it). **No running server is needed** — the script starts and stops its own. The script has **no npm dependencies**, writes nothing into the repository, and keeps its only state (a throwaway Chrome profile) in the OS temp directory.

The script prints a machine-readable summary and exits non-zero when a blocking failure is present:

```
WEB_A11Y_BLOCKING 0
WEB_A11Y_RESULT pass=7 fail=0 nottested=0
```

> Note: the audit measures the **built artifact**. Rebuild with `npm run build:web` after any change in `src/renderer/` — the script only rebuilds when `web-dist/` is missing entirely.

---

## 2. Results by criterion

All verdicts are taken at the governing viewport, **320 × 640 CSS px**. The 1280 px column is the same measurement for comparison only.

| Criterion | Result @320 px | Measured evidence @320 px | Comparison @1280 px |
|---|---|---|---|
| **1.4.10** Reflow | **pass** | `documentElement.scrollWidth 320 = clientWidth 320` — the page does not scroll sideways. **0 elements overflow** the 320 px viewport outside a scroll container (was 9). **0 two-axis scrollers.** **0 of 93** keyboard focus stops land partly outside the viewport (was 10 of 93) | 0 elements overflow, 0 two-axis scrollers, 0 clipped stops |
| **1.4.3** Contrast (Minimum) | **pass** | 64 visible text nodes measured; **0 below the threshold**. The single failure in the earlier run — `span.brand-mark` “A” at 3.37:1 — was the brand mark's gradient: its lightest stop was `#6385f7`. The stop is now `#4a6ee0`, which measures **4.53:1** against white | 67 measured, 0 failures |
| **1.4.11** Non-text Contrast | **pass** | 14 control boundaries measured; **0 below 3:1** (was 11 of 14 at 1.05–1.49:1). 80 controls carry no drawn boundary (they are identified by their icon/label) and were therefore not measurable | 14 measured, 0 failures |
| **2.1.1** Keyboard | **pass** | 93 Tab stops. Mode tabs at stop **16** (`button.mode-tab.active`), command palette trigger at stop **28** (`button#btnPalette.icon-btn`), ribbon at stop **30** (`button.rbtn.large`), document area at stop **80** (the PDF text layer `textarea`). 92 focusable elements in the DOM; nothing was unreachable | 91 stops, same regions |
| **2.1.2** No Keyboard Trap | **pass** | From the last focusable element (`button#zpFit.zp-fit`) a Tab press leaves the widget — focus goes to `body` (out of the page). The command palette opens with its input focused, Tab moves out of it, and **Escape closes it** (`.palette` removed from the DOM) | Escape also closes the palette |
| **2.4.7** Focus Visible | **pass** | **93 / 93** focus stops paint an indicator; all 93 match `:focus-visible` and all use an `outline` (`var(--ring-w) solid var(--ring)` from `premium.css`). **0** stops had the focused element off-screen or partly clipped (was 6 clipped) | 91 / 91 stops have an indicator, 0 clipped |
| **2.4.11** Focus Not Obscured (Minimum) | **pass** | **0 of 93** focus stops are overlapped by an author-created sticky/fixed layer (was 10 of 93, up to 43 % covered). The sticky ribbon-overflow button no longer sits on a focused ribbon control | 0 of 91 stops overlapped |

### Verdict rules used

* **1.4.10 fails** when the document scrolls horizontally, when any element overflows the viewport outside a scroll container, or when a region needs two-axis scrolling.
* **1.4.3 fails** when a visible text node is below 4.5:1 (3:1 for large text). Contrast is computed with the same sRGB luminance math as `scripts/ux-audit.mjs`, extended with gradient stops (worst stop used) and the element's own opacity.
* **1.4.11 fails** when a drawn control boundary, or the fill of a state-carrying control (`.active`, `.sel`, `:checked`, `[aria-pressed]`), is below 3:1 against its adjacent background. A control with neither a border nor a state fill is *not* measured — its icon/label identifies it.
* **2.1.1 fails** when the ribbon, the mode tabs, the document area or the command-palette trigger cannot be reached with Tab.
* **2.1.2 fails** when focus cannot leave a component — Tab from the last focusable stays inside its widget, or a component cannot be dismissed.
* **2.4.7 fails** when a focused element paints no indicator, or when the focused element is entirely off-screen.
* **2.4.11 fails** when an author-created sticky/fixed layer overlaps the focused element at all. This is the **project's acceptance wording** (“sticky bars do not cover focus”). WCAG 2.4.11 Minimum literally requires only that the element is *not entirely hidden*; the stricter wording is used because the G10 acceptance list asks for it.

### Definition of “blocking” (used by the script's exit code and by this statement)

A finding is **blocking** when it is:

1. a **1.4.10 reflow failure** (content clipped or unreachable at 320 px, or a focus stop outside the viewport);
2. a **keyboard trap** (focus cannot leave a component); or
3. a **keyboard-unreachable primary action** (ribbon, mode tabs, document area, command-palette trigger); or
4. a **missing focus indicator** (2.4.7).

A low-contrast label (1.4.3), a low-contrast control boundary (1.4.11) and a partially covered focus ring (2.4.11) are **reported but not blocking on their own**. The audit therefore reports **0 blocking findings** and exits **0**.

---

## 3. What was changed to get here

The earlier run's 19 blocking findings all came from one root cause — *the shell is a fixed desktop layout with no narrow-viewport reflow* — plus one browser behaviour that had to be worked around. Four changes, all in `src/renderer/`:

### 3.1 A real narrow-viewport layout (`src/renderer/css/app.css`)

The Electron window never goes below 940 px wide (`src/main/main.js` sets `minWidth: 940`), so a `@media (max-width: 480px)` block only ever applies to the browser edition. In it:

* `.tb-spacer-native` is hidden. It reserves 138 px for Electron's native caption buttons, which do not exist in a browser tab — that dead space alone pushed the title bar's right group 133 px past the edge of a 320 px viewport.
* The wordmark and the AI chip's text label give way; the title bar keeps its identity and its three actions.
* The menu row and the status bar become **single-axis horizontal scrollers**. A region that scrolls in two directions is exactly what 1.4.10 forbids, so every scroller here is `overflow-x: auto; overflow-y: hidden`.
* The side panels become **drawers over the canvas** instead of permanent columns. Three columns (rail 52 px + pages 288 px + properties 312 px) cannot fit in 320 px; the rail stays put because it is how a drawer is opened in the first place.

### 3.2 Control boundaries that actually reach 3:1 (`src/renderer/css/premium.css`)

The 1.4.11 failures all came from two tokens that were too pale for their job:

| Token | Before | After | Why |
|---|---|---|---|
| `--border-control` (light) | `#9aa8bd` — 2.42:1 on white | `#75849a` — 3.80:1 on white, 3.41:1 on the chrome band, 3.28:1 on the accent-soft fill | It is *the* token for a control boundary. Its old comment claimed “3.4:1”; that claim was false, and the comment is now true. |
| `--border-control` (dark) | `#5a6b86` — 2.79:1 | `#6b7f9c` — 3.70:1 | Same, for the dark theme. |
| `--accent-line` → `--accent-line-strong` | `#c9d7f7` — 1.05–1.49:1 | `#3358d4` (light) / `#87a8ff` (dark) — 5.1–6.0:1 | `--accent-line` is a decorative hairline and cannot carry a *state*. A selected or active control now draws its outline with `--accent-line-strong`. |

The controls that were failing — the open-document tab, the AI chip, the active quick-access / rail / ribbon tools, the ribbon overflow button, the mini buttons, the “Local” pill and the theme pill — now use those two tokens. This is a **visible change**: control outlines read a little darker than before. That is the point: before, they were not perceivable.

### 3.3 The brand mark's gradient (`src/renderer/css/premium.css`)

`.brand-mark` paints a white glyph on its own gradient. The gradient's lightest stop was `#6385f7` (3.37:1 against white — below AA). It is now `#4a6ee0` (**4.53:1**), the same hue, one step darker. The dark theme's brand mark got the same treatment.

> The desktop audit `scripts/ux-audit.mjs` still reports this element as one contrast failure in the light theme. That number is a **measurement artefact of that script**: it compares a text colour with the *parent's* background and ignores a gradient painted on the element itself, so it measures the white “A” against the app background rather than against the blue it actually sits on. The web audit above resolves the gradient and measures the real pair. This is a pre-existing desktop-audit limitation, not a regression.

### 3.4 Keyboard focus must land on a control the user can see (`src/renderer/js/app.js`)

Chrome's own focus scroll only guarantees that an **edge** of the focused control comes into view. Inside a horizontal scroller — the ribbon, the menu row, the status bar — that leaves a control half outside the viewport: a 1.4.10 reflow failure and a 2.4.7 focus-visibility failure. At 320 px the earlier run measured **six** such stops.

A `focusin` handler now finds the nearest ancestor that actually scrolls sideways and reveals the focused control completely inside it, after the browser's own scroll has run. It then handles the one thing a scroll cannot fix: the ribbon's **sticky overflow button** floats over the scroller's inline end, so a ribbon control could be fully inside the scrollport and still sit *under* that button. The handler nudges the scroller so the focused control ends clear of it. That is what turned 2.4.11 from 10 overlapping stops into 0.

---

## 4. What this statement does **not** cover

Automated checks are **not** a WCAG conformance claim. This document reports what was measured, in the web edition, on one browser build, in one theme, on one day. It does **not** claim WCAG 2.2 conformance for the product.

Not covered:

* **Screen readers.** No AT was run: no NVDA, JAWS, Narrator, VoiceOver or TalkBack. Accessible names, roles, states, live regions, reading order and announcement of dynamic changes were **not** tested.
* **Assistive-technology-specific behaviour.** No testing of focus order announced by a screen reader, no virtual-cursor navigation, no ARIA role/aria-* correctness beyond the `aria-*` attributes read from the DOM.
* **Windows Magnifier / zoom.** No testing at 200 % or 400 % zoom, no high-DPI rendering, no browser page zoom.
* **Forced-colors / Windows high contrast.** The `contrast` skin exists in the product but was not measured; forced-colors mode was not exercised.
* **Other themes and skins.** Only the default light theme was measured. The dark theme and the ocean / professional / Claude / contrast skins were not measured.
* **Other browsers and platforms.** One Chromium build on Windows 11 only: no Firefox, no Safari, no mobile browsers, no touch input, no real AT.
* **Other viewports.** Only 320 px and 1280 px were measured; intermediate widths, landscape phone widths and very small heights were not.
* **1.4.3 scope.** Only HTML chrome text was measured. The rendered PDF page (canvas + text layer + annotation layer) is not HTML text and was excluded, as was any text rendered inside the PDF.
* **1.4.11 scope.** Only control boundaries and state-carrying fills were measured (14 of 94 controls). Meaningful graphics inside the document, icons, chart-like graphics, and the 80 controls that carry no drawn boundary were **not** measured. Colour was computed from the CSS cascade, so a photographic background image would invalidate a number (gradient backgrounds were handled by taking the worst stop).
* **2.4.7 / 2.4.11 scope.** Focus was driven with synthetic Tab key events in headless Chrome. They behave like real keyboard focus but are not a human keyboard, and the browser chrome was absent (headless), which affects only where focus goes after the last element.
* **Non-visual criteria.** 1.3.1, 1.3.2, 1.4.1, 1.4.2, 1.4.4, 1.4.5, 2.1.4, 2.4.1–2.4.6, 2.4.8–2.4.10, 2.4.12, 2.5.x, 3.x and 4.x were **not tested at all**.
* **PDF/UA.** The produced PDF files were not checked for tagging, reading order or alt text.
* **The Electron desktop edition** was not re-audited.

---

## 5. The failing list from the earlier run, kept for audit

Every row is a measured value from the pre-fix run. The file column is the rule that styles the element (resolved by `scripts/web-a11y-audit.mjs` against `src/renderer/css/`).

### 5.1 — 1.4.10 Reflow — 9 elements overflowed the 320 px viewport *(blocking)*

| Element | Source | Measured | Fixed by |
|---|---|---|---|
| `div.tb-right` (title-bar right group) | `app.css:733` | right edge **453 px** | §3.1 — the 138 px native-caption reserve hidden |
| `div.quick` (quick-access bar) | `app.css:774` | right edge **399 px** | §3.1 — the menu row became a one-axis scroller |
| `div.mb-right` (find / palette / ribbon toggle) | `app.css:791` | right edge **513 px** | §3.1 — same |
| `aside#context.context` (Properties panel) | `app.css:1015` | right edge **468 px** | §3.1 — the panel became a drawer |
| `button#stLocal.st-local` (status bar) | `premium.css:713` | right edge **395 px** | §3.1 — the status bar became a one-axis scroller |
| `button#stTheme.st-theme` (status bar) | `premium.css:1140` | right edge **495 px** | §3.1 — same |
| `span#stMeta.st-item` (status bar) | `app.css:1539` | right edge **543 px** | §3.1 — same |
| `span#stSave.st-item.st-save` (status bar) | `app.css:1539` | right edge **580 px** | §3.1 — same |
| `div#zoomPill.zoom-pill` (zoom group) | `app.css:566` | right edge **767 px** | §3.1 — same |

**Root cause (as recorded before the fix):** `.tb-spacer-native { width: var(--w-caption, 138px); flex: none; }` reserves 138 px for Electron's native window-caption buttons, which do not exist in the browser edition. Together with `.titlebar { padding-left: var(--space-25) }` it pushed the title-bar right group past the 320 px edge. The quick-access bar, the status bar and the Properties panel overflowed for the same reason: the shell is a fixed desktop layout with no narrow-viewport reflow.

### 5.2 — 1.4.10 Reflow — 10 keyboard focus stops landed outside the 320 px viewport *(blocking)*

| Focused element | Source | Measured (visible share) |
|---|---|---|
| `button.rbtn.large` (ribbon) | `app.css:3151` | **8 %** inside |
| `button#zpOut` (zoom out) | `app.css:566` | **7 %** inside |
| `button.active` (rail) | `app.css:554` | **12 %** inside |
| `button.rbtn` (ribbon) ×2 | `app.css:543` | **49 %** inside |
| `button#btnFullscreen.icon-btn` | `app.css:499` | **51 %** inside |
| `button.qbtn` (quick access) | `app.css:555` | **50 %** inside |
| `button.rbtn.large` (ribbon) | `app.css:3151` | **64 %** inside |
| `button#btnRibbonToggle.icon-btn` | `app.css:499` | **97 %** inside |
| `div.prop-title` (properties panel) | `app.css:2362` | **96 %** inside |

**Root cause:** Chrome's focus scroll reveals an *edge*, not the whole control (§3.4).

### 5.3 — 1.4.3 Contrast (Minimum) — 1 of 64 text nodes *(not blocking)*

| Element | Source | Measured |
|---|---|---|
| `span.brand-mark` (“A” in the title bar) | `app.css:614` | **3.37:1** — needs 4.5:1 (12 px / weight 800, `rgb(255,255,255)` on the gradient stop `rgb(99,133,247)`) |

### 5.4 — 1.4.11 Non-text Contrast — 11 of 14 measured boundaries *(not blocking)*

| Element | Source | Measured |
|---|---|---|
| `div.tab.active` (open document tab) | `app.css:689` | state fill **1.17:1** (border 1.05:1) |
| `button#aiChip.chip` (AI status chip) | `premium.css:463` | border **1.23:1** |
| `button.qbtn.active` (active quick tool) | `app.css:555` | state border **1.25:1** |
| `button.rail-btn.active` (active rail panel) | `premium.css:653` | state border **1.35:1** |
| `button.rbtn.large` (active ribbon tool) | `app.css:3151` | state border **1.36:1** |
| `button#ribbonOverflow.ribbon-overflow` | `app.css:3196` | border **1.41:1** |
| `button.mini-btn` ×3 | `app.css:929` | border **1.23:1** |
| `button#stLocal.st-local` | `premium.css:713` | border **1.23:1** |
| `button#stTheme.st-theme` | `premium.css:1140` | border **1.49:1** |

**Root cause:** the light theme's `--accent-line: #c9d7f7` was used as the 1 px boundary of controls and state indicators. On the surfaces these controls sit on it measures 1.05–1.49:1, far below the 3:1 that WCAG 1.4.11 requires for a UI component boundary. (`app.css:219` declares `--border-control` with the comment “3.4:1 — interactive boundaries”, but the measured state boundaries used `--accent-line`, and `--border-control` did not in fact reach 3:1 either.)

### 5.5 — 2.4.11 Focus Not Obscured — 10 of 93 focus stops *(not blocking)*

| Focused element | Covered by | Measured |
|---|---|---|
| `button.rbtn` ×3, `button.rbtn.large` ×2 (ribbon buttons) | `button#ribbonOverflow.ribbon-overflow` (`app.css`, `position: sticky`) | 26×19 px – 26×26 px overlap, **13 % – 43 %** of the focused button |
| `button.rbtn.large` / `button.rbtn` ×5 more | same | 8×19 px – 21×19 px, **13 % – 35 %** |

The sticky ribbon overflow button floated over the right edge of the horizontally scrolling ribbon, so a ribbon button that received keyboard focus scrolled underneath it. The same overlap occurred at 1280 px (3 of 91 stops).

---

## 6. Reproducing and re-running

```bash
npm run build:web
node scripts/web-a11y-audit.mjs
```

The script is the single source of the numbers above: it starts its own static server and headless Chrome, opens the fixture document, measures the seven criteria at both viewports, prints one `CRITERION <id> <PASS|FAIL> [viewport] <evidence-json>` line per criterion, prints the full failing list, and ends with:

```
WEB_A11Y_BLOCKING 0
WEB_A11Y_RESULT pass=7 fail=0 nottested=0
```

Exit code **0** = no blocking failure. A re-run after a change in `src/renderer/` requires `npm run build:web` first, then the audit.
