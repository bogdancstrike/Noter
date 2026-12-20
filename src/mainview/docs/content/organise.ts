/**
 * Documentation: Templates, Search, Graph, Projects, Import and export,
 * Split view.
 */
import type { DocChapter } from "../types";

export const templates: DocChapter = {
  id: "templates",
  title: "Templates",
  icon: "lucide:layout-grid",
  summary: "Every built-in template, your own templates, placeholders and defaults.",
  sections: [
    {
      id: "overview",
      title: "Using a template",
      body: `A template is a ready-made note or page: headings, hints in grey, tables and typed properties (status, owner, date…) so [Bases](doc:writing/bases) can index what you write.

- **File › New note from a template…** (\`Ctrl Shift T\`) opens the gallery: search, categories on the left, and a preview of the pages, headings and properties on the right. Pick one, name the note, press Enter. Tick **Use for every new note** to make it what \`Ctrl N\` makes.
- **New page from a template**: **+ › Page** opens the same gallery for one page (Blank is selected first). See [New page from a template](doc:templates/new-page).
- **Quick create**: the common ones (ADR, HLD, LLD, test case, meeting notes, runbook) are one click away in the "+" and right-click menus of the sidebar.`,
    },
    {
      id: "built-in",
      title: "The built-in templates",
      body: `These come with Noter (plugins can add more; they are listed here too):`,
      generated: "templates",
    },
    {
      id: "new-page",
      title: "New page from a template",
      body: `**+ › Page** (or **New inside** on a page, or **New page here** on a directory) asks for a name and offers **Blank** (selected first) or any template, with the same preview. A template made for whole notes fills a single page; one with several pages puts them under the new page.

To have new pages start from something other than Blank, set **Settings › Templates › New pages start from**.`,
    },
    {
      id: "your-own",
      title: "Your own templates",
      body: `- **File › Save as a template…** saves the note in front as a template, under the name you give. It appears in the gallery under **Yours**.
- **Settings › Templates › New page template** starts a small template and opens it as a note: add pages, properties, headings and hints, then save it (\`Ctrl S\`).
- Each of your templates is an ordinary note in \`~/Noter/templates\`. Settings › Templates lists them with **Edit** and **Delete**; you can also open and edit the files directly.`,
    },
    {
      id: "placeholders",
      title: "Placeholders",
      body: `In your own templates, these are filled in when a note or page is made from the template:

| Placeholder | Becomes |
| --- | --- |
| \`{{date}}\` | Today, as \`2026-12-16\` |
| \`{{longdate}}\` | Today in words, such as *Wednesday 16 December 2026* |
| \`{{time}}\` | The time, such as \`09:30\` |
| \`{{weekday}}\` | The day of the week |
| \`{{year}}\` | The year |
| \`{{title}}\` | The new note's title |

They work in titles, text, table cells, properties and labels. Unknown names in braces are left alone. When you save a note as a template, today's date written in it is turned back into \`{{date}}\` (and the same for the long date).`,
    },
    {
      id: "customise",
      title: "Customising a built-in template",
      body: `**Settings › Templates** lists every built-in by category. **Customise** writes an editable copy to \`~/Noter/templates/builtin-<id>.noter.html\` and opens it in a tab. Change it and save (\`Ctrl S\`): from then on, that template makes your version (it shows *customised*). **Edit** reopens your copy; **Reset** deletes it and brings back the built-in.

The switch beside each template hides it from the gallery (and from quick create), for the ones you never use.`,
    },
    {
      id: "defaults",
      title: "Default templates",
      body: `In [Settings › Templates](doc:settings/templates):

- **New notes start from**: what \`Ctrl N\` makes without asking (Blank unless you change it). **File › New note from a template…** always asks.
- **New pages start from**: the template selected first when you add a page.

Both lists offer every built-in and your own templates.`,
    },
  ],
};

