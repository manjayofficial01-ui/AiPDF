# ADR-004 — AI: Anna host LLM by default, consent-gated egress, Energy labels + >20 modal, circuit breaker

**Status:** Accepted (2026-12-15)

- **Context:** App Publishing & Operating Standards v1.0 (eff. 2026-12-09): Tier 0 = 0 Energy; Tier 1 ≤1–5 Energy/task; Tier 2 ≤20 Energy/workflow; upfront visual estimate on every Energy-deducting action; >20 Energy needs a custom modal; retry circuit breakers required; 3-run average ±15%. Round-2 review P1: consent wording must match the no-key host preset.
- **Options:** (a) keep BYOK key setup as default (rejected: keyless users blocked, consent copy wrong); (b) host LLM (`anna://host` → `rt.llm.complete`) default in Anna, BYOK opt-in elsewhere (chosen); (c) add frontier/thinking model options by default (rejected: hidden deduction risk).
- **Decision:** In Anna, `Anna (host AI — no key needed)` is the default provider; `thinking` stays `false`; `maxTokens` capped per action; context pruned to the pages needed; every AI control shows `Estimated cost: X Energy`; any action estimated >20 Energy opens the custom in-app modal; `annaChat` gets a timeout and at most one retry (transient/role errors only; none on quota/permission/invalid-request); `stopReason==="maxTokens"` is surfaced/handled; consent copy is provider-derived and states that no API key/Authorization header is sent.
- **Evidence:** `web-shim.js` anna branch builds no headers and calls `rt.llm.complete` only; `test:anna-e2e` (33 checks) asserts consent copy + route/headers; AC-010, AC-011, AC-015.
- **Consequences:** AI is never required for any non-AI workflow; failure of the host call leaves the document untouched; Energy estimates are static per action (conservative) and re-checked against 3-run billing readings.
- **Fallback:** user picks a BYOK provider in Settings; if no model is eligible the dock shows an explicit unavailable message.
- **Revisit trigger:** platform exposes per-request pre-flight CU estimates (then show exact instead of static estimates); or `conversation.*` becomes desirable for durable chat history.
