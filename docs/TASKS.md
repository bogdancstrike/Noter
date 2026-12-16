# Tasks

Every request made for this round of work, and where it stands.

- **TO DO**: not started.
- **IN PROGRESS**: being built.
- **DONE**: built *and* tested (unit tests pass, typecheck clean, checked in
  the running app where it has a UI).

Updated after every task.

## Status

| # | Task | Status | Notes |
| --- | --- | --- | --- |
| 1 | Note templates (5+): Notes, ADR, … with a gallery | IN PROGRESS | 25 built-in templates + gallery (search, categories, preview) wired to File › New note from a template and Ctrl N's default; checked in a browser preview; needs a check in the app; unit tests: src/shared/notetemplates.test.ts (registry) |
| 2 | Architecture-docs templates: HLD, LLD, BRD, DoD/DoR, test plan, test case, API spec, runbook, threat model, arc42, release notes | IN PROGRESS | Pre-filled with typed properties, tested; in the gallery; needs a check in the app |
| 3 | New page: choose Blank (default) or a pre-filled template | IN PROGRESS | Built and wired: name + Blank (selected by default) or a template; checked in a browser preview |
| 4 | User templates: save a note as a template, `{{date}}` placeholders, default template for new notes | IN PROGRESS | Save as template, {{date}} placeholders, default template in Settings; wired |
| 5 | Light / Dark / System theme, System by default | IN PROGRESS | Wired: System default, follows the desktop live; View menu + Settings › Appearance; checked light and dark in a browser preview; unit tests: src/mainview/theme.test.ts |
| 6 | Cleaner, easier UI and UX, accessibility | IN PROGRESS | Menus keyboard-driven with ARIA; ongoing |
| 7 | Rework the project planner UI/UX and accessibility | DONE | Toolbar, task sheet (treegrid), details panel, date picker; `planner.css` |
| 8 | Organise pages in a tree: projects → modules → pages | IN PROGRESS | Sidebar tree wired: fold, drag, keyboard, filter, breadcrumb; checked in a browser preview |
| 9 | Directories with user-named kinds (Project, Module, …), named at creation | IN PROGRESS | New directory dialog with free-text kind and suggestions; kind chip in the tree and breadcrumb |
| 10 | Bug: the planner hid the tabs and the Pages sidebar | IN PROGRESS | Modes now cover only the document area; page click leaves the mode; needs a check in the app |
| 11 | Search: Ctrl F (page), Ctrl Shift F modal with scopes (Everywhere default, open notes, note, project, module, page), fast and indexed | IN PROGRESS | Ctrl F / Ctrl H / F3 find bar and Ctrl Shift F Find in notes (scopes, Everywhere default) built and wired; indexed core tested |
| 12 | Find in Files (Sublime): regex, include/exclude masks, clickable results, replace | IN PROGRESS | Regex, include/exclude masks, clickable results, replace; wired |
| 13 | Obsidian: local-first vault (folder of files), file explorer, open with | IN PROGRESS | Files tab in the sidebar, vault folder in Settings, .md/.canvas open; tested; needs a check in the app |
| 14 | Obsidian: wikilinks, backlinks, unlinked mentions | IN PROGRESS | Backlinks and unlinked mentions (with Link it) at the page foot; `[[` picker built (`mainview/autocomplete.ts`, `]]` takes the best match), unit tests pass (src/shared/mentions.test.ts), not yet tried in the running app; unit tests: src/shared/links.test.ts |
| 15 | Obsidian: embeds and block references | IN PROGRESS | Embed block (page or block), loop-safe, 39 tests; checked in a browser harness; needs a check in the app |
| 16 | Obsidian: typed page properties with an editor | IN PROGRESS | Properties editor under the title: text, number, date, list, checkbox; rename, retype, remove; unit tests: src/shared/properties.test.ts |
| 17 | Obsidian: Bases (database views over pages by properties) | IN PROGRESS | Base block: table, cards, board; filters, sorts, group by, search; Decision log template (ADR index by status); tested; needs a check in the app |
| 18 | Obsidian: Canvas (JSON Canvas import/export) | IN PROGRESS | JSON Canvas import/export built and tested |
| 19 | Obsidian: graph view | IN PROGRESS | Ctrl G whole note, Ctrl Shift G local; orphans; needs a check in the app |
| 20 | Obsidian: daily notes, date picker insertion | IN PROGRESS | Daily note: File menu, Ctrl Alt D, the + menu (Journal directory); date picker insertion built (`@` → Today / Tomorrow / Yesterday / Pick a date…), unit tests pass, not yet tried in the running app |
| 21 | Import / export: Markdown (file, folder/vault), export one directory recursively, import into a note | IN PROGRESS | Markdown file/folder/vault import and export, export a branch recursively, import into a page; tested; needs a check in the app |
| 22 | `/` block menu: preview of the block beside the hovered entry | IN PROGRESS | Block picker (`blockpicker.ts`): groups, filter incl. Markdown triggers, live preview of each block beside the menu; for /, + Add a block and right-click; checked in a browser preview |
| 23 | Auto-save drafts (Sublime hot exit); Ctrl S writes the file | IN PROGRESS | Drafts wired at boot (restore + hot exit), on by default, switch in Settings; unit tests: src/bun/drafts.test.ts |
| 24 | Sessions: reopen last tabs; workspace files | IN PROGRESS | Last session's tabs reopen at start (order, tab in front, page per tab; unsaved ones from drafts; one toast for vanished files); ~/Noter/session.json; Settings › General switch, on by default; session.test.ts; needs a check in the app. Workspace files still to do |
| 25 | Multiple cursors and selections (Ctrl D, Alt F3, Ctrl Shift L) | IN PROGRESS | CodeMirror 6 code blocks with the Sublime keymap; tested in Chrome; needs a check in the app |
| 26 | Syntax highlighting (Bash, Python, Java, Dockerfile, …) | IN PROGRESS | 35 languages incl. Bash, Python, Java, Dockerfile; saved files highlighted too; tested |
| 27 | Command palette (Ctrl Shift P), fuzzy, every command | IN PROGRESS | Ctrl Shift P palette with fuzzy search over every menu command and plugin commands; wired |
| 28 | Plugins: easy API, built-in plugins, user plugins, `noter generate plugin` CLI | IN PROGRESS | Plugin API, 7 built-in plugins, ~/Noter/plugins, `noter generate plugin`; Settings › Plugins; tested |
| 29 | Resizable, scalable, responsive window; page fills the document area | IN PROGRESS | Page fills the document area by default (Paper option); Ctrl + / − / 0 interface zoom; narrow-window layout; window edge resizing built (invisible grips on edges and corners, setFrame over RPC, 640×420 minimum, off while maximised; windowframe.test.ts); needs a check in the app |
| 30 | Settings page in the menu | TO DO | unit tests: src/bun/files.test.ts (settings normaliser) |
| 31 | `.deb` package in `build/` and `install.sh` that builds and installs it | DONE | `packaging/linux/`, `install.sh`; package built and inspected; the real `apt install` needs root and is the one step not run here |
| 32 | Clean, documented, maintainable code; docs | IN PROGRESS | |
| 33 | This task list, kept current | DONE | |
| 35 | "+" in the sidebar asks what to add: page (Blank/template), directory, canvas, project plan, daily note | IN PROGRESS | Wired: + offers Page (Blank/template), Directory, Project plan, Daily note (Canvas when it lands); checked in a browser preview |
| 36 | Templates configurable in Settings (customise ADR, HLD, …; hide; add new page templates); better-structured defaults | IN PROGRESS | Settings › Templates: customise (editable copy), reset, hide, defaults for notes and pages, new page templates; templateSource tested; unit tests: src/bun/files.test.ts (template settings) |
| 37 | Reinstall the app from time to time so updates can be seen | IN PROGRESS | `install.sh --user` (no root) built; reinstalled after this round |
| 34 | Canvas page type (Excalidraw-like): hand-drawn, tools, binding/elbow arrows, Mermaid, charts, images, libraries, export PNG/SVG/HTML/PDF, clipboard image paste | IN PROGRESS | Excalidraw in its own view: canvas pages (in the + menu) and canvas blocks; offline fonts; PNG/SVG/HTML/PDF export; tested, checked in the built app by script; needs a hands-on check |
| 38 | Dock shows the Noter logo | IN PROGRESS | WM class matched (StartupWMClass), icons installed; needs a look at the dock |
| 39 | Visual polish of the sidebar and page header (from screenshots) | IN PROGRESS | GTK default button look removed; Add property restyled |
| 40 | Add a page only from the sidebar; better Add a block | IN PROGRESS | Page button removed from the document; new block picker; checked in a browser preview |
| 41 | Right-click menus everywhere | IN PROGRESS | Text (format, link to page, search, turn into), block, page head, sidebar rows and empty space, tabs; checked in a browser preview |
| 42 | README: every feature, logo, technologies | DONE | Rewritten: logo, badges, install, all features, shortcuts, docs index, architecture, privacy |
| 43 | Ctrl Shift P opens the command palette | IN PROGRESS | Caught before any field, by physical key; needs a check in the app |
| 44 | Right-click in the sidebar (Pages and Files): quick create (page, ADR, HLD, LLD, test case, meeting, runbook, canvas…); on a directory: create page or directory inside, quick templates, export, import | IN PROGRESS | Built; checked in a browser preview; needs a check in the app |
| 45 | Adding lines is easy in every block: tables (Enter, Tab past the last cell, Ctrl Enter, Backspace on an empty row, "New row" and "+" column strips, cell right-click insert or delete), lists ("New item" strip); fixes the caret never landing in a table cell | IN PROGRESS | Built; checked in a browser preview; needs a check in the app |
| 46 | Drag and drop to move: pages in the Pages tree (before, after or inside, with sub-pages); files and folders in the Files tab, on disk (never overwrites) | IN PROGRESS | Built; `moveInVault` tested; checked in a browser preview |
| 47 | Commit and push from time to time | IN PROGRESS | Standing instruction |
| 48 | Double-click (or F2) renames a page, directory, file or folder in place | IN PROGRESS | Built; `renameInVault` tested; checked with a real double-click in a browser preview |
| 49 | Collapsed sidebar is a slim bar where it was, with show, Pages and Files buttons | IN PROGRESS | Built; checked in a browser preview |
| 50 | Command palette: more commands (Go to page Ctrl P, heading Ctrl R, vault file Ctrl Alt P, tab; New…; Page…; Settings sections; Sidebar) and Highlight as <language> on the selection, else the code block, else the whole page; filtered quick picks | IN PROGRESS | Built; checked in a browser preview |
| 51 | @-mention a page from a page; graph view by tags and mentions | IN PROGRESS | `@` mention built (`mainview/autocomplete.ts`, `shared/mentions.ts`): a `#pg…` link with `class="mention"`, so backlinks and the graph count it (tested); not yet tried in the running app. Graph: modes Links / Tags / Tree by tags / Tree by directories (kept in localStorage), tag nodes (`tags` property + inline `#tag`, `a/b` nested), mention edges dashed, orphans show/hide/only, Find, click a tag to list its pages (`shared/tags.ts`, `shared/graphmodel.ts`, `shared/treelayout.ts`, tested); graph UI not yet tried in the running app |
| 52 | Easy to add a Drawing (Excalidraw) page, a Diagram page, a directory, a plan: first in the "+" menu and "New inside" | IN PROGRESS | Built; checked in a browser preview |
| 53 | No crowded menus: submenus (› on hover, click, → or Enter) for rarer actions; page menu 8 entries, "+" menu one screen, Files menus trimmed | IN PROGRESS | Built; checked in a browser preview |
| 54 | Right-click on selected text: Highlight, Bold, Italic, Link to a page, Format ›, Cut, Copy, Paste, Delete, Search ›, Turn into ›, Block › | IN PROGRESS | Built; checked in a browser preview |
| 55 | Markdown first in the page: # headings, lists, quotes, ``` code, --- divider, | tables |, inline **bold** etc., paste Markdown; Mermaid rendering | IN PROGRESS | Agent building it |
| 56 | Settings must not hide the navbar or sidebar | IN PROGRESS | Settings now sits in the document's grid cell; checked in a browser preview |
| 57 | Show or hide the open page's headings in the sidebar tree (default shown) | IN PROGRESS | Toggle in the Pages header, remembered; checked in a browser preview |
| 58 | Clicking a page marks its parent directories as its path; no stale highlight on an unrelated directory (Pages and Files) | IN PROGRESS | Checked in a browser preview |
| 59 | Regular audits of features, UI, UX, accessibility and looks, with acceptance criteria in this file | IN PROGRESS | First audit running |
| 60 | Graph: fit on open, under the bars (not over the menus), Display panel instead of a crowded toolbar | IN PROGRESS | Checked in a browser preview |
