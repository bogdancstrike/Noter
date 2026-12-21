# Performance history

The README's Performance chapter before the switch to Tauri (2026-12-21),
kept as it was: each Rust port's own before/after numbers, measured while
the Bun back end was still there. The current figures are in
[README › Performance](../README.md#performance).


Before the switch to Tauri (2026-12-21) the heavy work of the Bun back
end moved to Rust module by module, each port held to the TypeScript it
replaced by differential tests. The figures below were measured then,
Rust against that TypeScript, under Electrobun; the TypeScript back end,
its tests and the `src/bun/` files named below are gone, and the Rust
core in [`native/`](native/) is now the only back end.

| In Rust | Since | What it does |
| --- | --- | --- |
| Search word index | 2026-12-20 | Cuts text into words, numbers them and packs each note's index, a batch of notes on every core |
| Markdown reader | 2026-12-20 | Reads changed `.md` notes for the workspace index (pages, outline, search units, links), many files on every core, in batches of about 15 ms |
| File formats | 2026-12-20 | Reads Word, PDF, RTF, CSV and Excel files; writes zips (Word export) and table workbooks |
| Vault folder walk | 2026-12-20 | Lists the vault for the explorer, the picture index and folder import, every folder on every core, each real folder once |
| Replace across notes | 2026-12-20 | Finds which notes match (text, whole words, case, regular expressions that mean the same in Rust) on every core; the planner then reads only those |
| Knowledge-base links | 2026-12-20 | Resolves every link of the workspace (pages, headings, blocks, other notes) on every core, keeping its own copy updated with only the notes that changed |
| Graph layout (WebAssembly) | 2026-12-20 | The graph view's force layout, in the window, the same positions as the script to the bit |
| Note reader | 2026-12-20 | Reads Noter's own notes (`.noter.html`): finds the document in the page, parses and normalises it (every block kind, diagrams, boards, older versions), many files on every core; for the workspace index, import and File › Open. A project plan is read in script |
| Find in notes | 2026-12-20 | Keeps the text of every note on disk (the search units) in Rust memory instead of script objects, kept on disk beside the index; runs Find in notes (text, part of words, whole words, case, regular expressions that mean the same in Rust) and the graph's Find over page text on every core |
| Knowledge-base content relations | 2026-12-20 | Counts each page's words in the notes' text already kept by Find in notes (only changed notes again, a batch at a time), weighs them (TF-IDF), finds related pages through an inverted index of key terms and unlinked mentions of titles, on every core |
| Note index | 2026-12-20 | Makes what the workspace index keeps of a `.noter.html` note (search units, outline, pages with their tags, properties, headings, links, mentions, embeds, boards, diagrams and drawings, words) in Rust from the note it read, on every core; the document never becomes a script object |
| Folder import | 2026-12-20 | Reads the Markdown files of a folder being imported (File › Import folder) into pages on every core before the walk; files with pictures or embeds are read in script, against the vault's files |

**Share of the code in Rust:** 17,701 of 137,459 lines (12.9%), tests and
the generated icon table left out. GitHub's language bar measures bytes
and counts tests too: by that measure Rust is 7.4% (the generated
`src/shared/icons.ts` and `src/shared/iconrasterdata.ts`, 7.8 MB of icon
data, are marked as generated in `.gitattributes` so they no longer count
as TypeScript).

The workspace index has **no cap** on notes or folder depth. It is kept on
disk between runs (`~/.cache/noter/index`, 256 shards, rewritten only where
something changed) and refreshed in the background in small slices, so a
big vault never freezes the app (no slice longer than about 45 ms, with
one or two pauses of 70–94 ms in a full 100,000-note index).

Measured with `bun scripts/bench-index.ts` (synthetic Markdown vaults,
each figure in a fresh process). *Before* is the code before this work,
with its 2,000-file cap lifted for the comparison; each column after it
adds one step.

**2,000 notes**

| | Before | TypeScript now | + Rust word index | + Rust Markdown reader |
| --- | ---: | ---: | ---: | ---: |
| Cold index | 1,585 ms | 654 ms | 579 ms | **116 ms** |
| Restart (index already on disk) | 1,537 ms | 231 ms | 154 ms | **145 ms** |
| Find in Notes, a rare word | 14.4 ms | 3.1 ms | **2.6 ms** | 2.6 ms |
| Find in Notes, a common word | 76.3 ms | 68.4 ms | **38.6 ms** | 38.6 ms |
| Memory (RSS) | 580 MB | 164 MB | **151 MB** | 161 MB |

**20,000 notes**

| | Before | TypeScript now | + Rust word index | + Rust Markdown reader |
| --- | ---: | ---: | ---: | ---: |
| Cold index | 15,473 ms | 5,906 ms | 4,905 ms | **1,096 ms** |
| Restart (index already on disk) | 15,106 ms | 1,702 ms | **880 ms** | 914 ms |
| Find in Notes, a rare word | 155.6 ms | 30.7 ms | **28.1 ms** | 28.1 ms |
| Find in Notes, a common word | 824.5 ms | **367 ms** | 413 ms | 413 ms |
| Memory (RSS) | 3,411 MB | 743 MB | 583 MB | **567 MB** |

**100,000 notes**

| | + Rust word index | + Rust Markdown reader |
| --- | ---: | ---: |
| Cold index | 27,431 ms | **5,084 ms** |
| Restart (index already on disk) | 4,038 ms | **3,622 ms** |
| Find in Notes, a rare word | 130 ms | 130 ms |
| Find in Notes, part of a word | 1.8 s | 1.8 s |
| Memory (RSS) | 2,518 MB | **2,435 MB** |

The Markdown reader's output is the same JSON as the TypeScript one on
every `.md` file in the repository, about 100 hand-written edge cases,
4,000 seeded random notes and, outside the test suite, 117,976 Markdown
files on a developer machine and 100,000 random notes. The 100,000-note
figures were taken while the machine was busy, so read them as
approximate. Find in notes at that size, and the memory, are below.

**Find in notes**

The search units of the notes on disk (every piece of text, about 2
million at 100,000 notes) now live in Rust memory: per note one string of
text, one of ids and a few numbers a unit, kinds interned. No inverted
index is kept: it cost more memory than the text, and a scan of the text
on every core is faster than reading it (a plain ASCII query is found with
`memchr`, others with the `regex` crate). The on-disk index keeps the units
in a file per shard that Rust writes and reads back straight into its
memory (format 3: an older index is read again once). The results are
those of the TypeScript search, hit for hit (`src/bun/nativesearch.test.ts`:
hand-made Unicode cases in every option, every character of the Basic
Multilingual Plane as a query, 4,000 seeded random queries with limits and
page scopes, the repository's Markdown through the store, and the graph's
Find). What Rust would read otherwise is searched in TypeScript, as before:
lookbehind and backreferences, `\P{L}` without case, a lone surrogate, and
characters newer than the `regex` crate's Unicode tables (Unicode 17 in
JavaScript, 16 there).

