#!/usr/bin/env node
/**
 * Web-edition accessibility conformance audit — register item G10, gate RG6.
 *
 * Serves the browser edition (web-dist/) over HTTP, drives it with a real
 * Chrome through CDP, and measures the seven criteria of the G10 acceptance
 * list at a 320 CSS px viewport (1280 px is measured for comparison):
 *
 *   1.4.10  Reflow                — no two-axis scrolling at 320 px
 *   1.4.3   Contrast (Minimum)    — visible text >= 4.5:1 (>= 3:1 large text)
 *   1.4.11  Non-text Contrast     — component boundaries >= 3:1
 *   2.1.1   Keyboard              — ribbon, mode tabs, document, palette trigger
 *   2.1.2   No Keyboard Trap      — focus can always leave a component
 *   2.4.7   Focus Visible         — the focused element paints an indicator
 *   2.4.11  Focus Not Obscured    — sticky bars never cover the focused element
 *
 *   node scripts/web-a11y-audit.mjs
 *
 * Prerequisites: Node >= 22 (global WebSocket), Chrome/Chromium (AIPDF_CHROME
 * or the usual install paths), and node_modules/ so `npm run build:web` can
 * assemble web-dist/. The script builds web-dist itself when it is missing.
 *
 * Prints one machine-readable summary line:
 *
 *   WEB_A11Y_RESULT pass=N fail=M nottested=K
 *
 * and exits 0 when no BLOCKING failure was measured. Blocking means: a 1.4.10
 * reflow failure, a keyboard trap, a keyboard-unreachable primary action, or
 * a missing focus indicator. A low-contrast label or a low-contrast control
 * boundary is reported as a failure but is NOT blocking on its own.
 *
 * The script never writes into the repository: the only state is a throwaway
 * Chrome profile under os.tmpdir().
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromePath, launchChromium, waitForDevTools, waitForExit } from './lib/electron-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ROOT = path.join(ROOT, 'web-dist');
const FIXTURE = path.join(ROOT, '.fixtures', 'fixture.pdf');
const VIEWPORTS = [
  { label: '320', width: 320, height: 640 },
  { label: '1280', width: 1280, height: 800 },
];
const TAB_STEPS = 160;
const WIDE_TEXT_MIN = 24;
const WIDE_BOLD_MIN = 18.66;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── Build the browser edition if it is missing ─────────────────────────── */
if (!fs.existsSync(path.join(WEB_ROOT, 'index.html'))) {
  console.log('SETUP web-dist missing — running scripts/build-web.mjs');
  const build = spawnSync(process.execPath, ['scripts/build-web.mjs'], { cwd: ROOT, encoding: 'utf8' });
  if (build.status !== 0) {
    console.error(build.stderr || build.stdout || 'build-web failed');
    console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
    process.exit(1);
  }
}
if (!fs.existsSync(FIXTURE)) {
  console.error('fixture missing: ' + FIXTURE + ' (run node scripts/ensure-fixture.mjs)');
  console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
  process.exit(1);
}

/* ── Static server for web-dist (same pattern as scripts/web-workspace-test.mjs) ─ */
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.bcmap': 'application/octet-stream',
};
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(WEB_ROOT, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(WEB_ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const webPort = server.address().port;

/* ── Chrome ─────────────────────────────────────────────────────────────── */
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipdf-web-a11y-'));
const profile = path.join(temp, 'profile');
let chrome = null;
try {
  chrome = launchChromium(chromePath(), [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings',
    '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', '--remote-allow-origins=*',
    `--user-data-dir=${profile}`, '--window-size=1280,800', 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
} catch (error) {
  console.error('WEB_A11Y_FAIL Chrome not found: ' + error.message);
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
  console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
  process.exit(1);
}
chrome.stdout.on('data', () => {});
chrome.stderr.on('data', () => {});

let devtools;
try {
  devtools = await waitForDevTools(profile, chrome);
} catch (error) {
  console.error('WEB_A11Y_FAIL ' + error.message);
  chrome.kill('SIGTERM');
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
  console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
  process.exit(1);
}

let target = null;
const targetDeadline = Date.now() + 30000;
while (!target && Date.now() < targetDeadline) {
  try {
    const response = await fetch(`http://127.0.0.1:${devtools.port}/json/list`);
    target = (await response.json()).find((item) => item.type === 'page') || null;
  } catch { /* browser not ready yet */ }
  if (!target) await sleep(120);
}
if (!target) {
  console.error('WEB_A11Y_FAIL no renderer target');
  chrome.kill('SIGTERM');
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
  console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let mid = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  let message;
  try { message = JSON.parse(String(event.data)); } catch { return; }
  if (message.id != null && pending.has(message.id)) {
    const record = pending.get(message.id);
    pending.delete(message.id);
    message.error ? record.reject(new Error(message.error.message)) : record.resolve(message.result);
  }
});
await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++mid;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout ' + method)); }, 30000);
  pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

const ev = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result && result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text + ' ' + ((result.exceptionDetails.exception || {}).description || ''));
  }
  return result && result.result ? result.result.value : null;
};
const evJson = async (expression) => {
  const raw = await ev('JSON.stringify(' + expression + ')');
  return raw === null || raw === undefined ? null : JSON.parse(raw);
};

const viewport = async (width, height) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(520);
};

const pressTab = async () => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
  await sleep(45);
};
const pressEscape = async () => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await sleep(120);
};

