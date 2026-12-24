/**
 * Documentation: Plugins, Terminal commands, Files and data, and
 * Troubleshooting. The CLI is desktop/src/cli.rs and packaging/linux/noter;
 * the installers install-linux.sh, install-mac.sh and install-windows.ps1; the storage paths native/src/rpc/settings.rs
 * and wp2/ (drafts, session, plugins, templates), the open queue and
 * wp3tools.rs (the uv project).
 */
import type { DocChapter } from "../types";

export const plugins: DocChapter = {
  id: "plugins",
  title: "Plugins",
  icon: "lucide:plug",
  summary: "Built-in plugins, writing your own palette commands, and the plugin API.",
  sections: [
    {
      id: "overview",
      title: "What plugins are",
      body: `A **plugin** can add to every part of Noter: commands to the [command palette](doc:search/palette) (with keys), blocks of its own in a page, entries and whole menus in the menu bar, right-click entries, views over the document, a section of Settings, status-bar items, sidebar panels, and changes as notes are opened and saved. Some ship with Noter (the project planner, Word, PDF and CSV files, the Callout block, the Tasks view, Bookmarks, the writing goal are plugins); you can write your own, each one JavaScript file.

- Plugins are turned on and off in [Settings › Plugins](doc:settings/plugins), or with *Plugins: List installed* in the palette. Each row says what the plugin adds (commands, blocks, menus, modes, file types …); Noter's own features built as plugins are marked **core feature**. Turning one off asks nothing and says what went.
- A plugin's blocks stay in your notes while it is off, shown as placeholders and saved exactly as they were: turn the **Project planner** off and your plans are kept, and come back when it is on again.
- Your own live in \`~/Noter/plugins/<id>/plugin.js\`. *Plugins: Reload* reads them again after you change them; *Plugins: Open plugins folder* shows the folder.
- **A plugin runs with Noter's rights**: it can do anything the app can. Only install plugins you trust.`,
    },
    {
      id: "built-in",
      title: "The built-in plugins",
      body: `These are loaded now (the list is the app's own):`,
      generated: "plugins",
    },
    {
      id: "built-in-commands",
      title: "What the built-in plugins do",
      body: `Each plugin is one group in the palette (type its name, such as *Lines* or *Outliner*, to see what it offers) and one switch in [Settings › Plugins](doc:settings/plugins). Text commands work on the selection, else the block the caret is in, else the code block it was last in; every change is one undo step (Ctrl Z). List and table commands are offered only when the caret is in a list or a table.

| Plugin | Commands |
| --- | --- |
| **Syntax highlighting** | *Highlight as* any language, *Choose highlighting language…* (a picker), *Remove highlighting*, *Detect language and highlight*, *Code: Insert code block…*. They act on the selection (selected text becomes a code block), else the code block you are in, else every code block on the page. Adds about 30 languages: Haskell, Erlang, Clojure, Elm, Julia, Fortran, Pascal, Tcl, Visual Basic, Verilog, VHDL, Puppet, HTTP, Gherkin, LaTeX, Jinja, Octave/MATLAB, OCaml, F#, Scheme, Common Lisp, D, Crystal, Sass, Stylus, Pug, CoffeeScript, SPARQL, Cypher, NSIS. |
| **Text tools** | Sort lines (A→Z, Z→A, natural), unique, reverse lines or characters, trim, remove blank lines; UPPER, lower, Title, Sentence, camelCase, PascalCase, snake case, CONSTANT case, kebab-case; slugify. |
| **Insert** | Date, long date, time, ISO timestamp, Unix timestamp, UUID, lorem ipsum. |
| **CSV** | Opens **.csv** and **.tsv** files as a table (the delimiter, quotes, the encoding, UTF-8, UTF-16 with a BOM or Windows-1252, and the header row are worked out) and saves them back the same way. *CSV: Open a CSV file…*, *Save the note as a CSV file…*, *Convert CSV to table*, *Export base as CSV…*, *Copy base as a table below it*; in a table, *Copy as CSV*, *Copy as TSV*, *Copy as Markdown table*, *Save as a CSV / TSV file…*, *Export as … SQL INSERT statements*. |
| **Database** | *Open the database of every page* (also **View › Database**), *New database of every page*: see [Database of the vault](doc:writing/database). |
| **Word** | Opens **.docx** (with footnotes and review comments), .doc and .rtf; a .docx is saved back as .docx (Noter asks once whether that is what you want, since some things do not fit in Word). *Word: Open…*, *Export note…*, *Export page…*, *Export page with its subpages…*, *Export selected blocks…*, *Export note with a preset…*, *Save note as a Word document…*. Review comments, their replies and which are resolved go both ways as Word's own (Word does not keep who resolved one); callouts, tables, pictures and the preset's header and footer are kept. |
| **PDF** | Opens **.pdf** (headings found by type size, paragraphs joined over page breaks, running heads and page numbers left out) and exports. *PDF: Open…*, *Export note…*, *Export page…*, *Export page with its subpages…*, *Export selected blocks…*, *Export note with a preset…*, *Export each page as PDF…*, *Page size…*, *Orientation of this page…*, *Orientation of every page…*, *Margins…*. |
| **JSON tools** | Format, minify, sort keys, validate; an array of objects to a table. Numbers stay as they are written, however long. |
| **Encode** | Base64, URL and HTML encode and decode; SHA-1, SHA-256 and SHA-512 of the selection. |
| **Word count** | Words, characters, lines, paragraphs, reading and speaking time of the selection, the page or the note. |
| **Lines** (Sublime's Sort Lines, Filter Lines) | Shuffle, join (with a space or any separator), split on a separator, sort by length or numerically, unique ignoring case, remove adjacent duplicates, trim trailing whitespace, collapse blank lines, number lines and take numbers or bullets off, add a prefix or suffix, keep or remove lines matching text or a /regex/, duplicate lines. |
| **Wrap** (Sublime's Wrap Plus) | Hard-wrap at 72, 80, 100 or any column, keeping list markers, quote marks and indentation; unwrap paragraphs. |
| **Typography** (SmartyPants) | Straight to smart quotes and back, dashes and ellipses (and back to ASCII), normalize spaces, fix all. With nothing selected and no field, the whole page (code blocks left alone). |
| **Unicode** | Strip accents, normalize (NFC, NFD, NFKC), remove invisible characters, transliterate to ASCII, \\uXXXX escape and unescape, show code points. |
| **Indentation** | Tabs to spaces and back (width remembered), reindent 2 to 4 and 4 to 2, remove common indentation, indent and outdent lines. |
| **Align** (Sublime's Alignment) | Line up the selected lines on =, :, commas, pipes, any text, or every occurrence of it. |
| **Markdown** (Markdown Table Formatter) | Format a Markdown table, sort a list with its sub-items, toggle task boxes, bullets to numbers and back, renumber, heading level up or down, remove Markdown formatting. |
| **Outliner** (Obsidian Outliner) | In a list: move an item up or down with its children, indent and outdent, sort, toggle done, check or uncheck all, remove done items or move them to the bottom, convert the list's style, copy it as Markdown. |
| **Table tools** (Obsidian Advanced Tables) | In a table: insert, delete and move rows and columns, sort by the column, transpose, remove duplicate or empty rows, trim cells, fill down, toggle the header row, sum the column; keep or remove rows matching text or a /regex/, split a column, merge a column with the next. |
| **Linter** (Obsidian Linter) | Lint the page or the note (skipped heading levels, stray spaces, empty paragraphs, items and rows, code without a language, very long paragraphs); fix them as one undo step. |
| **Note refactor** (Obsidian Note Refactor) | Extract the selection or the block to a new linked page, split a page at its headings, merge the next page in. |
| **Copy as** | The page, the note, the block or the selection as Markdown, HTML or plain text; a [[link]] to the page. |
| **Links** | Paste a URL over the selection as a link, link the selection, bare URLs to Markdown links and back, list the page's links, remove links; *Check for broken links in this note*, *Copy a link to this block*, *Copy a link to this page*, *Link to a heading…*. |
| **Daily notes** (Obsidian Daily Notes) | Previous and next daily note, open or make the daily note for any day ("yesterday", "+3", a date), tomorrow's, insert a link to one. |
| **Random** (Obsidian Random Note) | Open a random page, a random page with a tag, or a random note from the vault. |
| **Tags** (Obsidian Tag Wrangler) | Rename or merge a tag (nested tags follow) in this note as one undo step, or in every note through Replace across notes' preview; list tags; add or remove a page's tag. |
| **Statistics** (Vault Statistics, Reading Time) | Note and page statistics (words, reading time, blocks, links, tags, to-dos, code languages); the reading time (on) and to-do progress (off) in the page header. |
| **Diagram snippets** (Mermaid Tools, Excalidraw) | Insert a working Mermaid flowchart, sequence, class, state, ER, Gantt, pie, mind map, timeline, git graph or journey; PlantUML sequence, class or use case; a C4 model; an Excalidraw canvas; a Noter diagram or sequence diagram. In a diagram block: show or hide its source, draw a code block as Mermaid, PlantUML or C4, copy the diagram as SVG or save it as a file. |
| **Regex** (RegReplace) | A regex tester over the selection (matches and groups highlighted), replace with a regex, extract or count matches, escape text for a regex. |
| **Compare** (Sublimerge, Compare Side-By-Side) | Compare the selection with the clipboard, this block or page with another, or two texts: a line diff with the changed words marked, whatever their size (very long or very different texts are compared coarsely, and it says so; long unchanged stretches are folded); copy it as a unified diff. |
| **Data formats** (Pretty JSON, Indent XML) | Format or minify XML and HTML, JSON to YAML and back (a documented subset of YAML), JSON to TypeScript interfaces, query strings to JSON and back, wrap or unwrap a JSON string. |
| **Escape & hash** | MD5, CRC-32 and Adler-32 (shown and copied); hex, binary, ROT13, ROT47; JavaScript and C string escapes, backslash-escape quotes, shell and SQL quoting. |
| **Numbers** (Sublime's Increment Selection, Text Pastry) | Increment or decrement numbers (by any step, keeping leading zeros), insert 1, 2, 3 at every cursor or number the lines, sum, average, min and max, thousands separators on and off, round. |
| **Calculator** (Sublime Calculate, Obsidian Numerals) | Evaluate the selection, append "= result", evaluate each line (with variables and a sum line), or calculate in a prompt. Its own parser: no code is run. |
| **Natural dates** (Obsidian Natural Language Dates) | "tomorrow", "next friday", "in 3 days", "dec 25 at 3pm" to dates: convert the selection, insert from words, or convert every @date in the text. |
| **Date format** (Templater) | Insert the date in any moment-style format (formats remembered), the ISO week, the start or end of the week; reformat the ISO dates in the selection; set the default format. |
| **Timestamps** (Epoch Converter) | Unix to ISO 8601 and back (seconds or milliseconds), show a moment every way (local, UTC, relative), insert now in any form. |
| **Colors** (ColorHelper) | Convert colours between hex, rgb() and hsl(), cycle the format, lighten, darken, invert, mix two, WCAG contrast with swatches, a random colour. |
| **Generate** | ULID, UUID v7, nanoid, a random password, hex string or integer, pick a random line, roll dice. |
| **ADR** (adr-tools) | *New decision record…* (the next number, beside the other ADRs or under Decisions), *Set the status of this ADR…*, *Supersede this ADR with a new one…* (links both ways), *Go to a decision record…*, *Insert an index of the decision records*; the status shows in the ADR's page header. |
| **Headings** (Number Headings) | Number the headings on this page or every page (1, 1.1, 1.1.1) and take the numbers off (one that is part of the words, as in “2024 roadmap”, stays); promote or demote every heading; *Insert a table of contents*; *Insert links to this page's headings*; copy the page's or note's outline as Markdown; next and previous heading. |
| **Sections** | A heading and the blocks under it: move it up or down, sort the sections at its level, duplicate, delete, or move it to another page. |
| **Project planner** (core feature) | The [project plan](doc:projects/planner) block and the planner over the whole window, the **Project** menu, *New project plan* (Ctrl Shift N), *New project plan from an example*, *Open a project file…*; opens .mpp, .mpx, MS Project XML and other planners' files, saves as MS Project XML, exports an Excel workbook, a CSV task list, a picture and the Gantt in PDF and Word. Off, plans stay in your notes as placeholders, kept exactly. |`
    },
    {
      id: "generate",
      title: "Making a plugin: noter generate plugin",
      body: `The quickest start is the generator, from a terminal:

\`\`\`sh
noter generate plugin "My tools"            # installed app
bun run noter generate plugin "My tools"    # in a source checkout
\`\`\`

It prints what it made:

\`\`\`text
Created plugin "my-tools":
  ~/Noter/plugins/my-tools/plugin.js
  ~/Noter/plugins/my-tools/README.md
In Noter: Ctrl Shift P → "Plugins: Reload", then type its name.
\`\`\`

Then:

1. In Noter, press \`Ctrl Shift P\` and run **Plugins: Reload**.
2. Type *My tools* in the palette: the example commands are there (*Shout the selection*, *Insert a greeting…*, *Count lines in this code block*), and an example code language.
3. Open \`plugin.js\` in any editor, change it, and run **Plugins: Reload** again.

The id is made from the name (\`My tools\` → \`my-tools\`); \`--id\` picks another. \`--kind block\` (or \`view\`, \`menu\`, \`context-menu\`, \`settings\`, \`status\`, \`panel\`, \`events\`, several with commas, or \`all\`) starts from examples of those extension points. \`--force\` overwrites existing files. Every option is in [Terminal commands](doc:cli/plugins). The palette command *Plugins: How to write a plugin* shows a short version of this.`,
    },
    {
      id: "example",
      title: "Worked example: a palette command",
      body: `A plugin is one ES module whose default export has an \`id\`, a \`name\`, a \`version\` and an \`activate(api)\` function. Here is a whole plugin with two commands. Save it as \`~/Noter/plugins/team-notes/plugin.js\`:

\`\`\`js
// @ts-check
export default {
  id: "team-notes",           // lower-case letters, digits, . _ -
  name: "Team notes",         // the palette shows "Team notes: …"
  version: "1.0.0",
  description: "Sign-offs and a word counter.",

  activate(api) {
    // 1. Insert a sign-off at the caret; asks for the name once.
    api.registerCommand({
      id: "sign-off",          // full id: team-notes.sign-off
      title: "Insert my sign-off",
      keywords: "signature name",
      run: async () => {
        let name = api.settings.get("name", "");
        if (!name) {
          name = await api.ui.prompt({ title: "Sign-off", label: "Your name" });
          if (!name) return;
          api.settings.set("name", name);
        }
        const today = new Date().toISOString().slice(0, 10);
        api.editor.insertText("— " + name + ", " + today);
      },
    });

    // 2. Count the words selected; offered only while text is selected.
    api.registerCommand({
      id: "count-words",
      title: "Count the selected words",
      when: () => api.editor.selection() !== "",
      run: () => {
        const words = api.editor.selection().trim().split(/\\s+/).length;
        api.ui.toast(words + " words", "info");
      },
    });
  },
};
\`\`\`

Run **Plugins: Reload**, then type *team* in the palette: *Team notes: Insert my sign-off* and (with words selected) *Team notes: Count the selected words*.

Things to know:

- A user plugin must be **one file**: it cannot import other files or npm packages. Everything comes through \`api\`.
- \`keys: "Mod+Alt+K"\` on a command binds the key (Mod is Ctrl); it is listed in [Settings › Keyboard](doc:settings/keyboard). A key already taken is left unbound and reported in Settings › Plugins. \`shortcut\` is display only.
- \`api.document.edit(mutate)\` changes the note as **one undo step**.
- Plugin settings (\`api.settings\`) are kept per plugin and survive restarts.
- A plugin that throws gets an error toast and shows its error in Settings › Plugins; the rest of Noter carries on.`,
    },
    {
      id: "api",
      title: "The plugin API",
      body: `\`activate(api)\` receives:

| Member | What it does |
| --- | --- |
| \`api.pluginId\` | The plugin's id. |
| \`api.apiVersion\` | The plugin API this Noter has (6). A plugin's own \`apiVersion\` says which it was written for; a newer one is refused. |
| \`api.registerCommand(cmd)\` | Adds a palette command: \`{ id, title, category?, keywords?, keys?, shortcut?, icon?, hint?, when?, run }\`. The id gets the plugin's id in front. \`when()\` hides it while false. \`keys\` binds a key. \`icon\` is SVG or an icon id such as \`lucide:hash\`. Returns a function that removes it. |
| \`api.registerBlock(spec)\` | A block of its own: see *Extension points* below. |
| \`api.registerMenuItem(menu, item)\`, \`registerMenu(menu)\` | An entry at the end of File, Edit, Insert, Project or View; a menu of its own. |
| \`api.registerContextMenuItem(where, item)\` | A right-click entry: \`"editor"\`, \`"block"\`, \`"page"\`, \`"tab"\` or \`"pane"\`. |
| \`api.registerView(spec)\`, \`api.views.open(id, { asPage? })\`, \`close\`, \`isOpen\`, \`refresh\` | A view over the document, or kept as a page. |
| \`api.vault\` | The tasks of every note (\`tasks\`, \`readTasks\`, \`setTask\`, \`changeTask\`, \`removeTask\`, \`addTask\`, \`showTask\`), and \`showBase(el, base, { change })\`, a base over every page of the vault. |
| \`api.registerSettings({ fields })\` | Its own section of Settings. |
| \`api.registerStatusItem(item)\`, \`registerSidebarPanel(panel)\` | A status-bar label or button; a sidebar panel. |
| \`api.events.on(name, fn)\`, \`api.registerTransform(name, fn)\` | What happens (\`"note-open"\`, \`"page-change"\`, \`"change"\`, \`"save"\` …); changes \`"before-save"\` and \`"after-open"\`. |
| \`api.registerStyle(css)\` | CSS for the app. |
| \`api.registerLanguage(spec)\` | Adds a code-block language: \`{ id, label, aliases?, extensions?, filenames?, load? }\`. \`load()\` returns a CodeMirror language, or a plain stream parser (\`{ name, token(stream, state), startState? }\`). |
| \`api.languages()\` | The known languages. |
| \`api.registerTemplate(t)\` | Adds a note template: \`{ id, name, description, icon, category, keywords?, build(ctx) }\` returning \`{ title, pages }\`. |
| \`api.editor.field()\` | The kind of field with the focus: \`"input"\`, \`"code"\`, \`"rich"\` or \`null\`. |
| \`api.editor.selection()\`, \`fieldText()\` | The selected text; the whole field's text. |
| \`api.editor.replaceSelection(text)\`, \`insertText(text)\` | Replace the selection; insert at the caret. |
| \`api.editor.transformSelection(fn)\` | Runs \`fn(text)\` over the selection (or the whole field, or the last code block). If \`fn\` throws, nothing changes and the message is shown. |
| \`api.editor.transformSelections(fn)\` | Runs \`fn(text, index, count)\` over every cursor or selection of a code block (one elsewhere), as one undo step: "1, 2, 3 at each cursor". |
| \`api.editor.insertHtml(html)\` | Puts formatted text where the selection is (its plain text in code). Escape outside text with \`escapeHtml\`. |
| \`api.editor.caret()\` | Where the caret is: \`{ blockId, itemId, cellId }\` (list item and table cell ids, or \`null\`). |
| \`api.document.doc()\`, \`page()\`, \`block()\` | The open note, page and block (read-only views). |
| \`api.document.path()\` | The open note's file, or \`null\` before it is saved. |
| \`api.document.codeBlock()\`, \`tableBlock()\` | The current block if it is code or a table, else \`null\`. |
| \`api.document.edit(mutate)\` | Changes the note as one undo step, then repaints. |
| \`api.document.findBlock(id)\`, \`insertBlocks(blocks, afterId?)\`, \`replaceBlock(id, blocks)\` | Find, insert and replace blocks. |
| \`api.document.transformPageText(fn)\` | Runs \`fn(text)\` over the words of every text on the page as one undo step, keeping formatting and inline code. For quotes, dashes, accents. |
| \`api.document.focus(blockId, { itemId?, at? })\` | Puts the caret in a block, list item or cell. |
| \`api.workspace.goTo(pageId, blockId?)\`, \`addPages(pages, where?)\` | Open a page (and block); add pages as one undo step (\`{ parentId?, afterId?, atEnd? }\`). |
| \`api.workspace.recentFiles()\`, \`vaultFiles()\`, \`openFile(path)\` | Recent notes; the vault's files; open one. |
| \`api.workspace.replaceAcross(spec, scope?)\` | Replace across notes with the preview of [Find in Notes](doc:search/find-in-notes): \`{ query, replacement, regex?, caseSensitive?, wholeWord? }\`. |
| \`api.registerPageBadge((page, doc) => label)\` | A short label in every page header after the word count ("4 min read"); \`null\` shows none. |
| \`api.ui.toast(message, kind?)\` | A message: \`"info"\`, \`"ok"\` or \`"error"\`. |
| \`api.ui.prompt(options)\` | Asks for text: \`{ title, label?, value?, placeholder?, ok?, multiline? }\`; \`null\` if cancelled. |
| \`api.ui.pick(title, items)\` | A quick pick like the palette over \`{ value, label, hint? }\`; the chosen value or \`null\`. |
| \`api.ui.show(title, textOrElement)\`, \`api.ui.copy(text)\` | A dialog; copy to the clipboard. |
| \`api.ui.showHtml(title, html)\`, \`api.ui.readClipboard()\` | A dialog showing markup (escape outside text); the clipboard's text. |
| \`api.ui.afterRelease(key, repaint)\`, \`finishField(root)\` | Redraws once no mouse button is held, so a click meets what was pressed; finishes the field in use as leaving it would. |
| \`api.ui.refreshStatus()\` | Works the status bar's items out again. |
| \`api.settings.get(key, fallback?)\`, \`set\`, \`remove\`, \`keys\`, \`onChange\` | Settings kept for this plugin (\`get\` without a fallback gives its field's default). |
| \`api.commands.run(id)\`, \`list()\` | Run or list any command, menu commands and other plugins' included. |
| \`api.log(...)\` | Logs to the console, tagged with the plugin's id. |
| \`api.registerFileType(spec)\`, \`api.files\` | A file format it opens, saves back to and exports (Word, CSV, PDF, project files). |
| \`api.registerMode(spec)\` | An editor over the whole window, as the planner is: \`{ id, title, mount(root), isOpen(), paint(), close(), key?, hint? }\`. |
| \`api.registerShortcuts(group)\`, \`api.ui.showShortcuts(surface?)\` | A group of the F1 shortcut sheet, or a sheet of its own. |
| \`api.registerExportFormat\`, \`registerNoteFormat\`, \`registerTextOpener\`, \`registerFileRecipe\`, \`registerFileDrop\` | Side exports (Excel, CSV), formats whole notes are saved in (MS Project XML), and files it reads. |
| \`api.registerItemReveal\`, \`api.selection\`, \`api.document.itemRef\` | Reveal an item inside its block; the shared selection. |
| \`api.document.undo()\`, \`redo()\`, \`save()\`, \`revert()\`, \`change(mutate, parts)\`, \`noteId()\`, \`dirty()\`, \`revision()\` | The note's undo, save and revert, for an editor with its own buttons. |
| \`api.ui.kit\`, \`api.backend.request(name)\`, \`api.registerPracticePage\` | Noter's own widgets (menus, dialogs, the date picker); back-end requests by name; a page of the practice note. |

**Lifecycle**: at start Noter activates the built-in plugins, then reads \`~/Noter/plugins/*/plugin.js\` (or \`plugin.mjs\`, at most 2 MB each). Turning a plugin off removes everything it registered, then calls its \`deactivate()\`. *Plugins: Reload* deactivates all of them and loads them again.`,
    },
    {
      id: "extension-points",
      title: "Extension points: blocks, menus, views, settings and more",
      body: `What a plugin adds looks and behaves like Noter's own: Noter's blocks, menus and status counts go through the same registries. Every \`register…\` returns a function that undoes it, everything is undone when the plugin is turned off, and a throw inside a plugin is caught and listed under it in [Settings › Plugins](doc:settings/plugins).

A **block** of its own, in the \`/\` picker and Insert:

\`\`\`js
api.registerBlock({
  id: "counter",
  title: "Counter",
  create: () => ({ count: 0 }),
  render(ctx) {
    const button = document.createElement("button");
    button.textContent = "Clicked " + ctx.data.count + " times";
    button.onclick = () => ctx.update((data) => ({ count: data.count + 1 })); // one undo step
    ctx.el.append(button);
  },
  text: (data) => "Clicked " + data.count + " times", // search, print, export
});
\`\`\`

It is saved in the note as the plugin's data and moves, copies and undoes like any block. Without the plugin it stays, shown as a placeholder with its words, and is saved as it was.

A **view**, opened from a **menu** of the plugin's own:

\`\`\`js
api.registerView({ id: "board", title: "Board", render(ctx) { ctx.el.textContent = "…"; } });
api.registerMenu({ id: "menu", title: "My tools", items: [{ label: "Open the board", run: () => api.views.open("board") }] });
\`\`\`

A view shows over the document like Settings; *Keep as a page* makes it a page of the note, in its tab and in split view.

A **section of Settings**, and a **status-bar item** that shows a setting:

\`\`\`js
api.registerSettings({ fields: [{ key: "goal", type: "number", label: "Goal", default: 1000 }] });
api.registerStatusItem({ id: "goal", text: () => "Goal: " + api.settings.get("goal") });
\`\`\`

Also: \`registerMenuItem\` (File, Edit, Insert, Project, View), \`registerContextMenuItem\` (the text, a block, a page, a tab, a split pane), \`registerSidebarPanel\`, \`events.on\`, \`registerTransform\` and \`registerStyle\`. *noter generate plugin "My tools" --kind all* writes a working example of each. The built-in Callout, Tasks, Bookmarks, Writing goal and Developer plugins are bigger examples, and the **Project planner** (\`src/plugins/planner\`) is the biggest: its block, its full-window mode, the Project menu, its file types and exports are all registered through \`api\`.`,
    },
    {
      id: "builtin-dev",
      title: "Built-in plugins (in a source checkout)",
      body: `To add a plugin that ships with Noter:

\`\`\`sh
bun run noter generate plugin "My tool" --builtin
\`\`\`

This writes \`src/plugins/my-tool/index.ts\` and adds it to \`src/plugins/index.ts\`, before the file's \`// noter-cli:\` markers (keep them). A built-in plugin is bundled with the app and can import anything the app can. Restart \`bun run dev\` to load it. Put the logic in a DOM-free file beside it and test it with \`bun test\`.`,
    },
  ],
};

