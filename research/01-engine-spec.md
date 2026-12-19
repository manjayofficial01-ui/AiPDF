# 01 — Engine Spec: Core Map, Ceilings, Primitives, Scorecard

**Target:** AiPDF Editor — Anna App edition · **RUN_DATE:** 2026-12-15 · **Source studied:** v2.31.3 (`src/renderer/js`, 61 modules) + Anna platform docs (2026-12 revisions)

---

## 1. Core Engine Map

**Core engine (Tier 0):** the in-bundle **verified save loop** — the only loop that, if it fails, makes the app worthless:
`open bytes → pdf.js parse + render → object model + text-block model → typed transform (text edit / annotation / redaction / OCR / page ops) → @cantoo/pdf-lib rebuild → pdf.js independent re-parse verification → audit-before-write → commit saved state → save`.

**Subsystem tiers** (Value Impact 1–5 × Differentiation Room 1–5):

| # | Subsystem | Tier | Value | Diff. | Why |
|---|---|---|---|---|---|
| 1 | Parse/render/geometry (pdf.js worker, viewport transform, text layer, thumbnails) | **T0** | 5 | 2 | Everything depends on correct geometry |
| 2 | Write/rebuild (@cantoo/pdf-lib: pages, annotations, content-stream ops, fonts, encryption, OCG) | **T0** | 5 | 4 | Saved bytes are the product |
| 3 | Save verification & commit (`auditBeforeWrite`, `commitSavedBytes`, `rebaseHistory`, independent re-parse) | **T0** | 5 | 5 | The moat; round-2 rejection lived here |
| 4 | Text-block / table model (glyph boxes, excision vs cover, cell scoping) | **T0** | 5 | 4 | Direct editing quality |
| 5 | OCR (tesseract.js worker, language packs, region OCR, text layer) | **T0** | 4 | 3 | Offline 0-Energy capability |
| 6 | Verified redaction (`redaction.js`, `redactproof.js`) | **T0** | 5 | 4 | Trust + safety critical |
| 7 | AI edit-plan engine (`editplan.js`, `agent.js`: propose → resolve → approve → apply → verify → commit) | **T0** | 4 | 5 | Hybrid-control differentiator |
| 8 | Host-AI transport & consent (`web-shim.js` anna branch, `ai.js`) | **T0** | 4 | 3 | Only path to Energy spend; must be metered and bounded |
| 9 | Persistence & recovery (history/undo, APS state, recents, version timeline) | **T0** | 4 | 2 | Truthful "Saved"; cross-device |
| 10 | Annotations & forms (appearance streams, AcroForm, comments) | T1 | 4 | 2 | Table stakes |
| 11 | Page organisation, layers/OCG, stamps/watermarks/Bates | T1 | 3 | 2 | Table stakes |
| 12 | Search / compare / conversions (PDF→Word etc.) / batch | T1 | 3 | 2 | Amplifiers |
| 13 | Forensics + accessibility audit | T1 | 3 | 4 | White space (S5) |
| 14 | Read-aloud (local speech synthesis) | T1 | 2 | 1 | Nice-to-have |
| 15 | UI shell (ribbon, dialogs, sidebar, themes, command palette, responsive) | T2 | 3 | 1 | Engine control surface |
| 16 | Packaging (bundle, manifest, CSP, icons, listing, i18n) | T3 | 2 | 1 | Delivery |

Core-engine share of research effort: **~72%** (Phases 1–4 depth on rows 1–9).

## 2. Constraints (locked)

**Anna OS runtime (primary sources: `anna.partners/developers/apps/app-ui-bundle.md` rev 2026-12-01; `app-ui-manifest.md`; `app-ui-host-api.md`; `app-ui-sdk.md`; App Publishing & Operating Standards v1.0 eff. 2026-12-09):**

