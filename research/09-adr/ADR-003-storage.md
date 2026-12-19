# ADR-003 — Durable state in APS (`anna.storage`, explicit `scope:"app"`), localStorage as instant-boot mirror

**Status:** Accepted (2026-12-15)

- **Context:** Anna bundle docs (rev 2026-12-01): where per-app origins are enabled, `localStorage`/IndexedDB written on the host origin are not visible on the app origin, and browser storage never follows the user across devices. Gotcha #7/#8: unscoped `storage.set` writes land in a bucket that scoped reads do not see. Today `web-shim.js` keeps settings/recents only in `localStorage` (`aipdf.web.store`) and workspace bytes in IndexedDB.
- **Options:** (a) keep localStorage-only (rejected: not durable, wiped on origin move/incognito); (b) APS KV for small state + IndexedDB for large working copies (chosen); (c) APS `files/*` for documents (deferred — v1 keeps PDFs on the user's device).
- **Decision:** On the Anna path, `storeGet`/`storeSet` hydrate from `anna.storage.get/set({key, value, scope:"app"})` first, mirror to localStorage for instant boot, debounce writes (~500 ms), and report truthful status ("Durable" / "This session only" / "Failed"). Values stay small (< ~16 KB each: settings, recents, AI skills, batch recipes, last receipt). Documents are never uploaded; workspace copies stay in IndexedDB as session-only.
- **Evidence:** `anna.storage` Host API + SDK docs (`runtime_state` ≤ 256 KB in dev; ~64 KB/value reference in APS); AC-012.
- **Consequences:** First paint uses the mirror, then reconciles with APS; storage failures must not silently claim success.
- **Fallback:** localStorage mirror only, labelled "This session only".
- **Revisit trigger:** a user need for cross-device document continuity → evaluate APS `files/*` + `upload.*`.
