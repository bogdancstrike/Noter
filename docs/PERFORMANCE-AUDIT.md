# Performance audit (2026-12-20)

What makes Noter slow or heavy, measured on this machine (32 cores, Linux,
WebKitGTK under Xvfb), ranked by what it costs a person: time or memory
saved × how often it happens. Every figure comes from a run, not an
estimate; the scripts that make them are named. *Fixed* items are in the
code now; README › Performance has their before/after tables.

**History.** This audit was run on the Electrobun app, a Bun process
beside the window, before Noter switched to Tauri 2 and a Rust back end
on 2026-12-21. Findings about the Bun process, Electrobun's messages and
`src/bun/` files describe that app; those files and the TypeScript back
end are gone, and the Rust core (`native/`) answers every request. The
figures stay as measured; the Tauri rows below are marked as such.

How it was measured:

- **The real app:** `bun scripts/bench-startup.ts` builds nothing; it runs
  the built app (then `bunx electrobun build`; now the Tauri build) under `xvfb-run` and
  `dbus-run-session` in its own HOME, with the demo vault, a synthetic
  Markdown vault (`--notes N`) or a big note open at start (`--big MB`),
  and prints the `NOTER_TIMING=1` start-up marks of both processes and
  each process's RSS/PSS (`/proc/<pid>/smaps_rollup`). With
  `NOTER_TIMING=1` the Bun process (then) also printed every request of the
  first 20 s that takes 20 ms or more.
- **The Bun side (then the back end):** `bun --cpu-prof` on the code paths, run as scripts
  (import, export, scheduler, clones), and the bench scripts
  (`bench-import.ts`, `bench-index.ts`, `bench-files.ts`,
  `bench-graph.ts`).
- **The view:** WebKit has no profiler here (no inspector under Xvfb,
  `perf` not allowed), so the view was measured with marks
  (`performance.now()` around the step, sent to Bun with `logToBun`) and
  by experiment (the same build with one thing changed).

## Ranked findings

