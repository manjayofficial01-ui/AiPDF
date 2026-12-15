#!/usr/bin/env node
/**
 * Icon keyline geometry — one visual size for the whole family.
 *
 * Every glyph in `src/renderer/js/icons.js` is authored on a 24×24 grid, but
 * the drawn shapes had bounding boxes from 9×9 to 22×22 units: at the same
 * 20px toolbar size a `cursor` rendered 9px of ink while `crop` rendered 17px,
 * so tool icons looked like different sizes and the gaps between them varied.
 * `svgIcon()` now wraps each path in the per-icon `FIT` transform (scale +
 * translate) so every glyph's ink spans the same 18×18 keyline box, centred on
 * (12,12), with the stroke width divided by the scale so the weight is equal.
 *
 *   node scripts/icon-bounds.mjs            print the FIT table
 *   node scripts/icon-bounds.mjs --check    verify FIT + keyline uniformity
 *
 * Pure geometry (no Electron): parses M/L/H/V/C/S/Q/T/A/Z, samples curves and
 * arcs to 2% steps, and measures the stroke centre-line bounding box.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_PATHS } from '../src/renderer/js/icons.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KEYLINE = 18;

function tokenize(d) {
  const tokens = [];
  let p = 0;
  while (p < d.length) {
    const ch = d[p];
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(ch)) { tokens.push({ cmd: ch }); p++; continue; }
    if (/[\s,]/.test(ch)) { p++; continue; }
    const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(d.slice(p));
    if (!m) throw new Error(`bad path data at ${p}: ${d.slice(p, p + 20)}`);
    tokens.push({ n: parseFloat(m[0]) });
    p += m[0].length;
  }
  return tokens;
}

function cubic(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
}
function quad(p0, p1, p2, t) {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

/* Endpoint → centre parameterisation (SVG spec F.6.5), sampled along the sweep. */
function arcPoints(p0, rx, ry, phiDeg, large, sweep, p1) {
  if (rx === 0 || ry === 0) return [p1];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const sign = large === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = (co * rx * y1p) / ry;
  const cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (p0[0] + p1[0]) / 2;
  const cy = sin * cxp + cos * cyp + (p0[1] + p1[1]) / 2;
  const angle = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    let a = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ux * vy - uy * vx < 0) a = -a;
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dtheta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dtheta > 0) dtheta -= 2 * Math.PI;
  if (sweep && dtheta < 0) dtheta += 2 * Math.PI;
  const pts = [];
  for (let i = 1; i <= 64; i++) {
    const t = theta1 + (dtheta * i) / 64;
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    pts.push([cx + cos * ex - sin * ey, cy + sin * ex + cos * ey]);
  }
  return pts;
}

