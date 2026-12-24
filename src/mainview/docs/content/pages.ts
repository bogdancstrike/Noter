/**
 * Documentation: Pages and directories, and Page types.
 */
import type { DocChapter } from "../types";

export const pagesChapter: DocChapter = {
  id: "pages",
  title: "Pages and directories",
  icon: "lucide:files",
  summary: "The page tree: creating, moving, renaming, selecting and deleting pages.",
  sections: [
    {
      id: "tree",
      title: "The page tree",
      body: `In the sidebar's explorer, the note in front unfolds into its pages, as a tree under its row. Pages nest inside pages to any depth.

- Click a page to open it. The directories above it are marked as its path.
- Click the caret beside a page, or use \`→\` and \`←\`, to unfold or fold it. A folded page shows how many pages are inside it.
- Type in the filter box above the tree to show only pages whose title matches. \`↓\` from the filter goes into the tree; \`Esc\` clears it.

**Keyboard**, with the tree focused: \`↑\` \`↓\` move, \`Home\` \`End\` go to the first or last page, \`→\` \`←\` unfold or fold (or step in and out), \`Enter\` or \`Space\` opens, \`F2\` renames, \`Delete\` deletes (after asking), \`Ctrl A\` selects every page shown, the context-menu key opens the page menu, \`Insert\` makes a page right after the focused one (\`Shift Insert\`: inside it), named in place, and \`Alt Shift ↑ ↓ → ←\` move the page up, down, in and out. With the mouse: the page's right-click menu has **Rename**, **Move** and **Delete**, and in select mode the bar at the foot has **Select every page**.`,
    },
    {
      id: "directories",
      title: "Directories and kinds",
      body: `A **directory** is a page that holds other pages, with a *kind* you name: Project, Module, Epic, Client, Chapter… When you create one you say what kind it is, so a note reads \`Project › Module › Page\`. The kind shows as a small chip in the tree and in the breadcrumb above the page.

- Kinds are free text. Noter suggests the ones already used in the note.
- A directory can have content of its own, like any page.
- The page menu's **More › Make it a directory…** turns a plain page into one, and **Make it a plain page** turns it back. **Rename** changes both the name and the kind.
- Find in notes can search *This project* (the top-level directory) or *This module* (the second level). See [Find in notes](doc:search/find-in-notes).`,
    },
    {
      id: "creating",
      title: "Adding pages",
      body: `The **+** at the top of the explorer (or \`Ctrl Alt N\`, or **File › Add to this note…**) asks what to add:

| Choice | What you get |
| --- | --- |
| **Page** | A page: Blank, or filled from a template. See [New page from a template](doc:templates/new-page). |
| **Drawing** | An Excalidraw whiteboard that fills the page. |
| **Diagram** | A landscape page holding a diagram for the studio. |
| **Graph** | A page holding a map of pages and their links. |
| **Directory** | A directory with the kind you name. |
| **From a template** | One click makes a page from a common template (ADR, HLD, LLD; more under **More templates**). See [Quick create](doc:pages/quick-create). |
| **More › Project plan** | A landscape page with a new Gantt plan. |
| **More › Daily note** | Today's page under *Journal*. |

Each asks for a name first (Enter accepts). Where it goes is said at the top of the menu ("New in “Payments”", "New at the top level"): inside the open page when it is a directory, otherwise beside the open page. To put it *inside* another page, use the **+** on that page's row, or **New inside** in its right-click menu. See [Page types](doc:page-types/overview) for what each kind is.

**In one click, named in place:**

- The note's own row (the note in front, at the head of its pages) has **New page at the top level** and **New directory at the top level**: the new row appears at the note's top level, open, with its name selected — type the name, Enter.
- The explorer's header has **New directory** (inside the open directory, else beside the open page; its tooltip says where).
- Right-click the empty part of the tree: the same "what to add" menu, at the top level.
- The command palette: **New page at the top level**, **New directory at the top level**.`,
    },
    {
      id: "quick-create",
      title: "Quick create (right-click)",
      body: `Right-click the empty part of the Pages tree to get the same "what to add" menu at the pointer. Right-click a directory for **New page here**, **New drawing here**, **New diagram here** and so on, plus **New from a template**, so pages land inside it straight away.

The common templates (ADR, HLD, LLD, test case, meeting notes, runbook) are one click away in these menus; **More templates › All templates…** opens the full gallery. The [command palette](doc:search/palette) offers the same under *New*.`,
    },
    {
      id: "moving",
      title: "Moving pages",
      body: `**Drag and drop** a page in the tree. A marker shows where it will land: a line *before* or *after* a page (at that page's depth), or an outline around a page to drop it *inside* (as its last sub-page). Near the bottom of a page whose sub-pages are showing, the line goes just under it: *First in* that page. Held over a folded directory, it opens; near the explorer's top or bottom edge, it scrolls. A page always moves with the pages inside it. Hold \`Ctrl\` while dropping to copy instead of move.

- **To the top level:** drop it on the **note's own row** (it says *To the top level*), or below the last row.
- **To another note:** drop it on another open note's row: it moves to the end of that note (\`Ctrl\`: a copy). Each note keeps its own undo.
- **Several at once:** drag one of the picked pages (\`Ctrl\`-click to pick) and they all go, in their order.
- **Where it can't go** — a directory into one of its own pages, or deeper than seven levels — the marker turns red and says why, and the drop does nothing.
- \`Esc\` while dragging calls the drag off.

Other ways:

- **Move to…** in the page menu (and for several selected pages): a list of every directory and page of the note, *The top level* first, and the other open notes; type to search.
- **Cut and paste:** \`Ctrl X\` on a row (or **Move and copy › Cut**), then \`Ctrl V\` on another row (or **Paste here**): a directory takes the pages inside, a page takes them after it, the note's row takes them to the top level (**Paste at the top level** in its menu). The cut rows fade until the paste; \`Esc\` forgets the cut.
- The page menu's **Move and copy ›** submenu: Up, Down, Into the page above, Out one level (also \`Alt Shift ↑ ↓ → ←\`). Up on a first sub-page, or Down on a last one, steps out of its parent, so the keys reach any place.
- **Copy page** and **Paste after it** in the page menu's **Copy and paste ›** submenu, which also works between notes in different tabs.
- Drag a page from the tree onto the document area to show it in a [split pane](doc:split-view/splitting); hold \`Shift\` to drop its blocks between blocks of the page instead.

Every move is one undo step (\`Ctrl Z\`).`,
    },
    {
      id: "renaming",
      title: "Renaming",
      body: `- **Double-click** a page in the tree to rename it in place: Enter keeps the new name, Esc gives up.
- \`F2\` with the tree focused, or **Rename** in the page menu, opens a dialog with the name (and, for a directory, its kind).
- On the page itself, click its title and type.

\`F2\` outside the tree and outside any text renames the **note** (the name in the title bar), not the page. On a file or folder row of the explorer, double-click or \`F2\` renames it on disk.`,
    },
    {
      id: "multi-select",
      title: "Selecting several pages",
      body: `- \`Ctrl\`-click pages to add them to the selection; \`Shift\`-click picks every page between.
- Or press the **Select several** button in the explorer's header: every row gets a checkbox, and a click ticks instead of opening.
- \`Ctrl A\` in the tree selects every page shown (the filter narrows it first).

Files and folders of the vault are picked the same way (\`Ctrl\`- and \`Shift\`-click), and one selection can hold pages and files together.

While things are selected, a bar at the foot of the sidebar says what ("3 pages, 1 file selected") and offers the actions that fit: for pages **Knowledge graph from these**, **Create a graph from them**, **Export…** and **Delete…**; for files **Knowledge graph from these**, **Move to…** and **Delete…**; **More actions** has the rest (Move to… for pages, Show them in the graph view, Duplicate, Copy links, Clear the selection). Right-clicking a selected row gives the same menu, and so does the command palette's **Selection** group. \`Esc\` or the **×** ends the selection. Deleting files moves them to the Trash, after the same confirmation.`,
    },
    {
      id: "deleting",
      title: "Deleting",
      body: `**Delete…** in the page menu, \`Delete\` in the tree, or Delete on the selection bar. Noter always asks first, naming what will go and warning when pages inside it go too ("This also deletes the 4 pages inside it"). **Cancel** has the focus, so Enter is safe.

A delete is one undo step: \`Ctrl Z\` brings the pages back, opens the page that came back and marks it in the explorer. Nothing is removed from disk until you save.`,
    },
    {
      id: "page-menu",
      title: "The page menu",
      body: `Right-click a page in the tree, or click its **⋯**, for:

- **New inside** (on a page) or **New … here** and **New from a template** (on a directory);
- **Rename** (\`F2\`), **Duplicate** (with the pages inside);
- **Move to…**: any directory or page of the note, or its top level, from a list you can search;
- **Move and copy ›**: Cut, Paste here, Up, Down, Into the page above, Out one level;
- **Copy and paste ›**: Copy page, Paste after it;
- **Export and import ›**: export the page and everything under it (Markdown folder, one Markdown file, a note of its own, PDF, Word), or import into it. See [A branch of the tree](doc:import-export/branch);
- **More ›**: make it a directory or a plain page, its print role (body, front matter, cover), Landscape or Portrait, print or hide its title;
- **Delete…**.`,
    },
    {
      id: "outline",
      title: "The outline under the open page",
      body: `Under the page in front, the tree lists its headings and drawings, indented by level. Click one to scroll there. The **Headings under the open page** button in the explorer's header hides or shows this outline; the choice is remembered. \`Ctrl R\` jumps to a heading by name from anywhere (see [Go to](doc:search/go-to)).`,
    },
    {
      id: "sidebar-size",
      title: "Sidebar width",
      body: `Drag the sidebar's right edge to make it wider or narrower (from 180 pixels up to 45% of the window). The width is remembered. Double-click the edge to go back to the default. The edge can also be focused with Tab and moved with the arrow keys. \`Ctrl \\\` hides the sidebar altogether.`,
    },
    {
      id: "files-tab",
      title: "The explorer and the vault",
      body: `The explorer shows the **vault folder**: \`~/Noter\` unless you choose another in [Settings › Files](doc:settings/files), for example an Obsidian vault. **File › Open folder…** opens another one, as do \`noter <folder>\` in a terminal and *Open with › Noter* in the file manager. It lists folders and every file in them, except hidden ones and \`node_modules\`.

- Click a note to open it in a tab (or bring its tab to the front); the note in front is highlighted and unfolds into its pages. A Markdown file or a canvas opens as a new, untitled note: Noter never writes over a \`.md\` or \`.canvas\` file. A file Noter does not read (code, a picture) opens in its own application; a program is never started, its folder is shown instead.
- The header: **+** (New note file, New folder — in the folder you last clicked, which the menu names — besides the kinds of page) and **⋯** (Refresh, Reveal in file manager, Change vault folder).
- **New at the vault's top:** the vault's heading (its folder's name, above its folders) has **New note file** and **New folder**; a folder's row has **+** for a note or a folder inside it. A new folder appears at once, named "New folder" and in rename mode: type its name, Enter.
- Right-click a folder for New note, New folder, New from a template, Cut, Paste here, Rename, Show in file manager, Copy the path; a file for Open, Cut, Paste here, Rename, Show in file manager, Copy the path, Open to the side, Move to… and Delete…; the empty space for the vault's top folder.
- **Moving files and folders** (real moves on disk; links to them are offered an update first; open notes follow their file):
  - drag onto a folder to move inside it (a shut folder opens while held), or onto the **vault's heading** or the empty space below the rows to move to the vault's top; the row says where (*Move into Projects*), or in red why not (a folder can't go inside itself);
  - **Move to…** in the menu: every folder, the vault's top first; type to search;
  - \`Ctrl X\` on a row, \`Ctrl V\` on a folder (or a file: into its folder), or **Cut** / **Paste here** in the menus;
  - picked rows (\`Ctrl\`- or \`Shift\`-click) move together.
- A name already taken where it goes is never written over: the toast says so and offers **Keep both** (it lands as "Name 2").
- Every move and rename has **Undo** on its toast, and \`Ctrl Z\` on a file row undoes the last one. Double-click or \`F2\` renames.
- The list keeps up with the disk: files that other programs add, remove or rename appear within about a second while Noter is in front (very large vaults, over 10,000 files, are read again when the window comes to the front instead). **⋯ › Refresh** reads the folder at once.
- Keys: \`↑\` \`↓\` move, \`→\` opens a folder, \`←\` closes it, Enter opens.

\`Ctrl Alt P\` opens any file of the vault by name, from anywhere.`,
    },
  ],
};

