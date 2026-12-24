/**
 * Documentation: Getting started, and The window.
 * Bodies are Markdown (see ../render.ts); `doc:` links name other sections.
 */
import type { DocChapter } from "../types";

export const gettingStarted: DocChapter = {
  id: "getting-started",
  title: "Getting started",
  icon: "lucide:compass",
  summary: "What Noter is for, how notes are kept, and your first page.",
  sections: [
    {
      id: "what-is-noter",
      title: "What Noter is",
      body: `Noter is a desktop app for **writing pages quickly and getting them reviewed**: design documents, decisions and the notes around them.

- **Start a page in a second**, blank or from a template: an ADR, a high- or low-level design (HLD, LLD), business requirements (BRD), a runbook, an API spec, a test plan, meeting notes… See [Templates](doc:templates/overview).
- **Build it from blocks**: text, headings, lists and to-dos, quotes, code, tables, pictures, and diagrams. Diagrams can be **code** (Mermaid, PlantUML, C4 in the Structurizr DSL) that stays text and diffs well, drawn in the **diagram studio** (networks, clouds, ERDs, racks, BPMN), or sketched on an Excalidraw **canvas**. Boards and plans are blocks too, for the work around a design. See [Writing](doc:writing/blocks).
- **Comment on paragraphs** the way you would in Word: select words, add a comment, reply and resolve in the margin, then share the file for review. See [Review and comments](doc:writing/comments).
- **Link it all into a knowledge graph**: \`[[links]]\` and @mentions between pages, backlinks, unlinked mentions you can link with one click, pages related by what they say, and a graph of the whole vault. See [Links between pages](doc:writing/links) and [Graph view](doc:graph/graph-view).

Everything stays in a **local vault of plain files** on your computer (\`~/Noter\`, or an Obsidian vault). A note is one \`.noter.html\` file, an ordinary web page with the note's data inside it: open it in any browser, print it, or open it in Noter again to keep editing. Markdown files in the vault open too. Pictures and drawings are stored inside the file, so there is no folder of attachments to lose. There is no account, no cloud and no telemetry. How it fits together: [How Noter works](doc:how-it-works/overview).

Try [the illustrated tutorials](doc:tutorials) with an editable practice note.`,
      screenshot: { name: "hero", caption: "An ADR being written: Context and Decision paragraphs, an @mention, a Mermaid sequence diagram, and review threads in the margin beside the words they are about." },
    },
    {
      id: "draft-to-review",
      title: "From a draft to a reviewed document",
      body: `A typical design document, end to end:

1. **Start it.** In the explorer, right-click the project's directory › **New from a template** › *Architecture decision record* (or HLD, LLD, BRD, Runbook…). The page arrives with its headings, grey hints and properties (status, owner, date) filled in. Unsaved work is kept as a draft until you save.
2. **Write.** Click anywhere on the page and type; \`/\` adds any block. Paste the sequence as \` \`\`\`mermaid \`, keep the C4 model as Structurizr text, or double-click a diagram to draw it in the studio.
3. **Link.** Type \`[[\` to link the HLD, \`@\` to mention a page or a date. The page's foot shows what links here and what mentions it without a link yet.
4. **Review.** Select a paragraph and press \`Ctrl Alt M\` to comment. Save (\`Ctrl S\`) and share the file, or commit it: reviewers open it in Noter, reply and resolve.
5. **Keep track.** A [base](doc:writing/bases) lists every decision by status; the [graph](doc:graph/graph-view) shows how the designs refer to each other; [Find in notes](doc:search/find-in-notes) searches the whole vault.
6. **Hand it on.** Export a PDF or Word document with a preset (see [Import and export](doc:import-export/formats)), or a Markdown vault.`,
      screenshot: { name: "template-adr", caption: "New page from a template: the Architecture decision record selected, with its headings and properties previewed on the right." },
    },
    {
      id: "notes-and-vault",
      title: "Notes, pages and the vault",
      body: `Three words come up everywhere in Noter:

| Word | What it is |
| --- | --- |
| **Note** | One file (\`.noter.html\`). It opens in a tab. A note holds pages. |
| **Page** | One page of a note: a title, properties, and blocks. Pages nest inside pages to any depth, and a page can be a **directory** with a kind you name, such as *Project* or *Module*. |
| **Vault** | A folder of notes on disk. It is \`~/Noter\` unless you pick another folder, for example an Obsidian vault. The sidebar's explorer shows it, with the open note's pages under it. |

The sidebar shows one tree, the *explorer*: the folders and note files *on disk*, and under the note in front, the pages *inside* it. See [The sidebar](doc:window/sidebar).

A note can hold a whole project (Project › Module › Page), or you can keep one note per topic in the vault and link between them. Both work; most people mix them.`,
    },
    {
      id: "first-note",
      title: "Your first note",
      body: `1. Press \`Ctrl N\` for a new note, or \`Ctrl Shift T\` to start from a template (meeting notes, an ADR, a design document…). See [Templates](doc:templates/overview).
2. Click the title at the top of the page and give it a name. \`F2\` renames the note itself (the name in the title bar).
3. Start typing. Press \`/\` on an empty line to pick a block: a heading, a list, a table, a code block, a diagram, a Kanban board and more. Markdown works as you type: \`# \` makes a heading, \`- \` a list, \`[ ] \` a to-do. See [Writing](doc:writing/blocks).
4. Add pages with the **+** at the top of the explorer, or \`Ctrl Alt N\`. See [Creating pages](doc:pages/creating).
5. Press \`Ctrl S\` to save. The first time, Noter asks where; \`~/Noter\` is a good place, because the explorer and Find in notes look there.

For a guided project, open [Hands-on tutorials](doc:tutorials) and choose **Open practice note**. **File › Open sample** opens the separate welcome note.`,
    },
    {
      id: "saving",
      title: "Saving and drafts",
      body: `**\`Ctrl S\` writes the file.** Nothing is written to your note file until you save it. \`Ctrl Shift S\` saves under another name or format, and **File › Save every open note** saves them all.

**A name that is taken.** Saving or exporting under a name another file has never replaces it by itself. Noter asks: **Save as “Name 2”** keeps both, **Replace** puts yours in its place (what it held is lost), and **Cancel** goes back to pick another name.

**Drafts keep your work safe in between.** While a note has unsaved changes, Noter keeps a copy of it as a *draft* (in \`~/Noter/drafts\`), written a moment after you stop typing. If Noter closes or the computer goes down, the next start brings every unsaved note back in its tab, still marked unsaved. Saving, closing the note, or undoing back to the saved state removes its draft. It is on by default: [Settings › General](doc:settings/general) turns it off.

If a draft cannot be written (a full disk, a folder that is read-only), Noter says so once, and closing the window asks about each unsaved note instead of closing at once.

**When another program changes the file.** After a \`git pull\`, or when a sync tool or another editor writes a note you have open, Noter notices as you come back to its window. A note with nothing unsaved shows the new version, and **Undo** brings the old one back. A note with unsaved changes stays as it is: Noter tells you, and \`Ctrl S\` asks first. **Save mine as a copy** keeps both versions, **Show what changed** puts them side by side, and **Save over it** replaces the other one with yours.

**Sessions.** Noter also reopens the notes that were open last time, each on the page it was on, and the split view layout (see [Split view](doc:split-view/overview)). This is also a switch in Settings › General.

**Workspaces.** To keep a set of notes together, **File › Workspace › Save the open notes as a workspace** writes them (each on its page, the one in front, the split layout) to a \`.noter-workspace\` file you name. **File › Workspace › Open workspace** opens them all again; a note already open is brought forward with its edits. Only saved notes go into a workspace.

Other things worth knowing:

- An unsaved note shows a dot in its tab and in the title bar.
- **File › Discard changes (revert to saved)** throws away what you changed since the last save. Undo brings it back.
- Closing a note with unsaved changes asks Save, Don't save or Cancel. **Close all** asks for each unsaved note in turn.
- **File › Reveal in file manager** shows where the note is on disk.`,
    },
    {
      id: "opening-files",
      title: "Opening Word, PDF and spreadsheet files",
      body: `**File › Open** (\`Ctrl O\`) also takes documents Noter did not write, and so does dropping one on the window. Each opens as a **new note in its own tab**, titled after the file, with the content as blocks you can edit. A \`.docx\`, \`.csv\` or \`.tsv\` is then **saved back to itself** (\`Ctrl S\`): Word asks once whether to write the .docx or make a Noter note instead, since some things (embeds, plans) have no place in Word; a CSV keeps its delimiter, line ends, encoding and BOM, and every cell you did not change as it was. The other formats save as a \`.noter.html\` and leave the original alone. The formats come from the **Word**, **CSV** and **PDF** plugins: with one turned off in Settings › Plugins, opening such a file says which to turn on.

| File | What you get |
| --- | --- |
| Word \`.docx\` | Headings (Title and Heading 1–3; deeper ones become level 3), paragraphs with bold, italic, underline, strike-through and links, bulleted and numbered lists with their levels, tables, pictures, footnotes and endnotes (numbered in the text, listed at the end), and review comments with their replies, in the margin beside their words |
| Old Word \`.doc\` | The same, when LibreOffice is installed (it converts the file first); with only \`catdoc\`, the text as paragraphs |
| \`.rtf\` | Paragraphs, bold, italic, underline, links, headings, lists, simple tables, and PNG or JPEG pictures |
| \`.pdf\` | Headings where the type is larger than the body's (levels by size), paragraphs joined across lines and page breaks, running heads and page numbers left out; lines starting with a bullet or a number become lists |
| \`.csv\`, \`.tsv\` | A table; the delimiter (comma, semicolon, tab or pipe), quotes and a UTF-8 BOM are worked out, and the first row is the header when it looks like one |
| Excel \`.xlsx\`, \`.xlsm\` | A table per sheet, with the sheet's name above it when there are several |

A CSV or workbook whose columns are a task list (a name column plus Duration, Predecessors, Resource names, % complete, WBS or Outline level, or both Start and Finish) still opens as a **project plan**, as **Project › Open a Microsoft Project file** does. A table is cut after 2,000 rows or 100 columns, and all the tables of one file, or the rows of a plan in a workbook, after 200,000 cells; the message says so. A file that unpacks to more than 256 MB is not opened.

Nothing extra is needed except for old \`.doc\` files, which need **LibreOffice** or **catdoc**. For PDFs, \`pdftotext\` (from poppler-utils) is used when it is installed and Noter's own reader otherwise. A scanned PDF has no text to read. If a file cannot be read, the message names it and says why.`,
    },
    {
      id: "help",
      title: "Finding your way",
      body: `- **This documentation**: **Documentation** in the menu bar, or \`Shift F1\` (\`F1\` is the shortcut sheet). The search box at the top of the contents (\`Ctrl F\` while it is open) filters every section.
- **The command palette**: \`Ctrl Shift P\` lists every command by name, with its shortcut. Type a few letters of what you want. See [The command palette](doc:search/palette).
- **The shortcut list**: \`?\` (when you are not typing), or **View › Keyboard shortcuts**. The same list is in [Keyboard shortcuts](doc:keyboard/all).
- **Right-click** almost anything (words, a block, a page in the sidebar, a tab) to see what it offers.
- **Settings**: the **Settings** item in the menu bar, or \`Ctrl ,\`. Each section has a **Docs** button that opens its page here.`,
    },
  ],
};