/** Stroke centre-line bounding box of an SVG path `d`. */
export function iconBBox(d) {
  const tk = tokenize(d);
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = null, prevCubic = null, prevQuad = null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (px, py) => { if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; };
  const nums = (n) => { const a = []; for (let k = 0; k < n; k++) a.push(tk[i++].n); return a; };
  const sample = (fn, p0, p1, p2, p3) => { for (let t = 0; t <= 1.0001; t += 0.02) add(...fn(p0, p1, p2, p3, t)); };
  while (i < tk.length) {
    if (tk[i].cmd) { cmd = tk[i].cmd; i++; }
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') { x = sx; y = sy; prevCubic = prevQuad = null; continue; }
    if (C === 'M') {
      const [a, b] = nums(2);
      x = rel ? x + a : a; y = rel ? y + b : b; sx = x; sy = y; add(x, y);
      cmd = rel ? 'l' : 'L'; prevCubic = prevQuad = null; continue;
    }
    if (C === 'L') { const [a, b] = nums(2); x = rel ? x + a : a; y = rel ? y + b : b; add(x, y); prevCubic = prevQuad = null; continue; }
    if (C === 'H') { const [a] = nums(1); x = rel ? x + a : a; add(x, y); prevCubic = prevQuad = null; continue; }
    if (C === 'V') { const [a] = nums(1); y = rel ? y + a : a; add(x, y); prevCubic = prevQuad = null; continue; }
    if (C === 'C' || C === 'S') {
      let p1, p2, p3;
      if (C === 'C') {
        const [a, b, c, e, f, g] = nums(6);
        p1 = rel ? [x + a, y + b] : [a, b];
        p2 = rel ? [x + c, y + e] : [c, e];
        p3 = rel ? [x + f, y + g] : [f, g];
      } else {
        const [c, e, f, g] = nums(4);
        p2 = rel ? [x + c, y + e] : [c, e];
        p3 = rel ? [x + f, y + g] : [f, g];
        p1 = prevCubic ? [2 * x - prevCubic[0], 2 * y - prevCubic[1]] : [x, y];
      }
      sample(cubic, [x, y], p1, p2, p3);
      prevCubic = p2; x = p3[0]; y = p3[1]; prevQuad = null; continue;
    }
    if (C === 'Q' || C === 'T') {
      let p1, p2;
      if (C === 'Q') {
        const [a, b, c, e] = nums(4);
        p1 = rel ? [x + a, y + b] : [a, b];
        p2 = rel ? [x + c, y + e] : [c, e];
      } else {
        const [a, b] = nums(2);
        p2 = rel ? [x + a, y + b] : [a, b];
        p1 = prevQuad ? [2 * x - prevQuad[0], 2 * y - prevQuad[1]] : [x, y];
      }
      for (let t = 0; t <= 1.0001; t += 0.02) add(...quad([x, y], p1, p2, t));
      prevQuad = p1; x = p2[0]; y = p2[1]; prevCubic = null; continue;
    }
    if (C === 'A') {
      const [rx, ry, rot, large, sweep, a, b] = nums(7);
      const p1 = rel ? [x + a, y + b] : [a, b];
      for (const [px, py] of arcPoints([x, y], rx, ry, rot, large ? 1 : 0, sweep ? 1 : 0, p1)) add(px, py);
      x = p1[0]; y = p1[1]; prevCubic = prevQuad = null; continue;
    }
    throw new Error(`unhandled path command "${cmd}" in ${d}`);
  }
  return { x0: minX, y0: minY, x1: maxX, y1: maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/** [scale, tx, ty] that fits the glyph into the KEYLINE box centred on (12,12). */
export function fitFor(d) {
  const b = iconBBox(d);
  const s = KEYLINE / Math.max(b.w, b.h);
  return [+s.toFixed(4), +(12 - s * b.cx).toFixed(4), +(12 - s * b.cy).toFixed(4)];
}

export function fitTable() {
  return Object.entries(ICON_PATHS)
    .map(([name, d]) => `  ${/^[a-zA-Z_$][\w$]*$/.test(name) ? name : `'${name}'`}: [${fitFor(d).join(', ')}],`)
    .join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--check')) {
    const src = fs.readFileSync(path.join(ROOT, 'src/renderer/js/icons.js'), 'utf8');
    const block = src.slice(src.indexOf('const FIT = {'), src.indexOf('};', src.indexOf('const FIT = {')));
    const bad = [];
    for (const [name, d] of Object.entries(ICON_PATHS)) {
      const want = fitFor(d);
      const m = new RegExp(`\\b${name}: \\[([^\\]]+)\\]`).exec(block);
      if (!m) { bad.push(`${name}: no FIT entry`); continue; }
      const got = m[1].split(',').map(Number);
      if (got.some((v, k) => Math.abs(v - want[k]) > 0.002)) bad.push(`${name}: FIT [${got}] != [${want}]`);
      const b = iconBBox(d);
      const w = b.w * got[0], h = b.h * got[0];
      const cx = b.cx * got[0] + got[1], cy = b.cy * got[0] + got[2];
      if (Math.abs(Math.max(w, h) - KEYLINE) > 0.05) bad.push(`${name}: fitted max-dim ${Math.max(w, h).toFixed(2)} != ${KEYLINE}`);
      if (Math.abs(cx - 12) > 0.05 || Math.abs(cy - 12) > 0.05) bad.push(`${name}: fitted centre (${cx.toFixed(2)}, ${cy.toFixed(2)}) != (12, 12)`);
    }
    if (bad.length) { console.log('ICON_BOUNDS_FAIL\n' + bad.join('\n')); process.exit(1); }
    console.log(`ICON_BOUNDS_PASS ${Object.keys(ICON_PATHS).length} icons fit the ${KEYLINE}×${KEYLINE} keyline, centred on (12,12)`);
  } else {
    console.log(fitTable());
  }
}
