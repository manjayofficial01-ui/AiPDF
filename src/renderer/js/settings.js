/* ── Settings dialog ───────────────────────────────────────────────────────
   A tabbed, live-updating preferences dialog. Every control writes straight
   through to the live `settings` object in store.js and calls saveSettings();
   there is no Apply button — the primary button is "Done".

   The host app (app.js) passes optional re-render hooks; each one is guarded
   so the dialog works even when a hook is missing.                           */

import { settings, saveSettings, DEFAULT_SETTINGS } from './store.js';
import { el } from './util.js';
import { showModal, confirmDialog } from './dialog.js';
import { svgIcon } from './icons.js';
import { fuzzyScore } from './fuzzy.js';
import { detectLocalAiDetailed, formatBytes } from './local-ai.js';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function isHex(v) {
  return typeof v === 'string' && HEX_RE.test(v);
}

/* ── Small value helpers ────────────────────────────────────────────────── */

/** Current value of a top-level setting, falling back to the default. */
function val(key) {
  const v = settings[key];
  return v === undefined || v === null ? DEFAULT_SETTINGS[key] : v;
}

/** Current value of a nested setting (`ai` / `ocr`), falling back to default. */
function valSub(group, key) {
  const g = ensureSub(group);
  const v = g[key];
  return v === undefined || v === null ? DEFAULT_SETTINGS[group][key] : v;
}

/** Make sure a nested group object exists on the live settings object. */
function ensureSub(group) {
  if (!settings[group] || typeof settings[group] !== 'object') {
    settings[group] = { ...DEFAULT_SETTINGS[group] };
  }
  return settings[group];
}

/* ── Layout primitives (CSS classes are owned by app.css) ───────────────── */

function group(title) {
  return el('div', { class: 'set-group' }, [el('div', { class: 'set-group-title', text: title })]);
}

/** One setting row: label (+ optional hint) on the left, control on the right. */
function row(label, control, hint) {
  const text = el('div', { class: 'set-text' }, [el('div', { class: 'set-label', text: label })]);
  if (hint) text.appendChild(el('div', { class: 'set-hint', text: hint }));
  return el('div', { class: 'set-row' }, [text, el('div', { class: 'set-ctl' }, [control])]);
}

/* ── Control factories ──────────────────────────────────────────────────── */

/** options: [[value, label], ...] */
function select(value, options, onChange) {
  const s = el('select', {}, options.map(([v, label]) => el('option', { value: v, text: label })));
  s.value = value == null ? '' : String(value);
  s.onchange = () => onChange(s.value);
  return s;
}

function textInput(value, attrs, onChange) {
  const input = el('input', Object.assign({ type: 'text' }, attrs || {}));
  input.value = value == null ? '' : String(value);
  input.oninput = () => onChange(input.value);
  return input;
}

function numberInput(value, attrs, onChange) {
  const input = el('input', Object.assign({ type: 'number' }, attrs || {}));
  input.value = value == null ? '' : String(value);
  const push = () => {
    const n = parseFloat(input.value);
    if (!Number.isNaN(n)) onChange(n);
  };
  input.oninput = push;
  input.onchange = push;
  return input;
}

function rangeInput(value, attrs, onChange) {
  const input = el('input', Object.assign({ type: 'range' }, attrs || {}));
  input.value = value == null ? '' : String(value);
  const push = () => {
    const n = parseFloat(input.value);
    if (!Number.isNaN(n)) onChange(n);
  };
  input.oninput = push;
  input.onchange = push;
  return input;
}

function colorInput(value, onChange) {
  const input = el('input', { type: 'color' });
  input.value = isHex(value) ? value : '#000000';
  const push = () => onChange(input.value);
  input.oninput = push;
  input.onchange = push;
  return input;
}

function toggle(value, label, onChange, caption) {
  const input = el('input', { type: 'checkbox', 'aria-label': label });
  input.checked = !!value;
  input.onchange = () => onChange(input.checked);
  // The row already names the setting on the left, so the control renders the
  // switch alone. Repeating the name inside the control printed it twice —
  // and once with two different words for the same preference. A short
  // caption is still passed where the switch itself needs identifying text,
  // as the B / I / U style toggles do.
  const kids = [input];
  if (caption) kids.push(el('span', { text: caption }));
  return el('label', { class: 'set-switch chk' }, kids);
}

/* ── Section builders ───────────────────────────────────────────────────── */

function buildGeneral(W) {
  const g = group('General');
  g.appendChild(row('Author name',
    textInput(val('author'), { placeholder: 'Your name' }, W.set('author'))));
  g.appendChild(row('Default zoom',
    select(val('defaultZoom'), [
      ['fitWidth', 'Fit width'],
      ['fitPage', 'Fit page'],
      ['custom', '100%'],
    ], W.set('defaultZoom'))));
  g.appendChild(row('Measurement unit',
    select(val('measureUnit'), [
      ['cm', 'Centimetres (cm)'],
      ['mm', 'Millimetres (mm)'],
      ['in', 'Inches (in)'],
      ['pt', 'Points (pt)'],
    ], W.set('measureUnit'))));
  g.appendChild(row('Recognition language',
    textInput(val('ocrLang'), { placeholder: 'eng+nep' }, W.set('ocrLang')),
    'e.g. eng+nep'));
  return g;
}

