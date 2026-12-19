# C4 — Stirling-PDF (open source)

| Field | Value |
|---|---|
| Slot | 4 — Open-source reference implementation |
| Platform | Self-hosted web app (Docker/JAR), desktop app (Windows/macOS/Linux), browser at stirlingpdf.com |
| Version studied | **v3.6.1 (2026-12-13)**; releases v3.2.0 → v3.6.1 studied |
| Last update seen | 2026-12-13 |
| License | Open source (GitHub `Stirling-Tools/Stirling-PDF`; open-core with paid team plan) |
| Research date | 2026-12-15 |
| Source | GitHub API: releases, issues, security advisories (fetched 2026-12-15) |

## Core engine & architecture

Java backend (Spring) wrapping PDFbox / JPDFium / LibreOffice (replaced by "Stirling Office Convert" in 3.5.0) and a React/TypeScript frontend with an in-viewer editor (EmbedPDF-based viewer; issue #8709 references EmbedPDF font handling). Tools are server endpoints; a pipeline/workflow engine chains them. The viewer gained in-place text editing (3.4.0), PDF/UA accessibility checking + tagging (3.6.0), page editor (3.2.0), password-protected PDF handling without unlocking (3.2.0). Signed desktop builds and a self-hosted server share one codebase.

## Vital features (max 7)

1. 50+ tools: merge/split/organise, compress, convert, OCR, redact, watermark, Bates, forms, sign.
2. In-viewer text editor — click "edit text" in the top bar; server/custom fonts; OCR-document font matching; embedded fonts subset (3.4.0).
3. PDF/UA accessibility — check against PDF/UA-1/2, fix and tag in the viewer (3.4.0 checker, 3.6.0 fix/tag).
4. Certificate signing redesign + hardware signing (PIV/CAC, USB keys, Keychain, Windows cert store) (3.6.0).
5. Pipeline/Workflows + MCP endpoint (issue #8634 shows `/api/v1/convert/{from}/{to}` catalogue).
6. Page Editor (multi-tool replacement) with images, rename, QOL; password-protected PDFs usable without removing password (3.2.0).
7. Read aloud, comments export CSV, dual-page view, auto fit-to-width (3.2.1–3.2.2).

## Latest competitive advantages (Tier A/B)

| Shipped | What | Why it wins |
|---|---|---|
| v3.6.0 (2026-12-12) | PDF accessibility tool: check PDF/UA + fix and tag in viewer | Accessibility moves from report-only to remediation |
| v3.6.0 | Redesigned certificate signing, auto-place into signature boxes, visible stamp, hardware signing | Enterprise/legal signing depth |
| v3.5.0 (2026-11-22) | Office Convert replaces LibreOffice (better/faster conversion, smaller images); desktop reload fix | Conversion quality + footprint |
| v3.4.0 (2026-11-19) | Text editor inside viewer; OCR-document font matching; font subsetting → smaller saved files; PDF/UA-1/2 checker | Editing + accessibility in one release |
| v3.3.0 (2026-11-05) | JPDFium upgrade: better redaction, merge/split, lower memory on big files; Windows ARM64 | Engine hardening |
| v3.6.1 (2026-12-13) | Hotfix: Windows desktop printing; OAuth/OIDC "no token received" | Fast regression response |

## Recent bug fixes (Tier B) — maps domain landmines

- **#8572 (open, 2026-10-20)**: viewer navigation (zoom, scrolling) takes **~17 s per step on large vector PDFs**, web and desktop 3.2.0 — performance cliff.
- **#8709 (open, 2026-10-28)**: FreeText annotations saved in **Courier instead of Helvetica** — fontFamily passed as string to EmbedPDF → saved appearance wrong.
- **#2006 (closed, 2026-10-13, 24 comments)**: flatten form field with text inside → **text is lost**.
- **#2246 (closed, 2026-10-13)**: Add Image makes random changes to the image.
- **#4823 (closed, 2026-11-14)**: Auto Split PDF page dividers not recognised.
- **#8405 (closed, 2026-10-08)**: output filename in a pipeline gets extended by the tools used.
- **#9301 (open, 2026-12-13)**: Windows double-clicking PDFs triggers printing instead of opening after fresh v3.6.0 install (regression).
- **#9203 (open, 2026-12-07)**: Desktop Windows blocks local certificate signing and asks for an account.
- **v3.2.2**: non-embedded fonts rendered with matching widths (PR #8629); annotation issues introduced in 3.2.0 fixed in 3.2.1.
- **Security advisories**: GHSA-hhph-xg49-mvxq **critical** (2026-11-30) enumeration + destructive overwrite of other users' stored documents via `directory` field; CVE-2026-85714 **critical** RCE via H2 (2026-10-02); CVE-2026-119343 medium (AI create-pdf-from-html-agent skips HTML sanitization → WeasyPrint SSRF + local file read); CVE-2026-119342 medium (SVG→PDF LFI); CVE-2026-57485 high (internal service-account API key disclosure via pipeline endpoint); CVE-2026-27625 high (path traversal in markdown→PDF); CVE-2026-34071 medium stored XSS (EML→HTML); CVE-2026-33438 DoS via add-watermark; CVE-2026-33436 low reflected XSS via filename.

## Shortcomings & pain points

- **Performance cliff on large vector PDFs** (#8572, open) — the viewer's zoom/scroll path is the weak spot.
- **Saved appearance vs preview mismatches** (#8709 FreeText font) and **flatten loses content** (#2006).
- **Server attack surface**: 10 advisories in 2026, two critical (path/SSRF/RCE classes) — the cost of server-side processing.
- **Self-hosted complexity** (Docker, LibreOffice/Office Convert, OAuth, admin settings) — not a zero-setup personal tool (Inference).
- **Desktop regressions** after 3.6.0 (#9301, #9203) show the desktop wrapper lags the server features.

## Borrow / Avoid

**Borrow:** (1) PDF/UA **remediation** (check → fix → tag), not just a report; (2) in-viewer text editing entry point; (3) OCR-document font matching + font subsetting to keep saved files small; (4) fast hotfix cadence (3.6.0→3.6.1 in one day).
**Avoid:** (1) server-side processing of user files (our whole engine is in-bundle); (2) unvalidated `directory`/path inputs and server endpoints without allowlists (their critical advisories); (3) large-vector rendering without tiling/lazy page work.
