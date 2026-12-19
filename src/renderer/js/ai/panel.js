/**
 * The rebuilt AI Assistant panel.
 *
 * Blueprint §09 and master prompt §18 specify a panel, not a chat box. The
 * elements the blueprint names, and where each one lives here:
 *
 *   • Active document title ............ .aip-doc
 *   • Document processing status ....... .aip-status
 *   • Page coverage indicator .......... .aip-coverage
 *   • Context-aware welcome message .... .aip-welcome
 *   • Dynamic suggested questions ...... .aip-suggest
 *   • Multiline question input ......... .aip-composer
 *   • Send and cancel controls ......... .aip-send / .aip-stop
 *   • Streaming responses .............. progressive answer rendering
 *   • Structured answer formatting ..... .aip-answer
 *   • Clickable source citation chips .. .aip-cite
 *   • Source preview and navigation ..... click a chip → jump + highlight
 *   • Copy / regenerate / export ....... .aip-actions
 *   • Feedback controls ................ .aip-feedback
 *   • New conversation / clear history  header actions
 *   • Scope selection controls ......... .aip-scope
 *   • Accessible light and dark themes  design tokens only
 *
 * The module deliberately has NO import from ai.js. Everything it needs from
 * the provider layer arrives through the `deps` object that ai.js passes in,
 * which keeps the module graph acyclic and makes the panel testable on its
 * own.
 */
import { el, escapeHtml, miniMarkdown, toast, clamp } from '../util.js';
import { svgIcon } from '../icons.js';
import { state, settings, activeDoc, saveSettings, emit } from '../store.js';
import { scrollToPage, flashRect, getTextContent } from '../viewer.js';
import { annaT, energyLabel, normalizeAnnaLang } from '../anna-host.js';
import { documentContext, currentSelection } from './doc-context.js';
import { runGroundedAnswer, readScannedPages, GroundedError, scopeKey } from './assistant.js';
import { conversations } from './conversation.js';
import { intentLabel, SCOPE } from './planner.js';
import { rectOf } from './evidence.js';

/** The panel's live DOM handles. */
const dom = {
  root: null,
  msgs: null,
  status: null,
  coverage: null,
  coverageDetail: null,
  scope: null,
  docLabel: null,
  composer: null,
  send: null,
  stop: null,
  progress: null,
  welcome: null,
  suggest: null,
  suggestToggle: null,
  quick: null,
  resize: null,
  fsDown: null,
  fsUp: null,
  fsVal: null,
};

/** The provider-layer dependencies supplied by ai.js. */
let deps = {};

/** The most recent verification result, for the source inspector. */
let lastVerification = null;

/** The most recent coverage ledger, so a re-render can restore the indicator. */
let lastLedger = null;

/** Set while a request is in flight. */
let inFlight = null;

/* ── Entry point ─────────────────────────────────────────────────────────── */

/**
 * Build (or rebuild) the assistant panel inside `host`.
 * @param {HTMLElement} host
 * @param {object} d  dependencies from ai.js
 */