/* ── Page-side measurement library ─────────────────────────────────────────
 * The colour math is the one scripts/ux-audit.mjs uses (same parse / bgOf /
 * lum / ratio), extended with gradient stops and element opacity so the
 * numbers are not optimistic.
 * ─────────────────────────────────────────────────────────────────────────── */
const LIB = `
(function(){
  function parse(s){
    s = String(s || '').trim();
    if (!s || s === 'transparent') return [0,0,0,0];
    var inner, p;
    if (s.indexOf('rgb(') === 0 || s.indexOf('rgba(') === 0) {
      inner = s.slice(s.indexOf('(') + 1, -1);
      p = inner.split(',').map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    if (s.indexOf('color(srgb') === 0) {
      inner = s.slice(s.indexOf('srgb') + 4, -1).trim();
      p = inner.split(/[\\s\\/]+/).filter(Boolean).map(Number);
      return [p[0]*255, p[1]*255, p[2]*255, p.length > 3 ? p[3] : 1];
    }
    if (s.charAt(0) === '#') {
      var h = s.slice(1);
      if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
      return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16), 1];
    }
    return null;
  }
  function bgOf(el){
    var layers = [], n = el;
    while (n) {
      var c = parse(getComputedStyle(n).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      if (c && c[3] >= 1) break;
      n = n.parentElement;
    }
    var out = [255,255,255];
    for (var i = layers.length - 1; i >= 0; i--) {
      var c = layers[i], a = c[3];
      out = [c[0]*a + out[0]*(1-a), c[1]*a + out[1]*(1-a), c[2]*a + out[2]*(1-a)];
    }
    return out;
  }
  function lum(c){
    var v = c.map(function(x){ x = x/255; return x <= 0.03928 ? x/12.92 : Math.pow((x+0.055)/1.055, 2.4); });
    return 0.2126*v[0] + 0.7152*v[1] + 0.0722*v[2];
  }
  function ratio(a,b){ var l1 = lum(a), l2 = lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); }
  function visible(el){
    var c = getComputedStyle(el), r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > 0;
  }
  function name(el){
    var cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\\s+/).slice(0,2).join('.');
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '');
  }
  function gradientStops(el){
    var n = el;
    while (n && n.nodeType === 1) {
      var img = getComputedStyle(n).backgroundImage;
      if (img && img !== 'none' && img.indexOf('gradient') >= 0) {
        var colors = img.match(/rgba?\\([^)]+\\)/g) || [];
        var stops = colors.map(parse).filter(function(c){ return c && c[3] > 0; });
        if (stops.length) return stops.map(function(c){ return [c[0], c[1], c[2]]; });
      }
      n = n.parentElement;
    }
    return null;
  }
  function ownOpacity(el){
    var o = 1, n = el;
    while (n && n.nodeType === 1) {
      var v = Number(getComputedStyle(n).opacity);
      if (isFinite(v) && v < 1) o *= v;
      n = n.parentElement;
    }
    return o;
  }
  function isStateful(el){
    if (el.matches(':checked, :disabled, [aria-selected="true"], [aria-pressed="true"], [aria-expanded="true"], .active, .sel, .on, .is-active')) return true;
    return false;
  }
  function regionOf(el){
    if (el.closest('#ribbon')) return 'ribbon';
    if (el.closest('#modeTabs')) return 'mode-tabs';
    if (el.closest('#canvasWrap')) return 'document';
    if (el.closest('#statusbar')) return 'status-bar';
    if (el.closest('#sidebar')) return 'sidebar';
    if (el.closest('#rail')) return 'rail';
    if (el.closest('#titlebar')) return 'title-bar';
    if (el.closest('.menubar')) return 'mode-strip';
    if (el.closest('.palette')) return 'palette';
    if (el.closest('.modal-backdrop')) return 'dialog';
    if (el.closest('#overlayRoot')) return 'overlay';
    if (el.closest('#toastRoot')) return 'toast';
    return 'other';
  }
  var WIDGET = '[role="toolbar"],[role="dialog"],[role="menu"],[role="listbox"],.modal-backdrop,.palette,.ctx-menu,.popover,.findbar,.zoom-pill,.tool-pair,.ribbon-group,#ribbon,#modeTabs,#quickPinned';
  function containerOf(el){
    var w = el.closest ? el.closest(WIDGET) : null;
    return w ? name(w) : null;
  }
  function occluders(exclude){
    var out = [];
    var all = document.querySelectorAll('body *');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === exclude || (exclude && exclude.contains && exclude.contains(el))) continue;
      if (exclude && el.contains && el.contains(exclude)) continue;
      var c = getComputedStyle(el);
      if (c.position !== 'fixed' && c.position !== 'sticky') continue;
      if (!visible(el)) continue;
      var bg = parse(c.backgroundColor);
      var grad = gradientStops(el);
      var opaque = (bg && bg[3] >= 0.6) || (grad && grad.length);
      if (!opaque) continue;
      var r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      out.push({ sel: name(el), rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, z: c.zIndex });
    }
    return out;
  }
  function focusInfo(){
    var a = document.activeElement;
    if (!a || a === document.body || a === document.documentElement) return { body: true };
    var c = getComputedStyle(a);
    var r = a.getBoundingClientRect();
    var occ = [];
    var covered = 0;
    occluders(a).forEach(function(b){
      var ox = Math.min(r.right, b.rect.right) - Math.max(r.left, b.rect.left);
      var oy = Math.min(r.bottom, b.rect.bottom) - Math.max(r.top, b.rect.top);
      if (ox > 1 && oy > 1) { occ.push({ sel: b.sel, ox: Math.round(ox), oy: Math.round(oy) }); covered += ox * oy; }
    });
    var area = Math.max(0, r.width) * Math.max(0, r.height);
    var coveredFraction = area > 0 ? Math.min(1, covered / area) : 0;
    var visW = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    var visH = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    var visibleFraction = area > 0 ? Math.max(0, visW * visH / area) : 0;
    var ow = parseFloat(c.outlineWidth) || 0;
    var outlineVisible = c.outlineStyle !== 'none' && ow >= 1 && parse(c.outlineColor)[3] > 0.05;
    var shadow = c.boxShadow && c.boxShadow !== 'none' ? c.boxShadow : null;
    var shadowVisible = false;
    if (shadow) {
      var m = shadow.match(/rgba?\\([^)]+\\)/g) || [];
      for (var i = 0; i < m.length; i++) { if (parse(m[i])[3] > 0.05) { shadowVisible = true; break; } }
    }
    var bg = bgOf(a.parentElement || a);
    var ring = parse(c.outlineColor);
    var ringRatio = ring && ring[3] > 0.05 ? ratio(ring.slice(0,3), bg) : null;
    return {
      sel: name(a), id: a.id || '', tag: a.tagName.toLowerCase(),
      region: regionOf(a), container: containerOf(a),
      focusVisible: a.matches(':focus-visible'),
      outline: c.outlineWidth + ' ' + c.outlineStyle + ' ' + c.outlineColor,
      outlineWidth: ow, outlineStyle: c.outlineStyle, outlineColor: c.outlineColor,
      outlineOffset: c.outlineOffset, boxShadow: shadow,
      indicator: outlineVisible || shadowVisible,
      indicatorKind: outlineVisible ? 'outline' : (shadowVisible ? 'box-shadow' : 'none'),
      ringRatio: ringRatio === null ? null : +ringRatio.toFixed(2),
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      inViewport: visibleFraction >= 1,
      visibleFraction: +visibleFraction.toFixed(3),
      coveredFraction: +coveredFraction.toFixed(3),
      obscuredBy: occ,
      label: (a.getAttribute('aria-label') || a.title || (a.textContent || '').trim() || '').trim().slice(0, 40)
    };
  }
  window.__a11y = {
    meta: function(){
      var de = document.documentElement;
      return {
        viewport: [innerWidth, innerHeight],
        theme: document.documentElement.dataset.theme || '',
        booted: !!window.__aipdfBooted,
        ribbonButtons: document.querySelectorAll('#ribbon button').length,
        modeTabs: document.querySelectorAll('#modeTabs .mode-tab').length,
        paletteTrigger: !!document.getElementById('btnPalette'),
        pages: document.querySelectorAll('#pages .page').length,
        docScrollW: de.scrollWidth, docClientW: de.clientWidth,
        docScrollH: de.scrollHeight, docClientH: de.clientHeight,
        bodyScrollW: document.body.scrollWidth, bodyClientW: document.body.clientWidth
      };
    },
    reflow: function(){
      var de = document.documentElement;
      var vw = de.clientWidth;
      var inScroller = 0;
      var offenders = [];
      var all = document.body.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (!visible(el)) continue;
        var r = el.getBoundingClientRect();
        if (r.width < 1) continue;
        if (r.right <= vw + 1 && r.left >= -1) continue;
        var scroller = null, clipper = null, n = el.parentElement;
        while (n && n !== document.body) {
          var nc = getComputedStyle(n);
          if (!scroller && (nc.overflowX === 'auto' || nc.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 1) scroller = n;
          if (!clipper && (nc.overflowX === 'hidden' || nc.overflowX === 'clip')) clipper = n;
          n = n.parentElement;
        }
        if (scroller) { inScroller++; continue; }
        offenders.push({
          el: el, sel: name(el), left: Math.round(r.left), right: Math.round(r.right),
          width: Math.round(r.width), overflowX: getComputedStyle(el).overflowX,
          clippedBy: clipper ? name(clipper) : null
        });
      }
      // Report only the outermost element of each overflow chain (the button,
      // not the svg and the path inside it).
      var overflow = [];
      for (var k = 0; k < offenders.length; k++) {
        var o = offenders[k], p = o.el.parentElement, nested = false;
        while (p && p !== document.body) {
          var parentIsOffender = false;
          for (var q = 0; q < offenders.length; q++) { if (offenders[q].el === p) { parentIsOffender = true; break; } }
          if (parentIsOffender) { nested = true; break; }
          p = p.parentElement;
        }
        if (!nested) {
          overflow.push({ sel: o.sel, left: o.left, right: o.right, width: o.width, overflowX: o.overflowX, clippedBy: o.clippedBy });
        }
      }
      var twoAxis = [];
      var scrollers = document.querySelectorAll('body *');
      for (var j = 0; j < scrollers.length; j++) {
        var s = scrollers[j];
        if (!visible(s)) continue;
        var sc = getComputedStyle(s);
        var sx = sc.overflowX, sy = sc.overflowY;
        var canX = (sx === 'auto' || sx === 'scroll') && s.scrollWidth > s.clientWidth + 1;
        var canY = (sy === 'auto' || sy === 'scroll') && s.scrollHeight > s.clientHeight + 1;
        if (canX && canY) {
          twoAxis.push({ sel: name(s), scrollW: s.scrollWidth, clientW: s.clientWidth, scrollH: s.scrollHeight, clientH: s.clientHeight });
        }
      }
      return {
        viewportW: vw, viewportH: de.clientHeight,
        docScrollW: de.scrollWidth, docClientW: de.clientWidth,
        docScrollH: de.scrollHeight, docClientH: de.clientHeight,
        bodyScrollW: document.body.scrollWidth, bodyClientW: document.body.clientWidth,
        horizontalPageScroll: de.scrollWidth > de.clientWidth + 1,
        verticalPageScroll: de.scrollHeight > de.clientHeight + 1,
        overflowingElements: overflow,
        clippedByScroller: inScroller,
        twoAxisScrollers: twoAxis
      };
    },
    contrast: function(){
      var rows = [], skipped = 0;
      var all = document.body.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (!visible(el)) continue;
        if (el.closest('.page, .pages, canvas, svg, .textLayer, .annLayer, .editable-text-block, .ocr-box')) continue;
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'TITLE' || el.tagName === 'HEAD') continue;
        var text = '';
        for (var t = 0; t < el.childNodes.length; t++) {
          var node = el.childNodes[t];
          if (node.nodeType === 3) text += node.nodeValue;
        }
        text = text.replace(/\\s+/g, ' ').trim();
        if (!text) continue;
        var c = getComputedStyle(el);
        var fg = parse(c.color);
        if (!fg) { skipped++; continue; }
        var alpha = fg[3] * ownOpacity(el);
        var stops = gradientStops(el);
        var bgs = stops || [bgOf(el)];
        var size = parseFloat(c.fontSize), weight = parseInt(c.fontWeight, 10) || 400;
        var need = (size >= ${WIDE_TEXT_MIN} || (size >= ${WIDE_BOLD_MIN} && weight >= 700)) ? 3 : 4.5;
        var worst = 99, worstBg = null;
        for (var b = 0; b < bgs.length; b++) {
          var back = bgs[b];
          var comp = [fg[0]*alpha + back[0]*(1-alpha), fg[1]*alpha + back[1]*(1-alpha), fg[2]*alpha + back[2]*(1-alpha)];
          var r = ratio(comp.slice(0,3), back);
          if (r < worst) { worst = r; worstBg = back; }
        }
        rows.push({
          sel: name(el), text: text.slice(0, 48), size: size, weight: weight,
          ratio: +worst.toFixed(2), need: need, color: c.color,
          bg: 'rgb(' + Math.round(worstBg[0]) + ',' + Math.round(worstBg[1]) + ',' + Math.round(worstBg[2]) + ')',
          gradient: !!stops
        });
      }
      var fails = rows.filter(function(r){ return r.ratio < r.need; });
      return { total: rows.length, failCount: fails.length, skipped: skipped, failures: fails.slice(0, 60) };
    },
    nonText: function(){
      var sels = 'button, [role="button"], input, select, textarea, .tab, .mode-tab, .rail-btn, .qbtn, .icon-btn, .tbtn, .ruler-chip, .st-local, .st-theme';
      var measured = 0, unmeasured = 0, fails = [];
      function worst(fg, bgs){
        var w = 99;
        for (var i = 0; i < bgs.length; i++) { var r = ratio(fg, bgs[i]); if (r < w) w = r; }
        return w;
      }
      var els = document.querySelectorAll(sels);
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (!visible(el)) continue;
        if (el.closest('.page, .pages, canvas, svg')) continue;
        var c = getComputedStyle(el);
        var parent = el.parentElement || el;
        var stops = gradientStops(parent);
        var bgs = stops || [bgOf(parent)];
        var border = parse(c.borderTopColor);
        var bw = parseFloat(c.borderTopWidth) || 0;
        var fill = parse(c.backgroundColor);
        var borderRatio = null, fillRatio = null;
        if (border && border[3] > 0.05 && bw >= 1) borderRatio = worst(border.slice(0, 3), bgs);
        if (fill && fill[3] >= 0.6) fillRatio = worst(fill.slice(0, 3), bgs);
        var kind = null, value = null, color = null;
        if (isStateful(el)) {
          // The state itself must be perceivable: either the drawn border or the
          // fill may carry it, so the stronger of the two decides.
          if (borderRatio === null && fillRatio === null) { unmeasured++; continue; }
          if (fillRatio !== null && (borderRatio === null || fillRatio >= borderRatio)) { kind = 'state-fill'; value = fillRatio; color = c.backgroundColor; }
          else { kind = 'state-border'; value = borderRatio; color = c.borderTopColor; }
        } else {
          // A control with a drawn boundary needs that boundary to be
          // perceivable; a control without one is identified by its icon/label
          // and is not measured here.
          if (borderRatio === null) { unmeasured++; continue; }
          kind = 'border';
          value = borderRatio;
          color = c.borderTopColor;
        }
        measured++;
        if (value < 3) {
          fails.push({
            sel: name(el), kind: kind, ratio: +value.toFixed(2),
            borderRatio: borderRatio === null ? null : +borderRatio.toFixed(2),
            fillRatio: fillRatio === null ? null : +fillRatio.toFixed(2),
            color: color,
            bg: 'rgb(' + Math.round(bgs[0][0]) + ',' + Math.round(bgs[0][1]) + ',' + Math.round(bgs[0][2]) + ')',
            borderWidth: bw
          });
        }
      }
      return { measured: measured, unmeasured: unmeasured, failCount: fails.length, failures: fails.slice(0, 60) };
    },
    focusables: function(){
      var sel = 'a[href], button, input, select, textarea, [tabindex]';
      var out = [];
      var els = document.querySelectorAll(sel);
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (el.disabled) continue;
        var ti = el.getAttribute('tabindex');
        if (ti !== null && Number(ti) < 0) continue;
        if (!visible(el)) continue;
        var r = el.getBoundingClientRect();
        out.push({ sel: name(el), id: el.id || '', tag: el.tagName.toLowerCase(), region: regionOf(el), container: containerOf(el), tabindex: ti, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] });
      }
      return out;
    },
    focusInfo: focusInfo,
    palette: function(){
      var open = document.querySelectorAll('.palette').length;
      var input = document.querySelector('.palette input');
      var active = document.activeElement;
      return {
        open: open,
        inputFocused: !!(input && active === input),
        activeSel: active && active !== document.body ? name(active) : 'body'
      };
    }
  };
  return true;
})()
`;