export const cli: DocChapter = {
  id: "cli",
  title: "Terminal commands",
  icon: "lucide:terminal",
  summary: "The noter command, installing Noter, and the commands for working on Noter itself.",
  sections: [
    {
      id: "open",
      title: "noter: start Noter and open files",
      body: `Once Noter is installed, the \`noter\` command starts it and opens files in it:

| Command | Does |
| --- | --- |
| \`noter\` | Starts Noter (does nothing if it is already running) |
| \`noter note.noter.html plan.mpp …\` | Opens these files, each in a tab: in the running window, or starting Noter |
| \`noter -h\`, \`noter --help\` | Shows this help |

The files are not passed straight to the app: their full paths are added to \`~/Noter/open.queue\`, which a running Noter watches, and a new Noter reads as soon as its window is ready.

Environment variables:

| Variable | Effect |
| --- | --- |
| \`NOTER_NO_LAUNCH=1\` | Linux: only queue the files; never start Noter |
| \`NOTER_PREFIX=dir\` | Linux: where the app is installed (default \`/opt/noter\`), for trying an unpacked package |`,
    },
    {
      id: "plugins",
      title: "noter generate plugin and noter plugin",
      body: `| Command | Does |
| --- | --- |
| \`noter generate plugin <name>\` | Makes \`~/Noter/plugins/<id>/plugin.js\` and a README (\`noter g plugin\` is short for it) |
| \`noter plugin new <name>\` | The same |
| \`noter plugin list\` | Your plugins: id, version, name and file (\`ls\` works too) |
| \`noter plugin path\` | Prints the plugins folder |
| \`noter --help-cli\` | Help for these commands |

Options for \`generate plugin\`:

| Option | Effect |
| --- | --- |
| \`--id <id>\` | The plugin's id (default: made from the name) |
| \`--dir <folder>\` | Where user plugins live (default \`~/Noter/plugins\`, or \`$NOTER_PLUGINS_DIR\`); also for \`plugin list\` and \`plugin path\` |
| \`--force\` | Overwrite files that exist |
| \`--builtin\` | Make a built-in plugin in a source checkout (\`src/plugins/<id>/index.ts\`, listed in \`src/plugins/index.ts\`) |
| \`--repo <folder>\` | The source checkout for \`--builtin\` (default: found from the current folder upwards) |

In a source checkout, put \`bun run\` in front: \`bun run noter generate plugin "My tools"\`. A walkthrough is in [Making a plugin](doc:plugins/generate).`,
    },
    {
      id: "install",
      title: "Installing and updating",
      body: `In a copy of Noter's source, one script for each system builds Noter and installs it. Run it again to update; your notes and \`~/Noter\` are never touched.

| System | Install or update | Remove |
| --- | --- | --- |
| Debian, Ubuntu | \`./install-linux.sh\` | \`./install-linux.sh --uninstall\` |
| macOS | \`./install-mac.sh\` | \`./install-mac.sh --uninstall\` |
| Windows | \`powershell -ExecutionPolicy Bypass -File install-windows.ps1\` | the same with \`-Uninstall\` |

| Option | On Windows | Does |
| --- | --- | --- |
| \`--build-only\` | \`-BuildOnly\` | Only builds the package: a \`.deb\`, a \`.dmg\`, or a setup program |
| \`--skip-build\` | \`-SkipBuild\` | Reinstalls the last build without building again |
| \`--no-deps\` | \`-NoDeps\` | Doesn't install what the build needs, only says what is missing |
| \`--user\` | | Linux: installs for you only, under \`~/.local\`, with no root (also with \`--uninstall\`) |

Each adds the \`noter\` command and makes \`.mpp\`, \`.mpt\` and \`.mpx\` files open in Noter. On Linux \`.noter.html\` files do too; on macOS and Windows they open in the browser, and Noter is in **Open with**.`,
    },
    {
      id: "desktop",
      title: "Desktop integration for a source checkout",
      body: `| Command | Does |
| --- | --- |
| \`scripts/install-desktop.sh\` | Adds the checkout's build to the applications menu and makes \`.mpp\`, \`.mpt\`, \`.mpx\` and \`.noter.html\` open in it with a double-click (also *Open with* for \`.xer\`, \`.pod\`, \`.gan\` and Markdown). No root. |
| \`scripts/install-desktop.sh --remove\` | Takes that out again |
| \`scripts/noter-open file …\` | What the desktop runs for those files: queues them and starts the newest build if needed |`,
    },
    {
      id: "development",
      title: "Working on Noter",
      body: `In a source checkout:

| Command | Does |
| --- | --- |
| \`bun install\` | Installs the dependencies |
| \`bun run dev\` | Builds the view pages and starts the app (Tauri, \`cargo run\` in \`desktop/\`) |
| \`bun run build\` | Packages the app as a .deb into \`build/\` |
| \`bun test\` | Runs the tests (\`bun test -t "name"\` runs one by name) |
| \`bun run typecheck\` | Type-checks the view, tests and scripts |
| \`bun run icons\` | Regenerates the icon sets |
| \`bun run sample\` | Regenerates the sample note |
| \`bun run noter …\` | The \`noter\` command-line tools, from the source |
| \`cd tools/pdf && uv sync\` | Sets up the PDF exporter (WeasyPrint) |
| \`cd tools/mpp && uv sync\` | Sets up the \`.mpp\` reader (MPXJ; needs Java 11+) |`,
    },
  ],
};