function buildAppearance(W) {
  const g = group('Appearance');
  g.appendChild(row('Theme',
    select(val('theme'), [
      ['system', 'Match system'],
      ['light', 'Light'],
      ['dark', 'Dark'],
    ], W.set('theme', ['applyTheme']))));
  g.appendChild(row('Interface density',
    select(val('density'), [
      ['comfortable', 'Comfortable'],
      ['compact', 'Compact'],
    ], W.set('density', ['applyChrome']))));
  g.appendChild(row('Ribbon labels',
    select(val('ribbonLabels'), [
      ['auto', 'Automatic'],
      ['always', 'Always show'],
      ['never', 'Never'],
    ], W.set('ribbonLabels', ['applyChrome']))));
  g.appendChild(row('Reopen on the last ribbon tab',
    toggle(val('restoreRibbonTab'), 'Reopen on the last ribbon tab', W.set('restoreRibbonTab', ['renderRibbon']))));
  g.appendChild(row('Default highlight colour',
    colorInput(val('color'), W.set('color', ['renderRibbon']))));
  g.appendChild(row('Default fill colour',
    colorInput(val('fillColor'), W.set('fillColor', ['renderRibbon']))));
  g.appendChild(row('Fill new shapes',
    toggle(val('fillEnabled'), 'Fill new shapes', W.set('fillEnabled', ['renderRibbon']))));
  return g;
}

function buildLayout(W) {
  const g = group('View & layout');
  g.appendChild(row('Default page layout',
    select(val('layout'), [
      ['single', 'Single page'],
      ['continuous', 'Continuous'],
      ['facing', 'Facing pages'],
    ], W.set('layout', ['renderRibbon', 'renderSidebar']))));
  g.appendChild(row('Open the side panel at startup',
    toggle(val('sidebarOpen'), 'Open the side panel', W.set('sidebarOpen', ['renderSidebar']))));
  g.appendChild(row('Show rulers',
    toggle(val('showRulers'), 'Show rulers', W.set('showRulers', ['renderRibbon']))));
  g.appendChild(row('Show page grid',
    toggle(val('grid'), 'Show the page grid', W.set('grid', ['renderRibbon']))));
  g.appendChild(row('Cover page',
    toggle(val('coverPage'), 'Cover page', W.set('coverPage', ['renderRibbon']))));
  g.appendChild(row('Reverse page order',
    toggle(val('reverse'), 'Reverse page order', W.set('reverse', ['renderRibbon']))));
  g.appendChild(row('Ribbon state at startup',
    select(val('ribbonMode'), [
      ['expanded', 'Expanded'],
      ['collapsed', 'Collapsed'],
    ], W.set('ribbonMode', ['renderRibbon']))));
  return g;
}

function buildMarkup(W) {
  const g = group('Markup & editing');

  const opacityOut = el('span', { class: 'set-val', text: Number(val('opacity')).toFixed(2) });
  const writeOpacity = W.set('opacity');
  g.appendChild(row('Default opacity',
    el('div', { class: 'set-inline' }, [
      rangeInput(val('opacity'), { min: '0.1', max: '1', step: '0.05' }, (v) => {
        opacityOut.textContent = Number(v).toFixed(2);
        writeOpacity(v);
      }),
      opacityOut,
    ])));

  g.appendChild(row('Default font size (pt)',
    numberInput(val('fontSize'), { min: '1', max: '400', step: '1' }, W.set('fontSize'))));
  g.appendChild(row('Default font family',
    textInput(val('textFont'), { placeholder: 'Helvetica' }, W.set('textFont'))));
  g.appendChild(row('Default text colour',
    colorInput(val('textColor'), W.set('textColor'))));
  g.appendChild(row('Default text alignment',
    select(val('textAlign'), [
      ['left', 'Left'],
      ['center', 'Centre'],
      ['right', 'Right'],
      ['justify', 'Justify'],
    ], W.set('textAlign'))));
  g.appendChild(row('Default text style',
    el('div', { class: 'set-inline' }, [
      toggle(val('textBold'), 'Bold', W.set('textBold'), 'B'),
      toggle(val('textItalic'), 'Italic', W.set('textItalic'), 'I'),
      toggle(val('textUnderline'), 'Underline', W.set('textUnderline'), 'U'),
    ])));
  g.appendChild(row('Line spacing (× size)',
    numberInput(val('textLineSpacing'), { min: '0.5', max: '5', step: '0.1' }, W.set('textLineSpacing'))));
  g.appendChild(row('Character spacing (pt)',
    numberInput(val('textCharSpacing'), { step: '0.1' }, W.set('textCharSpacing'))));
  g.appendChild(row('Horizontal scale (%)',
    numberInput(val('textHScale'), { min: '1', max: '1000', step: '1' }, W.set('textHScale'))));
  g.appendChild(row('Border width (pt)',
    numberInput(val('borderWidth'), { min: '0', max: '50', step: '0.5' }, W.set('borderWidth'))));
  g.appendChild(row('Brush size (pt)',
    numberInput(val('brushSize'), { min: '0.5', max: '100', step: '0.5' }, W.set('brushSize'))));

  const hardOut = el('span', { class: 'set-val', text: Number(val('brushHardness')).toFixed(2) });
  const writeHardness = W.set('brushHardness');
  g.appendChild(row('Brush hardness',
    el('div', { class: 'set-inline' }, [
      rangeInput(val('brushHardness'), { min: '0', max: '1', step: '0.05' }, (v) => {
        hardOut.textContent = Number(v).toFixed(2);
        writeHardness(v);
      }),
      hardOut,
    ])));

  g.appendChild(row('Marker size (pt)',
    numberInput(val('highlighterSize'), { min: '1', max: '100', step: '1' }, W.set('highlighterSize'))));
  g.appendChild(row('Stamp font',
    textInput(val('stampFont'), { placeholder: 'Helvetica' }, W.set('stampFont'))));
  return g;
}

