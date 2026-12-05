# Performance budget — AiPDF Editor (native desktop edition)

**Status:** published 2026-12-05 · **evidence id family:** `E-PERF-*` · **closes:** G11 (image-heavy performance), G15 (idle footprint)

| What | Where |
|---|---|
| Measured numbers (the artifact of record) | `docs/PERF-BASELINE.json` |
| The budgets this document publishes (machine-readable) | `docs/PERF-TARGETS.json` |
| The regression gate that enforces them | `scripts/perf-gate.mjs` (`npm run perf:gate`) |
| The probe that produces the measurements | `scripts/perf-probe.mjs` (`npm run perf:probe`) |

Every row states a **measured** value (observed on the machine in §1, in the run
committed to `docs/PERF-BASELINE.json`) and the **budget** the metric must stay
under. The gate fails a metric when `measured > budget × (1 + tolerance)`.

---

## 1. Machine the numbers come from

| | |
|---|---|
| Machine | Lenovo 83DV |
| CPU | 13th Gen Intel Core i5-13450HX, 16 logical cores |
| RAM | 11.7 GB |
| OS | Microsoft Windows 11 Home 10.0.26300 |
| Node | v25.8.1 |
| Runtime | Electron 33 (`electron.exe`, `electron ^33.4.11`) |
| Build | AiPDF Editor v3.0.0, branch `feature/v3-0-gap-closure` |
| Date | 2026-12-05 |

Five probe sessions were run on this box on 2026-12-05; the committed artifact
holds the last one, taken while the machine was otherwise idle. The earlier
sessions were run while other test suites shared the machine, and they are the
source of the spread quoted in §4.1 — that spread is measurement noise from the
host, and the budgets are sized against it.

## 2. Method

* **Cold start** — a *fresh* `os.tmpdir()` profile for every run, never reused.
  The clock starts before the Electron process is spawned.
* **Warm start** — one profile reused across the three warm runs.
* **Boot** — the moment `window.__aipdfBooted` is true in the renderer.
* **First painted frame** — two signals, deliberately:
  * app-only scenarios: the first `requestAnimationFrame` callback after boot
    (there is no document, so there is no ink to wait for);
  * document scenarios: the moment the **document canvas** (`canvas.pdf`)
    carries **real ink** — a non-white pixel sample of its top-left 600 × 600
    region, polled on every animation frame. This is *not* "the file finished
    loading": it is the first frame a user could actually see.
* **Cold open** — the PDF is passed on the command line, exactly as a double
  click would; the profile is fresh.
* **Memory** — the working set (`WorkingSetSize`) of every process in the
  Electron tree. Descendants are walked **recursively** and the process list is
  re-queried until the descendant set stops growing, so GPU and utility
  processes are never missed. `PrivatePageCount` is recorded alongside, and the
  tree is measured **twice** for a document scenario: at the first painted
  frame and 10 s later (§5.2).
* **Process role** — **observed**, never assumed: the Chromium `--type=` switch
  on the process command line (`renderer`, `gpu-process`, `utility`, …). A
  process that carries no `--type=` switch and is not the root process is
  labelled `unknown`. In every run the tree was exactly: root → `main`, plus
  one `renderer`, one `gpu-process` and one `utility`
  (`--utility-sub-type=network.mojom.NetworkService`, i.e. the network service).
* **Aggregate** — the **median** over the runs of a scenario. Every raw
  per-run number is in the artifact.
* **Run counts** — probe: 3 cold / 3 warm / 2 text open / 2 image open, plus 2
  launches per idle-footprint candidate. Gate: 1 launch per scenario (reduced so
  it fits a CI job); the gate prints this reduction on every run.

## 3. Fixtures

Both fixtures are written to the OS temp directory (`…\Temp\aipdf-perf-fixtures`),
never into the repository, and are cached between runs.

| Fixture | Pages | Bytes | Per-page image bytes | Notes |
|---|---|---|---|---|
| `text` | 300 | 519,493 | — | Helvetica text only. Unchanged from the previously committed baseline, so the startup/open numbers stay comparable. |
| `image` | 300 | 98,407,954 | min 318,782 · **median 327,986** · max 337,887 | **Image-heavy.** Every page carries a real 1240 × 1754 px (150 dpi A4) JPEG raster of scan-like content — text blocks plus per-pixel scanner grain, so it cannot compress to a blank page. **No text layer at all** (`textLayerBytes: 0`), which is what makes it a stand-in for a scanned deck rather than a text PDF with pictures. 328 KB of raster per page. |