/* ── Boot the web edition ────────────────────────────────────────────────── */
try {
  await send('Page.navigate', { url: `http://127.0.0.1:${webPort}/` });
  for (let i = 0; i < 200; i++) {
    if (await ev('!!window.__aipdfBooted')) break;
    await sleep(150);
  }
  if (!await ev('!!window.__aipdfBooted')) throw new Error('web app did not boot (window.__aipdfBooted never set)');

  // Open the fixture so the ribbon, the mode tabs and the document canvas all
  // carry real content — same pattern as scripts/web-workspace-test.mjs.
  const fixtureBase64 = fs.readFileSync(FIXTURE).toString('base64');
  const opened = await ev(`(async () => {
    try {
      await window.api.storeSet('settings', { webWorkspace: true });
      const bytes = Uint8Array.from(atob(${JSON.stringify(fixtureBase64)}), function (c) { return c.charCodeAt(0); });
      const file = new File([bytes], 'fixture.pdf', { type: 'application/pdf' });
      const path = window.api.pathForFile(file);
      await window.api.grantDroppedFile(path);
      await window.__aipdfOpenPath(path);
      return true;
    } catch (err) { return String(err); }
  })()`);
  if (opened !== true) console.log('SETUP fixture open failed: ' + opened);
  for (let i = 0; i < 200; i++) {
    if (await ev("document.querySelectorAll('#pages .page').length > 0")) break;
    await sleep(150);
  }
  await sleep(800);
  await ev(LIB);
  console.log('BOOT ' + JSON.stringify(await evJson('window.__a11y.meta()')));
} catch (error) {
  console.error('WEB_A11Y_FAIL ' + error.message);
  await send('Browser.close').catch(() => {});
  try { ws.close(); } catch { /* already closed */ }
  chrome.kill('SIGTERM');
  await waitForExit(chrome, 3000);
  server.close();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  console.error('WEB_A11Y_RESULT pass=0 fail=1 nottested=6');
  process.exit(1);
}