| # | Finding | Measured | How often | Status |
| ---: | --- | --- | --- | --- |
| 1 | **Font look-ups at start.** WebKitGTK resolves every family of every font stack through fontconfig before the first layout, the missing ones (`-apple-system`, `Segoe UI`, `SF Mono`…) as slowly as the rest | First layout 416 ms; view ready 1,236 ms | Every start | **Fixed (TypeScript):** the window measures once, in idle time, which families the engine skips and drops them from its stacks (`src/mainview/fontprune.ts`; kept until the font folders change). First layout 63 ms, ready **679 ms (−45%)**; the same widths to the pixel in Latin, Greek, Cyrillic, CJK and emoji |
| 2 | **Electrobun's base64 on every message** between the Bun process and the window: `atob(…).split("")` and a string a byte. Opening a big note sends its whole document | 20 MB note at start: ready 4,735 ms, window process 1,716 MB; 14 MB decoded in 103 ms with a 772 MB spike (encode 259 ms) | Every message; big notes, search results, the vault listing | **Fixed (patch):** one-pass `Buffer`/`Uint8Array.fromBase64` (`patches/electrobun@1.18.1.patch`). Ready **3,110 ms**, window **615 MB**, Bun 598 → 494 MB; 14 MB in 2–10 ms |
| 3 | **Folder import** parses every Markdown file in script, one at a time | 20,000 notes 4.6 s, peak 1,288 MB; 2,000 notes 917 ms | Each import of a folder (also the first look at a vault) | **Ported to Rust** (`native/src/markdown/import.rs`): 20,000 notes **1.0 s**, peak 992 MB; 2,000 notes **130 ms** |
| 4 | **Markdown export of a folder was quadratic:** the page-title map was rebuilt for every page, and `escapeMd` looked at every character | 20,200 pages 30.5–39 s, peak 2.1 GB; one file 3.5 s | Each export, backups | **Fixed (TypeScript, algorithm):** **1.5 s** and **1.3 s**. Rust was not needed: what is left is spread over many small steps (htmlTree, inline Markdown, file writes) |
| 5 | **Undo snapshots of the whole document** (`begin()` in `src/mainview/state.ts`: `JSON.parse(JSON.stringify(doc))`, up to 120 kept). Each field typed into first, and each undo/redo, clones the note | 20 MB note: 39 ms to stringify + 10 ms to parse per snapshot, **20 MB a snapshot** (20 snapshots +401 MB; up to 2.4 GB at 120); a 1 MB note 27 MB for 20 | Every edit of a big note | **Fixed (TypeScript, row 130.7):** snapshots share every unchanged part with the one before and never copy text (`src/shared/snapshot.ts`). The bench's 20 MB note, in the window: **25.0 → 7.0 ms and 18.4 MB → 8 KB a step**; 20 steps in Bun: heap +290 → **+4.4 MB**. Details below |
| 6 | **The window's scripts held in two bytes a character** because ~3,000 characters of the 12.5 MB bundle are outside Latin-1 | Window process 304 MB RSS, PSS 146 MB | Always | **Fixed (build step):** `scripts/ascii-views.ts` rewrites them in ASCII escapes, checked to parse to the same syntax tree and values: window **281 MB**, PSS 123 MB (−23 MB) |
| 7 | **The vault listing at 100,000 notes** is a 14 MB JSON message, made in 45–65 ms and sent at start | Ready 828–964 ms (after #2) | Every start with a big vault | Open, low: a compact form (names in a table, numbers for kinds) or listing folders as they open would halve it |
| 8 | **Idle memory with 100,000 notes** — Bun process 1.86 GB, window 291 MB | — | Always, big vaults | In progress elsewhere: the note-index port (row 127) and Find in notes in Rust moved the index entries out of script objects |
| 9 | **The icon table in both bundles** (`src/shared/icons.ts`, 7.6 MB of the 12.5 MB view bundle; 6.2 MB of it base64 PNG of two raster sets) | Compiling it ~13 ms; a build without the raster sets: −25 MB window PSS, start-up within noise | Always | **Fixed (row 130.8):** the raster sets' pictures are a script of their own, loaded the first time one is drawn. Main bundle 12.75 → 6.59 MB; window at idle **−12 MB** (Electrobun, PSS and USS) and **−27 MB** (Tauri, PSS); view script ran −32 ms. Details below |
| 10 | **Minifying the view bundle** | 12.5 → 10.75 MB; JSC compiles the whole bundle in ~40 ms | Every start | Not done: ~5 ms to win, and stack traces in logs would lose names |
| 11 | **The first run** takes ~2.9 s to ready against 0.68 s for later ones | WebKit's caches (fonts, shaders, the network process) are cold | Once per install | Not ours to fix; noted |
| 12 | **Project scheduling** (`schedule()` in `src/shared/project.ts`) | 1,000 tasks 3.4 ms, 5,000 9.9 ms, 20,000 35.7 ms (linear) | Each edit of a plan | Fine; not worth Rust. Two small things if plans grow: `linkProblem` copies the link list for each link, and the topological sort uses `queue.shift()` |
| 13 | **Saving** (`toHtml`) | ~67 µs a page; a 20 MB note ~0.2 s | Each save | Fine |
| 14 | **The CLI** (`src/cli/`) | Scaffolds plugins; nothing heavy | — | Nothing to do |
| 15 | **Reading the system colour scheme** (`gsettings`) at start | ~1 ms | Every start | Fine |

## What moved to Rust, and why not more

- **Folder import** (#3) is CPU work over many independent files with a
  parser already in Rust (the workspace reader's), so it scales on every
  core: 4.5× at 20,000 notes and 7× at 2,000. Files with pictures or
  embeds, reviews, text that is not UTF-8 and anything else the native
  reader would not reproduce exactly go to the TypeScript reader, in the
  same walk, so the picture budget and attachment order stay as they were.
  Parity (then): `src/bun/vaultimport.native.test.ts`, since deleted (the repository's
  Markdown, the benchmark's notes, the edge cases under six titles, 5,000
  random notes, a whole folder against `NOTER_NATIVE=0` in another
  process) and Rust unit tests.
- **Export** (#4), **start-up** (#1), **messages** (#2) and the **bundle
  encoding** (#6) were won in TypeScript, a patch and a build step: the
  cost was in an algorithm or in how WebKit/Electrobun (then the shell) handled data, not
  in computation Rust would do faster.
- **Scheduling, saving, the CLI**: measured fast enough; a port would
  add a second implementation to keep in step for no felt gain.

## Rows 130.7 and 130.8 (2026-12-21)

**Raster icon sets on first use (130.8).** `scripts/build-icons.ts` now
writes the two raster sets' pictures (`ciscopng`, `classic`; 6.2 MB) to
`src/shared/iconrasterdata.ts`; `icons.ts` keeps every icon's name, group,
view box and status names, and a raster icon's `body` and `states` are
getters over the table (`src/shared/iconraster.ts`). Bun (then the back
end; tests and scripts now) reads the table at once, so what it writes is unchanged;
the window loads it as `views/iconsets/index.js` (a view entry that
`scripts/build-views.ts` builds into build/tauri/views) when an icon of those sets is first drawn,
draws an empty group meanwhile and repaints once it is in. Everything the
window writes waits for it first: saves and exports under Tauri
(`transport.ts`, `rpcshims.ts`), Word rasters, picture exports, Copy SVG.

| Window at idle, demo vault | Before | After |
| --- | ---: | ---: |
| Electrobun, `bench-startup.ts --runs 4 --idle 30`, medians: WebKit web process RSS / PSS / USS | 271 / 134 / 98 MB | **261 / 122 / 85 MB** |
| Electrobun, same, `--idle 10` (two more rounds) | PSS 170, 140 MB · USS 148, 104 MB | PSS **158, 128** MB · USS **136, 92** MB |
| Electrobun, view script ran / ready (median) | 408 / 671 ms | **376 / 639 ms** |
| Tauri, `tauri-smoke.sh … 12`, 3 runs each: web process PSS | 187.6, 187.4, 187.8 MB | **160.2, 160.6, 159.3 MB** |
| Tauri, total PSS of the instance | 294.7, 294.2, 295.2 MB | **262.7, 263.9, 263.0 MB** |
| Main view bundle (Electrobun, after ascii-views) | 12.75 MB | **6.59 MB** (+ 6.21 MB `iconsets/index.js` on first use) |

The Electrobun gain (measured before the switch) is half the audit's estimate because its bundle is
held in one byte a character since row 130.3; the Tauri build, whose
views are not rewritten in ASCII, gains the full amount. A note that
draws a raster icon loads the set (+~12 MB Electrobun, +~33 MB Tauri, as
before). USS (private pages) is the figure to compare: PSS moves with the
other WebKit apps running beside the bench, so `bench-startup.ts` now
prints USS and the medians of the warm starts.

**Undo snapshots that share (130.7).** `snapshot(doc, previous)` returns
what the JSON round trip returns, to the key order, but every part equal
to the same part of `previous` (a page, a block, a row …; array items
matched by `id`) is that part, and strings are the note's own; undo and
redo restore a copy (`thaw`). The history still keeps 120 steps; a step
now costs the path to what changed.

| The bench's 20 MB note (`--big 20`: 289 pages, 18.4 MB of JSON) | JSON clone | Shared snapshot |
| --- | ---: | ---: |
| One step after a typed word, in the window (e2e "Row 130.7", WebKitGTK; Electrobun / Tauri) | 25.0 / 26.0 ms, 18.4 MB | **7.0 / 6.0 ms, 8.2 KB** |
| The same in Bun (`snapshot.test.ts`) | 23–25 ms, 18.4 MB | **6.6–7.5 ms, 8.2 KB** |
| 20 steps, heap growth (Bun, `bun:jsc` heapStats after a full GC) | +290 MB | **+4.4 MB** (the first step is the note's objects, no text) |
| Undo: restoring a copy (`thaw`) | — (the clone was handed over) | 9.0 ms in the window |

Start-up with the big note open is unchanged (no snapshot is taken at
start). An earlier 10-second sample showed the window at 610 MB before
and 390 MB after, but that was garbage collection timing: the old build
reads 400 MB after 30 seconds idle too.

## Recommended next

1. The 100,000-note listing (#7): a compact message or folders listed as
   they open.
2. Undo history capped by bytes as well as steps: with shared snapshots a
   step is small, so this matters only for edits that touch the whole
   note (Replace across a big note, a big paste).
