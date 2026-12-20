# Performance audit (2026-12-20)

What makes Noter slow or heavy, measured on this machine (32 cores, Linux,
WebKitGTK under Xvfb), ranked by what it costs a person: time or memory
saved × how often it happens. Every figure comes from a run, not an
estimate; the scripts that make them are named. *Fixed* items are in the
code now; README › Performance has their before/after tables.

How it was measured:

- **The real app:** `bun scripts/bench-startup.ts` builds nothing; it runs
  the built app (`bunx electrobun build`) under `xvfb-run` and
  `dbus-run-session` in its own HOME, with the demo vault, a synthetic
  Markdown vault (`--notes N`) or a big note open at start (`--big MB`),
  and prints the `NOTER_TIMING=1` start-up marks of both processes and
  each process's RSS/PSS (`/proc/<pid>/smaps_rollup`). With
  `NOTER_TIMING=1` the Bun process also prints every request of the
  first 20 s that takes 20 ms or more.
- **The Bun side:** `bun --cpu-prof` on the code paths, run as scripts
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
| 5 | **Undo snapshots of the whole document** (`begin()` in `src/mainview/state.ts`: `JSON.parse(JSON.stringify(doc))`, up to 120 kept). Each field typed into first, and each undo/redo, clones the note | 20 MB note: 39 ms to stringify + 10 ms to parse per snapshot, **20 MB a snapshot** (20 snapshots +401 MB; up to 2.4 GB at 120); a 1 MB note 27 MB for 20 | Every edit of a big note | **Open.** Needs structural sharing (pages unchanged since the last snapshot kept by reference) or a byte budget; it is the editor's area (another agent edits it now), so it is left as a recommendation, not done |
| 6 | **The window's scripts held in two bytes a character** because ~3,000 characters of the 12.5 MB bundle are outside Latin-1 | Window process 304 MB RSS, PSS 146 MB | Always | **Fixed (build step):** `scripts/ascii-views.ts` rewrites them in ASCII escapes, checked to parse to the same syntax tree and values: window **281 MB**, PSS 123 MB (−23 MB) |
| 7 | **The vault listing at 100,000 notes** is a 14 MB JSON message, made in 45–65 ms and sent at start | Ready 828–964 ms (after #2) | Every start with a big vault | Open, low: a compact form (names in a table, numbers for kinds) or listing folders as they open would halve it |
| 8 | **Idle memory with 100,000 notes** — Bun process 1.86 GB, window 291 MB | — | Always, big vaults | In progress elsewhere: the note-index port (row 127) and Find in notes in Rust moved the index entries out of script objects |
| 9 | **The icon table in both bundles** (`src/shared/icons.ts`, 7.6 MB of the 12.5 MB view bundle; 6.2 MB of it base64 PNG of two raster sets) | Compiling it ~13 ms; a build without the raster sets: −25 MB window PSS, start-up within noise | Always | Open, medium: load the raster sets on first use (needs the icon renderer to wait for them; it is synchronous today) |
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
  Parity: `src/bun/vaultimport.native.test.ts` (the repository's
  Markdown, the benchmark's notes, the edge cases under six titles, 5,000
  random notes, a whole folder against `NOTER_NATIVE=0` in another
  process) and Rust unit tests.
- **Export** (#4), **start-up** (#1), **messages** (#2) and the **bundle
  encoding** (#6) were won in TypeScript, a patch and a build step: the
  cost was in an algorithm or in how WebKit/Electrobun handle data, not
  in computation Rust would do faster.
- **Scheduling, saving, the CLI**: measured fast enough; a port would
  add a second implementation to keep in step for no felt gain.

## Recommended next

1. Undo snapshots (#5): share unchanged pages between snapshots, and cap
   the history by bytes, not count. Biggest remaining memory cost for
   people who keep big notes.
2. Raster icon sets on demand (#9): −25 MB in the window.
3. The 100,000-note listing (#7): a compact message or folders listed as
   they open.