- Bundle: ≤ **50 MB** total, ≤ **2,000** files, ≤ **10 MB** per file, paths `^[A-Za-z0-9_./\-]+$`.
- CSP: `default-src 'none'; script-src 'self' <sdk-origin>`; no inline `<script>`; no `'unsafe-eval'`; `'wasm-unsafe-eval'` only via `csp_overrides.script-src`; `style-src 'self' 'unsafe-inline'`; `worker-src 'self' blob:`.
- Iframe sandbox: **no `allow-modals`** → `window.alert/confirm/prompt` are silent no-ops; custom HTML/CSS/JS modals required (incl. `> 20 Energy` confirmation).
- No cross-origin isolation → no `SharedArrayBuffer` → **single-threaded WASM only**.
- View: `min_size.h ≤ 600` (ours 1000×600), `min_size.w ≤ 1024`, default 1440×900; responsive scroll min→max.
- Entry HTML iframe-only (`403 must_be_iframed`); per-app origin may replace host origin → browser storage is not durable; persist via `anna.storage` with explicit `scope` (KV ≤ ~64 KB/value reference; `runtime_state` ≤ 256 KB in dev); large binaries → `files/*`/`upload.*`.
- Energy tiers: Tier 0 non-AI = **0 Energy**; Tier 1 routine AI **≤ 1–5 Energy/task**; Tier 2 multi-step **≤ 20 Energy/workflow**; 3-run average ±15%; upfront estimate on every Energy-deducting control; `> 20 Energy` modal; retry circuit breakers; progress feedback for calls > 3 s.
- Review: 3 cycles per release (1 initial + up to 2 revisions), then 14-day cooldown; rejection → fix → push + sync-meta → cut higher SemVer → submit-review.

**Product constraints:** single user; local-first parsing/editing; no accounts, no pricing code in-app; AI never silently changes the document; files opened/saved through browser file dialogs / File System Access API with download fallback.

**Explicit non-goals (v1 of this cycle):** server-side rendering, multi-user collaboration, real-time co-editing, cloud document library, mobile form factor (`form_factors` stays desktop), Executa tools, e-signature workflows, OCR language expansion beyond eng/hin/nep packs.

## 3. Personal-Project Asymmetries (exploited)

1. **Single-user in-bundle local-first engine** — no server round-trip, no multi-tenant limits, no rate-limit politeness; the whole PDF engine runs in the iframe and verification re-parses in-process. Competitors with server engines (Stirling, Adobe, Smallpdf) cannot make a zero-network, zero-Energy promise.
2. **Zero legacy** — Chromium-only modern APIs (ES modules, `showSaveFilePicker`, `OffscreenCanvas` where useful, WASM SIMD single-thread, `pdf.js` worker) and no Windows-7/enterprise-proxy shims; the shared renderer already runs in three shells (Electron, web, Anna).
3. **Host LLM without keys or billing code** — Anna meters Energy; we ship zero provider-key management and zero billing logic, and the same renderer keeps BYOK providers opt-in for the web/desktop editions.

## 4. Theoretical Ceilings

| Primitive | Ceiling argument | Ceiling (order of magnitude) |
|---|---|---|
| Parse + text extract | pdf.js worker parse is O(objects); a 3 KB, 3-page fixture is dominated by worker/module warm-up (measured 149.6 ms cold in Node) | Warm parse < 30 ms; cold ≤ 150 ms |
| Rebuild + save | Full serialise of in-memory objects; 3 KB doc ≈ 3 K object graph; 201-page blank doc measured 126.3 ms (Node) | ~1–3 ms/page for text-light docs; bandwidth-bound for image-heavy docs |
| Independent re-parse verify | Second parse of output bytes (measured 15.9 ms for 201 pages in Node) | ≤ 20% of save time; ≤ 100 ms for 200 pages |
| First page render | Canvas rasterisation at device pixel ratio; bounded by canvas fill rate + font loading | ≤ 1.5 s first page on reference laptop; ≤ 100 ms/zoom step after warm |
| OCR | Single-thread WASM LSTM, 200 DPI letter page ≈ 8.5 MP → feature extraction + LSTM decode | 1–4 s/page at 200 DPI (single thread) |
| AI edit plan | Host LLM latency (network-bound) + local resolution against block model (O(blocks)) | Local resolution < 50 ms; latency dominated by host model |
| Bundle transfer | Immutable cache, 31–34 MB / ~300 files; first load is parallel fetch + parse | Cold start ≤ 2.5 s on reference hardware |

## 5. Primitive Decomposition & Criticality (80/20)

`Criticality = Severity(1–5) × Frequency(1–5) × Irreversibility(1–3)` (3 = silent data loss/corruption).