function buildPresets(W) {
  const g = group('Colour presets');
  const wrap = el('div', { class: 'set-presets' });

  const render = () => {
    wrap.textContent = '';
    if (!Array.isArray(settings.colorPresets)) settings.colorPresets = [...DEFAULT_SETTINGS.colorPresets];
    settings.colorPresets.forEach((hex, idx) => {
      if (!isHex(hex)) return;
      const chip = el('div', { class: 'set-chip' }, [
        el('span', { class: 'set-chip-swatch', style: { background: hex } }),
        el('span', { class: 'set-chip-label', text: hex }),
      ]);
      const rm = el('button', {
        class: 'icon-btn sm',
        type: 'button',
        'aria-label': `Remove colour ${hex}`,
        html: svgIcon('x', 12, 2),
      });
      rm.onclick = () => {
        const list = Array.isArray(settings.colorPresets) ? settings.colorPresets : [];
        if (idx < list.length) list.splice(idx, 1);
        settings.colorPresets = list.slice();
        saveSettings();
        render();
      };
      chip.appendChild(rm);
      wrap.appendChild(chip);
    });

    const add = el('input', { type: 'color', 'aria-label': 'Colour to add' });
    add.value = '#3b5bfd';
    const addBtn = el('button', { class: 'mini-btn', type: 'button', text: 'Add colour' });
    addBtn.onclick = () => {
      const hex = add.value;
      if (!isHex(hex)) return;
      const list = Array.isArray(settings.colorPresets) ? settings.colorPresets : [];
      list.push(hex);
      settings.colorPresets = list.slice();
      saveSettings();
      render();
    };
    wrap.appendChild(el('div', { class: 'set-inline' }, [add, addBtn]));
  };
  render();

  g.appendChild(el('div', { class: 'set-row' }, [
    el('div', { class: 'set-text' }, [
      el('div', { class: 'set-label', text: 'Colour presets' }),
      el('div', { class: 'set-hint', text: 'The swatches offered by the colour pickers.' }),
    ]),
    el('div', { class: 'set-ctl' }, [wrap]),
  ]));
  return g;
}

function buildOcr(W) {
  const g = group('OCR');
  g.appendChild(row('Engine',
    select(valSub('ocr', 'engine'), [
      ['tesseract', 'Tesseract (local, default)'],
      ['ai', 'AI vision model'],
      ['hybrid', 'Hybrid (AI first)'],
    ], W.setSub('ocr', 'engine'))));
  g.appendChild(row('Render resolution (dpi)',
    numberInput(valSub('ocr', 'dpi'), { min: '72', max: '1200', step: '1' }, W.setSub('ocr', 'dpi'))));
  g.appendChild(row('Language hint',
    textInput(valSub('ocr', 'langHint'), { placeholder: 'Nepali and English' }, W.setSub('ocr', 'langHint')),
    'e.g. Nepali and English'));
  return g;
}