export const theWindow: DocChapter = {
  id: "window",
  title: "The window",
  icon: "lucide:layout-dashboard",
  summary: "Where everything is: menu bar, tabs, sidebar, the page, the status bar and the overlays.",
  sections: [
    {
      id: "overview",
      title: "The parts of the window",
      body: `From top to bottom, the window has a **title bar** with the menus, a row of **tabs** (one per open note, shown when more than one is open), the **sidebar** on the left beside the **document area**, and a **status bar** at the foot.`,
      screenshot: { name: "editor", caption: "The explorer on the left shows the pages and headings in Harbor checkout. The editor on the right shows Launch brief." },
    },
    {
      id: "menu-bar",
      title: "The menu bar",
      body: `The title bar is drawn by Noter itself. It holds the menus, the note's name (click it, or press \`F2\`, to rename the note), its file name, and the window buttons. Drag the empty part of the bar to move the window.

| Menu | What is in it |
| --- | --- |
| **File** | New note (\`Ctrl N\`), new note from a template (\`Ctrl Shift T\`), add a page or directory (\`Ctrl Alt N\`), today's daily note (\`Ctrl Alt D\`), open, import, recent notes, save, page setup, every export, close and quit. |
| **Edit** | Undo and redo, find and replace on the page, Find in notes, and the block commands: cut, copy, paste, duplicate, delete, move up and down. In the diagram studio it acts on the drawing. |
| **Insert** | Every kind of block, the diagram and sequence starters (network, campus, flow, cloud, ERD, BPMN, racks; sign-in, write path, retry), a plan from a file, an embed, a base, and a new page. |
| **Project** | Project plans: new plan, open a Microsoft Project file, open the planner for a plan in this note, the plan exports, and a check of whether \`.mpp\` files can be opened here. |
| **View** | **Go to** (a page, a heading, a file in the vault; the next and previous page), the next and previous note, diagram zoom, split view, the graph view, the theme, the command palette, the sidebar, interface size, and the shortcut lists. |
| **Documentation** | This page (\`Shift F1\`). |
| **Settings** | The settings page (\`Ctrl ,\`). See [Settings](doc:settings/overview). |

Every menu entry is also a command in the [command palette](doc:search/palette), so you can run any of them by name.`,
    },
    {
      id: "tabs",
      title: "Tabs",
      body: `Each open note has a tab. The bar appears when two or more notes are open.

- Click a tab to bring it to the front. \`Ctrl Tab\` and \`Ctrl Shift Tab\` step through them, and \`Ctrl 1\` … \`Ctrl 9\` jump to one.
- With many notes open, the bar scrolls sideways (the mouse wheel scrolls it too); the tab in front is always scrolled into view, and the **+** stays at the end.
- A dot on a tab means unsaved changes. The **×** closes it (\`Ctrl W\` closes the note in front).
- Right-click a tab for Save, Save as, Copy the file path, Reveal in file manager, Close, Close the others, Close all and Close the ones to the right.
- Drag a tab onto the document area to show it beside the note in front. See [Split view](doc:split-view/splitting).
- The **+** at the end of the bar makes a new note.`,
    },
    {
      id: "sidebar",
      title: "The sidebar",
      body: `The sidebar is one tree, the **explorer**:

- **Open notes** at the top: every note open in a tab, in tab order, each with a **×** to close it (a middle-click closes too). Click the heading to fold the group away; with many notes open it scrolls on its own, so the vault stays in view.
- Then the [vault folder](doc:pages/files-tab) on disk: its folders and every file in them. Click a note to open it; a file Noter does not read opens in its own application. Files that other programs add, remove or rename show up within about a second while Noter is in front.
- The note in front unfolds into its **pages and directories**, right under its row; the caret beside it folds them away. Under the open page, its headings and drawings form an *outline*; click one to jump there. All about the pages in [Pages and directories](doc:pages/tree).

The header shows the vault's name and small buttons: **+** to add a page, a directory, a note file or a folder; select several; fold every directory; show or hide the headings under the open page; and **⋯** for the vault (Refresh, Reveal in file manager, Change vault folder). The filter box below narrows files and pages together.

\`Ctrl \\\` hides or shows the sidebar. Drag its right edge to make it wider or narrower (double-click the edge to reset it). See [Sidebar width](doc:pages/sidebar-size).`,
    },
    {
      id: "rail",
      title: "The slim bar (sidebar hidden)",
      body: `When the sidebar is hidden (\`Ctrl \\\`, or **View › Show or hide the sidebar**), a slim bar stays where it was, with a button to show the sidebar again. That way the sidebar is always one click away, even on a narrow screen.`,
    },
    {
      id: "document-area",
      title: "The document area",
      body: `The page in front fills the document area. From top to bottom:

- **The breadcrumb**: the directories above the page (\`Project › Module › Page\`). Click one to go there.
- **The title** of the page. Click to edit it.
- **Properties**: typed fields such as status, owner or date. See [Properties](doc:writing/properties).
- **The blocks**. Click in one to write. Right-click it for its menu: move, copy, delete, turn into another kind. Click on empty space, even below the last block, to write there. **+ Add a block** at the end of the page opens the [block picker](doc:writing/block-picker).
- **At the foot**: the pages that link here (backlinks), the pages that mention this page's title without a link (with **Link it** to make the link), and **Related pages** that share its most telling words. See [Links between pages](doc:writing/links).

By default the page uses the whole width of the document area. **Settings › Appearance › Page width › Paper** shows it at its printed width instead.`,
    },
    {
      id: "status-bar",
      title: "The status bar",
      body: `The bar at the bottom shows where the note is saved ("Not saved yet" for a new one), and a summary: the number of pages, words, diagrams and plans in the note. In the diagram studio and the planner it shows a tip for the mouse instead.`,
    },
    {
      id: "overlays",
      title: "Editors that open over the page",
      body: `Some things open over the document area. The title bar, tabs and sidebar stay where they are, and \`Esc\` (or the **×** at the top right) goes back to the page.

| What | How it opens |
| --- | --- |
| **Diagram studio** | Double-click a diagram block, or **Edit diagram** on it. See [Diagrams](doc:writing/diagrams). |
| **Planner** | Double-click a project plan, or **Open planner**. See [The planner](doc:projects/planner). |
| **Canvas** | Double-click a canvas block, or **Open canvas**. A Drawing page is a canvas that fills the page. See [Drawing](doc:page-types/drawing). |
| **Graph view** | \`Ctrl G\`, \`Ctrl Shift G\`. See [Graph view](doc:graph/graph-view). |
| **Settings** | \`Ctrl ,\` or the menu bar. |
| **Documentation** | \`Shift F1\` or the menu bar. Opening Settings closes it, and the other way round. |

Clicking a page in the sidebar also closes Settings and the documentation.`,
    },
    {
      id: "responsive",
      title: "Window size and zoom",
      body: `- **Interface size**: \`Ctrl +\` and \`Ctrl −\` make everything bigger or smaller (70% to 160%), \`Ctrl 0\` goes back to 100%. It is also in [Settings › Appearance](doc:settings/appearance).
- **Tile the window** by dragging the space beside the note name. On GNOME with Tiling Shell, hold your configured tiling key while dragging and release over a zone. Drag the same strip to move it back. The name itself opens Rename.
- **Narrow windows** collect the menus under **Menu**. In the smallest tiles, the explorer shrinks to a rail. Click its panel icon to reopen it. Widening the window restores your usual sidebar preference.
- To arrange pages inside one window, use [Split view](doc:tutorials/split).
- The window opens large, centred on the screen. Resize it from its edges and corners; double-click the title bar to maximise it or bring it back.`,
    },
  ],
};
