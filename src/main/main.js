const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { start } = require('./server');
const { buildMenu } = require('./menu');
const { buildFontIndex, defaultDirs } = require('./fontindex');
const { sealSettingsFile, openSettingsFile, migrateSettingsFile } = require('./secure-settings');

// Milestone tracing for startup debugging. Off by default so normal launches
// never touch the filesystem; enable with --trace (or --dev).
const TRACE = path.join(__dirname, '..', '..', '.smoke', 'launch-trace.txt');
const t0 = Date.now();
function trace(m) {
  // Self-contained: isDev is declared further down, so don't reference it here.
  if (!(process.argv.includes('--dev') || process.argv.includes('--trace'))) return;
  try {
    fs.mkdirSync(path.dirname(TRACE), { recursive: true });
    fs.appendFileSync(TRACE, `+${Date.now() - t0}ms ${m}\n`);
  } catch { /* ignore */ }
}
trace(`argv=${JSON.stringify(process.argv.slice(1))}`);

let win = null;
let serverInfo = null;
let pendingOpenPath = null;
let allowClose = false;

// Window chrome metrics, shared with the renderer over the `boot` IPC so the
// CSS never has to guess. The stylesheet used to reserve a magic 138px for the
// Windows caption buttons and hardcode a 36px titlebar in a different process;
// if either changed, the caption buttons misaligned against the titlebar row.
const TITLEBAR_OVERLAY_HEIGHT = 36;
const CAPTION_BUTTON_WIDTH = 46;
const CAPTION_BUTTONS = 3;

// Atelier surfaces. These must match --bg-app in the active theme layer
// (src/renderer/css/theme-claude.css) or the window flashes the wrong colour
// between creation and first paint.
const ATELIER = {
  light: { bg: '#f3eddf', symbol: '#3a332b' },
  dark: { bg: '#15120e', symbol: '#ece6dc' },
};

/** Resolve dark/light from the *saved* preference, falling back to the OS. Using
 *  nativeTheme alone flashed the wrong background for anyone whose app theme
 *  disagreed with their system theme. */
function initialDark() {
  const file = loadSettings();
  const s = file && file.settings && typeof file.settings === 'object' ? file.settings : file;
  const theme = (s && s.theme) || 'system';
  return theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors);
}

const isDev = process.argv.includes('--dev');

/** Flags that run a headless assertion pass and then quit instead of
 *  opening the normal editor window. */
const isTestMode = ['--boot-test', '--functional-test', '--edit-test', '--parity-test', '--ocr-test', '--ai-test', '--agent-test'].some((f) => process.argv.includes(f));

/* ── Filesystem grant set ────────────────────────────────────────────────
 *  The fs:read / fs:write bridge must not let a compromised renderer silently
 *  read (say) ~/.ssh or write the Startup folder. Every legitimate path the
 *  renderer ever holds comes from a user gesture the main process can see:
 *  a dialog it showed, a command-line / "open with" path, a recent-list
 *  entry, a real drag & drop, or the font directories this app manages. Each
 *  of those registers a grant; anything else is refused.
 *
 *  Debug sessions (--remote-debugging-port or the headless --*-test flags)
 *  skip enforcement: a CDP client already owns the renderer, and the test
 *  gates stub the native dialogs in-page, so there is nothing left to
 *  defend there and the gates would otherwise fail. */
const FS_ENFORCE = !isTestMode
  && !process.argv.some((a) => a === '--remote-debugging-port' || a.startsWith('--remote-debugging-port='));
const grantedPaths = new Set();
const grantedDirs = new Set();
const normPath = (p) => {
  const r = path.resolve(String(p || ''));
  return process.platform === 'win32' ? r.toLowerCase() : r;
};
function grantPath(p) { if (p) grantedPaths.add(normPath(p)); }
function grantDir(p) { if (p) grantedDirs.add(normPath(p)); }
function pathGranted(p) {
  if (!FS_ENFORCE) return true;
  // Check both the lexical path and its realpath, so symlinked font
  // directories match; a write target may not exist yet, so the realpath
  // probe is best-effort.
  const candidates = [normPath(p)];
  try { candidates.push(normPath(fs.realpathSync.native(String(p)))); } catch { /* not on disk yet */ }
  return candidates.some((n) => {
    if (grantedPaths.has(n)) return true;
    for (const d of grantedDirs) {
      if (n === d || n.startsWith(d + path.sep.toLowerCase())) return true;
    }
    return false;
  });
}

/** Test modes also write their result to .smoke/<name>.json — GUI-subsystem
 *  apps on Windows detach from the console, so stdout alone is unreliable. */
function reportTest(name, payload) {
  try {
    const dir = path.join(app.getAppPath(), '.smoke');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(payload, null, 2));
  } catch { /* best effort */ }
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}
function secureSettingsOptions() {
  return {
    isEncryptionAvailable: () => {
      try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
    },
    encryptString: (value) => safeStorage.encryptString(value),
    decryptString: (value) => safeStorage.decryptString(value),
  };
}
function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    const migrated = migrateSettingsFile(raw, secureSettingsOptions());
    if (JSON.stringify(migrated) !== JSON.stringify(raw)) {
      try { fs.writeFileSync(settingsPath(), JSON.stringify(migrated, null, 2)); } catch { /* ignore */ }
    }
    return openSettingsFile(migrated, secureSettingsOptions());
  } catch {
    return {};
  }
}
function saveSettings(s) {
  try {
    const sealed = sealSettingsFile(s, secureSettingsOptions());
    fs.writeFileSync(settingsPath(), JSON.stringify(sealed, null, 2));
  } catch {
    /* ignore */
  }
}

/** Rebuild the native menu from current settings. The Open Recent submenu is
 *  built by hand because the `recentDocuments` role is macOS-only and renders
 *  inert on Windows, so it has to be refreshed whenever recents change. */
let lastMenuSkin = null;
function rebuildMenu() {
  if (!win) return;
  const s = loadSettings();
  const st = s.settings && typeof s.settings === 'object' ? s.settings : {};
  // View > Colour Theme uses radio items, so the built menu has to know the
  // palette the renderer currently has applied.
  lastMenuSkin = st.skin || 'default';
  Menu.setApplicationMenu(
    buildMenu(
      (action, payload) => {
        if (win) win.webContents.send('menu:action', action, payload);
      },
      { recents: Array.isArray(s.recents) ? s.recents : [], skin: lastMenuSkin }
    )
  );
}