export const search: DocChapter = {
  id: "search",
  title: "Search and commands",
  icon: "lucide:search",
  summary: "Find on the page, find in every note, the command palette and Go to.",
  sections: [
    {
      id: "find-bar",
      title: "Find on the page ( Ctrl F )",
      body: `\`Ctrl F\` opens the find bar over the page. Selected words become the query.

| Key | Does |
| --- | --- |
| Enter, \`F3\` | Next match |
| \`Shift Enter\`, \`Shift F3\` | Previous match |
| \`Alt C\` | Match case |
| \`Alt W\` | Whole words only |
| \`Alt X\` | Regular expression (JavaScript syntax) |
| Esc | Close; the caret lands on the current match |

The counter shows "3 of 12", and every match on the page is highlighted. The search follows your edits. It covers the title, text, lists, tables, quotes, code and the words in timelines and other blocks; the drawing inside a diagram is searched by Find in notes. An invalid pattern says "Bad pattern", with the reason as a tooltip.`,
    },
    {
      id: "replace",
      title: "Replace ( Ctrl H )",
      body: `\`Ctrl H\` opens the find bar with a Replace row. Enter in it replaces the current match and moves to the next; \`Ctrl Alt Enter\` replaces every match on the page.

- Each replace is one undo step; **Replace all** is one step for the whole page.
- Only the text changes, never the formatting: replacing inside bold text keeps it bold, and a match across formatting is still found.
- With Regex on, the replacement can use \`$1\`…\`$99\`, \`$<name>\`, \`$&\` (the whole match) and \`$$\` (a dollar sign).
- Diagrams, plans, timelines and embeds are found but not replaced in: they have their own editors.`,
    },
    {
      id: "find-in-notes",
      title: "Find in notes ( Ctrl Shift F )",
      body: `\`Ctrl Shift F\` (or **Edit › Find in notes…**) searches beyond the page, with the same Case, Word and Regex toggles.

**Scope** (remembered; \`←\` \`→\` move between them). A scope that doesn't fit the page in front is greyed out, and its tooltip says why: a page with no pages above or under it is in no project, a top-level page is in no module, and a page outside every directory is in no directory. Then This note is searched instead.

| Scope | Searches |
| --- | --- |
| **Everywhere** (default) | Open notes, every note saved under \`~/Noter\` (5 folders deep) and every note on the recent list |
| Open notes | Every tab |
| This note | Every page of the note in front |
| This project | The top-level directory you are in, and everything under it |
| This module | The second-level directory you are in, and everything under it |
| This directory | The nearest directory (the page itself, or one above it), and everything under it |
| This page | The page in front |
| Folder | The notes saved in a folder (the vault folder, or **Choose…** another) |
| These items | What you picked in the explorer, from **Find in these…** / **Replace in these…** on the right-click menu |

**Results** are grouped by note, then by page (shown as Project › Module › Page), with the kind of text, a snippet and a count. \`↑\` \`↓\` move; Enter or a click opens the result (from disk if needed), with the match selected; \`Ctrl Enter\` opens it and keeps the dialog. After a jump, \`F3\` keeps going on that page.

**Replace across notes** (\`Ctrl Shift H\`, or the ⇄ button): type the replacement, then **Replace…** (it says how much it would change, "Replace 12 in 3 notes…", and is off while nothing matches) shows a preview of every change, grouped by note › page, the old words struck through and the new ones beside them. Every change has a box (and so do pages and notes), all ticked; untick what should stay. The heading counts what will change ("42 replacements in 7 notes").

- **Apply** changes open notes with one undo step each, and saved notes on disk directly: each file is backed up first (in \`~/.cache/noter/replace-undo\`), written in one step, and skipped if it changed since the preview.
- A toast says "Replaced 42 in 7 notes · **Undo**". **Edit › Undo last replace across notes** does the same later. A note or file edited since is left as it is.
- **Preserve case** (\`Alt P\`): "Service" becomes "Api", "SERVICE" becomes "API".
- **Include link targets** (\`Alt L\`): also replace inside links' targets (\`[[Target]]\`, web addresses, Markdown destinations). Off by default, so links never break.
- Only words change, never formatting. Markdown files are changed in their text.

**Renaming keeps links.** When you rename a page that other pages link to by its title (\`[[Old]]\`, \`[[Note#Old]]\`, \`@Old\`, a link that reads "Old"), Noter first says how many links point to it: **Update links** (the default), **Rename only** or **Cancel**, with the list of links folded below. Renaming or moving a file or folder in the explorer does the same for links to it. Updated links can be undone like a replace.

It is fast because every note has a word index, rebuilt only when the note changes (open notes in the app, saved notes keyed by their modification time).`,
      screenshot: { name: "find-in-notes", caption: "Find in notes searched for idempotency key: results grouped by note and page, each with its kind (text, code, table, board card)." },
    },
    {
      id: "masks",
      title: "Include and exclude files",
      body: `The **File mask** box in Find in notes takes comma-separated patterns. A leading \`-\` or \`!\` excludes. For example: \`*.noter.html, -*/archive/*\`.

- A pattern without \`/\` matches the file name; with \`/\`, the path from any folder. A trailing \`/\` means everything in that folder.
- \`*\`, \`**\`, \`?\`, \`[abc]\`, \`[!abc]\` and \`{a,b}\` work. Case is ignored.
- A note that was never saved is matched by its title.`,
    },
    {
      id: "palette",
      screenshot: { name: "palette", caption: "Type highlight to compare language commands. In small windows, names stay visible as the hints disappear." },
      title: "The command palette ( Ctrl Shift P )",
      body: `\`Ctrl Shift P\` (or **View › Command palette**) lists every command Noter has: every entry of the File, Edit, Insert, Project and View menus, the page's own actions, quick create, Go to, Settings sections, these documentation chapters (*Documentation: …*), and every command plugins add.

- Type a few letters, in any order: \`set py\`, \`py set\`, or \`tsb\` for "Toggle sidebar". Matches are fuzzy.
- Recently run commands come first. Each shows its shortcut, if it has one.
- \`↑\` \`↓\` move, Enter runs, Esc closes and leaves everything as it was (the selection too, so a command such as *Text: Sort lines* works on what you had selected).

Plugins add commands here: see [Plugins](doc:plugins/overview).`,
    },
    {
      id: "go-to",
      title: "Go to page, heading or file",
      body: `| Keys | Opens |
| --- | --- |
| \`Ctrl P\` | **Go to page**: every page of the note, by name or directory path |
| \`Ctrl R\` | **Go to heading** on this page (and drawings, tables, code) |
| \`Ctrl Alt P\` | **Open a file from the vault**: notes, Markdown files and canvases in the vault folder |

They are quick pickers like the palette: type to filter, Enter to go. The palette also has *Go to › Tab…* when several notes are open.`,
    },
  ],
};