function buildAI(W) {
  const g = group('AI assistant');

  const cfg = el('button', { class: 'mini-btn', type: 'button', text: 'Configure AI model…' });
  cfg.onclick = () => W.call('configureAI');
  g.appendChild(row('Model setup', cfg));

  // Inside the Anna host the platform model is offered as a provider; picking
  // it also pins the connection fields the web-shim expects (anna:// base).
  const setAIProvider = (v) => {
    W.setSub('ai', 'provider')(v);
    if (v === 'anna') {
      W.setSub('ai', 'baseUrl')('anna://host');
      W.setSub('ai', 'model')('Anna host model');
      W.setSub('ai', 'authMode')('none');
      W.setSub('ai', 'apiKey')('');
    }
  };
  // The manual connection rows, kept as they were. The local-models panel
  // below refreshes them so the two ways of setting the same thing agree.
  const providerSel = select(valSub('ai', 'provider'), [
    ...(window.AIPDF_ANNA ? [['anna', 'Anna (host AI)']] : []),
    ['openai', 'OpenAI'],
    ['gemini', 'Google Gemini'],
    ['openrouter', 'OpenRouter'],
    ['groq', 'Groq'],
    ['together', 'Together AI'],
    ['deepseek', 'DeepSeek'],
    ['mistral', 'Mistral'],
    ['ollama', 'Ollama'],
    ['lmstudio', 'LM Studio'],
    ['custom', 'Custom'],
  ], setAIProvider);
  const baseUrlInput = textInput(valSub('ai', 'baseUrl'), { placeholder: 'https://api.openai.com/v1' }, W.setSub('ai', 'baseUrl'));
  const modelInput = textInput(valSub('ai', 'model'), { placeholder: 'gpt-4o-mini' }, W.setSub('ai', 'model'));
  const apiKeyInput = textInput(valSub('ai', 'apiKey'), { type: 'password', autocomplete: 'off' }, W.setSub('ai', 'apiKey'));
  const authSel = select(valSub('ai', 'authMode'), [
    ['bearer', 'Authorization: Bearer'],
    ['x-api-key', 'x-api-key'],
    ['x-goog-api-key', 'x-goog-api-key'],
    ['api-key', 'api-key'],
    ['custom', 'Custom header'],
    ['none', 'None'],
  ], W.setSub('ai', 'authMode'));

  /* ── Local models ───────────────────────────────────────────────────────
     Detect an Ollama / LM Studio server that is already running on this
     computer, list what it has with its size, and put one of those models to
     work: one click sets the provider, the base URL, the model and "no auth",
     so an offline session needs neither a pasted URL nor an API key. The probe
     itself runs in the main process — the renderer may not fetch
     http://localhost (the page CSP blocks it). */
  const hasBridge = !!(window.api && typeof window.api.detectLocalAi === 'function');
  const lmStatus = el('div', { class: 'local-models-status', text: 'Not checked yet.' });
  const lmCommand = el('div', { class: 'local-models-cmd', hidden: true });
  const lmList = el('div', { class: 'local-models-list' });
  const lmBtn = el('button', { class: 'mini-btn', type: 'button', text: 'Detect local models' });

  /** Fetch one model through the main process — never more than one. */
  const pullLocalModel = async (name) => {
    if (!window.api || typeof window.api.pullLocalAiModel !== 'function') {
      return { ok: false, reason: 'no-bridge', error: 'Downloading a model needs the desktop app.' };
    }
    try {
      return await window.api.pullLocalAiModel({ model: name });
    } catch (err) {
      return { ok: false, reason: 'error', error: String(err && err.message ? err.message : err) };
    }
  };

  const showLocalModels = (found) => {
    lmList.textContent = '';
    if (!found) {
      lmStatus.textContent = hasBridge
        ? 'No local model server found. Start Ollama or LM Studio, then try again.'
        : 'Local discovery needs the desktop app — the browser edition cannot reach a local model server. Set the base URL by hand.';
      return;
    }
    const providerName = found.provider === 'ollama' ? 'Ollama' : 'LM Studio';
    lmStatus.textContent = `✓ ${providerName} found at ${found.baseUrl} — ${found.models.length} model${found.models.length === 1 ? '' : 's'}.`;
    for (const model of found.models) {
      const useBtn = el('button', { class: 'mini-btn', type: 'button', text: 'Use', title: `Use ${model.name} as the AI model` });
      useBtn.onclick = () => {
        W.setSub('ai', 'provider')(found.provider);
        W.setSub('ai', 'baseUrl')(found.baseUrl);
        W.setSub('ai', 'model')(model.name);
        W.setSub('ai', 'authMode')('none');
        W.setSub('ai', 'apiKey')('');
        // Show what the manual rows now hold.
        providerSel.value = found.provider;
        baseUrlInput.value = found.baseUrl;
        modelInput.value = model.name;
        apiKeyInput.value = '';
        authSel.value = 'none';
        lmCommand.hidden = true;
        lmStatus.textContent = `✓ ${model.name} is the AI model — ${found.baseUrl}, no API key.`;
      };
      const getBtn = el('button', { class: 'mini-btn', type: 'button', text: 'Get', title: `Download ${model.name}` });
      getBtn.onclick = async () => {
        getBtn.disabled = true;
        lmCommand.hidden = true;
        lmStatus.textContent = `Downloading ${model.name}…`;
        const result = await pullLocalModel(model.name);
        getBtn.disabled = false;
        if (result.ok) {
          lmStatus.textContent = `✓ ${model.name} is downloaded.`;
        } else if (result.reason === 'no-ollama-cli') {
          lmStatus.textContent = 'The Ollama CLI is not installed — run this to fetch the model:';
          lmCommand.textContent = result.command || `ollama pull ${model.name}`;
          lmCommand.hidden = false;
        } else {
          lmStatus.textContent = `Download failed: ${result.error || 'unknown error'}`;
        }
      };
      lmList.appendChild(el('div', { class: 'local-model' }, [
        el('div', { class: 'local-model-name', text: model.name, title: model.name }),
        el('div', { class: 'local-model-size', text: formatBytes(model.sizeBytes) }),
        el('div', { class: 'local-model-actions' }, [useBtn, getBtn]),
      ]));
    }
  };

  lmBtn.onclick = async () => {
    lmBtn.disabled = true;
    lmCommand.hidden = true;
    lmStatus.textContent = 'Looking for Ollama or LM Studio…';
    try {
      showLocalModels(await detectLocalAiDetailed());
    } catch (err) {
      lmStatus.textContent = `Detection failed: ${String(err && err.message ? err.message : err)}`;
    } finally {
      lmBtn.disabled = false;
    }
  };

  g.appendChild(el('div', { class: 'local-models' }, [
    el('div', { class: 'local-models-head' }, [
      el('span', { class: 'local-models-title', text: 'Local models' }),
      lmBtn,
    ]),
    el('div', { class: 'set-hint', text: 'Runs on this computer — no API key, no document upload.' }),
    lmStatus,
    lmCommand,
    lmList,
  ]));

  // The manual connection rows, unchanged: a local endpoint can still be
  // typed in by hand, exactly as before.
  g.appendChild(row('Provider', providerSel));
  g.appendChild(row('Base URL', baseUrlInput));
  g.appendChild(row('Model', modelInput));
  g.appendChild(row('API key', apiKeyInput,
    'Stored locally and sent only to your own endpoint.'));
  g.appendChild(row('Auth mode', authSel));

  const tempOut = el('span', { class: 'set-val', text: Number(valSub('ai', 'temperature')).toFixed(1) });
  const writeTemp = W.setSub('ai', 'temperature');
  g.appendChild(row('Temperature',
    el('div', { class: 'set-inline' }, [
      rangeInput(valSub('ai', 'temperature'), { min: '0', max: '1', step: '0.1' }, (v) => {
        tempOut.textContent = Number(v).toFixed(1);
        writeTemp(v);
      }),
      tempOut,
    ])));

  g.appendChild(row('Max pages per request',
    numberInput(valSub('ai', 'maxPagesPerRequest'), { min: '1', max: '1000', step: '1' }, W.setSub('ai', 'maxPagesPerRequest'))));
  g.appendChild(row('Smart context',
    toggle(valSub('ai', 'smartContext'), 'Rank pages by relevance', W.setSub('ai', 'smartContext'))));
  g.appendChild(row('Context budget (characters)',
    numberInput(valSub('ai', 'contextBudget'), { min: '1000', max: '200000', step: '500' }, W.setSub('ai', 'contextBudget'))));
  g.appendChild(row('Default scope',
    select(valSub('ai', 'defaultScope'), [
      ['page', 'Current page'],
      ['doc', 'Current document'],
      ['alldocs', 'All open documents'],
    ], W.setSub('ai', 'defaultScope'))));
  return g;
}