function createWindow(url, show = true) {
  const dark = initialDark();
  const skin = dark ? ATELIER.dark : ATELIER.light;
  // Resolve the icon relative to the app path so it works both in `npm start`
  // (project root) and in the packaged asar. electron-builder does NOT copy
  // assets/ on its own — `build.files` must list assets/icon.ico explicitly, or
  // this path silently misses inside app.asar and the window falls back to the
  // generic Electron icon. scripts/icon-pack-test.mjs guards that.
  const iconPath = path.join(app.getAppPath(), 'assets', 'icon.ico');
  const hasIcon = (() => { try { return require('node:fs').statSync(iconPath).size > 0; } catch { return false; } })();
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: skin.bg,
    show: false,
    frame: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#00000000',
      symbolColor: skin.symbol,
      height: TITLEBAR_OVERLAY_HEIGHT,
    },
    autoHideMenuBar: true,
    ...(hasIcon ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Electron 33 defaults to a sandboxed renderer and the preload only uses
      // contextBridge/ipcRenderer/webUtils (all sandbox-safe), so the flag is
      // simply omitted — a sandboxed preload shrinks the blast radius of any
      // renderer or preload compromise.
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  if (isDev) {
    win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      console.log(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    win.webContents.on('did-fail-load', (_e, code, desc) => console.error('[load failed]', code, desc));
    win.webContents.openDevTools({ mode: 'detach' });
  }

  trace(`createWindow show=${show} url=${url}`);
  win.loadURL(url);
  win.webContents.on('dom-ready', () => trace('dom-ready'));
  win.webContents.on('did-finish-load', () => trace('did-finish-load'));
  win.webContents.on('did-fail-load', (_e, c, d) => trace(`did-fail-load ${c} ${d}`));
  win.on('show', () => trace('window show event'));

  // Reveal the window as soon as it is safe. 'ready-to-show' waits for the
  // compositor's first paint, which never arrives when the GPU process is
  // unstable — the window then stays hidden forever and the app looks like it
  // simply never opened. Treat it as the fast path only, and guarantee the
  // reveal via 'did-finish-load' plus a hard timeout.
  let revealed = false;
  const reveal = () => {
    if (revealed || !show) return;
    if (!win || win.isDestroyed()) return;
    revealed = true;
    trace('reveal');
    // Test modes must still be mapped, or the compositor produces no frames:
    // pdf.js schedules its render chunks on requestAnimationFrame, so a window
    // that is never shown makes every render assertion time out while the test
    // still reports zero errors. showInactive keeps focus with the caller.
    if (isTestMode) win.showInactive();
    else win.show();
  };
  win.once('ready-to-show', () => { trace('ready-to-show'); reveal(); });
  win.webContents.once('did-finish-load', () => setTimeout(reveal, 120));
  setTimeout(reveal, 2500);

  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:willClose');
  });

  win.on('closed', () => {
    win = null;
  });

  // Open external links in the OS browser, never in the app.
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (u.startsWith('http')) shell.openExternal(u);
    return { action: 'deny' };
  });

  // Never let the window (or a crafted PDF link) navigate the app origin
  // elsewhere: the preload bridge would re-execute on whatever origin it
  // landed on. Compare origins, not prefixes — a prefix check on
  // http://127.0.0.1:1234 would admit http://127.0.0.1:12345.
  const appOrigin = new URL(url).origin;
  win.webContents.on('will-navigate', (e, u) => {
    let origin = '';
    try { origin = new URL(u).origin; } catch { /* unparseable — refuse */ }
    if (origin !== appOrigin) e.preventDefault();
  });

  return win;
}

/** Resolve a file path handed to us at launch (CLI arg or "open with"). */
function resolveStartupPath(argv) {
  const candidates = argv.slice(isDev ? 2 : 1);
  for (const c of candidates) {
    if (!c || c.startsWith('--') || c.startsWith('-')) continue;
    const abs = path.resolve(c);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) { grantPath(abs); return abs; }
  }
  return null;
}