export const graph: DocChapter = {
  id: "graph",
  title: "Graph view",
  icon: "lucide:share-2",
  summary: "The note's pages and links as a live map, and graph pages that print.",
  sections: [
    {
      id: "graph-view",
      screenshot: { name: "graph", caption: "The whole-note graph shows how the four decisions refer to Order API and Release board." },
      title: "Opening the graph",
      body: `- **View › Graph view** (\`Ctrl G\`): every page of the note.
- **View › Local graph** (\`Ctrl Shift G\`): the page in front and what lies within a few links of it (set the **Depth**, 1 to 5).

Each page is a dot, sized by how many links touch it and coloured by its top-level directory (or by a colour group you define). Links (wikilinks, mentions and embeds) are lines; a mention is dashed; the page tree's parent-to-child edges are faint.

- **Scope**: **This note**, the whole **Vault**, or **Chosen**: select notes, folders or pages in the explorer and choose **Knowledge graph from these**. **Reach** (in Display › Filters) adds the pages 1 to 3 links away; they are drawn dimmer.
- Hover a dot to light up its neighbours. Click it to show the page beside the graph, highlighted, with a **Where it's mentioned** panel listing every place that links to or mentions it (click one to go there). **Open** in its right-click menu goes to the page and closes the graph. Drag a dot to move it.
- The wheel zooms, dragging the background pans, **Fit** frames everything.
- The keyboard: the arrow keys go to the nearest dot that way, Enter opens it.
- **List** shows the same pages as buttons with *Links to* and *Linked from*: the screen-reader way through the graph.
- Esc closes the graph (or clears the filter first).

\`Ctrl G\` and \`Ctrl Shift G\` work when the diagram studio and planner are closed; in the studio, \`Ctrl G\` groups elements.`,
    },
    {
      id: "modes",
      title: "Layouts: links, tags and trees",
      body: `**Layout** switches between:

| Layout | Shows |
| --- | --- |
| **Links** | A live force layout of pages and their links; tags, unlinked mentions and related pages can be added |
| **Tags** | Tags as squares, tied to the pages that carry them |
| **Tree by tags** | A left-to-right tree: tags are branches (\`a\` above \`a/b\`), pages the leaves; untagged pages hang from *Untagged* |
| **Tree by directories** | The page tree: Project › Module › Page |

Click a tag to list its pages and light them up. **Find** lights up matching pages and tags, then pages whose text contains the words; the rest dims. Enter and \`Shift Enter\` step through them. The chosen layout is remembered. See [Tags](doc:writing/tags) for where tags come from.`,
    },
    {
      id: "display",
      title: "The Display panel",
      body: `Everything else is in the **Display** panel, in sections you can fold:

- **Filters**: narrow the dots by title; show, hide, or show only the **orphans** (pages no link touches); tree edges, links and mentions on or off; **Tags as nodes**.
- **What pages say** (in Filters, the Links layout): **Unlinked mentions** draws a dotted line from a page whose text names another page's title without linking it; **Related by content** draws a faint long-dashed line between pages that share distinctive words, and **Related strength** sets how alike they must be (0.1 to 0.9). Both are off until you tick them, count in the bar, and widen the local graph. *Related* compares each page's twenty most telling words (words frequent on the page and rare in the vault, common words of eight languages left out); pages already linked are not drawn twice.
- **Groups**: colour groups, each a query and a colour; a page takes the colour of the first group it matches. Queries: \`tag:#x\`, \`path:Project/Module\`, \`title:text\` or plain text; \`-term\` excludes. Right-click a dot for *Colour its pages (new group)*, *Show local graph*, *Reveal in sidebar* and *Copy link*.
- **Display**: dot and line sizes, arrows, when labels fade as you zoom out, and **Animate**, which grows the graph page by page.
- **Forces**: how strongly dots repel and links pull, for a tighter or looser layout.

These settings are remembered. If your system asks for reduced motion, the layout settles before it is shown and nothing moves on its own.`,
    },
    {
      id: "graph-pages",
      title: "Graph pages and blocks",
      body: `The live graph is for exploring. To keep a picture of a part of the note, add a **Graph page** (**+ › Graph**) or a **Graph block** (**/ › Graph**). It is saved in the note and printed.

- **Pages…** chooses what it shows: tick pages (indented like the tree), or *Every page*, which keeps up as pages are added.
- The layout options match the graph view's.
- Click a dot to go to that page; **Open in graph view** shows the same pages in the live graph.
- Selecting pages in the sidebar and choosing **Create a graph from them** makes a graph page of them and their sub-pages.`,
    },
    {
      id: "analytics",
      title: "Analytics",
      body: `**View › Analytics**, the palette (*Analytics*, *Activity map*, *Network insights*, *Vault health*), or **Analytics for these** on a selection opens a dashboard over the document area. A chip shows its scope: the whole vault or what you chose.

| Tab | Shows |
| --- | --- |
| **Overview** | Notes, pages, words, links, tags and orphans with their trend; words over time; pages created and updated per week; top tags; the most linked pages |
| **Activity** | A calendar of the last year, darker on busier days; streaks and the busiest day |
| **Network** | Clusters of pages that link to each other, gaps between clusters (ideas to connect), hubs and bridges |
| **Health** | A score out of 100 and lists: orphans, broken links, untagged, empty, stale (not updated for a number of days you choose) and duplicate titles |

Click a page anywhere to open it; click a week's bar for its pages, a tag to filter the dashboard, **Show in graph** to see a cluster in the graph, **Select all** to put a list in the selection. Every chart has **View as table**. In the activity calendar the arrow keys move by day and week, Enter lists the day's pages. Esc or the **×** at the top right returns to the note. Everything is computed on this computer.

To keep a piece of it in a page, add an **Analytics block** (**/ › Analytics**, under *Visuals*). Its bar picks the scope (**This note** or **Whole vault**) and the section: **Overview** (pages, words, links, tags and orphans, each with its 26-week trend), **Activity** (the year's calendar, smaller) or **Health** (the score and what each check found). **Open Analytics** opens the full dashboard on the same pages and tab. The numbers are live in Noter; the saved file, a PDF, Word and Markdown get a dated snapshot of the note's own numbers (a whole-vault block is named there instead, as one note cannot know the vault).`,
      screenshot: { name: "analytics-overview", caption: "Analytics for a whole vault: totals with their trend, words over time, pages per week, top tags and the most linked pages." },
    },
  ],
};

