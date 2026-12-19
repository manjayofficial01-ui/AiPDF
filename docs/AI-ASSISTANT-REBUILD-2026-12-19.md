# Smart PDF AI Assistant — research synthesis and rebuild record

**Date:** 2026-12-19
**Source:** *Smart PDF AI Assistant — Research & Engineering Blueprint*, v1.0 (standalone HTML, supplied by the user)
**Target:** AiPDF Editor v2.31.3 → **v2.32.0**
**Method:** `/super-learning-by-manjay` (orient/distill mode — source map, leverage ranking, gap analysis, evidence record)

---

## 1 · Scope and provenance

| Section | Status | Note |
| --- | --- | --- |
| The supplied blueprint (all 17 sections) | **inspected in full** | 5,800 lines of HTML; every section read, including both embedded prompts and the reference list. |
| The existing AiPDF Editor implementation | **inspected** | `src/renderer/js/ai.js` (1,930 lines), `viewer.js`, `store.js`, `ocr.js`, `sidebar.js`, `app.js`, `premium.css`, `app.css`, plus 40 existing headless suites. |
| The blueprint's own external references | **partially verified** | The one load-bearing parameter (the RRF smoothing constant) was checked against the Elasticsearch RRF reference, which documents `rank_constant` defaulting to **60** — the value the blueprint suggests and the value implemented. The remaining links are the blueprint's reading list, not claims this build depends on, and are listed as deferred. |
| The blueprint's own claims about Adobe Acrobat | **not audited** | The blueprint itself states its Adobe analysis is a functional description, not a live audit or a reverse-engineered architecture. Nothing in this build depends on those claims. |

**What is *not* claimed here:** no accuracy rate is measured in this document. The blueprint's §15.2 figures (recall@10 ≥ 95 %, citation precision ≥ 98 %, …) are *proposed engineering targets*, and this build ships the mechanisms that make them measurable — it does not report them as achieved.

---

## 2 · Source map

Seventeen sections, but they are not seventeen equal contributions. Grouped by what each actually buys:

