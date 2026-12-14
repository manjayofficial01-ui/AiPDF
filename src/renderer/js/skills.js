/**
 * Reusable AI Skills — a local, named prompt library (Foxit "Skills").
 *
 * Pure core (normalizeSkill / BUILTIN_SKILLS / expandTemplate) is dependency
 * free so it can be unit-tested in plain Node. The UI and persistence layers
 * are thin: skills live in the same local settings store as batch recipes and
 * never leave the machine. Running a skill routes through ai.ask(), so the
 * existing consent gate and citation rendering still apply.
 */

const MAX_NAME = 60;
const MAX_PROMPT = 4000;

/** Skills shipped with the app. Users cannot delete these, but can override
 *  them by saving a custom skill with the same id (see normalizeSkills). */
export const BUILTIN_SKILLS = [
  {
    id: 'builtin:brief',
    name: 'Executive brief',
    scope: 'doc',
    prompt: 'Summarise this document for an executive reader. Give the decision, the three supporting facts, and the open risks. Cite the pages you used.',
    hint: 'One-page decision brief with page citations.',
  },
  {
    id: 'builtin:clauses',
    name: 'Key clauses',
    scope: 'doc',
    prompt: 'List the binding clauses in this document: parties, obligations, deadlines, termination and liability. Quote the exact wording and cite the page for each.',
    hint: 'Contract-style clause extraction with quotes.',
  },
  {
    id: 'builtin:questions',
    name: 'Stakeholder questions',
    scope: 'doc',
    prompt: 'Act as a skeptical reviewer. List the ten questions a stakeholder should ask before approving this document, grouped by topic, citing the relevant page for each.',
    hint: 'Review questions grounded in the document.',
  },
  {
    id: 'builtin:changes',
    name: 'What changed on this page',
    scope: 'page',
    prompt: 'Describe what this page is about in three bullets and flag anything that looks like an error, contradiction or missing information. Cite the page.',
    hint: 'Fast page-level sanity check.',
  },
];

const SCOPES = new Set(['page', 'doc', 'alldocs', 'selection']);

/** Coerce an arbitrary stored value into a valid skill, or null. */
export function normalizeSkill(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim().slice(0, 80);
  const name = String(raw.name || '').trim().slice(0, MAX_NAME);
  const prompt = String(raw.prompt || '').trim().slice(0, MAX_PROMPT);
  if (!id || !name || !prompt) return null;
  const scope = SCOPES.has(raw.scope) ? raw.scope : 'doc';
  return {
    id, name, scope, prompt,
    hint: String(raw.hint || '').trim().slice(0, 140),
    builtin: String(id).startsWith('builtin:'),
    custom: !String(id).startsWith('builtin:'),
  };
}

/** Merge built-ins with stored custom skills. A custom skill may shadow a
 *  built-in id; duplicate custom ids are dropped, first one wins. */
export function normalizeSkills(stored) {
  const out = new Map();
  for (const s of BUILTIN_SKILLS) {
    const n = normalizeSkill(s);
    if (n) out.set(n.id, n);
  }
  if (Array.isArray(stored)) {
    for (const raw of stored) {
      const n = normalizeSkill(raw);
      if (n) out.set(n.id, n);
    }
  }
  return Array.from(out.values());
}

/** Expand {{placeholders}} deterministically. Unknown keys are left intact so
 *  the user can see what was not substituted instead of silently losing it. */
export function expandTemplate(prompt, ctx = {}) {
  const map = {
    title: ctx.title || 'this document',
    page: ctx.page == null ? '1' : String(ctx.page),
    pages: ctx.pages == null ? '' : String(ctx.pages),
    selection: ctx.selection || '',
    author: ctx.author || '',
    date: ctx.date || '',
    doc: ctx.title || 'this document',
  };
  return String(prompt || '').replace(/\{\{([a-zA-Z][\w-]*)\}\}/g, (full, key) =>
    Object.prototype.hasOwnProperty.call(map, key) ? String(map[key]) : full);
}

/** Context available to a skill expansion from the active document. */
export function skillContext(doc, selection = '') {
  return {
    title: (doc && (doc.name || doc.title)) || 'this document',
    page: (doc && typeof doc.currentPage === 'number' ? doc.currentPage + 1 : 1),
    pages: (doc && doc.numPages) || 0,
    author: (doc && doc.meta && doc.meta.author) || '',
    date: new Date().toISOString().slice(0, 10),
    selection: String(selection || ''),
  };
}

/* ── UI + persistence (renderer only) ───────────────────────────────────── */

let skillsCache = null;

export async function loadSkills() {
  try {
    const raw = (await window.api.storeGet('aiSkills', null)) || [];
    skillsCache = normalizeSkills(raw);
  } catch {
    skillsCache = normalizeSkills(null);
  }
  return skillsCache;
}

export function currentSkills() {
  return (skillsCache || normalizeSkills(null)).slice();
}

async function persist(list) {
  skillsCache = normalizeSkills(list);
  // Only custom skills need persisting — built-ins come from this module.
  const custom = skillsCache.filter((s) => s.custom).map(({ id, name, scope, prompt, hint }) => ({ id, name, scope, prompt, hint }));
  try { await window.api.storeSet('aiSkills', custom); } catch { /* keep in-memory copy */ }
  return skillsCache;
}

export function upsertSkill(raw) {
  const n = normalizeSkill(raw);
  if (!n) throw new Error('A skill needs a name and a prompt.');
  if (n.builtin) throw new Error('Built-in skills cannot be edited; copy it to a new name first.');
  const list = currentSkills().filter((s) => s.id !== n.id);
  list.push(n);
  return persist(list);
}