| Rank | Atomic primitive | S | F | I | Crit. | Vital? |
|---|---|---|---|---|---|---|
| 1 | **Save verification & truthful "Saved"** (independent re-parse, audit-before-write) | 5 | 4 | 3 | **60** | ● |
| 2 | **Write/rebuild fidelity** (pages, content-stream ops, annotations, fonts, OCG) | 5 | 4 | 3 | **60** | ● |
| 3 | **Text excision/cover + replacement append** (never early-return after wash) | 5 | 3 | 3 | **45** | ● |
| 4 | **Saved-state commit & rebase** (`commitSavedBytes`, `rebaseHistory`, clear `autoOutline`, proxies) | 5 | 3 | 3 | **45** | ● |
| 5 | Verified redaction (mark → sanitize → byte-level check) | 5 | 2 | 3 | 30 | ● |
| 6 | Parse/object-graph load (pdf.js worker, error recovery on damaged PDFs) | 5 | 5 | 1 | 25 | ● |
| 7 | Annotation CRUD + appearance streams + geometry under rotation/zoom | 4 | 4 | 2 | 32 | ○ |
| 8 | Undo/redo history integrity (single-commit plan semantics) | 4 | 4 | 2 | 32 | ○ |
| 9 | AI plan → resolve → approve → apply → verify → commit | 4 | 3 | 2 | 24 | ○ |
| 10 | Text-block / glyph-box / table model | 4 | 5 | 1 | 20 | ○ |
| 11 | Render + coordinate mapping | 4 | 5 | 1 | 20 | ○ |
| 12 | Font resolution / embedding / subsetting (CJK, non-Latin-1, damaged cmap) | 4 | 3 | 2 | 24 | ○ |
| 13 | OCR (worker, packs, region OCR, text layer placement) | 4 | 3 | 2 | 24 | ○ |
| 14 | Page structure ops + OCG layers | 4 | 3 | 2 | 24 | ○ |
| 15 | Persistence (APS state, recents, version timeline) | 3 | 4 | 2 | 24 | ○ |
| 16 | Host-LLM transport (consent, mapping, quota errors, circuit breaker) | 4 | 3 | 1 | 12 | ○ |
| 17 | Encryption / permissions | 5 | 1 | 2 | 10 | ○ |
| 18 | Search / find index | 3 | 4 | 1 | 12 | ○ |

**Vital few (top 20% = rows 1–4 + 5–6):** save verification, rebuild fidelity, excision/cover, saved-state commit, verified redaction, parse load. These get the benchmark, the Avoidance Contracts, and first place in the build order.

## 6. Feynman Pass (≤300 words, zero jargon)

A PDF is a set of numbered objects with an index at the end. When you open one, the app reads that index and draws each page on a canvas; it also reads every piece of text together with its position so the app knows "this phrase sits here on this page". That position map is what lets a click pick the right paragraph, and it is what an edit is checked against.

When you change something, the app does not paint over the screen and hope. It records a typed change — "replace this exact phrase with that one", "rotate page two", "add these marks" — and applies it to the file's objects. Then it builds a brand-new copy of the whole file. Old text that was replaced is cut out of the page's drawing instructions; when cutting is unsafe (for example inside a shared template), the app paints an opaque patch and says so. New text is appended after the patch. Annotations, forms and layers are added as real file objects.

Before you are told "Saved", the app reads its own new file back with a second, independent reader. It checks that the page count and rotations are unchanged, that the new phrase is present and the old one is gone, and that the file is not damaged. If any check fails, the save is blocked and you are told why. Only then does the app replace the working copy with the new one and reset its undo baseline, so a second save cannot apply the same change twice.

Everything that is not AI — reading, editing, marking, redacting, recognising scanned text, saving — runs on your machine inside the app window and costs no Energy. AI only proposes plans; you approve them, and every proposal shows what it will cost before it runs.

*(246 words.)*

## 7. Engine Scorecard (committed stakes)