export const projects: DocChapter = {
  id: "projects",
  title: "Projects and the planner",
  icon: "lucide:calendar-clock",
  summary: "Microsoft Project-style plans: opening .mpp, the planner's views, editing and saving.",
  sections: [
    {
      id: "overview",
      title: "Project plans",
      body: `A **project plan** is a block that holds a schedule the way Microsoft Project keeps one. On the page it shows the plan's facts (tasks, start and finish, working days, % done, critical tasks) and the chart as it prints, with a bar: **Open planner**, Day / Week / Month, Critical path, Links, Baseline, Columns, Phases only / Expand all.

**Open planner** (or a double-click) opens the full-window **planner** over the document area. Everything about plans is also in the **Project** menu.`,
    },
    {
      id: "opening",
      title: "Starting or opening a plan",
      body: `- **File › New project plan** (\`Ctrl Shift N\`): an empty plan in a new tab, straight in the planner. **New project plan from an example** starts from a small worked plan.
- **Project › New project plan in this note**, **Insert › Project plan**, or **+ › More › Project plan** for a page holding one.
- **File › Open file…** (\`Ctrl O\`) or **Project › Open a Microsoft Project file…** opens \`.mpp\`, \`.mpt\`, \`.mpx\`, MS Project XML, Primavera (\`.xer\`, \`.pmxml\`), ProjectLibre, GanttProject, Excel (\`.xlsx\`) and CSV task lists, each in its own tab. Or drag the file onto the window.
- **Insert › Project plan from a file…** puts a plan from a file into the note you are in.

An Excel or CSV list needs at least a task-name column; Noter finds the others by their headings (Name, Duration, Start, Finish, Predecessors, Resource Names, % Complete, Outline Level or WBS, Deadline, Notes). See [Opening .mpp files](doc:projects/mpp) for what \`.mpp\` needs.`,
    },
    {
      id: "planner",
      screenshot: { name: "planner", caption: "Select a task to see its dates and assignments below the chart. Drag the divider to adjust the task sheet." },
      title: "The planner",
      body: `The planner's bar holds the plan's name (click to rename), the views as tabs, **Undo** and **Redo**, **Discard changes**, **Save** (with a dot while there are unsaved changes), **Export**, **Shortcuts** (\`F1\` in the planner) and the **×** that closes it (or \`Esc\`).

**Gantt chart**: the task sheet on the left and the chart on the right scroll together; drag the bar between them to widen the sheet. The toolbar, in groups: **Add task**, Milestone, Recurring; Outdent, Indent, move up and down, **Outline** (fold, unfold, show levels); Link, Unlink, Split; Delete; then Day / Week / Month, **Critical path**, **Links**, **Baseline** (set, show, clear), **Today**, a filter box and **Details**.

Everything you do is on the note's undo stack, and **Discard changes** puts the plan back as it was last saved (one more undo step, so it can be undone too).`,
    },
    {
      id: "editing",
      title: "Editing like Project",
      body: `Type into the cells as you would in Microsoft Project:

| Column | Examples |
| --- | --- |
| Duration | \`5\`, \`5d\`, \`2w\`, \`1.5d\`, \`4h\`, \`90m\`, \`0\` for a milestone |
| Start, Finish | \`2026-10-19\`, \`19.10.2026\`, \`2026-10-19 13:00\` |
| Predecessors | \`3\`, \`5SS+2d\`, \`7FF-4h\`: rows by number, with the link type and lag |
| Resource Names | \`Ana, Dan[50%]\`: new names become resources |

In the chart: drag a bar to move a task, its right end to change its duration, the handle at its foot for % complete, and its dot onto another task to link them. Double-click a bar for its details, a link for its type and lag. Right-click a row or bar for the task menu.

Keys: \`Insert\` new task, \`Shift Insert\` milestone, \`F2\` rename, \`Alt Shift → ←\` indent and outdent, \`Alt Shift ↑ ↓\` move, \`Ctrl F2\` link the picked tasks, \`Ctrl Shift F2\` unlink, \`Ctrl F\` filter. The full list is under **Shortcuts** in the planner, and in [Keyboard shortcuts](doc:keyboard/all).

Scheduling follows Project: FS, SS, FF and SF links with lag in days or hours; constraints; manual and automatic tasks; calendars with working hours and holidays; deadlines; split and recurring tasks; the critical path and slack after every change; baselines.`,
    },
    {
      id: "views",
      title: "Views",
      body: `| View | Shows |
| --- | --- |
| **Gantt chart** | The task sheet and chart, with a Timeline strip and a task form |
| **Network diagram** | Task boxes in link order, the critical chain in red |
| **Calendar** | A month with the tasks on their days |
| **Resource sheet** | People and things, their rates and calendars |
| **Resource usage** | Hours per person per day, week or month; over-allocation in red |
| **Project & calendars** | The plan's dates, working week, hours and holidays |`,
    },
    {
      id: "saving",
      title: "Saving and exporting plans",
      body: `| Command | Writes |
| --- | --- |
| **Save** (\`Ctrl S\`) | A plan opened from \`.xml\` goes back to that file; a note saves as itself |
| **Save as** | A Noter note (everything) or **MS Project XML** |
| **Export MS Project XML** | For Microsoft Project, ProjectLibre, GanttProject |
| **Export Excel workbook** | Tasks (phases grouped), Resources, Calendar |
| **Export CSV task list** | Project's columns; opens back in Noter |
| **Export a picture** | PNG or SVG of the Gantt, Timeline, Network, Calendar or Usage view |
| **Export PDF**, **Export Word document** | The note, with the plan in it |

Binary \`.mpp\` cannot be written by any open tool: save as MS Project XML, which Microsoft Project opens without loss, and use *Save as \`.mpp\`* there if someone needs the binary file.`,
    },
    {
      id: "mpp",
      title: "Opening .mpp files",
      body: `MS Project XML, Excel and CSV plans open with nothing extra. Binary files (\`.mpp\` above all, and \`.mpt\`, \`.mpx\`, \`.xer\`, \`.pod\`, \`.gan\`) are read with MPXJ, which needs:

- **Java 11 or newer** (\`sudo apt install default-jre\`);
- the reader's environment, which the installed app sets up itself the first time (with \`uv\`, downloading its packages once). In a source checkout: \`cd tools/mpp && uv sync\`.

**Project › Can Noter open .mpp files here?** checks both and says what is missing.`,
    },
  ],
};

