/**
 * Documentation: Writing (blocks, Markdown, code, diagrams as code, links,
 * properties, bases, tags).
 */
import type { DocChapter } from "../types";

export const writing: DocChapter = {
  id: "writing",
  title: "Writing",
  icon: "lucide:pen-line",
  summary: "Blocks, writing anywhere on the page, Markdown, code, diagrams as code, links, review comments, properties and bases.",
  sections: [
    {
      id: "blocks",
      title: "Blocks",
      body: `A page is a stack of **blocks**: the words of a design document, its diagrams, and the tables and lists around them. The kinds:

| Group | Blocks |
| --- | --- |
| **Text** | Text (a paragraph), Heading 1, 2 and 3, Quote (with who said it), Code |
| **Lists and tables** | Bulleted list, Numbered list, To-do list, Table |
| **Visuals** | Diagram, Sequence diagram, PlantUML diagram, C4 model (Structurizr), Canvas, Graph, Image, Timeline |
| **Planning** | Project plan, Kanban board, Base |
| **Linking** | Embed a page or block, Contents |
| **Layout** | Divider, Cover |

Headings make the page's outline in the sidebar and the contents of a printed file. A **Cover** is a full-page title for printing; **Contents** is a table of contents (gathered from the headings, or written by hand), with page numbers filled in when printed.

At the foot of the page, choose **Text**, **Heading**, **To-do**, **Table**, **Code** or **Diagram** to add it immediately. These buttons reuse a trailing empty paragraph. **Add a block** opens the full picker. Try [editing the launch brief](doc:tutorials/brief).

Right-click a block for insert below, move up and down, copy, duplicate, delete, **Turn into ›**, and more. From the keyboard, the Menu key or \`Shift F10\` opens the same menu where the caret is, or for the picked blocks.`,
    },
    {
      id: "block-picker",
      title: "The block picker ( / )",
      body: `Type \`/\` on an empty line, click **+ Add a block** at the end of the page, or use the **Insert** menu to add one after the block you are in. The picker lists every block, grouped as above.

- Type to filter: \`/tab\` finds Table, \`/todo\` the to-do list. Markdown triggers match too: \`#\`, \`-\`, \`[]\`, \` \`\`\` \`, \`>\`, \`---\` and \`![[\`.
- \`↑\` \`↓\` move, Enter inserts, Esc closes.
- The entry under the pointer or the arrow keys is **previewed** beside the menu, drawn exactly as it will look.

Diagrams, plans and canvases open their editor as soon as they are inserted; the other blocks take the caret.`,
    },
    {
      id: "write-anywhere",
      title: "Writing anywhere on the page",
      body: `The page behaves like one long document, as in a text editor:

- **Click on empty space to write there**: above the first block, between two blocks, beside a code block or a picture, or anywhere below the last block. A new line opens where you clicked (an empty line already there is reused).
- **Enter** splits a line at the caret, and keeps the space at the split: Enter then Backspace at the same place gives back exactly the text you had. At the start of a line, Enter opens a line above.
- **Backspace** at the start of a line joins it to the text above; above a code block or a picture it picks that block first, and a second Backspace deletes it. **Delete** at the end of a line joins the line below.
- **↑ ↓ ← →** run on across blocks, list items, code blocks and dividers, and keep the column. \`Ctrl Home\` and \`Ctrl End\` go to the start and end of the page.
- A click in a block's margin lands on that line, or picks the block when there is nowhere to type.`,
    },
    {
      id: "markdown",
      title: "Markdown as you type",
      body: `Noter is Markdown-first: type Markdown and it becomes the real block or format.

**At the start of a line**, then a space:

| Type | You get |
| --- | --- |
| \`#\`, \`##\`, \`###\` | Heading 1, 2, 3 (inside a heading: change its level) |
| \`-\`, \`*\`, \`+\` | Bulleted list |
| \`1.\` or \`1)\` | Numbered list |
| \`[ ]\` or \`[x]\` | To-do item (ticked with \`x\`) |
| \`>\` | Quote |

**A whole line, then Enter:**

- \` \`\`\` \` (three backticks), or three backticks and a language such as \` \`\`\`python \`: a code block in that language. \` \`\`\`mermaid \`, \` \`\`\`plantuml \` and \` \`\`\`c4 \` draw diagrams.
- \`---\`: a divider.
- A table header such as \`| Name | Owner |\`: a table with those columns.

**While writing**, as the closing marker is typed: \`**bold**\`, \`*italic*\`, \`\` \`code\` \`\`, \`~~strike~~\`, \`==highlight==\` and \`[text](https://…)\` for a link.

\`Ctrl Z\` straight after a conversion gives you the characters you typed instead. Backspace at the very start of a heading, quote or list item turns it back into plain text.`,
    },
    {
      id: "paste",
      title: "Pasting",
      body: `- **Markdown**: plain text with Markdown structure (headings, lists, fences, tables, rules) comes in as real blocks. A single line keeps its inline formatting.
- **Plain lines**: each pasted line becomes a line of its own. The first joins the words before the caret, and the rest of the line follows the last; in a list each line becomes an item. Code blocks and table cells keep the text as it is.
- **From web pages and word processors**: anything pasted is cleaned down to the small set of formatting Noter writes, so a note never carries markup it cannot show.
- **Spreadsheet cells** pasted into a table cell fill the cells from there on, growing the table as needed.
- **Pictures** pasted with \`Ctrl V\` become image blocks.
- \`Ctrl Shift V\` pastes the clipboard as plain text, exactly as it is.
- **Right-click › Paste** and **Paste as plain text** do the same as the keys, with no permission prompt.
- Copied **blocks** paste below the block you are in (\`Ctrl V\` when no text is selected). See [Moving and copying blocks](doc:writing/moving-blocks).`,
    },
    {
      id: "formatting",
      title: "Formatting text",
      body: `Select some words and a small toolbar appears: bold, italic, underline, strike, inline code, a link, **text colour** (nine colours), **highlight** (a coloured wash) and **tag** (a coloured chip, for a status, a version or a host name). \`Ctrl B\`, \`Ctrl I\` and \`Ctrl U\` work too.

Right-click on selected words: Highlight, Bold, Italic, **Link to a page…**, then Cut, Copy, Paste and Delete, with rarer things one level down: **Format ›**, **Search ›** (search every note for the words), **Turn into ›** (heading, quote, list…), and the block's own menu. **Turn into ›** is the same submenu, with the same entries in the same order, as in the block's grip menu. With no words selected, the right-click menu starts with **Paste**, **Paste as plain text** and **Select all**.`,
    },
    {
      id: "lists",
      title: "Lists and to-dos",
      body: `- Enter at the end of an item makes the next one; Enter on an empty item ends the list.
- \`Tab\` and \`Shift Tab\` indent and outdent an item (four levels).
- Backspace at the start of an item turns it into text.
- Click a to-do's box to tick it.
- Hovering a list shows a **New item** strip under it.

A list can be bullets, numbers, to-dos or plain indented lines; change it from the block's menu (**Turn into**).`,
    },
    {
      id: "tasks",
      title: "Tasks of every note",
      body: `**View › Tasks** is one to-do planner for everything: the tasks you add there, the to-dos of every note, open or saved in the vault, and the cards of [Kanban boards](doc:page-types/kanban) that have a deadline.

- **Board** has a column for each stage: *To do*, *In progress*, *Done*. **List** has the dated ones first, under **Due**, then the to-dos by note and page. Overdue ones are marked.
- **Add a task** in the line at the top of a column (or with **Add a task…** in the command palette, from anywhere). Your tasks are kept in a note of their own, \`~/Noter/Tasks.noter.html\`, so they are the same whichever folder is your vault.
- **Move** a card by dragging it, or with \`Ctrl ←\` \`→\`. The arrows go between cards, \`Enter\` changes the words, \`Space\` ticks, \`Delete\` deletes and goes on to the next card, \`Ctrl Z\` puts back the one just deleted.
- The buttons of a task change its words (or double-click them), give it a deadline, **delete** it (with **Undo** at the top, or \`Ctrl Z\`) and open its note.
- A to-do on another page is only open or done: it cannot be in progress or have a deadline. One in a Markdown file can only be ticked.
- **Tick one** and its note changes. If the note is not open, its file is saved at once; if it is open, it is a change like any other (\`Ctrl Z\` takes it back), saved at once unless the note has other unsaved changes. A card goes to its board's last column.
- **Board** or **List**, **All notes** or **This note**, and the list's **Open**, **Done** or **All**: remembered for the next time.
- **Keep as a page** adds the view to the note.

If another program changed a file since the list was read, nothing is written over it: the list shows the new version and you tick again.`,
    },
    {
      id: "tables",
      screenshot: { name: "table", caption: "To move a column, drag its top grip. To move a row, drag its left grip." },
      title: "Tables",
      body: `| Key | Does |
| --- | --- |
| \`Tab\`, \`Shift Tab\` | Next, previous cell. Tab in the last cell adds a row |
| \`Enter\` | The cell below; on the last row, a new row |
| \`Ctrl Enter\` | A new row under this one (\`Ctrl Shift Enter\`: above) |
| Backspace in an empty row's first cell | Removes the row |

Hover a table or focus a cell to show **+ New row** and **+ Column** below it. Right-click a cell to insert or delete rows and columns around it.

**Rows and columns as a whole**: point at the left edge of a row or the top edge of a column and click the grip that shows, to pick it (\`Shift\`-click extends). Then \`Ctrl C\`, \`Ctrl X\`, \`Ctrl V\`, \`Ctrl D\` and \`Delete\` act on the pick, and dragging a grip reorders, or moves the rows into another table, a list, or between blocks.

A table has four styles (grid, records, definitions, rows) and an optional header row, from its menu.`,
    },
    {
      id: "code",
      screenshot: { name: "code", caption: "Choose the language in the upper right of the block. The test cases below are an ordinary table." },
      title: "Code blocks",
      body: `A code block is a real code editor (CodeMirror) with syntax highlighting. The saved file and the PDF use the same colours.

Type the language in the box at the top right of the block: \`python\`, \`sh\`, \`java\`, \`Dockerfile\`, \`yml\`… Aliases and file names work too (\`py\`, \`bash\`, \`c++\`, \`Cargo.toml\`, \`nginx.conf\`). An unknown name shows a dashed border, and the code stays plain text. The **Syntax** commands in the palette (*Choose highlighting language…*, *Detect language and highlight*) set it for you.

Brackets and quotes close themselves, matching brackets light up, and so does every other copy of the selected word. Long lines scroll sideways.

**Undo** has two levels: inside the block, \`Ctrl Z\` steps through your typing; after you leave it, one \`Ctrl Z\` takes back the whole visit.

The languages Noter knows:`,
      generated: "languages",
    },
    {
      id: "multiple-cursors",
      title: "Multiple cursors",
      body: `Code blocks have Sublime Text's editing keys:

| Keys | Does |
| --- | --- |
| \`Ctrl D\` | Select the word, then add the next occurrence |
| \`Alt F3\` | Select every occurrence |
| \`Ctrl Shift L\` | Split the selection into lines: a caret at the end of each |
| \`Ctrl\` click | Add a caret |
| \`Alt\` drag | Column (rectangular) selection |
| \`Ctrl Alt ↑\` / \`↓\` | Add a caret on the line above or below |
| \`Esc\` | Back to one caret |
| \`Ctrl /\` | Comment or uncomment |
| \`Ctrl Shift K\` | Delete the line |
| \`Ctrl Shift ↑\` / \`↓\` | Move the lines |
| \`Ctrl Shift D\` | Duplicate the line |
| \`Ctrl L\` | Select the line (again to extend) |
| \`Ctrl ]\` / \`Ctrl [\` | Indent, outdent |
| \`Tab\` / \`Shift Tab\` | Indent the selection, or four spaces / outdent |

Every one of these but the caret and \`Tab\` keys is also in the code block's **Selection** menu: the button beside the language field at the top of the block. Pick the words first, then the entry.

While the caret is in a code block, the app keys still work for saving, opening, closing, tabs, the palette and Find; \`Ctrl D\` and \`Ctrl B\` belong to the editor there. On Linux, the desktop may take \`Alt\` drag and \`Ctrl Alt ↑ ↓\` for itself.`,
    },
    {
      id: "mermaid",
      title: "Mermaid diagrams",
      body: `A code block in the \`mermaid\` language draws its diagram live under the source, in the app's light or dark colours: flowcharts, sequence, class, state, ER, Gantt, pie, mind maps and the rest of Mermaid. Type \` \`\`\`mermaid \` and Enter to start one.

- A syntax error is shown quietly and the last good drawing stays.
- The source can be hidden, so the page shows only the picture.
- The saved file, the PDF and the other exports show the picture.

A Mermaid flowchart can also be turned into editable shapes on a canvas: see [Drawing](doc:page-types/drawing).`,
      screenshot: { name: "diagrams-as-code", caption: "A Mermaid flowchart in an HLD: the source on top, the drawing under it, and a studio diagram of the deployment below." },
    },
    {
      id: "plantuml",
      title: "PlantUML",
      body: `A code block in the \`plantuml\` language (also \`puml\` or \`uml\`), or **/ › PlantUML diagram**, draws with the official PlantUML, **run on this computer**: your diagrams are never sent to a server.

- It needs **Java 11 or newer** (on Debian or Ubuntu: \`sudo apt install default-jre\`). Graphviz is used if it is installed.
- The first time a PlantUML block is shown, \`plantuml.jar\` (about 28 MB, a pinned version, checked against its checksum) is downloaded once from PlantUML's GitHub release into \`~/.cache/noter/tools\`.
- It runs sandboxed: \`!include\` of web addresses or files is refused, but the bundled standard library works, for example \`!include <C4/C4_Container>\`.

Errors are shown under the source, and the last good picture stays.`,
    },
    {
      id: "c4",
      title: "C4 models (Structurizr DSL)",
      body: `A code block in the \`structurizr\` language (or \`c4\`), or **/ › C4 model (Structurizr)**, holds a model and its views in the Structurizr DSL:

\`\`\`text
workspace {
  model {
    user = person "Customer"
    shop = softwareSystem "Shop" {
      web = container "Web app"
      db = container "Database"
    }
    user -> web "Buys from" "HTTPS"
    web -> db "Reads and writes"
  }
  views {
    systemContext shop { include * autoLayout }
    container shop { include * autoLayout }
  }
}
\`\`\`

It understands \`person\`, \`softwareSystem\`, \`container\`, \`component\` and relationships (\`a -> b "Uses" "HTTPS"\`), and the views \`systemLandscape\`, \`systemContext\`, \`container\` and \`component\` with \`include *\` and \`autoLayout\`. Each view is drawn as a C4 diagram, so high- and low-level designs stay text that diffs well. The block picker starts it with an example.`,
    },
    {
      id: "images",
      title: "Images",
      body: `Drop a picture on the page, paste one with \`Ctrl V\`, or add an **Image** block and choose a file. The picture is stored inside the note, so it travels with it.

From the image's bar: width, alignment, a frame, rounded corners, alt text (for screen readers) and a caption.`,
    },
    {
      id: "diagrams",
      screenshot: { name: "studio", caption: "The diagram studio shows the cloud region and the path an order takes from the browser to the database." },
      title: "Diagrams (the studio)",
      body: `Double-click a diagram block (or **Edit diagram**) to open the **studio** over the document area: a palette on the left, the drawing in the middle, and an inspector on the right for what is selected.

- **Elements**: nodes in 21 shapes, captions, zones (regions, subnets, swimlanes, pools), ERD entities with fields and keys, racks with devices per rack unit, legends, and links (straight, right-angled, curved or zigzag; five dash patterns; thirteen line ends including crow's feet; midpoints and labels).
- **Icons**: more than 1,500, in eleven sets (Cisco, security, network 3D, generic network, Lucide, Material, AWS, cloud, brands). Device icons take a status colour.
- **Networks**: a cable rail (console, copper, fibre, serial, coax…), automatic port names, link lights, presets and firewall zones with security levels.
- **Layout**: Flow, Tree, Grid and Circle arrangements; snapping to the grid and to other elements; grouping; front and back.
- **Starters** under **Insert**: network, campus, business flow, cloud, entity relationships, BPMN, a rack and a row of racks.

Keys: \`V N E R T Z L H\` pick select, node, entity, rack, text, zone, link and pan; \`C\` wires a cable; Enter or double-click edits; \`Ctrl C X V D\` and \`Delete\`; \`Ctrl G\` groups; \`[\` and \`]\` send back and bring forward; arrows nudge (\`Shift\` five steps, \`Alt\` one unit); \`Alt\` while dragging ignores the grid; \`Ctrl 0\`, \`Ctrl 1\` and \`G\`: actual size, fit, grid. \`Esc\` drops the selection, then closes the studio.`,
    },
    {
      id: "sequences-timelines",
      title: "Sequence diagrams and timelines",
      body: `A **sequence diagram** is a UML sequence laid out for you: participants (actor, boundary, control, entity, database), calls, signals, replies, create and destroy, activation bars, notes, dividers and nested \`alt\`, \`opt\`, \`loop\`, \`par\`, \`break\` and \`critical\` fragments. Edit it from its panel. **Insert** has three starters.

A **timeline** is a simple Gantt strip: named columns, a bar per row and a "you are here" marker. Drag a bar to move it, its end to stretch it; drag across an empty row to draw a bar; \`Ctrl\`-drag puts down a copy; drag a row's grip to move the row.`,
    },
    {
      id: "links",
      title: "Links between pages",
      body: `- Type \`[[\` and part of a page's title: a list of matching pages appears; Enter, Tab or a click picks one, and \`]]\` takes the best match. The link shows the page's title.
- Or select words and choose **Link to a page…** from the right-click menu or the toolbar.
- \`Ctrl\`-click a link to follow it. Hold \`Ctrl\` over it to [preview](doc:writing/hover-preview) the page.
- **Backlinks**: at the foot of every page, the pages that link to it.
- **Unlinked mentions**: pages whose text has this page's title without a link, in this note and in the other notes of the vault; **Link it** turns the mention into a link (for another note it opens that note at the mention and makes a \`[[Note#Page]]\` link there).
- **Related pages**: pages that share this page's most telling words, best first, each with the words it shares ("Shares: ledger, payout…"; hover for how alike they are, click to open). They come from the whole vault and are found again as you write, so a new ADR soon shows the designs it belongs with.

Links to web addresses: select the words and use the link button, or type \`[text](https://…)\`. Links also come in from Markdown and Obsidian vaults: see [Obsidian](doc:import-export/obsidian). The same links, mentions and relations draw the [graph view](doc:graph/display).`,
      screenshot: { name: "backlinks", caption: "The foot of Checkout HLD: the seven places in this note that link to it, then one in another note of the vault." },
    },
    {
      id: "mentions",
      title: "Mentions and dates ( @ )",
      body: `Type \`@\` at the start of a line or after a space. A list opens at the caret with:

- the note's **pages**, filtered by what you type after the \`@\`, which make a **mention**: a chip that links to the page (click it to go there). Mentions count as links, for backlinks and the graph, where they are drawn dashed;
- **Today**, **Tomorrow** and **Yesterday**, and **Pick a date…** (a calendar), which insert the date as \`YYYY-MM-DD\`;
- last, **Create page “…”** with what you typed (a new page beside this one), unless a page has that title already.

\`↑\` \`↓\` move, Enter or Tab choose, Esc closes and leaves what you typed. A space typed straight after an inserted link or date is the one already put there, so you never get two.`,
    },
    {
      id: "hover-preview",
      title: "Previewing a link",
      body: `Hold \`Ctrl\` (\`Cmd\` on a Mac) over a page link, an @-mention or a backlink: a popover shows the page's title, the directories above it and its first blocks, with **Open** and **Open to the side** (in the next pane, or a new one beside this). A link to another note in the vault shows that note's first blocks, or the page the link names (\`[[Note#Page]]\`); the note is only read, not opened.

It closes when you press Esc, move away, or let go of \`Ctrl\` with the pointer outside it.`,
    },
    {
      id: "embeds",
      title: "Embeds",
      body: `An **embed** shows another page, or one block of another page, live in place: change the original and every embed of it changes too. Embeds are read-only; click an embed's header, or double-click its content, to go to the original.

- **Insert › Embed a page or block…** or **/ › Embed** (the trigger \`![[\` works in the picker): pick a page, then the whole page or one block.
- A block's menu: **Copy link to block** (paste it anywhere for an embed), and **Embed this block on another page…**.
- On an embed: **Pick another…** and **Go to the original**.

An embed of something deleted, or one that would show itself, says so plainly and offers to pick another or remove it. Embeds nest up to four deep. Printed, an embed shows the original's content with a small "↪ Page" line.`,
    },
    {
      id: "properties",
      title: "Properties",
      body: `Under a page's title, **properties** hold typed facts about the page: status, owner, date, tags…

| Type | Holds |
| --- | --- |
| Text | Any words |
| Number | A number |
| Date | A date, picked from a calendar |
| List | Several values (tags, people) |
| Checkbox | Yes or no |

**Add property** adds one; each property's menu renames it, changes its type (the value is converted) or removes it. Many templates come with properties filled in, so [Bases](doc:writing/bases) can list and group those pages. Properties are written as YAML front matter in Markdown exports, and read back from it.`,
    },
    {
      id: "bases",
      screenshot: { name: "base", caption: "Each decision is a separate page. The status property determines which group its row belongs to." },
      title: "Bases (tables of pages)",
      body: `A **base** is a live table of pages, built from their properties, like a small database. **Insert › Base (a table of pages)**, or **/ › Base**. A new base looks at the pages under the page it sits on and shows every property they have.

The toolbar:

- **Search** (the magnifier) filters rows by title, path and values as you type.
- **Table**, **Cards** or **Board** switch the layout. A board needs a group and makes a column per value; drag cards between columns to change the property (see [Kanban board](doc:page-types/kanban)).
- **Scope**: *Under this page*, *Under another page…*, *Whole note* or *Every page of the vault* (see [Database of the vault](doc:writing/database)).
- **Filter**: conditions such as *is*, *is not*, *contains*, *is empty*, greater or less than, *before* or *after* a date (or \`today\`), *checked*, matched as **all** or **any**.
- **Sort**: one or more keys. Clicking a column header sorts too (again to reverse, a third time to stop).
- **Group** by a property. A page whose list property holds two values appears in both groups.
- **Columns**: which fields to show and in what order. Besides properties: Title, Path, Level, Blocks and Words, and over the vault the Note.

Click a title to open the page. Double-click a cell to edit the property in place (Enter saves, Esc cancels). Printed, a base is a table per group with links to the pages. The **Decision log** template is a worked example: an ADR index grouped by status.`,
    },
    {
      id: "database",
      title: "Database of the vault",
      screenshot: { name: "vault-database", caption: "View › Database, on Decisions: the ADRs of every note in one table." },
      body: `**View › Database** shows the pages of every note, open or saved in the vault, as one [base](doc:writing/bases): search, filter, sort, group and choose columns as in any base.

- Three are ready: **Every page**, **Decisions** (ADRs: pages with deciders, or called ADR-…) and **By status** (a board).
- **+ New** makes one of your own, starting as the one in sight. Give it a name: it is then in the **View** menu too.
- Everything you change is kept for the next time. **Reset** puts a ready-made one back; **Delete** removes one of yours (never the pages).
- Click a title to open that note at the page.
- **Keep as a page** puts the base in the note in front. When the note is saved or printed it carries the rows last read, up to 1,000.

Properties of a note that is open can be edited in the table or by dragging a card. Those of a note that is not open are shown as they are in its file: open it to change them. Up to 200 rows are drawn at once; **Show more** adds more.`,
    },
    {
      id: "tags",
      title: "Tags",
      body: `A page's tags are:

- its \`tags\` property (a list), and
- the tags in its text: **tag chips** (select words, then the tag button in the toolbar, in one of nine colours), and plain words written with a leading hash, such as \`#design\`.

Tags can nest with a slash (\`#area/network\`). The [graph view](doc:graph/modes) can show pages by tag, or as a tree of tags. In Markdown imports and exports, tags in the text and the \`tags\` front matter are kept.`,
    },
    {
      id: "comments",
      title: "Review and comments",
      body: `Comment on a page the way you would in Word, then share the file (or commit it) for others to answer.

- **Add:** select words, right-click › **Add comment**, \`Ctrl Alt M\`, or the speech-bubble button on the format toolbar. Type in the card that opens on the right, then \`Ctrl Enter\` (\`Esc\` cancels; an empty card goes when you leave it).
- **The margin** shows each thread beside its words; hover or focus a card for a line to them. Click highlighted words to bring their card forward, or a card to scroll to its words. In a narrow window it slides over from the right: open it with **Comments (n)** in the page header.
- **On a card:** Reply, Resolve ✓, and **…** (Edit, Delete, Copy link). Resolved threads fold into **Resolved (n)**; Reopen brings one back.
- **Keys:** \`Ctrl Alt ↓\` / \`↑\` step through comments, \`F6\` moves between the page and the margin.
- If the commented words are deleted, the thread stays, marked "text removed"; it re-attaches when the words come back.
- Markdown export keeps comments as one \`<!-- comments … -->\` block per page (read back on import). A Word file keeps them as Word comments, both ways. To print them, turn on Settings › General › **Include comments when printing**. Comments are signed with **Your name** from Settings › General.`,
      screenshot: { name: "comments", caption: "Comments on a requirements page: each thread sits beside its words in the right margin; a resolved one is folded away at the foot." },
    },
    {
      id: "moving-blocks",
      title: "Moving and copying blocks",
      body: `- **Move** a block with \`Alt Shift ↑\` / \`↓\` (the caret keeps its place), with **Move up** and **Move down** in its right-click menu, or by cutting it and pasting it where it should go, on another page too.
- **Pick several**: drag across blocks, or \`Shift\`-click; \`Ctrl A\` (twice while typing) picks every block on the page. \`Delete\` removes the pick, \`Esc\` drops it.
- **With the keyboard**: \`Shift ↓\` or \`Shift ↑\` at the edge of a block picks it and its neighbour, as a drag across them would; press again to grow or shrink the run. In a list it picks items one by one first, then the list and the next block. \`Esc\` picks the block the caret is in; then \`↑\` \`↓\` move the pick and Enter goes back to writing.
- The same keys move all the picked blocks together; \`Ctrl Shift Backspace\` deletes the block or the pick. The Menu key or \`Shift F10\` opens the picked blocks' menu.
- With no text selected, \`Ctrl C\` and \`Ctrl X\` copy or cut the block the caret is in (or the picked blocks), and \`Ctrl V\` pastes them below, even in a note in another tab. \`Ctrl D\` duplicates.
- Rows, list items, blocks and pages turn into one another where they land: rows dropped in a list become items, a page dropped between blocks pours its blocks in.

Every drop or paste is one undo step.`,
    },
    {
      id: "undo",
      title: "Undo and redo",
      body: `\`Ctrl Z\` undoes, \`Ctrl Shift Z\` (or \`Ctrl Y\`) redoes. A spell of typing is one step, as is each drop, paste, move, delete, replace-all and plugin command. Each note has its own history. Undoing back to the saved state clears the unsaved mark (and its draft).

\`Ctrl Z\` after deleting a page brings it back and to the front, marked in the explorer, so you see what came back. Redo after undoing a new page makes it again.`,
    },
  ],
};