/* ── Measurements ────────────────────────────────────────────────────────── */
async function tabWalk(steps) {
  await ev('(function(){ var a = document.activeElement; if (a && a !== document.body) a.blur(); return true; })()');
  const sequence = [];
  for (let i = 0; i < steps; i++) {
    await pressTab();
    const info = await evJson('window.__a11y.focusInfo()');
    if (!info || info.body) { sequence.push({ index: i, body: true }); break; }
    info.index = i;
    sequence.push(info);
  }
  return sequence;
}

async function paletteTrapTest() {
  const opened = await ev("(function(){ var b = document.getElementById('btnPalette'); if (!b) return false; b.click(); return true; })()");
  if (!opened) return { tested: false, reason: 'no #btnPalette trigger in the web build' };
  await sleep(220);
  const afterOpen = await evJson('window.__a11y.palette()');
  const steps = [];
  for (let i = 0; i < 3; i++) {
    await pressTab();
    steps.push(await evJson('window.__a11y.focusInfo()'));
  }
  await pressEscape();
  await sleep(160);
  const afterEscape = await evJson('window.__a11y.palette()');
  return {
    tested: true,
    openedWithInputFocus: afterOpen.inputFocused,
    tabStops: steps.map((s) => (s && !s.body ? s.sel : 'body')),
    closedByEscape: afterEscape.open === 0,
    activeAfterEscape: afterEscape.activeSel
  };
}