`bun scripts/bench-index.ts` (the same vaults as above, through
`WorkspaceStore.search`, best of three, each size in fresh processes; the
same match counts before and after). *Before* is the code before this
work, with the Rust word index and Markdown reader:

| | 2,000: before | after | 20,000: before | after | 100,000: before | after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold index | 107 ms | **78 ms** | 973 ms | **702 ms** | 5,004 ms | **3,684 ms** |
| Restart (index already on disk) | 136 ms | **30 ms** | 750 ms | **239 ms** | 3,697 ms | **1,529 ms** |
| A rare word (`kernel`) | 2.8 ms | **1.1 ms** | 29.1 ms | **4.2 ms** | 146.5 ms | **19.1 ms** |
| A common word (`note`, 2.1 million matches at 100,000) | 11.5 ms | **1.0 ms** | 78.9 ms | **4.0 ms** | 384.9 ms | **21.0 ms** |
| Part of words (`term1`, 22 million matches) | 26.5 ms | **1.1 ms** | 252.8 ms | **4.6 ms** | 1,268.9 ms | **20.8 ms** |
| A regular expression (`term1[0-9]+x`) | 5.9 ms | **3.4 ms** | 58.9 ms | **22.0 ms** | 288.3 ms | **100.6 ms** |
| Whole words (`kernel`) | **1.5 ms** | 2.2 ms | 16.3 ms | **7.8 ms** | 78.9 ms | **19.3 ms** |
| Memory (RSS) | 163 MB | **137 MB** | 570 MB | **396 MB** | 2,441 MB | **1,520 MB** |