export const importExport: DocChapter = {
  id: "import-export",
  title: "Import and export",
  icon: "lucide:arrow-left-right",
  summary: "PDF, Word, Markdown, Obsidian vaults, JSON Canvas, project files and printing.",
  sections: [
    {
      id: "formats",
      title: "Formats",
      body: `| Format | Out | In |
| --- | --- | --- |
| **Noter note** (\`.noter.html\`) | Save | Open |
| **PDF** | File › Export PDF | |
| **Word** (\`.docx\`) | File › Export Word document | |
| **Markdown** (one file) | File › Export Markdown (single file) | File › Open a Markdown file |
| **Markdown vault** (a folder) | File › Export as Markdown vault | File › Open a folder of Markdown (Obsidian vault) |
| **HTML document** | | File › Import an HTML document |
| **JSON** (\`.noter.json\`) | File › Export JSON | Open |
| **SVG** | File › Export SVG of a drawing | |
| **JSON Canvas** (\`.canvas\`) | File › Export JSON Canvas of a drawing | File › Open a JSON Canvas |
| **MS Project XML**, **Excel**, **CSV** | File or Project menu (with a plan in the note) | Open |
| \`.mpp\`, \`.mpt\`, \`.mpx\`, \`.xer\`, \`.pmxml\`, \`.gan\` | | Open (see [Opening .mpp files](doc:projects/mpp)) |

Files can also be dropped on the window to open them. What you open from Markdown, a canvas or HTML arrives as a **new, untitled note**; saving makes a \`.noter.html\` and never writes over the original.`,
    },
    {
      id: "pdf",
      title: "PDF",
      body: `**File › Export PDF** renders the note with [WeasyPrint](https://weasyprint.org), the engine its print stylesheet is written for, so the PDF matches the page setup: paper size, margins, running head, page numbers, covers and landscape pages.

The installed app sets WeasyPrint up the first time you export (with \`uv\`, which downloads it once). In a source checkout: \`cd tools/pdf && uv sync\`. If the export fails, see [Troubleshooting](doc:troubleshooting/pdf).

You can also open the saved \`.noter.html\` in a browser and print it.`,
    },
    {
      id: "word",
      title: "Word",
      body: `**File › Export Word document** writes a \`.docx\` with real headings, lists and tables, a section per page, and a contents page that Word fills in. Diagrams and plans go in as pictures. It needs nothing installed.`,
    },
    {
      id: "markdown",
      title: "Markdown",
      body: `**Reading** Markdown: YAML front matter becomes the page's properties (typed by value), headings, lists (nested, tasks), tables, quotes, code, rules, bold, italic, strike, highlight, inline code, links and tags are read. Obsidian callouts become quotes; comments are dropped. Pictures (\`![[photo.png]]\`, \`![](img/photo.png)\`) are read into the note, looked for next to the note, from the vault's top folder, then anywhere in the vault.

**Writing** Markdown: properties become front matter; links between pages become wikilinks; pictures, drawings, sequences and plans go into \`attachments/\` (drawings and plans as SVG; a plan also as a table). Underline, subscript and superscript are written as HTML.

What Markdown cannot hold does not come back: a drawing returns as a picture, table styles, picture sizes and colours are lost. Export a drawing as [JSON Canvas](doc:import-export/json-canvas) to edit it elsewhere.`,
    },
    {
      id: "obsidian",
      title: "Obsidian vaults",
      body: `**File › Open a folder of Markdown (Obsidian vault)** reads a whole folder into one note:

- each folder becomes a **directory** (kind *Folder*) holding its files and folders, folders first, sorted by name;
- a folder's own text is its *folder note* (\`Projects/Projects.md\`, or \`Projects.md\` beside it); \`kind: Project\` in its front matter names the directory's kind;
- wikilinks to pages in the import become page links; links to notes that were not imported stay as text, so they still work when exported again;
- \`.canvas\` files become drawings; \`.obsidian/\`, \`.git/\` and hidden files are skipped;
- no cap on notes or depth: the whole folder is read. Pictures are embedded up to 150 MB in all (12 MB each); a message afterwards says which were left as links.

**File › Export as Markdown vault** writes a folder named after the note, ready to open in Obsidian: directories and pages with sub-pages become folders with a folder note, a directory's kind goes in its front matter.

You can also point the **Files** tab at an Obsidian vault ([Settings › Files](doc:settings/files)) and open its notes from there.`,
    },
    {
      id: "branch",
      title: "A branch of the tree",
      body: `From a page's menu in the sidebar (**Export and import ›**), or **Export…** with several pages selected:

- **Export this page and everything under it**: as a Markdown folder, one Markdown file, a note of its own (\`.noter.html\`, with this page at the top), a PDF or a Word document, with an [export preset](doc:import-export/presets). This is how to export a directory recursively.
- **Publish as a static site…**: the pages as a documentation website. See [Publish as a static site](doc:import-export/static-site).
- **Import into it…**: a folder of Markdown (it becomes a directory under the page), a Markdown file, another Noter note (all its pages, in their tree) or a JSON Canvas. The pages land under the page you chose, as one undo step.`,
    },
    {
      id: "presets",
      title: "Export presets",
      body: `An **export preset** is a saved export profile: a theme, the page, a cover, the header and footer. Make them in [Settings › Export](doc:settings/export); every export dialog then has a **Preset** select (the default first, or the one you used last) and **Manage presets…**. The format the preset suggests is marked; any format can still be chosen.

| Theme | Look |
| --- | --- |
| **Clean** | Noter's own: quiet sans, thin rules, numbers at the foot |
| **Corporate** | An accent bar on every sheet, bold sans headings, a coloured cover with your logo |
| **Academic** | Serif, justified text, numbered headings, centred running heads |
| **Technical** | For architecture docs: monospace headings, numbered sections, a grid on the cover |
| **Minimal** | Nothing but the text, generous margins |

- **Header and footer**: three slots each (left, centre, right) with tokens \`{title}\` \`{page}\` \`{pages}\` \`{date}\` \`{author}\` \`{project}\`. *{project}* is the note an exported branch came from. The cover has neither.
- **PDF** gets everything. **Word** gets the page, fonts, colours, the cover text, a contents page and the header and footer (page numbers as Word fields); the logo, watermark, numbered headings and the theme's decorations are PDF and HTML only. **Markdown** ignores the theme.
- *File › Export with a preset…* (also in the palette) exports the whole note this way.`,
    },
    {
      id: "static-site",
      title: "Publish as a static site",
      body: `Turn notes into a documentation website, much like MkDocs. Select pages (each comes with everything under it) or notes, right-click, **Publish as a static site…**; or run *File: Publish this note as a static site…* in the palette.

The dialog asks for the site title, the theme (**Docs**, **Book**, **Minimal**, or the look of an export preset), whether to include subpages, and the output folder. **Publish** writes:

- \`index.html\`, a home page with the contents, and one page per page as \`<folder>/<page>/index.html\`, the page tree as folders;
- on every page: the navigation tree on the left, *On this page* (its headings) on the right, breadcrumbs, previous and next;
- a search box (press \`/\`), light and dark (follows the system, with a toggle);
- links between pages as links between the site's pages; pictures and the cached pictures of Mermaid, PlantUML, C4 and Excalidraw drawings as files under \`assets/media\`;
- \`site.json\`, the list of what was written.

The site is self-contained: no web fonts, no CDN, no trackers; it works offline and opened straight from disk. Publishing again into the same folder updates it and removes pages that are gone. A folder that has other files is only written to after you confirm. When it is done, **Open in browser** shows it.`,
    },
    {
      id: "json-canvas",
      title: "JSON Canvas",
      body: `JSON Canvas (\`.canvas\`) is Obsidian's open format for drawings. **File › Open a JSON Canvas** makes a page with the canvas as a diagram: text cards become boxes, file cards *document* boxes, link cards *cloud* boxes, groups zones, edges links (with sides, arrowheads and labels), and the six canvas colours red, orange, yellow, green, cyan and purple.

**File › Export JSON Canvas of a drawing** writes one diagram back out. Captions, tables, racks and legends become text cards; lines with a loose end are left out; icons, shapes and line styles are lost.`,
    },
    {
      id: "printing",
      title: "Printing and page setup",
      body: `The saved file is print-ready. **File › Page setup** sets, for the whole note: the paper, the margins (in millimetres), a running head, the body font and size, an accent colour, and page numbers.

Each page has a **role** (body, front matter, cover) and an orientation, from its menu's **More ›** submenu: front matter is numbered apart from the body, and a single page can be turned landscape. **Hide the title in print** leaves a page's title off paper. A **Cover** block makes a full-bleed title page and a **Contents** block a table of contents with page numbers.`,
    },
    {
      id: "opening-files",
      title: "Opening files from outside",
      body: `- Drop files on the window: notes, Markdown, canvases and project files open in tabs.
- From the file manager, once Noter is installed: double-click a \`.noter.html\`, \`.mpp\`, \`.mpt\` or \`.mpx\` file, or use *Open with Noter* (also offered for Markdown, \`.xer\`, \`.pod\` and \`.gan\`).
- From a terminal: \`noter file.noter.html plan.mpp\`. See [Terminal commands](doc:cli/open).

A file opened this way joins the running window as a new tab, or starts Noter if it is not running.`,
    },
  ],
};