function buildTrust(W) {
  const g = group('Files & trust');
  g.appendChild(el('div', { class: 'set-hint', text: 'What a save does to your file, and what leaves your machine.' }));
  g.appendChild(row('Keep the previous version on save',
    toggle(val('backupBeforeSave'), 'Keep the previous version on save', W.set('backupBeforeSave')),
    'A save rewrites the whole file, so the revision before it is kept as name.pdf.bak — one copy of the document you are editing, replaced each save. File ▸ Restore Previous Version… puts it back.'));
  if (typeof window.api.workspaceUsage === 'function') {
    const usage = el('div', { class: 'set-hint', text: 'Stored only in this browser. You can remove working copies from the API or by clearing site data.' });
    g.appendChild(row('Keep working copies in this browser',
      toggle(val('webWorkspace'), 'Keep working copies in this browser', W.set('webWorkspace')),
      'When enabled, opened PDFs are saved into browser storage so Recent documents can reopen after a refresh. API keys are never included.'));
    g.appendChild(usage);
    window.api.workspaceUsage().then((info) => {
      usage.textContent = `${(info.usage / 1024 / 1024).toFixed(1)} MB stored of ${(info.quota / 1024 / 1024).toFixed(0)} MB available in this browser.`;
    }).catch(() => {});
  }
  g.appendChild(row('Sending document text to the AI',
    select(val('aiEgress'), [
      ['ask', 'Ask before the first upload of a session'],
      ['allow', 'Allow — every AI feature may send'],
      ['deny', 'Deny — AI that reads the document stays off'],
    ], W.set('aiEgress')),
    'Summarise, Ask, Contract review, Smart Redact, vision OCR, PDF→Word and the Agent all upload the pages they work on. Nothing is sent without this being answered.'));
  g.appendChild(row('Agent proposes an edit plan first',
    toggle(val('aiPlanFirst'), 'Agent proposes an edit plan first', W.set('aiPlanFirst')),
    'The agent shows what it intends to change — each operation with its before and after text — and waits for you to approve. Off means it edits as it works, undoable afterwards.'));
  return g;
}