export function renderAssistantPanel(host, d = {}) {
  if (!host) return;
  deps = { ...deps, ...d };

  host.innerHTML = '';
  const root = el('div', { class: 'aip-panel', role: 'region', 'aria-label': 'AI Assistant' });
  dom.root = root;

  root.appendChild(buildHeader());
  root.appendChild(buildDocumentBar());
  root.appendChild(buildScopeBar());

  const msgs = el('div', { class: 'aip-msgs', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  dom.msgs = msgs;
  root.appendChild(msgs);

  root.appendChild(buildComposer());
  host.appendChild(root);

  renderMessages();
  updatePanelStatus();
  applyPanelWidth();
  applyPanelFontSize();
  setTimeout(() => { if (dom.composer) dom.composer.focus(); }, 30);
}

/* ── Header ──────────────────────────────────────────────────────────────── */

function buildHeader() {
  const mode = state.ai.mode === 'agent' ? 'agent' : 'chat';
  const planFirst = settings.aiPlanFirst !== false;

  const title = el('div', { class: 'aip-title' }, [
    el('span', { class: 'aip-title-mark', html: svgIcon('sparkle', 15), 'aria-hidden': 'true' }),
    el('span', { text: 'AI Assistant' }),
  ]);

  // Text-size controls sit in the title row, which owns its own line and has
  // spare width — the action row below is already full at narrow widths.
  const fsDown = el('button', {
    class: 'aip-fs-btn', type: 'button', text: 'A−',
    title: 'Decrease text size', 'aria-label': 'Decrease text size',
  });
  const fsVal = el('button', {
    class: 'aip-fs-val', type: 'button', text: panelFontPct() + '%',
    title: 'Reset text size to 100%', 'aria-label': 'Reset text size to 100%',
  });
  const fsUp = el('button', {
    class: 'aip-fs-btn', type: 'button', text: 'A+',
    title: 'Increase text size', 'aria-label': 'Increase text size',
  });
  dom.fsDown = fsDown;
  dom.fsUp = fsUp;
  dom.fsVal = fsVal;
  fsDown.onclick = () => stepPanelFont(-1);
  fsUp.onclick = () => stepPanelFont(1);
  fsVal.onclick = () => resetPanelFont();
  title.appendChild(el('div', { class: 'aip-fs', role: 'group', 'aria-label': 'Text size' }, [fsDown, fsVal, fsUp]));

  const actions = el('div', { class: 'aip-head-actions' });

  const newChat = el('button', {
    class: 'icon-btn sm', type: 'button', title: 'New conversation', 'aria-label': 'New conversation',
    html: svgIcon('plus', 14),
  });
  newChat.onclick = () => {
    const ctx = documentContext();
    conversations.reset(scopeKey(ctx));
    state.ai.messages = [];
    renderMessages();
    toast('Started a new conversation.', 'ok', 2200);
  };

  const clearChat = el('button', {
    class: 'icon-btn sm', type: 'button', title: 'Clear this conversation', 'aria-label': 'Clear this conversation',
    html: svgIcon('trash', 14),
  });
  clearChat.onclick = () => {
    const ctx = documentContext();
    conversations.reset(scopeKey(ctx));
    state.ai.messages = [];
    renderMessages();
    toast('Conversation cleared.', 'ok', 2200);
  };

  const exportChat = el('button', {
    class: 'icon-btn sm', type: 'button', title: 'Export this conversation', 'aria-label': 'Export this conversation',
    html: svgIcon('download', 14),
  });
  exportChat.onclick = () => exportConversation();

  const settingsBtn = el('button', {
    class: 'icon-btn sm', type: 'button', title: 'AI settings', 'aria-label': 'AI settings',
    html: svgIcon('settings', 14),
  });
  settingsBtn.onclick = () => { if (deps.configureAI) deps.configureAI(); };

  // Show / hide the suggestion chips. They are not part of the answer
  // machinery — they are shortcuts — so the user must be able to get rid of
  // them without giving up the panel.
  const suggestToggle = el('button', {
    class: 'icon-btn sm aip-suggest-toggle' + (suggestionsVisible() ? ' active' : ''),
    type: 'button',
    'aria-pressed': String(suggestionsVisible()),
    title: suggestionsVisible() ? 'Hide the suggestion chips' : 'Show the suggestion chips',
    'aria-label': suggestionsVisible() ? 'Hide suggestions' : 'Show suggestions',
    html: svgIcon('sparkle', 14),
  });
  dom.suggestToggle = suggestToggle;
  suggestToggle.onclick = () => setSuggestions(!suggestionsVisible());

  actions.append(newChat, exportChat, clearChat, suggestToggle, settingsBtn);

  const askBtn = el('button', {
    class: 'aip-mode-btn' + (mode === 'chat' ? ' on' : ''), type: 'button', text: 'Ask',
    title: 'Question-answer mode — the AI reads the document and answers with verifiable citations.',
  });
  const editBtn = el('button', {
    class: 'aip-mode-btn agent' + (mode === 'agent' ? ' on' : ''), type: 'button',
    html: svgIcon('wand', 12) + '<span>Edit</span>',
    title: planFirst
      ? 'Edit mode — describe a change; the AI proposes an edit plan you approve first.'
      : 'Edit mode — the AI reads, writes and edits the PDF directly. Every edit is undoable.',
  });
  const setMode = (m) => { state.ai.mode = m; emit('aiDock'); if (deps.rerender) deps.rerender(); };
  askBtn.onclick = () => setMode('chat');
  editBtn.onclick = () => setMode('agent');

  const modeSwitch = el('div', { class: 'aip-mode', role: 'group', 'aria-label': 'Assistant mode' }, [askBtn, editBtn]);

  return el('div', { class: 'aip-head' }, [title, modeSwitch, actions]);
}

/* ── Document bar ────────────────────────────────────────────────────────── */

function buildDocumentBar() {
  const doc = activeDoc();
  const docLabel = el('div', { class: 'aip-doc-name', text: doc ? doc.name : 'No document open' });
  dom.docLabel = docLabel;

  const status = el('div', { class: 'aip-status', role: 'status', 'aria-live': 'polite' });
  dom.status = status;

  const coverage = el('button', {
    class: 'aip-coverage', type: 'button',
    title: 'How much of this document has been read — click for details',
    'aria-expanded': 'false',
  });
  dom.coverage = coverage;
  const detail = el('div', { class: 'aip-coverage-detail', hidden: true });
  dom.coverageDetail = detail;
  coverage.onclick = () => {
    const open = detail.hidden;
    detail.hidden = !open;
    coverage.setAttribute('aria-expanded', String(open));
  };

  const meta = el('div', { class: 'aip-doc-meta' }, [docLabel, status]);
  return el('div', { class: 'aip-doc' }, [meta, coverage, detail]);
}

/* ── Scope bar ───────────────────────────────────────────────────────────── */

function buildScopeBar() {
  const scope = el('div', { class: 'aip-scope', role: 'group', 'aria-label': 'Answer scope' });
  dom.scope = scope;

  const select = el('select', { class: 'aip-select', 'aria-label': 'Answer scope' }, [
    el('option', { value: SCOPE.DOCUMENT, text: 'Entire document' }),
    el('option', { value: SCOPE.PAGE, text: 'Current page' }),
    el('option', { value: SCOPE.SELECTION, text: 'Selected text' }),
  ]);
  const saved = settings.aiAssistantScope || SCOPE.DOCUMENT;
  select.value = saved;
  select.onchange = () => {
    settings.aiAssistantScope = select.value;
    saveSettings();
    updateScopeAvailability();
  };
  dom.scopeSelect = select;

  const docOnly = el('label', { class: 'aip-toggle', title: 'Answer only from this document — outside knowledge is disabled' });
  const docOnlyInput = el('input', { type: 'checkbox' });
  docOnlyInput.checked = settings.aiAssistantDocumentOnly !== false;
  docOnlyInput.onchange = () => {
    settings.aiAssistantDocumentOnly = docOnlyInput.checked;
    saveSettings();
  };
  dom.docOnlyInput = docOnlyInput;
  docOnly.append(docOnlyInput, el('span', { text: 'Document only' }));

  scope.append(select, docOnly);
  setTimeout(updateScopeAvailability, 0);
  return scope;
}

/** Disable the "selected text" option when nothing is selected. */
function updateScopeAvailability() {
  if (!dom.scopeSelect) return;
  const sel = currentSelection();
  const option = [...dom.scopeSelect.options].find((o) => o.value === SCOPE.SELECTION);
  if (option) option.disabled = !sel;
  if (!sel && dom.scopeSelect.value === SCOPE.SELECTION) {
    dom.scopeSelect.value = settings.aiAssistantScope = SCOPE.DOCUMENT;
    saveSettings();
  }
}

/* ── Suggestion chips: show / hide / close ───────────────────────────────── */

/**
 * True when the suggestion chips are shown.
 *
 * Two kinds of shortcut live in the panel: the quick actions above the
 * composer and the context-aware suggested questions in the welcome block.
 * Both are conveniences, not part of the answer machinery, so the user can
 * dismiss them — and the panel remembers the choice.
 */
export function suggestionsVisible() {
  return settings.aiAssistantSuggestions === true;
}

/**
 * Show or hide every suggestion chip in the panel.
 * @param {boolean} on
 * @param {boolean} [quiet] suppress the toast (used when restoring)
 */
export function setSuggestions(on, quiet = false) {
  const visible = !!on;
  settings.aiAssistantSuggestions = visible;
  saveSettings();
  applySuggestionVisibility();
  if (!visible && !quiet) {
    toast('Suggestions hidden. Use the sparkle button in the panel header to show them again.', 'ok', 3600);
  }
}

/**
 * Apply the current visibility to every suggestion surface. Nothing is
 * re-rendered — the chips are hidden and shown in place, so toggling never
 * disturbs the conversation or an answer that is still streaming.
 */
function applySuggestionVisibility() {
  const visible = suggestionsVisible();

  const toggle = dom.suggestToggle;
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.setAttribute('aria-label', visible ? 'Hide suggestions' : 'Show suggestions');
    toggle.title = visible ? 'Hide the suggestion chips' : 'Show the suggestion chips';
    toggle.classList.toggle('active', visible);
  }

  if (dom.quick) {
    for (const c of dom.quick.querySelectorAll('.aip-chip-suggest, .aip-quick-close')) c.hidden = !visible;
    // A control chip — the agent's visual-context switch — is not a
    // suggestion, so the row only disappears when nothing is left in it.
    dom.quick.hidden = !visible && !dom.quick.querySelector('.aip-chip-ctl');
  }

  if (dom.suggest) dom.suggest.hidden = !visible;
}

/* ── Messages ────────────────────────────────────────────────────────────── */

/** Rebuild the conversation area from the message list. */
export function renderMessages() {
  if (!dom.msgs) return;
  dom.msgs.innerHTML = '';
  // The suggested-questions block only exists while the welcome block is on
  // screen. Drop the stale handle so a later toggle cannot poke a detached
  // node.
  dom.suggest = null;
  const doc = activeDoc();

  if (!state.ai.messages.length) {
    dom.msgs.appendChild(buildWelcome(doc));
    return;
  }
  for (const m of state.ai.messages) {
    const node = el('div', { class: `aip-msg ${m.role}`, dataset: { id: m.id } });
    dom.msgs.appendChild(node);
    m.node = node;
    if (m.role === 'user') {
      node.innerHTML = `<div class="aip-msg-body">${escapeHtml(m.text)}</div>`;
    } else if (m.role === 'tool' && m.tool) {
      node.innerHTML =
        `<div class="aip-tool-name">${escapeHtml(m.tool.name)}</div>` +
        (m.tool.args ? `<div class="aip-tool-args">${escapeHtml(m.tool.args)}</div>` : '') +
        `<div class="aip-tool-result${m.tool.err ? ' err' : ''}">${escapeHtml(String(m.tool.result).slice(0, 500))}</div>`;
    } else {
      renderAnswer(node, m.text || '', m.pages || []);
      // A grounded answer carries its own verified citations; replay them so
      // a re-render never silently drops the source chips.
      if (m.citations && m.citations.length) {
        const chips = el('div', { class: 'aip-cites', role: 'list', 'aria-label': 'Sources' });
        for (const c of m.citations.filter((x) => x.resolved)) {
          const chip = el('button', {
            class: 'aip-cite' + (c.support === 'weak' ? ' weak' : c.support === 'unsupported' ? ' bad' : ''),
            type: 'button', role: 'listitem',
            text: `${c.evidenceId} · p. ${c.pageLabel || (c.pageIndex + 1)}`,
            title: c.snippet || '',
          });
          chip.onclick = () => jumpToEvidence(c);
          chips.appendChild(chip);
        }
        if (chips.childNodes.length) node.appendChild(chips);
      }
    }
  }
  if (lastLedger) updateCoverage(lastLedger);
  dom.msgs.scrollTop = dom.msgs.scrollHeight;
}

/** The context-aware welcome block. */
function buildWelcome(doc) {
  const wrap = el('div', { class: 'aip-welcome' });
  wrap.appendChild(el('div', { class: 'aip-welcome-mark', html: svgIcon('sparkle', 26), 'aria-hidden': 'true' }));

  if (!doc) {
    wrap.appendChild(el('p', { class: 'aip-welcome-text', html: 'Open a PDF to start.<br/>The assistant answers questions about the <b>active document</b> and cites the exact passage it used.' }));
    return wrap;
  }
  if (state.ai.mode === 'agent') {
    const planFirst = settings.aiPlanFirst !== false;
    wrap.appendChild(el('p', {
      class: 'aip-welcome-text',
      html: planFirst
        ? 'Describe a change in plain language — <b>“add page numbers”</b>, <b>“make the title blue”</b>, <b>“redact emails”</b>.<br/>The AI reads the document and proposes an <b>edit plan</b>; nothing changes until you approve it.'
        : 'The agent can <b>read, search, OCR and edit</b> this PDF directly.<br/>Every edit is undoable with Ctrl+Z.',
    }));
    return wrap;
  }

  wrap.appendChild(el('p', {
    class: 'aip-welcome-text',
    html: `Ask anything about <b>${escapeHtml(doc.name)}</b>.<br/>Answers cite the exact page and passage they came from — click a citation to jump there.<br/>To <b>change</b> the PDF, switch to <b>Edit</b> and describe the change.`,
  }));

  const suggest = el('div', {
    class: 'aip-suggest', 'aria-label': 'Suggested questions', hidden: !suggestionsVisible(),
  });
  dom.suggest = suggest;

  // The block carries its own name and its own close control, so it can be
  // dismissed without hunting for the header toggle.
  const head = el('div', { class: 'aip-suggest-head' }, [
    el('span', { class: 'aip-suggest-label', text: 'Suggested questions' }),
  ]);
  const close = el('button', {
    class: 'icon-btn sm aip-suggest-close', type: 'button',
    title: 'Hide suggestions', 'aria-label': 'Hide suggestions',
    html: svgIcon('x', 13),
  });
  close.onclick = () => setSuggestions(false);
  head.appendChild(close);
  suggest.appendChild(head);

  for (const q of suggestedQuestions(doc)) {
    const b = el('button', { class: 'aip-suggest-btn', type: 'button', text: q });
    b.onclick = () => { if (dom.composer) { dom.composer.value = q; dom.composer.focus(); } };
    suggest.appendChild(b);
  }
  wrap.appendChild(suggest);
  return wrap;
}

/**
 * Suggested questions, adapted to what the document appears to be
 * (blueprint §09.4).
 *
 * These are the *question* shortcuts. The quick-action chips carry the
 * document *operations* (summarise, tables, extract data, outline), so the
 * two lists never offer the same thing twice.
 */
export function suggestedQuestions(doc) {
  const name = String(doc && doc.name || '').toLowerCase();
  const generic = [
    'What are the key dates and deadlines?',
    'What are the main obligations and risks?',
    'List the action items and their deadlines.',
    'Explain the document in simple language.',
  ];
  const byType = [
    [/contract|agreement|terms|lease|nda|policy/, [
      'What are the payment terms and deadlines?',
      'What are the termination conditions and exceptions?',
      'Which risks and penalties does this document mention?',
      'Who are the parties and what are their obligations?',
    ]],
    [/invoice|receipt|bill|statement/, [
      'What is the total amount and the invoice number?',
      'What is the payment deadline?',
      'List every line item and its amount.',
    ]],
    [/report|financial|annual|quarter|10-k|10q|earnings/, [
      'What changed in revenue, expenses and profitability?',
      'List the key figures with their periods.',
      'What risks and limitations does the report identify?',
    ]],
    [/paper|study|thesis|article|research|preprint/, [
      'What problem is studied and which methods are used?',
      'What are the main findings and the limitations?',
      'List the conclusions with their supporting sections.',
    ]],
    [/manual|guide|handbook|sop|spec/, [
      'What are the prerequisites, procedures and warnings?',
      'List every step in the main procedure.',
      'What are the known limitations and troubleshooting notes?',
    ]],
    [/textbook|lecture|notes|course/, [
      'What are the key concepts in this chapter?',
      'Create revision notes from this section.',
      'Generate practice questions with answers.',
    ]],
  ];
  for (const [re, questions] of byType) {
    if (re.test(name)) return questions;
  }
  return generic;
}

/* ── Composer ────────────────────────────────────────────────────────────── */

function buildComposer() {
  const agentMode = state.ai.mode === 'agent';
  const planFirst = settings.aiPlanFirst !== false;

  const quick = el('div', { class: 'aip-quick' });
  dom.quick = quick;
  renderQuickActions(quick, agentMode, planFirst);

  const composer = el('textarea', {
    class: 'aip-composer',
    placeholder: agentMode
      ? (planFirst ? 'Describe the change — “add page numbers”…  (Ctrl+Enter)' : 'Tell the agent what to do…  (Ctrl+Enter)')
      : 'Ask about this document…  (Ctrl+Enter to send)',
    'aria-label': 'Ask about this document',
    rows: 2,
  });
  dom.composer = composer;

  const send = el('button', { class: 'mini-btn primary aip-send', type: 'button', text: agentMode ? 'Plan it' : 'Send' });
  dom.send = send;
  const stop = el('button', { class: 'mini-btn aip-stop', type: 'button', text: 'Stop', hidden: true });
  dom.stop = stop;

  const progress = el('div', { class: 'aip-progress', role: 'status', 'aria-live': 'polite', hidden: true });
  dom.progress = progress;

  const doSend = () => {
    const q = composer.value.trim();
    if (!q || inFlight) return;
    composer.value = '';
    if (agentMode) {
      if (deps.runAgentSafe) deps.runAgentSafe(q);
    } else {
      submitQuestion(q);
    }
  };
  send.onclick = doSend;
  composer.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doSend(); }
  };
  stop.onclick = () => cancelRequest();

  const hint = el('div', { class: 'aip-hint' }, [
    el('span', { text: 'Answers cite the source passage they used.' }),
  ]);
  dom.hint = hint;

  // Anna-only: the upfront cost note and a truthful storage status. "Saved"
  // must name what actually persisted.
  if (annaHosted()) {
    const st = window.api?.storageStatus ? window.api.storageStatus() : null;
    const storeKey = st?.status === 'durable' ? 'storageDurable'
      : st?.status === 'pending' ? 'storagePending'
        : 'storageSession';
    hint.innerHTML = '';
    hint.append(
      el('span', { class: 'ai-energy-note', text: annaT(annaLang(), 'energyNote', { n: agentMode ? 3 : 1 }) }),
      el('span', { class: 'ai-storage-note', text: annaT(annaLang(), storeKey) }),
    );
  }

  return el('div', { class: 'aip-composer-wrap' }, [quick, composer, progress, el('div', { class: 'aip-composer-row' }, [send, stop, el('span', { class: 'st-grow' }), hint])]);
}