export const howItWorks: DocChapter = {
  id: "how-it-works",
  title: "How Noter works",
  icon: "lucide:layers",
  summary: "Local-first plain files, the window and the engine behind it, what runs in Rust, and the move to Tauri.",
  sections: [
    {
      id: "overview",
      title: "Local first, plain files",
      body: `Noter keeps nothing of yours anywhere but on your computer, in files you can see:

- **A note is one \`.noter.html\` file**: an ordinary web page with one section per page, the blocks as the HTML they mean, diagrams as pictures drawn by the same code as the editor, and the whole note as data at the end. Any browser shows it; Noter reads the data back. See [The file format](doc:files/format).
- **Markdown files** (\`.md\`) and JSON Canvas files (\`.canvas\`) in the vault open as notes too. Noter never writes over them: saving makes a \`.noter.html\`.
- **The vault** is just a folder (\`~/Noter\`, or any folder such as an Obsidian vault). The explorer shows it as it is on disk, and follows changes other programs make.
- Your settings, drafts, templates and plugins are files under \`~/Noter\` too. See [Where things are stored](doc:files/storage).

Because the notes are files, they work with everything else you use: back them up, sync them with any tool you like, or keep them in Git next to the code they describe.`,
    },
    {
      id: "parts",
      title: "The parts of the app",
      body: `Noter is two parts joined by a private channel inside the app:

| Part | What it does |
| --- | --- |
| **The window** (a web view) | Everything you see and touch: the editor and its blocks, the diagram studio, the planner, the explorer, the graph, search, the palette and plugins. The open note lives here, so typing, dragging and undo never wait for anything. |
| **The engine** (the back end) | The work behind the window: reading and writing files, the vault and its index, drafts and sessions, imports and exports, and the heavy lifting described below. |

The window asks the engine for things (open this file, search the vault, save this note) and draws the answers. A note crosses to the engine only when it is written, so editing stays quick even with a large note.

PDF export (WeasyPrint), \`.mpp\` reading (MPXJ) and PlantUML are separate helper programs, set up on first use and run on your computer. See [Privacy and the network](doc:files/privacy).`,
    },
    {
      id: "rust",
      title: "What runs in Rust",
      body: `The work that is heavy on time or memory runs in a **Rust** engine that uses every core of the processor. It gives exactly the same results as the original code, and is tested against it, but is much faster and lighter, so vaults of 100,000 notes stay quick:

- the **search index** and **Find in notes** (words, partial words, regular expressions);
- **reading notes**: \`.noter.html\` files, Markdown files and imported folders of Markdown;
- **opening other documents**: Word, Excel, PDF, RTF, CSV and zip files;
- **walking the vault** for the explorer and Find in notes, and **Replace across notes** in saved files;
- the **knowledge graph**: resolving links between notes, unlinked mentions, and the pages related by what they say;
- the **graph's physics**, the motion of the dots in the graph view (Rust compiled to WebAssembly, running in the window).

Nothing changes in how you use Noter: the same commands, the same files. If the Rust engine cannot load, the original code does the same work, more slowly.`,
    },
    {
      id: "tauri",
      title: "Built on Tauri",
      body: `Noter is a **Tauri 2** app with its whole engine in **Rust**:

- **The system's web view.** The editor, explorer, graph and drawings run in the web view your desktop already has (WebKitGTK on Linux).
- **One way in.** Every request the window makes goes through one Rust entry point (\`dispatch\`); recorded answers keep it honest in the tests.
- **Light.** No JavaScript runtime runs beside the window: one window with a note open takes about 190 MB.
- **Bun only to build.** Bun bundles the window's code and runs its tests, as npm would; the installed app does not use it. Your notes, settings and vault are the same files as before the move.`,
    },
    {
      id: "privacy",
      title: "Privacy",
      body: `Nothing leaves your computer. There is no account, no cloud, no telemetry and no update check, and a saved note never reaches the network. The only downloads are helpers you ask for (the PDF exporter, the \`.mpp\` reader, \`plantuml.jar\`), each fetched once, and web embeds you put on a canvas. Diagrams, search, the knowledge graph and related pages are all worked out on your computer. The details are in [Privacy and the network](doc:files/privacy).`,
    },
  ],
};

