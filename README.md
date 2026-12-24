<p align="center">
  <img src="assets/icon.png" width="112" alt="Noter logo">
</p>

<h1 align="center">Noter</h1>

<p align="center">
  <strong>Local-first notes made of words, diagrams, whiteboards and project plans, saved as one HTML file you can open anywhere.</strong>
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-back%20end-B7410E?logo=rust&logoColor=white">
  <img alt="Bun (build & tests)" src="https://img.shields.io/badge/Bun-build%20%26%20tests-000000?logo=bun&logoColor=white">
  <img alt="CodeMirror 6" src="https://img.shields.io/badge/CodeMirror-6-D30707">
  <img alt="Excalidraw" src="https://img.shields.io/badge/Excalidraw-0.18-6965DB">
  <img alt="WeasyPrint" src="https://img.shields.io/badge/PDF-WeasyPrint-2F6F9F">
  <img alt="Linux .deb" src="https://img.shields.io/badge/Linux-.deb-FCC624?logo=linux&logoColor=black">
  <img alt="macOS .dmg" src="https://img.shields.io/badge/macOS-.dmg-555555?logo=apple&logoColor=white">
  <img alt="Windows setup" src="https://img.shields.io/badge/Windows-setup-0078D4">
  <img alt="Version" src="https://img.shields.io/badge/version-0.1.0-informational">
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> ·
  <a href="#guided-tour">Tour</a> ·
  <a href="#install">Install</a> ·
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a> ·
  <a href="#performance">Performance</a> ·
  <a href="https://github.com/bogdancstrike/Noter">GitHub</a>
</p>

---