const viewports = {};
for (const vp of VIEWPORTS) {
  await viewport(vp.width, vp.height);
  const meta = await evJson('window.__a11y.meta()');
  const reflow = await evJson('window.__a11y.reflow()');
  const contrast = await evJson('window.__a11y.contrast()');
  const nonText = await evJson('window.__a11y.nonText()');
  const focusables = await evJson('window.__a11y.focusables()');
  const walk = await tabWalk(TAB_STEPS);
  const palette = await paletteTrapTest();
  await ev("(function(){ var p = document.querySelector('.palette'); if (p) p.remove(); return true; })()");
  viewports[vp.label] = { meta, reflow, contrast, nonText, focusables, walk, palette };
  console.log(`VIEWPORT ${vp.label} ` + JSON.stringify({
    docScrollW: reflow.docScrollW, docClientW: reflow.docClientW,
    docScrollH: reflow.docScrollH, docClientH: reflow.docClientH,
    overflowing: reflow.overflowingElements.length,
    twoAxis: reflow.twoAxisScrollers.length,
    textTotal: contrast.total, textFails: contrast.failCount,
    nonTextMeasured: nonText.measured, nonTextFails: nonText.failCount,
    focusables: focusables.length, tabSteps: walk.length,
    indicatorMissing: walk.filter((s) => s && !s.body && !s.indicator).length,
    indicatorClipped: walk.filter((s) => s && !s.body && s.visibleFraction < 1).length,
    obscured: walk.filter((s) => s && !s.body && s.obscuredBy.length).length
  }));
}

