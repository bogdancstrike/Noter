# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
bun install
bun run app          # bundle the view pages (scripts/build-views.ts), then cargo run --release in desktop/
bun run dev          # the same, a debug build
bun run build        # the .deb (packaging/linux/build-deb.sh); ./install-linux.sh builds and installs it
bun run bundle       # on macOS or Windows: the .dmg or the setup program (scripts/bundle.ts; packaging/README.md)
bun test             # the window's TypeScript tests (*.test.ts beside the code, under src/)
bun test -t "a nested list nests"    # one test by name
cd native && cargo test              # the Rust core, incl. tests/rpc_replay (what every request answers)
cd desktop && cargo test             # the Tauri shell and the noter CLI (needs the view pages built)
bun run e2e          # the real app under Xvfb (scripts/e2e.ts)
bun run screenshots  # the README and docs pictures, from the real app
bun run typecheck    # tsc --noEmit
bun run icons        # regenerate src/shared/icons.ts and iconrasterdata.ts (from samples/*.zip|pptx and topology-bench.zip; needs tools/pdf synced for Pillow)
bun run sample       # regenerate examples/sample.noter.html

cd tools/pdf && uv sync       # the PDF exporter, once
cd tools/mpp && uv sync       # the .mpp reader (MPXJ, needs Java 11+), once
```

`docs/` holds the feature docs, the platform plan, the history of the move
to Tauri, and `TASKS.md`, the tracker for current work (its index is
`docs/README.md`); work is done a task at a time, committed in steps.

`bun run typecheck 2>&1 | grep '^src/\|^scripts/'` should print nothing.

## Architecture

> **Read [docs/PLATFORM.md](docs/PLATFORM.md) first (P0).** Every feature builds on the shared services there: ItemRef, Selection, Actions, Reveal, the workspace index and the one explorer.

A Tauri 2 app: one process, with the **window** (TypeScript in the system's
own web view: WebKitGTK, WKWebView, WebView2) and the **Rust back end** linked into it. Bun is only a
developer tool: it bundles the window's code and runs the TypeScript tests,
the e2e runs and the screenshots; the installed app has no Bun.

Noter runs on Linux, macOS and Windows ([ADR-0001](docs/adr/0001-macos-and-windows-with-tauris-bundler.md)).
Paths are written with `/` everywhere (`C:/…` on Windows): take them through
`native/src/rpc/jsfs.rs`, and never test for a leading `/` (`is_absolute`,
`isRooted`). What a system does differently is in `desktop/src/host.rs`,
`desktop/src/platform.rs` and `cfg` blocks; a Unix call needs a Windows
counterpart beside it.

- `desktop/` — the Tauri shell: the window, the native dialogs (the `Host`
  trait, `desktop/src/host.rs`), single instance, the `rpc` command and the
  `noter://message` event, and the `noter` CLI (`src/cli.rs`).
- `native/` — the Rust core. `native/src/rpc/` answers every request through
  one entry point, `Backend::dispatch(method, params)` (`mod.rs`, a
  `HANDLERS` table); the operating system is reached only through `Host`
  (`rpc/host.rs`). Readers, formats, the index, walk and Replace live beside
  it in `native/src/`.
- `src/mainview/` — owns the open document and all editing. No framework;
  `dom.ts` provides an `h()` element factory, menus, modals and toasts.
  `transport.ts` sends requests with `invoke("rpc", { method, params })`.
- `src/canvasview/` — the Excalidraw view, in an iframe.
- `src/shared/` — the document model and everything that draws it; imported by
  the window, the scripts and the tests, so it must stay DOM-free.
- `src/plugins/` — the built-in plugins, on the same API as user plugins.

The document lives in the view and only crosses to the back end when something
needs writing, so typing and dragging never wait on a round trip. The RPC
contract is `AppRPC` in `src/shared/types.ts` — add a request there first, then
answer it in `native/src/rpc/` (a handler and its `HANDLERS` entry in `mod.rs`)
and call it through `rpc` from `src/mainview/state.ts`. Give it a
case in `native/tests/cases/` (its README says how; the test
`every_request_is_replayed` fails until there is one).

### Module map

Each file opens with a comment saying what it is for; this is the index.

**`native/src/rpc/`** (the back end's handlers, all reached through
`Backend::dispatch`)

