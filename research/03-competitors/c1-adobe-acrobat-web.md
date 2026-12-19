# C1 — Adobe Acrobat on the web (Acrobat Studio / AI Assistant)

| Field | Value |
|---|---|
| Slot | 1 — Incumbent leader |
| Platform | Browser (acrobat.adobe.com web app; desktop/mobile companions) |
| Version studied | Acrobat on the web, release notes through **December 2026** |
| Last update seen | December 2026 feature update (page fetched 2026-12-15) |
| License | Proprietary SaaS |
| Research date | 2026-12-15 |
| Source | https://helpx.adobe.com/acrobat/web/whats-new/release-notes.html |

## Core engine & architecture (Inference unless noted)

Cloud document service behind a browser shell: PDFs are uploaded to Adobe's cloud, processed server-side, and rendered/edited in the web client. AI Assistant, PDF Spaces (shared multi-document corpus), and "Creations" (reports, presentations, podcasts, slides) are server-side generative pipelines. PDF Spaces now writes edits back in place and re-ingests the file so AI answers reflect the latest version (Fact, Dec 2026 notes) — i.e. **cloud is the source of truth**, not the local file.

## Vital features (max 7)

1. Conversational PDF editing — rewrite/replace text, find matching content, apply formatting, manage highlights by natural-language request (Aug 2026).
2. AI Assistant grounded Q&A over documents and Spaces; cited answers; Knowledge Base across org content (Aug 2026, Studio for Business).
3. PDF Spaces — shared collections with Overview, Creations (interactive reports, dashboards, timelines, presentations, podcasts), per-creation sharing (Dec 2026).
4. Analyzer — custom analytics reports, table extraction across thousands of docs, decisioning mode, 12 languages (Dec 2026).
5. Express AI Assistant — turn document content into flyers/social posts/newsletters (Oct 2026).
6. Editing PDFs in Spaces — add/edit/delete text, rotate/add/delete/reorder pages, saved in place (Aug 2026).
7. Student Spaces — study tools, flashcards/quizzes validated with citations (Apr 2026).

## Latest competitive advantages (Tier A/B)

| Shipped | What | Why it wins |
|---|---|---|
| Dec 2026 | Analyzer: custom analytics reports, table extraction at collection scale, decisioning mode, 12 languages | Moves from editing one document to structured analytics over thousands |
| Dec 2026 | Per-creation sharing in PDF Spaces | Deliverables become standalone shareable artefacts |
| Oct 2026 | Express AI Assistant → visual assets from documents | Document content becomes marketing collateral |
| Aug 2026 | Conversational editing (rewrite/replace text, formatting, highlights) + Spaces in-place PDF editing with re-ingest | Natural-language edit loop closed on the server |
| Aug 2026 | Interactive dashboards/reports/timelines/presentations from PDF content; Knowledge Base + Analyzer for Business | Document intelligence beyond the single file |
| May 2026 | "Edit this PDF"/"Convert this PDF" AI prompts; unified Create workflow | Low-friction entry to AI actions |

## Recent bug fixes (Tier B)

**Not found in sources reviewed** — the Acrobat web release-notes page lists feature updates only; no bug-fix list is published there. (Marked as evidence gap, not as "no bugs".)

## Shortcomings & pain points

- **Cloud-first by construction**: upload required; nothing works offline or in a zero-Energy local loop (Fact from product shape; Inference on limits).
- **Edit semantics are prompt-first**: conversational editing has no reviewable typed plan or per-operation preview documented; the model interprets the instruction (Inference from release notes).
- **Feature sprawl / learning curve**: Spaces, Creations, Analyzer, Studio, Express templates, Student Spaces — many surfaces to discover (Inference; corroborated by third-party reviews, Tier E).
- **Single-vendor model dependency**: AI features run on Adobe's hosted models with no local fallback (Inference).

## Borrow / Avoid

**Borrow:** (1) "Creations" as first-class shareable outputs of a document; (2) Spaces Overview/customisable summary that re-ingests edits; (3) per-creation sharing without sharing the whole workspace.
**Avoid:** (1) cloud-only editing as the only path — our edits must be local and verified; (2) prompt-only edits with no explicit resolved plan; (3) stacking generative surfaces ahead of save-truth reliability.
