# ADR-007 — OCR: single-thread WASM SIMD cores + curated language packs in-bundle

**Status:** Accepted (2026-12-15)

- **Context:** Anna iframes are not cross-origin isolated → no `SharedArrayBuffer`/pthreads. The full `web-dist` is 67.52 MB (tesscore 43.17 MB + tessdata 17.40 MB), over the 50 MB bundle cap; `eng.traineddata` (best) is 10.4 MB, over the 10 MB per-file cap.
- **Options:** (a) ship all Tesseract cores/packs (rejected: quota); (b) curate: three LSTM-only cores (`relaxedsimd-lstm`, `simd-lstm`, `lstm`) + `eng` from tessdata_fast + vendored `hin`/`nep` (current `build-anna.mjs`, chosen); (c) drop offline OCR and rely on host AI-vision (rejected: breaks 0-Energy OCR).
- **Decision:** Keep (b). Renderer creates workers with OEM 1 (LSTM-only). OCR is Tier 0 (0 Energy). If benchmarks miss the ≤4 s/page @200 DPI target, try worker-side tiling/OffscreenCanvas first (TRIAL), not a model swap.
- **Evidence:** bundle audit — stale bundle tesscore 19.34 MB + tessdata 4.74 MB → total 31.15 MB, 19 MB headroom; `tesseract.js` 7.0.0 claims faster recognition (`CLAIMED`); `tesseract.js-core` 7.0.0 installed.
- **Consequences:** Three OCR languages; no OSD; scanned-page OCR quality = tessdata_fast tier for English.
- **Fallback:** host AI-vision OCR via `anna.llm.complete` image blocks (consent + Energy label) for difficult scans.
- **Revisit trigger:** bundle approaches 40 MB, or a language pack request beyond eng/hin/nep.