export const pageTypes: DocChapter = {
  id: "page-types",
  title: "Page types",
  icon: "lucide:shapes",
  summary: "Page, Drawing, Diagram, Graph, Directory, Project plan, Daily note and Kanban board.",
  sections: [
    {
      id: "overview",
      title: "Kinds of page",
      body: `Every page is the same thing underneath (a title, properties and blocks), but the **+** menu starts each kind differently:

| Kind | What it is | Made with |
| --- | --- | --- |
| [Page](doc:page-types/page) | Blocks of text, tables, code, pictures, anything | **+ › Page** |
| [Drawing](doc:page-types/drawing) | An Excalidraw whiteboard filling the page | **+ › Drawing** |
| [Diagram](doc:page-types/diagram) | A diagram edited in the studio, landscape | **+ › Diagram** |
| [Graph](doc:page-types/graph) | A map of pages and their links | **+ › Graph** |
| [Directory](doc:page-types/directory) | Holds pages; has a kind (Project, Module…) | **+ › Directory** |
| [Project plan](doc:page-types/project-plan) | A Gantt plan, landscape | **+ › More › Project plan** |
| [Daily note](doc:page-types/daily-note) | Today's page under *Journal* | **+ › More › Daily note**, \`Ctrl Alt D\` |
| [Kanban board](doc:page-types/kanban) | Cards in columns | The **Kanban board** template, or the block |

Because they are all pages, any of them can also hold other blocks, and any block can go on an ordinary page: a diagram, a canvas, a graph, a plan or a board is also a **block**.`,
    },
    {
      id: "page",
      title: "Page",
      body: `The everyday page: a stack of blocks. Choose **Blank**, or one of the templates, which fill in headings, hints and properties (status, owner, date…). Everything about writing is in [Writing](doc:writing/blocks).`,
    },
    {
      id: "drawing",
      title: "Drawing (Excalidraw)",
      body: `A **Drawing** page holds one canvas and nothing else, and fills the whole document area with no paper or margins. It is [Excalidraw](https://excalidraw.com), embedded and working offline:

- tools for rectangles, diamonds, ellipses, arrows, lines, free drawing, text, images, the eraser, the laser pointer and frames (number keys pick a tool; \`?\` inside the canvas lists its keys);
- a hand-drawn or clean look, strokes, fills and fonts from the properties panel;
- arrows that bind to shapes and follow them, labels on arrows, elbow arrows;
- **More tools › Mermaid to Excalidraw**: paste a flowchart, sequence or class diagram and get editable shapes;
- charts from spreadsheet cells pasted on the canvas;
- pictures dropped on it or pasted with \`Ctrl V\`;
- a shape library shared by every canvas; \`.excalidrawlib\` files can be dropped on it;
- light or dark, following the app.

The canvas menu (☰) exports **PNG**, **SVG**, **HTML** or **PDF**. In the note's own file, its PDF, Word and Markdown exports, each canvas is a picture.

**Undo**: inside the canvas, \`Ctrl Z\` is Excalidraw's own undo, one stroke at a time. In the note, a spell of drawing is one undo step. \`Ctrl S\` saves as usual while you draw.

A **canvas block** is the same thing placed among other blocks (**/ › Canvas**). The page shows a preview; double-click it, or **Open canvas**, to draw over the document area, and **Done** to come back.`,
    },
    {
      id: "diagram",
      title: "Diagram",
      body: `A **Diagram** page is a landscape page with one diagram block, which opens in the **diagram studio**: nodes in 21 shapes (BPMN events, gateways and subprocesses included), zones and swimlanes, ERD entities with typed fields, equipment racks, legends, and links that are straight, right-angled, curved or zigzag, with labels and arrowheads. More than 1,500 icons are built in (Cisco, network, cloud, AWS, Lucide, Material, brands). See [Diagrams](doc:writing/diagrams).

Prefer text? A code block in \`mermaid\`, \`plantuml\` or \`c4\` draws its diagram from text instead. See [Mermaid](doc:writing/mermaid).`,
    },
    {
      id: "graph",
      title: "Graph",
      body: `A **Graph** page holds a picture of pages and the links between them, saved with the note and printed with it. Its bar has **Pages…** (choose the pages, or *Every page*, so the graph keeps up as pages are added), the layout (links, tags, trees), and **Open in graph view** to explore the same pages live. Click a page's dot to go to it.

Created inside a directory, it starts with the pages of that directory. You can also select pages in the tree and choose **Create a graph from them**. See [Graph pages](doc:graph/graph-pages).`,
    },
    {
      id: "directory",
      title: "Directory",
      body: `A page that holds pages, with a kind you name (Project, Module, Epic…). See [Directories and kinds](doc:pages/directories). Right-click it to add pages straight inside it.`,
    },
    {
      id: "project-plan",
      title: "Project plan",
      body: `A landscape page with a Microsoft Project-style plan: a task sheet and Gantt chart, links, resources, calendars and baselines. The page shows the chart as it prints; double-click it, or **Open planner**, to edit it in the full-window planner. See [Projects](doc:projects/overview).`,
    },
    {
      id: "daily-note",
      title: "Daily note",
      body: `\`Ctrl Alt D\` (or **File › Today's daily note**, or **+ › More › Daily note**) opens today's page, titled with the date (\`2026-12-16\`), under a top-level directory called *Journal*. The first time, the *Journal* directory is made for you; if today's page already exists, it simply opens.

While writing, type \`@\` to insert a date (Today, Tomorrow, Yesterday, or *Pick a date…*). See [Mentions and dates](doc:writing/mentions).`,
    },
    {
      id: "kanban",
      screenshot: { name: "board", caption: "Cards show their labels and checklist progress. Drag a card across the board to change its column." },
      title: "Kanban board",
      body: `A **Kanban board** shows tasks as cards in columns (by default *TO DO*, *IN PROGRESS* and *DONE*). Make one with the **Kanban board** template, or as a block (**/ › Kanban board**) on any page.

- **Drag a card** to another column or another place in its column. **Add a card** at the foot of a column; **Add column** at the end of the board. Drag a column's head to reorder it, double-click it to rename it, and use its menu to move or delete it.
- **Click a card** to open its details: a title, a description, a deadline, labels, subtasks of any depth (with progress), comments and attachments.
- **Keyboard**: a card takes the focus; Enter or Space opens it, the arrow keys move between cards, \`Ctrl ←\` \`→\` moves it to the column before or after, \`Ctrl ↑\` \`↓\` within its column. The same moves are in a card's right-click menu.

A [Base](doc:writing/bases) can also be shown as a board (its **Board** layout): then the cards are **pages**, the columns are the values of a property (\`status\` unless you pick another; not the built-in Level, Blocks or Words), and moving a card changes that property on the page. The *DoD tracker* template uses this: work items as pages, each with its Definition of Done as a checklist.

Printed, a board is its columns side by side.`,
    },
  ],
};