/* ── Criteria ────────────────────────────────────────────────────────────── */
const criteria = [];
const failures = [];
function addCriterion(id, name, result, viewportLabel, evidence, detail) {
  const entry = { id, name, result, viewport: viewportLabel, evidence, detail: detail || null };
  criteria.push(entry);
  console.log(`CRITERION ${id} ${result.toUpperCase()} [${viewportLabel}] ${typeof evidence === 'string' ? evidence : JSON.stringify(evidence)}`);
  return entry;
}

const narrow = viewports['320'];
const wide = viewports['1280'];

/* 1.4.10 Reflow */
{
  const r = narrow.reflow;
  const pageOverflow = r.horizontalPageScroll;
  const twoAxis = r.twoAxisScrollers;
  const offenders = r.overflowingElements;
  const clippedStops = narrow.walk.filter((s) => s && !s.body && s.visibleFraction < 1);
  const fail = pageOverflow || offenders.length > 0 || twoAxis.length > 0;
  const evidence = {
    viewport: '320x640',
    docScrollW: r.docScrollW, docClientW: r.docClientW,
    docScrollH: r.docScrollH, docClientH: r.docClientH,
    horizontalPageScroll: pageOverflow,
    verticalPageScroll: r.verticalPageScroll,
    elementsOverflowingViewport: offenders.length,
    clippedFocusStops: clippedStops.length,
    twoAxisScrollers: twoAxis.map((s) => s.sel + ' (' + s.scrollW + '>' + s.clientW + ' x ' + s.scrollH + '>' + s.clientH + ')'),
    comparison1280: {
      docScrollW: wide.reflow.docScrollW, docClientW: wide.reflow.docClientW,
      elementsOverflowingViewport: wide.reflow.overflowingElements.length,
      twoAxisScrollers: wide.reflow.twoAxisScrollers.map((s) => s.sel)
    }
  };
  addCriterion('1.4.10', 'Reflow', fail ? 'fail' : 'pass', '320', evidence);
  if (pageOverflow) failures.push({ criterion: '1.4.10', element: 'document.documentElement', measured: `scrollWidth ${r.docScrollW} > clientWidth ${r.docClientW}`, blocking: true });
  for (const s of twoAxis) failures.push({ criterion: '1.4.10', element: s.sel, measured: `scrollWidth ${s.scrollW} > clientWidth ${s.clientW} and scrollHeight ${s.scrollH} > clientHeight ${s.clientH}`, blocking: true });
  for (const o of offenders.slice(0, 12)) {
    failures.push({ criterion: '1.4.10', element: o.sel, measured: `right edge ${o.right}px > viewport ${r.viewportW}px (overflow-x: ${o.overflowX}${o.clippedBy ? ', clipped by ' + o.clippedBy : ', not scrollable'})`, blocking: true });
  }
  for (const s of clippedStops.slice(0, 12)) {
    failures.push({ criterion: '1.4.10', element: s.sel, measured: `focus rect ${JSON.stringify(s.rect)} — only ${Math.round(s.visibleFraction * 100)}% inside the ${narrow.meta.viewport.join('x')} viewport`, blocking: true });
  }
}

/* 1.4.3 Contrast (minimum) */
{
  const c = narrow.contrast;
  const cWide = wide.contrast;
  const evidence = {
    viewport: '320x640',
    textNodesMeasured: c.total,
    failures: c.failCount,
    comparison1280: { textNodesMeasured: cWide.total, failures: cWide.failCount }
  };
  addCriterion('1.4.3', 'Contrast (Minimum)', c.failCount ? 'fail' : 'pass', '320', evidence);
  for (const f of c.failures) {
    failures.push({ criterion: '1.4.3', element: f.sel + ' "' + f.text + '"', measured: `${f.ratio}:1 (needs ${f.need}:1, ${f.size}px/${f.weight}, ${f.color} on ${f.bg})`, blocking: false });
  }
}

/* 1.4.11 Non-text contrast */
{
  const n = narrow.nonText;
  const nWide = wide.nonText;
  const evidence = {
    viewport: '320x640',
    boundariesMeasured: n.measured,
    belowThreeToOne: n.failCount,
    withoutAMeasurableBoundary: n.unmeasured,
    comparison1280: { boundariesMeasured: nWide.measured, belowThreeToOne: nWide.failCount }
  };
  addCriterion('1.4.11', 'Non-text Contrast', n.failCount ? 'fail' : 'pass', '320', evidence);
  for (const f of n.failures) {
    failures.push({ criterion: '1.4.11', element: f.sel, measured: `${f.kind} ${f.ratio}:1 (needs 3:1, ${f.color} on ${f.bg}; border ${f.borderRatio === null ? 'none' : f.borderRatio + ':1'}, fill ${f.fillRatio === null ? 'none' : f.fillRatio + ':1'})`, blocking: false });
  }
}