## 4. The published budget

`docs/PERF-TARGETS.json` holds these as machine-readable entries
(`{ id, label, metric, max, unit, source, scope }`); the gate enforces them.

### 4.1 Startup and document open

| Evidence id | Metric | Measured | **Budget** | Scope |
|---|---|---|---|---|
| `E-PERF-COLD-BOOT` | Cold start → `__aipdfBooted` | 1259 ms | **3000 ms** | app, fresh profile |
| `E-PERF-COLD-FRAME` | Cold start → first painted frame | 1264 ms | **3000 ms** | app, fresh profile |
| `E-PERF-COLD-RENDERER-BOOT` | App-side startup work (renderer start → app ready) | 975 ms | **2000 ms** | app, fresh profile |
| `E-PERF-WARM-BOOT` | Warm start → `__aipdfBooted` | 1142 ms | **3000 ms** | app, reused profile |
| `E-PERF-TEXT-OPEN` | 300-page **text** PDF: boot → first painted frame | 231 ms | **1200 ms** | document open |
| `E-PERF-IMAGE-OPEN` | 300-page **image-heavy** PDF: boot → first painted frame | 1388 ms | **3500 ms** | document open |

*Observed spread across the five sessions:* cold boot 1259–5575 ms, text open
231–1049 ms, image open 1308–2488 ms.

**Why the startup spread is 4×, and which number to trust.** The Electron
distribution is ~250 MB. The wall-clock cold boot measures *that* as much as it
measures the app: it ranges from 1259 ms (Electron hot in the OS page cache, idle
box — the committed artifact) to 5575 ms (paged out, on a busy box).
`E-PERF-COLD-RENDERER-BOOT` is the same startup measured on the renderer's own
clock, so it excludes the OS paging and is stable at **975–1371 ms** when the box
is quiet. That is the number that moves when application code gets slower. It is
CPU-bound, though, so under contention it doubles (measured 1404 ms quiet, 2639 ms
while the box was running other test suites), and it therefore carries a 60 % band
rather than the default 15 %. The two wall-clock startup budgets carry the same
wider band for the same reason, and the gate prints which band it applied to each
metric.

**The image-heavy open costs 6.0× the text open** (1388 ms vs 231 ms) on the
same machine, for a 190× larger file. That is the headline of G11: image-heavy
input is not a start-time problem for this app, it is a **memory** problem
(§5.2).

### 4.2 Memory

| Evidence id | Metric | Measured | **Budget** | Scope |
|---|---|---|---|---|
| `E-PERF-IDLE-WS` | Idle working set, whole Electron tree | 350.6 MB | **460 MB** | app, idle |
| `E-PERF-IDLE-PRIVATE` | Idle **private** bytes, whole tree | 166.4 MB | **220 MB** | app, idle |
| `E-PERF-IDLE-PROCS` | Idle process count | 4 | **4** | app, idle |
| `E-PERF-TEXT-WS` | Working set, 300-page text PDF open (first paint) | 493.5 MB | **700 MB** | document open |
| `E-PERF-TEXT-WS-SETTLED` | Working set, 300-page text PDF open (+10 s) | 474.8 MB | **700 MB** | document open |
| `E-PERF-IMAGE-WS` | Working set, 300-page image-heavy PDF open (first paint) | 995.9 MB | **1400 MB** | document open |
| `E-PERF-IMAGE-WS-PEAK` | Working set, 300-page image-heavy PDF open (+10 s) | 2202.0 MB | **2300 MB** | document open |
| `E-PERF-IMAGE-PROCS` | Process count with the image-heavy PDF open | 4 | **4** | document open |

### 4.3 Per-role breakdown

The per-role budgets are the regression guard for the breakdown published in §5.

| Evidence id | Role | Idle measured | **Idle budget** | Image-heavy (first paint) | **budget** | Image-heavy (peak) | **budget** |
|---|---|---|---|---|---|---|---|
| `…-RENDERER` | renderer | 116.6 MB | **180 MB** | 516.1 MB | **900 MB** | 1721.5 MB | **1800 MB** |
| `…-MAIN` | main | 103.5 MB | **160 MB** | 307.7 MB | **450 MB** | 308.1 MB | **450 MB** |
| `…-GPU` | gpu | 77.6 MB | **150 MB** | 105.1 MB | **180 MB** | 105.1 MB | **180 MB** |
| `…-UTILITY` | utility | 53.2 MB | **120 MB** | 67.0 MB | **150 MB** | 67.3 MB | **150 MB** |
| `E-PERF-TEXT-*` | all four, text fixture | — | 320 / 180 / 150 / 110 MB | — | — | — | — |

