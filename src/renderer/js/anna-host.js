/**
 * Anna host helpers — pure, dependency-free and unit-testable.
 *
 * Everything here is used only when the app runs inside the Anna App iframe
 * (window.AIPDF_ANNA). The desktop and plain-web editions never read these
 * tables, so their behaviour is unchanged.
 *
 * The numbers in ANNA_ENERGY are conservative Tier-1/Tier-2 estimates for the
 * "Estimated cost: N Energy" labels required by the Anna App Publishing &
 * Operating Standards (§4.2). They are re-checked against real 3-run billing
 * readings (`billedCostCU`) whenever a release gate runs.
 */

/** Estimated Energy per AI action kind (see research/05-avoidance-contracts.md AC-010). */
export const ANNA_ENERGY = Object.freeze({
  chat: 1,        // one Q&A / summary / proofread / translate / rewrite request
  followups: 1,   // suggested follow-up questions after an answer
  extract: 2,     // structured data extraction
  outline: 2,     // document outline
  contract: 2,    // contract review
  plan: 2,        // reviewable edit plan
  agent: 3,       // multi-step edit run
  visionPage: 2,  // one page image (AI-vision OCR / visual context)
  convertPage: 3, // PDF -> Word, per page
  smartRedact: 2, // PII sweep, per chunk of ~3 pages
  test: 1,        // "Test connection"
});

/** Energy above this needs an explicit custom confirmation modal (Standards §4.2). */
export const ANNA_CONFIRM_ABOVE = 20;

/** Upper bound of host LLM attempts for one user action (1 call + 1 retry). */
export const ANNA_MAX_ATTEMPTS = 2;

/** Default per-call deadline for a host completion (ms). */
export const ANNA_LLM_TIMEOUT_MS = 120000;

/** Cap the host output for routine calls so a runaway answer cannot burn Energy.
 *  8192 is the platform's synchronous llm.complete ceiling. */
export const ANNA_MAX_OUTPUT_TOKENS = 8192;

const positive = (v, fallback = 1) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Map a consent dialog's `purpose` text to an energy kind. */
export function kindFromPurpose(purpose = '') {
  const p = String(purpose).toLowerCase();
  if (!p) return 'chat';
  if (p.includes('outlin')) return 'outline';
  if (p.includes('contract') || p.includes('reviewing the contract')) return 'contract';
  if (p.includes('extract')) return 'extract';
  if (p.includes('planning') || p.includes('edit')) return 'plan';
  if (p.includes('sensitive') || p.includes('redact')) return 'smartRedact';
  if (p.includes('image') || p.includes('ocr') || p.includes('scan')) return 'vision';
  if (p.includes('rewrit')) return 'chat';
  return 'chat';
}

/**
 * Estimated Energy for one AI action.
 * @param {string} kind one of ANNA_ENERGY keys, or 'vision' | 'convert'
 * @param {{pages?: number, images?: number, chars?: number}} [info]
 * @returns {number} integer Energy estimate (>= 1)
 */
export function estimateEnergy(kind, info = {}) {
  const pages = positive(info.pages, 1);
  const images = positive(info.images, 1);
  const chars = positive(info.chars, 0);
  switch (kind) {
    case 'vision':
      return Math.max(1, Math.ceil(images)) * ANNA_ENERGY.visionPage;
    case 'convert':
      return Math.max(1, Math.ceil(pages)) * ANNA_ENERGY.convertPage;
    case 'smartRedact':
      return Math.max(1, Math.ceil(pages / 3)) * ANNA_ENERGY.smartRedact;
    case 'chat': {
      // A very large context (many pages / long text) costs one extra unit.
      const extra = pages > 6 || chars > 24000 ? 1 : 0;
      return ANNA_ENERGY.chat + extra;
    }
    default:
      return ANNA_ENERGY[kind] ?? ANNA_ENERGY.chat;
  }
}

/** Human-readable cost label used on controls and in dialogs. */
export function energyLabel(energy) {
  const n = Math.max(0, Math.round(Number(energy) || 0));
  return `Estimated cost: ${n} Energy`;
}

/** True when the estimate crosses the platform's mandatory confirmation line. */
export function needsEnergyConfirm(energy) {
  return (Number(energy) || 0) > ANNA_CONFIRM_ABOVE;
}