function buildShortcuts(W) {
  const g = group('Shortcuts');
  const holder = el('div', { class: 'set-shortcuts' });
  let node = null;
  try {
    if (typeof W.hooks.renderShortcuts === 'function') node = W.hooks.renderShortcuts();
  } catch (e) {
    console.error('renderShortcuts hook failed:', e);
    node = null;
  }
  if (node && node.nodeType === 1) {
    holder.appendChild(node);
  } else {
    holder.appendChild(el('div', {
      class: 'set-hint',
      text: 'The keyboard shortcut list is unavailable right now.',
    }));
  }
  g.appendChild(el('div', { class: 'set-row' }, [
    el('div', { class: 'set-text' }, [
      el('div', { class: 'set-label', text: 'Keyboard shortcuts' }),
      el('div', { class: 'set-hint', text: 'Reference only — these cannot be changed here.' }),
    ]),
    el('div', { class: 'set-ctl' }, [holder]),
  ]));
  return g;
}

function buildAdvanced(W) {
  const g = group('Advanced');
  const btn = el('button', {
    class: 'mini-btn',
    type: 'button',
    text: 'Reset all settings',
    style: {
      background: 'var(--danger-soft)',
      borderColor: 'var(--danger-line)',
      color: 'var(--danger-ink)',
    },
  });
  btn.onclick = async () => {
    let ok = false;
    try {
      ok = await confirmDialog('Reset all settings back to their defaults?', {
        title: 'Reset settings',
        detail: 'Every preference, including the AI configuration, is restored. This cannot be undone.',
        okLabel: 'Reset',
        cancelLabel: 'Cancel',
        danger: true,
      });
    } catch (e) {
      console.error('confirmDialog failed:', e);
      ok = false;
    }
    if (!ok) return;
    W.reset();
    W.close(false);
  };
  g.appendChild(row('Reset', btn, 'Restores every preference to its default value.'));
  return g;
}

/* ── Public entry point ─────────────────────────────────────────────────── */

