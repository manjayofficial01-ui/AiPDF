/* ── Local model discovery ───────────────────────────────────────────────
   Finding an Ollama / LM Studio server that is already running on this
   computer, and wiring one of its models into the AI settings.

   The renderer cannot reach a local server by itself: the page's CSP
   (connect-src 'self' https: data: blob:) blocks every http://localhost
   request, so the probe runs in the Electron main process and the result
   arrives over IPC. The in-page fetch below is only the fallback used where
   there is no main process to ask (the browser edition). */

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_LMSTUDIO_URL = 'http://localhost:1234';

/* Endpoint overrides for the probe. Empty in normal use; a caller that knows
   where its local server lives (a test harness, a forwarded port) can point
   the probe somewhere else without touching the panel. */
let probeOverrides = {};

/** Point the discovery probe at a specific Ollama / LM Studio base URL. */
export function setLocalAiProbeOverrides(options = {}) {
  probeOverrides = {
    ...(options.ollamaUrl ? { ollamaUrl: options.ollamaUrl } : {}),
    ...(options.lmStudioUrl ? { lmStudioUrl: options.lmStudioUrl } : {}),
  };
}

/** Forget any endpoint override — back to the standard local ports. */
export function clearLocalAiProbeOverrides() {
  probeOverrides = {};
}

async function probe(url, parse, { timeoutMs = 1500, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return null;
    return parse(await response.json());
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
function ollamaModels(json) {
  const list = Array.isArray(json?.models) ? json.models : [];
  const out = [];
  for (const item of list) {
    const name = String(item?.name || '').trim();
    if (!name) continue;
    out.push({ name, sizeBytes: toSizeBytes(item?.size) });
  }
  return out;
}

/** LM Studio /api/v0/models (or /v1/models) → [{ name, sizeBytes }]. */
function lmStudioModels(json) {
  const list = Array.isArray(json?.data) ? json.data : [];
  const out = [];
  for (const item of list) {
    const name = String(item?.id || '').trim();
    if (!name) continue;
    const state = item?.state || {};
    out.push({ name, sizeBytes: toSizeBytes(item?.sizeBytes != null ? item.sizeBytes : state.sizeBytes) });
  }
  return out;
}

/** The same model listed twice is one entry. */
function dedupe(models) {
  const seen = new Set();
  const out = [];
  for (const model of models) {
    if (seen.has(model.name)) continue;
    seen.add(model.name);
    out.push(model);
  }
  return out;
}

/**
 * Find a local model server.
 * Returns `{ provider, baseUrl, models: [{ name, sizeBytes }] }` or null.
 *
 * The main-process probe is preferred — it is the only one that can reach a
 * local server from the app (the page CSP forbids it). The in-page fetch is
 * the fallback: it is the only probe in the browser edition, and it is what
 * still answers when the main process found nothing (a page that allows it).
 */
export async function detectLocalAiDetailed(options = {}) {
  const ollamaUrl = options.ollamaUrl || probeOverrides.ollamaUrl || DEFAULT_OLLAMA_URL;
  const lmStudioUrl = options.lmStudioUrl || probeOverrides.lmStudioUrl || DEFAULT_LMSTUDIO_URL;
  const timeoutMs = options.timeoutMs || 1500;
  const fetchImpl = options.fetchImpl || fetch;
  const bridge = typeof window !== 'undefined' ? window.api : null;
  if (bridge && typeof bridge.detectLocalAi === 'function') {
    try {
      const found = await bridge.detectLocalAi({ ollamaUrl, lmStudioUrl, timeoutMs });
      const models = (Array.isArray(found?.models) ? found.models : [])
        .map((item) => ({ name: String(item?.name || '').trim(), sizeBytes: toSizeBytes(item?.sizeBytes) }))
        .filter((item) => item.name);
      if (found && models.length) return { provider: found.provider, baseUrl: found.baseUrl, models };
    } catch {
      /* Fall through to the in-page probe. */
    }
  }

  const ollamaBase = String(ollamaUrl).replace(/\/+$/, '');
  const ollama = await probe(`${ollamaBase}/api/tags`, ollamaModels, { timeoutMs, fetchImpl });
  if (ollama?.length) return { provider: 'ollama', baseUrl: `${ollamaBase}/v1`, models: dedupe(ollama) };

  const lmBase = String(lmStudioUrl).replace(/\/+$/, '');
  let lm = await probe(`${lmBase}/v1/models`, lmStudioModels, { timeoutMs, fetchImpl });
  if (!lm?.length) lm = await probe(`${lmBase}/api/v0/models`, lmStudioModels, { timeoutMs, fetchImpl });
  if (lm?.length) return { provider: 'lmstudio', baseUrl: `${lmBase}/v1`, models: dedupe(lm) };
  return null;
}

/**
 * The original, name-only shape kept for the existing callers:
 * `{ provider, baseUrl, models: ['name', …] }`.
 */
export async function detectLocalAi(options = {}) {
  const found = await detectLocalAiDetailed(options);
  if (!found) return null;
  return {
    provider: found.provider,
    baseUrl: found.baseUrl,
    models: found.models.map((model) => model.name),
  };
}

export function applyLocalAiSettings(found, current = {}) {
  if (!found?.provider || !found?.baseUrl || !found?.models?.length) throw new Error('No local AI model is available.');
  const first = found.models[0];
  return {
    ...current,
    provider: found.provider,
    baseUrl: found.baseUrl,
    model: typeof first === 'string' ? first : first?.name,
    authMode: 'none',
    apiKey: '',
  };
}

/** A byte count for display: `4.7 GB`, `312 MB`. Unknown stays unknown. */
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return 'size unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit > 0 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits)} ${units[unit]}`;
}
