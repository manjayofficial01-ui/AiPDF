# C6 — Gemini Notebook (NotebookLM) — adjacent-domain outlier

| Field | Value |
|---|---|
| Slot | 6 — Adjacent-domain outlier (grounded document-AI workspace) |
| Platform | Web (notebooklm.google.com) + mobile app |
| Version studied | Live product, fetched 2026-12-15; renamed from NotebookLM to **Gemini Notebook** in July 2026 (site FAQ) |
| Last update seen | Not dated on the pages reviewed |
| License | Proprietary (Google) |
| Research date | 2026-12-15 |
| Sources | https://notebooklm.google/ · Google Help Centre FAQ · blog.google listing |

## Core engine & architecture (Inference unless noted)

Source-grounded retrieval over a user-supplied corpus ("notebook" of PDFs, text, web pages, slides, videos). Answers are built only from the user's sources; if the answer isn't in the sources, the product says it won't answer (Fact, FAQ). Retrieval selects the most relevant pieces for each question when a notebook has many sources (Fact, FAQ). Over that corpus sit generative "Creations": Audio Overviews (interactive audio summaries), Video Overviews, Slide Decks, Mind Maps; public notebooks can be shared (up to 267 sources in a featured example). No document editing at all — the unit of value is **understanding**, not changing the file.

## Vital features (max 7)

1. Grounded Q&A over user sources — responses always grounded in the provided information.
2. Source list per notebook (PDFs, text, web pages, slides, videos); public notebooks with hundreds of sources.
3. Audio Overviews — spoken summary, interactive playback.
4. Video Overviews — narrated visual summary from source material.
5. Slide Decks and Mind Maps generated from the notebook.
6. "Notebook Guide" / suggested questions derived from sources.
7. Sharing — private, per-user, or public notebooks.

## Latest competitive advantages (Tier A/B)

| Shipped | What | Why it wins |
|---|---|---|
| July 2026 | Product renamed to Gemini Notebook, integrated with Gemini models (site FAQ) | Distribution into the Gemini app surface |
| Live 2026-12-15 | Audio Overviews, Video Overviews, Slide Decks, Mind Maps as first-class "turn your files into X" actions | Outputs, not just answers — the document becomes study/work material |
| Live 2026-12-15 | Public notebook gallery (e.g., 267-source earnings corpus) | Social proof + corpus-scale grounding |

## Recent bug fixes (Tier B)

**Not found in sources reviewed** — Google does not publish a dated bug-fix list for Gemini Notebook on the pages reviewed. (Evidence gap.)

## Shortcomings & pain points

- **No editing, no save path**: cannot change a PDF, redact, annotate, sign or organise pages (Fact from product scope).
- **Source-grounded only**: refuses questions outside sources — deliberate, but means no world knowledge or document generation into the file (Fact, FAQ).
- **Cloud account required**, region/age restrictions (FAQ lists 180+ regions and age verification) (Fact).
- **Hallucination risk is reduced, not eliminated** — grounding + citations are the mitigation; no byte-level verification of outputs (Inference).

## Borrow / Avoid

**Borrow (cross-domain mechanic):** (1) **Grounded-by-construction answers**: the answer engine literally cannot answer without a source — steal this for our document Q&A (`[p.N]` citations, refuse when not found); (2) "turn your files into X" output verbs (Audio/Video/Slide/Mind Map) — our read-aloud + AI outline are the seeds; (3) public/shared notebooks — for Anna: `chat.append_artifact` result cards + share of the *derived* summary, not the private PDF; (4) suggested questions ("Notebook Guide") — auto-suggest follow-ups from the open document.
**Avoid:** (1) being a read-only understanding tool — our moat is *changing* the file with verified saves; (2) locking the output into the vendor's workspace — our output is the user's own PDF.