export const files: DocChapter = {
  id: "files",
  title: "Files and data",
  icon: "lucide:hard-drive",
  summary: "Where Noter keeps notes, settings, drafts, templates and plugins, and the file format.",
  sections: [
    {
      id: "storage",
      title: "Where things are stored",
      body: `Your notes are wherever you save them. Everything else Noter keeps is here:

| Path | What it holds |
| --- | --- |
| \`~/Noter\` | The default vault folder and save location; Find in notes searches it |
| \`~/Noter/preferences.json\` | Your settings, the recent notes list, and whether Noter has run before |
| \`~/Noter/drafts/\` | Drafts of unsaved notes, one \`.json\` each (see [Saving and drafts](doc:getting-started/saving)) |
| \`~/Noter/session.json\` | The tabs, pages and split layout to reopen at the next start |
| \`<name>.noter-workspace\` | A workspace you saved (File › Workspace): the same record as the session, for saved notes only, kept where you chose |
| \`~/Noter/templates/\` | Your templates and customised built-ins, as ordinary notes |
| \`~/Noter/plugins/<id>/plugin.js\` | Your plugins |
| \`~/Noter/open.queue\` | Files waiting to be opened by the running window |
| \`~/.cache/noter/\` | Helper environments for PDF export and \`.mpp\` reading, and \`tools/plantuml.jar\` (\`$XDG_CACHE_HOME/noter\` if that is set) |

A few view preferences are kept in the app's own storage rather than in a file: the sidebar's width, whether it is hidden, the folders open in the explorer, the outline switch, which plugins are off, plugin settings, recently run commands, and the graph's layout and Display panel.`,
    },
    {
      id: "format",
      title: "The file format",
      body: `A note is one \`.noter.html\` file: a normal web page with one \`<section>\` per page, blocks as the HTML they mean (headings, lists, tables), diagrams as SVG drawn by the same code as the editor, pictures inlined, and a print stylesheet built from the note's page setup. At the end, the whole note is stored as JSON in a \`<script type="application/json" id="noter-document">\` tag. Noter reads only that.

So a note:

- opens in any browser, and prints as it looks;
- needs no other files: icons, pictures, drawings and styles are inside it;
- can be diffed and kept in version control, though the JSON is on one line.

Older notes are brought up to date when they are opened. **File › Export JSON** writes just the data, as \`.noter.json\`, which opens like any note.`,
    },
    {
      id: "privacy",
      title: "Privacy and the network",
      body: `Noter has no accounts, no telemetry and no update checks. A saved note never reaches the network. The network is used only when you ask for something that needs it:

- the first PDF export or \`.mpp\` open sets up its environment with \`uv\`, which downloads packages once;
- the first PlantUML block downloads \`plantuml.jar\` once (diagrams are drawn on your computer, never sent anywhere);
- web embeds you put on a canvas (YouTube, Figma…) load from their sites.

Plugins you install run with the app's rights.`,
    },
    {
      id: "backup",
      title: "Backups and moving to another computer",
      body: `- Your notes are ordinary files: back them up like any other files (\`~/Noter\` if you keep them there).
- To take your setup along, copy \`~/Noter/preferences.json\`, \`~/Noter/templates\` and \`~/Noter/plugins\`.
- To start over with default settings, close Noter and delete \`~/Noter/preferences.json\` (your notes are not in it).`,
    },
  ],
};