/* 2.1.1 Keyboard */
{
  const walk = narrow.walk;
  const reached = { ribbon: -1, 'mode-tabs': -1, document: -1, 'palette-trigger': -1 };
  const reachedBy = { ribbon: null, 'mode-tabs': null, document: null, 'palette-trigger': null };
  walk.forEach((s, i) => {
    if (!s || s.body) return;
    if (reached[s.region] === -1) { reached[s.region] = i; reachedBy[s.region] = s.sel; }
    if (s.id === 'btnPalette' && reached['palette-trigger'] === -1) { reached['palette-trigger'] = i; reachedBy['palette-trigger'] = s.sel; }
  });
  const missing = Object.keys(reached).filter((k) => reached[k] === -1);
  const evidence = {
    viewport: '320x640',
    tabStops: walk.filter((s) => s && !s.body).length,
    firstStopIn: reached,
    firstStopSelector: reachedBy,
    missing,
    focusableElementsInDom: narrow.focusables.length,
    comparison1280: { tabStops: wide.walk.filter((s) => s && !s.body).length }
  };
  addCriterion('2.1.1', 'Keyboard', missing.length ? 'fail' : 'pass', '320', evidence);
  for (const key of missing) {
    failures.push({ criterion: '2.1.1', element: key === 'palette-trigger' ? '#btnPalette' : '.' + key, measured: 'not reached in ' + walk.length + ' Tab presses', blocking: true });
  }
}

/* 2.1.2 No keyboard trap */
{
  const last = narrow.focusables.length ? narrow.focusables[narrow.focusables.length - 1] : null;
  let trap = null;
  let escape = null;
  if (!last) {
    trap = 'no focusable element found';
  } else {
    await ev("(function(){ var a = document.activeElement; if (a && a !== document.body) a.blur(); return true; })()");
    const focusLast = await ev(`(function(){
      var sel = ${JSON.stringify(last.sel)};
      var all = document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]');
      var target = null;
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.disabled) continue;
        var ti = el.getAttribute('tabindex');
        if (ti !== null && Number(ti) < 0) continue;
        var r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        target = el;
      }
      if (!target) return null;
      target.focus();
      return target.id || target.className || target.tagName;
    })()`);
    await sleep(80);
    const before = await evJson('window.__a11y.focusInfo()');
    await pressTab();
    await sleep(80);
    const after = await evJson('window.__a11y.focusInfo()');
    const stayed = !after || after.body ? false : (after.sel === before.sel || (after.container && before.container && after.container === before.container));
    if (stayed) trap = `focus stayed in ${after.container || after.sel} after Tab`;
    escape = after && !after.body ? after.sel : 'body (focus left the page)';
  }
  const palette = narrow.palette;
  const paletteTrapped = palette.tested && !palette.closedByEscape;
  const evidence = {
    viewport: '320x640',
    lastFocusable: last ? last.sel : null,
    focusAfterTabFromLast: escape,
    focusLeftWidget: !trap,
    paletteTested: palette.tested,
    paletteInputFocusedOnOpen: palette.openedWithInputFocus,
    paletteTabStops: palette.tabStops,
    paletteClosedByEscape: palette.closedByEscape,
    comparison1280: { paletteClosedByEscape: wide.palette.closedByEscape }
  };
  addCriterion('2.1.2', 'No Keyboard Trap', (trap || paletteTrapped) ? 'fail' : 'pass', '320', evidence);
  if (trap) failures.push({ criterion: '2.1.2', element: last ? last.sel : 'unknown', measured: trap, blocking: true });
  if (paletteTrapped) failures.push({ criterion: '2.1.2', element: '.palette', measured: 'Escape did not close the command palette', blocking: true });
}

/* 2.4.7 Focus visible */
{
  const steps = narrow.walk.filter((s) => s && !s.body);
  const missing = steps.filter((s) => !s.indicator);
  const invisible = steps.filter((s) => s.visibleFraction === 0);
  const clipped = steps.filter((s) => s.visibleFraction > 0 && s.visibleFraction < 1);
  const notFocusVisible = steps.filter((s) => !s.focusVisible);
  const evidence = {
    viewport: '320x640',
    focusStopsMeasured: steps.length,
    withVisibleIndicator: steps.length - missing.length,
    withoutVisibleIndicator: missing.length,
    indicatorNotOnScreen: invisible.length,
    indicatorPartiallyClipped: clipped.length,
    focusVisibleMatches: steps.length - notFocusVisible.length,
    indicatorKinds: steps.reduce((acc, s) => { acc[s.indicatorKind] = (acc[s.indicatorKind] || 0) + 1; return acc; }, {}),
    comparison1280: {
      focusStopsMeasured: wide.walk.filter((s) => s && !s.body).length,
      withoutVisibleIndicator: wide.walk.filter((s) => s && !s.body && !s.indicator).length,
      indicatorPartiallyClipped: wide.walk.filter((s) => s && !s.body && s.visibleFraction < 1).length
    }
  };
  addCriterion('2.4.7', 'Focus Visible', (missing.length || invisible.length) ? 'fail' : 'pass', '320', evidence);
  for (const s of missing.slice(0, 20)) {
    failures.push({ criterion: '2.4.7', element: s.sel, measured: `outline "${s.outline}", box-shadow "${s.boxShadow || 'none'}", :focus-visible=${s.focusVisible}`, blocking: true });
  }
  for (const s of invisible.slice(0, 20)) {
    failures.push({ criterion: '2.4.7', element: s.sel, measured: `focus rect ${JSON.stringify(s.rect)} is entirely outside the ${narrow.meta.viewport.join('x')} viewport`, blocking: true });
  }
}

