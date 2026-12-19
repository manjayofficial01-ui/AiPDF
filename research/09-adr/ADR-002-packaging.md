# ADR-002 — Distribution shape: static SPA bundle-only, schema 4, one `main` view

**Status:** Accepted (2026-12-15)

- **Context:** The Anna App Store is the target; the app is a full editor UI that runs entirely in the iframe. Executas add a Python/Node runtime, server surface and review burden with no feature need in v1.
- **Options:** (a) bundle-only static SPA (current); (b) UI + bundled Executa for long jobs/OCR; (c) schema-1 chat augmentation only.
- **Decision:** Keep schema 4 bundle-only, `views: [{name:"main", default:true, min_size 1000×600, default 1440×900, single_instance:true}]`, `csp_overrides.script-src:["'wasm-unsafe-eval'"]`, `browser_permissions:["fullscreen"]`, `external_origins: []`, `state_merge: last_writer_wins`. `dev` block is stripped by the CLI on push.
- **Evidence:** `anna-app validate --strict` passes today (2026-12-15); bundle 274 files / 31.15 MB stale (limits 2000 / 50 MB / 10 MB); platform docs (bundle pipeline rev 2026-12-01; manifest dictionary).
- **Consequences:** All long work must stay in-bundle and responsive (workers/progress/cancel, AC-014); no server secrets, no REST calls from the iframe.
- **Fallback:** if a >60 s job (e.g. 300-page OCR) is later required off-tab, add an `app_bundled` Executa via `tools.invokeAsync` in a future version.
- **Revisit trigger:** reviewers or users hit tab-close-during-long-OCR, or OCR throughput misses the ≤4 s/page target by >2×.