export const troubleshooting: DocChapter = {
  id: "troubleshooting",
  title: "Troubleshooting and FAQ",
  icon: "lucide:life-buoy",
  summary: "When something does not work, and common questions.",
  sections: [
    {
      id: "pdf",
      title: "PDF export fails",
      body: `PDF export runs WeasyPrint through \`uv\`. The first export sets it up, which needs the network once.

- Install \`uv\` if it is missing (see docs.astral.sh/uv).
- In a source checkout, run \`cd tools/pdf && uv sync\`.
- A \`weasyprint\` on your \`PATH\` is used as a last resort. It must be version 67 or newer.
- A picture that links to a file on your disk is left out, so a note from someone else cannot read your files. Paste the picture into the note to keep it.

The error message shows the last lines WeasyPrint printed. Meanwhile you can open the saved \`.noter.html\` in a browser and print it to PDF, or export to Word.`,
    },
    {
      id: "mpp",
      title: ".mpp files do not open",
      body: `Run **Project › Can Noter open .mpp files here?**. It checks Java (11 or newer: \`sudo apt install default-jre\`) and the reader (\`cd tools/mpp && uv sync\` in a checkout). MS Project XML, Excel and CSV plans open without either.`,
    },
    {
      id: "plantuml",
      title: "PlantUML shows an error",
      body: `- *Java is missing*: install Java 11 or newer.
- *The download failed*: the first PlantUML block needs the network once, to fetch \`plantuml.jar\` into \`~/.cache/noter/tools\`.
- An \`!include\` of a file or web address is refused on purpose; the standard library (\`!include <C4/C4_Container>\`) works.
- Graphviz (\`sudo apt install graphviz\`) is needed by some diagram kinds.`,
    },
    {
      id: "plugins",
      title: "A plugin does not load",
      body: `Open [Settings › Plugins](doc:settings/plugins) or run *Plugins: List installed*: a plugin that failed shows its error. Common causes: a syntax error, a missing \`id\` or \`activate\`, an id another plugin already uses, an \`import\` of another file (a user plugin must be one file), or a file over 2 MB. Fix it and run *Plugins: Reload*.`,
    },
    {
      id: "keys",
      title: "A shortcut does nothing",
      body: `- The desktop may take some keys first: on Linux, \`Alt\` drag (moving windows) and \`Ctrl Alt ↑ ↓\` (workspaces) often never reach Noter.
- Many keys depend on where the focus is: \`Ctrl G\` groups in the diagram studio but opens the graph elsewhere; \`Ctrl D\` in a code block selects the next occurrence instead of duplicating the block; \`?\` does nothing while you type.
- The planner has its own keys: \`F1\` there shows them.`,
    },
    {
      id: "lost-work",
      title: "Did I lose my work?",
      body: `Probably not. With drafts on (the default), unsaved notes come back as unsaved tabs at the next start. Their drafts are in \`~/Noter/drafts\`. Undo (\`Ctrl Z\`) also brings back deleted pages and blocks until you close the note. If the note was saved, it is where you saved it: **File** lists recent notes, and \`Ctrl Shift F\` finds text in every note under \`~/Noter\`.`,
    },
    {
      id: "faq",
      title: "Questions people ask",
      body: `**Can I edit a note in another program?** The \`.noter.html\` is for reading anywhere and editing in Noter. To work elsewhere, export Markdown (or a vault), Word or JSON Canvas.

**Can Noter open my Obsidian vault?** Yes: **File › Open a folder of Markdown**, or point the explorer at it in Settings › Files. Noter never writes over \`.md\` files; saving makes a \`.noter.html\`.

**Can it save \`.mpp\`?** No open tool can. Save as MS Project XML, which Microsoft Project opens without loss.

**Where are my settings?** In \`~/Noter/preferences.json\`. See [Where things are stored](doc:files/storage).

**How do I change a shortcut?** Not possible yet; the palette runs any command by name.

**Is there a mobile or web version?** No: Noter is a desktop app. Its saved notes open in any browser, read-only.`,
    },
  ],
};