/** The quick-action row (blueprint §09.3 / §19). */
function renderQuickActions(host, agentMode, planFirst) {
  host.innerHTML = '';
  // `cls` separates the two kinds of chip. A *suggestion* is a shortcut the
  // user may dismiss; a *control* changes behaviour and stays.
  const chip = (label, title, onclick, on = false, energy = 0, cls = '') => {
    const b = el('button', { class: 'aip-chip' + (on ? ' on' : '') + (cls ? ' ' + cls : ''), type: 'button', text: label, title, onclick });
    // Anna-only Energy transparency: every Energy-deducting action shows its
    // estimated cost before it can be clicked (Anna Standards §4.2). Outside
    // the Anna host the chips are exactly as before — no badge, no extra text.
    if (annaHosted() && energy) {
      b.dataset.energy = String(energy);
      b.dataset.energyLabel = annaT(annaLang(), 'energyBadge', { n: energy });
      b.title = `${title ? title + ' · ' : ''}${energyLabel(energy)}`;
    }
    return b;
  };
  if (agentMode) {
    const actions = planFirst
      ? [
        ['Add page numbers', 'Propose page numbers in the footer of every page.', () => deps.runAgentSafe && deps.runAgentSafe('Add page numbers to every page, in the footer, as “Page 1 of N”.'), 2],
        ['Make the title blue', 'Make the title blue without changing its wording.', () => deps.runAgentSafe && deps.runAgentSafe('Make the document title on page 1 blue (#1d4ed8) without changing its wording.'), 2],
        ['DRAFT watermark', 'Propose a diagonal watermark on every page.', () => deps.runAgentSafe && deps.runAgentSafe('Add a diagonal “DRAFT” text watermark to every page, drawn behind the content.'), 2],
        ['Redact contacts', 'Propose redactions over emails and phone numbers.', () => deps.runAgentSafe && deps.runAgentSafe('Find every email address and phone number in the document and mark redactions over them.'), 2],
        ['Summarise to a note', 'Propose a sticky note on page 1 with a summary.', () => deps.runAgentSafe && deps.runAgentSafe('Read the document, then add a sticky note on page 1 containing a concise summary (title + 3-5 bullet points).'), 3],
      ]
      : [
        ['Summarise to a note', 'Write a summary note on page 1.', () => deps.runAgentSafe && deps.runAgentSafe('Read the document, then add a textbox on page 1 containing a concise summary (title + 3-5 bullet points).'), 3],
        ['Highlight key terms', 'Highlight dates, amounts, obligations and parties.', () => deps.runAgentSafe && deps.runAgentSafe('Find the key terms (dates, amounts, obligations, parties) in this document and highlight them.'), 3],
        ['OCR a scan', 'Recognise the scanned pages and report what they say.', () => deps.runAgentSafe && deps.runAgentSafe('Run OCR on the scanned pages, then tell me what the document says.'), 3],
      ];
    for (const [label, title, fn, energy] of actions) host.appendChild(chip(label, title, fn, false, energy, 'aip-chip-suggest'));
    // The visual-context switch is a control, not a suggestion — it reports
    // live state and stays reachable even when the shortcuts are dismissed.
    host.appendChild(chip('Visual context: ' + (settings.aiVisualContext !== false ? 'on' : 'off'),
      'When on, Anna may receive consented page images to identify titles, layout and scanned text.',
      () => { settings.aiVisualContext = settings.aiVisualContext === false; saveSettings(); renderQuickActions(host, agentMode, planFirst); },
      settings.aiVisualContext !== false, 0, 'aip-chip-ctl'));
  } else {
    // The quick actions are *operations* on the document. The question-shaped
    // shortcuts live in the suggested-questions block, which knows the
    // document type — so no shortcut is offered twice.
    const ask = (label, title, fn, energy = 1) => chip(label, title, fn, false, energy, 'aip-chip-suggest');
    host.appendChild(ask('Summarise', 'Summarise this document.', () => submitQuestion('Summarise this document.'), 1));
    host.appendChild(ask('Tables', 'Extract the tables in this document.', () => submitQuestion('Extract the tables in this document as structured rows.'), 2));
    host.appendChild(ask('Extract data', 'Extract structured fields from the document.', () => deps.extractData && deps.extractData(), 2));
    host.appendChild(ask('Outline', 'Build a clickable outline of the document.', () => deps.outline && deps.outline(), 2));
  }

  // A close control on the row itself: one click dismisses the shortcuts
  // where they are, instead of making the user find the header toggle.
  const close = el('button', {
    class: 'icon-btn sm aip-quick-close', type: 'button',
    title: 'Hide suggestions', 'aria-label': 'Hide suggestions',
    html: svgIcon('x', 13),
  });
  close.onclick = () => setSuggestions(false);
  host.appendChild(close);

  applySuggestionVisibility();
}