| Module | What it does |
| --- | --- |
| `mod.rs` | `Backend`, `dispatch`, the `HANDLERS` table. |
| `host.rs` | `Host`: what the OS does for the handlers (panels, window, desktop); the Tauri app implements it in `desktop/src/host.rs`, the tests record it. |
| `files.rs` | Notes on disk (open, save, the file dialogs, the window title), the recent list, `takeOpenRequests` (files handed over by the desktop, `~/Noter/open.queue`). |
| `filewrite.rs` | Every write of a person's file or Noter's own state (`save`, `write`, `save_cache`): into a temporary file beside it that then takes its place, so a failed write leaves the old content; permissions, owner, attributes and symbolic links kept; in place where a folder cannot take the temporary file. Also the free name for a new file (`free_path`) and `make_folder`. Nothing else in the back end calls `std::fs::write` on a file that is kept. |
| `filewrite/order.rs` | Of two writes to one file, the one asked for last stays, however long the older one hung. |
| `taken.rs` | The answer when a name is taken: nothing is written, the window asks (docs/adr/0003-writing-files.md). |
| `child.rs`, `child/` | Every helper program (WeasyPrint, MPXJ, PlantUML, `pdftotext`): a time limit, bounded output, ended with whatever it started. |
| `jsfs.rs` | Paths as Node's `path` makes them, reading, and errors worded for the window (`ENOENT: …, open '…'`). |
| `settings.rs` | The settings in `~/Noter/preferences.json`, every field checked as `normalizeSettings` does against `DEFAULT_SETTINGS`. |
| `vault.rs`, `wp3vault.rs` | The explorer's listing (`listVault`); Markdown vaults, JSON Canvas and folders of them opened and written. |
| `wp2/` | What the back end keeps in `~/Noter` besides notes: `drafts.rs` (hot exit, `~/Noter/drafts/<key>.json`), `session.rs`, `templates.rs` (`~/Noter/templates`), `plugins.rs` (user plugins, `~/Noter/plugins/<id>/plugin.js`; the view runs them), `vaultops.rs` (create, move, rename, move to the Trash), `sample.rs`. |
| `library/` | The workspace store (docs/PLATFORM.md service 5) and Find in Notes over the notes on disk (`store.rs`, `search.rs`, `workspace.rs`; `mask.rs` its file masks), Replace across notes on disk with its backups and undo (`replace.rs`), the notes that hold tasks and the writing of a note that is not open (`tasks.rs`). |
| `wp3.rs`, `wp3tools.rs` | Opening, importing and exporting the formats Noter does not write itself: documents, project files through MPXJ (`tools/mpp`), the PDF export through WeasyPrint (`tools/pdf`), Word and Excel exports, PlantUML (`renderPlantUml`), images. |
| `filetypes.rs` | A plugin's file type: the view renders, the back end writes. |
| `appearance.rs` | Light or dark desktop, for the System theme (gsettings, KDE's kdeglobals, `GTK_THEME`). |
| `shell.rs`, `watch.rs` | The window's controls, zoom, the unsaved-changes question, the opener, the clipboard; the watchers behind the explorer's live refresh. |
| `node.rs` | The same back end as a Node-API module (`native/noter_native.node`, `scripts/build-native.ts`) for `bun test`; the app does not use it. |

Beside it in `native/src/`: `markdown/` and `note/` (the Markdown and note
readers), `limits.rs` and `budget.rs` (what one request or one opened file may
cost, docs/adr/0002-low-resource-use.md), `encode.rs` (HTML, XML and ids, the
twin of `shared/encode.ts`), `pattern.rs` (a person's regular expression, which
always ends, docs/adr/0004), `searchstore.rs` and `kb.rs`/`kbtext.rs` (the search index, the
knowledge graph's links), `walk.rs`, `replace.rs`, `zip.rs` (zip and inflate),
`import*.rs` (Word, PDF, RTF, spreadsheets; `importtable.rs` keeps a table to
what a note can show), `render/` (the sanitizer).

**`src/mainview/`** (the webview; no framework, `dom.ts` provides `h()`,
menus, modals and toasts; `state.ts` the store, sessions and undo; `index.ts`
boots and wires everything)

| Module | What it does |
| --- | --- |
| `opennote.ts` | One open note (`Session`): its history, whether it is saved, who hears of a change (`onNoteChange`, `onNoteSaved`), and saves that end on the note they began with (`saveNote`, one after the other). Every function names its note; `state.ts` adds the note in front (`edit`, `undo`, `file.save`). Nothing else writes `dirty`, `past` or `original`. |
| `spell.ts` | Controls bound to the note (`bindSpell`): a field, slider or colour is one undo step per spell, taken at the first real change. Use it for any new control that writes into the document. |
| `reach.ts` | Whether a key may change the page in front (`keysReach`): not under a dialog, Settings, the graph or a view that covers it. |
| `finishedit.ts` | Redrawing under the person's hands: `finishField` takes what is typed first, `afterRelease` waits for the mouse button. |
| `inturn.ts`, `writenew.ts`, `savetemplate.ts` | Work on one note that must not overlap (`inTurn`); writing under a chosen name, asking when it is taken; a note saved as a template. |
| `transport.ts` | Sends requests over Tauri. The window's part of a request (drawing the page to save, making notes of the files that come back, Replace's steps, the wording) is all in `shared/requests.ts` (`completeRequest`); what really crosses to Rust is declared in `shared/wire.ts`: change it with the Rust handler. |
| `editor.ts` | The sheet: every block's view (`blockView`) and the editing around it. |
| `commentsview.ts` | Review comments, Word-style: the margin beside the sheet (`withComments`; cards aligned to their words by `stackCards`, a connector to the active one, a slide-over when narrow), add / reply / edit / delete / resolve (one undo step each), highlights as a stylesheet keyed by thread id (never written into the text), `Ctrl Alt M`, `Ctrl Alt ↓ ↑`, `F6`, View › Comments and the palette's "Comments" group; "Go to a comment…" opens through `reveal`. |
| `sidebar.ts` | The open note's page tree, drawn inside the explorer under the note's row (`pageTree`, `pageTreeButtons`): the note's pages as a tree of directories (pages with a named kind) and pages, read through `shared/pagetree.ts`; fold, drag (before, after, inside), keyboard, filter, rename in place, right-click quick create; the outline of the page in front. Every change goes through `pages` in `state.ts`. |
| `vaultview.ts` | The explorer, the sidebar's one tree (docs/PLATFORM.md §6): "Open notes" (outside the vault, unsaved), then the vault folder (`vaultFolder` setting, `~/Noter` by default) as folders › notes (`.noter.html`, `.md`, `.canvas`), the note in front unfolding into its pages (`sidebar.ts`); one filter for files and pages; every row an ItemRef in the Selection. `paintVault(host)` redraws from a cached listing and refreshes it from `listVault`; `movePathsInto` asks for the folder of "Move to…". What happens to files on disk is `vaultfiles.ts`, which tells it each change to show (`vaultFilesView`). |
| `explorertree.ts` | The rows the explorer shows as one ordered list (`RowList`: what each is, level, parent, open or shut, its ItemRef), and the one filter for files and pages. Drawing makes the list; the keys, the Shift range (`pickRange`), the tab stop and the drags read it instead of the HTML. |
| `rowwindow.ts`, `rowboxes.ts` | Only the explorer's rows in sight are in the page; a row out of sight has no element, so code that needs one asks `rowElement(key)`. |
| `explorerfilter.ts` | The explorer's filter box, made once and never drawn again; the rows follow a pause in typing. |
| `draglife.ts` | One drag from start to end, whatever it carries: its payload, the places that take it (`takeDrags`, with the WebKit answers from dragenter and on dragleave), hold to open, the marks put back when the explorer is drawn again, scrolling at the edges, the cleanup. |
| `dnd.ts` | What is dragged on the sheet and in the page tree (table rows and columns, pages; a block is not dragged): where each lands, its marker, and the drop. |
| `filedrag.ts` | Vault files and folders dragged in the explorer: the folder aimed at, its mark and preview; the drop goes to `vaultfiles.ts`. |
| `dropghost.ts` | The preview of a drop in the explorer, for pages and files: rows move apart by a transform only, the pointer is read against the unmoved layout (`childAt`). |
| `vaultfiles.ts` | Vault files on disk, whoever asks (a drag, cut and paste, "Move to…", a rename in place, Delete): `moveFiles`, `renameFile`, `makeFile`, `trashFiles`, `undoLastFileMove`. Owns the refusals, the link offer (`renamelinks.ts`), the requests, open tabs following their files (one whose file was trashed becomes unsaved, with no file), "Keep both" on a name taken, partial failure and the one-step undo; returns and tells its view (`setVaultFilesView`) what landed. Knows no rows. |
| `explorercut.ts` | Cut and paste in the explorer: what is cut (pages of a note, or vault files) until a paste moves it. |
| `selection.ts` | The Selection (PLATFORM §2): one app-wide list of picked ItemRefs, whatever surface picked them: `select(refs, { from, mode })` (replace, add, toggle, range), `selection()`, `onSelection`, `clearSelection`, the range anchor and select mode. DOM-free. |
| `actions.ts` | The Actions (PLATFORM §3): `registerAction`, `actionsFor(ctx)` (menu entries grouped open › create › view › organise › share › danger), `actionBarFor(ctx)` (the selection bar's buttons), `runAction(id, ctx)`, `exportPages`; the core actions (open, open to the side, graph from them, show in graph, move, duplicate, export, copy links/paths, clear, delete, always confirmed) over a `CoreOps` interface. DOM-free. |
| `reveal.ts` | Reveal (PLATFORM §4): `reveal(ref, { highlight, pane, caret })` opens the note (a tab, or the file), selects the page (or the pane beside it), scrolls the block into view and flashes it, highlights text (`::highlight(noter-reveal)`, a `<mark>` fallback never saved) with a "1 of N ↑ ↓ ×" chip; Esc or a click clears. |
| `platform.ts` | The app side of the platform services: refs for what is open (`pageRef`, `fileRef`, `activeNoteKey`, `sessionFor`), `currentContext`, the selection bar, the selection menu and a row menu's shared entries, the delete confirmation, and `installPlatform` (core actions over the app, the palette's "Selection" group). |
| `navigate.ts` | `goTo(pageId, blockId)` and `followHref(href)` for read-only markup: thin wrappers of `reveal`. |
| `kanban.ts` | Kanban boards in the editor: the board block (cards are its own tasks, `shared/kanban.ts`) and a base in its board layout (cards are pages), with drag between columns and the card details dialog; styles in `kanban.css`. |
| `vaultops.ts` | The File menu's Markdown vault and JSON Canvas commands, dropped `.md`/`.canvas` files, exporting a branch or the note with a preset (`exportSubtreeDialog`, `exportNoteDialog`), importing into the open note, and the palette's "Export with a preset…". |
| `exportsettings.ts` | Settings › Export: the export presets (add, duplicate, rename, delete, default) and an editor in groups, with a live preview of the cover and a sample page in an iframe; the export dialogs' Preset select, the last used preset. |
| `templategallery.ts` | One dialog for New note (Ctrl N) and New page: Blank (the default for pages) or a template from the registry, plugins or `~/Noter/templates`; filter, keyboard, a preview of pages, headings and properties. |
| `settings.ts` | The view's copy of the settings the back end owns: `settings()`, `changeSettings`, `onSettingsChange`. |
| `settingsview.ts` | The Settings dialog (Ctrl ,): General, Appearance, Templates, Files, Export, Plugins, Keyboard; every control saves at once. Customising a built-in template writes an editable copy to `~/Noter/templates/builtin-<id>.noter.html`. |
| `theme.ts` | Light, Dark or System (the default): one `data-theme` attribute on `<html>`; System is dark when the desktop (`native/src/rpc/appearance.rs`) or the engine's `prefers-color-scheme` says so (`resolveTheme`); the last theme is cached so the first paint is right. |
| `layout.ts` | The window's frame: the studio and planner laid over the document area only (`trackOverlayFrame`), the sidebar shown or collapsed. |
| `pageheader.ts` | Around a page's blocks: the breadcrumb, the typed properties editor, and at the foot backlinks and unlinked mentions ("Link it"). |
| `blockpicker.ts` | The block picker behind "+ Add a block", "/" and right-click: grouped choices, a filter that knows Markdown triggers, and a live preview of each block drawn as the saved file draws it. |
| `commands.ts` | The command registry: `registerCommand` (stable ids, used by plugins), command sources (`addCommandSource`; the menu bar is exposed through `registerShellCommands`), recently run commands first. |
| `commandpalette.ts` | The palette (Ctrl Shift P): a virtual, fuzzy-filtered list that gives focus and selection back before a command runs. `quickPick(title, items)` is the same look over any list, resolving to the chosen value or null; plugins' `ui.pick` uses it. |
| `workspacecommands.ts` | Palette commands that are not on a menu: go to page (Ctrl P), heading (Ctrl R), vault file (Ctrl Alt P) and tab; quick create; the page menu's actions for the page in front; Settings sections; the sidebar tabs. |
| `plugins/` | `api.ts` the contract (`NoterPlugin`, `PluginAPI`, types only), `context.ts` the parts shared by every plugin (the focused field of any kind, the document, dialogs), `host.ts` loads the built-in plugins (`src/plugins/`) and the user's, and undoes a plugin's registrations when it is turned off or reloaded. See docs/PLUGINS.md. |
| `findbar.ts` | Find and replace in the page in front (Ctrl F, Ctrl H): matches painted with the CSS Custom Highlight API; replacing changes the model through `shared/replace.ts`, one undo step. |
| `findinnotes.ts` | Find in Notes (Ctrl Shift F): scopes, masks (`shared/glob.ts`), results grouped by note and page path; open notes searched here from a cached index, notes on disk by the back end (`native/src/rpc/library/`); the Replace row opens the preview (`replaceacross.ts`). |
| `replaceacross.ts` | Replace across notes: plans open notes (`shared/replaceplan.ts`) and asks the back end for the rest, shows the preview (note › page › match boxes), applies (open notes through `edit`, files through `replaceInFiles`) and undoes the last one. Also the apply and undo behind link-safe rename. |
| `renamelinks.ts` | Link-safe rename: a page renamed in the explorer, or a vault file renamed or moved, counts the links to it (`shared/renameplan.ts`, `planRenameInFiles`) and offers Update links / Rename only / Cancel. |
| `replaceactions.ts` | The platform actions "Find in these…" and "Replace in these…" on folders, notes and pages. |
| `workspace.ts` | The view's side of the workspace index: typed wrappers over the `workspace*` RPCs, and `startWorkspaceSync()`, which pushes each open note's live document (debounced on `onNoteChange`); every query flushes first, so it answers for what is on screen. |
| `canvaspage.ts` | Canvas pages and canvas blocks: Excalidraw (`src/canvasview/`) in one long-lived iframe laid over a placeholder; one undo step per spell of drawing. See docs/CANVAS.md. |
| `hoverpreview.ts` | Ctrl (Cmd) + hover over a page link, `@mention`, backlink or vault-file link: a popover with the page's title, trail and first blocks (embed markup), Open and Open to the side (`reveal`). Another note is read with `readForImport`, which opens nothing; the last few are kept until their file changes. |
| `mermaidview.ts` | Diagrams as code under a code block's source: Mermaid in the view, C4 through `shared/structurizr.ts` then Mermaid, PlantUML through `renderPlantUml`; the light SVG cached on the block. |
| `drawings.ts`, `framefollow.ts` | Diagrams kept with what they were drawn from, so a repaint draws none again; an iframe held over its place without a frame loop (`canvasview/rest.ts` rests the canvas itself). |
| `embedview.ts` | The embed block's view (drawn with the saved file's markup, never editable in place) and the pickers that point an embed at a page or block. |
| `baseview.ts` | The base's editor: a toolbar over a live table, cards or board computed by `runBase` on every paint. The query is kept by a `BaseHome`: the block, or the Database plugin (`api.vault.showBase`). |
| `vaultrows.ts` | The pages of every note as a base's rows (scope `vault`): open notes' from their documents, saved ones' read with their stamps (`workspaceRows`, `native/src/rpc/library/tasks.rs`); draws the bases that show them again, and changes pages of open notes. A note with such a base waits for its first reading before it is written. |
| `graphview.ts` | The graph view: an overlay drawing the open note's `linkGraph()`, or the workspace index's graph for the vault or chosen refs (`openGraph({ refs })`, mapped by `shared/graphinput.ts`), on a canvas with live physics (`shared/forcesim.ts`), colour groups (`shared/graphgroups.ts`), Forces/Display panels, Find over titles and page text, node menus ending in `actionsFor`, picks in the Selection, keyboard navigation, Animate, local graph, and a plain list for screen readers. A node click goes through `revealNode`: the graph docks left, the page opens in the side pane highlighted, and the "Where it's mentioned" panel lists its occurrences. |
| `graphactions.ts` | Imported once from `index.ts`: starts `startWorkspaceSync()`, registers the action *Knowledge graph from these* and the palette command *Knowledge graph of the vault*. |
| `graphlist.ts`, `ownids.ts` | The graph as a list; the ids of markup shown a second time on the screen. |
| `splitview.ts` | Split view: the document area as panes (`shared/panes.ts`). The active pane holds `#doc`, the one editor; the others draw their page read-only from the printed markup and redraw on every change to their note. Drag to split with an orange preview, the tiling picker, splitters, pane headers, `Ctrl Alt \ / W / ← →`; the layout is saved with the session. |
| `drafts.ts` | The view's side of hot exit: a dirty note's draft written after a quiet spell, removed when it is clean or closed; drafts restored as unsaved tabs at start-up. |
| `filechange.ts` | Open notes whose file another program wrote: looked at when the window comes to the front or the vault's watch hears of a change (`filesChanged`), shown as one undo step when nothing is unsaved, asked about at the save otherwise. A note keeps the stamp of what its file held (`Session.seen`); `saveFile` refuses to write over anything else. |
| `vaulttasks.ts` | The tasks of every note (`api.vault`, drawn by the Tasks plugin): open notes' from their documents, saved ones' read with their stamps (`workspaceTasks`, `native/src/rpc/library/tasks.rs`) and written only over the version read (`writeNoteFile`). |
| `uiicons.ts` | The chrome's own Lucide glyphs, kept apart from the generated `shared/icons.ts`. |