/* 2.4.11 Focus not obscured */
{
  const steps = narrow.walk.filter((s) => s && !s.body);
  const obscured = steps.filter((s) => s.obscuredBy.length);
  const fullyHidden = steps.filter((s) => s.coveredFraction >= 1);
  const evidence = {
    viewport: '320x640',
    focusStopsMeasured: steps.length,
    obscuredByStickyBar: obscured.length,
    entirelyHidden: fullyHidden.length,
    maxCoveredFraction: steps.reduce((m, s) => Math.max(m, s.coveredFraction), 0),
    rule: 'fail when an author-created sticky/fixed layer overlaps the focused element at all (project acceptance wording); WCAG 2.4.11 Minimum literally requires only that the element is not entirely hidden',
    examples: obscured.slice(0, 5).map((s) => ({ el: s.sel, by: s.obscuredBy.map((o) => o.sel), coveredFraction: s.coveredFraction })),
    comparison1280: {
      focusStopsMeasured: wide.walk.filter((s) => s && !s.body).length,
      obscuredByStickyBar: wide.walk.filter((s) => s && !s.body && s.obscuredBy.length).length,
      entirelyHidden: wide.walk.filter((s) => s && !s.body && s.coveredFraction >= 1).length
    }
  };
  addCriterion('2.4.11', 'Focus Not Obscured (Minimum)', obscured.length ? 'fail' : 'pass', '320', evidence);
  for (const s of obscured.slice(0, 20)) {
    failures.push({ criterion: '2.4.11', element: s.sel, measured: 'covered by ' + s.obscuredBy.map((o) => o.sel + ' (' + o.ox + 'x' + o.oy + 'px, ' + Math.round(s.coveredFraction * 100) + '% of the element)').join(', '), blocking: false });
  }
}

/* ── Attribute failing elements to a source file ─────────────────────────── */
const CSS_FILES = ['app.css', 'premium.css', 'theme-professional.css', 'theme-claude.css']
  .map((file) => path.join(ROOT, 'src', 'renderer', 'css', file))
  .filter((file) => fs.existsSync(file));
const CSS_INDEX = CSS_FILES.map((file) => ({
  file: path.relative(ROOT, file).replace(/\\/g, '/'),
  lines: fs.readFileSync(file, 'utf8').split(/\r?\n/),
}));
function findRule(needle) {
  if (!needle) return null;
  // A rule that names the class on its own, not only inside a :hover/:not()
  // qualifier, is the better pointer to the source of a defect.
  const plain = new RegExp('^' + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|\\{|,|\\)|>|$)');
  for (const entry of CSS_INDEX) {
    for (let i = 0; i < entry.lines.length; i++) {
      const text = entry.lines[i].trim();
      if (text.startsWith('/*') || text.startsWith('*')) continue;
      if (plain.test(text)) return entry.file + ':' + (i + 1);
    }
  }
  for (const entry of CSS_INDEX) {
    for (let i = 0; i < entry.lines.length; i++) {
      const text = entry.lines[i].trim();
      if (text.startsWith('/*') || text.startsWith('*')) continue;
      if (text.startsWith(needle)) return entry.file + ':' + (i + 1);
    }
  }
  for (const entry of CSS_INDEX) {
    for (let i = 0; i < entry.lines.length; i++) {
      const text = entry.lines[i].trim();
      if (text.startsWith('/*') || text.startsWith('*')) continue;
      if (text.includes(needle)) return entry.file + ':' + (i + 1);
    }
  }
  return null;
}
function attribute(selector) {
  const text = String(selector);
  const classes = text.match(/\.[A-Za-z_][\w-]*/g) || [];
  const id = (text.match(/#[A-Za-z_][\w-]*/g) || [])[0] || null;
  const needles = [];
  if (id) needles.push(id);
  if (classes.length > 1) needles.push(classes.join(''));
  for (const cls of classes) needles.push(cls);
  for (const needle of needles) {
    const hit = findRule(needle);
    if (hit) return hit;
  }
  return null;
}
for (const failure of failures) {
  failure.file = failure.element.includes('document.documentElement') ? 'src/renderer/css/app.css' : attribute(failure.element);
}

/* ── Summary ─────────────────────────────────────────────────────────────── */
const pass = criteria.filter((c) => c.result === 'pass').length;
const fail = criteria.filter((c) => c.result === 'fail').length;
const nottested = criteria.filter((c) => c.result === 'nottested').length;
const blocking = failures.filter((f) => f.blocking);

console.log('\n--- failing list ---');
for (const failure of failures) {
  console.log(`FAIL ${failure.criterion} ${failure.element} — ${failure.measured}${failure.file ? ' [' + failure.file + ']' : ''}${failure.blocking ? ' (BLOCKING)' : ''}`);
}
if (!failures.length) console.log('(none)');

console.log('\n--- criteria ---');
for (const criterion of criteria) {
  console.log(`${criterion.result.toUpperCase().padEnd(9)} ${criterion.id.padEnd(7)} ${criterion.name} @${criterion.viewport}`);
}
console.log('\nWEB_A11Y_BLOCKING ' + blocking.length);
console.log(`WEB_A11Y_RESULT pass=${pass} fail=${fail} nottested=${nottested}`);

await send('Browser.close').catch(() => {});
try { ws.close(); } catch { /* already closed */ }
chrome.kill('SIGTERM');
await waitForExit(chrome, 3000);
if (chrome.exitCode == null && chrome.signalCode == null) chrome.kill('SIGKILL');
await waitForExit(chrome, 3000);
server.close();
try {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
} catch {
  // The browser can still hold a lock on its profile for a moment; the
  // throwaway profile lives in the OS temp dir, so a failed clean-up is not
  // an audit failure.
  console.log('NOTE temp profile left behind: ' + temp);
}

process.exit(blocking.length ? 1 : 0);