/* ── Error classification for the retry circuit breaker (AC-011) ────────── */

/**
 * Decide whether a host-LLM failure may be retried.
 * Quota, permission, "not implemented" and invalid-request errors are final:
 * retrying them would only drain the user's Energy for nothing.
 * @returns {{code: string, retryable: boolean, mergeSystem?: boolean}}
 */
export function classifyAnnaError(err) {
  const code = String((err && err.code) || '');
  const raw = String((err && (err.message || err)) || err || '');
  if (code === 'APP_QUOTA_EXCEEDED' || code === 'quota_exceeded' || /quota/i.test(raw)) {
    return { code: 'quota', retryable: false };
  }
  if (code === 'permission_denied' || code === 'not_implemented' || code === 'APP_NOT_GRANTED') {
    return { code: 'denied', retryable: false };
  }
  if (code === 'APP_INVALID_REQUEST' || /invalid[_ ](request|arg)/i.test(raw)) {
    return { code: 'invalid', retryable: false };
  }
  if (/role|system/i.test(raw)) return { code: 'system-role', retryable: true, mergeSystem: true };
  // A deadline that already elapsed must not be restarted: the user has waited
  // long enough, so a timeout is final and the error names what happened.
  if (code === 'APP_TIMEOUT' || /timeout|timed out|abort/i.test(raw)) return { code: 'timeout', retryable: false };
  if (code === 'APP_PROVIDER_ERROR') return { code: 'provider', retryable: true };
  return { code: 'unknown', retryable: true };
}

/** Clamp a requested output-token budget to the Anna routine ceiling. */
export function capAnnaTokens(requested) {
  const n = Number(requested);
  if (!Number.isFinite(n) || n <= 0) return ANNA_MAX_OUTPUT_TOKENS;
  return Math.min(Math.ceil(n), ANNA_MAX_OUTPUT_TOKENS);
}

/* ── EN / ZH strings for the Anna-only UI (AC-016) ──────────────────────── */

const STRINGS = {
  en: {
    energyLabel: 'Estimated cost: {n} Energy',
    energyBadge: '{n} Energy',
    energyNote: 'Estimated cost: {n} Energy per request · non-AI tools cost 0 Energy',
    energyConfirmTitle: 'Confirm Energy cost',
    energyConfirmBody: 'This action is estimated at {n} Energy, above the 20 Energy confirmation line. Nothing has been sent yet.',
    energyRun: 'Run — {n} Energy',
    energyCancel: 'Cancel',
    storageDurable: 'Saved to your Anna account',
    storageSession: 'This session only — not saved to your Anna account',
    storagePending: 'Saving to your Anna account…',
    storageFailed: 'Could not save to your Anna account — this session only',
    dialogTitle: 'AiPDF Editor',
    ok: 'OK',
    cancel: 'Cancel',
    confirm: 'Continue',
    close: 'Close dialog',
  },
  zh: {
    energyLabel: '预计消耗：{n} Energy',
    energyBadge: '约 {n} Energy',
    energyNote: '预计消耗：每次请求 {n} Energy · 非 AI 工具消耗 0 Energy',
    energyConfirmTitle: '确认 Energy 消耗',
    energyConfirmBody: '此操作预计消耗 {n} Energy，超过 20 Energy 的确认线。目前尚未发送任何内容。',
    energyRun: '运行 — {n} Energy',
    energyCancel: '取消',
    storageDurable: '已保存到你的 Anna 账户',
    storageSession: '仅本次会话有效 — 未保存到你的 Anna 账户',
    storagePending: '正在保存到你的 Anna 账户…',
    storageFailed: '无法保存到 Anna 账户 — 仅本次会话有效',
    dialogTitle: 'AiPDF Editor',
    ok: '确定',
    cancel: '取消',
    confirm: '继续',
    close: '关闭对话框',
  },
};

/** Normalise a host locale tag ('zh-CN', 'en-US') to a supported UI language. */
export function normalizeAnnaLang(lang) {
  return /^zh/i.test(String(lang || '')) ? 'zh' : 'en';
}

/** Look up an Anna UI string with {placeholders} substituted. */
export function annaT(lang, key, vars = {}) {
  const table = STRINGS[normalizeAnnaLang(lang)] || STRINGS.en;
  const template = table[key] ?? STRINGS.en[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : `{${k}}`));
}