export async function openSettingsDialog(hooks = {}) {
  const H = hooks && typeof hooks === 'object' ? hooks : {};

  const call = (name) => {
    const fn = H[name];
    if (typeof fn !== 'function') return;
    try {
      fn();
    } catch (e) {
      console.error(`settings hook "${name}" failed:`, e);
    }
  };

  const refresh = (names) => (names || []).forEach(call);

  /** Writer for a top-level setting: assign, persist, then re-render. */
  const set = (key, refreshNames) => (value) => {
    try {
      settings[key] = value;
      saveSettings();
    } catch (e) {
      console.error(`settings write "${key}" failed:`, e);
    }
    refresh(refreshNames);
  };

  /** Writer for a nested setting (`ai` / `ocr`). */
  const setSub = (groupName, key, refreshNames) => (value) => {
    try {
      ensureSub(groupName)[key] = value;
      saveSettings();
    } catch (e) {
      console.error(`settings write "${groupName}.${key}" failed:`, e);
    }
    refresh(refreshNames);
  };

  let closeFn = null;

  const W = {
    hooks: H,
    set,
    setSub,
    call,
    close: (v) => { if (closeFn) closeFn(v); },
    reset: () => {
      // Every rendered section is a snapshot of the values it was built from,
      // so a reset invalidates that cache before anything is rebuilt.
      invalidate();
      // Prefer the host hook (it re-applies everything); fall back to a local
      // restore of DEFAULT_SETTINGS when the hook is not supplied.
      if (typeof H.resetAll === 'function') {
        call('resetAll');
        return;
      }
      try {
        Object.assign(settings, DEFAULT_SETTINGS, {
          ai: { ...DEFAULT_SETTINGS.ai },
          ocr: { ...DEFAULT_SETTINGS.ocr },
          colorPresets: [...DEFAULT_SETTINGS.colorPresets],
        });
        saveSettings();
      } catch (e) {
        console.error('settings reset failed:', e);
      }
      refresh(['applyTheme', 'applyChrome', 'renderRibbon', 'renderSidebar']);
    },
  };

  const SECTIONS = [
    { id: 'general', label: 'General', icon: 'settings', build: buildGeneral },
    { id: 'appearance', label: 'Appearance', icon: 'palette', build: buildAppearance },
    { id: 'layout', label: 'View & layout', icon: 'eye', build: buildLayout },
    { id: 'markup', label: 'Markup & editing', icon: 'highlight', build: buildMarkup },
    { id: 'presets', label: 'Colour presets', icon: 'palette', build: buildPresets },
    { id: 'ocr', label: 'OCR', icon: 'scan', build: buildOcr },
    { id: 'ai', label: 'AI assistant', icon: 'ai', build: buildAI },
    { id: 'trust', label: 'Files & trust', icon: 'shield', build: buildTrust },
    { id: 'shortcuts', label: 'Shortcuts', icon: 'wand', build: buildShortcuts },
    { id: 'advanced', label: 'Advanced', icon: 'info', build: buildAdvanced },
  ];

  /* ── Rendered-section cache ───────────────────────────────────────────────
     Each section is built once and kept. The dialog used to rebuild a section
     every time it was opened, which made a cross-section search impossible:
     a label only existed in the DOM while its own tab was on screen. Building
     once means the search index and the visible pane are the same nodes, so
     there is never a second, stale copy of a control behind the one on screen. */

  const sectionNodes = new Map();
  let searchIndex = [];
  let query = '';
  let hits = [];
  let currentSection = SECTIONS[0].id;

  function invalidate() {
    sectionNodes.clear();
    searchIndex = [];
    hits = [];
  }

  /** Build (once) and return the DOM of one section. */
  function sectionNode(section) {
    if (sectionNodes.has(section.id)) return sectionNodes.get(section.id);
    let node = null;
    try {
      node = section.build(W);
    } catch (e) {
      console.error(`settings section "${section.id}" failed to render:`, e);
      node = null;
    }
    if (!node) node = el('div', { class: 'set-hint', text: 'This section could not be displayed.' });
    sectionNodes.set(section.id, node);
    return node;
  }

  /**
   * Every labelled row of every section, read from the rendered DOM.
   *
   * Reading the DOM — rather than keeping a hand-written list beside it — is
   * what keeps the index true: a label edited in a build*() function is
   * searchable the moment it changes, and a setting cannot drift out of the
   * index the way a duplicated list always does.
   */
  function buildSearchIndex() {
    if (searchIndex.length) return searchIndex;
    searchIndex = [];
    for (const section of SECTIONS) {
      const node = sectionNode(section);
      const rows = node.querySelectorAll('.set-row');
      for (const row of rows) {
        const labelEl = row.querySelector('.set-label');
        const label = labelEl ? labelEl.textContent.trim() : '';
        if (!label) continue;
        const hintEl = row.querySelector('.set-hint');
        const hint = hintEl ? hintEl.textContent.trim() : '';
        const ctl = row.querySelector('.set-ctl');
        const ctlText = ctl ? ctl.textContent.replace(/\s+/g, ' ').trim() : '';
        searchIndex.push({
          section,
          sectionId: section.id,
          row,
          label,
          hint,
          /* The secondary text: the section name, the row's own hint and the
             control's own words ("Tesseract (local, default)"). */
          hay: `${section.label} ${hint} ${ctlText}`.replace(/\s+/g, ' ').trim(),
        });
      }
    }
    return searchIndex;
  }

  /** Rank every setting against the query — the same bands the command palette uses. */
  function searchRows(q) {
    const needle = String(q || '').trim().toLowerCase();
    if (!needle) return [];
    const found = [];
    for (const entry of buildSearchIndex()) {
      const s = fuzzyScore(needle, entry.label, entry.hay);
      if (!s) continue;
      /* The weakest band — the query's letters scattered anywhere in the row's
         secondary text — is noise once the query is longer than three
         characters: "tesseract" would otherwise offer "Colour presets"
         because the word happens to contain those letters in order. It stays
         for short queries, where it is how "th" finds the rows that merely
         mention a word. */
      if (s < 10000 && needle.length > 3) continue;
      found.push({ entry, s });
    }
    found.sort((a, b) => b.s - a.s);
    return found;
  }

  const nav = el('div', { class: 'settings-nav' });
  const pane = el('div', { class: 'settings-pane' });
  const shell = el('div', { class: 'settings-shell' }, [nav, pane]);
  const buttons = [];

  const searchInput = el('input', {
    class: 'set-search-input',
    type: 'search',
    placeholder: 'Search settings…',
    'aria-label': 'Search settings',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const searchCount = el('span', { class: 'set-search-count', role: 'status', 'aria-live': 'polite' });
  const searchBox = el('div', { class: 'set-search' }, [
    el('span', { class: 'set-search-ico', html: svgIcon('search', 14) }),
    searchInput,
    searchCount,
  ]);

  /** Show one section, optionally filtered down to the rows that match. */
  function renderSection(section, opts = {}) {
    const filtered = !!opts.filter && !!query.trim();
    const node = sectionNode(section);
    /* Rows that do not match are hidden, never removed: the control stays the
       same live node, so its value survives the round trip. */
    const matched = filtered
      ? new Set(hits.filter((h) => h.entry.sectionId === section.id).map((h) => h.entry.row))
      : null;
    for (const entry of searchIndex) {
      if (entry.sectionId !== section.id) continue;
      entry.row.hidden = filtered && !matched.has(entry.row);
      entry.row.classList.remove('is-hit');
    }
    pane.textContent = '';
    if (filtered) {
      const back = el('button', { class: 'set-back', type: 'button', text: '‹ All matches' });
      back.onclick = () => renderResults();
      pane.appendChild(back);
    }
    pane.appendChild(node);
    if (opts.hit) {
      const entry = searchIndex.find((e) => e.sectionId === section.id && e.label === opts.hit);
      if (entry) {
        entry.row.classList.add('is-hit');
        entry.row.scrollIntoView({ block: 'nearest' });
      }
    }
    currentSection = section.id;
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.section === section.id));
  }

  /** The results list: every matching setting, grouped by section. */
  function renderResults() {
    hits = searchRows(query);
    pane.textContent = '';
    if (!hits.length) {
      pane.appendChild(el('div', { class: 'set-hint', text: `No setting matches “${query.trim()}”.` }));
      updateNav();
      updateCount();
      return;
    }
    const groups = new Map();
    for (const hit of hits) {
      if (!groups.has(hit.entry.sectionId)) {
        groups.set(hit.entry.sectionId, { label: hit.entry.section.label, hits: [] });
      }
      groups.get(hit.entry.sectionId).hits.push(hit);
    }
    /* Sections are ordered by their strongest hit, so the setting the user
       meant sits at the top instead of under a group header further down. */
    const ordered = [...groups.values()].sort(
      (a, b) => Math.max(...b.hits.map((h) => h.s)) - Math.max(...a.hits.map((h) => h.s)));
    const list = el('div', { class: 'set-results' });
    for (const g of ordered) {
      list.appendChild(el('div', { class: 'set-results-sec', text: g.label }));
      for (const hit of g.hits) {
        const btn = el('button', { class: 'set-result', type: 'button' }, [
          el('span', { class: 'set-result-label', text: hit.entry.label }),
          hit.entry.hint ? el('span', { class: 'set-result-hint', text: hit.entry.hint }) : null,
        ]);
        btn.onclick = () => {
          renderSection(hit.entry.section, { filter: true, hit: hit.entry.label });
          updateNav();
        };
        list.appendChild(btn);
      }
    }
    pane.appendChild(list);
    updateNav();
    updateCount();
  }

  function updateCount() {
    const n = hits.length;
    searchCount.textContent = !query.trim()
      ? ''
      : n ? `${n} match${n === 1 ? '' : 'es'}` : 'No matches';
  }

  /** While searching, the rail keeps only the sections that still match. */
  function updateNav() {
    const searching = !!query.trim();
    const counts = new Map();
    if (searching) {
      for (const hit of hits) counts.set(hit.entry.sectionId, (counts.get(hit.entry.sectionId) || 0) + 1);
    }
    for (const b of buttons) {
      const n = counts.get(b.dataset.section) || 0;
      b.hidden = searching && n === 0;
      const badge = b.querySelector('.settings-nav-count');
      if (badge) {
        badge.textContent = n ? String(n) : '';
        badge.hidden = !n;
      }
    }
  }

  function applyQuery(value) {
    query = String(value == null ? '' : value);
    searchInput.value = query;
    if (query.trim()) {
      renderResults();
      return;
    }
    hits = [];
    const section = SECTIONS.find((s) => s.id === currentSection) || SECTIONS[0];
    renderSection(section);
    updateNav();
    updateCount();
  }

  searchInput.oninput = () => applyQuery(searchInput.value);

  /* Arrow keys walk the result list; Enter opens the top match. */
  const moveResult = (delta) => {
    const results = [...pane.querySelectorAll('.set-result')];
    if (!results.length) return;
    const i = results.indexOf(document.activeElement);
    const next = delta > 0
      ? Math.min(results.length - 1, i < 0 ? 0 : i + 1)
      : Math.max(0, i <= 0 ? 0 : i - 1);
    results[next].focus();
  };
  searchInput.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!pane.querySelector('.set-result')) return;
      e.preventDefault();
      moveResult(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      const first = pane.querySelector('.set-result');
      if (!first) return;
      e.preventDefault();
      first.click();
    }
  };
  pane.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (!pane.querySelector('.set-result')) return;
    e.preventDefault();
    moveResult(e.key === 'ArrowDown' ? 1 : -1);
  });

  /* Escape clears the search instead of closing the dialog. The modal's own
     Escape handler sits on `document` in the capture phase, so this listener
     has to sit on `window`: the capture phase runs window → document → … →
     target, and stopping the event at the window keeps the dialog open. */
  const onWindowKey = (e) => {
    if (e.key !== 'Escape') return;
    if (document.activeElement !== searchInput) return;
    if (!query.trim()) return;          // nothing left to clear — close instead
    e.stopPropagation();
    e.preventDefault();
    applyQuery('');
  };
  window.addEventListener('keydown', onWindowKey, true);

  SECTIONS.forEach((section) => {
    const btn = el('button', { class: 'settings-nav-btn', type: 'button' }, [
      el('span', { class: 'settings-nav-ico', html: svgIcon(section.icon, 15) }),
      el('span', { class: 'settings-nav-label', text: section.label }),
      el('span', { class: 'settings-nav-count', hidden: true }),
    ]);
    btn.dataset.section = section.id;
    btn.onclick = () => {
      if (query.trim()) renderSection(section, { filter: true });
      else renderSection(section);
      updateNav();
    };
    buttons.push(btn);
    nav.appendChild(btn);
  });

  let result;
  try {
    result = await showModal({
      title: 'Settings',
      width: 'wide',
      body: (b, api) => {
        closeFn = api.close;
        /* The search field is the first focusable element of the dialog, so
           every preference is two keystrokes away — no hunting through tabs. */
        b.appendChild(searchBox);
        b.appendChild(shell);
        renderSection(SECTIONS[0]);
      },
      buttons: [{ label: 'Done', value: true, kind: 'primary', default: true }],
    });
  } catch (e) {
    console.error('settings dialog failed:', e);
    return false;
  } finally {
    window.removeEventListener('keydown', onWindowKey, true);
  }
  return result === true;
}

export default openSettingsDialog;