At 100,000 notes the Rust side holds 587 MB of units; most of the rest is
the workspace entries (pages, links, tags), still script objects. The
graph's Find over page text at 100,000 notes went from 750 ms to 116 ms.
Measured on 32 cores; on fewer the Rust figures grow about in proportion
(the scans are split across cores), the TypeScript ones do not change.

The vault's folder walk and the search half of **Replace across notes** are
in Rust too. The walk (the explorer's listing, the picture index of an
import) reads every folder and `stat`s its entries on every core, each real
folder once, and sorts names in the app's collator order; Replace reads and
searches every note in scope on every core, and the planner in TypeScript
reads only the notes with a match. Both give exactly what the TypeScript
does (differential tests in `src/bun/vault.native.test.ts` and
`src/bun/replace.native.test.ts`). A pattern the Rust `regex` crate would
read otherwise than JavaScript (lookaround, backreferences) is planned in
TypeScript over every file, as before. Measured with
`bun scripts/bench-files.ts` (warm, best of three):

| | 20,000 files: TypeScript | Rust | 100,000 files: TypeScript | Rust |
| --- | ---: | ---: | ---: | ---: |
| Explorer listing | 25 ms | **7 ms** | 136 ms | **35 ms** |
| Picture index of an import | 27 ms | **8 ms** | 138 ms | **45 ms** |
| Replace: a rare word | 2,246 ms | **121 ms** | 13,725 ms | **608 ms** |
| Replace: a regular expression | 2,626 ms | **126 ms** | 11,485 ms | **603 ms** |
| Replace: whole words | 2,323 ms | **122 ms** | 11,872 ms | **633 ms** |
| Replace: a word in every note (stops at 5,000 matches) | 33 ms | 37 ms | 39 ms | 54 ms |
| Replace: a lookbehind (TypeScript both) | 2,248 ms | 2,443 ms | 11,421 ms | 11,890 ms |

The explorer asks for the listing with the stamp of the one it shows, and
an unchanged vault answers in a few bytes instead of sending the whole tree
again (14 MB of JSON for 100,000 files).

**Reading notes (`.noter.html`)**

`bun scripts/bench-notes.ts`: generated notes (five pages each, every
block kind), each figure in its own process; *TypeScript* is the same
build with `NOTER_NATIVE_NOTES=0`. The Rust reader gives the same
document as `fromHtml`, key for key (`src/bun/notenative.test.ts`); what
it cannot reproduce exactly is handed back and read in script. In the
index the rest of the time is the search units and entries, still made in
TypeScript.

| | TypeScript | Rust | Memory, TypeScript | Memory, Rust |
| --- | ---: | ---: | ---: | ---: |
| Index, 2,000 notes | 540 ms | **364 ms** | 197 MB | **177 MB** |
| Index, 20,000 notes | 4,998 ms | **3,256 ms** | 1,088 MB | **761 MB** |
| Index, 100,000 notes | 24,882 ms | **17,589 ms** | 3,648 MB | **3,117 MB** |
| Open one note (64 MB, 17,568 blocks) | 114 ms | **65 ms** | 994 MB | **644 MB** |

With the search units kept in Rust as well (Find in notes, above), the
index of these notes takes 320 ms, 3,173 ms and 16,118 ms (peak 166 MB,
643 MB and 2,950 MB) at 2,000, 20,000 and 100,000 notes: no search index
is built in script any more.

**The index of Noter notes (`.noter.html`)**

The search units and the workspace entry of a `.noter.html` note (outline,
title, and per page its tags, properties, headings, block ids, links,
@-mentions, embeds, review threads, boards, diagrams and drawings, words)
are now made in Rust from the document the Rust reader normalised
(`native/src/note/index.rs`), many notes on every core: the units go
straight into the Rust search, the entry comes back as JSON, and the
document is never a script object. The empty lists of the half million page
entries at 100,000 notes are one shared, frozen list. The record is the
TypeScript one (`docUnits`, `indexNote`, `outlineOf`) key for key
(`src/bun/noteindex.test.ts`: every note in the repository, every block
kind, the templates, generated vaults, older versions, hand-made link,
item and Unicode cases, 6,500 random documents, and a whole vault's
records, search results and graph). A note Rust would read otherwise is
indexed in TypeScript, as before: a `file:` link the URL parser might
rewrite, `&constructor;` in text, a property key that lower-cases to
`__proto__`, characters newer than Rust's Unicode tables, a project plan.