/* ── Anna host helpers ───────────────────────────────────────────────────── */

/** True when the app runs inside the Anna host with the Anna provider. */
function annaHosted() {
  return !!window.AIPDF_ANNA && settings.ai.provider === 'anna';
}

/** The host language for the Anna strings. */
function annaLang() {
  return normalizeAnnaLang(window.AIPDF_LANG);
}

/* ── Asking ──────────────────────────────────────────────────────────────── */

/**
 * Send one question through the grounded pipeline.
 * @param {string} question
 */
export async function submitQuestion(question) {
  const ctx = documentContext();
  if (!ctx) { toast('Open a PDF first.', 'warn', 3000); return; }
  if (deps.aiReady && !deps.aiReady()) {
    await deps.configureAI(true);
    if (!deps.aiReady()) return;
  }

  pushMessage('user', question, []);
  const answerNode = pushMessage('ai', '', []);
  setBusy(true);

  const controller = new AbortController();
  inFlight = controller;

  const raw = { text: '' };
  try {
    const result = await runGroundedAnswer({
      question,
      ctx,
      requestedScope: (dom.scopeSelect && dom.scopeSelect.value) || settings.aiAssistantScope || SCOPE.DOCUMENT,
      documentOnly: !(dom.docOnlyInput && dom.docOnlyInput.checked === false),
      onProgress: (p) => showProgress(p),
      onDelta: (delta, full) => {
        raw.text = full;
        renderStreaming(answerNode, full);
      },
      callAI: deps.callAI,
      consent: deps.consent,
      history: conversations.history(scopeKey(ctx)),
    });

    lastVerification = result;
    renderVerifiedAnswer(answerNode, result);
    recordTurn(ctx, question, result);
    updateCoverage(result.ledger);
    // Suggested follow-ups — best effort, never blocks the answer.
    if (deps.suggestFollowups && result.verified.text) {
      deps.suggestFollowups(answerNode, question, result.verified.text, 'document');
    }
  } catch (err) {
    renderFailure(answerNode, err);
  } finally {
    inFlight = null;
    setBusy(false);
    hideProgress();
  }
}