### 4.4 Web edition field metrics — **not measured**

| Evidence id | Metric | Budget | Status |
|---|---|---|---|
| `E-PERF-WEB-LCP-P75` | LCP p75 (field) | 2500 ms | **notexercised** |
| `E-PERF-WEB-INP-P75` | INP p75 (field) | 200 ms | **notexercised** |
| `E-PERF-WEB-CLS-P75` | CLS p75 (field) | 0.1 | **notexercised** |

The three numbers above are **placeholders, not claims** — see §6.

## 5. What the measurements show

### 5.1 Idle footprint (G15)

Per-process, **observed** from the Chromium `--type=` switch. `share` is of the
tree's working-set sum; `private` is the process's own (non-shared) bytes.

| Role | Working set | Share | Private bytes | Processes |
|---|---|---|---|---|
| renderer | 116.6 MB | 33.2 % | 51.7 MB | 1 |
| main | 103.5 MB | 29.4 % | 76.6 MB | 1 |
| gpu | 77.6 MB | 22.2 % | 22.2 MB | 1 |
| utility (network service) | 53.2 MB | 15.2 % | 15.6 MB | 1 |
| **tree total** | **350.6 MB** | 100 % | **166.4 MB** | **4** |

### 5.2 With the 300-page image-heavy PDF open (G11)

| Role | At the first painted frame | Share | 10 s later (the peak) | Share | Peak private |
|---|---|---|---|---|---|
| renderer | 516.1 MB | 51.9 % | **1721.5 MB** | 78.2 % | 1670.0 MB |
| main | 307.7 MB | 30.9 % | 308.1 MB | 14.0 % | 264.6 MB |
| gpu | 105.1 MB | 10.5 % | 105.1 MB | 4.8 % | 23.3 MB |
| utility | 67.0 MB | 6.7 % | 67.3 MB | 3.1 % | 15.8 MB |
| **tree total** | **995.9 MB** | 100 % | **2202.0 MB** | 100 % | **~1974 MB** |

**The image-heavy case keeps working after the first paint.** The tree is still
climbing ten seconds later: 995.9 MB at the first painted frame → **2202.0 MB**,
of which the renderer alone holds 1721.5 MB (1670 MB committed private). The same
measurement on the **text** fixture is flat — 493.5 MB at the first paint,
474.8 MB ten seconds later, i.e. it *falls* slightly. The growth is therefore
caused by the **raster content**, not by the page count:

* the renderer's live JS heap is 105.8 MB with the image fixture against
  16.0 MB with the text fixture (measured `performance.memory`);
* the DOM holds only 2 live page canvases (9 MB of pixels) and 302 thumbnail
  canvases (52 MB of pixels) in **both** cases — the canvases are not the
  memory;
* what grows is native memory outside the JS heap: the **decoded page rasters**
  that PDF.js produces when a page is rendered (the thumbnail strip renders
  every page, and each 1240 × 1754 JPEG decodes to 8.7 MB of RGBA).

Because the image-heavy case is still climbing at the first painted frame, the
"at first paint" numbers are a moving target: the tree measured 928–1163 MB
and the renderer 470–847 MB across five sessions. The budgets are sized to
that observed range.

**The +10 s transient is the one genuinely noisy metric, and it is budgeted as
an envelope rather than as a single number.** How many rasters the renderer has
decoded ten seconds after the first paint depends on the host and on the
viewer's own prefetch timing, so the same build measured the tree at
**1579.4 / 1659.2 / 2202.0 MB** and the renderer at **1110.1 / 1224.5 /
1721.5 MB** across three independent sessions. The two peak budgets
(`E-PERF-IMAGE-WS-PEAK` 2300 MB, `E-PERF-IMG-PEAK-RENDERER` 1800 MB) are set
above the worst of those observations, and the **stable** guard for the same
concern is the pair taken at the first painted frame
(`E-PERF-IMAGE-WS`, `E-PERF-IMG-RENDERER`), which move by ~7 % rather than
~55 %.

**This is the honest characterisation of image-heavy input for this app: the
open is ~6× slower than the text fixture, and the memory peaks at ~2.2 GB —
4.6× the text fixture — because the decoded rasters are held per rendered page.
** Fixing it means releasing the decoded image of a page once its thumbnail is
drawn, which is an application-source change (§7).