| # | Vital primitive | Metric & unit | Best competitor baseline (sourced) | Theoretical ceiling | Our target | Measurement method |
|---|---|---|---|---|---|---|
| 1 | Saved-edit assertion pass rate | % of trials where saved bytes contain the new text and not the old | **0/2** on v2.27.1 (Anna round-2 review, 30 Nov 2026); defect class in 4+/6 competitors (§04) | 100% by construction (verify before "Saved") | **100%** of 50-trial edit matrix; **0** "Saved" reports when verification fails | `test:save-truth`, `test:review-anna`, new randomized edit-matrix gate |
| 2 | Round-trip re-parse | % of saves re-parsed by pdf.js with identical page count / rotation / new text | pdf-lib #143 (incremental save corrupt/bloat), pdf.js #22451 (saveDocument rejection), Nutrient AND-2250 (save crash on missing outline) | 100% | **100%** of saves; 0 exceptions | `verifySavedBytes()` in `saveDoc`; gate asserts re-parse of every save |
| 3 | Save latency, 3-page text fixture | ms p95 (rebuild + verify) | Node spike: pdf-lib load+save **25.1 ms** (2026-12-15, this run) | ~5–10 ms serialise bound | **≤ 150 ms** p95 in-browser | CDP benchmark in `test:review-anna` harness |
| 4 | Save latency, 200-page doc | ms p95 | Node spike: 201-page save **126.3 ms**, re-parse **15.9 ms** | ~1 ms/page text-light | **≤ 2.5 s** p95 in-browser | CDP benchmark gate |
| 5 | First page render | ms p95 to interactive canvas | Anti-baseline: Stirling #8572 **~17 s per zoom/scroll step** on large vector PDFs (3.2.0); Nutrient CORE-1301 slow complex vectors | ≤ 1.5 s cold, ≤ 100 ms warm step | **≤ 1.5 s** first page; **≤ 100 ms** zoom step on 10-page fixture | CDP `performance.now()` gate |
| 6 | OCR throughput | s/page p95, 200 DPI, eng, single thread | Tesseract.js 7 "significant speed improvements" (`CLAIMED`, release 2025-12-15); no public browser single-thread number found | 1–4 s/page | **≤ 4 s/page** p95 @200 DPI, **≤ 2 s/page** @150 DPI, 0 Energy | in-browser OCR timing gate on scanned fixture |
| 7 | Bundle footprint | MB / files / max file | Current stale bundle 31.15 MB / 274 / 3.72 MB; limits 50 / 2000 / 10 | 34 MB / 400 files | **≤ 34 MB, ≤ 400 files, ≤ 4 MB max**, 0 path violations | `build-anna.mjs` quota audit |
| 8 | AI plan resolvability | % of displayed plan rows resolved against the real block model before display | No competitor publishes; Adobe conversational editing (Aug 2026) and Nutrient AI Assistant are chat-first | 100% | **100%** resolved-or-rejected rows; 0 silently dropped | `test:editplan` + E2E fixture plans |
| 9 | Tier-1 AI Energy per task | Energy/task, 3-run average | Platform cap **≤ 1–5** (Tier 1), **≤ 20** (Tier 2) — Standards v1.0 §3 | 1–2 Energy with pruned context | **≤ 5** for every Tier-1 action; labels show estimate; `> 20` modal | 3-run host billing readings (`billedCostCU`) |
| 10 | Cold start to interactive | s p95 in Anna iframe | Not published; 31 MB bundle is the bound | ≤ 2.5 s | **≤ 2.5 s** p95 | CDP timing in `test:anna-e2e` |
| 11 | Retry bound | max host-LLM calls per user action | Platform rule: circuit breakers required (§5.4) | 1 call + 1 transient retry | **≤ 2 calls**; 0 retries on quota/permission/invalid-request | fault-injection test in `test:anna-adapter` |
| 12 | Peak memory, 100-page doc | MB | Nutrient CVE-2026-111768 (oversized AI tool request exhausted tab memory) | ~3–5× file size | **≤ 1.5 GB** peak; AI request payload capped | CDP `performance.memory` gate |

## 8. Throwaway Spike Findings (2026-12-15, Node 22.23.4, Windows, single cold sample — spike code in `/tmp`, not in repo)

| Measurement | Result |
|---|---|
| `.fixtures/fixture.pdf` | 3,258 bytes, 3 pages, 173 extracted chars |
| pdf.js 4.10.38 parse + text extract (cold) | **149.6 ms** |
| @cantoo/pdf-lib 2.11.1 load + save | **25.1 ms** → 3,263 bytes |
| 201-page synthetic doc: pdf-lib save | **126.3 ms** → 21,189 bytes |
| 201-page synthetic doc: pdf.js re-parse | **15.9 ms** |
| `web-dist/` (v2.31.3) | 283 files, 67.52 MB (tesscore 43.17 MB + tessdata 17.40 MB → over Anna's 50 MB cap) |
| Anna `bundle/` (stale, 2026-12-06) | 274 files, 31.15 MB, max 3.72 MB (tesscore 19.34 MB, tessdata 4.74 MB) |
| Anna bundle CSS | 5 files — includes deleted `theme-claude.css`, `theme-professional.css` → **stale, must rebuild** |

**Findings that changed the plan:** (a) verification re-parse is cheap (≤ 20% of save time) → run it on every save, no opt-in; (b) the Anna bundle has ~19 MB headroom, so nothing in the P1 backlog is blocked by quota; (c) bundle is stale — Slice 1 is a rebuild, not a feature.