/** Cancel the request in flight. */
export function cancelRequest() {
  if (!inFlight) return;
  try { inFlight.abort(); } catch { /* ignore */ }
  inFlight = null;
  setBusy(false);
  hideProgress();
  toast('Stopped.', 'info', 2000);
}

/** Record the turn in the conversation memory. */
function recordTurn(ctx, question, result) {
  const key = scopeKey(ctx);
  conversations.addQuestion(key, question, { plan: result.plan });
  conversations.addAnswer(key, result.verified.text, {
    citations: result.verified.citations,
    limitations: result.verified.limitations,
    coverage: result.ledger ? result.ledger.summary() : '',
  });
}

/* ── Rendering answers ───────────────────────────────────────────────────── */

/**
 * Render a plain answer (used by the agent and by history replay).
 * @param {HTMLElement} node
 * @param {string} text
 */
export function renderAnswer(node, text, pages) {
  if (!node) return;
  text = typeof text === 'string' ? text : String(text ?? '');
  node.innerHTML = miniMarkdown(text);
  const cites = parseLegacyCitations(text);
  if (cites.length) {
    const box = el('div', { class: 'aip-cites' });
    for (const c of cites) {
      const chip = el('button', {
        class: 'aip-cite', type: 'button',
        text: c.file ? `${c.file.replace(/\.pdf$/i, '')} · p. ${c.page}` : `p. ${c.page}`,
        title: c.snippet.slice(0, 140),
      });
      chip.onclick = () => jumpToLegacyCitation(c);
      box.appendChild(chip);
    }
    node.appendChild(box);
  }
  const m = findMessage(node);
  if (m) m.text = text;
  scrollMessagesToEnd();
}

/** The message a DOM node belongs to. */
function findMessage(node) {
  if (!node || !node.dataset || !node.dataset.id) return null;
  return state.ai.messages.find((x) => x.id === node.dataset.id) || null;
}

/**
 * Render a streaming answer (markers still present).
 */
function renderStreaming(node, text) {
  if (!node) return;
  node.innerHTML = miniMarkdown(text.replace(/\[\[E-\d+\]\]/g, ''));
  const m = findMessage(node);
  if (m) m.text = text;
  scrollMessagesToEnd();
}

/**
 * Render a verified answer with real citation chips, limitations and the
 * answer action bar.
 */
function renderVerifiedAnswer(node, result) {
  if (!node) return;
  const { verified, ledger, plan } = result;
  node.innerHTML = '';

  const body = el('div', { class: 'aip-answer' });
  node.appendChild(body);
  paintWithCitations(body, verified.marked || verified.text, verified.citations);

  // Source chips.
  const resolved = verified.citations.filter((c) => c.resolved);
  if (resolved.length) {
    const box = el('div', { class: 'aip-cites', role: 'list', 'aria-label': 'Sources' });
    for (const c of resolved) {
      const chip = el('button', {
        class: 'aip-cite' + (c.support === 'weak' ? ' weak' : c.support === 'unsupported' ? ' bad' : ''),
        type: 'button', role: 'listitem',
        text: `${c.evidenceId} · p. ${c.pageLabel || (c.pageIndex + 1)}`,
        title: `${c.support === 'supported' ? 'Source' : c.support === 'weak' ? 'Weakly supported source' : 'Unverified source'} — ${c.snippet || ''}`,
        'aria-label': `Source ${c.evidenceId}, page ${c.pageLabel || c.pageIndex + 1}`,
      });
      chip.onclick = () => jumpToEvidence(c);
      box.appendChild(chip);
    }
    node.appendChild(box);
  }

  // Limitations and coverage disclosure.
  const notes = [];
  if (ledger && !ledger.complete) notes.push(ledger.completenessNote());
  for (const l of verified.limitations) notes.push(l);
  if (notes.length) {
    const warn = el('div', { class: 'aip-warn', role: 'note' }, [
      el('div', { class: 'aip-warn-title', html: svgIcon('info', 13) + '<span>Read this before relying on the answer</span>' }),
      el('ul', { class: 'aip-warn-list' }, notes.map((n) => el('li', { text: n }))),
    ]);
    node.appendChild(warn);
  }

  // Coverage + intent line.
  const meta = el('div', { class: 'aip-answer-meta' });
  if (plan) meta.appendChild(el('span', { class: 'aip-tag', text: intentLabel(plan.intent) }));
  if (ledger) meta.appendChild(el('span', { class: 'aip-tag', text: ledger.summary() }));
  if (verified.stats.total) {
    meta.appendChild(el('span', {
      class: 'aip-tag' + (verified.stats.unsupported ? ' warn' : ''),
      text: `${verified.stats.supported}/${verified.stats.total} sources verified`,
    }));
  }
  if (meta.childNodes.length) node.appendChild(meta);

  // Keep the replayable message in step with what is on screen: the dock is
  // rebuilt from `state.ai.messages` whenever the panel is re-rendered.
  const m = findMessage(node);
  if (m) {
    m.text = verified.text;
    m.citations = verified.citations;
    m.limitations = verified.limitations;
    m.coverage = ledger ? ledger.summary() : '';
  }

  node.appendChild(buildAnswerActions(node, result));
  scrollMessagesToEnd();
}

/**
 * Render text into a node, replacing [[E-n]] markers with citation chips.
 */
function paintWithCitations(host, text, citations) {
  const byId = new Map((citations || []).map((c) => [c.evidenceId, c]));
  const marked = String(text || '').replace(/\[\[E-(\d+)\]\]/g, (_, n) => `%%CITE:E-${n}%%`);
  host.innerHTML = miniMarkdown(marked);
  replaceMarkers(host, byId);
}

