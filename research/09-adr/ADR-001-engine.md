# ADR-001 — In-bundle PDF engine: pdf.js (parse/render/verify) + @cantoo/pdf-lib (write)

**Status:** Accepted (2026-12-15)

- **Context:** The Anna edition must edit and save PDFs inside an iframe with no server, 50 MB / 2,000-file / 10 MB-per-file bundle limits, strict CSP, single-thread WASM only. Saved-output fidelity is the moat (M1) and the round-2 rejection cause.
- **Options:** (a) server-side engine (Executa / remote API) — rejected: breaks 0-Energy local-first promise and adds server attack surface (Stirling's 2026 critical advisories); (b) commercial WASM SDK (Nutrient) — rejected: licence + bundle size; (c) pdf.js 4.10.38 + @cantoo/pdf-lib 2.11.1 (current); (d) swap to pdf.js 6.5.438 or @embedpdf/core 3.7.0 (pdfium WASM) — deferred to TRIAL/ASSESS.
- **Decision:** Keep pdf.js 4.10.38 for parse/render/text-extraction/verification and @cantoo/pdf-lib 2.11.1 for writing. Full rebuild, never incremental. Verification re-parses with pdf.js (independent of the writer).
- **Evidence / spike:** Node spike 2026-12-15 — 3-page fixture parse+text 149.6 ms cold, load+save 25.1 ms; 201-page save 126.3 ms, re-parse 15.9 ms → verification is ≤20% of save cost. pdf-lib #141/#143 (silent edit loss, incremental corruption) argue for full rebuild + re-parse; pdf.js CVE-2026-16633 affects ≥5.6.83 only, workaround flags applied regardless.
- **Consequences:** Pin exact versions; any pdf-lib bump requires the 50-trial edit matrix green; pdf.js upgrade is a separate TRIAL.
- **Fallback:** stay pinned; if @cantoo/pdf-lib regresses, pin previous 2.11.x or vendor a patch (MIT).
- **Revisit trigger:** benchmark miss on large docs (AC-014) or a pdf.js CVE affecting 4.10.38.