export function deleteSkill(id) {
  return persist(currentSkills().filter((s) => s.id !== id || !s.custom));
}

/** Open the library. Returns { ran: true } when a skill was launched, so the
 *  caller knows an AI request is already in flight. */
export async function openSkillsLibrary(activeDoc, runSkill) {
  const list = await loadSkills();
  let selected = list[0] ? list[0].id : null;
  let rows = [];

  const render = () => {
    rows = [];
    for (const s of list) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'skills-row' + (s.id === selected ? ' selected' : '');
      row.setAttribute('aria-pressed', s.id === selected ? 'true' : 'false');
      row.innerHTML = '';
      const name = document.createElement('span');
      name.className = 'skills-row-name';
      name.textContent = s.name;
      const hint = document.createElement('span');
      hint.className = 'skills-row-hint';
      hint.textContent = s.hint || `${s.scope} scope`;
      row.append(name, hint);
      row.onclick = () => { selected = s.id; render(); };
      rows.push(row);
    }
    listEl.innerHTML = '';
    for (const r of rows) listEl.appendChild(r);
    const s = list.find((x) => x.id === selected);
    if (s) {
      nameInput.value = s.custom ? s.name : `${s.name} (copy)`;
      promptInput.value = s.prompt;
      scopeInput.value = s.scope;
      hintInput.value = s.hint || '';
      const editable = !!s.custom;
      nameInput.disabled = !editable;
      promptInput.disabled = !editable;
      scopeInput.disabled = !editable;
      hintInput.disabled = !editable;
      mutateBtn.textContent = editable ? 'Save changes' : 'Copy as custom skill';
      mutateBtn.disabled = false;
    }
  };

  const listEl = document.createElement('div');
  listEl.className = 'skills-list';
  listEl.setAttribute('role', 'listbox');
  listEl.setAttribute('aria-label', 'AI skills');
  const form = document.createElement('div');
  form.className = 'skills-form';
  const nameInput = input('Skill name', 'text', 'e.g. Meeting notes');
  const hintInput = input('One-line hint', 'text', 'Shown in the list');
  const scopeInput = select('Applies to', [['page', 'Current page'], ['doc', 'This document'], ['alldocs', 'All open documents'], ['selection', 'Selection']]);
  const promptInput = textarea('Prompt', 'Use {{title}}, {{page}}, {{selection}}…');
  form.append(nameInput.field, hintInput.field, scopeInput.field, promptInput.field);
  const body = document.createElement('div');
  body.className = 'skills-body';
  body.append(listEl, form);

  const mutateBtn = document.createElement('button');
  mutateBtn.type = 'button';
  mutateBtn.className = 'btn';
  mutateBtn.onclick = () => {
    const s = list.find((x) => x.id === selected);
    const id = s && s.custom ? s.id : `skill-${Date.now().toString(36)}`;
    try {
      const saved = upsertSkill({ id, name: nameInput.input.value, scope: scopeInput.select.value, prompt: promptInput.area.value, hint: hintInput.input.value });
      list.length = 0;
      for (const x of saved) list.push(x);
      selected = id;
      render();
    } catch (e) { mutateBtn.title = e.message; }
  };
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn';
  deleteBtn.textContent = 'Delete';
  deleteBtn.onclick = () => {
    const s = list.find((x) => x.id === selected);
    if (!s || !s.custom) return;
    const saved = deleteSkill(s.id);
    list.length = 0;
    for (const x of saved) list.push(x);
    selected = list[0] ? list[0].id : null;
    render();
  };
  // Management actions sit beside the form (proximity: they act on the form
  // fields) and stay live while the dialog is open. The single primary CTA
  // lives in the footer — one clear next step per view.
  const actions = document.createElement('div');
  actions.className = 'skills-actions';
  mutateBtn.textContent = 'Copy as custom skill';
  actions.append(mutateBtn, deleteBtn);
  body.appendChild(actions);

  render(); // paint the list before the modal mounts
  const doRun = () => {
    const s = list.find((x) => x.id === selected);
    if (!s) return;
    promptInput.area.blur();
    window.__aipdfSkillRun = { skill: s.id, at: Date.now() };
    if (typeof runSkill === 'function') runSkill(s, activeDoc);
  };
  const { showModal } = await import('./dialog.js');
  const answer = await showModal({
    title: 'My AI Skills',
    width: 'wide',
    body,
    buttons: [
      { label: 'Close', value: 'close', kind: 'ghost' },
      { label: 'Run skill', value: 'run', kind: 'primary', default: true },
    ],
  });
  if (answer === 'run') doRun();
  return { ran: !!window.__aipdfSkillRun };
}

function field(label, control) {
  const wrap = document.createElement('label');
  wrap.className = 'skills-field';
  const span = document.createElement('span');
  span.textContent = label;
  wrap.append(span, control);
  return { field: wrap };
}

function input(label, type, placeholder) {
  const i = document.createElement('input');
  i.type = type;
  i.className = 'input';
  i.placeholder = placeholder;
  return { ...field(label, i), input: i };
}

function textarea(label, placeholder) {
  const t = document.createElement('textarea');
  t.className = 'input skills-prompt';
  t.rows = 5;
  t.placeholder = placeholder;
  return { ...field(label, t), area: t };
}

function select(label, options) {
  const s = document.createElement('select');
  s.className = 'input';
  for (const [value, text] of options) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    s.appendChild(o);
  }
  return { ...field(label, s), select: s };
}
