# RESEARCH-LOG — AiPDF Editor Anna App edition

**RUN_DATE:** 2026-12-15 · **Mode:** FULL · **Operator:** WorkBuddy (engine-first research protocol)
**Artifacts:** `00-executive-brief.md` · `01-engine-spec.md` · `02-competitor-matrix.csv` · `03-competitors/*.md` (6) · `04-bug-harvest.md` · `05-avoidance-contracts.md` · `06-tech-radar-whitespace.md` · `07-ux-notes.md` · `08-backlog-and-build-plan.md` · `09-adr/ADR-001…007` · `10-premortem.md` · `11-vibecoding-prompts.md`

---

## 1. Assumptions (stated visibly, not asked)

| # | Assumption | Why |
|---|---|---|
| A1 | Target = existing Anna app `aipdf-editor` (id 974), not a new app | Confirmed with user at Gate 0 (option "AiPDF Editor Anna App") |
| A2 | Core engine = the in-bundle verified save loop | Round-2 review failure was save truth; every competitor shows the same defect class |
| A3 | Scope = single user, local-first, no pricing/auth/billing in-app | Protocol §1; Anna platform meters Energy |
| A4 | Competitor set = browser/cloud PDF editors + one grounded-document-AI outlier (Gemini Notebook) | Anna edition is a browser SPA on Anna OS; desktop Windows competitors were covered by `docs/COMPETITIVE-RESEARCH-2026.md` (Nov 2026) |
| A5 | "Energy" is a platform runtime budget (not our pricing) | App Publishing & Operating Standards v1.0 (eff. 2026-12-09) |
| A6 | Node spike numbers are first-order baselines only (cold, single sample, desktop-class machine) | Spike purpose = order of magnitude + go/no-go, not final benchmarks |

## 2. Source Ledger (dated, tiered)

### Tier A — primary (source code, releases, official docs, official changelogs, advisories)
| Source | Date / rev | Used for |
|---|---|---|
| `anna.partners/developers/apps/app-ui-bundle.md` | updated 2026-12-01 | bundle quotas, CSP, per-app origin, storage durability, serving headers |
| `anna.partners/developers/apps/app-ui-host-api.md` | fetched 2026-12-15 | Host API methods, CU fields, limits |
| `anna.partners/developers/apps/app-ui-sdk.md` | fetched 2026-12-15 | `runtimeState`, `entryPayload`, `storage.*`, `onThemeChange`, `onLocaleChange` |
| `anna.partners/developers/apps/app-publish.md` | updated 2026-11-02 | status machine, review candidate pinning, submit rules |
| `anna.partners/api/v1/docs/content/apppublish` (App Publishing & Operating Standards v1.0) | effective 2026-12-09 | Energy tiers, transparency red lines, runtime standards (§5), review protocol (§6) |
| `anna.partners/api/v1/docs/content/manifesto` | December 2026 | Manifesto principles |
| `anna.partners/api/v1/docs/content/usage-and-pricing` | fetched 2026-12-15 | Energy/credits terminology, model multipliers |
| `anna.partners/api/v1/store/apps` (public catalog) | fetched 2026-12-15 | 77 public apps; no dedicated PDF editor |
| `anna-app` CLI 0.1.68: `whoami`, `apps status/versions/list`, `validate --strict` | 2026-12-15 | live app state (rejected, v2.28.1, id 3106), manifest validation |
| GitHub API `Stirling-Tools/Stirling-PDF` releases / issues / security-advisories | fetched 2026-12-15 | v3.6.1 (12-13) … v3.2.0 (10-15); issues #8572, #8709, #2006, #2246, #4823, #8405, #9301, #9203, #8020; 10 advisories |
| GitHub API `mozilla/pdf.js` releases / issues / advisories | fetched 2026-12-15 | v6.5.438 (11-01) … v6.0.227 (05-30); issues #22132, #22451, #22123, #22208, #22124, #22212, #22557, #22270, #22271, #22393, #22256, #22130; CVE-2026-16633 |
| GitHub API `cantoo-scribe/pdf-lib` releases / issues | fetched 2026-12-15 | 2.11.1; issues #141, #142, #143, #144, #149, #150, #153, #154, #155, #156 |
| GitHub API `Hopding/pdf-lib` | fetched 2026-12-15 | upstream last push 2024-07-17, 8,723 stars, MIT |
| `pspdfkit.com/guides/web/changelog.md` (Nutrient Web SDK) | last_updated 2026-12-02 | 1.27.0 (12-02), 1.26.0 (11-19), 1.25.0 (11-02), 1.24.0 (10-22), 1.23.0 (10-08), 1.22.0 (09-11), 1.21.0 (08-19) |
| `helpx.adobe.com/acrobat/web/whats-new/release-notes.html` | fetched 2026-12-15 | Dec/Oct/Aug/May/Apr/Mar 2026 feature updates |
| `notebooklm.google/` + `support.google.com/notebooklm` FAQ | fetched 2026-12-15 | Gemini Notebook rename July 2026; Audio/Video Overviews, Slide Decks, Mind Maps, grounding rules |
| npm registry metadata | fetched 2026-12-15 | pdfjs-dist 6.5.438 (11-01), @cantoo/pdf-lib 2.11.1 (09-15), tesseract.js 7.0.0 (2025-12-15), @embedpdf/core 3.7.0 (12-15), mupdf 1.28.6 (11-09), @hyzyla/pdfium 3.0.1 (12-03) |
| Repo files | 2026-12-15 | `package.json`, `scripts/build-web.mjs`, `scripts/build-anna.mjs`, `src/renderer/js/web-shim.js`, `docs/AiPDF-Editor-Review.pdf`, `dist-evidence/AiPDF-Editor-Round-3-Evidence/REVIEW.md`, `.workbuddy-ai/memory/2026-12-01.md`, bundle/web-dist audits |
| Spike `spike-bench.mjs` (throwaway, `/tmp`) | 2026-12-15 | parse/save/re-parse timings (01-engine-spec §8) |