[![Noter writing a decision about itself: ADR-002 "Move the back end to Rust and Tauri" with its context and decision, a table of measured numbers before and after (cold index of 20,000 notes 15.5 s → 1.1 s, index memory 3.4 GB → 567 MB, one window 317 MB → 190 MB), review comments on the figures in the margin, and the note's pages and headings in the explorer](docs/screenshots/hero.png)](docs/screenshots/hero.png)

## Why Noter

Most note apps make you choose: a notebook for writing, a whiteboard for
sketching, a diagram tool for architecture, Microsoft Project for the
plan, and a word processor when it has to be printed. Noter puts all of
them in one document. A **note** is a tree of **pages**; a page is a
stack of **blocks**. A block can be a paragraph or a table, but also a
network diagram, a UML sequence, an Excalidraw whiteboard, or a Gantt
plan that opens in a full planner.

Every note is **one `.noter.html` file** with the document JSON embedded.
Open it in any browser to read it, print it to PDF exactly as it looks,
or open it in Noter to keep editing. Pictures and icons are inlined, so
there is never a folder of attachments to lose. Notes can also be
exchanged with **Obsidian** (Markdown vaults, wikilinks, JSON Canvas)
and **Microsoft Project** (`.mpp` in, MS Project XML out), and Word
(`.docx`, `.doc`), RTF, PDF, CSV and Excel files open as new notes.

There is no account, no cloud and no telemetry.

## Screenshots

Every picture here is taken from the real app by `bun run screenshots`
(the end-to-end harness drives Noter under a virtual X display with a demo
vault: a made-up *Payments platform* project). Select one to see it full size.

| Page editor: properties, C4 model, Mermaid | Explorer: folders › notes › pages › headings |
| --- | --- |
| [![Checkout HLD page with typed properties (type, status, owner, version, tags) and a C4 container diagram drawn from Structurizr DSL](docs/screenshots/page-hld.png)](docs/screenshots/page-hld.png) | [![The explorer tree: vault folders, the Payments platform note unfolded into its directories, pages and the open page's headings](docs/screenshots/explorer.png)](docs/screenshots/explorer.png) |
| **Knowledge graph with "Where it's mentioned"** | **Base: every ADR by status** |
| [![The knowledge graph beside an ADR page, with the Where it's mentioned panel listing each link to it](docs/screenshots/graph-mentions.png)](docs/screenshots/graph-mentions.png) | [![A Base block listing every ADR as a table grouped by status (accepted, proposed, superseded)](docs/screenshots/base-table.png)](docs/screenshots/base-table.png) |
| **Knowledge base: what links here, unlinked mentions (Link it), related pages** | **The graph with what pages say: unlinked mentions and related by content** |
| --- | --- |
| [![The foot of the Checkout HLD page: the pages linking to it, six journal entries naming it without a link, each with a Link it button, and related pages with the words they share](docs/screenshots/kb-page-foot.png)](docs/screenshots/kb-page-foot.png) | [![The vault graph with the Display panel open: Unlinked mentions and Related by content ticked, dotted and dashed lines between pages, the strength slider](docs/screenshots/kb-graph-relations.png)](docs/screenshots/kb-graph-relations.png) |
| **Split view: two pages side by side** | **Split view: a pane's own menu (maximise, swap, split, layouts, close)** |
| [![Split view: Checkout HLD in two panes side by side](docs/screenshots/split-view.png)](docs/screenshots/split-view.png) | [![Right-click on a pane's header: Maximise, Swap with, Split right, Split down, Layouts, Close pane](docs/screenshots/split-pane-menu.png)](docs/screenshots/split-pane-menu.png) |
| **Kanban board** | **Planner: Gantt chart** |
| [![Release 1.4 board with four columns, labelled cards, deadlines and subtask progress](docs/screenshots/kanban.png)](docs/screenshots/kanban.png) | [![The planner with a task sheet and Gantt chart: phases, links, progress and a milestone](docs/screenshots/planner-gantt.png)](docs/screenshots/planner-gantt.png) |
| **Diagram studio** | **Drawing page (Excalidraw)** |
| [![The diagram studio with tools on the left, a cloud architecture drawing and the inspector on the right](docs/screenshots/diagram-studio.png)](docs/screenshots/diagram-studio.png) | [![An Excalidraw drawing page: hand-drawn boxes, arrows and a sticky note sketching the checkout flow](docs/screenshots/drawing.png)](docs/screenshots/drawing.png) |
| **Command palette with plugin commands** | **Replace across notes, with a preview** |
| [![The command palette filtered to sort lines, listing commands from the text and line plugins](docs/screenshots/palette-plugins.png)](docs/screenshots/palette-plugins.png) | [![Replace across notes preview: every change grouped by note and page, each with a checkbox](docs/screenshots/replace-preview.png)](docs/screenshots/replace-preview.png) |
| **Review comments in the margin** | **Split view** |
| [![A requirements page with highlighted words and comment threads in the right margin, one resolved](docs/screenshots/comments.png)](docs/screenshots/comments.png) | [![Split view: the HLD and the LLD side by side, each pane with its own header](docs/screenshots/split-view.png)](docs/screenshots/split-view.png) |
| **Template gallery** | **Settings › Personalization** |
| [![The template gallery with categories, template cards and a live preview](docs/screenshots/template-gallery.png)](docs/screenshots/template-gallery.png) | [![Settings, Personalization: accent colour, colour schemes, fonts, text size, corners and density with a live preview](docs/screenshots/settings-personalization.png)](docs/screenshots/settings-personalization.png) |
| **Export presets with a live preview** | **Built-in documentation** |
| [![Settings, Export: a preset's theme, paper, fonts, cover and header with a live preview of the cover and a page](docs/screenshots/export-presets.png)](docs/screenshots/export-presets.png) | [![The offline documentation: chapters on the left, a chapter with sections and pictures on the right](docs/screenshots/documentation.png)](docs/screenshots/documentation.png) |

**Light and dark.** System, Light or Dark (View › Theme); the page, the
graph, boards, the studio and drawings all follow.

| Light | Dark |
| --- | --- |
| [![Overview page in the light theme](docs/screenshots/overview.png)](docs/screenshots/overview.png) | [![The same overview page in the dark theme](docs/screenshots/dark-overview.png)](docs/screenshots/dark-overview.png) |
| **Light** | **Dark** |
| [![Kanban board in the light theme](docs/screenshots/kanban.png)](docs/screenshots/kanban.png) | [![Kanban board in the dark theme](docs/screenshots/dark-kanban.png)](docs/screenshots/dark-kanban.png) |
| **Light** | **Dark** |
| [![Knowledge graph of the note in the light theme](docs/screenshots/graph-note.png)](docs/screenshots/graph-note.png) | [![Knowledge graph in the dark theme](docs/screenshots/dark-graph.png)](docs/screenshots/dark-graph.png) |
| **Light** | **Dark** |
| [![Diagram studio in the light theme](docs/screenshots/diagram-studio.png)](docs/screenshots/diagram-studio.png) | [![Diagram studio in the dark theme](docs/screenshots/dark-studio.png)](docs/screenshots/dark-studio.png) |
| **Light** | **Dark** |
| [![Excalidraw drawing in the light theme](docs/screenshots/drawing.png)](docs/screenshots/drawing.png) | [![Excalidraw drawing in the dark theme](docs/screenshots/dark-drawing.png)](docs/screenshots/dark-drawing.png) |

---

## Guided tour

Press `Shift F1` and choose **Hands-on tutorials → Open practice note** to try
the project shown here. Each click opens a fresh copy of **Harbor checkout**.
Use `Ctrl S` to keep your changes. Select any screenshot to see it full size
(these show the practice note; the in-app documentation uses the same pictures).

1. Open **Launch brief**. Tick a task, then use **Heading** at the bottom
   to add *Pilot results*. Press `Enter` and type `[[Order API` to link a page.
2. Press `Ctrl Alt \` to split the view. Choose **Order API** on the right
   and compare the retry example with the brief on the left.
3. In **Release board**, move *Test duplicate orders* to **Done**.
   Open **Launch schedule** and choose **Open planner** to see how the
   pilot depends on the build.

| Compare pages in split view | Follow the request through the diagram |
| --- | --- |
| [![Launch brief beside the Python example](docs/screenshots/split.png)](docs/screenshots/split.png) | [![Order flow in the diagram studio](docs/screenshots/studio.png)](docs/screenshots/studio.png) |
| **Explore links between pages** | **Review decisions by status** |
| [![Whole-note graph of linked pages](docs/screenshots/graph.png)](docs/screenshots/graph.png) | [![Decision log grouped by the status property](docs/screenshots/base.png)](docs/screenshots/base.png) |
| **Track work on a Kanban board** | **Inspect dependencies in the planner** |
| [![Release board with tasks in three columns](docs/screenshots/board.png)](docs/screenshots/board.png) | [![Gantt chart and task details for Build checkout](docs/screenshots/planner.png)](docs/screenshots/planner.png) |

## Install

Noter runs on Linux, macOS and Windows. It is a
[Tauri 2](https://tauri.app) app: the system's own web view shows the pages
(WebKitGTK, WKWebView or WebView2), and the whole back end (files, the
vault, search, formats, the knowledge graph) is Rust in the same process.
Each installer script builds Noter from this checkout, installs what the
build needs if it is missing, and can be run again to update:

| System | Install | Remove |
| --- | --- | --- |
| Debian, Ubuntu | `./install-linux.sh` | `./install-linux.sh --uninstall` |
| macOS 12 or newer | `./install-mac.sh` | `./install-mac.sh --uninstall` |
| Windows 10, 11 (64-bit) | `powershell -ExecutionPolicy Bypass -File install-windows.ps1` | the same with `-Uninstall`, or *Installed apps* |

Your notes and `~/Noter` (settings, the session, drafts, templates,
plugins; `%USERPROFILE%\Noter` on Windows) are kept, whichever you run.

### Linux (Debian / Ubuntu)

```bash
./install-linux.sh                     # build the .deb into build/, then sudo apt install it
./install-linux.sh --user              # no root (once the tools are there): install or update under ~/.local
./install-linux.sh --skip-build        # reinstall the last build without rebuilding (works with --user)
./install-linux.sh --uninstall         # remove it (add --user for the per-user install)
./install-linux.sh --build-only        # only build build/noter_<version>_<arch>.deb
```

The package is 28 MB (39 MB installed). It puts the app in `/opt/noter`, a
`noter` command, a menu entry, the icon and file associations
(`.noter.html`, `.mpp`, `.mpt`, `.mpx`), and replaces an earlier install (an
Electrobun-era one included).

On a fresh PC (Ubuntu 22.04, Debian 12 or newer) `install-linux.sh`
**installs what is missing** first: the compiler and the WebKitGTK 4.1
development files with `apt` (it asks for your password), then Rust (1.94.0
or newer, with [rustup](https://rustup.rs)), [Bun](https://bun.sh) (only the
build and test tool) and [uv](https://docs.astral.sh/uv/) (PDF export,
`.mpp`) in your home folder, without touching your shell's profile. What is
there already is left alone; `--no-deps` installs nothing and lists what is
missing. Details: [`packaging/linux/README.md`](packaging/linux/README.md).

### macOS

```bash
./install-mac.sh                 # build Noter.app, then install or update it in Applications
./install-mac.sh --skip-build    # reinstall the last build without rebuilding
./install-mac.sh --build-only    # only build Noter.app and the .dmg
./install-mac.sh --uninstall     # remove the app and the noter command
```

It needs no root. Missing tools are installed first: Apple's command line
tools (a system window asks), Rust, Bun and uv. The shortcuts use `Cmd`
where Linux uses `Ctrl`.

### Windows

```powershell
powershell -ExecutionPolicy Bypass -File install-windows.ps1               # build the setup program, then run it
powershell -ExecutionPolicy Bypass -File install-windows.ps1 -SkipBuild    # reinstall the last build
powershell -ExecutionPolicy Bypass -File install-windows.ps1 -BuildOnly    # only build build\Noter_<version>_x64-setup.exe
powershell -ExecutionPolicy Bypass -File install-windows.ps1 -Uninstall    # remove it
```

Noter is installed for you only, with no administrator. Missing tools are
installed first with `winget`: Visual Studio's C++ build tools (Windows asks
for permission), Rust, Bun and uv.

### On macOS and Windows

- **An installer for someone else.** The build-only commands above make a
  `.dmg` or a setup program to hand on. They are **not signed** yet, so a
  downloaded one is stopped by a warning the first time:
  [how to open them](packaging/README.md#unsigned-installers).
- **`.noter.html` files** open in the browser on a double-click, because
  both systems go by the last ending; use *Open with › Noter*, or
  **File › Open** in the app. `.mpp`, `.mpt`, `.mpx` and `.noter` open in Noter.
- **PDF export** also needs Pango, and `.mpp` needs Java:
  [what to install](packaging/README.md#pdf-export-and-mpp).

### From source

```bash
git clone https://github.com/bogdancstrike/Noter.git && cd Noter
bun install
bun run app          # build the view pages and run the app (cargo run --release in desktop/)
bun run dev          # the same, a debug build
bun test             # the window's TypeScript tests
(cd native && cargo test)   # the Rust core, incl. tests/rpc_replay (what every request must answer)
(cd desktop && cargo test)  # the Tauri shell and the noter CLI
bun run e2e          # the real-app scenarios, under Xvfb
bun run coverage     # coverage over all of src/ (docs/TESTING.md)
bun run typecheck    # tsc --noEmit
```

Optional helpers, each set up once (a built app does it itself on first use):

```bash
cd tools/pdf && uv sync      # PDF export (WeasyPrint)
cd tools/mpp && uv sync      # open .mpp and other binary plan formats (MPXJ, needs Java 11+)
scripts/install-desktop.sh   # Linux: a checkout in the app menu; .mpp and .noter.html open on double-click
```

### Plugin generator

```bash
noter generate plugin "My tools"            # installed app
bun run noter generate plugin "My tools"    # source checkout
```

Both run the app binary's own CLI (`noter-tauri --cli`); in a checkout,
after `bun run app` has built it once.

The first run opens a sample note, so there is something to look at
before there is anything to save.

---

## Features

- [One platform, not separate tools](#one-platform-not-separate-tools)
- [Writing](#writing)
- [Diagrams, sequences and whiteboards](#diagrams-sequences-and-whiteboards)
- [Organising pages](#organising-pages)
- [Templates](#templates)
- [Knowledge base (Obsidian-style)](#knowledge-base-obsidian-style)
- [Search](#search)
- [Sublime-style editing](#sublime-style-editing)
- [Plugins](#plugins)
- [Boards (Kanban)](#boards-kanban)
- [Project planning (Microsoft Project)](#project-planning-microsoft-project)
- [Printing, export and import](#printing-export-and-import)
- [Appearance and the app](#appearance-and-the-app)
- [Built-in documentation](#built-in-documentation)

### One platform, not separate tools

| 1. Pick pages (Ctrl-click): the selection bar | 2. Knowledge graph from these | 3. Find, click the dot: the page, text highlighted |
| --- | --- | --- |
| [![Four pages picked in the explorer with checkboxes, and the selection bar offering Knowledge graph from these, Export and more](docs/screenshots/flow-1-selection.png)](docs/screenshots/flow-1-selection.png) | [![The knowledge graph of the picked pages and the pages they link to](docs/screenshots/flow-2-graph.png)](docs/screenshots/flow-2-graph.png) | [![After Find and a click on a dot, the page opens beside the graph with the found word highlighted](docs/screenshots/flow-3-reveal.png)](docs/screenshots/flow-3-reveal.png) |

Everything in Noter works on the same things in the same way
([`docs/PLATFORM.md`](docs/PLATFORM.md)): pick some files or pages
anywhere — the sidebar, the graph, search results, a board — and the
same actions are there (graph them, export, move, delete…), in the
right-click menu, the selection bar and the command palette. Opening
anything takes you to the exact place, with the text highlighted.

- **Select several** pages or directories: `Ctrl`-click, `Shift`-click,
  `Ctrl A`, or the **Select** button (checkboxes). A bar at the foot of
  the sidebar offers **Create a graph from them**, **Export…**, **Move
  to…**, **Delete…** and more; right-click shows the same.
- **Graph pages**: "+" › **Graph**, or **Create a graph from them** on a
  selection — a page holding a picture of those pages and their links
  (links, tags, tree by tags, tree by directories) that prints and
  exports too.
- **Explorer.** Expand a note to see its pages and headings. Select a
  heading to jump there, or use the filter to narrow the tree.
- **Cards, tasks, shapes and drawing elements** work like pages:
  - `Ctrl`-click or `Shift`-click a card, a base row or a search result
    to add it to the selection; pick several tasks in the planner, shapes
    in a diagram or elements in a drawing and they join it too. The bar says what is picked ("2 cards, 1 page").
  - Right-click any of them for the same menu, in the same order
    everywhere: **Open**, **Open to the side**, **Open linked page**,
    **Show in graph**, **Copy link**, then what the feature adds, then
    **Delete** last. In a drawing: menu › **Actions for the selection…**
  - Revealing a task opens the planner at that task; a shape opens the
    diagram with it picked; an element opens the drawing at it.
  - **Export the card…** (or task) writes it as a page of its own —
    Markdown first — with the page it links to under it.
  - **Export the shapes…** (or drawing elements) writes a picture of
    just the picked ones — SVG or PNG — with a Markdown file beside it
    listing their labels and links.
  - **Apply template…** on one or many pages adds a template's content
    at the end (or the start) and merges in its properties; one
    `Ctrl Z` takes it back.
  - Right-click a hover preview (`Ctrl` over a link) or a template in
    the gallery for the same menu.
- **Go to anything** from the command palette (`Ctrl Shift P`):
  - **Go to a card, task or shape…**
  - **Go to a board, plan or drawing…**
- **One index.**
  - **Find in notes** (`Ctrl Shift F`) also finds review comments and
    card descriptions. Opening a comment hit shows its thread, and
    **Replace** edits comments too (with the same preview and undo).
  - A `[[link]]` in a card, a task, a shape, a drawing or a comment
    counts as a link in the graph and in backlinks — and so does an
    **@Page title** typed in a card title, a task name or a label.
    Renaming the page rewrites those too (with the count and one undo).
  - A page's **Linked from** list shows the cards, tasks and shapes that
    link to it, and links from other notes in the vault.
  - The graph's **Display › Boards and plans** draws each board, plan,
    diagram and drawing as a ◆ joined to the pages its items link to.
  - **Export…**, **Show in graph** and **Copy link** work on pages of
    any note, open or not (a link to another note's page reads
    `[[Note#Page]]`).

### Writing

Use the buttons at the foot of a page to add text, a heading, a to-do,
a table, code or a diagram, or type `/` on an empty line. Nothing shows
beside a line. Right-click a block (or press the Menu key or `Shift F10`)
for its menu, and move it with `Alt Shift ↑ ↓`.

| A table with its grips and toolbar | Code with highlighting (SQL) |
| --- | --- |
| [![A test-case table with a cell focused: row and column grips and the table toolbar](docs/screenshots/table-toolbar.png)](docs/screenshots/table-toolbar.png) | [![A SQL code block with syntax highlighting and a Mermaid sequence diagram below it](docs/screenshots/code-block.png)](docs/screenshots/code-block.png) |
| **"+ Add a block" (or "/"): the block picker with a preview** | **… and the table it inserts** |
| [![The block picker filtered to "tab", with a live preview of a table beside the menu](docs/screenshots/block-picker.png)](docs/screenshots/block-picker.png) | [![The new empty table inserted on the page, ready to type in](docs/screenshots/block-table.png)](docs/screenshots/block-table.png) |


| Block | What it is |
| --- | --- |
| **Text** | A paragraph: bold, italic, underline, strike, inline code, links, nine text colours, highlighter washes and coloured **tags** (for a status, a version, a hostname). |
| **Headings** | Three levels. They make the page outline in the sidebar and the contents of a printed file. |
| **Lists** | Bullets, numbers, to-dos with ticks, or plain indented lines; four levels with `Tab` / `Shift Tab`. |
| **Table** | Rows and columns with grips to pick, drag, copy and paste whole rows or columns; four styles (grid, records, definitions, rows). Spreadsheet cells paste in cell by cell. |
| **Quote** | A pull quote with an attribution. |
| **Code** | A CodeMirror 6 editor with highlighting for **35 languages** (Bash, Python, Java, Dockerfile, Go, Rust, SQL, YAML …, plus ~30 more from a plugin), Sublime multi-cursor keys, and the same colours in the saved file and PDF. |
| **Diagram** | A drawing that opens in a full studio. See below. |
| **Sequence diagram** | A UML sequence: lifelines, messages, notes, dividers and nested fragments, laid out automatically. |
| **Timeline** | A simple Gantt strip: named columns, a bar per row, a "you are here" marker; bars drag and stretch. |
| **Project plan** | A full Microsoft Project-style schedule. See [Project planning](#project-planning-microsoft-project). |
| **Canvas** | An Excalidraw whiteboard inside the page. |
| **Image** | Dropped, pasted or chosen; the bytes are stored in the note. Width, alignment, frame, rounded corners, alt text, caption. |
| **Embed** | Another page, or one block of it, shown live in place. |
| **Base** | A database view over pages and their properties. |
| **Cover**, **Contents**, **Divider** | A full-bleed title page, a contents list (gathered or hand-written, page numbers filled in by the printer), a rule. |

- **Block picker.** Type `/` on an empty line or click **+ Add a block**.
  Blocks are grouped (Text, Lists and tables, Visuals, Planning, Linking,
  Layout), filter as you type (Markdown triggers such as `#`, `-`, `[]`,
  ```` ``` ````, `>`, `---` and `![[` match too), and the hovered entry is
  previewed beside the menu.
- **Right-click menus everywhere.** On words: cut, copy, paste, format,
  *Link to a page…*, *Link to a web address…*, and *Search every note for
  "…"*. On a block: insert below, copy, duplicate, delete and more. On a
  page, a sidebar row, or a tab: rename, duplicate, move, export, import,
  close the others.
- **Write anywhere.** Click any blank space on the page (above the
  first block, between two, beside one, below the last) and the caret
  lands there, on a new line where there was none. Enter splits a line,
  Backspace at its start joins it to the one above, and the arrow keys
  cross from block to block (into and out of code blocks and lists).
- **Select anything by dragging.** Drag across blocks to pick them, drag
  from one list item to another to pick those items, or drag on the
  page's blank margin to draw a box that picks every block it crosses.
  Then `Ctrl C`, `Ctrl X` or `Delete` act on the whole pick; `Esc` clears it.
- **Pick, move and delete blocks from the keyboard.** `Esc` picks the
  block you are in; `Alt Shift ↑ ↓` moves it, `Delete` removes it,
  `Enter` goes back to writing. `Ctrl Shift Backspace` deletes the block
  you are typing in.
- **Markdown reads like it shows on GitHub.** A `.md` file (a README
  too) opens with its HTML blocks read (a centred logo, a title, badges,
  links), hard-wrapped paragraphs joined, and tables of screenshots as
  captioned pictures.
- **Links open in the browser.** Right-click a link (or selected words
  that are an address, like `example.com`) › **Open in browser**, or
  **Copy the address**.
- **Blocks move between notes.** Copy, cut, paste and duplicate whole
  blocks or runs of blocks (`Ctrl C X V D`), even into a note in another
  tab, with the keys or the block's right-click menu.
  Rows, list items, blocks and pages convert into each other where they
  land. Every drop or paste is one undo step.
- **Clean paste.** Anything pasted is reduced to the same small set of
  tags the editor writes, so a note never carries markup it cannot show.
- **Markdown as you type.** At the start of a line, `#`, `##`, `###`
  then a space make a heading (in a heading, they change its level);
  `-`, `*`, `+` a bulleted list, `1.` or `1)` a numbered one, `[ ]` or
  `[x]` a to-do, `>` a quote. Press Enter on a line that is
  ```` ``` ```` or ```` ```lang ```` for a code block, `---` for a
  divider, `| a | b |` for a table with that header. While writing,
  `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`, `==highlight==`
  and `[text](https://…)` format themselves as the closing marker is
  typed. `Ctrl Z` right after gives the typed characters back;
  Backspace at the start of a heading, quote or list item makes it
  text again.
- **Markdown paste.** Plain text with Markdown in it (headings, lists,
  fences, tables, rules) comes in as real blocks; a single line keeps
  its inline formatting. `Ctrl Shift V` pastes the literal text.
| Mermaid flowchart and the cloud diagram | The LLD: code, a sequence diagram, state machine |
| --- | --- |
| [![A Mermaid flowchart code block drawn under its source, and a diagram block of a cloud region below](docs/screenshots/diagrams-as-code.png)](docs/screenshots/diagrams-as-code.png) | [![The Checkout LLD page with TypeScript code and a sequence diagram](docs/screenshots/page-lld.png)](docs/screenshots/page-lld.png) |

- **Mermaid.** A code block in the `mermaid` language draws its diagram
  live under the source (in the app's light or dark theme), shows syntax
  errors quietly while keeping the last good drawing, can hide its
  source, and prints and saves as the picture.
- **PlantUML.** A code block in the `plantuml` (`puml`, `uml`) language
  draws the same way, with the official `plantuml.jar` run by Java **on
  this computer**: diagrams are never sent to a server. The jar (pinned,
  checksum-verified, about 28 MB) is downloaded once from PlantUML's
  GitHub release into `~/.cache/noter/tools` the first time a PlantUML
  block is shown; it runs sandboxed (no `!include` of URLs or files; the
  bundled standard library, `!include <C4/C4_Container>`, works). Needs
  Java 11+ (`default-jre`); Graphviz is used if installed.
- **C4 models (Structurizr DSL).** A code block in the `structurizr`
  (`c4`) language holds a model (`workspace`, `model`, `person`,
  `softwareSystem`, `container`, `component`, `a -> b "Uses" "HTTPS"`)
  and its views (`systemLandscape`, `systemContext`, `container`,
  `component`, with `include *` and `autoLayout`); each view is drawn
  as a Mermaid C4 diagram, so HLD and LLD diagrams stay text that
  diffs well. Both are in the block picker with a starter example.

### Review and comments

Comment on a BRD or a design the way you would in Word, then share the
file (or commit it to git) for others to answer.

[![A requirements page with highlighted words and comment threads in the right margin: replies, Resolve, and a resolved thread folded away](docs/screenshots/comments.png)](docs/screenshots/comments.png)

- **Add a comment:** select some words, right-click › **Add comment**,
  press `Ctrl Alt M`, or use the speech-bubble button on the format
  toolbar. A card opens in the **comments margin** on the right of the
  page; type and press `Ctrl Enter` (`Esc` cancels; an empty card is
  dropped when you leave it).
- **The margin:** each thread is a card beside its words (cards stack
  without overlapping); the words get a soft highlight, and hovering or
  focusing a card draws a thin line to them. Clicking highlighted words
  brings their card forward; clicking a card scrolls to the words and
  flashes them. In a narrow window the margin is a slide-over panel,
  opened from **Comments (n)** in the page header.
- **On a card:** Reply, Resolve ✓, and a **…** menu per comment (Edit,
  Delete, Copy link). Resolved threads fold into **Resolved (n)** at the
  foot of the margin and lose their highlight; Reopen brings one back.
- **Keyboard:** `Ctrl Alt ↓` / `↑` step through the comments, `F6` moves
  between the page and the margin. View › Comments and the palette's
  **Comments** group (Add, Next/Previous, Show resolved, Resolve all on
  this page, Go to a comment…, Export or copy as Markdown) do the rest.
- **Robust anchors:** the anchor is a span in the text, so it moves with
  the words as you edit around them. If its words are deleted the thread
  is kept, marked "text removed", at the top of the margin; if they come
  back (undo, a Markdown round trip) it re-attaches by its quoted words.
- **In files:** threads are saved with the page (stable ids, sorted by
  position, one JSON object per thread, so git merges stay readable).
  Markdown export writes them as one `<!-- comments … -->` block at the
  end of each page, invisible when rendered and read back on import.
  The saved `.noter.html` draws anchors as plain text; Settings › General
  › **Include comments when printing** numbers them in the PDF with the
  notes at the foot of each page. Comments are signed with **Your name**
  (Settings › General; your OS user name by default), which never leaves
  your files.

### Diagrams, sequences and whiteboards

| Diagram studio | Right-click a shape |
| --- | --- |
| [![The diagram studio: tool palette, a cloud architecture drawing with zones, nodes and labelled links, and the inspector](docs/screenshots/diagram-studio.png)](docs/screenshots/diagram-studio.png) | [![The right-click menu of a shape in the studio: edit, duplicate, arrange, lock, delete](docs/screenshots/studio-menu.png)](docs/screenshots/studio-menu.png) |

**Diagram studio** (open a diagram block with a double-click):

- **Elements**: nodes in 21 shapes (including BPMN events, gateways and
  subprocesses), captions, zones (regions, subnets, swimlanes, pools),
  ERD entities with typed fields and keys, equipment **racks** with
  devices per rack unit, legends, and links that are straight, right-angled,
  curved or WAN-zigzag, with five dash patterns, thirteen line ends
  (crow's feet included), midpoints and labels.
- **1,538 inlined icons** in eleven sets: Cisco (classic, products and
  stencil artwork), Security & ADC, Network 3D, generic network, Lucide,
  Material, AWS, cloud platforms and brands. Device icons take a status
  colour (normal, minor, major, critical, admin down …).
- **Networks the Packet Tracer way**: a cable rail (console, copper
  straight and cross-over, fibre, serial DCE/DTE, coax …), automatic port
  names, link lights, markers, link presets (Ethernet, trunk, fibre, VPN,
  10G SFP+, 32Gb SAN …) and firewall zones with security levels.
- **Layout and alignment**: Flow, Tree, Grid and Circle arrangements,
  snapping to grid and to other elements with guides, grouping, z-order,
  auto height.
- **Starters** under Insert: network diagram, campus topology, business
  flow, cloud architecture, entity relationships, BPMN process.

**Sequence diagrams**: participants and UML stereotypes (actor, boundary,
control, entity, database), calls, signals, replies, create and destroy,
activation bars, notes, dividers, and nested `alt / opt / loop / par /
break / critical` fragments. Edited from a panel, drawn automatically.

| Drawing page | … in the dark theme |
| --- | --- |
| [![An Excalidraw drawing page in the light theme: hand-drawn boxes, arrows and a dashed sticky note](docs/screenshots/drawing.png)](docs/screenshots/drawing.png) | [![The same drawing in the dark theme](docs/screenshots/dark-drawing.png)](docs/screenshots/dark-drawing.png) |

**Canvas** (Excalidraw, embedded rather than re-implemented) — *in
progress*: a canvas page (from the **+** menu) or a canvas block. Hand-drawn
style, shapes, bound and elbow arrows, free draw, Mermaid-to-Excalidraw,
charts from pasted spreadsheet data, images (paste with `Ctrl V`),
libraries, light/dark following the app, and export to PNG, SVG, HTML or
PDF. Saved notes and exports include each canvas as an SVG picture.
See [`docs/CANVAS.md`](docs/CANVAS.md).

### Organising pages

| The explorer | "+" asks what to add |
| --- | --- |
| [![The explorer: vault folders, notes, directories with kinds (Project, Module, Folder), pages and headings](docs/screenshots/explorer.png)](docs/screenshots/explorer.png) | [![The + menu: page, diagram, graph, directory, drawing, project plan, daily note and templates](docs/screenshots/new-page-menu.png)](docs/screenshots/new-page-menu.png) |
| **Split view** | **View › Split view…: the tiling picker** |
| [![Split view: Checkout HLD and Checkout LLD side by side](docs/screenshots/split-view.png)](docs/screenshots/split-view.png) | [![The tiling picker at the top of the window: two columns, two rows, one and two, a grid of four, three columns](docs/screenshots/split-picker.png)](docs/screenshots/split-picker.png) |

- **Page tree** in the sidebar: pages nest inside pages, to any depth.
  Fold and unfold, drag and drop *before*, *after* or *inside*, move with
  the keyboard, filter by title, and follow a breadcrumb above the page.
- **Directories with kinds you name**: when you create a directory you
  say what it is (*Project*, *Module*, *Epic*, *Client* …), so a note
  reads `Project › Module › Page`. The kind shows as a chip in the tree
  and the breadcrumb.
- **"+" asks what to add**: a **Page** (Blank, or from a template), a
  **Directory**, a **Canvas**, a **Project plan** or a **Daily note**.
  `Ctrl Alt N` opens the same menu, which says where the new page goes
  (*New in “Payments”*: inside the open directory, else beside the open
  page).
- **Top-level directories and folders in one click, named in place**:
  the note's own row has **New page** and **New directory at the top
  level**; the vault's heading has **New note file** and **New folder**
  at the vault's top; a folder's row has **+** for one inside it. The new
  row appears open with its name selected: type it, Enter. The palette
  has *New directory at the top level* and *New folder at the top of the
  vault* too.
- **Moving made simple** — pages, directories, files and folders alike:
  drag onto a directory or folder to put it inside (a shut one opens
  while held); drop a page on its **note's row** for the note's top
  level, a file on the **vault's heading** for the vault's top; **Move
  to…** in the menu lists every destination (the top level first) to
  search; `Ctrl X` then `Ctrl V` on the row where it goes. A note moves
  into a folder by its row in the vault or under Open notes, or by its
  page when it has just one (a page of several stays in its note, and the
  folder says so). Picked rows
  move together; `Esc` calls a drag off; where something can't go (a
  folder into itself) the row turns red and says why. File moves are
  real moves on disk: links are offered an update, open notes follow
  their file, a name already taken is never written over (**Keep both**
  makes "Name 2"), and the toast has **Undo** (`Ctrl Z` on a file row).
  Page moves are one undo step of the note.
- **Pages across parents and notes**: drop a page near the bottom of an
  open directory and it goes in *first*; drop it on another open note's
  row and it moves to the end of that note (`Ctrl`: a copy; **Move to…**
  lists the open notes too). `Alt Shift ↑ ↓` steps out of the parent at
  the first or last sub-page, so the keys reach any place; `Insert` makes
  a page right after the focused row (`Shift Insert`: inside it), named
  in place. The explorer scrolls while a drag is held near its edge.
- **Tabs**: several notes open at once; `Ctrl Tab` and `Ctrl 1…9` switch.
- **Split view**: two pages side by side, or the same page twice — write
  the LLD while reading the HLD. Drag a page from the tree, a tab, or a
  pane's header over the document: an orange box shows where it lands
  (the left, right, top or bottom half of the pane under the pointer, or
  the centre to show it there instead; hold `Shift` to drop a page's
  blocks between blocks as before). While dragging, a layout picker
  slides in at the top (two columns, two rows, one and two, a grid of
  four, three columns): drop on one of its zones to tile. **View › Split
  view…** opens the same picker to click. The pane you work in has the
  editor, and the sidebar follows it; the others show their page
  read-only and keep up as you type, and a click makes one active. Each
  pane has a header with its menu (maximise, swap, split, close); drag a
  divider to resize, double-click it for half and half, or focus it and
  use the arrow keys. `Ctrl Alt \` splits the page to the right,
  `Ctrl Alt W` closes the pane, `Ctrl Alt ←`/`→` moves between panes. The
  layout comes back with the session.
- A page outline (headings and drawings) under the open page — click a
  heading to jump to it (it flashes); a button in the sidebar header
  shows or hides the outline.
- **Drag and drop with a preview** ([picture](docs/screenshots/drag-preview.png)): an accent line glides to where the
  page will land, and
  **the rows move apart to show the page itself in its new place**, at the
  depth it will take, with the directory it goes into lit. Files and folders
  do the same: they show where they will be listed in the folder under the
  pointer. Dropping **into** a page
  outlines it, and holding over a folded directory opens it. A place a
  page cannot go (into itself) shows red: *Can't go here*.
- **Rename** by double-click or `F2`; **delete always asks first**,
  naming what goes and what is inside it (and `Ctrl Z` brings it back).
- **Resize the sidebar** by dragging its edge (remembered; double-click
  resets). Hidden (`Ctrl \`), it leaves a slim bar to bring it back.
- **Right-click everywhere**: on a page, a directory, empty space in the
  sidebar, a tab, selected text, a table cell, a graph node.
- **Tabs**: right-click for Save, Copy the path, Reveal, Close, Close the
  others, Close the ones to the right and **Close all** — each unsaved
  note asks *Save / Don't save / Cancel*, like Sublime.

### Templates

| The gallery | Architecture decision record |
| --- | --- |
| [![The template gallery: search, categories, template cards and a preview](docs/screenshots/template-gallery.png)](docs/screenshots/template-gallery.png) | [![The gallery with the ADR template selected and its preview](docs/screenshots/template-adr.png)](docs/screenshots/template-adr.png) |
| **Low-level design (LLD)** | **Test case** |
| [![The gallery with the LLD template selected and its preview](docs/screenshots/template-lld.png)](docs/screenshots/template-lld.png) | [![The gallery with the Test case template selected and its preview](docs/screenshots/template-test-case.png)](docs/screenshots/template-test-case.png) |

Settings › Templates customises them:

[![Settings, Templates: built-in and custom templates, In gallery switches, and the defaults for new notes and pages](docs/screenshots/settings-templates.png)](docs/screenshots/settings-templates.png)

- **25 built-in templates** in a gallery with search, categories and a
  live preview (**File › New note from a template**, `Ctrl Shift T`):
  - *Architecture and engineering*: Architecture decision record (MADR),
    Decision log (an ADR index as a Base, grouped by status), High-level
    design (HLD), Low-level design (LLD), arc42, API specification, Threat
    model (STRIDE), Business requirements (BRD), Definition of Done /
    Ready, Test plan, Test case, Runbook, Release notes, Design doc / RFC,
    Incident postmortem, Bug report.
  - *Meetings*: Meeting notes, 1:1, Retrospective.
  - *Planning*: Project brief, Project workspace.
  - *Personal*: Daily note, Weekly review, Reading notes; and a Blank note.
- **Pre-filled with typed properties** (status, owner, date …), so Bases
  can index them.
- **New page from a template**: Blank is the default; any template can
  fill a single page.
- **Your own templates**: **File › Save as a template…**; `{{date}}`-style
  placeholders are filled in when a note is made from one.
- **Settings › Templates**: customise a built-in (as an editable copy),
  reset it, hide it, add page templates, and choose the default template
  for new notes and new pages.

### Knowledge base (Obsidian-style)

| Typed properties | A Base: the ADR log grouped by status |
| --- | --- |
| [![Typed page properties under the title: type, status, owner, version and tags](docs/screenshots/page-hld.png)](docs/screenshots/page-hld.png) | [![A Base block listing every ADR as a table grouped by status (accepted, proposed, superseded)](docs/screenshots/base-table.png)](docs/screenshots/base-table.png) |
| **The same Base as a board** | **An embed, live from another page** |
| [![The Base shown as a board, a column per status, the pages as cards](docs/screenshots/base-board.png)](docs/screenshots/base-board.png) | [![A table embedded live from the HLD on the Checkout page](docs/screenshots/embed.png)](docs/screenshots/embed.png) |
| **@ mention picker** | **View › Database: the decisions of every note** |
| [![Typing @Pri offers matching pages, with Create page at the end](docs/screenshots/mention-picker.png)](docs/screenshots/mention-picker.png) | [![The Database view over the document: the ADRs of the vault as a table with their note, status, date and deciders](docs/screenshots/vault-database.png)](docs/screenshots/vault-database.png) |
| **Backlinks, from this note and others** | **Graph of the whole vault** |
| [![Linked from: places in this note and in other notes of the vault that link to the page](docs/screenshots/backlinks.png)](docs/screenshots/backlinks.png) | [![The knowledge graph scoped to the whole vault: notes, pages, people and tags](docs/screenshots/graph-vault.png)](docs/screenshots/graph-vault.png) |

- **Local-first files**: notes are plain files wherever you save them;
  the sidebar's **explorer** is one tree of the vault folder (`~/Noter` by
  default, or any Obsidian vault) with the open note unfolding into its
  pages; new note, new folder, refresh and reveal in file manager.
- **Markdown in and out**: open a `.md` file or a whole **Obsidian vault**
  (folders become directories, front matter becomes properties, `[[links]]`
  resolve, pictures are pulled in); export a note as a vault folder or one
  Markdown file; export or import any branch of the page tree.
- **Word, PDF and spreadsheets in**: **File › Open** or a drop opens a
  `.docx`, `.doc`, `.rtf`, `.pdf`, `.csv`, `.xlsx` or `.xlsm` as a new
  note: headings, formatting, links, lists, tables and pictures from Word
  and RTF, the text of each PDF page, a table per sheet (a sheet that is a
  task list still opens as a plan). Old `.doc` needs LibreOffice or
  `catdoc`; `pdftotext` is used for PDFs when installed, a built-in reader
  otherwise.
- **Links between pages**: type `[[` for a page picker or `@` for a
  mention (both end in **Create page “…”** when nothing matches), or use
  *Link to a page…* from the text menu; every page lists its
  **backlinks** (also from other notes in the vault) and **unlinked
  mentions**, with **Link it** to turn a mention into a link.
- **What pages say, not only their links** (as Obsidian's unlinked
  mentions and "related notes"):
  - **Unlinked mentions** from the whole vault: a page whose text names
    this page's title (whole words, any case) without linking it is
    listed at the page's foot with **Link it**; for another note it opens
    that note at the mention and makes a `[[Note#Page]]` link.
  - **Related pages**, best first, each with the words it shares
    ("Shares: compost, mulch, greenhouse"): pages whose most telling
    words are alike. Each page keeps its 20 key terms (TF-IDF: frequent
    on the page, rare in the vault; words of 3 to 40 letters; common
    words of English, Romanian, French, German, Spanish, Italian,
    Portuguese and Dutch left out); two pages are related when their
    key-term vectors' cosine is at least 0.1 and they share at least two
    terms, up to 8 a page, pages already linked left out. Candidates come
    from an inverted index of key terms, never every pair.
  - The same in Rust (over the text the search store already holds, only
    changed notes counted again) and in TypeScript, the same to the bit:
    the logarithm is plain arithmetic and scores are integers.
- **Hover preview**: hold `Ctrl` (`Cmd`) over a `[[link]]`, an
  `@mention` or a backlink to see the page's title, where it sits and
  its first blocks in a popover, with **Open** and **Open to the side**
  (the next pane, or a new one). A link to another note in the vault
  shows that note's first blocks, or the page it names, without opening
  it. `Esc`, moving away or
  letting go of `Ctrl` closes it.
- **Embeds**: a whole page or a single block shown live elsewhere
  (*Copy link to block*, *Embed this block on another page…*), loop-safe.
- **Typed properties** under the page title: text, number, date, list and
  checkbox; rename, retype and remove.
- **Bases**: a block that queries pages by their properties, as a
  **table**, **cards** or a **board**, with filters, multi-key sorts,
  group-by, search, chosen columns and in-place editing. A base looks
  at a branch, the note, or **every page of the vault**.
- **View › Database**: the pages of every note as one table or board,
  one click away: every page, decisions, by status, and any you make
  yourself, each in the View menu and kept as you left it.
- **Graph view** (Obsidian-style knowledge graph): the whole note
  (`Ctrl G`) or the pages around one page (`Ctrl Shift G`, or **Open local
  graph** in a page's menu; depth 1–5).
  - Live physics on a canvas, smooth at 1,000 pages: drag a dot and its
    neighbours follow; pan, zoom toward the cursor, pinch.
  - **Forces** sliders (centre, repel, link force, link distance), dots
    sized by their links, line thickness, arrows, labels that fade in as
    you zoom.
  - Colour **groups** (`tag:#x`, `path:Project/Module`, `title:…`).
  - **Tags as nodes**, and two kinds of lines from what pages say:
    **Unlinked mentions** (dotted) and **Related by content** (faint long
    dashes, with a **Related strength** slider from 0.1 to 0.9), both in
    Display › Filters, off until ticked.
  - **Scope**: this note, the whole **vault**, or the notes and pages you
    chose (**Knowledge graph from these** on a selection), with a Reach of
    0–3 links around them.
  - **Find** matches titles and page text; the rest dims, Enter steps
    through the matches.
  - Hover lights up a page's neighbours. Click shows the page beside the
    graph with the Find term highlighted, and a **Where it's mentioned**
    panel lists every place that links to or mentions it; double-click
    shows its local graph, Shift-click picks several. Right-click for
    Open, Pin, Hide, Copy link, Reveal in sidebar and every shared action.
  - **Animate** shows the pages appearing in order.
  - Full keyboard use (arrow keys go from dot to dot), and a list view.
- **JSON Canvas**: import `.canvas` files as diagrams, export a diagram as
  `.canvas`.
- **Daily notes**: today's page under a *Journal* directory (`Ctrl Alt D`,
  File menu or **+**). Typing `@` also offers dates: Today, Tomorrow,
  Yesterday or **Pick a date…**.

Details: [`docs/VAULT.md`](docs/VAULT.md),
[`docs/BASES-EMBEDS-GRAPH.md`](docs/BASES-EMBEDS-GRAPH.md).

### Search

| Ctrl Shift F: Find in notes | Ctrl Shift H: the replacement | … and the preview of every change |
| --- | --- | --- |
| [![Find in notes: results grouped by note and page, with scopes and file masks](docs/screenshots/find-in-notes.png)](docs/screenshots/find-in-notes.png) | [![Replace across notes: the search and its replacement, with the count of matches](docs/screenshots/replace.png)](docs/screenshots/replace.png) | [![The replace preview: every change with a checkbox, grouped by note and page, before anything is written](docs/screenshots/replace-preview.png)](docs/screenshots/replace-preview.png) |

- **Find bar** (`Ctrl F`, `Ctrl H` with replace, `F3` / `Shift F3`): every
  match on the page highlighted, match case / whole word / regex
  (`Alt C W X`), replace one or all as a single undo step without
  breaking formatting; regex replacements accept `$1`, `$<name>`, `$&`.
- **Find in notes** (`Ctrl Shift F`): scopes **Everywhere** (default:
  open notes, everything under `~/Noter` and the recent list), *Open
  notes*, *This note*, *This project*, *This module*, *This page*.
  Regex, case and whole word; **include/exclude file masks**
  (`*.noter.html, -*/archive/*`); results grouped by note and page,
  clickable, with replace across open notes.
- **Indexed**: an inverted word index per note, rebuilt only when a note
  changes (open notes in the view, files on disk in the Rust back end, keyed
  by modification time).

- **Replace across notes** (`Ctrl Shift H`): a Sublime-style preview of
  every change, grouped by note › page, with a box per change, page and
  note; apply changes open notes (one undo step each) and saved files
  (checked, written atomically, backed up), then "Replaced 42 in 7 notes ·
  Undo". Regex with `$1`/`$<name>`, preserve case, link targets left alone
  unless asked. Scopes add *This directory*, a *Folder*, and *Find / Replace
  in these…* from the explorer.
- **Link-safe rename**: renaming a page, or renaming or moving a vault
  file, counts the links that point to it and offers to update them.

Details: [`docs/SEARCH.md`](docs/SEARCH.md).

### Sublime-style editing

| Edit a code block | Find commands with `Ctrl Shift P` |
| --- | --- |
| [![Python code and test cases in Order API](docs/screenshots/code.png)](docs/screenshots/code.png) | [![Highlight commands with language names and file extensions](docs/screenshots/palette.png)](docs/screenshots/palette.png) |

Try searching for `highlight python`. The palette gives command names
priority and hides hints in narrow windows.

| The palette, before typing | "Highlight as …" a language |
| --- | --- |
| [![The command palette before typing: recent commands first, then every command by group with its keys](docs/screenshots/command-palette.png)](docs/screenshots/command-palette.png) | [![The palette filtered to highlight as, listing languages to highlight the selection or code block as](docs/screenshots/palette-highlight.png)](docs/screenshots/palette-highlight.png) |


- **Command palette** (`Ctrl Shift P`): fuzzy search over every menu
  command and every plugin command; recent commands first. Type a block's
  name (*table*, *list*, *code*, *diagram*…) to **insert it at the
  caret**, or *new page*, *new drawing*, *new graph*… to create one.
  **Highlight as** a language works on the selection, the code block, or
  every code block on the page. `Ctrl P` goes to a page, `Ctrl R` to a
  heading, `Ctrl Alt P` to a file (also **View › Go to**).
- **Multiple cursors** in code blocks: `Ctrl D` next occurrence, `Alt F3`
  all occurrences, `Ctrl Shift L` split into lines, `Ctrl` click,
  `Alt` drag column selection, plus line moves, duplicate, comment and
  indent keys. See [`docs/CODE-BLOCKS.md`](docs/CODE-BLOCKS.md).
- **Sublime's Edit menu.** **Edit** has Sublime Text's entries: Undo
  Selection, Copy as HTML, Paste and Indent, and the Line, Comment,
  Text, Tag, Mark, Code Folding, Convert Case and Wrap menus, Show
  Completions, Sort Lines (`F9`, case-sensitive `Ctrl F9`), Permute
  Lines (Reverse, Unique, Shuffle) and Permute Selections. In a code
  block every entry works, with Sublime's keys (`Ctrl K Ctrl U` upper
  case, `Ctrl K Ctrl L` lower case, `Ctrl J` join lines, `Ctrl T`
  transpose, `Alt .` close tag, `Ctrl K Ctrl Space` set mark, `Alt Q`
  wrap…). In ordinary text, case, sorting, permuting and wrapping work
  on the selection.
- **Hot exit**: unsaved work is kept as drafts and restored at the next
  start; `Ctrl S` still writes the file. On by default, switchable in
  Settings.
- **Files changed by another program** (a `git pull`, a sync tool, another
  editor): an open note with nothing unsaved shows the new version, and Undo
  brings the old one back. A note with unsaved changes is left alone, and
  `Ctrl S` asks before it writes over the other version: save yours as a
  copy, see what changed, or save over it.

### Plugins

| Plugin commands in the palette | Settings › Plugins |
| --- | --- |
| [![The palette filtered to sort lines: commands of the line-tools and text-tools plugins](docs/screenshots/palette-plugins.png)](docs/screenshots/palette-plugins.png) | [![Settings, Plugins: every plugin with its description, what it adds, core features marked, an on/off switch, and a filter](docs/screenshots/settings-plugins.png)](docs/screenshots/settings-plugins.png) |
| **A plugin's block: a Callout (and a to-do list) on a page** | **A plugin's view: View › Tasks** |
| [![A page with a to-do list and a Warning callout titled Freeze on Thursday, drawn by the callout plugin](docs/screenshots/plugin-block.png)](docs/screenshots/plugin-block.png) | [![The Tasks view over the document: the cards with a deadline first, then the to-dos of every note, with All notes and This note, Open, Done and All, and a line to add a task](docs/screenshots/plugin-view.png)](docs/screenshots/plugin-view.png) |
| **A plugin's own section of Settings (and its status-bar item)** | |
| [![Settings, Writing goal under Plugin settings: a switch, a number and a choice drawn from the plugin's fields; the goal in the status bar](docs/screenshots/settings-plugin-section.png)](docs/screenshots/settings-plugin-section.png) | |

- A **plugin API that reaches every part of the app**: palette commands
  with real key bindings, **blocks of their own** in a page (in the `/`
  picker, saved in the note, kept as a placeholder when the plugin is
  off), entries and **whole menus in the menu bar**, right-click entries
  (text, block, page, tab, split pane), **views** that open over the
  document or become a page (tabs, split view), a **section of Settings**
  drawn from a few fields, **status-bar items**, **sidebar panels**,
  events, save/open transforms and CSS, **file types** (a format a plugin
  opens, saves back to and exports: Word, CSV and PDF are plugins),
  **modes** (an editor over the whole window: the project planner is a
  plugin), side exports and note formats, shortcut-sheet groups; plus
  code-block languages, note
  templates, page-header labels, actions over picked pages, and the
  selection, the note (one undo step), the vault and dialogs to work
  with. Noter's own blocks, menus and status counts go through the same
  registries, so what a plugin adds looks exactly like them.
- **48 built-in plugins**, inspired by Sublime Text packages and
  Obsidian community plugins. Each is one group in the palette (type its
  name) and one switch in **Settings › Plugins**; text commands work on
  the selection, else the block, else the last code block, as one undo
  step:

  | Plugin | What it adds |
  | --- | --- |
  | `syntax-highlighting` | Set or detect a code block's language; ~30 extra languages (Haskell, Erlang, Julia, LaTeX, VHDL …) |
  | `text-tools` | Sort, unique, reverse, trim; UPPER / lower / Title / camelCase / snake_case / kebab-case, slugify |
  | `insert` | Date, time, ISO and Unix timestamps, UUID, lorem ipsum |
  | `csv` | **.csv/.tsv file type**: open as a table (delimiter, quotes, BOM, header detected), save back; copy or save a table or base as CSV/TSV/Markdown; CSV to table; SQL `INSERT` |
  | `word` | **.docx file type**: open (with footnotes and review comments), save back as .docx, export a page, the note or the selection (comments, replies and which are resolved as Word's own, callouts, preset header and footer); opens .doc/.rtf |
  | `pdf` | **.pdf file type**: open (headings by type size, paragraphs over page breaks, running heads dropped), export page/note/selection/each page; page size, orientation, margins |
  | `json-tools` | Format, minify, sort keys, validate; array of objects to table |
  | `encode` | Base64, URL and HTML encode/decode; SHA-1, SHA-256, SHA-512 |
  | `word-count` | Words, characters, lines, reading and speaking time |
  | `line-tools` | Shuffle, join, split, sort by length or number, filter lines by text or regex, number lines, prefix/suffix |
  | `wrap` | Hard-wrap at 72/80/100/N columns keeping lists and quotes; unwrap |
  | `typography` | Smart quotes, dashes and ellipses, tidy spaces (selection or whole page) |
  | `unicode` | Strip accents, normalize, remove invisible characters, transliterate, code points |
  | `indentation` | Tabs ↔ spaces, reindent 2 ↔ 4, dedent, indent, outdent |
  | `align` | Align on `=`, `:`, commas, pipes or any text (Sublime Alignment) |
  | `markdown-text` | Format Markdown tables, sort lists with children, toggle tasks, renumber, shift headings |
  | `outliner` | Move, indent, sort, check off list items with their children (Obsidian Outliner) |
  | `advanced-tables` | Insert/delete/move rows and columns, sort by column, transpose, fill down, sum, filter rows, split and merge columns (Advanced Tables) |
  | `linter` | Lint and fix heading levels, stray spaces, empty paragraphs, items and rows |
  | `note-refactor` | Extract the selection or a block to a linked page; split at headings; merge pages |
  | `copy-as` | Page, note, block or selection as Markdown, HTML or plain text; a `[[link]]` |
  | `link-tools` | Paste a URL as a link, link the selection, bare URLs ↔ Markdown links, list or remove links; check for broken links, copy a link to a block or page, link to a heading |
  | `daily-notes` | Previous/next daily note, the daily note for any day, link to one |
  | `random-note` | A random page, a random page with a tag, a random vault note |
  | `tag-wrangler` | Rename or merge tags in the note or across notes (with a preview); add/remove a page's tag |
  | `statistics` | Note and page statistics; reading time and to-do progress in the page header |
  | `diagram-snippets` | Mermaid, PlantUML and C4 starters; Excalidraw, diagram and sequence blocks; show/hide a diagram's source, copy or save it as SVG |
  | `regex-tools` | Regex tester with highlighted matches and groups; replace, extract, count, escape |
  | `diff` | Compare selection ↔ clipboard, block ↔ block, page ↔ page; copy a unified diff |
  | `data-formats` | XML/HTML format and minify, JSON ↔ YAML, JSON → TypeScript, query strings, JSON strings |
  | `escape-hash` | MD5, CRC-32, Adler-32; hex, binary, ROT13/47; JS, C, shell and SQL escapes |
  | `numbers` | Increment/decrement, a sequence over multiple cursors, sum/average, thousands separators, round |
  | `calculator` | Evaluate maths in the selection or line by line, with variables; no `eval` |
  | `natural-dates` | "next friday", "in 3 days", `@tomorrow` → dates |
  | `date-format` | Dates in any moment-style format (Templater), ISO week, start/end of week |
  | `timestamps` | Unix ↔ ISO 8601, a timestamp shown every way, now in any form |
  | `color-tools` | Hex ↔ rgb() ↔ hsl(), lighten, darken, invert, mix, WCAG contrast |
  | `id-generator` | ULID, UUID v7, nanoid, passwords, random numbers, dice |
  | `callout` | A **block**: note, tip, warning or danger box (`/callout`); Markdown `> [!note]` callouts read and written |
  | `database` | A **view** (View › Database): the pages of every note as a base; ready-made ones and your own, each in the View menu; keep one as a page |
  | `tasks` | A **view** (View › Tasks): one to-do planner over every note, as a board (To do, In progress, Done) or a list: add tasks, drag them along, give deadlines, tick off, delete; the to-dos of every note and dated board cards are in it too; keep it as a page |
  | `bookmarks` | A **sidebar panel** of bookmarked pages; Bookmark in the page, text and tab menus |
  | `writing-goal` | A word target in the **status bar**, set in **Settings › Writing goal** |
  | `adr` | New ADR with the next number, set its status, supersede it (links both ways), go to one, an index table; the status in the page header |
  | `headings` | Number headings 1, 1.1, 1.1.1 (and back), promote/demote all, table of contents, links to the page's headings, copy the outline |
  | `sections` | Move a heading and its blocks up or down, sort sections, duplicate, delete, move to another page |
  | `planner` | **The project planner** (a core feature): the plan block (Gantt chart), the planner over the whole window, the Project menu, New project plan (Ctrl+Shift+N); opens .mpp/.mpx/MS Project XML and other planners' files, saves as MS Project XML, exports Excel, CSV, pictures and the Gantt in PDF and Word. Off: plans stay in notes as placeholders, kept exactly |
  | `developer` | A **Developer menu** (off until turned on): live event log, every command's id, reload plugins |

#### What a plugin is

A plugin is **one JavaScript file** (an ES module) that adds things to
Noter: commands (with keys), blocks in a page, menu bar entries and
menus, right-click entries, views, a Settings section, status-bar items,
sidebar panels, reactions to what happens (a note opened, a page
changed, a save) and CSS. It works through one API (`api`), so it needs
no build step and no dependencies. Noter's own extras (Sort lines,
Markdown tables, the calculator, callouts, the Tasks view, bookmarks, …)
are plugins written the same way, and what a plugin adds looks and
behaves like Noter's own: its block is in the same picker, undoes and
moves like any block; its menu sits in the same menu bar.

#### Using plugins

- **Run a command:** open the palette (**Ctrl+Shift+P**) and type the
  plugin's name or the command's (`sort`, `table align`, `calc`). Text
  commands work on the selection, else the block, else the last code
  block, as one undo step (**Ctrl+Z** takes it back).
- **Picked pages:** plugin actions appear in the explorer's right-click
  menu and the selection bar, next to Noter's own.
- **Turn one off or on:** **Settings › Plugins** lists every plugin, built
  in or yours, with its description, what it adds (commands, blocks,
  menus, modes, file types …), a **core feature** mark on Noter's own
  features built as plugins (the planner, Word, PDF, CSV, syntax
  highlighting), and an on/off switch (or the palette's **Plugins: List
  installed**). Turning one off asks nothing: it removes everything it
  added at once and says what went.
- **Per-plugin options:** a plugin with settings has its own section in
  **Settings**, under "Plugin settings" (and a **Settings** button on its
  row in Settings › Plugins). What went wrong while it ran (a block that
  would not draw, a key already taken) is listed under it there.
- **Its blocks without it:** turn a plugin off and its blocks stay in
  your notes as placeholders showing their words, saved exactly as they
  were; turn it on and they are drawn again.

#### Installing a plugin

1. Put the plugin's folder in your plugins folder, so its file is
   `~/Noter/plugins/<plugin-id>/plugin.js` (`noter plugin path` prints
   the folder; `$NOTER_PLUGINS_DIR` moves it).
2. In Noter, run **Plugins: Reload** from the palette (or restart).
3. Check it in **Settings › Plugins**; `noter plugin list` shows id,
   version and name from the command line.

To remove one, delete its folder and reload. A plugin that fails to load
(a syntax error, a throw while starting, an id already taken, a newer
`apiVersion` than this Noter has) shows an error and stays off; the rest
of Noter carries on.

**A plugin runs with Noter's rights** (it can read and change your
notes): install only plugins whose code you have read or trust.

#### Creating a plugin

```bash
noter generate plugin "My tools"            # installed app
bun run noter generate plugin "My tools"    # source checkout
```

Both run the app binary's own CLI (`noter-tauri --cli`); in a checkout,
after `bun run app` has built it once.

This writes `~/Noter/plugins/my-tools/plugin.js` with example commands
and a README. Run **Plugins: Reload**, type "My tools" in the palette,
edit the file, reload again. `--kind block` (or `view`, `menu`,
`context-menu`, `settings`, `status`, `panel`, `events`, several with
commas, or `all`) starts from an example of those instead. The smallest
useful plugin:

```js
// ~/Noter/plugins/my-tools/plugin.js
export default {
  id: "my-tools",                 // lower-case letters, digits, . _ -
  name: "My tools",               // the palette group of its commands
  version: "0.1.0",
  description: "Small text helpers",

  activate(api) {
    // A palette command: "My tools: Shout the selection".
    api.registerCommand({
      id: "shout",
      title: "Shout the selection",
      keywords: "upper case",
      run: () => api.editor.transformSelection((text) => text.toUpperCase() + "!"),
    });

    // An action over picked pages (explorer menus, the selection bar).
    api.registerAction({
      id: "count-pages",
      title: (ctx) => `Count ${ctx.selection.length} pages`,
      group: "view",
      appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page"),
      run: (ctx) => api.ui.toast(`${ctx.selection.length} pages picked`),
    });

    // A label in every page header: "3 open to-dos".
    api.registerPageBadge((page) => {
      const open = page.blocks.flatMap((b) => (b.kind === "list" && b.style === "todo" ? b.items : [])).filter((i) => !i.done).length;
      return open ? `${open} open to-do${open === 1 ? "" : "s"}` : null;
    });
  },
};
```

A **block of its own**: a counter in the `/` picker, saved in the note,
one undo step per click, printed and exported as its words:

```js
// ~/Noter/plugins/counter-block/plugin.js
export default {
  id: "counter-block",
  name: "Counter block",
  version: "0.1.0",
  apiVersion: 3,

  activate(api) {
    api.registerBlock({
      id: "counter",                         // its type in the note: "counter-block.counter"
      title: "Counter",                      // its name in the "/" picker and Insert
      icon: "lucide:plus",
      create: () => ({ count: 0 }),          // a new block's data
      render(ctx) {                          // drawn again after every change and undo
        const button = document.createElement("button");
        button.className = "btn";
        button.textContent = `Clicked ${ctx.data.count} times`;
        button.onclick = () => ctx.update((data) => ({ count: data.count + 1 })); // one undo step
        ctx.el.append(button);
      },
      text: (data) => `Clicked ${data.count} times`,   // search, word count, print and export
      menu: (ctx) => [{ label: "Back to zero", run: () => ctx.update({ count: 0 }) }],
    });
  },
};
```

Every extension point, at a glance (the full reference, with every
option and an example of each, is in [`docs/PLUGINS.md`](docs/PLUGINS.md)):

| Extension point | Call | Where it shows |
| --- | --- | --- |
| Commands and keys | `registerCommand({ id, title, keys?, run })` | the palette; a key from `keys`, listed (and changeable) in Settings › Keyboard |
| Blocks | `registerBlock({ id, title, create, render, text?, html?, markdown?, menu? })` | the `/` picker and Insert; saved in the note; a placeholder without the plugin |
| Menus | `registerMenuItem("file" \| "edit" \| "insert" \| "project" \| "view", item)`, `registerMenu({ id, title, items })` | the end of a menu bar menu; a menu of its own after View |
| Right-click menus | `registerContextMenuItem("editor" \| "block" \| "page" \| "tab" \| "pane", item)` | in the text, a block's menu, a page's menu, a tab, a split pane's header |
| Views | `registerView({ id, title, render })`, `views.open(id, { asPage? })` | over the document like Settings, or a page of the note (tabs, split view) |
| Settings | `registerSettings({ fields: [{ key, type: "toggle" \| "text" \| "number" \| "select", … }] })` | its own section of Settings; `settings.get(key)` reads it |
| Status bar | `registerStatusItem({ id, text, run? })` | a label or button in the status bar |
| Sidebar | `registerSidebarPanel({ id, title, render })` | a folding panel under the explorer |
| Events | `events.on("note-open" \| "page-change" \| "change" \| "save" \| …, fn)` | — |
| Transforms | `registerTransform("before-save" \| "after-open", fn)` | changes a note as it is saved or opened |
| Styles | `registerStyle(css)` | the app's look (use its CSS variables) |
| Actions | `registerAction({ id, title, group, appliesTo, run })` | right-click menus over picked pages, the selection bar |
| File types | `registerFileType({ id, label, extensions, open, saveBack?, write? })`, `files.export` / `saveText` | File › Open and drag and drop, Save (written back to the same format), File › Export and Save As |
| Others | `registerLanguage`, `registerTemplate`, `registerPageBadge` | code blocks, the template gallery, page headers |

And what it works with:

| Area | Calls |
| --- | --- |
| The text being edited | `editor.selection()`, `replaceSelection`, `insertText`, `insertHtml`, `transformSelection(fn)`, `transformSelections(fn)` (every cursor of a multi-cursor selection) |
| The open note | `document.doc()` / `path()` / `page()` / `block()`, `edit(mutate)` (one undo step), `insertBlocks`, `replaceBlock`, `transformPageText`, `focus` |
| The vault | `workspace.goTo`, `addPages`, `vaultFiles()`, `openFile`, `recentFiles()`, `replaceAcross` (with Find in notes' preview and undo) |
| Talking to the user | `ui.toast`, `ui.prompt`, `ui.pick` (a quick pick), `ui.show` / `showHtml`, `ui.copy`, `ui.readClipboard`, `ui.refreshStatus` |
| Its own data | `settings.get` / `set` / `remove` / `keys` / `onChange` (per plugin), `commands.run` / `list`, `log` |

Rules of thumb: one file, no `import` of other files or npm packages
(everything comes through `api`); set `apiVersion: 3` (the API it was
written for; a plugin asking for a newer one than the app has is
refused); do the work in `activate` and let Noter undo it (every
`register…` returns an undo, and turning a plugin off removes everything
it registered); a throw inside your plugin is caught and shown on it,
never breaking Noter or other plugins; use
`deactivate()` only for your own timers and listeners; escape text that
came from a note before showing it as HTML (`escapeHtml`). The generated
file carries the API as JSDoc, so `// @ts-check` in an editor type-checks
your plugin.

**Sharing:** a plugin is its folder. Zip it or publish it as a git
repository; others copy it into their plugins folder and reload.

**A built-in plugin** (shipped with Noter, for contributors):
`bun run noter generate plugin "Name" --builtin` adds it under
`src/plugins/` with a test, in the list the app loads at start.

### Boards (Kanban)

| A board block | Card details |
| --- | --- |
| [![The Release 1.4 board: Backlog, In progress, Review and Done columns with labelled cards and deadlines](docs/screenshots/kanban.png)](docs/screenshots/kanban.png) | [![A card's details: description with a link, nested subtasks, comments, labels and a deadline](docs/screenshots/kanban-card.png)](docs/screenshots/kanban-card.png) |

- A **Base** can be shown as a **Table**, **Cards** or a **Board**: its
  pages in columns by a property (`status` by default — *TO DO*, *IN
  PROGRESS*, *DONE*). Drag a card to another column and the page's
  property changes; rename, add, reorder or remove columns.
- A standalone **Kanban board** block (from `/`) for tasks that are not
  pages.
- Click a card for its details: a description, **subtasks nested as deep
  as you like** (Enter, Tab, Shift Tab), timestamped **comments**,
  **pictures** (pick, drop or paste), a **deadline** (red when overdue)
  and labels.
- Keyboard: `Ctrl ←`/`→` moves a card between columns.
- Templates: **Kanban board** and **DoD tracker**.

### Project planning (Microsoft Project)

A **project plan** block holds a schedule the way Microsoft Project
keeps one, and opens in the **planner**. The planner is the built-in
plugin **Project planner** (`src/plugins/planner`, the big example in
[docs/PLUGINS.md](docs/PLUGINS.md)): turn it off in **Settings › Plugins**
and the Project menu and its commands go, while plans stay in your notes as
placeholders, saved exactly, until it is on again.

| The plan block on its page | The planner: task sheet and Gantt |
| --- | --- |
| [![A project plan block on a page: the Gantt strip with facts and zoom buttons](docs/screenshots/plan-block.png)](docs/screenshots/plan-block.png) | [![The planner: task sheet, Gantt bars, links, progress and the timeline strip](docs/screenshots/planner-gantt.png)](docs/screenshots/planner-gantt.png) |
| **Right-click a task** | **Task details** |
| [![The right-click menu of a task: insert, indent, link, mark complete and the shared actions](docs/screenshots/planner-menu.png)](docs/screenshots/planner-menu.png) | [![The task form: schedule, mode, duration, dates, % complete, colour and predecessors](docs/screenshots/planner-details.png)](docs/screenshots/planner-details.png) |

- **Views**: Gantt chart with task sheet, Timeline strip and task form;
  Network diagram (critical chain in red); Calendar; Resource sheet;
  Resource usage (hours per day/week/month, over-allocation in red);
  Project & calendars.
- **Scheduling**: FS / SS / FF / SF links with lag in days or hours;
  constraints; manual and automatic tasks; working calendars with hours
  and holidays; deadlines; split and recurring tasks; critical path and
  slack on every change; baselines.
- **Editing like Project**: type `5`, `2w`, `4h`, `3, 5SS+2d`,
  `Ana, Dan[50%]` into cells; drag bars, ends, % complete and links in
  the chart; fold and unfold the outline; undo, redo, discard changes.
- **Files**: opens `.mpp`, `.mpt`, `.mpx`, MS Project XML, Primavera
  (`.xer`, `.pmxml`), ProjectLibre, GanttProject, Excel and CSV task
  lists. `.mpp` is read with [MPXJ](https://www.mpxj.org) (needs Java 11+).
- **Round trips**: saves **MS Project XML** that Project opens without
  loss (tasks, outline, links, constraints, calendars, resources,
  assignments, splits, recurrence). Writing binary `.mpp` is not
  possible with open tools: open the XML in Project and save as `.mpp`
  there.
- **Exports**: MS Project XML, Excel workbook, CSV, PDF, Word, and PNG or
  SVG pictures of the Gantt, Timeline, Network, Calendar or Usage view.

Start with **File › New project plan** (`Ctrl Shift N`) or **Project ›
Open a Microsoft Project file**. **Project › Can Noter open .mpp files
here?** checks Java and the reader. The full guide is
[`docs/projects/GUIDE.md`](docs/projects/GUIDE.md).

### Printing, export and import

| Format | What you get |
| --- | --- |
| **`.noter.html`** | The note itself: a print-ready web page with the document JSON embedded. Opens in any browser. |
| **PDF** | The saved file rendered by [WeasyPrint](https://weasyprint.org), the engine the print stylesheet is written for (67 or newer). Pictures linked from your disk, not stored in the note, are left out. |
| **Word (`.docx`)** | Editable content: real headings, lists and tables, a section per page, a contents page Word fills in. Needs nothing installed. |
| **Markdown** | One file, or an Obsidian-ready vault folder; any branch of the tree on its own. |
| **SVG / PNG** | A diagram or sequence as SVG; plan views and canvases as SVG or PNG. |
| **JSON** | The document as `.noter.json`; reopens like any note. |
| **JSON Canvas**, **MS Project XML**, **Excel**, **CSV** | Drawings and plans, as above. |

- **Page setup** saved with the note: paper size, margins, running head,
  body font and size, page numbers. Pages have a role (body, front
  matter, cover) and can be turned landscape one at a time.
- **Import**: ordinary HTML documents (sections become pages; covers,
  contents and Gantt tables are recognised), Markdown files and vaults,
  JSON Canvas, other Noter notes, and project files. Drop files on the
  window to open them.

#### Export presets

| Settings › Export: a preset and its preview | Another theme (Corporate) |
| --- | --- |
| [![Settings, Export: a preset's theme, paper, fonts, cover, header and footer, with a live preview](docs/screenshots/export-presets.png)](docs/screenshots/export-presets.png) | [![The same preview in the Corporate theme](docs/screenshots/export-theme.png)](docs/screenshots/export-theme.png) |

**File › Export with a preset…**

[![The export dialog: a preset, then the format: Markdown folder or file, Noter note, PDF or Word](docs/screenshots/export-dialog.png)](docs/screenshots/export-dialog.png)

- **Export presets** (Settings › Export): saved profiles with a theme
  (Clean, Corporate, Academic, Technical, Minimal), paper, margins and
  orientation, heading and body fonts, accent colour, a cover (title,
  subtitle, author, date, logo), a three-slot header and footer with
  tokens (`{title}` `{page}` `{pages}` `{date}` `{author}` `{project}`),
  a contents page, numbered headings and a watermark. A live preview
  shows the cover and a sample page. Every export dialog has a Preset
  select; the default is chosen first, then the last one used. PDF gets
  it all (WeasyPrint `@page` margin boxes); Word gets the page, fonts,
  colours, cover text, contents and header/footer fields.

### Appearance and the app

| Settings › Appearance | Settings › Personalization |
| --- | --- |
| [![Settings, Appearance: theme, interface size, page width, page colours and Restore the defaults](docs/screenshots/settings-appearance.png)](docs/screenshots/settings-appearance.png) | [![Settings, Personalization: accent, colour schemes, fonts and density with a live preview](docs/screenshots/settings-personalization.png)](docs/screenshots/settings-personalization.png) |
| **Settings › Keyboard** | **A narrow document area** |
| [![Settings, Keyboard: every shortcut with a filter, its keys and where its button is](docs/screenshots/settings-keyboard.png)](docs/screenshots/settings-keyboard.png) | [![The page in a narrow document area: the text column, tables and diagrams reflow](docs/screenshots/narrow.png)](docs/screenshots/narrow.png) |

- **Light, Dark or System** theme; System (the default) follows the
  desktop live.
- **Interface zoom** (`Ctrl +`, `Ctrl −`, `Ctrl 0`).
- **Full-width or Paper** page: the page fills the document area, or
  shows at its printed width.
- **Page colours** (Settings › Appearance): the page you write on has a
  colour of its own in each theme — dark in **Sublime Text's Mariana** by
  default, or Monokai, Slate, Midnight, Black, white; light in White, Ivory,
  Cream, Sepia, Mist, Sage — or any colour, kept readable. Printing, PDF and
  the saved file stay white.
- **Personalization** (Settings › Personalization, with a live
  preview): accent colour (presets or any colour, kept readable), colour
  schemes (Default, Graphite, Nord, Solarized, Forest, Rosé), highlight
  colour, interface and page fonts, page text size and line height,
  corners, density, and a white or dark page in the dark theme.
- **Settings** (its own item in the menu bar, `Ctrl ,`): General (new
  notes and pages, drafts, reopening the last session), Appearance,
  Personalization, Templates, Files (vault folder), Plugins, Keyboard.
- **A normal window.** The system draws the window's frame, so
  it moves, resizes from its edges, snaps and maximizes like any other
  window, on Linux under Wayland too. The app's own bar (menus, note name) sits
  under it. Set `NOTER_FRAME=app` to use the app's bar alone.
- **Window tiling.** Drag the empty title bar beside the note name.
  With GNOME Tiling Shell, hold your configured tiling key while dragging
  and release over a zone. In small tiles, **Menu** groups the menus and
  the explorer collapses to a rail. Toggle it with `Ctrl \`.
- **Keyboard and screen readers**: menus are keyboard-driven with ARIA
  roles; the planner's task sheet is a treegrid; the graph has a list
  view.

### Built-in documentation

| The manual (Shift F1) | Search the manual |
| --- | --- |
| [![The documentation: chapter list, search box and a chapter with sections](docs/screenshots/documentation.png)](docs/screenshots/documentation.png) | [![The documentation searched for kanban: matching sections with the words highlighted](docs/screenshots/documentation-search.png)](docs/screenshots/documentation-search.png) |

Open **Documentation** (`Shift F1`) to search the offline manual. Start with
**Hands-on tutorials** for eleven exercises using the [practice note](#guided-tour).
Select a screenshot to enlarge it, then press `Esc` to return to the
instructions. Press `Shift F1` again to switch between the manual and your note.

The reference covers page types, Markdown, templates, search, graphs,
boards, plans, split view, import and export, plugins, and troubleshooting.
Each Settings section links to its chapter. The shortcut list comes
directly from the app.

---

## Keyboard shortcuts

`F1` (or `?` outside a text field) shows the full list in the app, with a filter;
**Settings › Keyboard** lists every command and lets you rebind it. `Shift F1` opens the in-app **Documentation**, which has the list too. The planner has its own list under **Keys**. On macOS, read
`Cmd` for `Ctrl`.

Every shortcut is also a button: a menu entry, a toolbar button or a
right-click entry does the same, and shows the key beside it (a test
keeps it so). [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md) lists every key
with where its button is.

**Notes and the app**

| Keys | Does |
| --- | --- |
| `Ctrl N` / `Ctrl Shift T` | New note / new note from a template |
| `Ctrl O`, `Ctrl S`, `Ctrl Shift S`, `Ctrl W` | Open, save, save as, close |
| `Ctrl Tab`, `Ctrl Shift Tab`, `Ctrl 1…9` | Next, previous, n-th note |
| `F2` | Rename the note |
| `Ctrl Z`, `Ctrl Shift Z` (`Ctrl Y`) | Undo, redo |
| `Ctrl Shift P` | Command palette |
| `Ctrl ,` | Settings |
| `Ctrl \` | Show or hide the sidebar |
| `Ctrl Alt \` | Split view: the page again, on the right |
| `Ctrl Alt W` | Close the active pane (`Ctrl W` closes the note) |
| `Ctrl Alt ←`, `Ctrl Alt →` | Previous, next pane |
| `Ctrl Alt N` | Add a page, directory, canvas, plan or daily note |
| `Ctrl Alt D` | Today's daily note |
| `Ctrl Shift N` | New project plan |
| `Ctrl +`, `Ctrl −`, `Ctrl 0` | Interface zoom |
| `Ctrl G`, `Ctrl Shift G` | Graph view, local graph |
| `Ctrl` + hover | Preview a link: a page link, `@mention` or backlink |
| `F1` (or `?`) | Shortcut list, with a filter |
| `Shift F1` | Documentation (searchable, every feature and setting) |

**Search**

| Keys | Does |
| --- | --- |
| `Ctrl F`, `Ctrl H` | Find on the page, find and replace |
| `F3`, `Shift F3` | Next, previous match |
| `Alt C`, `Alt W`, `Alt X` | Match case, whole word, regex |
| `Ctrl Shift F` | Find in notes |
| `Ctrl Shift H` | Replace across notes |

**Writing and blocks**

| Keys | Does |
| --- | --- |
| `/` on an empty line | Block picker |
| `Ctrl B`, `Ctrl I`, `Ctrl U` | Bold, italic, underline |
| `Tab`, `Shift Tab` | Indent, outdent a list item |
| `Ctrl C`, `Ctrl X` (nothing selected) | Copy, cut the block |
| `Ctrl V`, `Ctrl Shift V` | Paste blocks below; while typing |
| `Ctrl D` | Duplicate the block |
| `Ctrl A` (twice while typing) | Pick every block on the page |
| `Alt Shift ↑ ↓` | Move the block, or the picked blocks |
| `Menu`, `Shift F10` | The block's menu |
| `Ctrl`-drag | Copy instead of move (rows, columns, pages) |

**Code blocks**: `Ctrl D`, `Alt F3`, `Ctrl Shift L`, `Ctrl` click,
`Alt` drag, `Ctrl Alt ↑ ↓`, `Ctrl /`, `Ctrl Shift K`, `Ctrl Shift ↑ ↓`,
`Ctrl Shift D`, `Ctrl L` (also the block's **Selection** menu) — see
[`docs/CODE-BLOCKS.md`](docs/CODE-BLOCKS.md).

**Diagram studio**

| Keys | Does |
| --- | --- |
| `V N E R T Z L H` | Select, node, entity, rack, text, zone, link, pan |
| `C` | Wire with a cable |
| `Enter`, double-click | Edit what is selected |
| `Ctrl C X V D`, `Del` | Copy, cut, paste, duplicate, delete |
| `Ctrl G`, `Ctrl Shift G` | Group, ungroup |
| `[`, `]` | Send to back, bring to front |
| Arrows, `Shift` / `Alt` arrows | Nudge by a grid step, five, or one unit |
| `Alt` while dragging | Ignore grid and guides |
| `Ctrl 0`, `Ctrl 1`, `G` | Actual size, fit, toggle grid |
| `Esc` | Drop the selection, then close the studio |

**Planner**

| Keys | Does |
| --- | --- |
| `Insert`, `Shift Insert` | New task, new milestone |
| `F2`, `Enter`, or type | Edit the task name |
| `Alt Shift → ←`, `Alt Shift ↑ ↓` | Indent, outdent; move among siblings |
| `Alt Shift − = *` | Fold, unfold, unfold all |
| `Ctrl F2`, `Ctrl Shift F2` | Link, unlink the picked tasks |
| `Ctrl +`, `Ctrl −`, `Ctrl F` | Zoom, filter |
| `Esc` | Drop the pick, then close the planner |

---

## Documentation

| Document | What it covers |
| --- | --- |
| [`ARCH.md`](ARCH.md) | How the code is laid out and the rules it keeps |
| [`docs/TASKS.md`](docs/TASKS.md) | Every feature request of the current round and its status |
| [`docs/PLATFORM.md`](docs/PLATFORM.md) | The shared services every feature builds on (read first when changing code) |
| [`docs/TAURI-MIGRATION.md`](docs/TAURI-MIGRATION.md) | History: the move from Electrobun + Bun to Tauri + Rust (done 2026-12-21) |
| [`docs/TESTING.md`](docs/TESTING.md) | Unit, Rust and real-app tests, coverage, screenshots |
| [`docs/PERFORMANCE-AUDIT.md`](docs/PERFORMANCE-AUDIT.md) | What makes Noter slow or heavy, measured, and the benchmarks |
| [`docs/UX-AUDIT.md`](docs/UX-AUDIT.md) | The look-and-feel audit and its before/after shots |
| [`docs/BACKLOG.md`](docs/BACKLOG.md) | The project-plans backlog (done) and what was left for later |
| [`docs/VAULT.md`](docs/VAULT.md) | Markdown, Obsidian vaults, JSON Canvas, the explorer |
| [`docs/SEARCH.md`](docs/SEARCH.md) | Find bar, Find in notes, the index |
| [`docs/BASES-EMBEDS-GRAPH.md`](docs/BASES-EMBEDS-GRAPH.md) | Embeds, Bases and the graph view |
| [`docs/CODE-BLOCKS.md`](docs/CODE-BLOCKS.md) | Code blocks, languages, multiple cursors |
| [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md) | Every keyboard shortcut and the button or menu entry that does the same |
| [`docs/PLUGINS.md`](docs/PLUGINS.md) | Command palette, plugin API, built-in plugins, CLI |
| [`docs/CANVAS.md`](docs/CANVAS.md) | The Excalidraw canvas |
| [`docs/projects/GUIDE.md`](docs/projects/GUIDE.md) | Project plans: open an `.mpp`, edit, save, export |
| [`docs/projects/DESIGN.md`](docs/projects/DESIGN.md) | How plans are modelled, scheduled, drawn and written |
| [`packaging/README.md`](packaging/README.md) | The three installers: what each builds and installs, unsigned builds, PDF export on macOS and Windows |
| [`docs/adr/`](docs/adr) | Decisions and their reasons: [macOS and Windows](docs/adr/0001-macos-and-windows-with-tauris-bundler.md) |
| [`packaging/linux/README.md`](packaging/linux/README.md) | The `.deb`, `install-linux.sh` and the installed layout |
| [`tools/pdf/README.md`](tools/pdf/README.md), [`tools/mpp/README.md`](tools/mpp/README.md) | The Python helpers: WeasyPrint for PDF export, MPXJ for `.mpp` |

---

## Architecture

Noter is three layers: a **window** (TypeScript in the system's
own web view: the editor, explorer, graph, diagrams, drawings and
plugins), a thin **shell** that owns the window, menus, dialogs and the
clipboard, and a **Rust core** that owns the files: reading and writing
notes, the workspace index and search, Word/PDF/CSV and the other
formats, folder walks, Replace across notes and the knowledge graph. The
view owns the open document and all editing, with no UI framework; the
document crosses to the core only when something is written, so typing
and dragging never wait on a round trip.

The shell is [**Tauri 2**](https://tauri.app) and the core is Rust,
linked into the same process. Every request the window sends goes
through one Rust entry point, `Backend::dispatch(method, params)` in
`native/src/rpc/`. Bun is only a developer tool: it bundles the window's
code and runs its TypeScript tests; the installed app has none. Noter
moved there from Electrobun and a Bun back end on 2026-12-21: one
instance with one note open went from 317 MB to 190 MB, and each
request was ported only once a parity test held its answer, its dialogs
and the files it writes to the old handler's (those answers are now
replayed by `native/tests/rpc_replay`). The history is in
[`docs/TAURI-MIGRATION.md`](docs/TAURI-MIGRATION.md).

```mermaid
flowchart LR
  subgraph Window["Window: the system's web view (TypeScript)"]
    MV["mainview/<br/>pages and blocks, explorer, find,<br/>graph, studio, planner, palette"]
    PL["plugins/<br/>built-in and ~/Noter/plugins"]
    CV["canvasview/<br/>Excalidraw (React), in an iframe"]
    WASM["graph layout<br/>(Rust → WebAssembly)"]
  end
  subgraph Shell["Shell"]
    TA["desktop/ — Tauri 2 (Rust)<br/>window, menus, dialogs,<br/>clipboard, single instance"]
  end
  subgraph Core["Rust core — native/"]
    RPC["rpc/ — Backend::dispatch<br/>one handler per request"]
    IDX["workspace index and search<br/>(word index, note and Markdown readers)"]
    FMT["formats<br/>Word, PDF, RTF, CSV, Excel, zip"]
    KB["knowledge graph<br/>links, related pages"]
    WALK["vault walk, Replace across notes"]
  end
  Tools["tools/pdf (WeasyPrint)<br/>tools/mpp (MPXJ, Java)"]
  Disk[("vault: .noter.html, .md,<br/>~/Noter settings, ~/.cache/noter index")]
  MV --- PL
  MV <-- "postMessage" --> CV
  MV --- WASM
  MV <-- "invoke('rpc') / events" --> TA
  TA --> RPC
  RPC --> IDX
  RPC --> FMT
  RPC --> KB
  RPC --> WALK
  IDX --> Disk
  WALK --> Disk
  RPC --> Tools
```

A request from the page to the files, for example opening a note:

```mermaid
sequenceDiagram
  participant V as Window (TypeScript)
  participant T as transport.ts
  participant S as Shell (Tauri)
  participant R as Rust core
  participant D as Disk
  V->>T: request("openFile", { path })
  T->>S: invoke("rpc", { method, params })
  S->>R: Backend::dispatch(method, params)
  R->>D: read the .noter.html file
  D-->>R: bytes
  R-->>S: the note's document (JSON)
  S-->>T: reply
  T-->>V: the note opens in a tab
```

| Folder | What lives there |
| --- | --- |
| `src/mainview/` | The window: pages and blocks, the explorer, find, the graph, the diagram studio, the planner, settings, the command palette, the plugin host. `transport.ts` sends its requests to the shell (`invoke("rpc")`). |
| `src/canvasview/` | The Excalidraw view, bundled separately so React stays out of the main bundle. |
| `src/shared/` | The document model and everything that draws or converts it: blocks, diagrams, sequences, Gantt, Markdown, JSON Canvas, MS Project XML, templates. No DOM, so the window, the scripts and the tests all import it. |
| `src/plugins/` | The built-in plugins (the same API as user plugins). |
| `native/` | The Rust core (rayon): `rpc/` answers the window's requests behind a `Host` trait for the OS; the search index, note and Markdown readers, file formats, vault walk, Replace and the knowledge graph run on every core. `forcesim/` is the graph layout, built to WebAssembly. `tests/rpc_replay` replays a recorded answer of every request. The tests also build it as a Node-API module (`noter_native.node`) so `bun test` runs the window against the real core. |
| `desktop/` | The Tauri 2 app: one window, the `rpc` command and its event channel, native dialogs, single instance, and the `noter` command-line tools (`noter-tauri --cli`: `generate plugin`, `plugin list`; scaffolds in `templates/`). Its own cargo workspace. |
| `tools/` | uv projects for WeasyPrint (PDF export) and MPXJ (`.mpp` plans), set up on first use. |
| `packaging/` | `linux/`: the `.deb` build, launcher wrapper, desktop entry and MIME types; `macos/` and `windows/`: the `noter` command and the setup program's hooks. |
| `scripts/` | Bun scripts for developers: bundling the views, building the core for the tests, icons, the sample note, the demo vault and screenshots, end-to-end runs, benchmarks. |
| `test/` | The test set-up (`preload.ts`: a DOM and the Rust core in process), helpers, fakes and fixtures. |

The saved file is a normal web page: one `<section>` per page, blocks as
the tags they mean, diagrams as inline SVG drawn by the same code as the
editor, and the document JSON in a trailing `<script type="application/json">`.
Older files are normalised on the way in. More in [`ARCH.md`](ARCH.md).

---

## Development

| Task | How |
| --- | --- |
| Run the app | `bun run app`: the view pages (`bun scripts/build-views.ts`) and the app (`cargo run --release` in `desktop/`); `bun run dev` for a debug build |
| Tests | `bun test` (one by name: `bun test -t "name"`): the window's TypeScript, in process under happy-dom against the Rust core; `cd native && cargo test` (the core, incl. `tests/rpc_replay`); `cd desktop && cargo test` (the shell, the `noter` CLI) ([TESTING.md](docs/TESTING.md)) |
| Coverage | `bun run coverage`: lines and functions over all of `src/` ([TESTING.md](docs/TESTING.md#coverage)) |
| End-to-end tests | `bun run e2e`: scenarios in the real app under Xvfb ([TESTING.md](docs/TESTING.md#end-to-end-tests)) |
| Screenshots | `bun run screenshots` (`--no-build` to reuse the last build): the README and documentation pictures, retaken in the real app on a demo vault (`scripts/demo-vault.ts`) and copied, made smaller, into `docs/screenshots/` |
| A demo vault to try | `bun scripts/demo-vault.ts <folder>`: the *Payments platform* project and its notes, built with the app's own document builders |
| Typecheck | `bun run typecheck 2>&1 \| grep '^src/\\|^scripts/'` (should print nothing) |
| The core for the tests | `bun scripts/build-native.ts` builds `native/noter_native.node` and `forcesim.wasm` (needs Rust: [rustup.rs](https://rustup.rs), found in `~/.cargo/bin` or the `PATH`); `--test` runs `cargo test` in `native/` |
| Build the `.deb` | `./install-linux.sh --build-only`, or `packaging/linux/build-deb.sh` (the Tauri app; [details](packaging/linux/README.md)) |
| Build the `.dmg` or the Windows setup | `./install-mac.sh --build-only`, `install-windows.ps1 -BuildOnly`, each on its own system ([details](packaging/README.md)) |
| The app binary | `desktop/` (its own cargo workspace): `cd desktop && cargo build --release` after `bun scripts/build-views.ts`; `cargo test` for its tests (the e2e bridge, the `noter` CLI against `test/fixtures/cli-golden.json`) |
| Add a note template | A `NoteTemplate` in `src/shared/notetemplates.ts` or `archtemplates.ts`, or `api.registerTemplate` from a plugin ([PLUGINS.md](docs/PLUGINS.md)) |
| Add a block kind | Its type in `src/shared/types.ts`, factory in `document.ts`, markup in `blocks.ts`, normaliser in `serialize.ts`, editor in `mainview/`, entry in `blockpicker.ts` ([ARCH.md](ARCH.md)) |
| Add a code language | One line in `src/shared/codelangs.ts`, or `api.registerLanguage` ([CODE-BLOCKS.md](docs/CODE-BLOCKS.md)) |
| Add a plugin | `bun run noter generate plugin "Name" [--builtin]` ([PLUGINS.md](docs/PLUGINS.md)) |
| Add an RPC request | Declare it in `AppRPC` (`src/shared/types.ts`), answer it in `native/src/rpc/` (an entry in `HANDLERS`, `mod.rs`), call it from `src/mainview/state.ts` |
| Change the icon sets | Edit `scripts/build-icons.ts`, then `bun run icons` |
| Rebuild the sample note | `bun run sample` |

Work in progress and its status is tracked in
[`docs/TASKS.md`](docs/TASKS.md).

---

## Performance

Noter runs on **Tauri 2** with its whole back end in **Rust**, in the
system's own WebKitGTK window: no bundled browser, no JavaScript runtime
behind the window. The figures below compare the last Electrobun build
(a Bun back end, 2026-12-21) with the Tauri build of the same day, on
the same machine (32 cores, Linux, Xvfb), the same notes and the same
scripts.

### The app: Electrobun + Bun before, Tauri + Rust after

| | Electrobun + Bun | Tauri + Rust | Change |
| --- | ---: | ---: | --- |
| Memory at idle, all processes (PSS) | 384 MB | **258 MB** | −33 % |
| Memory at idle, private (USS) | 325 MB | **200 MB** | −38 % |
| The back-end process (PSS) | 211 MB (Bun) | **85 MB** (noter-tauri) | −60 % |
| The window (WebKit web process, PSS) | 154 MB | 156 MB | same |
| CPU at idle, a minute | 210 ms (0.35 % of a core) | **10 ms** (0.02 %) | ~20× less |
| Start-up to ready (settings, session, files) | 652 ms | 657 ms | same |
| First paint | 441 ms | 463 ms | same |
| Package (`.deb`) | 73.9 MB | **28.0 MB** | −62 % |
| Installed | 179 MB | **39 MB** | −78 % |

Start-up is held by the window (loading and drawing the page), which is
the same WebKit in both; what Tauri removes is the Bun process (its
JavaScript heap and its runtime) and its idle wake-ups.

### The library: index, restart, Find and the graph

The Bun back end's store against the Rust one, on synthetic Markdown
vaults (20 paragraphs a note, links and tags; each size run twice in
fresh processes, the mean shown). Find is as the app runs it: walking
the vault for changes, then searching.

| | 2,000 notes: Bun | Rust | 20,000: Bun | Rust | 100,000: Bun | Rust |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold index | 80 ms | **56 ms** | 686 ms | **567 ms** | 3,669 ms | **2,959 ms** |
| Restart (index on disk) | 31 ms | **16 ms** | 262 ms | **161 ms** | 1,404 ms | **895 ms** |
| Find a word (`kernel`) | 3.4 ms | **3.1 ms** | 29.6 ms | **19.7 ms** | 163 ms | **100 ms** |
| Find a regular expression | 5.9 ms | 6.1 ms | 48.9 ms | **39.1 ms** | 250 ms | **191 ms** |
| The whole-vault graph | 13.7 ms | **7.9 ms** | 36.2 ms | **25.7 ms** | 41.0 ms | **23.3 ms** |
| Memory held after a restart | 172 MB | **106 MB** | 482 MB | **348 MB** | 1,866 MB | **1,339 MB** |
| Peak memory, first index | 244 MB | **160 MB** | 713 MB | **485 MB** | 2,738 MB | **1,395 MB** |

Both stores found the same matches at every size; the Rust tests replay
every request's expected answers (`native/tests/rpc_replay`; the cases are
plain JSON in `native/tests/cases`, whose README says how to add one).

### Since the first TypeScript version

How far the same work has come since Noter was TypeScript end to end
(20,000 notes, the same vaults; details in
[docs/PERFORMANCE-HISTORY.md](docs/PERFORMANCE-HISTORY.md)):

| | All TypeScript | Now |
| --- | ---: | ---: |
| Cold index | 15,473 ms | **567 ms** (27×) |
| Restart | 15,106 ms | **161 ms** (94×) |
| Find a rare word | 155.6 ms | **19.7 ms** (8×) |
| Memory held by the index | 3,411 MB | **348 MB** (−90 %) |
| Related pages at 100,000 notes | 180 s | **5.1 s** (35×) |
| Replace across 20,000 notes | 2,246 ms | **121 ms** (19×) |

The window got lighter too: icon sets load on first use (−27 MB), an
undo step costs what changed (8 KB instead of 18 MB on a 20 MB note),
and start-up skips fonts the machine does not have
([docs/PERFORMANCE-AUDIT.md](docs/PERFORMANCE-AUDIT.md)).

### After the audit of 24 December 2026

Before and after, on the same machine (32 cores, Linux, Xvfb):

| | Before | Now |
| --- | ---: | ---: |
| Start on a vault of code-heavy Markdown | 100 % of a core, without end | **0.2 %** at most after 10 s |
| Paste 200 lines of C | 6.3 s | **33 ms** |
| Arrow key in a plan of 1,000 tasks, to the screen | 621 ms | **21 ms** |
| A letter in the explorer's filter, 3,000 files | 443–522 ms | **5 ms** at worst |
| Compare two unlike lines of 52 KB, memory | 8.9 GB | **23 MB** |
| A key typed in a note of 10 MB | 140 ms | **3–4 ms** |

Using little is a rule of the design, not a wish:
[docs/adr/0002-low-resource-use.md](docs/adr/0002-low-resource-use.md).

### What runs in Rust

Everything behind the window: reading and writing notes and every file
format (Word, PDF, RTF, CSV, Excel, Markdown, MS Project), the vault
walk and file watching, the workspace index and Find in notes, Replace
across notes, the knowledge graph and its content relations, folder
import and the handler of every request (`native/src/rpc`), and the graph
layout (as WebAssembly, in the window). The window itself (the editor,
the explorer, the plugins) is TypeScript in the webview.

### Measure it yourself

| What | Command |
| --- | --- |
| Start-up and memory of the app | `bun scripts/bench-startup.ts --runs 5 --idle 20` |
| The library at 2k / 20k / 100k notes | `bun scripts/bench-index.ts --notes 20000` |
| A big note (open, undo) | `bun scripts/bench-startup.ts --big 20` |
| Graph layout and drawing | `bun run e2e --only "Graph performance"` |

## Privacy

Noter is local-first. Notes are ordinary files where you save them;
settings, the recent list and drafts live under `~/Noter`, and helper
environments under `~/.cache/noter`. The app contains no telemetry, no
accounts and no update checks, and a saved note never reaches the
network: icons, pictures, drawings and styles are all inlined. The
canvas serves Excalidraw's fonts and styles locally too.

The network is used only when you ask for something that needs it:

- the first PDF export or `.mpp` open sets up its Python environment
  with `uv`, which downloads packages once;
- web embeds you place on a canvas (YouTube, Figma …) load from their sites.

Plugins you install yourself run with the app's rights, so they can do
anything the app can.