`bun scripts/bench-index.ts --noter` (the vaults above, five pages a note;
best of two runs in fresh processes; *before* is the code before this work,
with the Rust reader and search; the same match counts before and after):

| | 2,000: before | after | 20,000: before | after | 100,000: before | after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold index | 352 ms | **50 ms** | 3,201 ms | **561 ms** | 16,372 ms | **3,142 ms** |
| Peak memory while indexing | 191 MB | **165 MB** | 645 MB | **517 MB** | 2,780 MB | **1,875 MB** |
| Restart (index already on disk) | 45 ms | 50 ms | 405 ms | 410 ms | 2,274 ms | 2,338 ms |
| A rare word (`1234`) | 0.5 ms | 0.6 ms | 2.9 ms | 2.8 ms | 14.1 ms | 14.8 ms |
| A common word (`the`, 2.95 million matches at 100,000) | 1.5 ms | 1.2 ms | 5.2 ms | 5.4 ms | 21.9 ms | 21.7 ms |
| Part of words (`wat`) | 1.6 ms | 1.1 ms | 4.2 ms | 4.6 ms | 18.8 ms | 18.5 ms |
| A regular expression (`wat[a-z]+r`) | 2.2 ms | 2.1 ms | 8.5 ms | 8.7 ms | 27.7 ms | 30.6 ms |
| Memory after a restart (RSS) | 154 MB | **145 MB** | 445 MB | **408 MB** | 1,705 MB | **1,530 MB** |

Restart and search were not changed (both read what is on disk and in Rust
memory alike): their figures are the same within the noise of a busy
machine. NOTER_NATIVE_NOTE_INDEX=0 indexes these notes in TypeScript.

**Vault folder walk and Replace across notes**