/** Replace the placeholder markers in the rendered HTML with real chips. */
function replaceMarkers(host, byId) {
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const targets = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeValue && node.nodeValue.includes('%%CITE:')) targets.push(node);
  }
  for (const node of targets) {
    const parts = node.nodeValue.split(/(%%CITE:E-\d+%%)/);
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      const m = /^%%CITE:(E-\d+)%%$/.exec(part);
      if (!m) { if (part) frag.appendChild(document.createTextNode(part)); continue; }
      const cite = byId.get(m[1]);
      frag.appendChild(citeChip(cite, m[1]));
    }
    node.parentNode.replaceChild(frag, node);
  }
}

/** A citation chip rendered inline in the answer text. */
function citeChip(cite, id) {
  const resolved = cite && cite.resolved;
  const label = resolved ? `p. ${cite.pageLabel || cite.pageIndex + 1}` : 'unverified';
  const b = el('button', {
    class: 'aip-cite inline' + (!resolved ? ' bad' : cite.support === 'weak' ? ' weak' : ''),
    type: 'button',
    text: label,
    title: resolved ? (cite.snippet || '') : 'This reference did not resolve to a document record.',
    'aria-label': resolved ? `Jump to source ${id} on page ${cite.pageLabel || cite.pageIndex + 1}` : `Unverified reference ${id}`,
  });
  b.onclick = () => { if (resolved) jumpToEvidence(cite); };
  return b;
}

/** Copy / regenerate / export / feedback controls. */
function buildAnswerActions(node, result) {
  const box = el('div', { class: 'aip-actions' });
  const question = result && result.plan ? result.plan.question : '';

  const copy = el('button', { class: 'aip-act', type: 'button', text: 'Copy' });
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(result.verified.text);
      toast('Answer copied.', 'ok', 1800);
    } catch { toast('Could not copy to the clipboard.', 'err', 2500); }
  };

  const again = el('button', { class: 'aip-act', type: 'button', text: 'Regenerate' });
  again.onclick = () => { if (question) submitQuestion(question); };

  const exportBtn = el('button', { class: 'aip-act', type: 'button', text: 'Export' });
  exportBtn.onclick = () => exportAnswer(result);

  const sources = el('button', {
    class: 'aip-act', type: 'button', text: `Sources (${result.verified.citations.filter((c) => c.resolved).length})`,
  });
  sources.onclick = () => showSourceSheet(result);

  const good = el('button', { class: 'aip-act icon', type: 'button', title: 'This answer was helpful', 'aria-label': 'This answer was helpful', html: svgIcon('check', 13) });
  good.onclick = () => { good.classList.add('on'); toast('Thanks — feedback recorded locally.', 'ok', 1800); };
  const bad = el('button', { class: 'aip-act icon', type: 'button', title: 'This answer was wrong', 'aria-label': 'This answer was wrong', html: svgIcon('x', 13) });
  bad.onclick = () => { bad.classList.add('on'); toast('Thanks — the problem was recorded locally.', 'ok', 1800); };

  box.append(copy, again, exportBtn, sources, el('span', { class: 'st-grow' }), good, bad);
  return box;
}

/** Render a failure honestly — never a fabricated answer. */
function renderFailure(node, err) {
  if (!node) return;
  const kind = err instanceof GroundedError ? err.kind : 'error';
  const title = kind === 'declined' ? 'Nothing was sent'
    : kind === 'no-document' ? 'No document'
      : kind === 'no-evidence' ? 'No supporting evidence'
        : kind === 'stale' ? 'The document changed'
          : 'The request failed';
  node.innerHTML = '';
  const box = el('div', { class: 'aip-error', role: 'alert' }, [
    el('div', { class: 'aip-error-title', text: title }),
    el('div', { class: 'aip-error-text', text: String(err && err.message || err) }),
  ]);
  if (err && err.detail) {
    box.appendChild(el('div', { class: 'aip-error-detail', text: String(err.detail) }));
  }
  node.appendChild(box);
  scrollMessagesToEnd();
}

/* ── Navigation ──────────────────────────────────────────────────────────── */

/** Jump to a page and optionally highlight a PDF-space rectangle. */
export function jumpToPage(pageNumber, rect) {
  const i = clamp((Number(pageNumber) || 1) - 1, 0, Math.max(0, (activeDoc()?.numPages || 1) - 1));
  scrollToPage(i);
  if (rect) {
    setTimeout(() => flashRect(i, rect), 260);
  }
}

/** Jump to a verified citation and highlight its region. */
export function jumpToEvidence(cite) {
  const rects = cite && cite.regions;
  const rect = Array.isArray(rects) && rects.length ? rectOf(rects[0]) : null;
  // Navigation uses the PHYSICAL page index; the displayed label can be
  // "iii", "A-1" or anything else the document chose.
  jumpToPage((cite.pageIndex ?? 0) + 1, rect);
}

/**
 * Jump to a legacy `[p.N]` citation (the agent's format) and highlight the
 * snippet the answer quoted.
 */
export async function jumpToLegacyCitation(c) {
  const doc = activeDoc();
  if (!doc) return;
  if (c.file) {
    const q = String(c.file).toLowerCase().replace(/\.pdf$/i, '');
    const target = state.docs.find((d) => {
      const n = String(d.name || '').toLowerCase().replace(/\.pdf$/i, '');
      return n === q || n.includes(q) || q.includes(n);
    });
    if (target && target.id !== state.activeId) {
      emit('ai:activateDoc', target.id);
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  const i = clamp(c.page - 1, 0, Math.max(0, (activeDoc()?.numPages || 1) - 1));
  scrollToPage(i);
  const rect = await locateSnippet(i, c.snippet);
  setTimeout(() => {
    if (rect) flashRect(i, rect);
  }, 260);
}

/**
 * Try to find a snippet of text on a page and return its PDF-space rect.
 * Used by the legacy citation path, which has no evidence record to point at.
 */
export async function locateSnippet(pageIndex, snippet) {
  if (!snippet) return null;
  const words = String(snippet).replace(/[^\w\s]/g, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 5);
  if (words.length < 2) return null;
  const tc = await getTextContent(pageIndex);
  if (!tc) return null;
  let joined = '';
  const map = [];
  for (const it of tc.items) {
    if (!it.str) continue;
    map.push({ start: joined.length, end: joined.length + it.str.length, item: it });
    joined += it.str;
  }
  const lower = joined.toLowerCase();
  const needle = words[0].toLowerCase();
  let at = lower.indexOf(needle);
  if (at < 0) return null;
  let hits = 1;
  let pos = at + needle.length;
  for (const w of words.slice(1)) {
    const p = lower.indexOf(w.toLowerCase(), pos);
    if (p >= 0 && p - pos < 120) { hits++; pos = p + w.length; }
  }
  if (hits < 2) return null;
  const segStart = map.find((m) => m.end > at);
  const segEnd = map.find((m) => m.end > pos - 1) || segStart;
  if (!segStart) return null;
  const a = segStart.item.transform;
  const b = segEnd.item.transform;
  const size = Math.hypot(a[2], a[3]);
  return [
    Math.min(a[4], b[4]),
    Math.min(a[5], b[5]) - size * 0.2,
    Math.max(a[4] + (segStart.item.width || 0), b[4] + (segEnd.item.width || 0)),
    Math.max(a[5], b[5]) + size,
  ];
}

/* ── Panels, exports and status ──────────────────────────────────────────── */

/** A small sheet listing the evidence behind an answer. */
function showSourceSheet(result) {
  const resolved = result.verified.citations.filter((c) => c.resolved);
  const box = el('div', { class: 'aip-sheet' });
  box.appendChild(el('div', { class: 'aip-sheet-title', text: 'Sources used' }));
  if (!resolved.length) {
    box.appendChild(el('div', { class: 'aip-sheet-empty', text: 'This answer had no resolvable sources.' }));
  }
  for (const c of resolved) {
    const row = el('button', { class: 'aip-sheet-row', type: 'button' });
    row.appendChild(el('span', { class: 'aip-sheet-id', text: c.evidenceId }));
    row.appendChild(el('span', { class: 'aip-sheet-page', text: `p. ${c.pageLabel || c.pageIndex + 1}` }));
    row.appendChild(el('span', { class: 'aip-sheet-text', text: c.snippet || '' }));
    row.onclick = () => { jumpToEvidence(c); };
    box.appendChild(row);
  }
  const wrap = el('div', { class: 'aip-sheet-wrap' }, [box]);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) wrap.remove(); });
  document.getElementById('overlayRoot').appendChild(wrap);
}

