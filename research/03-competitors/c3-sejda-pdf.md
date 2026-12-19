# C3 — Sejda PDF (online)

| Field | Value |
|---|---|
| Slot | 3 — Power-user favourite |
| Platform | Browser web app (+ Sejda Desktop for offline) |
| Version studied | Live site, fetched 2026-12-15 |
| Last update seen | "New" badges on Redact, Flip, Remove annotations, Workflows (live site 2026-12-15) |
| License | Proprietary freemium (free tier: 200 pages or 50 MB, 3 tasks/hour) |
| Research date | 2026-12-15 |
| Source | https://sejda.com/ · https://www.sejda.com/pricing |

## Core engine & architecture (Inference unless noted)

Server-side PDF processing behind a browser UI: each tool is a separate task endpoint (edit, redact, convert, OCR, etc.) that takes an uploaded file and returns a processed file. Sejda Desktop packages the same toolset for local/offline use. No document model is exposed to the user; tools are one-shot transforms, with **Workflows** chaining several tasks into a pipeline. No AI features are advertised on the live site (Fact: not found in sources reviewed).

## Vital features (max 7)

1. Edit — add text, links, images, shapes; **edit existing PDF text**; annotate.
2. Fill & Sign; Create Forms (make existing PDFs fillable).
3. Redact (New) — permanently black out text/images; Flatten; Protect/Unlock/Watermark.
4. Organise — merge, split (by pages/bookmarks/size/text), extract, rotate, crop, resize, N-up, reorder, delete pages.
5. Convert — PDF→Excel/JPG/PPT/Text/Word; HTML/Word/JPG→PDF.
6. OCR scans → searchable PDF; Deskew; Repair damaged PDFs; Extract images; Edit metadata.
7. Workflows (New) — chain tasks; Bates numbering, header/footer, page numbers, bookmarks, rename by content, grayscale, flip, remove annotations.

## Latest competitive advantages (Tier A/B)

| Shipped | What | Why it wins |
|---|---|---|
| Live 2026-12-15 | Redact (New), Remove annotations (New), Flip (New) | Closing table-stakes gaps with explicit "New" surfacing |
| Live 2026-12-15 | Workflows (New) — configurable tool chains | Power users automate repeated multi-step jobs |
| — | 30+ single-purpose tools with no install, no account for the free tier | Lowest-friction "just get this PDF job done" |

## Recent bug fixes (Tier B)

**Not found in sources reviewed** — Sejda publishes no public changelog or issue tracker; the live site shows feature "New" badges only. (Evidence gap, not absence of bugs.)

## Shortcomings & pain points

- **No AI layer**: no Q&A, summarisation, translation, smart redaction, or natural-language editing (Fact: not on site).
- **Free tier throttling**: 3 tasks/hour, 200 pages / 50 MB per task — daily-driver friction (Fact, pricing/tool pages).
- **One-shot tools, not an editor**: no persistent document session/model, no verified multi-step editing on one open document (Inference from tool-per-task design).
- **No offline verification of saves**: edits are server-applied; the user cannot see what was written beyond the downloaded result (Inference).
- **No collaboration, no version history** documented (not found in sources reviewed).

## Borrow / Avoid

**Borrow:** (1) Workflows as a first-class "recipe" concept (our batch/pipeline already exists — keep it visible); (2) task-completion clarity — each tool has one job and a clear output name; (3) Rename-by-content as a small high-delight utility.
**Avoid:** (1) task-per-upload architecture — one open document, many verified edits; (2) hourly free-tier throttling (Anna Tier 0 = 0 Energy, no task counter); (3) no AI + no plan gate: our AI plans must stay reviewable, not prompt-only.