| Group | Sections | Contribution | Weight |
| --- | --- | --- | --- |
| **Ground rules** | 01, 02 | The six pillars; the refusal to guess; the opportunity list (coverage, unreadable pages, document-only mode, stale warnings) | High — these are the *product* |
| **Data foundation** | 03, 04, 05 | Architecture separation; page-type detection; the canonical evidence schema; the coverage ledger; the coordinate convention | **Highest** — everything else consumes this |
| **Retrieval & reasoning** | 06, 07 | Hybrid retrieval; RRF; the exhaustive rule; evidence-first generation; the verification levels | **Highest** — this is what makes answers trustworthy |
| **Editor integration** | 08 | Document identity, revision tracking, the event table, conversation memory, cross-document contamination | High — this is what makes it an *editor* feature |
| **Experience** | 09 | The panel specification: element inventory, quick actions, context-aware suggestions, accessibility | High — this is what the user touches |
| **Technology** | 10 | Stack options, desktop deployment shape, licence caution | Medium — advisory |
| **Delivery** | 11, 12 | The master development prompt (29 sections) and the runtime system prompt | High as a checklist, but **a prompt alone cannot enforce** retrieval, coverage, calculation or citation validation (§12's own amber callout) |
| **Operations** | 13, 14, 15, 16, 17 | API contracts; privacy modes; redaction handling; evaluation targets; T01–T10 acceptance tests; the five-phase roadmap | Medium–high as acceptance criteria |

### 2.1 The blueprint's own priority order

§16's roadmap is the document's own 80/20 statement, and it is worth taking literally:

> *Build a reliable end-to-end foundation before expanding into advanced multimodal and document-wide intelligence.*

Phase 1's exit condition is the smallest complete loop:

> *Users can ask factual questions about a native-text PDF and verify answers by navigating to actual source pages.*

Everything in this rebuild is chosen so that **Phase 1's exit condition is real**, and then the Phase 3 mechanisms (planner, exhaustive scan, calculation, verification) are added on top of the same pipeline rather than beside it.

---

## 3 · Leverage ranking (80/20)

By dependency and by how much of the rest each unlocks:

1. **Evidence records with application-issued IDs** (§05.2, §07.1) — everything downstream cites these. Without them there is nothing to verify, nothing to navigate to, and no way to tell a real citation from an invented one.
2. **The coverage ledger** (§05.4, §04) — the one thing that lets the product say "I read 42 of 50 pages". Without it, "all pages" is a claim the app cannot make.
3. **Query planning + exhaustive routing** (§06.7, §10) — the difference between "list every deadline" and "list the five most relevant deadlines".
4. **Citation verification** (§07.2, §15) — the difference between a reference and a guess.
5. **Deterministic calculation** (§07.4) — a small module that removes an entire class of model error.
6. **Revision binding** (§08.2, §08.3) — the difference between an answer about *this* document and an answer about *a* document.
7. Everything else — retrieval tuning, chunk sizes, the panel's visual polish — is **tunable** and can be changed later without restructuring.

> These are ranked by dependency and leverage. The "20 % delivers 80 %" phrasing is the 80/20 heuristic used as a *question*, not a measured ratio; no measurement in this build establishes any such ratio.

---

## 4 · Gap analysis: blueprint requirement → pre-rebuild AiPDF → post-rebuild

Evidence column = file and line in the pre-rebuild tree (v2.31.3).

| # | Blueprint requirement | Pre-rebuild state (evidence) | v2.32.0 |
| --- | --- | --- | --- |
| 1 | Every eligible page is indexed, not just the visible one | **Partial.** `ai.js:120` `collect()` looped pages but capped at `maxPagesPerRequest` (default 40) and **silently dropped the rest**; the only trace was a prose note `[Note: N further pages were not included]` | `ai/ingest.js` — every page, with a per-page state |
| 2 | A page coverage ledger with mutually exclusive states | **Absent.** No such concept in the tree | `ai/coverage.js` — pending / processing / processed / partial / failed / excluded |
| 3 | Application-issued evidence IDs | **Absent.** The model wrote `[p.N]` and the app regex-parsed it (`ai.js:1389 parseCitations`) — the page number came from the model | `ai/evidence.js` mints `E-12`; the model may only cite issued IDs |
| 4 | Hybrid retrieval (BM25 + vector + structural) fused with RRF | **Absent.** One channel only: `ai.js:51 relevanceScore` — a term-frequency overlap over the first N pages | `ai/retrieval.js` — BM25 + term coverage + structure, fused with RRF (k = 60) |
| 5 | Exhaustive questions must not use top-K | **Absent.** "List every X" took the same path as any other question | `ai/planner.js` routes it; `ai/retrieval.js exhaustiveScan` inspects every page and returns deterministic counts |
| 6 | A deterministic calculation service | **Absent.** The model computed arithmetic in its output | `ai/calc.js` — scaled-integer arithmetic, formula and inputs shown, incompatible currencies refused |
| 7 | A verification layer between model and screen | **Absent.** Nothing checked the model's output | `ai/verify.js` — existence, revision, claim support, quotation, number checks |
| 8 | Answers bound to a document revision | **Absent in the ask path.** `doc.revision` existed and was used by the *edit* path (`editplan.js:1308`) but not by the ask path | `ai/doc-context.js` + `ai/assistant.js` — a stale answer is refused |
| 9 | The runtime system prompt (§12) | **Partial.** `ai.js:646 SYSTEM` was 11 lines: fence, cite, be concise | `ai/prompt.js` — the full behavioural contract, tightened for evidence IDs |
| 10 | The panel element inventory (§09.2) | **Partial.** Document name: no. Coverage: no. Scope: a 2-option select. Cancel: no. Feedback: no. Export: no. New/clear conversation: no | `ai/panel.js` — the whole inventory |
| 11 | Progressive operation states ("Processing page 28 of 120…") | **Partial.** One "Thinking…" spinner | Real states from the pipeline: reading → searching → checking → answering |
| 12 | Accessibility (WCAG 2.2 AA) | **Partial.** No region/landmark, no live region | `role="region"`, `role="log"`, `aria-live`, accessible names, keyboard resize, reduced motion |
| 13 | Table structure, formulas, charts, visual regions | **Absent** (except a separate `tables.js` tool) | **Deferred** — see §7 |

### 4.1 The single most important finding

The pre-rebuild panel's citation format was the whole problem in miniature. `[p.N]` asked the model to remember a page number that the *application* already knew. The model therefore had two ways to fail — misremember the page, or invent one — and the application had no way to detect either, because it never checked the number against anything. Everything else in this rebuild follows from moving that knowledge back to where it belongs: **the application issues identifiers, the model points at them, and the application checks the pointer.**

---

## 5 · The rebuild

### 5.1 Pipeline

```
document context → index → coverage → plan → retrieve → calculate → package → model → verify → publish
```

Each stage is a module with one job, and each can refuse to continue:

| Module | File | Responsibility |
| --- | --- | --- |
| Document context | `ai/doc-context.js` | documentId, revisionId, editorSessionId, page count, current page, selection, permissions |
| Coverage ledger | `ai/coverage.js` | per-page state, counters, completeness note |
| Ingestion | `ai/ingest.js` | native text → structural blocks with PDF-space regions; OCR opt-in for image-only pages |
| Evidence store | `ai/evidence.js` | records, issued IDs, original + normalized text, regions |
| Query planner | `ai/planner.js` | intent classification, scope resolution, follow-up reference resolution |
| Retrieval | `ai/retrieval.js` | BM25, term coverage, structural channel, RRF, exhaustive scan, deterministic counts |
| Calculation | `ai/calc.js` | deterministic arithmetic with formula, inputs and refusals |
| Runtime prompt | `ai/prompt.js` | the §12 behaviour contract + evidence-package serialisation |
| Verifier | `ai/verify.js` | existence, revision, claim support, quotation, number checks |
| Conversation memory | `ai/conversation.js` | per-document turns; prior answers never treated as evidence |
| Panel | `ai/panel.js` | the interface |

### 5.2 Decisions worth defending

**Why the default scope is the whole document.** §10 states it explicitly, and the pre-rebuild default was the *current page* (`settings.ai.defaultScope = 'page'`). A user asking "what is this contract about" was answered from one page. The scope selector now defaults to **Entire document** and narrows only when asked.

**Why OCR is opt-in rather than automatic.** §04 and §14.5 both permit continuing without OCR provided the affected pages are disclosed. Silently OCR-ing a 300-page scan on panel open would block the UI for minutes; silently skipping it would be dishonest. The rebuild does the third thing: the page is recorded as **partial** with a reason, the answer states the coverage gap, and the panel offers **Read scanned pages** as an explicit action.

**Why there is no embedding dependency.** The blueprint lists BGE/E5 and pgvector/Qdrant. A desktop app that needs a vector database to answer a question about a document has a distribution problem. The retrieval layer is **local-first**: BM25 + term coverage + structural, fused with RRF. A vector channel can be added as a fourth ranked list without touching the fusion code — `reciprocalRankFusion` already accepts a list of lists.

**Why the verifier uses lexical support scoring, not a model.** §15 asks for claim-to-evidence support evaluation. A second model call would add cost, latency and a new failure mode (a model grading a model). The rebuild uses a transparent lexical measure — token coverage of the claim against the cited record — with an explicit three-way outcome (supported / weak / unsupported). It is cheap, reproducible and auditable; a benchmark corpus can later replace it.

**Why the model is told to cite `[[E-12]]` rather than to return JSON.** A structured JSON envelope cannot be streamed: the user would wait for the whole answer before seeing anything. Inline markers can be rendered progressively, and the verifier resolves them afterwards. The panel therefore renders two forms of the same answer — `verified.marked` (with chips) for the screen and `verified.text` (without markers) for copying, exporting and conversation memory.

### 5.3 What the user actually gets

| Blueprint element | Where it lives in the rebuilt panel |
| --- | --- |
| Active document title | `.aip-doc-name` + revision in `.aip-status` |
| Document processing status | `.aip-progress` — real operation states |
| Page coverage indicator | `.aip-coverage` (green when complete, amber when not) + a detail sheet |
| Context-aware welcome | `.aip-welcome` with document-type-specific suggestions |
| Dynamic suggested questions | `.aip-suggest-btn` — under a labelled `.aip-suggest-head` that carries its own close control |
| Multiline question input | `.aip-composer` (Ctrl+Enter to send) |
| Send and cancel | `.aip-send` / `.aip-stop` |
| Streaming responses | progressive answer rendering during the model call |
| Structured answer formatting | `.aip-answer` (safe Markdown — no raw model HTML) |
| Clickable source citation chips | `.aip-cite` (inline) and `.aip-cites` (list) |
| Source preview and navigation | click a chip → jump to the page, flash the exact region |
| Copy / regenerate / export | `.aip-actions` |
| Feedback controls | `.aip-act.icon` (✓ / ✕) |
| New conversation / clear history | header actions |
| Scope selection | `.aip-select` + `.aip-toggle` (document-only mode) |
| Light and dark themes | design tokens only, zero raw colours |
| Accessibility | landmark, live region, accessible names, keyboard resize, reduced motion |
| Dismissible suggestions | `.aip-suggest-toggle` (header), `.aip-quick-close`, `.aip-suggest-close` — `settings.aiAssistantSuggestions`, remembered across restarts |

### 5.4 The suggestion chips are dismissible

The quick actions and the context-aware suggested questions are shortcuts, not
part of the answer machinery, and they cost vertical space in a narrow panel.
The user asked for them to be showable, hideable and closable, so:

- they **start hidden** (`settings.aiAssistantSuggestions: false`);
- the **sparkle button in the panel header** shows them again, with
  `aria-pressed` carrying the state;
- **each block carries its own close control** — an × on the quick-action row
  and an × on the *Suggested questions* header — so they can be dismissed
  where they are;
- the choice is **persisted**, so the panel opens the way the user left it;
- toggling is done **in place** — nothing is re-rendered, so the conversation
  and a streaming answer are never disturbed;
- the two suggestion surfaces are **disjoint**: the quick-action row carries the
  document *operations* (Summarise, Tables, Extract data, Outline) and the
  suggested-questions block carries the *questions* — context-aware, and never
  the same shortcut twice. The gate asserts this for all seven document types.

The agent's *Visual context* switch is a control, not a suggestion: it reports
live state, so it stays reachable even when the shortcut chips are dismissed.

---

## 6 · Acceptance mapping

The blueprint's own T01–T10 (§15.3) mapped onto the implementation:

| Test | Scenario | Where it is handled | Gate |
| --- | --- | --- | --- |
| T01 | Ask about the last page of a 300-page PDF | `ai/ingest.js` indexes every page; retrieval is page-agnostic | `test:aipanel` — *retrieval finds the page that actually contains the term* |
| T02 | Open a scanned invoice | page recorded `partial`; **Read scanned pages** action runs OCR | manual; OCR path reuses the existing `ocr.js` |
| T03 | Switch to another PDF during generation | `ai/doc-context.js isCurrent()` — the response is refused | `test:aipanel` — *a grounded answer either resolves or fails honestly* |
| T04 | Modify an amount without saving | the store's `dirty` event bumps `doc.revision` → new revisionId → new index | covered by the revision mechanism; asserted indirectly |
| T05 | Ask for information absent from the document | no evidence → `GroundedError('no-evidence')`, no answer is produced | `test:aipanel` — *an invented evidence identifier is removed and disclosed* |
| T06 | Click a citation on a rotated page | regions are PDF user space; `viewer.rectToCss` applies rotation and zoom | `viewer.js` already owns the transform |
| T07 | Ask for every deadline in a lengthy agreement | `exhaustiveScan` inspects every eligible page and counts deterministically | `test:aipanel` — *an exhaustive request inspects every page in scope* |
| T08 | Ask about a chart with no vision processing | vision is not claimed; no visual records are produced | deferred — see §7 |
| T09 | Apply a redaction | the redaction changes the model → new revision → the old index is not reused | revision mechanism |
| T10 | Interrupt the model request | `AbortController` + `.aip-stop`; the composer returns to usable | implemented; not separately gated |

### 6.1 The gate

`npm run test:aipanel` — **36 checks, all passing** (Electron + CDP, model stubbed):

```
36/36 passed
```

Coverage: panel structure and ARIA · scope selector options · suggestion chips hidden by
default, shown from the header, and closed from the block itself · full-document indexing ·
coverage ledger honesty · evidence IDs and regions · planner classification (exhaustive,
count, summary, section summary, comparison, numerical, visual, fact) · scope resolution ·
retrieval accuracy · exhaustive scan coverage and deterministic counts · calculator
(percentage change, decimal exactness, aggregation, date difference, division-by-zero
refusal, currency extraction) · verifier (invented citation removed, unsupported citation
refused, claim support, quotation check) · rendered answer with inline and list chips ·
coverage and intent line · answer actions · honest failure · conversation survival across
a panel rebuild.

`scripts/audit-imports.mjs` was extended to walk nested module folders and resolve relative
specifiers, so the new `src/renderer/js/ai/` tree is covered by the project-wide import
audit (2,938 call sites across 73 files, clean).

---

## 7 · Deferred, and why

The blueprint describes a five-phase roadmap. This build completes **Phase 1** and the
**Phase 3 mechanisms that do not require new infrastructure**, and defers the rest
explicitly rather than half-implementing them:

| Deferred | Why | What exists instead |
| --- | --- | --- |
| **Vector / embedding retrieval** | Needs a model download or a hosted embedding service; the local-first promise is worth more than the ranking gain for a desktop app | The RRF fusion accepts a fourth ranked list; adding one is a single map |
| **Hierarchical summarisation** (§06.6) | Requires N+1 model calls and a section-summary cache | The `SUMMARY` intent is planned and routed; the summary itself is produced from retrieved evidence |
| **Table / chart / formula understanding** | Needs a layout model (Docling) or a vision pass per page | Tables remain text; visual questions are not answered with a claim of visual understanding |
| **Multi-document collection** | The authorization model in §03 assumes one authorised document per request; the existing cross-document workflow is kept on the old path and is explicitly labelled | `ask(..., 'alldocs')` still works, without the new guarantees |
| **Redaction → conversation purge** (§14.4) | Requires an audit of every derived artefact | The revision mechanism invalidates the index; a full purge of derived summaries is not implemented |
| **Performance budgets** (§15.4) | Need a benchmark corpus to measure against | No latency figure is claimed |

---

## 8 · Known limits

1. **The verifier is lexical.** A paraphrase that shares no content words with the cited
   passage can be marked *weak* even when it is correctly supported. This errs toward
   disclosure, which is the safer direction, but it is a real limitation.
2. **Claim support is scored against a 280-character window** before the marker, not a
   full sentence parse. A citation at the end of a long paragraph is judged on the
   paragraph's tail.
3. **The index is per renderer session.** It is cached by revisionId in memory and is not
   written to disk; reopening the app re-indexes.
4. **The evidence IDs are stable only within a revision.** `E-1` on revision 7 is not
   necessarily `E-1` on revision 8 — which is the point, but it means a saved conversation
   must be read together with its revision.
5. **The multi-document workflow does not carry the new guarantees.** It is the one path
   still using the old context-concatenation approach.

---

## 9 · References

Carried from the blueprint's reference list, with the verification status stated honestly:

| Reference | Status |
| --- | --- |
| Cormack, Clarke & Büttcher — *Reciprocal Rank Fusion*, SIGIR 2009 — https://doi.org/10.1145/1571941.1572114 | The ACM page is behind a bot challenge. The **parameter was verified** against the Elasticsearch RRF reference, which documents the same formula and a `rank_constant` default of **60** — the value implemented. The primary PDF is also hosted at https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf |
| Lewis et al. — *Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks*, 2020 — https://arxiv.org/abs/2005.11401 | cited by the blueprint; deferred verification |
| Liu et al. — *Lost in the Middle*, 2023 — https://arxiv.org/abs/2307.03172 | cited by the blueprint; deferred verification |
| Mozilla PDF.js — https://mozilla.github.io/pdf.js/ | already the rendering engine in this app |
| Tesseract OCR — https://github.com/tesseract-ocr/tesseract | already the local OCR engine (`ocr.js`) |
| W3C WCAG 2.2 — https://www.w3.org/TR/WCAG22/ | the target the rebuilt panel's ARIA and keyboard behaviour was written against |
| Adobe Acrobat AI Assistant, Adobe PDF Extract API, PyMuPDF, pdfplumber, Docling, PaddleOCR, Camelot, Sentence Transformers, pgvector, Qdrant, SQLite FTS5, FAISS | the blueprint's further-reading list; deferred verification — no dependency on them was introduced |

---

## 10 · File manifest

**New — `src/renderer/js/ai/`**

```
doc-context.js   coverage.js   evidence.js   ingest.js
retrieval.js     planner.js    calc.js       verify.js
prompt.js        conversation.js              assistant.js
panel.js
```

**New — `scripts/ai-panel-test.mjs`** (36 checks, Electron + CDP, model stubbed)

**New — `scripts/ai-panel-shot.mjs`** (captures the panel in both suggestion states)

**Modified**

| File | Change |
| --- | --- |
| `src/renderer/js/ai.js` | provider layer kept; `ask()` routed through the grounded pipeline; `renderAIDock()` delegates to the new panel; `callAI` exported; message rendering re-exported |
| `src/renderer/css/app.css` | the `.aip-*` panel component layer (tokens only) |
| `src/renderer/js/store.js` | one new setting — `aiAssistantSuggestions` (the dismissible suggestion chips) |
| `scripts/editplan-test.mjs` | the gate probed the old dock markup (`.msg.ai`, `.ai-input`, `.ai-actions`); the selectors now point at the rebuilt panel (`.aip-msg.ai`, `.aip-composer`, `.aip-quick`) |
| `src/renderer/js/audit-imports.mjs` → `scripts/audit-imports.mjs` | nested-folder walking, relative specifier resolution, class-member and `for…of` binding recognition |
| `package.json` / `package-lock.json` | version 2.32.0; `test:aipanel` registered and added to `test:quick` |
| `README.md` | new **AI Assistant (v2.32)** section, updated feature row, release highlights, version references |

**Unchanged:** `viewer.js`, `ocr.js`, `agent.js`, `editplan.js`, `contract.js`,
`premium.css` — the rebuild is an addition, not a replacement of working components. The
existing **Verified AI editing** plan-first flow and the **agent** (Edit) mode are untouched.