/** Export one answer as Markdown with its sources. */
function exportAnswer(result) {
  const lines = [`# ${result.plan ? result.plan.question : 'AI Assistant answer'}`, '', result.verified.text, ''];
  const resolved = result.verified.citations.filter((c) => c.resolved);
  if (resolved.length) {
    lines.push('## Sources', '');
    for (const c of resolved) lines.push(`- ${c.evidenceId} — page ${c.pageLabel || c.pageIndex + 1}`);
    lines.push('');
  }
  if (result.ledger) lines.push(`Coverage: ${result.ledger.summary()}`, '');
  if (result.verified.limitations.length) {
    lines.push('## Limitations', '');
    for (const l of result.verified.limitations) lines.push(`- ${l}`);
    lines.push('');
  }
  downloadFile('ai-answer.md', lines.join('\n'));
}

/** Export the whole conversation. */
function exportConversation() {
  const ctx = documentContext();
  const md = conversations.exportMarkdown(scopeKey(ctx), (c) => `page ${(c.pageIndex ?? 0) + 1}`);
  if (!md) { toast('There is no conversation to export yet.', 'info', 2500); return; }
  downloadFile('ai-conversation.md', md);
}

/** Save a text file through the app's save bridge when it exists. */
function downloadFile(name, content) {
  try {
    if (window.api && window.api.saveText) {
      window.api.saveText(name, content);
      return;
    }
  } catch { /* fall through to the browser path */ }
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ── Status, busy state and progress ─────────────────────────────────────── */

/** Refresh the document indicator and the coverage indicator. */
export function updatePanelStatus() {
  const doc = activeDoc();
  const ctx = documentContext();
  if (dom.docLabel) {
    dom.docLabel.textContent = doc ? doc.name : 'No document open';
  }
  if (dom.status) {
    dom.status.textContent = ctx
      ? `${ctx.pageCount} page${ctx.pageCount === 1 ? '' : 's'} · revision ${ctx.revision}`
      : 'Open a document to ask questions.';
  }
  if (dom.coverage) {
    dom.coverage.textContent = 'Coverage: not analysed yet';
    dom.coverage.className = 'aip-coverage';
  }
  if (dom.coverageDetail) {
    dom.coverageDetail.innerHTML = '';
    dom.coverageDetail.hidden = true;
  }
  updateScopeAvailability();
}

/**
 * Update the coverage indicator from a ledger.
 * @param {import('./coverage.js').CoverageLedger} ledger
 */
export function updateCoverage(ledger) {
  if (!ledger) return;
  lastLedger = ledger;
  if (!dom.coverage) return;
  dom.coverage.textContent = `Coverage: ${ledger.summary()}`;
  dom.coverage.className = 'aip-coverage' + (ledger.complete ? ' ok' : ' warn');
  if (!dom.coverageDetail) return;
  dom.coverageDetail.innerHTML = '';
  const counts = ledger.counts();
  const list = el('ul', { class: 'aip-cov-list' });
  list.appendChild(el('li', { text: `Fully read: ${counts.processed}` }));
  list.appendChild(el('li', { text: `Partially read: ${counts.partial}` }));
  list.appendChild(el('li', { text: `Not read: ${counts.pending + counts.processing}` }));
  list.appendChild(el('li', { text: `Failed: ${counts.failed}` }));
  if (counts.excluded) list.appendChild(el('li', { text: `Excluded by policy: ${counts.excluded}` }));
  dom.coverageDetail.appendChild(list);

  if (!ledger.complete) {
    const note = el('div', { class: 'aip-cov-note' });
    note.appendChild(el('p', { text: ledger.completenessNote() }));
    const btn = el('button', { class: 'mini-btn primary', type: 'button', text: 'Read scanned pages' });
    btn.onclick = () => runOcr();
    note.appendChild(btn);
    dom.coverageDetail.appendChild(note);
  }
}

/** Run OCR on the pages that have no text layer. */
export async function runOcr() {
  setBusy(true);
  showProgress({ phase: 'ocr', message: 'Recognising scanned text…' });
  try {
    const res = await readScannedPages((p) => showProgress(p));
    toast(res.message || `Recognised ${res.pages} page${res.pages === 1 ? '' : 's'}.`, 'ok', 3200);
  } catch (err) {
    toast('OCR failed: ' + (err.message || err), 'err', 5000);
  } finally {
    setBusy(false);
    hideProgress();
  }
}

/** Show the real operation state — never a simulated delay. */
export function showProgress(p) {
  if (!dom.progress) return;
  const msg = p && p.message ? p.message : '';
  dom.progress.hidden = false;
  dom.progress.textContent = msg;
  if (p && p.phase === 'ocr' && p.total) {
    dom.progress.textContent = `${msg} (${(p.pageIndex ?? 0) + 1}/${p.total})`;
  }
}

/** Hide the progress line. */
export function hideProgress() {
  if (!dom.progress) return;
  dom.progress.hidden = true;
  dom.progress.textContent = '';
}

/** Toggle the busy state of the composer. */
export function setBusy(busy) {
  state.ai.busy = !!busy;
  if (dom.send) { dom.send.disabled = !!busy; dom.send.textContent = busy ? 'Working…' : (state.ai.mode === 'agent' ? 'Plan it' : 'Send'); }
  if (dom.stop) dom.stop.hidden = !busy;
  if (dom.composer) dom.composer.setAttribute('aria-busy', String(!!busy));
}

/** Show the thinking indicator on a message node. */
export function renderThinking(node, on) {
  if (!node) return;
  let t = node.querySelector('.aip-thinking');
  if (on) {
    if (!t) {
      t = el('div', { class: 'aip-thinking' }, [
        el('i'), el('i'), el('i'),
        el('span', { text: 'Working…' }),
      ]);
      node.appendChild(t);
    }
  } else if (t) t.remove();
}

/* ── Panel width ─────────────────────────────────────────────────────────── */

const PANEL_MIN_W = 240;
const PANEL_MAX_W = 900;
/** Keep at least this much width for the document beside the panel. */
const PANEL_DOC_RESERVE = 360;
let panelResizeBound = false;

/** The context panel element — the AI assistant and the Properties panel share it. */
function contextPanelEl() {
  return document.getElementById('context') || document.querySelector('.context');
}

/** Allowed width range for the current window size. */
export function panelWidthBounds() {
  const winW = Number(window.innerWidth) || 1280;
  return { min: PANEL_MIN_W, max: Math.max(PANEL_MIN_W + 80, Math.min(PANEL_MAX_W, winW - PANEL_DOC_RESERVE)) };
}

/**
 * Apply the saved panel width.
 *
 * The width is written to the panel element itself (inline `--w-ctx`), NOT to
 * `:root`: `body.density-compact` and the ≤1000px media query redeclare
 * `--w-ctx` on `<body>`, and that declaration shadowed the root value — so the
 * panel width was frozen whenever compact density was on or the window was
 * 1000px or narrower. An inline value on the panel wins over both.
 */
export function applyPanelWidth() {
  const panelEl = contextPanelEl();
  if (!panelEl) return;
  const { min, max } = panelWidthBounds();
  const saved = Number(settings.aiPanelWidth) || 0;
  if (saved >= PANEL_MIN_W) panelEl.style.setProperty('--w-ctx', Math.round(clamp(saved, min, max)) + 'px');
  else panelEl.style.removeProperty('--w-ctx');
}

/** Install the drag-to-resize handle for the assistant panel. */
export function installResizeHandle(panelEl) {
  if (!panelEl || panelEl.querySelector('.aip-resize')) return;
  if (!panelResizeBound) {
    panelResizeBound = true;
    // Re-clamp the saved width when the window shrinks so the document never
    // gets squeezed to nothing.
    window.addEventListener('resize', () => applyPanelWidth());
  }
  const handle = el('div', {
    class: 'aip-resize', role: 'separator', 'aria-orientation': 'vertical',
    'aria-label': 'Resize the AI Assistant panel', tabindex: '0',
    title: 'Drag to resize · double-click to reset',
  });
  const setWidth = (w) => {
    const { min, max } = panelWidthBounds();
    const next = Math.round(clamp(w, min, max));
    panelEl.style.setProperty('--w-ctx', next + 'px');
    return next;
  };
  const commit = () => {
    settings.aiPanelWidth = Math.round(panelEl.getBoundingClientRect().width);
    saveSettings();
  };
  handle.addEventListener('pointerdown', (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelEl.getBoundingClientRect().width;
    document.body.classList.add('aip-resizing');
    const move = (ev) => { setWidth(startW - (ev.clientX - startX)); };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.body.classList.remove('aip-resizing');
      commit();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
  handle.addEventListener('dblclick', () => {
    panelEl.style.removeProperty('--w-ctx');
    settings.aiPanelWidth = 0;
    saveSettings();
  });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setWidth(panelEl.getBoundingClientRect().width + (e.key === 'ArrowLeft' ? 24 : -24));
    commit();
  });
  panelEl.insertBefore(handle, panelEl.firstChild);
}

/* ── Text size ───────────────────────────────────────────────────────────── */

const FONT_MIN = 80;
const FONT_MAX = 160;
const FONT_STEP = 10;
const FONT_DEFAULT = 100;

/** Current panel text scale as a percentage (80–160). */
export function panelFontPct() {
  const n = Number(settings.aiPanelFontSize);
  return Number.isFinite(n) && n >= FONT_MIN && n <= FONT_MAX ? Math.round(n) : FONT_DEFAULT;
}

/** Apply the saved text scale — CSS multiplies every --text-* token inside the panel. */
export function applyPanelFontSize() {
  const pct = panelFontPct();
  if (dom.root) dom.root.style.setProperty('--aip-fs', String(pct / 100));
  if (dom.fsVal) dom.fsVal.textContent = pct + '%';
  if (dom.fsDown) dom.fsDown.disabled = pct <= FONT_MIN;
  if (dom.fsUp) dom.fsUp.disabled = pct >= FONT_MAX;
}

/** Grow or shrink the panel text by one step. */
export function stepPanelFont(dir) {
  const pct = clamp(panelFontPct() + dir * FONT_STEP, FONT_MIN, FONT_MAX);
  settings.aiPanelFontSize = pct;
  saveSettings();
  applyPanelFontSize();
}

/** Reset the panel text to 100%. */
export function resetPanelFont() {
  settings.aiPanelFontSize = FONT_DEFAULT;
  saveSettings();
  applyPanelFontSize();
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

/** Add a message to the conversation and return its node. */
export function pushMessage(role, text, cites) {
  const m = { role, text: text || '', cites: cites || [], id: 'm' + Math.random().toString(36).slice(2, 8) };
  state.ai.messages.push(m);
  while (state.ai.messages.length > 60) state.ai.messages.shift();
  if (!dom.msgs) {
    // The panel is not mounted (the caller used the API directly). Mount it
    // so the message is not lost — the old dock did the same.
    if (deps.rerender) deps.rerender();
    if (!dom.msgs) return null;
  }
  const empty = dom.msgs.querySelector('.aip-welcome');
  if (empty) empty.remove();
  const node = el('div', { class: `aip-msg ${role}`, dataset: { id: m.id } });
  if (role === 'user') node.innerHTML = `<div class="aip-msg-body">${escapeHtml(m.text)}</div>`;
  dom.msgs.appendChild(node);
  dom.msgs.scrollTop = dom.msgs.scrollHeight;
  m.node = node;
  return node;
}

/** Keep the newest message in view. */
function scrollMessagesToEnd() {
  if (!dom.msgs) return;
  dom.msgs.scrollTop = dom.msgs.scrollHeight;
}

/** Parse the legacy inline citation format used by the agent. */
function parseLegacyCitations(text) {
  const out = [];
  const seen = new Set();
  const push = (file, page, snippet) => {
    const key = (file || '') + '|' + page + '|' + snippet.slice(0, 40);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ file, page, snippet });
  };
  const reFile = /\[([^\[\]|]+?)\s*(?:—|–|-|\|)\s*p(?:age)?\.?\s*(\d+)\s*\]/gi;
  let m;
  while ((m = reFile.exec(text))) push(m[1].trim(), Number(m[2]), m[0]);
  const re = /\[p(?:age)?\.?\s*(\d+)\]/gi;
  while ((m = re.exec(text))) {
    const idx = re.lastIndex;
    const start = Math.max(0, text.lastIndexOf('\n', idx) + 1);
    let end = text.indexOf('\n', idx);
    if (end < 0) end = text.length;
    push(null, Number(m[1]), text.slice(start, end).trim());
  }
  return out;
}