### Tier B — issue trackers / PRs / regression tests
Covered above via GitHub API issue lists (Stirling, pdf.js, cantoo pdf-lib). Nutrient changelog entries with issue IDs (CORE-*/WEB-*/AND-*) act as Tier B.

### Tier C — official docs / engineering blogs
Nutrient content-editor page (2026-10-21 snippet), tesseract.js release notes (2025-12-15), Google Help Centre FAQ.

### Tier D/E — community / marketing (used only for existence claims, labelled `CLAIMED`)
Smallpdf home + teams + Chrome Web Store listing; Sejda home + pricing; Baidu Baike Smallpdf summary (hourly limit — low confidence); Gemini Notebook marketing copy.

### Not found in sources reviewed (evidence gaps — NOT "confirmed absent")
- Bug-fix lists for Adobe Acrobat web, Sejda, Smallpdf, Gemini Notebook.
- Public numeric benchmarks for save fidelity, OCR speed, cold start from any of the six.
- Any competitor feature called "verified save receipt", "reviewable AI edit plan", "verified redaction proof", "forensics" (document hidden-content inspection), or "offline in-bundle OCR with 0 Energy".

## 3. Open Questions (to resolve in build / next refresh)

| # | Question | Owner / how to resolve |
|---|---|---|
| OQ-1 | Exact Energy readings per AI action (host `billedCostCU`) — static estimates need calibration | 3-run E2E readings during Slice 2; update estimate table |
| OQ-2 | Does the deployed Anna bundle run on a per-app origin (`app-<id>.<apps-domain>`) today? Affects storage test realism | Check window URL in `test:anna-e2e` output; E2E should pass on both |
| OQ-3 | Does `anna.storage` in the dev harness support `list`/quota? (docs: `storage.quota` not_implemented locally) | Adapter test: degrade silently if `not_implemented` |
| OQ-4 | pdf.js 6.5.438 compatibility with our renderer internals (viewer/text layer/annotation editor) | Slice 5 TRIAL only if benchmarks fail |
| OQ-5 | Can `verifySavedBytes` re-parse every valid PDF that pdf-lib can write (encrypted outputs, exotic filters)? | Edit matrix + corpus fuzz; fallback = explicit "could not verify" block |
| OQ-6 | Review-cycle count already consumed by this app (3-cycle cap → 14-day cooldown risk) | Check Developer Console review history before `submit-review`; do not submit blind |
| OQ-7 | Whether the `rejected` status came from round-2 (v2.27.1) or from a later review of v2.28.1 | Ask in Console / check review notes; evidence on file is round-2 only |
| OQ-8 | CJK/Nepali text editing fidelity with the embedded fonts available in-bundle | Edit-matrix cases in Slice 2 |

## 4. Run Notes

- Timebox respected: Phase 2–4 searches stopped once new queries repeated known findings (protocol §0.8). 6 competitor dossiers + 3 dependency trackers + platform docs were sufficient for the 80/20 synthesis.
- Two-source rule applied to every architectural decision: (1) round-2 review + repo code for save truth; (2) Anna bundle doc + gotchas for storage/modals; (3) Standards v1.0 + skill reference for Energy; (4) pdf-lib #141/#143 + Nutrient/Stirling defects for full-rebuild + verification.
- Throwaway spike code was written only under `/tmp` and is not part of the repo.
- Recency: all Tier A sources are within 90 days of RUN_DATE except the pdf-lib #141–#156 issues (Jul–Sep 2026, within 12 months) and tesseract.js 7.0.0 (2025-12-15, exactly 12 months — context only).
