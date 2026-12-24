# Noter docs

| Document | What it is for |
| --- | --- |
| [`../README.md`](../README.md) | What Noter is and everything it can do, for someone using it |
| [`../ARCH.md`](../ARCH.md) | How the code is laid out and the rules it keeps |
| [`PLATFORM.md`](PLATFORM.md) | The shared services every feature builds on (P0: read first) |
| [`TASKS.md`](TASKS.md) | Every request of the current round and where it stands |
| [`TAURI-MIGRATION.md`](TAURI-MIGRATION.md) | History: the move from Electrobun + Bun to Tauri + Rust (done 2026-12-21) |
| [`TESTING.md`](TESTING.md) | The three kinds of tests, coverage and screenshots |
| [`PERFORMANCE-AUDIT.md`](PERFORMANCE-AUDIT.md) | What makes Noter slow or heavy, measured; the benchmarks in `scripts/bench-*.ts` |
| [`UX-AUDIT.md`](UX-AUDIT.md) | The look-and-feel audit; its pictures are in `screenshots/ux-audit-2/` |
| [`VAULT.md`](VAULT.md) | Markdown, Obsidian vaults, JSON Canvas, the explorer |
| [`SEARCH.md`](SEARCH.md) | The Find bar, Find in Notes and the index |
| [`BASES-EMBEDS-GRAPH.md`](BASES-EMBEDS-GRAPH.md) | Embeds, Bases and the graph view |
| [`CODE-BLOCKS.md`](CODE-BLOCKS.md) | Code blocks, languages, multiple cursors |
| [`CANVAS.md`](CANVAS.md) | The Excalidraw canvas |
| [`PLUGINS.md`](PLUGINS.md) | The command palette, the plugin API, the CLI |
| [`SHORTCUTS.md`](SHORTCUTS.md) | Every shortcut and the button that does the same |
| [`BACKLOG.md`](BACKLOG.md) | The project-plans backlog (all done) and what was left for later |
| [`projects/GUIDE.md`](projects/GUIDE.md) | Working with project plans: open an `.mpp`, edit, save, export |
| [`projects/DESIGN.md`](projects/DESIGN.md) | How project plans are modelled, scheduled, drawn and written |
| [`../packaging/README.md`](../packaging/README.md) | The installers for Linux, macOS and Windows |
| [`AUDIT-FIXES.md`](AUDIT-FIXES.md) | The audit of 2026-12-24: the shared designs behind its fixes, who does what and in which order |
| [`adr/`](adr) | Decisions and their reasons |
| [`../packaging/linux/README.md`](../packaging/linux/README.md) | The `.deb`, `install-linux.sh` and the installed layout |
| [`../tools/pdf/README.md`](../tools/pdf/README.md) | PDF export (WeasyPrint, a uv project) |
| [`../tools/mpp/README.md`](../tools/mpp/README.md) | Reading `.mpp` and other plans (MPXJ, a uv project, Java 11+) |

`screenshots/` holds the README's pictures, the in-app Documentation's
(`scripts/doc-screenshots.ts` picks the ones the app ships) and the UX
audit's; `bun run screenshots` retakes them.