The studio (`studio.ts`, `canvas.ts`, `diagramops.ts`, `palette.ts`,
`inspector.ts`), the planner (`planner.ts`, `plannerops.ts`) and the other
block editors are described in their sections below.

**`src/shared/`** (DOM-free; imported by both sides and the tests)

| Module | What it does |
| --- | --- |
| `types.ts` | The whole model and the `AppRPC` contract. |
| `encode.ts`, `limits.ts` | The one place text is put into HTML, XML, CSS, a pattern or an id, and read back; the window's limits on work whose size it does not choose. |
| `lookup.ts` | Tables looked up by a file's or a person's text: only their own entries, so a kind called `constructor` is a word like any other. |
| `document.ts`, `serialize.ts`, `blocks.ts`, `richtext.ts`, `import.ts` | Factories, the file format and its normalisers, printed markup, the sanitizer, HTML import (sections below). |
| `exportpresets.ts`, `exportthemes.ts` | Export presets (`AppSettings.exportPresets`): the model, normalising, header/footer tokens, `applyPreset` (print setup, cover and contents pages); the five themes as CSS for paged media (`@page` margin boxes, cover page), `presetHtml` for the PDF and `previewHtml` for Settings. |
| `personalize.ts`, `themecontrast.ts` | The look (accent, scheme, fonts, the page's colour on screen) as CSS variables, with the WCAG arithmetic (`contrast`, `ensureContrast`, `readableAccent`, `darkPageVars`); `themecontrast.ts` reads the stylesheets' tokens (`cssVars`, `resolveColour`) so `themecontrast.test.ts` holds both themes, both pages, every accent and scheme to AA. |
| `paths.ts` | Paths as people read them (`tildePath`: `~` for the home folder). |
| `pagetree.ts` | The page tree: one flat list in outline order with a `level` per page; pure functions that return a new list. |
| `panes.ts` | The split view's layout: a binary tree of splits whose leaves are panes (a note and a page); split, close, resize, move, swap, maximise, the tiling presets, and the saved form (tabs by index). |
| `worklist.ts` | What a task is, the order tasks are listed in, and what marking one done changes in a note or in a Markdown file's text. |
| `itemref.ts` | ItemRef (PLATFORM §1): one way to point at a folder, note, page, block, heading or tag; `NoteKey`, `TextRange`; `refToString`/`parseRef` (round-trip safe), `sameRef`, `refKey`, `refLabel`, `refIcon`, `refParent`, `describeRefs`. |
| `occurrences.ts` | Where a text occurs on a page (`findOccurrences`, case-insensitive, link and mention text included) and `textAtRange`: what Reveal highlights and steps through. |
| `links.ts` | Page links (`<a href="#pg…">`), outgoing links, backlinks, unlinked mentions and linking one in place, `[[Title]]` resolution, the link graph and orphans. |
| `workspaceindex.ts` | The workspace index's shapes and pure functions: `indexNote` (per page: trail, tags, properties, headings, links, mentions and embeds with their targets as written, created and updated days), `buildWorkspace` (links resolved across notes: same-note ids, `file:` and relative note paths, `[[Note#Page]]`), `scopePages` (refs → pages), `workspaceGraph` (nodes and edges shaped for the graph view) and `occurrences` (where a page is linked or mentioned, for Reveal). |
| `graphinput.ts` | The graph view's input: `SimNode`/`SimEdge`, radii, `finishGraph` (local reach, placement, tree layouts) and `indexedGraphData` (a `WorkspaceGraph` → nodes and edges with filters, colour by note or by community). Pure. |
| `workspacequery.ts` | Questions over the resolved workspace for the graph and link lookup: `pageFacts` (per page: its ref, title, note and place in the tree), `textSearch` (page text, accent- and case-folded) and `blockSnippet`. |
| `forcesim.ts` | The graph's physics: a d3-force–style simulation on typed arrays with Barnes-Hut repulsion; seeded, so a run repeats. |
| `forcesimwasm.ts` | The same physics in WebAssembly (`native/forcesim`, Rust; `forcesim.wasm` beside the view's page): `loadForceWasm`, and `makeForceSim`, which gives the WebAssembly sim when it loaded and `ForceSim` otherwise. Positions are the script's to the bit. |
| `graphgroups.ts` | The graph's colour groups: `tag:`, `path:`, `title:` and plain-text queries → colour. |
| `properties.ts` | Typed page properties (text, number, date, list, checkbox): `coerce` between types, `normalizeProperties` for what is read from disk, lookups. |
| `bases.ts` | The Bases engine: `runBase` filters, sorts, groups and lays out pages by their properties: of the note, or of the vault through `setVaultNotes`. |
| `structurizr.ts` | A subset of the Structurizr DSL (C4 model and its views) read and turned into Mermaid C4 diagrams, one per view, implied relationships included. |
| `embeds.ts` | Resolving an embed's page or block reference, with unset, missing and loop states rather than exceptions. |
| `markdown.ts`, `jsoncanvas.ts` | Obsidian-flavoured Markdown and JSON Canvas 1.0, both ways. |
| `mdinline.ts`, `mdemphasis.ts`, `mdlinks.ts`, `mdscan.ts`, `mdtable.ts`, `mdhtml.ts`, `mdpages.ts` | Parts of `markdown.ts`: inline text read in one pass (marks paired, links found, looking ahead), table lines, block HTML, and embeds and bases written. The reader's parts have a twin in `native/src/markdown/`, held to the same cases (`native/tests/markdown/cases.json`). |
| `comments.ts` | Review comments' model (`DocPage.threads`): the anchor span `<span class="cmt" data-c="id">` in a block's rich text (the sanitizer keeps exactly that), `syncAnchors` (anchors follow their spans; a lost span is re-found by its quote in its block, then the page, else the thread is `orphaned`; stray and copied spans unwrapped, split pieces merged), the pure thread operations, `stackCards` for the margin, the Markdown forms (a `<!-- comments … -->` block per page, read back on import; a review summary) and the printed form (`toHtml(doc, at, { comments })`: numbered notes at the foot of each page, for Settings › General › Include comments when printing). |
| `canvas.ts` | The canvas block: Excalidraw's scene carried opaquely, its normaliser, printed markup and the view messages. |
| `search.ts`, `replace.ts`, `glob.ts`, `fuzzy.ts` | The search index and queries, replace in rich text without touching tags, file masks, and the palette's fuzzy match. |
| `replaceplan.ts`, `renameplan.ts` | Replace across notes planned (matches per field, preserve case, link targets kept, field changes checked before they apply) and the link edits of a page rename or a file move. |
| `notetemplates.ts`, `archtemplates.ts`, `templatekit.ts` | The note template registry (built-ins, then plugins' via `registerNoteTemplate`), the architecture documents, and the template contract and helpers; saved-template placeholders (`{{date}}`). |
| `codelangs.ts`, `codehighlight.ts` | The code block's language registry and the static highlighter for the saved file and PDF. |
| `clip.ts` | Clipboard and drag and drop shapes (section below). |
| `diagram.ts`, `render.ts`, `layout.ts`, `sequence.ts`, `rack.ts`, `network.ts`, `recolour.ts`, `icons.ts` | Diagrams (sections below). |
| `project.ts`, `clock.ts`, `workdays.ts`, `limits.ts`, `gantt.ts`, `planviews.ts`, `usage.ts`, `plancache.ts`, `mspdi.ts`, `mspdidays.ts`, `xml.ts`, `pictures.ts` | Project plans (section below). |

### Document model

`NoterDoc` → `print` + `pages` → `blocks`. Most blocks are text (heading,
paragraph, list, table, quote, code, divider); `diagram` holds a `Diagram` of
`node | entity | text | zone | link | legend` elements; `sequence` holds a
`SequenceDiagram`; `image` holds a picture as a data URI; and `cover`,
`contents` and `timeline` are the structural ones a printed document needs. Every page
carries a `role` (`content | front | cover`) and an `orientation`, which decide
which named `@page` it lands on.

An `entity` is the ERD box: a name and a list of fields. Its height is a
function of its field list rather than something to drag — `entityMetrics`,
`entityHeight` and `fitEntity` in `diagram.ts` are the only places that decide
those numbers, and the renderer, the hit testing and the drop targeting all read
them.

A `link` runs from one `Endpoint` to another through `points`, its midpoints.
An endpoint names a node or an entity, and then says where on it: `anchor` is
an exact spot as a fraction of the box and outranks `port`, and `field` ties the
end to one row of an entity. All three are normalised in `serialize.ts`; an
anchor or a field with no box to belong to is dropped on the way in.

BPMN is drawn with the ordinary diagram vocabulary rather than a model of its
own: `NodeShape` carries the three events, the three gateways, a subprocess and
an annotation, and everything else the notation asks for was already there — a
task is `round`, a data object is `note`, a data store is `cylinder`, a pool is
a zone with a title bar, and the three line kinds are `LINK_PRESETS` entries
(`sequence-flow`, `message-flow`, `association`). Events and gateways are the
only shapes whose label is drawn *outside* the box; `labelsOutside` in
`render.ts` decides that, and which side.

A **sequence diagram** is the exception to all of the above, because nothing in
it has a position: lifelines run left to right in the order they are listed and
time runs down, so every coordinate is computed. `shared/sequence.ts` owns the
model, the layout and the SVG. Steps nest — a `fragment` holds sections and a
section holds steps — so `walkSteps` and `ownerOf` exist rather than a second
recursion at every call site. Editing one is editing two lists, which is why it
is a block with a panel (`mainview/sequenceview.ts`) and not a mode of the
studio.

`DOC_VERSION` is 3, and `normalizeDoc` migrates in place: a version 1 file (one
canvas, no pages) becomes a single page with one diagram block, and a version 2
file gains a page setup and page roles. Fields added since — a link's midpoints,
an endpoint's anchor, the image and sequence blocks, the BPMN shapes — need no
version of their own: the normaliser fills them in, and an older file simply
has none.

### Racks

A `rack` is a diagram element for an equipment cabinet seen from the
front: `units` rack units numbered from 1 at the bottom, and `items`, each
a device `kind` with a start `unit` and a `size` in units. Like an entity,
nothing inside it has a position of its own — `shared/rack.ts` works every
coordinate out from those numbers and the element's box (`rackMetrics` is
the one place that does), so the renderer, the canvas's hit testing and
its device drag all agree. The element's height sets the unit pitch;
`setRackUnits` and `keepRackPitch` change the units or the title without
squashing it. Racks draw in their own layer, above zones and below links,
and are not linkable. Every shaded surface gets its own
`userSpaceOnUse` gradient: WeasyPrint paints a shared bounding-box
gradient only on the first shape that uses it. On the canvas a device of
a picked rack is dragged to another slot (or rack, or swapped with one its
height) and named by double-click; `mainview/rackpanels.ts` is the
inspector's editor. `normalizeDiagram` drops a device that overlaps
another and clips one that is off the cabinet.

### Networks

A network drawing is the ordinary vocabulary with a few fields that a plain
drawing leaves at rest, borrowed from Topology Bench and Packet Tracer. A
node has a `status`: an icon with a drawing of that state wears it, any
other picture is drawn from a recoloured copy of itself (`iconLook` in
`render.ts`, which also carries `iconColor` onto raster and colour icons),
and a line icon simply takes the state's colour.

The copy is real: `shared/recolour.ts` decodes the PNG (its own inflate, no
zlib and no DOM, because the view, the scripts and the PDF export all
render), moves every coloured pixel onto the new hue with Topology Bench's
rule — greys, whites and blacks stay, shading is kept relative to the
drawing's average — and writes a new PNG; for a vector icon it rewrites the
fill colours by the same rule. Copies are cached per icon and colour. It
replaced an SVG filter, which WeasyPrint does not draw, so no status ever
reached a PDF. Only PNG is read, which is why the build turns the WebP
pictures into PNG.

A link has a `cable` (null for a plain line), a port name at each end, a
`status` that draws its lights, a `weight` pill, a DCE end for serial and a
list of `marks`. The cables are `LINK_PRESETS` entries (`cable-*`), so the
look is the preset's and stays editable; the cable id is what names ports and
draws the fibre SM/MM tag and the serial clock. Everything along a link is
placed by walking the drawn line (`furniturePath` and `pathWalker` in
`diagram.ts`), so it follows elbows and curves.

A cable between two nodes, with no midpoints and no pinned end, is shaped
the way Topology Bench shapes it (`cableGeometry` in `diagram.ts`): from the
middle of one device's picture to the other's, cut back just outside each
picture — and outside the words under it when it leaves downwards, which
Topology Bench hides behind a halo instead — with parallel cables 16 apart,
a quadratic bow for a curve (console) and a single Z for a zigzag (serial).
Such a geometry is `plain`, drawn exactly as its points say; a serial's
`guide` is the straight run its furniture follows; `centreAt` puts the
weight and the label half way between the two devices. Where a node's icon
and words sit is `iconSlot`, which the renderer draws from too, so a cable
always meets the picture. Anything else about the link — a dragged
midpoint, an end pinned to a side — hands it back to ordinary routing. `shared/network.ts` holds the
Packet Tracer rules: device names, port names, the automatic cable, and
`wiredLink`, which the studio uses when a cable is armed on the palette's
rail. A zone has a `shape` (rectangle or ellipse) and a `security` level.

### The file format

`serialize.ts` owns both directions of `something.noter.html`: semantic block
markup from `blocks.ts`, the diagram SVG from `render.ts`, and the whole
document as JSON in `<script type="application/json" id="noter-document">`
(with `<` escaped so document text cannot close the tag). Reading a file takes
only that script tag.

**Every field read from disk passes through the `normalize*` functions in
`serialize.ts`.** A new field added to `types.ts` that is not normalized is
silently dropped on reopen — treat the normalizer as part of any model change,
and add a round-trip test alongside the existing ones. It is the only reader of
notes that are edited: the Rust back end finds a note's JSON in its file and
hands it over untouched (`note::editable`), for opening, drafts, templates and
Replace. The reader in `native/src/note/` serves the index and search alone; a
field it does not know costs a search hit, never the field.

### Printing

The saved file's stylesheet is a print stylesheet, built by `pageCss()` in
`serialize.ts` from the document's own `PrintSetup`: `@page` size and margins,
running heads in the margin boxes, and named pages (`cover`, `front`,
`landscape`) that each page's role selects. `front` resets the page counter, so
the body is numbered from one.

Fidelity is measurable, not a matter of taste. The stylesheet was tuned
against a private 32-page architecture document rendered with WeasyPrint (it
was never in the repo; neither was the script that converted it). A CSS change
here is the kind of thing that quietly moves a page break, so after touching
`pageCss` export a note before and after — `examples/sample.noter.html` is the
one at hand — and compare page-for-page text with `pdftotext -layout`, and word
positions with `pdftotext -bbox`, which catches a margin that is a few points
out.

Exporting a PDF from the app is that same file handed to that same engine:
the back end (`native/src/rpc/wp3tools.rs`) writes the note out and runs WeasyPrint over it, so what the
app exports is exactly what the fidelity comparison measures. WeasyPrint lives
in its own uv project under `tools/pdf` (`uv sync` sets it up); the exporter
prefers that project's `.venv/bin/weasyprint`, falls back to `uv run`, and
finally to a `weasyprint` on `PATH`.

### Several notes at once

`src/mainview/state.ts` holds a list of `Session`s — one per open note, each
with its own document, path, dirty flag, caret, studio state and undo stack —
and `state` is a getter/setter view onto whichever is in front. Every pane still
reads `state.doc`, so nothing else in the app knows there is more than one.
`tabs` selects, steps and closes them; the bar hides itself when only one is
open.

The back end owns no "current file" as a result: the view says which path a
save is for (`saveFile`), and `openFiles` hands back one document per file the
Open panel selected.

### One renderer

`shared/render.ts` turns a diagram into SVG, and both the editor canvas and the
saved file call it. Its `interactive` option only adds element ids and invisible
hit targets; the drawing itself is identical. Changes to how something *looks*
belong there, not in `mainview/canvas.ts`, which handles pointer work,
selection, snapping and live drag feedback.

### Rich text

`shared/richtext.ts` is a string-based sanitizer (no DOM — the scripts and the tests run
it too; the back end has its Rust port in `native/src/render/`). Text blocks are `contenteditable`, which emits whatever the engine
feels like, so everything on the way into the document goes through
`sanitizeHtml`. The kept tag list lives at the top of that file, along with the
only classes that survive — `badge*`, `code.full`, and `para`/`indent`, which
give a table cell (inline text only) the lines it was written with — and the
colour vocabulary: `TEXT_COLOURS` gives rise to `c-*` (text colour on a span),
`hl-*` (a highlight on a `mark`) and `tag tag-*` (a tag). Colour is a class and
never a style, so a paste cannot bring styling in; `richTextCss()` is the one
stylesheet for all three, which the editor installs scoped to `.rt` and
`pageCss()` puts in the saved file, so screen and paper agree.
`execCommand` cannot write classes, so `mainview/format.ts` wraps the selection
by hand: it splits any element that already colours the selection around it,
strips the old colour from what is inside, and wraps it in the new one.

### Clipboard and drag and drop

`shared/clip.ts` is the model half, DOM-free and tested in `clip.test.ts`. A
`Clip` is blocks, full table rows, full table columns, list items, or a page;
it keeps that shape while held and is converted only where it lands
(`clipRows`, `clipColumns`, `clipItems`, `clipBlocks`), so the keyboard, the
menus and drag and drop can never disagree about what rows become in a list.
The same file holds the table surgery (`insertRows` widens, `insertColumns`
lengthens, `moveRows`/`moveColumns`, `spreadGrid` for spreadsheet paste) and
the plain-text and HTML forms other applications see.

`mainview/state.ts` holds the one window-wide clip (`clipboard`), the table
row/column pick (`tablePick`, `tableOps`) and the paste routing (`blocks.paste`,
`pasteIntoTable`, `pasteIntoList`). Holding a clip also writes it to the system
clipboard with a marker comment in the HTML; a paste event into a text field
asks `clipboard.recognise()` whether it is our own copy, which is how rows
pasted into a cell come back as rows while words copied from elsewhere since
paste as words.

`mainview/dnd.ts` is HTML5 drag and drop, because a drag has to cross between
the sheet and the sidebar. The payload stays in the window (`draglife.ts`) and the data
transfer carries only `application/x-noter-drag`, so a stray drop on a text
field pastes nothing and a file dragged in from outside still reaches the
window's open-on-drop handler. Drops reuse the clip conversions.

A browser will not carry a text selection from one editable into the
next, so a selection across blocks is a run of whole blocks instead:
`blockRange` in `state.ts`, picked by a drag that leaves the block it
started in (`onSweep` in `editor.ts`), a shift-click, or select-all out of
a field. Copy, cut, paste over, duplicate, delete and Alt+Shift+↑/↓ act on
the run as one. Nothing shows beside a line: a block's menu opens with a
right-click, the Menu key or Shift+F10. Right-click anywhere on the sheet or a sidebar page opens
a menu at the pointer (`menuAt` in `dom.ts`); the block, text, range and
page menus share their entries with the page buttons.

The timeline block's editor is `mainview/timelineview.ts`: pointer drags
(not HTML5 drag and drop — nothing leaves the block) to slide, stretch,
draw and copy bars and to reorder rows, one undo step per drop.

One trap: leaving a `contenteditable` writes its DOM back to the model. A
change that rebuilds the sheet while a field has focus would have that field's
blur write its stale words over the change, so structured pastes blur the field
first (`settleField` in `editor.ts`).

### Importing

`shared/import.ts` holds a small forgiving HTML parser and `docFromHtml`:
sections become pages, and a `cover`, `toc` or `gantt` — by class name, Noter's
own or the plain one — becomes the block it looks like. It is DOM-free for the
same reason the sanitizer is: it runs outside the page too.

### State, painting and undo

`src/mainview/state.ts` is the single store (`state`) plus the history stack.
Panes register a painter with `setPainter(pane, fn)` and are repainted by name:
`paint("doc", "canvas")`, or `paint()` for all of them. A painter throwing is
caught so one broken pane cannot take the window down.

Undo is whole-document JSON snapshots (limit 120). Pick the right entry point:

| | |
| --- | --- |
| `edit(mutate, ...panes)` | one self-contained change: snapshot, mutate, repaint |
| `begin()` / `commit(...panes)` | snapshot up front when the mutation is spread out |
| `live(mutate)` | mid-drag: no new snapshot, canvas only |
| `typed()` | the DOM already shows it (a keystroke in `contenteditable`); marks dirty, repaints the chrome only |

### The diagram studio

A mode over the document, not a separate window (`#studio` in `index.html`).
`studio.open(blockId)` edits that diagram block **in place**, on the same undo
stack as the words around it; closing re-fits an auto-fitting canvas.
`mainview/diagramops.ts` holds the operations, `palette.ts` and `inspector.ts`
the side panels (`networkpanels.ts` is the inspector's device, cable, marker
and zone panels), `templates.ts` the starter diagrams. The palette's shapes,
icons and placing tools are dragged onto the canvas with pointer events, not
HTML5 drag and drop (`studiodrag.ts`: a ghost follows the pointer and the
canvas outlines where it lands); a click with nothing selected adds one at
the middle of the view, and an icon with a `role` drops a device rather than
a box. `studiomenus.ts` holds the right-click menus (shape, connector, empty
canvas, palette; the ContextMenu key and Shift F10 open the selection's).
The geometry behind them (client point to drawing point, drop spot, nudge
step, align and distribute) is `shared/studiogeom.ts`, with tests.

### Project plans

A `project` block holds a `Project` (`types.ts`): tasks in a flat list
in outline order, nesting by `level` — a task is a summary when the next
one is deeper, which is computed and never stored, so indenting is
changing one number. Dates are ISO strings and durations whole working
days. The full design is `docs/projects/DESIGN.md`; the user's side is
`docs/projects/GUIDE.md`.

- `shared/project.ts` is the engine, DOM-free: calendar arithmetic on UTC
  day numbers, the outline (WBS, indent, move, insert, remove), links
  with loop checks, `schedule()` (forward pass, roll-up, backward pass,
  slack, critical path), what people type (durations, dates, `3SS+2d`,
  `Ana[50%]`), CSV, splits, recurring tasks. `schedule()` works in
  moments (clock time) through a `Clock` per calendar, so hours, times of
  day and per-task calendars all fall out of addition in working time;
  `scheduleByDays` is the original whole-day engine, kept as the plan's
  alternative (`scheduler: "days"`) and as the tests' reference. Any
  change to either must keep both agreeing on whole-day plans and
  `PlanProiect.mpp`'s dates.
- `src/plugins/planner/limits.ts` holds the first and last date of a plan
  (1900-01-01 to 2100-12-31), the only place that names them. A date typed
  past them is refused beside its field (`datefield.ts`), one read from a
  file is brought back to them and the import says so (`FileDates`), and a
  schedule that would run past them stops there (`ScheduleResult.stopped`,
  shown as a warning). `clock.ts` counts working days by arithmetic
  (`workdays.ts`), never by walking the days.
- `plancache.ts` keeps what is worked out from the open plan (schedule,
  chart, usage) for one revision of the note (`api.document.revision()`):
  a pick, a scroll or a filter draws again without scheduling. New
  whole-plan work for the planner's views goes through `perRevision`.
- `shared/usage.ts` is Resource Usage: hours per task per day, per
  resource per period, over-allocation. An `.xlsx` task sheet is read by the
  back end (`native/src/importxlsx.rs`) into the rows `projectFromRows`
  takes, the same as CSV. **`schedule()` runs inside every edit**: the
  stored dates are always the scheduled ones, so a reader of the file
  never needs the engine. Manual tasks keep their dates, and a manual
  *summary* keeps its own span — which is what makes a real `.mpp` come
  in with Project's dates; check any scheduler change against one.
- `shared/mspdi.ts` reads and writes MS Project XML, on `shared/xml.ts`.
  Every element is written through `el()` in the order of Microsoft's
  schema (`shared/mspdi-schema.ts`, regenerated from MPXJ's JAXB classes,
  not edited by hand); a test checks every element of a full export.
  Adding a field means adding it by its schema name: `el()` throws on
  a name the schema does not have for that element.
  It is the only reader of project files: `tools/mpp/convert.py` (MPXJ)
  turns `.mpp` and every other binary format into MSPDI first, and
  the back end runs it (`native/src/rpc/wp3tools.rs`: venv, then `uv run`, like the PDF export).
  `.mpp` cannot be written by anything open; `writeProject` is where a
  licensed writer would go.
- `shared/gantt.ts` is the one Gantt renderer — block, planner, saved
  file, PDF — with the same `interactive` rule as `render.ts`. Its parts
  (`ganttbackdrop.ts`, `ganttbars.ts`, `ganttlinks.ts`, `gantttable.ts`)
  all read one `Frame` (`ganttframe.ts`), so `renderGantt` draws a whole
  chart and `planChart` hands the planner a stretch of rows at a time. `shared/planviews.ts` draws
  the Network and Calendar views. Printed, a plan is runs of rows
  (`ganttPages`) each kept whole.
- The back end writes the Excel export (`wp3.rs`, on `native/src/zip.rs`), like the Word one.
- `shared/pictures.ts` draws any view as SVG for the PNG/SVG exports;
  the view turns SVG into PNG (`raster.ts` `svgToPng`), the back end writes it
  (`exportImage`).
- The planner is a mode like the studio: `#planner` in `index.html`,
  `state.plan` per session, `planner.open/close`, the `planner` pane.
  `planner.ts` holds the bar, the tools, the task form, the other views
  and the keys. The Gantt view is `ganttview.ts`: built again when the
  plan or what is shown of it changes, and otherwise worked on in place.
  Only the rows in view are in the page (`rowwindow.ts`, `sheetrows.ts`),
  with the picked one and the one typed into wherever they are; so ask
  `shownRows` which rows there are, never the page. A pick re-dresses the
  rows it concerns (`app/planner.large.test.ts` counts them). What stands
  over the sheet has a height of its own: `timeline.ts` (three lanes),
  `legend.ts` (three lines). Every change goes through
  `mainview/plannerops.ts`, whose `change()` tries the mutation on a copy
  first (a refused change leaves no undo step), then `edit()`s and
  reschedules. Keys reach it through `plannerKey` from `index.ts`.
  Every redraw goes through `steadypaint.ts`: none while the pointer is
  down in the planner or a Tab is moving the focus, one after, with the
  focus, caret and half-typed text put back. What is typed belongs to its note: on
  `note-leave` (sent while the old note is still in front) it is taken
  there, and the planner's dialogs, menus and drags are given up
  (`whileHere` in `bridge.ts`); on `note-read` (before a save, an export
  or closing Noter) it is taken too. A control redrawn under the keyboard needs an
  `id`, or a label unique within the nearest element that has one.
- A session has a `format` (`noter` or `mspdi`): a plan opened from
  `.xml` saves back to it; Save as offers both when the note holds a plan.

## Generated files

- `src/shared/icons.ts` — 1538 icons inlined (ids are `set:name`, e.g.
  `lucide:router`, `iso:switch-core`, `cisco:l3-switch`, `classic:router`,
  `secadc:waf`), so a saved note needs
  no network. The raster sets' pictures (`ciscopng`, `classic`: 6 MB of
  base64) are written apart, to `src/shared/iconrasterdata.ts`: `icons.ts`
  keeps their names, groups, view boxes and status names, and their `body`
  and `states` are getters over that table (`shared/iconraster.ts`). The tests and
  scripts read the table at once; the window loads it as a
  script of its own (`views/iconsets/index.js`, src/iconsets/) the first
  time one of those icons is drawn, draws an empty group meanwhile and
  repaints when it is in, and anything it writes out (a save or export under
  Tauri, a picture export, Word rasters) waits for it first
  (`rasterArtFor`). Do not hand-edit: change the catalogues in
  `scripts/build-icons.ts` and run `bun run icons`. It reports names it could
  not find and drops duplicate ids. The `iso` set is drawn in that script from
  an isometric box primitive plus a couple of glyph helpers — add a device there
  rather than pasting SVG.

  The `cisco` set is the vendor's own artwork, converted at build time by
  `scripts/cisco-icons.ts` from `samples/Visio-Cisco-Stencils-Metric-V1.zip`.
  A stencil is a zip of XML; every master in it is a tree of boxes whose
  geometry is fractions of its own box, with only `RelMoveTo`, `RelLineTo` and
  `RelCubBezTo` in the whole library and nothing rotated or flipped, so the
  conversion is a straight walk of the tree. To ship another device, add its
  Visio name to `CISCO_SET` in `build-icons.ts` and re-run `bun run icons`; a
  name it cannot find is reported rather than silently skipped.

  The `ciscopng` set is the same vendor's PowerPoint icon library,
  `samples/iconlibrary-production-oct2016.pptx`, converted by
  `scripts/pptx-icons.ts`. It covers a great deal the Visio stencils never drew
  — the Nexus and NCS lines, the collaboration estate, the storage boxes — and
  has no vector copy anywhere, so it ships as PNG: one icon per slide, the
  healthy state at the largest size, trimmed, box-averaged down to 128px and
  re-encoded as a data URI. PNG is decoded and written by that script rather
  than by a library, so `bun run icons` stays dependency-free; every picture in
  the deck is 8-bit RGBA and not interlaced, and the decoder throws if that
  ever stops being true. The catalogue is `PPTX_SET` in `build-icons.ts`, and
  anything in the deck it does not name is reported.

  `topology-bench.zip`, at the root, is Topology Bench — a whole Cisco
  network editor in one HTML file — and `scripts/topology-icons.ts` takes its
  artwork out of the JSON script tag it carries. It brings three things. The
  `classic` set is Cisco's 3015 library, the blue topology icons. Its 2016
  set is the PowerPoint library again but with each drawn status (minor,
  major, critical …); those are attached to the matching `ciscopng` icons as
  `states` rather than shipped twice, so `ciscopng` ids never change, and the
  2016 devices the deck catalogue does not name join `ciscopng` as new icons.
  `PROD_ALIAS` maps the names that differ. Topology Bench carries its
  pictures as WebP; `webpToPng` turns the classic set and those new 2016
  icons into PNG, which is all `recolour.ts` reads. That one step uses
  Pillow from the PDF exporter's own uv project (`tools/pdf`, which
  WeasyPrint already depends on), so `bun run icons` itself stays free of npm
  dependencies; without that project the pictures stay WebP, still show,
  and cannot be recoloured. The drawn states stay WebP: they are never
  recoloured. The `secadc` set — firewalls, load balancers,
  security services — is vector and is inlined as markup, states included.
  Every network icon also carries a `role` (router, switch, l3switch, hub,
  firewall, host, modem, optical, cloud, other): Topology Bench's for its
  own, guessed from the name for `cisco`, `ciscopng`, `iso` and `net` gear.
  The role is what `shared/network.ts` picks a cable and names a port by.
  The cable rail's pictures ship as `CABLE_ART`.
- `examples/sample.noter.html` — the first-run note, written by
  `scripts/build-sample.ts` (`bun run sample`) using the ordinary document
  builders. It is an ordinary saved file.

## Adding to the shell

`src/mainview/index.html` is a static shell of fixed element ids. A new pane
needs its id there, a `mount*` call and a `setPainter` registration at the
bottom of `src/mainview/index.ts`, and — for anything that is not TypeScript —
an entry in `COPIES` in `scripts/app-files.ts`, or it will not ship
(`scripts/build-views.ts` puts the views and those files in `build/tauri/views`,
Tauri's `frontendDist`, embedded in the binary).

A new diagram element kind touches `types.ts` (the shape, and
`DiagramElement`), `diagram.ts` (a factory, `isBox`, `isLabelled`, `layered`),
`render.ts` (its drawing, and the front layer in `sceneBody`), `serialize.ts`
(`normalizeDiagram`), `canvas.ts` (in-place editing) and `inspector.ts` (its
panels). `layout.ts` places it too if links should arrange it.

The planner is a second mode beside the studio, with its own pane
(`planner`), its own state (`state.plan`) and its own keys (`plannerKey`);
opening either closes the other.

A new block kind touches six places: `types.ts` (the kind and its shape),
`document.ts` (a factory, `BLOCK_LABEL`, `newBlock`, `blockSummary`, and
`copyBlocks` if anything inside it carries an id of its own, and `blockLine`
in `clip.ts` if it has a better one-line reading than its summary),
`blocks.ts` (its printed markup), `serialize.ts` (`normalizeBlock`, and any CSS
it needs), `editor.ts` (`blockView`, `BLOCK_ICON`, `INSERTABLE`), and
`index.css`. The type checker finds all but the last two. A block whose editor
is long enough to crowd `editor.ts` gets its own file beside it —
`sequenceview.ts` is one — but `blockView` still calls it like any other.