### 5.3 The headline number overstates the footprint

The published "357 MB idle" (and the 350.6 MB measured here) is the **sum of
per-process working sets**. Chromium's shared code and the ~250 MB Electron
distribution are mapped into all four processes, so that sum counts them four
times. The tree's **private** bytes — memory that is genuinely the app's own —
are **166.4 MB**, and that number was stable at 164–169 MB in *every* run of
*every* session, while the working-set sum moved between 350 MB and 471 MB.

**The real idle footprint is ~167 MB, not ~350–470 MB.** The variance in the sum
comes almost entirely from the GPU process (67 → 114 MB) and the network
service (53 → 84 MB) mapping more shared pages run to run; the renderer and the
main process are stable (117–139 MB and 102–134 MB).

## 6. What is **not** measured

### 6.1 Web edition LCP / INP / CLS (p75) — the data does not exist

**There is no production traffic for the web edition, so no field p75 for LCP,
INP or CLS exists.** Not "not measured yet" — *not collectable* from anything
this repository holds. No number is published for them, and none is invented:
the three entries in `docs/PERF-TARGETS.json` carry `measurable: false`, and the
gate reports them as **`notexercised`** with their reason instead of counting
them as passes.

What local lab numbers could and could not stand in for:

* **LCP** — a local "time to first painted frame" measures *this machine's*
  render, not a user's experience on their network and device. It is a useful
  regression guard for the desktop app (and is what §4.1 uses it for), but it is
  not a field LCP, and a local number cannot produce a p75 over a user
  population.
* **INP** — an interaction-latency distribution over *real input*. Nothing in a
  boot or open benchmark produces it; even a local interaction test would be a
  single machine's single input, not a p75.
* **CLS** — a layout-shift observation over real content and real viewport
  changes. Again, a local number would characterise one synthetic session.
* The desktop numbers transfer in one direction only: they say the Electron app
  is not the bottleneck on this hardware. They say nothing about the browser
  edition's field experience.

To make those rows real, the web edition needs a deployed build with a RUM
collector and a defined traffic window. Until then they stay `notexercised`.

### 6.2 Also outside the measured scope

* **Rival footprints were not measured.** The register's "heavy on system
  resources" evidence for Acrobat is 180 *mentions*, not a measurement. No
  rival number is published here.
* **The web edition was not measured at all** — only the native Electron app.
* **Sustained behaviour** (hours of editing, repeated document opens, many
  documents in one session) is not measured; every number here is a
  single-document, single-session measurement.
* **The decay of the image-heavy peak** was observed in a side experiment
  (renderer back to ~320 MB about 20 s after the peak, as the thumbnail strip
  virtualises) but is **not** a published budget — it is timing-dependent and
  was not measured systematically.

## 7. G15 outcome — no safe ≥ 25 % reduction exists

G15's release gate reads: *"Published breakdown; ≥ 25 % reduction **if a safe
fix exists**"*. The conditional was tested, honestly, and the answer is **no**:
within what can be changed safely, no candidate reached 25 %, and **no
application source was modified**.

Measured candidates — each is a Chromium command-line switch set applied to the
**unmodified** app, i.e. exactly what a `main.js` change would append. Three
sessions; the two quiet ones agree:

| Candidate | Session A | Session B | Session C | Δ vs baseline | Processes | Private bytes |
|---|---|---|---|---|---|---|
| baseline (as shipped) | 361.7 MB | 360.4 MB | 383.0 MB | — | 4 | 164.7 / 167.2 / 167.3 MB |
| `--disable-gpu` | 361.8 MB | 358.9 MB | 359.2 MB | **0 % / −1.4 %** | 4 | ~165 MB |
| `--disable-gpu --disable-gpu-compositing --disable-software-rasterizer` | 349.0 MB | 346.9 MB | 348.6 MB | **−4.6 % / −3.7 % / −4.3 %** | 4 | ~157 MB |
| `--in-process-gpu` | 343.4 MB | 346.2 MB | 350.3 MB | −6.1 % / −3.9 % / −3.9 % | 3 | 203.8 / 202.1 / 204.1 MB |
| `--renderer-process-limit=1` | 371.5 MB | 407.9 MB | 368.4 MB | +1.6 % / +13 % / +1.1 % | 4 | ~166 MB |
| `--disable-background-networking --disable-component-update …` | 361.7 MB | 450.8 MB | 366.2 MB | 0 % / +25 % / +0.5 % | 4 | ~167 MB |