async function boot() {
  // Headless test runs get their own userData: they never fight the
  // single-instance lock of a real, open app window, and they don't touch
  // the user's real settings/recents.
  if (isTestMode) {
    app.setPath('userData', path.join(app.getPath('userData'), 'headless-test'));
  }
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    reportTest('boot-test', { error: 'single-instance lock denied (another AiPDF instance is running)' });
    app.quit();
    return;
  }
  app.on('second-instance', (_e, argv) => {
    const p = resolveStartupPath(argv);
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (p) win.webContents.send('app:openPath', p);
    } else {
      pendingOpenPath = p;
    }
  });
  // Software rendering by default. The GPU process on some hosts is unstable:
  // it can die outright (Chromium then aborts the app) or stall the first
  // paint so 'ready-to-show' never fires. pdf.js draws through canvas 2D
  // (CPU) anyway, so this costs nothing and makes startup deterministic.
  // Pass --gpu to opt back into hardware acceleration.
  if (!process.argv.includes('--gpu')) app.disableHardwareAcceleration();
  // On some Windows hosts/VMs the sandboxed GPU process dies with an access
  // violation and Chromium then aborts the whole app ("GPU process isn't
  // usable. Goodbye.") instead of falling back. Disabling *only* the GPU
  // sandbox avoids that while keeping the renderer sandbox intact.
  app.commandLine.appendSwitch('disable-gpu-sandbox');
  if (process.argv.includes('--no-sandbox')) app.commandLine.appendSwitch('no-sandbox');
  // Windows occlusion tracking marks covered/minimised windows as hidden,
  // which starves requestAnimationFrame — and pdf.js schedules its render
  // loop on rAF, so pages stop rendering whenever the app window is covered.
  // Disabling the occlusion calculation keeps rendering alive; the only cost
  // is a little power efficiency while the window is fully covered.
  if (process.platform === 'win32') {
    app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  }

  await app.whenReady();
  trace('app ready');

  // Grant the directories the app itself manages: user fonts live under
  // userData (saved + loaded by name), and the system font index reads faces
  // from the machine font dirs. Recents are granted because opening from the
  // recent list is exactly as user-initiated as opening through the dialog.
  grantDir(app.getPath('userData'));
  for (const d of defaultDirs(process.env, process.platform)) grantDir(d);
  {
    const s = loadSettings();
    if (Array.isArray(s.recents)) for (const r of s.recents) if (r && typeof r.path === 'string') grantPath(r.path);
  }

  // Honour the saved preference rather than defaulting to the OS theme and
  // letting the renderer flip it a moment later — that flip was visible.
  {
    const file = loadSettings();
    const st = file && file.settings && typeof file.settings === 'object' ? file.settings : file;
    const theme = (st && st.theme) || 'system';
    nativeTheme.themeSource = theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : 'system';
  }

  serverInfo = await start();
  // Always reveal. Test modes reveal *inactive* (see createWindow) rather than
  // staying hidden: an unmapped window gets no compositor frames under software
  // rendering, which made page0Rendered / rafFires / inlineRender fail (or time
  // out) in the functional and OCR gates while still reporting zero errors.
  const w = createWindow(serverInfo.url, true);

  // Headless boot smoke-test: confirm the renderer links and initializes
  // without runtime errors, then quit. Used by `npm run boot-test`.
  if (process.argv.includes('--boot-test')) {
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    await new Promise((r) => setTimeout(r, 5000));
    const booted = await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false);
    const rail = await w.webContents.executeJavaScript('!!document.getElementById("rail")').catch(() => false);
    const modules = await w.webContents.executeJavaScript(
      '({ ocr: !!window.__aipdfOcrReady, fonts: !!window.__aipdfFontsReady })'
    ).catch(() => ({}));
    console.log(`BOOT_TEST booted=${booted} rail=${rail} errors=${errs.length}`);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('boot-test', { booted, rail, errors: errs, modules });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless functional test: open a fixture PDF and verify the view
  // pipeline (pdf.js parse, text extraction, annotation read-back, form
  // field read-back). Pass the path as the arg after --functional-test.
  if (process.argv.includes('--functional-test')) {
    const fixture = process.argv[process.argv.indexOf('--functional-test') + 1];
    const errs = [];
    const warns = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
      else if (level >= 1 && warns.length < 60) warns.push(message.slice(0, 300));
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    // Wait until the renderer has finished booting, then open the fixture.
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    await w.webContents.executeJavaScript('window.__aipdfVerbosity = 5').catch(() => {});
    if (fixture) w.webContents.send('app:openPath', fixture);
    await new Promise((r) => setTimeout(r, 7000));
    const report = await w.webContents.executeJavaScript('window.__aipdfGetTestReport ? window.__aipdfGetTestReport() : null').catch((e) => ({ execError: e.message }));
    // Diagnose the render pipeline: does requestAnimationFrame fire at all
    // (pdf.js schedules render chunks on rAF; a hidden/occluded window can
    // starve it) and did the first page render finish?
    report.rafFires = await w.webContents.executeJavaScript(
      'new Promise((res) => { const t = setTimeout(() => res(false), 3000); requestAnimationFrame(() => { clearTimeout(t); res(true); }); })'
    ).catch((e) => 'exec-error:' + e.message);
    // Minimal in-app render probe: fresh document + one render, raced on 15s.
    report.inlineRender = await w.webContents.executeJavaScript(`(async () => {
      try {
        const pdfjs = await import('/v/pdf.min.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = '/v/pdf.worker.min.mjs';
        const r2 = await fetch('/js/../js/app.js').catch(() => null);
        const buf = await (await fetch('/index.html')).arrayBuffer();
        const pdfbytes = new Uint8Array(await (await fetch('/fixture-render-src.pdf')).arrayBuffer());
        const doc = await pdfjs.getDocument({ data: pdfbytes, standardFontDataUrl: '/v/stdfonts/' }).promise;
        const page = await doc.getPage(1);
        const vp = page.getViewport({ scale: 1.5 });
        const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
        const t = await Promise.race([page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise,
          new Promise((res) => setTimeout(() => res('TIMEOUT'), 15000))]);
        return t && typeof t === 'object' ? 'ok' : t;
      } catch (e) { return 'err: ' + e.message; }
    })()`).catch((e) => 'exec-error:' + e.message);
    console.log('FUNC_TEST ' + JSON.stringify(report));
    console.log('FUNC_ERRORS ' + errs.length);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('functional-test', { report, errors: errs, warnings: warns });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless edit→save→reopen test: open the fixture, run the renderer's
  // edit cycle (add annotation, build, write, reopen), and report.
  if (process.argv.includes('--edit-test')) {
    const fixture = process.argv[process.argv.indexOf('--edit-test') + 1];
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (fixture) w.webContents.send('app:openPath', fixture);
    await new Promise((r) => setTimeout(r, 5000));
    const cycle = await w.webContents.executeJavaScript('window.__aipdfRunEditCycle ? window.__aipdfRunEditCycle() : null').catch((e) => ({ execError: e.message }));
    console.log('EDIT_TEST ' + JSON.stringify(cycle));
    console.log('EDIT_ERRORS ' + errs.length);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('edit-test', { cycle, errors: errs });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless Foxit-parity test: opens the fixture and runs the renderer's
  // one-case-per-tool parity suite (new annotation shapes → save → reopen,
  // find & replace, structural page ops with struct undo/redo, Convert
  // exporters). See window.__aipdfRunParityTest in app.js.
  if (process.argv.includes('--parity-test')) {
    const fixture = process.argv[process.argv.indexOf('--parity-test') + 1];
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, sourceId, line) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (fixture) w.webContents.send('app:openPath', fixture);
    await new Promise((r) => setTimeout(r, 5000));
    const result = await w.webContents.executeJavaScript('window.__aipdfRunParityTest ? window.__aipdfRunParityTest() : null').catch((e) => ({ execError: e.message }));
    console.log('PARITY_TEST ' + JSON.stringify(result));
    console.log('PARITY_ERRORS ' + errs.length);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('parity-test', { result, errors: errs });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless OCR test: opens the fixture and runs Tesseract on page 1.
  // The first run downloads the English language pack (~11 MB) from the
  // tessdata CDN — later runs use the local IndexedDB cache.
  if (process.argv.includes('--ocr-test')) {
    const fixture = process.argv[process.argv.indexOf('--ocr-test') + 1];
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (fixture) w.webContents.send('app:openPath', fixture);
    await new Promise((r) => setTimeout(r, 5000));
    // Kick off the OCR run, then poll progress so slow first-run downloads
    // (language pack ~11 MB) are visible in the log.
    const runPromise = w.webContents.executeJavaScript('window.__aipdfRunOcrTest ? window.__aipdfRunOcrTest() : null').catch((e) => ({ execError: e.message }));
    let result = null;
    for (let i = 0; i < 36; i++) {
      result = await Promise.race([runPromise, new Promise((r) => setTimeout(() => r(null), 5000))]);
      if (result) break;
      const progress = await w.webContents.executeJavaScript('JSON.stringify(window.__aipdfOcrProgress || [])').catch(() => '[]');
      console.log(`OCR_WAIT ${(i + 1) * 5}s progress=${progress}`);
    }
    if (!result) result = { error: 'OCR timed out after 180s' };
    console.log('OCR_TEST ' + JSON.stringify(result));
    console.log('OCR_ERRORS ' + errs.length);
    reportTest('ocr-test', { result, errors: errs });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless AI self-test: pure-logic checks of the OpenAI-compatible provider
  // layer (auth-header mapping, custom headers, endpoint building, model-list
  // parsing, Smart Context relevance ranking). No network calls are made.
  if (process.argv.includes('--ai-test')) {
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const result = await w.webContents.executeJavaScript('window.__aipdfAiSelfTest ? window.__aipdfAiSelfTest() : null')
      .catch((e) => ({ execError: e.message }));
    console.log('AI_TEST ' + JSON.stringify(result));
    console.log('AI_ERRORS ' + errs.length);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('ai-test', { result, errors: errs });
    setTimeout(() => app.quit(), 100);
    return;
  }

  // Headless agent self-test (--agent-test): the agentic tool layer's
  // pure-logic checks (tool registry, page-range parsing, schema shape).
  // No model, no network.
  if (process.argv.includes('--agent-test')) {
    const errs = [];
    w.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 2) errs.push(`[renderer ${level}] ${message}  (${sourceId}:${line})`);
    });
    w.webContents.on('did-fail-load', (_e, code, desc) => errs.push(`[load failed] ${code} ${desc}`));
    for (let i = 0; i < 50; i++) {
      if (await w.webContents.executeJavaScript('!!window.__aipdfBooted').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const result = await w.webContents.executeJavaScript('window.__aipdfAgentSelfTest ? window.__aipdfAgentSelfTest() : null')
      .catch((e) => ({ execError: e.message }));
    console.log('AGENT_TEST ' + JSON.stringify(result));
    console.log('AGENT_ERRORS ' + errs.length);
    if (errs.length) console.log(errs.join('\n'));
    reportTest('agent-test', { result, errors: errs });
    setTimeout(() => app.quit(), 100);
    return;
  }

  rebuildMenu();
  trace('application menu set');

  // Forward accelerator-driven actions coming from the native menu.
  ipcMain.on('menu:forward', (_e, action, payload) => {
    if (win) win.webContents.send('menu:action', action, payload);
  });

  if (pendingOpenPath) {
    w.webContents.once('did-finish-load', () => {
      w.webContents.send('app:openPath', pendingOpenPath);
      pendingOpenPath = null;
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(serverInfo.url);
  });
}

/* ------------------------------------------------------------------ IPC */

ipcMain.handle('boot', () => ({
  // In headless test modes the fixture is opened via app:openPath after boot;
  // returning it here as well would open the document twice.
  startupPath: isTestMode ? null : resolveStartupPath(process.argv),
  // The renderer must know it is being driven headlessly: a dirty document
  // would otherwise raise the "save before quitting?" modal, which nobody is
  // there to answer, and the test process would never exit.
  testMode: isTestMode,
  version: app.getVersion(),
  platform: process.platform,
  home: os.homedir(),
  settings: loadSettings(),
  dev: isDev,
  chrome: {
    overlayHeight: TITLEBAR_OVERLAY_HEIGHT,
    captionWidth: CAPTION_BUTTON_WIDTH * CAPTION_BUTTONS,
  },
}));

ipcMain.handle('app:ready', () => {
  const p = resolveStartupPath(process.argv);
  return p;
});

ipcMain.handle('app:path', (_e, name) => {
  try {
    return app.getPath(name);
  } catch {
    return os.homedir();
  }
});

/**
 * Only three destinations can be opened from the renderer: the project's own
 * GitHub page, its issue tracker, and the Windows "Default apps" settings
 * page (Help ▸ Make AiPDF your default PDF app). A crafted PDF must never be
 * able to make the app launch an arbitrary URI scheme.
 */
const EXTERNAL_ALLOW = new Set([
  'https://github.com/manjayofficial01-ui/AiPDF',
  'https://github.com/manjayofficial01-ui/AiPDF/issues',
  'ms-settings:defaultapps',
]);
ipcMain.handle('app:openExternal', (_e, url) => {
  const u = String(url || '');
  if (!EXTERNAL_ALLOW.has(u)) return false;
  try { Promise.resolve(shell.openExternal(u)).catch(() => {}); } catch { return false; }
  return true;
});

ipcMain.handle('dialog:open', async (_e, opts = {}) => {
  const res = await dialog.showOpenDialog(win, {
    properties: opts.multiSelections ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: opts.filters || [
      { name: 'PDF Documents', extensions: ['pdf'] },
      { name: 'All Files', extensions: ['*'] },
    ],
    defaultPath: opts.defaultPath,
    title: opts.title,
  });
  if (!res.canceled) for (const p of res.filePaths) grantPath(p);
  return res.canceled ? null : res.filePaths;
});

/**
 * Pick a FOLDER. The folder is granted to the renderer for the session, so
 * the files inside it stay readable without granting anything outside it.
 * This is how the local project workspace gets access to the documents it
 * holds: the user points at the project folder once.
 */
ipcMain.handle('dialog:openDir', async (_e, opts = {}) => {
  const res = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: opts.title || 'Choose a folder',
    defaultPath: opts.defaultPath,
  });
  if (res.canceled || !res.filePaths.length) return null;
  const dir = res.filePaths[0];
  grantDir(dir);
  return dir;
});

