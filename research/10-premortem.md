# 10 — Pre-Mortem (Inversion)

**Assumption:** "Six months from now (June 2027), the AiPDF Editor Anna App is unusable or abandoned."
Causes ranked by likelihood × impact. **Top 5 must each have an explicit guard — all guarded below (Gate 4 not blocked).**

| # | Failure cause | Likelihood | Impact | Guard |
|---|---|---|---|---|
| 1 | **Save truth regresses again** — a new edit type, a pdf-lib bump or a refactor reintroduces "visible on screen, absent in saved bytes" | High | Fatal (rejection + trust) | AC-001/002/003 tests green before every cut; 50-trial edit matrix incl. CJK/rotation; ADR-005 full rebuild + independent re-parse; "Saved" only after verification |
| 2 | **Bundle drifts stale from source again** — shared renderer changes land but `anna-app/.../bundle` is not rebuilt (it already happened: bundle predates v2.31.0 while source is v2.31.3) | High | High (ships old/broken UI, review mismatch) | Slice 1 rebuild; `build-anna.mjs` quota audit + CSS/JS manifest check in the gate list (ADR-006); cut only from a fresh build; review evidence records bundle hashes |
| 3 | **Anna review rejects on Energy / transparency** — AI controls without upfront estimates, missing custom `>20 Energy` modal, hidden deductions, unbounded retries | Medium-High | High (blocked release) | AC-010/011; static estimate table + custom modal; `thinking:false`, capped `maxTokens`, pruned context; 3-run billing readings ≤5 Energy (Tier 1) / ≤20 (Tier 2) |
| 4 | **Iframe sandbox traps** — native `alert/confirm` silent no-ops, localStorage wiped when origin moves, Trusted Types/worker failures, radio-button-style iframe bugs | Medium-High | High (silent UX failures in production only) | AC-009 custom modals + E2E stubs that throw on native dialogs; AC-012 APS `scope:"app"` hydrate/persist + truthful status; AC-013 explicit flags; all E2E in the real `anna-app dev` dispatcher |
| 5 | **Host-AI path feels broken or drains Energy** — quota 429, provider error, hung call, `maxTokens` truncation | Medium | High (users lose trust in AI + core) | AC-011 timeout + ≤1 transient retry + no retry on quota/permission + maxTokens surfaced; quota message; non-AI core never depends on the host; ADR-004 fallback BYOK |
| 6 | **Large-document performance cliff** (Stirling #8572: ~17 s per zoom step on large vector PDFs) makes the app unusable on real work docs | Medium | Medium-High | AC-014 benchmark gate (first page ≤1.5 s, zoom step ≤100 ms warm, 200-page save ≤2.5 s); progress + cancel ≤3 s; lazy page rendering; Slice 5 trial of OffscreenCanvas/pdf.js 6 only if benchmarks fail |
| 7 | **Font/script corruption** on CJK / Nepali / damaged-cmap documents | Medium | Medium-High | AC-004 edit-matrix cases assert extracted replacement verbatim; font-resolution fails loudly; fontkit pinned |
| 8 | **Redaction false "verified" claim** (image region, neighbour removal, preset false positives) | Low-Medium | Fatal (trust/legal) | AC-006 proof only after byte-level check; image/neighbour cases; "visual only — not verified" fallback wording |
| 9 | **Scope creep** — mobile, collaboration, cloud vault, pdf.js 6 upgrade, Executas eat the solo build | Medium | Medium (nothing ships) | Explicit Won't list (08 §1 P3); ADR-001/002 revisit triggers; only Scorecard-moving tech adopted |
| 10 | **Maintenance abandonment** — pdf-lib fork slows, pdf.js 4.x ages, platform rules change | Low-Medium | Medium | ADR-001 revisit trigger (CVE/benchmark miss); annual refresh of this dossier (REFRESH mode); dependency watch in RESEARCH-LOG open questions |

**Un-guarded top-5 causes: none.** Guards are either automated tests in the gate list or ADR-mandated process steps.
