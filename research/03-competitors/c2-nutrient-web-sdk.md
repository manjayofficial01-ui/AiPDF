# C2 — Nutrient Web SDK (formerly PSPDFKit)

| Field | Value |
|---|---|
| Slot | 2 — Core-engine specialist |
| Platform | JavaScript/TypeScript SDK embedded in web apps (WASM PDF engine + Document Engine server) |
| Version studied | Web SDK **1.27.0 (2 Dec 2026)**; changelog last updated 2026-12-02 |
| Last update seen | 1.27.0, 2026-12-02 |
| License | Proprietary commercial SDK (Apache-2.0 kernel of EmbedPDF is a different product) |
| Research date | 2026-12-15 |
| Source | https://www.nutrient.io/guides/web/changelog/ (+ release notes 1.24–1.27) |

## Core engine & architecture

Client-side WebAssembly PDF engine (download size reduced in 1.25.0, #58558) with an optional Document Engine backend for collaboration/Instant sync. Model layer owns annotations, geometry, form fields, redaction, content editing; UI layer is framework-agnostic with React 19 bundled (1.26.0). Document Editor (page operations) and Content Editor (existing-text editing) run in standalone mode or against Document Engine. AI Assistant is a server-backed chat that calls tools (memory-exhaustion CVE fixed in 1.25.0).

## Vital features (max 7)

1. Viewer + annotations (highlights, notes, ink, shapes, comments/threads, mentions) with accessibility, keyboard review, dark theme.
2. Content Editor — edit existing text, fonts, size, bold/italic, colour; box-level styling outside edit mode (1.27.0).
3. Forms (AcroForm fill/create, JS keystroke formatting), redaction with presets (SSN etc.), flattening.
4. Document Editor — page insert/delete/rotate/reorder/crop, compare (text comparison UI).
5. Collaboration — Instant sync, Document Engine, permissions, autosave/save-as/incremental saving.
6. AI Assistant — chat over the document with tool calls, streaming, markdown answers.
7. OCR (GdPicture via Nutrient) + text extraction/accessible PDF text order.

## Latest competitive advantages (Tier A/B)

| Shipped | What | Why it wins |
|---|---|---|
| 1.27.0 (2 Dec 2026) | Content Editor controls on a selected text box; `document.willSwap`/`swap` events; AI stream inactivity timeout; many save-fidelity fixes | Mature editing UX on top of a battle-tested engine |
| 1.26.0 (19 Nov 2026) | Redaction reliability (images, form fields, SSN ZIP+4), save crash fix on missing outline, undo recording fixes, React 19 | Hardening the fragile subsystems |
| 1.25.0 (2 Nov 2026) | Smaller WASM engine; CVE-2026-111768 and CVE-2026-111758 fixed; 8-bit lossless JPEG support | Security + footprint |
| 1.24.0 (22 Oct 2026) | Content Editor save fidelity (CORE-1137), OCR text selection, Trusted Types CSP worker fix | Enterprise CSP compatibility |

## Recent bug fixes (Tier B) — maps domain landmines

- CORE-1137 (1.24.0): text/images disappearing or wrong font after saving Content Editor changes.
- CORE-1364 (1.26.0): form values revert after Content Editor changes following incremental export.
- CORE-1335 (1.27.0): text tool font shrinks after saving on macOS; first-line height differs after save.
- CORE-1366 / CORE-1360 / CORE-1321 / CORE-1304 (1.24–1.26): redaction over images fails or removes neighbours; form fields touching redaction removed; SSN preset false-positives ZIP+4; JPEG colour-channel swap.
- CORE-1350 / CORE-1308 / CORE-1307 / CORE-1334: damaged Windows cmap → wrong glyphs; non-ASCII annotation authors garbled after save/reopen; nested bold/italic lost; shrunk-to-fit fields export wrong.
- AND-2250 (1.26.0): crash saving a PDF whose outline points to a missing object.
- CORE-1295 (1.24.0): text extraction returns lines in wrong order in accessible PDFs.
- WEB-5156 (1.24.0): undo reverts other edited annotations on the same page.
- CVE-2026-111768 / CVE-2026-111758 (1.25.0): AI Assistant tool request memory exhaustion; markdown-it ReDoS.
- WEB-5148 (1.24.0): workers fail under Trusted Types CSP.
- WEB-5002 (1.24.0): radio button unchecks on Tab/Enter when viewer is mounted in an **iframe**.

## Shortcomings & pain points

- **Save fidelity is still a recurring defect class** across 1.24–1.27 (content editor, forms, fonts, undo) — the engine is mature but this class never disappears.
- **AI Assistant is server-dependent** and has had security/DoS issues (CVE-2026-111768); no reviewable edit-plan gate documented.
- **Commercial licence + heavy SDK** — not a fit for a self-contained personal Anna bundle; bundle size and licence cost are non-starters (Inference).
- **Iframe/CSP edge cases** (Trusted Types workers, iframe radio buttons) show embedded contexts are under-tested.

## Borrow / Avoid

**Borrow:** (1) explicit save events/state (`willSwap`/`swap`) and autosave semantics; (2) granular bug-driven test matrix (rotation, CJK, redaction-over-image, form+export); (3) box-level text styling outside edit mode.
**Avoid:** (1) treating "saved" as a UI event without re-reading the bytes; (2) unbounded AI tool requests (cap payloads, timeouts); (3) incremental-export-only paths without verification.