* **Best repeatable candidate: ≈ −4 %** (`--disable-gpu-compositing`), far from
  25 %.
* `--in-process-gpu` is the only candidate that removes a process (3 instead of
  4), but it is an unsupported Chromium flag and it **raises** the tree's
  private bytes from ~167 MB to ~204 MB — the GPU's memory moves into the main
  process instead of disappearing. It is a relocation, not a reduction, and not
  a safe default.
* `--disable-gpu` on the command line changes **nothing** (0 %): the app
  already calls `app.disableHardwareAcceleration()`, and Chromium still keeps a
  GPU process for software compositing. **The GPU process cannot be removed
  from Electron 33 by configuration.**
* `--renderer-process-limit=1` and the background-service switches are inside
  the noise, and the background-service row (0 %, +25 %, +0.5 %) shows how wide
  the run-to-run noise is on a shared box.

**Why 25 % is out of reach here.** A 25 % cut of the ~361 MB baseline the candidates were
measured against is ~90 MB.
The only block that large is the GPU process (67–114 MB) — and it is not
removable (above). The next-largest blocks are the renderer (123 MB) and the
main process (106 MB), both dominated by Chromium/Electron runtime overhead
rather than app data: the renderer's private bytes are 51 MB while its live JS
heap is 16.3 MB when measured during the 300-page text open, so most of the
renderer's footprint is the runtime and the eagerly loaded module graph, not a
cache the app can drop. Shrinking those means changing application source — the
renderer's module graph, the main process's module graph, or how the 98 MB
document bytes are held across main and renderer. **That is `src/` territory,
owned by another worker, and it was not touched.**

The honest conclusion: **the ≥ 25 % reduction does not exist as a safe
change.** What does exist is a better measurement of the same number: the true
idle footprint is ~167 MB of private bytes, and the 357 MB headline counts
shared pages up to four times. Publish that, gate it (`E-PERF-IDLE-PRIVATE`,
`E-PERF-IDLE-WS`, `E-PERF-IDLE-PROCS`), and revisit the GPU process only if the
app moves off Electron 33 or onto a platform where the GPU process can be
dropped.

## 8. The gate

```powershell
npm run perf:gate          # node scripts/perf-gate.mjs
```

The gate re-measures the same four scenarios, compares every measured value
against `docs/PERF-TARGETS.json`, and prints **the measured value, the budget
and the verdict for every metric** — a pass count on its own is not evidence.
It exits non-zero when any metric fails.
* **Tolerance** — the default band is **15 %** (`docs/PERF-TARGETS.json` →
  `tolerance`): a metric fails only when `measured > max × 1.15`. The band
  absorbs normal machine-to-machine variance — a fresh-profile Electron boot
  moves by several hundred ms and the tree working set by tens of MB between
  runs, most of it from the OS page cache — **without** leaving room for a
  product regression. It is measurement noise, not headroom. Two families of
  budgets override it: the three startup budgets (60 %, because they are
  dominated by the host — page-in and CPU contention — rather than by the app)
  and the process-count budgets (0 %, so a fifth process fails). The gate prints
  the band it applied.
* **Run counts** — the gate uses 2 cold launches (median), 1 warm, 1 text open and
  1 image open (probe: 3/3/2/2). The cold scenario is measured twice because
  the *first* launch of a process pays the OS page-in cost for the ~250 MB
  Electron distribution, which on a shared host can stretch by seconds; the
  median drops that artefact. The reduction is printed on every run so it is
  never invisible; the band covers what a single run cannot average out.
* **`notexercised`** — a metric that cannot be measured on the current machine
  (the web edition's p75 field data) is reported with its reason and is **not**
  counted as a pass.
* **Final line** — `PERF_GATE_RESULT pass=N fail=M notexercised=K`, house style.

## 9. Reproducing

```powershell
npm run perf:probe         # regenerates docs/PERF-BASELINE.json (the artifact of record)
npm run perf:gate          # re-measures and compares against the published budgets
```

Both scripts write to the OS temp directory and never into the repository; the
300-page fixtures are cached in `…\Temp\aipdf-perf-fixtures` and rebuilt only
when the generator changes (`AIPDF_PERF_REBUILD=1` forces a rebuild). The
probe's output path can be overridden with `AIPDF_PERF_OUT`; the gate's budget
path with `AIPDF_PERF_TARGETS`.