Best of three from `bun scripts/bench-files.ts` (folders already in the
system's cache). The listing and the walk give the same tree, order and
times as the script; Replace's plan is the same, the Rust search only
tells it which notes to read. Patterns with lookaround or backreferences
are searched in TypeScript, as before.

| | 20,000 files, TypeScript | 20,000 files, Rust | 100,000 files, TypeScript | 100,000 files, Rust |
| --- | ---: | ---: | ---: | ---: |
| Explorer listing | 25 ms | **7 ms** | 136 ms | **35 ms** |
| Picture index of an import | 27 ms | **8 ms** | 138 ms | **45 ms** |
| Replace: a rare word | 2,246 ms | **121 ms** | 13,725 ms | **608 ms** |
| Replace: a regular expression | 2,626 ms | **126 ms** | 11,485 ms | **603 ms** |
| Replace: whole words | 2,323 ms | **122 ms** | 11,872 ms | **633 ms** |
| Replace: a word in every note (stops at 5,000 matches) | **33 ms** | 37 ms | **39 ms** | 54 ms |

At 100,000 files the explorer's listing is about 14 MB; it is now sent
again only when the vault changed (an unchanged vault answers in about
200 bytes).

**File formats: import and export**

Reading Word, PDF, RTF, CSV and Excel files, and writing zips and table
workbooks, runs in Rust (`native/src/`: `zip.rs`, `importdocx.rs`,
`importpdf.rs`, `importrtf.rs`, `importsheet.rs`, `xlsx.rs`) when the
native module is built; `bun scripts/build-native.ts` builds it, and
the app's own build does when Rust is installed. Each gives the same
note, rows, bytes or error as its script version, which stays as the
fallback: without the module, with `NOTER_NATIVE=0`, or for an input
only the script reproduces exactly (a lone surrogate, for one). The
differential tests (`src/bun/*.native.test.ts`) hold the two to that.
Zips are equal entry for entry, not byte for byte: Bun's zlib and
zlib-rs pack differently.

Medians from `bun scripts/bench-formats.ts`, each case in its own
process; MB is the peak memory one run adds.

| Case | Input | Script ms | Script MB | Native ms | Native MB |
|---|---|---:|---:|---:|---:|
| zip (a .docx's parts) | 8.7 MB | 122 | 49 | 9 | 138 |
| unzip (a .docx, 40 pictures) | 8.7 MB | 0.7 | 47 | 0.7 | 36 |
| Word import | 8.7 MB | 42 | 138 | 20 | 299 |
| Word export (the zip) | 40 pages | 146 | 225 | 34 | 300 |
| PDF import, built-in reader | 6.5 MB, 560 pages | 197 | 391 | 22 | 76 |
| PDF text to a note (pdftotext's) | 6.5 MB | 12 | 95 | 11 | 63 |
| RTF import | 21.5 MB | 343 | 364 | 94 | 302 |
| CSV import | 50,000 rows | 49 | 667 | 28 | 55 |
| CSV rows (plan import) | 50,000 rows | 42 | 698 | 27 | 142 |
| Excel import (Noter's) | 50,000 rows | 498 | 1641 | 112 | 359 |
| Excel import (LibreOffice's) | 50,000 rows | 461 | 1246 | 116 | 342 |
| Excel export (a table) | 50,000 rows | 223 | 484 | 54 | 200 |

**The knowledge graph**

The workspace's links are resolved in Rust as well (`native/src/kb.rs`):
the module keeps a mirror of every note's link facts, updated with only
the notes that changed, and hands the edges back as typed arrays; the
graph and backlink queries then run on numbered pages and a
CSR neighbour array instead of objects per edge. The graph's physics
runs in WebAssembly (`native/forcesim`, the same steps as
`src/shared/forcesim.ts`, the same positions to the bit), and a graph
of more than 1,500 nodes is drawn by level of detail. Measured with
`bun scripts/bench-graph.ts` (synthetic vaults, 3 pages a note, about 6
links a page; *before* is the code before this work):

| 100,000 notes (300,000 pages, 1.67 million edges) | Before | TypeScript now | With Rust |
| --- | ---: | ---: | ---: |
| Rebuild after a note changed | 4,621 ms | 3,756 ms | **300 ms** |
| Vault graph (first 5,000 pages) | 154 ms | 40 ms | 52 ms |
| Vault graph, every page | minutes | 944 ms | 930 ms |
| Backlinks of a page | | 3 ms | 3 ms |

| 20,000 notes (60,000 pages) | Before | Now |
| --- | ---: | ---: |
| Rebuild after a note changed | 856 ms | **55 ms** (Rust) |
| Vault graph, every page | 1,303 ms | 160 ms |
| Statistics | 366 ms | 47 ms |

| Physics, ms a tick (Bun) | Script | WebAssembly |
| --- | ---: | ---: |
| 5,000 nodes | 3.5 | **2.6** |
| 20,000 nodes | 17.5 | **12.0** |
| 100,000 nodes | 167–295 | **121** |

**Start-up, memory and the window**

Measured in the real app with `bun scripts/bench-startup.ts` (the
built app under Xvfb, the demo vault, median of 5 restarts; memory is
each process's resident size after 10 s idle). *Ready* is when the view
has painted the restored session.

| Start-up | Before | Now |
| --- | ---: | ---: |
| First layout of the window | 416 ms | **63 ms** |
| View ready (demo vault) | 1,236 ms | **679 ms** |
| View ready, a 20 MB note open | 4,735 ms | **3,110 ms** |
| Window process, a 20 MB note open | 1,716 MB | **615 MB** |
| Bun process, a 20 MB note open | 598 MB | **494 MB** |
| Window process, idle (demo vault) | 304 MB | **281 MB** |

- **Fonts.** WebKitGTK looks up every family of a font stack through
  fontconfig, the ones this machine lacks as slowly as the rest, before
  the first layout. The window now drops from its stacks the families
  it measured as missing (`src/mainview/fontprune.ts`; measured once in
  idle time and kept until the font folders change), which draws the
  same text to the pixel.
- **Messages between the Bun process and the window** (under Electrobun, before the switch). Electrobun's
  base64 made an array of one string per byte for every message; a
  patch (`patches/electrobun@1.18.1.patch`) decodes and encodes in one
  pass, 14 MB in 2–10 ms instead of 103 ms and a 772 MB spike.
- **The window's scripts in ASCII.** WebKit keeps a script in two bytes
  a character when one character is outside Latin-1; the build rewrites
  them as ASCII escapes (`scripts/ascii-views.ts`, checked to parse to
  the same syntax tree and values), 23 MB less in the window.

**Folder import and Markdown export**

Import reads the folder's Markdown files in Rust
(`native/src/markdown/import.rs`, the workspace reader's parser giving
whole pages), on every core, and gives the same pages as the script
(`src/bun/vaultimport.native.test.ts`). Export stays in TypeScript: it
was slow because of two algorithms (the page titles mapped again for
every page; every character of the text looked at for escapes), now
fixed. Measured with `bun scripts/bench-import.ts` (best of 3, each in a
fresh process):

| | Before | Now |
| --- | ---: | ---: |
| Import a folder of 2,000 notes | 917 ms | **130 ms** (Rust) |
| Import a folder of 20,000 notes | 4,595 ms, peak 1,288 MB | **1,032 ms**, peak 992 MB (Rust) |
| Export 20,200 pages as a folder of Markdown | 30,523 ms, peak 2,122 MB | **1,510 ms** |
| Export 20,200 pages as one Markdown file | 3,480 ms | **1,315 ms** |
| Export 2,200 pages as a folder | 552 ms | **190 ms** |

**What pages say: related pages and unlinked mentions**

Measured with `bun scripts/bench-kbcontent.ts` (synthetic vaults: 3 pages
a note, about 120 words a page from a 40,000-word vocabulary, each note
leaning on a topic, titles named in other pages' text; each figure in a
fresh process, on a busy machine). *After one edit* is the next build
once one note changed: only that note's words are counted again, the
weights and the similarities are worked out again for all. Memory is
what the content state adds to the process (the text itself is already
there for Find in notes). Both engines find the same pairs.

| Notes (pages) | | First build | After one edit | Memory (RSS) | Related pairs | Unlinked mentions |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 2,000 (6,000) | TypeScript | 373 ms | 233 ms | 205 MB | 28,348 | 4,804 |
| | Rust | **54 ms** | **16 ms** | **55 MB** | 28,348 | 4,804 |
| 20,000 (60,000) | TypeScript | 7,568 ms | 6,326 ms | 1,374 MB | 480,000 | 47,968 |
| | Rust | **617 ms** | **281 ms** | **202 MB** | 480,000 | 47,968 |
| 100,000 (300,000) | TypeScript | 179,575 ms | 137,634 ms | 9,303 MB | 2,400,000 | 240,551 |
| | Rust | **5,093 ms** | **3,142 ms** | **889 MB** | 2,400,000 | 240,551 |

At 100,000 notes the Rust build's time goes mostly to unlinked mentions
(about 2.2 s: the pages whose words include a title's rarest word are
read again for the whole title); the vectors take 0.1 s and the related
pages 0.7 s. They are worked out when the graph or a page's foot asks,
and kept until the vault changes.

| Switch | Effect |
| --- | --- |
| `NOTER_NATIVE=0` | Use the TypeScript code even when the Rust module is there |
| `NOTER_TIMING=1` | Print when each step of start-up is reached, in the Bun process and the view |
| `bun scripts/bench-index.ts [--notes N] [--source DIR]` | The index benchmark above, on a synthetic vault or your own folder |
| `bun scripts/bench-files.ts [--files N] [--dir DIR]` | The folder walk and Replace benchmark above (20,000 and 100,000 files by default) |
| `bun scripts/bench-graph.ts [--index\|--sim] [--notes 2000,100000] [--engine script\|native]` | The knowledge graph's benchmark above |
| `bun scripts/bench-import.ts [--notes N]` | Folder import and Markdown export above (2,000 and 20,000 notes by default) |
| `bun scripts/bench-startup.ts [--runs N] [--notes N] [--big MB] [--idle]` | Start-up and memory of the real app above (needs a build and `xvfb-run`) |
| `bun scripts/bench-kbcontent.ts [--notes N --engine rust\|script]` | Related pages and unlinked mentions, above |
| `NOTER_NATIVE_TIMING=1` | Also prints the phases of the Rust content relations (vectors, related, mentions) |

---