export const splitView: DocChapter = {
  id: "split-view",
  title: "Split view",
  icon: "lucide:split",
  summary: "Two or more pages side by side: drag to split, tiling layouts, panes.",
  sections: [
    {
      id: "overview",
      title: "What split view is",
      body: `Split view shows several pages at once: two pages side by side, the same page twice, or pages from different notes. Write the low-level design while reading the high-level one.

The pane you work in (the **active** pane) has the editor, and the sidebar follows it. The other panes show their page read-only and keep up as you type in any of them; click one to make it active. The layout comes back with the session.`,
    },
    {
      id: "splitting",
      screenshot: { name: "split", caption: "Click either pane to make it active. In this example, a new page choice will replace Order API on the right." },
      title: "Splitting",
      body: `**Drag** a page from the tree, a tab, or a pane's header over the document area. An orange box shows where it will land:

- the **left, right, top or bottom** half of the pane under the pointer, to split it there;
- the **centre**, to show the page in that pane instead.

Hold \`Shift\` while dragging a page to drop its blocks between blocks instead, as before split view.

\`Ctrl Alt \\\` (or **View › Split view**) splits the page in front to the right.`,
    },
    {
      id: "layouts",
      title: "Tiling layouts",
      body: `While you drag, a strip of layouts slides in at the top: two columns, two rows, one and two, a grid of four, three columns. Drop on one of its zones to tile the document area that way, with the page in that zone. **View › Split view…** opens the same picker to click instead.`,
    },
    {
      id: "panes",
      title: "Panes",
      body: `Each pane has a header with its page's name and a menu: maximise (and restore), swap, split, close.

- Drag a divider to resize the panes; double-click it for half and half; or focus it with Tab and use the arrow keys.
- \`Ctrl Alt W\` closes the active pane (\`Ctrl W\` still closes the note).
- \`Ctrl Alt ←\` and \`Ctrl Alt →\` move to the previous or next pane.

Split view steps aside while Settings, the documentation, the diagram studio or the planner is open.`,
    },
  ],
};