ipcMain.handle('dialog:save', async (_e, opts = {}) => {  const res = await dialog.showSaveDialog(win, {
    title: opts.title || 'Save PDF',
    defaultPath: opts.defaultPath,
    filters: opts.filters || [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (!res.canceled && res.filePath) grantPath(res.filePath);
  return res.canceled ? null : res.filePath;
});

ipcMain.handle('dialog:message', async (_e, opts = {}) => {
  const res = await dialog.showMessageBox(win, {
    type: opts.type || 'info',
    title: opts.title || 'AiPDF Editor',
    message: opts.message || '',
    detail: opts.detail || '',
    buttons: opts.buttons || ['OK'],
    defaultId: 0,
    cancelId: opts.buttons ? opts.buttons.length - 1 : 0,
  });
  return res.response;
});

/* fs:read / fs:write honour the grant set above: a renderer may only touch
 * paths that arrived from a user gesture (dialog, command line, recent list,
 * drag & drop) or from the app's own font/userData directories. Debug and
 * headless-test sessions skip enforcement (see FS_ENFORCE). */

ipcMain.handle('fs:read', async (_e, filePath) => {
  if (!pathGranted(filePath)) return { ok: false, error: 'This file has not been opened in AiPDF Editor.' };
  try {
    const buf = await fs.promises.readFile(filePath);
    return { ok: true, data: new Uint8Array(buf) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

/**
 * Write a document so an interrupted save cannot destroy the original.
 * Implementation and reasoning live in safewrite.js, which is unit-tested in
 * plain Node (`npm run test:trust`).
 */
const { safeWrite } = require('./safewrite');

ipcMain.handle('fs:write', async (_e, filePath, data, opts) => {
  if (!pathGranted(filePath)) return { ok: false, error: 'This location has not been chosen in AiPDF Editor.' };
  try {
    const buf = Buffer.from(data);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    return { ok: true, ...(await safeWrite(filePath, buf, opts && typeof opts === 'object' ? opts : {})) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

/** The previous saved revision of a document, if a backup of it exists. */
ipcMain.handle('fs:backup-info', async (_e, filePath) => {
  if (!pathGranted(filePath)) return { ok: false, error: 'This file has not been opened in AiPDF Editor.' };
  const bak = filePath + '.bak';
  try {
    const st = await fs.promises.stat(bak);
    return { ok: true, path: bak, size: st.size, mtime: st.mtimeMs };
  } catch {
    return { ok: false, error: 'No backup of this file.' };
  }
});

/**
 * Roll a document back to `<name>.bak`, and put the bytes it had just before
 * into that same backup so the rollback is itself undoable.
 */
ipcMain.handle('fs:restore-backup', async (_e, filePath) => {
  if (!pathGranted(filePath)) return { ok: false, error: 'This file has not been opened in AiPDF Editor.' };
  const bak = filePath + '.bak';
  try {
    const previous = await fs.promises.readFile(filePath);
    const restored = await fs.promises.readFile(bak);
    await safeWrite(filePath, restored, { backup: false });
    await safeWrite(bak, previous, { backup: false });
    return { ok: true, path: filePath, size: restored.length };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

/**
 * Register a drag & drop as a grant. The renderer cannot fabricate a drop
 * carrying a real filesystem path — webUtils.getPathForFile only resolves
 * for File objects the OS actually delivered — so this keeps every fs grant
 * tied to a gesture the user made, while letting a dropped document be
 * saved back to where it came from.
 */
ipcMain.handle('fs:grantDrop', (_e, filePath) => {
  if (filePath && typeof filePath === 'string') grantPath(filePath);
  return true;
});

/** Existence probe (the font tests use it); same grant rules as fs:read. */
ipcMain.handle('fs:exists', (_e, filePath) => pathGranted(filePath) && fs.existsSync(filePath));

/**
 * Size + modification time, used as the cache key for in-app PDF page-one
 * thumbnails. A timestamp means an edited file gets a fresh preview without
 * having to hash or re-render every document on each start page visit.
 * Same grant rules as fs:read — no arbitrary path can be probed.
 */
ipcMain.handle('fs:stat', async (_e, filePath) => {
  if (!pathGranted(filePath)) return null;
  try {
    const s = await fs.promises.stat(filePath);
    return { size: s.size, mtimeMs: Math.round(s.mtimeMs) };
  } catch {
    return null;
  }
});

/* ── Cloud mounts (register item G12) ────────────────────────────────────────
   The renderer needs to know where the cloud clients keep their folders, and
   it needs to list the PDFs inside them. Both answers come from here, in the
   process that can read the environment and the filesystem.

   The security boundary matters: `fs:list` is NOT a general directory reader.
   It only lists a directory that sits inside a cloud mount root this process
   discovered itself from the clients' own published locations. A renderer
   cannot turn it into an arbitrary path reader. */

/** The cloud-related environment variables — and nothing else. */
const CLOUD_ENV_KEYS = [
  'OneDrive', 'OneDriveCommercial', 'OneDriveConsumer', 'OneDriveEnterprise',
  'GoogleDrive', 'GoogleDriveFS', 'Dropbox', 'DropboxRoot', 'iCloudDrive',
  'Box', 'pCloudDrive', 'USERPROFILE', 'LOCALAPPDATA', 'HOME',
];

/** Where the sync clients keep their folders, as the clients publish them. */
function cloudMountRoots() {
  const home = os.homedir();
  const env = process.env;
  const roots = [];
  const add = (p) => {
    if (!p || typeof p !== 'string') return;
    const abs = path.resolve(p);
    if (!roots.includes(abs)) roots.push(abs);
  };
  add(env.OneDrive);
  add(env.OneDriveCommercial);
  add(env.OneDriveConsumer);
  add(env.OneDriveEnterprise);
  add(env.GoogleDrive);
  add(env.GoogleDriveFS);
  add(env.Dropbox);
  add(env.DropboxRoot);
  add(env.iCloudDrive);
  add(env.Box);
  add(env.pCloudDrive);
  if (home) {
    add(path.join(home, 'OneDrive'));
    add(path.join(home, 'Dropbox'));
    add(path.join(home, 'Google Drive'));
    add(path.join(home, 'iCloudDrive'));
    add(path.join(home, 'Box'));
    add(path.join(home, 'pCloudDrive'));
  }
  if (env.LOCALAPPDATA) add(path.join(env.LOCALAPPDATA, 'Google', 'DriveFS'));
  return roots.filter((r) => { try { return fs.statSync(r).isDirectory(); } catch { return false; } });
}

/** Is `target` inside one of the detected cloud roots? */
function insideCloudRoot(target) {
  const abs = path.resolve(String(target || ''));
  return cloudMountRoots().some((root) => {
    const rel = path.relative(root, abs);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

/** The cloud variables the renderer is allowed to see. */
ipcMain.handle('env:cloud', () => {
  const out = {};
  for (const key of CLOUD_ENV_KEYS) out[key] = process.env[key] || '';
  return { ok: true, env: out };
});

/**
 * Does this path exist? — answered for paths inside a detected cloud mount.
 *
 * `fs:exists` deliberately requires a prior grant (the user opened or dropped
 * the file), which a mount root never has. A mount root is not a user file
 * though: it is a folder the sync client itself publishes, and the only
 * question asked is whether it is there. The answer is therefore limited to
 * paths inside a detected mount, and it is a boolean — no contents, no size.
 */
ipcMain.handle('cloud:exists', (_e, target) => {
  const abs = path.resolve(String(target || ''));
  if (!insideCloudRoot(abs)) return false;
  try { return fs.statSync(abs).isDirectory(); } catch { return false; }
});

/**
 * List one directory inside a detected cloud mount.
 * Returns the entries and nothing about the filesystem outside a mount root.
 */
ipcMain.handle('fs:list', async (_e, dirPath) => {
  const target = String(dirPath || '');
  if (!target) return { ok: false, error: 'A directory path is required.', entries: [] };
  if (!insideCloudRoot(target)) {
    return { ok: false, error: 'Only folders inside a detected cloud mount can be listed.', entries: [] };
  }
  try {
    const names = await fs.promises.readdir(target, { withFileTypes: true });
    const entries = [];
    for (const entry of names) {
      if (entry.name.startsWith('.')) continue;
      let dir = false;
      try { dir = entry.isDirectory(); } catch { /* unknown */ }
      entries.push({ name: entry.name, dir });
      if (entries.length >= 500) break;
    }
    return { ok: true, entries };
  } catch (error) {
    return { ok: false, error: String(error && error.message ? error.message : error), entries: [] };
  }
});

/**
 * Delete one file from the user-fonts directory, and nothing else.
 *
 * Font removal only ever targets a bare filename inside userData/fonts, so
 * that is all this will accept.
 */
ipcMain.handle('font:delete', async (_e, fileName) => {
  const safe = String(fileName || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(safe) || safe.includes('..')) {
    return { ok: false, error: 'Invalid font file name.' };
  }
  const target = path.join(app.getPath('userData'), 'fonts', safe);
  try {
    await fs.promises.rm(target, { force: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

/**
 * List the fonts installed on this machine so the user can pick one without
 * hunting for its file. Takes ~450 ms for a few hundred faces, so the result is
 * memoised for the session; `refresh` forces a rescan after a font install.
 */
let systemFontIndex = null;
ipcMain.handle('fonts:system', async (_e, refresh) => {
  if (systemFontIndex && !refresh) return systemFontIndex;
  const dirs = defaultDirs(process.env, process.platform);
  if (!dirs.length) return { faces: [], skippedCollections: 0, dirs, unsupported: true };
  const { faces, skippedCollections } = buildFontIndex(dirs);
  systemFontIndex = { faces, skippedCollections, dirs, unsupported: false };
  return systemFontIndex;
});

ipcMain.handle('print', async (_e, opts = {}) => {
  return new Promise((resolve) => {
    if (!win) return resolve({ ok: false, error: 'no window' });
    win.webContents.print(
      {
        silent: !!opts.silent,
        printBackground: true,
        margins: { marginType: opts.marginType || 'default' },
        pageSize: opts.pageSize,
        copies: opts.copies || 1,
      },
      (success, reason) => resolve({ ok: success, error: reason })
    );
  });
});

ipcMain.handle('win:setTitle', (_e, title) => {
  if (win) win.setTitle(title || 'AiPDF Editor');
});

ipcMain.handle('win:setRepresented', (_e, p) => {
  if (win && p) {
    win.setRepresentedFilename(p);
    app.addRecentDocument(p);
  }
});

ipcMain.handle('win:setTheme', (_e, mode) => {
  nativeTheme.themeSource = mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : 'system';
  const dark = nativeTheme.shouldUseDarkColors;
  // The renderer used to toggle body.dark without ever telling us, so
  // nativeTheme stayed on 'system' and the Windows caption glyphs kept the
  // colour they were created with — invisible caption buttons in dark mode.
  if (process.platform === 'win32' && win && !win.isDestroyed()) {
    try {
      win.setTitleBarOverlay({
        color: '#00000000',
        symbolColor: dark ? '#ece6dc' : '#3a332b',
        height: TITLEBAR_OVERLAY_HEIGHT,
      });
    } catch { /* overlay not available on this window */ }
  }
  return dark;
});

ipcMain.handle('win:zoom', (_e, factor) => {
  const f = Number(factor);
  if (win && Number.isFinite(f) && f > 0) win.webContents.setZoomFactor(f);
});

ipcMain.handle('store:get', (_e, key, fallback) => {
  const s = loadSettings();
  return key in s ? s[key] : fallback;
});

ipcMain.handle('store:set', (_e, key, value) => {
  const s = loadSettings();
  s[key] = value;
  saveSettings(s);
  // Rebuild only for things the menu actually renders. Settings are written
  // on many unrelated changes, so guard on the palette to avoid rebuilding
  // the whole application menu on every keystroke-driven setting write.
  if (key === 'recents') rebuildMenu();
  else if (key === 'settings' && value && value.skin !== lastMenuSkin) rebuildMenu();
  return true;
});

/* ---------------------------------------------------------- AI proxy
   The renderer talks to OpenAI-compatible endpoints through the main process.
   Running the HTTP call here (a) sidesteps renderer CORS — many self-hosted and
   gateway servers send no CORS headers — and (b) keeps custom headers / auth
   handling in one place. Node's global fetch is available in Electron 33.

   The proxy fetches renderer-supplied URLs by design (bring your own key), so
   it is bounded instead of open: only http(s) targets, and responses are read
   through a size cap so a hostile or misconfigured endpoint cannot OOM the
   main process. */

const MODEL_LIST_CAP = 5 * 1024 * 1024;   // /models JSON
const CHAT_JSON_CAP = 32 * 1024 * 1024;   // non-stream chat JSON (may embed images)
const CHAT_STREAM_CAP = 8 * 1024 * 1024;  // accumulated stream text
const TTS_AUDIO_CAP = 32 * 1024 * 1024;   // audio bytes

/** Accept only http(s) URLs — the renderer has no business asking the main
 *  process to fetch file:, data:, ftp: or custom-scheme targets. */
function proxyTarget(u) {
  try {
    const p = new URL(String(u || ''));
    return p.protocol === 'https:' || p.protocol === 'http:' ? p : null;
  } catch {
    return null;
  }
}

/** Read a response body up to `cap` bytes; refuse larger ones. */
async function cappedBody(res, cap) {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > cap) throw new Error('Response exceeds the size limit');
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > cap) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error('Response exceeds the size limit');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

ipcMain.handle('ai:models', async (_e, opts = {}) => {
  try {
    const base = proxyTarget(opts.url);
    if (!base) return { ok: false, error: 'The models endpoint must be an http(s) URL.' };
    const gemini = /generativelanguage\.googleapis\.com|\/v1beta(\/|$)/i.test(base);
    const collected = [];
    let pageToken = '';
    let after = '';
    // Follow the provider's pagination. Gemini returns 50 models per page by
    // default, so a single request silently dropped everything past the first
    // 50; ask for the maximum and keep going while nextPageToken is present.
    for (let page = 0; page < 50; page++) {
      const u = new URL(base);
      if (gemini) {
        u.searchParams.set('pageSize', '1000');
        if (pageToken) u.searchParams.set('pageToken', pageToken);
      } else if (after) {
        u.searchParams.set('after', after);
      }
      const res = await fetch(u.toString(), { method: 'GET', headers: opts.headers || {} });
      if (!res.ok) {
        const text = (await res.text().catch(() => '')).slice(0, 400);
        return { ok: false, status: res.status, error: text };
      }
      const text = (await cappedBody(res, MODEL_LIST_CAP)).toString('utf8');
      let json;
      try { json = JSON.parse(text); } catch { return { ok: false, status: res.status, error: 'Invalid JSON from the models endpoint.' }; }
      const raw = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
      for (const m of raw) {
        if (typeof m === 'string') { collected.push(m); continue; }
        // Google lists embedding/tts models here too — only keep the ones that
        // can actually answer a generateContent call.
        if (m && Array.isArray(m.supportedGenerationMethods) && !m.supportedGenerationMethods.includes('generateContent')) continue;
        const id = String((m && (m.id || m.name)) || '').replace(/^models\//, '');
        if (id) collected.push(id);
      }
      const next = json.nextPageToken || json.next_page_token || '';
      if (next && next !== pageToken) { pageToken = next; continue; }
      if (json.has_more === true && json.last_id && json.last_id !== after) { after = json.last_id; continue; }
      break;
    }
    const models = [...new Set(collected)].sort((a, b) => a.localeCompare(b));
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle('ai:chat', async (_e, opts = {}) => {
  try {
    const target = proxyTarget(opts.url);
    if (!target) return { ok: false, error: 'The chat endpoint must be an http(s) URL.' };
    const res = await fetch(target, {
      method: 'POST',
      headers: opts.headers || {},
      body: JSON.stringify(opts.body || {}),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: t.slice(0, 500) };
    }
    if (!opts.stream) {
      const j = JSON.parse((await cappedBody(res, CHAT_JSON_CAP)).toString('utf8'));
      // `raw` hands the full response body back to the renderer — the Gemini
      // protocol is parsed there (candidates/parts), while the OpenAI shape is
      // already answered here.
      if (opts.raw) return { ok: true, json: j };
      // Some gateways (Claude-style, notably) return content as an array of
      // typed parts instead of a string — flatten to plain text or every
      // string method downstream explodes.
      const c = j.choices?.[0]?.message?.content;
      const text = typeof c === 'string'
        ? c
        : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('') : (c ? String(c) : '');
      return { ok: true, text };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let out = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        const l = line.trim();
        if (!l.startsWith('data:')) continue;
        const payload = l.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          // OpenAI streams deltas; Gemini SSE frames each carry full candidate
          // parts — accept both shapes in one place.
          const d = j.choices?.[0]?.delta?.content
            || j.choices?.[0]?.text
            || (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
          if (d) {
            out += d;
            if (out.length > CHAT_STREAM_CAP) throw new Error('Streamed response exceeds the size limit');
            if (win && !win.isDestroyed()) win.webContents.send('ai:stream', { reqId: opts.reqId, delta: d, text: out });
          }
        } catch { /* partial frame */ }
      }
    }
    return { ok: true, text: out };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

/* ---------------------------------------------------------- Local model discovery
   The renderer cannot probe http://localhost:11434 by itself: the page's CSP
   (connect-src 'self' https: data: blob:) blocks every such request, so an
   in-page probe only ever worked against a stubbed fetch. The probe therefore
   runs here, in the main process, and the renderer receives the result over
   IPC.

   Nothing is bundled and nothing is downloaded in the background: the panel
   only ever reports what a server that is already running has, and a model
   pull happens only when the user asks for one specific model. */

const LOCAL_AI_DEFAULTS = {
  ollamaUrl: 'http://localhost:11434',
  lmStudioUrl: 'http://localhost:1234',
  timeoutMs: 1500,
};
const LOCAL_AI_PULL_TIMEOUT = 15 * 60 * 1000;   // one model download, bounded
const LOCAL_AI_PULL_OUTPUT_CAP = 64 * 1024;

/** A local server base URL: http(s) only, without a trailing slash. */
function localBase(url, fallback) {
  const raw = String(url == null ? '' : url).trim() || String(fallback || '');
  if (!proxyTarget(raw)) return null;
  return raw.replace(/\/+$/, '');
}

/** GET a JSON document with a hard timeout; null when it is not there. */
async function probeJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A byte count, or null when the server did not report one. */
function toSizeBytes(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Ollama /api/tags → [{ name, sizeBytes }]. `size` is missing on old builds. */
function readOllamaModels(json) {
  const list = Array.isArray(json && json.models) ? json.models : [];
  const out = [];
  for (const item of list) {
    const name = String((item && item.name) || '').trim();
    if (!name) continue;
    out.push({ name, sizeBytes: toSizeBytes(item.size) });
  }
  return out;
}

/** LM Studio /api/v0/models (or /v1/models) → [{ name, sizeBytes }]. */
function readLmStudioModels(json) {
  const list = Array.isArray(json && json.data) ? json.data : [];
  const out = [];
  for (const item of list) {
    const name = String((item && item.id) || '').trim();
    if (!name) continue;
    const state = item.state || {};
    out.push({ name, sizeBytes: toSizeBytes(item.sizeBytes != null ? item.sizeBytes : state.sizeBytes) });
  }
  return out;
}

/** The same model listed twice is one entry. */
function dedupeModels(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    if (seen.has(model.name)) continue;
    seen.add(model.name);
    out.push(model);
  }
  return out;
}

ipcMain.handle('local-ai:detect', async (_e, opts = {}) => {
  const asked = Number(opts.timeoutMs);
  const timeoutMs = Number.isFinite(asked) && asked > 0
    ? Math.min(30000, asked)
    : LOCAL_AI_DEFAULTS.timeoutMs;
  const ollamaBase = localBase(opts.ollamaUrl, LOCAL_AI_DEFAULTS.ollamaUrl);
  const lmBase = localBase(opts.lmStudioUrl, LOCAL_AI_DEFAULTS.lmStudioUrl);

  if (ollamaBase) {
    const models = dedupeModels(readOllamaModels(await probeJson(`${ollamaBase}/api/tags`, timeoutMs)));
    if (models.length) return { provider: 'ollama', baseUrl: `${ollamaBase}/v1`, models };
  }
  if (lmBase) {
    let models = dedupeModels(readLmStudioModels(await probeJson(`${lmBase}/api/v0/models`, timeoutMs)));
    if (!models.length) {
      models = dedupeModels(readLmStudioModels(await probeJson(`${lmBase}/v1/models`, timeoutMs)));
    }
    if (models.length) return { provider: 'lmstudio', baseUrl: `${lmBase}/v1`, models };
  }
  return null;
});

/** The Ollama CLI on PATH, or null. Only a real executable — never a shell. */
function findOllamaCli() {
  const names = process.platform === 'win32' ? ['ollama.exe'] : ['ollama'];
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch { /* not there */ }
    }
  }
  return null;
}

ipcMain.handle('local-ai:pull', async (_e, opts = {}) => {
  const model = String(opts.model || '').trim();
  const command = `ollama pull ${model}`;
  if (!model) return { ok: false, reason: 'no-model', error: 'No model name was given.', command: 'ollama pull <model>' };
  // A plain model name only: the argument is passed as an argv entry, never
  // as part of a shell string.
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/.test(model)) {
    return { ok: false, reason: 'bad-model', error: 'That is not a valid model name.', command };
  }
  const cli = findOllamaCli();
  if (!cli) {
    return {
      ok: false,
      reason: 'no-ollama-cli',
      command,
      error: 'The Ollama CLI is not on PATH — run the command below to fetch the model.',
    };
  }
  const asked = Number(opts.timeoutMs);
  const timeoutMs = Number.isFinite(asked) && asked > 0 ? Math.min(24 * 60 * 60 * 1000, asked) : LOCAL_AI_PULL_TIMEOUT;

  return new Promise((resolve) => {
    let output = '';
    let timer = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const append = (chunk) => {
      if (output.length >= LOCAL_AI_PULL_OUTPUT_CAP) return;
      output += chunk.toString().slice(0, LOCAL_AI_PULL_OUTPUT_CAP - output.length);
    };

    let child;
    try {
      // Exactly one model, one argument list, no shell.
      child = spawn(cli, ['pull', model], { shell: false, windowsHide: true });
    } catch (err) {
      finish({
        ok: false,
        reason: 'no-ollama-cli',
        command,
        error: String(err && err.message ? err.message : err),
      });
      return;
    }
    if (child.stdout) child.stdout.on('data', append);
    if (child.stderr) child.stderr.on('data', append);
    timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      finish({ ok: false, reason: 'timeout', error: 'The download did not finish in time.', command, output });
    }, timeoutMs);
    child.on('error', (err) => {
      finish({
        ok: false,
        reason: 'no-ollama-cli',
        command,
        error: String(err && err.message ? err.message : err),
        output,
      });
    });
    child.on('close', (code) => {
      if (code === 0) finish({ ok: true, output: output.trim(), command });
      else finish({ ok: false, reason: 'pull-failed', error: `ollama pull exited with code ${code}.`, command, output, code });
    });
  });
});

// TTS proxy (Read Aloud). Unlike ai:chat this must return BINARY audio from
// ElevenLabs / Fish Audio / OpenAI-compatible endpoints, base64-JSON from
// Mistral, and raw JSON from voice-list endpoints — so it hands the renderer
// base64 + content type and lets tts.js decode per provider. Same no-CORS,
// custom-header-honoured rules as the chat proxy.
ipcMain.handle('tts:request', async (_e, opts = {}) => {
  try {
    const target = proxyTarget(opts.url);
    if (!target) return { ok: false, error: 'The speech endpoint must be an http(s) URL.' };
    const res = await fetch(target, {
      method: opts.method || (opts.body ? 'POST' : 'GET'),
      headers: opts.headers || {},
      body: opts.body != null ? JSON.stringify(opts.body) : undefined,
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: t.slice(0, 500) };
    }
    if (opts.expect === 'json') {
      return { ok: true, json: JSON.parse((await cappedBody(res, CHAT_JSON_CAP)).toString('utf8')) };
    }
    const bytes = new Uint8Array(await cappedBody(res, TTS_AUDIO_CAP));
    let b64 = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      b64 += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
    }
    return { ok: true, audioBase64: b64, contentType: res.headers.get('content-type') || 'audio/mpeg' };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle('app:confirmClose', () => {
  allowClose = true;
  if (win) win.close();
  app.quit();
});

ipcMain.handle('app:cancelClose', () => true);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

boot().catch((err) => {
  console.error('[AiPDF] boot failed', err);
  reportTest('boot-test', { error: String(err && err.stack ? err.stack : err) });
  app.quit();
});
