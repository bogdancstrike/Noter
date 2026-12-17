# Plugins and the command palette

Noter's **command palette** (Ctrl+Shift+P) lists every command the app has:
the File, Edit, Insert, Project and View menus, and everything plugins add.
Type a few letters of a command's name, in any order (`set py`, `py set`,
`tsb` for "Toggle sidebar"), and press Enter. Commands run recently come first.

The palette remembers what was selected before it opened. A command like
"Text: Sort lines" works on the text you selected, and Escape leaves
everything as it was.

**Plugins** add commands, code-block languages and note templates. Some
ship with Noter. You can write your own as one JavaScript file each.

## Writing a plugin

```sh
noter generate plugin "My tools"            # installed app
bun run noter generate plugin "My tools"    # in a source checkout
```

That creates `~/Noter/plugins/my-tools/plugin.js` and a README. In Noter,
run **Plugins: Reload** from the palette, then type "My tools": the example
commands are listed. Edit `plugin.js` and reload again.

A plugin is an ES module whose default export is a `NoterPlugin`:

```js
export default {
  id: "my-tools",            // lower-case letters, digits, . _ -
  name: "My tools",          // the palette category for its commands
  version: "0.1.0",
  description: "What it does",

  activate(api) {
    api.registerCommand({
      id: "shout",                 // full id: "my-tools.shout"
      title: "Shout the selection",
      keywords: "upper case",
      run: () => api.editor.transformSelection((text) => text.toUpperCase() + "!"),
    });
  },

  deactivate() {},           // optional
};
```

User plugins are loaded from a blob URL, so a plugin must be **one file**.
It cannot import other files or npm packages. Everything it needs comes
through `api`.

A plugin runs with the same rights as Noter. **Only install plugins you trust.**

### Lifecycle

1. At startup, Noter activates the built-in plugins in list order, then
   reads `~/Noter/plugins/*/plugin.js` (or `plugin.mjs`; 2 MB at most).
2. A plugin is imported, checked (it needs an `id` and `activate`), and then
   `activate(api)` is called. It may be `async`.
3. **Plugins: Reload** deactivates every plugin, reads the folder again, and
   activates everything that is enabled.
4. Turning a plugin off (in **Plugins: List installed** or Settings ›
   Plugins) calls `deactivate()`. It also removes everything the plugin
   registered through `api`: commands, languages and templates. Use
   `deactivate` only for your own timers and listeners.

A plugin that fails (a syntax error, a throw in `activate`, or an id already
taken) gets an error toast, and the error shows in **Plugins: List installed**.
The rest of the app and the other plugins carry on. A command that throws
shows its message in a toast.

Which plugins are off is kept in localStorage (`noter.plugins.disabled`).

### API reference

`activate(api)` receives:

| | |
| --- | --- |
| `api.pluginId` | The plugin's id. |
| `api.registerCommand(cmd)` | Adds a palette command. `cmd` is `{ id, title, category?, keywords?, shortcut?, icon?, hint?, when?, run }`. The id is prefixed with `"<plugin id>."`. `category` defaults to the plugin's name. `when()` hides the command while it returns false. `shortcut` is display only: it does not bind the keys. `icon` is SVG markup or an icon id such as `"lucide:hash"`. Returns a disposer. |
| `api.registerAction(action)` | Adds an action over picked things (docs/PLATFORM.md, Actions): `{ id, title, group, appliesTo(ctx), run(ctx), icon?, hint?, shortcut?, keywords?, primary?, danger?, order? }`. `ctx` is `{ selection, focus, surface }`: `selection` is the picked items as ItemRefs (`{ kind: "page", note, pageId }`, `{ kind: "note", note: { path, noteId } }`, `{ kind: "folder", path }`, … see `src/shared/itemref.ts`), `focus` the open page, `surface` who asks (`"pages"`, `"files"`, `"palette"`, `"graph"`). `group` is one of `open`, `create`, `view`, `organise`, `share`, `danger` and decides where it sits; `appliesTo` decides whether it is offered and should be cheap. The action shows up at once in every right-click menu over picked things, in a single row's menu, in the command palette's **Selection** group and, with a `primary` rank, in the selection bar. A `danger` action must ask before it changes anything. The id is prefixed with `"<plugin id>."`. Returns a disposer. |
| `api.registerLanguage(spec)` | Adds a code-block language: `{ id, label, aliases?, extensions?, filenames?, load? }`. `load()` returns a CodeMirror `LanguageSupport`, `Language` or `StreamLanguage`. A plain JS plugin can return a bare **stream parser** instead (`{ name, token(stream, state), startState? }`), and Noter wraps it. `load` runs once, the first time a block uses the language. Without `load`, the language is plain text with a name. Returns a disposer. |
| `api.languages()` | The known languages: `{ id, label, aliases, extensions, filenames }[]`. |
| `api.registerTemplate(t)` | Adds a note template to the gallery (`NoteTemplate` in `shared/templatekit.ts`: `{ id, name, description, icon, category, keywords?, build(ctx) → { title, pages } }`). Returns a disposer. |
| `api.editor.field()` | The kind of field with the focus: `"input"`, `"code"` (a CodeMirror code block), `"rich"` (a text block), or `null`. |
| `api.editor.selection()` | The selected text in that field (`""` when there is none). |
| `api.editor.fieldText()` | The whole text of that field. |
| `api.editor.replaceSelection(text)` | Replaces the selection and leaves the new text selected. Returns false when no field has the focus. |
| `api.editor.insertText(text)` | Inserts at the caret. |
| `api.editor.transformSelection(fn)` | Runs `fn(text) → text` over the selection. With nothing selected it takes the whole field. With no field focused it takes the code block the caret was last in. If `fn` throws, nothing changes and the message is shown. Returns false when there was nothing to work on. |
| `api.editor.transformSelections(fn)` | Runs `fn(text, index, count) → text` over every selection range as it is, empty ones included: each cursor of a code block's multi-cursor selection (Sublime's Ctrl+D, Alt+drag), one range elsewhere. One undo step. Returns false when no field has the focus. Used for "insert 1, 2, 3 at each cursor". |
| `api.editor.insertHtml(html)` | Puts markup where the selection is: formatted in a text block, as its plain text in a code block or input. The markup is the plugin's own: escape anything from outside with `escapeHtml`. |
| `api.editor.caret()` | Where the caret is: `{ blockId, itemId, cellId }`, the list item or table cell ids when it is in one (otherwise `null`). |
| `api.document.doc()` / `page()` / `block()` | The open note, the current page, and the current block (read-only views). |
| `api.document.codeBlock()` / `tableBlock()` | The current block if it is a code block or a table, otherwise `null`. |
| `api.document.edit(mutate)` | Changes the note as **one undo step** and repaints. Inside `mutate`, look blocks up again by id. |
| `api.document.findBlock(id)` | `{ page, block, index }` or `null`. |
| `api.document.insertBlocks(blocks, afterId?)` | Inserts blocks after the current block (or after `afterId`) as one undo step. Build blocks with the factories in `shared/document.ts` (built-in plugins), or as plain objects shaped like `shared/types.ts`. |
| `api.document.replaceBlock(id, blocks)` | Swaps one block for others. |
| `api.document.transformPageText(fn, { code? })` | Runs `fn(text) → text` over the words of every text on the current page (paragraphs, headings, quotes, list items, table cells; code blocks only with `code: true`) as **one undo step**, keeping formatting, links and inline code. For character-level changes (quotes, dashes, accents), not line-based ones. Returns how many blocks changed. |
| `api.document.focus(blockId, { itemId?, at? })` | Puts the caret in a block, or in one of its list items or cells, at its `"start"` or `"end"`. |
| `api.workspace.goTo(pageId, blockId?)` | Opens a page of the note in front, scrolled to a block if given. |
| `api.workspace.addPages(pages, { parentId?, afterId?, atEnd? })` | Adds pages (one undo step) inside a page, after one, at the top level's end, or else beside the current page, and opens the first. Levels are made relative to where they land. |
| `api.workspace.recentFiles()` | Recently opened notes, newest first (paths). |
| `api.workspace.vaultFiles()` | Every note, Markdown file and canvas in the vault folder: `{ path, name, kind }[]`. |
| `api.workspace.openFile(path)` | Opens a note from disk (or switches to it). |
| `api.workspace.replaceAcross({ query, replacement, regex?, caseSensitive?, wholeWord? }, scope?)` | Replace across notes with Find in Notes' preview: every change can be checked before it is applied, and undone after. `scope` is `"everywhere"` (default), `"open"`, `"note"` or `"page"`. |
| `api.registerPageBadge((page, doc) => label \| null)` | Adds a short label to every page header's meta line, after the word count ("4 min read"); refreshed as you type. Returns a disposer. |
| `api.ui.toast(message, kind?)` | Shows a message: `"info"`, `"ok"` or `"error"`. |
| `api.ui.prompt({ title, label?, value?, placeholder?, ok?, multiline? })` | Asks for text. Resolves to `null` when cancelled. |
| `api.ui.pick(title, [{ value, label, hint? }])` | Asks for one choice in a quick pick: the command palette's look, with the list narrowed by fuzzy matching as you type (↑ ↓ to move, Enter to choose). Resolves to the chosen `value`, or `null` when cancelled (Escape). The focus and selection it took are given back before it resolves. |
| `api.ui.show(title, textOrElement)` | Shows a dialog with a Close button. |
| `api.ui.copy(text)` | Copies text to the clipboard. Resolves to whether it worked. |
| `api.ui.readClipboard()` | The clipboard's text (`""` when it cannot be read). |
| `api.ui.showHtml(title, html)` | Shows markup (a report, a table, a diff) in a dialog. Escape anything from the note or the user with `escapeHtml`. |
| `api.settings.get(key, fallback)` / `set(key, value)` / `remove(key)` / `keys()` | Per-plugin settings, stored as JSON under `noter.plugin.<id>.`. |
| `api.commands.run(id)` / `list()` | Runs or lists any command, including menu commands (`menu.file.save`, …) and other plugins' commands. |
| `api.log(...)` | `console.log`, tagged with the plugin id. |

An action, offered wherever pages are picked (the explorer's menus and
selection bar, the palette's **Selection** group):

```js
api.registerAction({
  id: "count-pages",
  title: (ctx) => `Count ${ctx.selection.length} pages`,
  group: "view",
  appliesTo: (ctx) => ctx.selection.length > 0 && ctx.selection.every((ref) => ref.kind === "page"),
  run: (ctx) => api.ui.toast(`${ctx.selection.length} pages picked`),
});
```

The types are in `src/mainview/plugins/api.ts`. The generated `plugin.js`
carries the same contract as JSDoc, so `// @ts-check` in an editor
type-checks it.

### Built-in plugins (for contributors)

```sh
bun run noter generate plugin "My tool" --builtin
```

This writes `src/plugins/my-tool/index.ts` (using `definePlugin` from
`mainview/plugins/api.ts`) and adds it to `src/plugins/index.ts`. That file
is a plain list. The CLI inserts before its two `// noter-cli:` markers, so
keep them. A built-in plugin is bundled with the app and can import anything
the app can (CodeMirror grammars, `shared/` helpers).

Put the logic in a DOM-free file beside `index.ts` and test it with
`bun test`, as the plugins listed below do (`transforms.ts`, `csv.ts`, …).

`src/plugins/common.ts` has the helpers the built-ins share:
`transformText(api, fn, { page? })` (the selection, else the field, else
the last code block, else, with `page`, every text on the page),
`sourceText(api)`, `insertText(api, text)` and `askNumber(api, …)`.
`src/plugins/fakeapi.ts` is a stand-in `PluginAPI` for tests: a pretend
field with a selection (several, for a code block), a note in memory, and
prompts and picks that answer from a queue. A plugin's `plugin.test.ts`
activates it there and runs every command:

```ts
const api = await activateAll(fakeApi({ field: fieldOf("b\na") }), myPlugin);
await api.run("my-plugin.sort");
expect(api.field!.text).toBe("a\nb");
expect(api.edits).toBe(0); // document edits, each one undo step
```

`src/plugins/registry.test.ts` activates every built-in plugin and checks
that ids are well formed and every palette entry is unique.

## The CLI

```
noter generate plugin <name> [--builtin] [--dir <folder>] [--repo <folder>] [--id <id>] [--force]
noter plugin new <name>       same as generate plugin
noter plugin list             your plugins: id, version, name, file
noter plugin path             the plugins folder
noter --help-cli              help
```

The CLI is `src/cli/noter.ts`: one file with no dependencies. The app ships it as
`Resources/app/cli/noter.ts`. The installed `/usr/bin/noter` runs it on the
bundled bun (`/opt/noter/bin/bun`) when its first argument is `generate`,
`plugin` or `--help-cli`. Any other argument still opens files. In a checkout,
use `bun run noter …`. `$NOTER_PLUGINS_DIR` overrides `~/Noter/plugins`.

## Built-in plugins

There are 36. Each is one switch in **Settings › Plugins** (with a filter
and each plugin's number of commands) and one group in the palette: type
its name ("Lines", "Outliner", "Colors" …) to see all it offers. Text
commands work on the selection, else the whole block or field the caret
is in, else the code block the caret was last in, and each change is one
undo step. Commands for a list or a table are offered only when the caret
is in one. Inspired by Sublime Text packages and Obsidian community
plugins (named after each).

| Plugin | Commands |
| --- | --- |
| **syntax-highlighting** | Category *Syntax*: `Highlight as <language>` for every known language (Bash, Python, Java, Dockerfile, Go, Rust, SQL, YAML, …), `Choose highlighting language…` (a quick pick), `Remove highlighting (plain text)`, `Detect language and highlight` (shebang and telltale lines). Each acts on what you are on, like Sublime's Set Syntax: the **selection** (selected text in a paragraph, heading or quote becomes a code block in that language), else the **code block** the caret is in, else **every code block on the page** (on a page without code, the text block the caret is in becomes code). Also `Code: Insert code block…`. Registers extra languages from `@codemirror/legacy-modes`: Haskell, Erlang, Clojure, Elm, Julia, Fortran, Pascal, Tcl, Visual Basic, Verilog, VHDL, Puppet, HTTP, Gherkin, LaTeX, Jinja, Octave/MATLAB, OCaml, F#, Scheme, Common Lisp, D, Crystal, Sass, Stylus, Pug, CoffeeScript, SPARQL, Cypher, NSIS. |
| **text-tools** | Sort lines (A→Z, Z→A, natural order), unique lines, reverse lines or characters, trim whitespace, remove blank lines, UPPER, lower, Title, Sentence, camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, slugify. |
| **insert** | Date, long date, time, ISO timestamp, Unix timestamp, UUID, lorem ipsum (one paragraph or N). |
| **csv-tools** | `CSV: Convert CSV to table` (from the selection or a code block; the delimiter is detected). `Table: Export as CSV / TSV / Markdown table / SQL INSERT statements` (added as a code block under the table, and copied). |
| **json-tools** | Format, minify, sort keys, validate; convert an array of objects to a table. |
| **encode** | Base64, URL and HTML encode/decode; SHA-1, SHA-256 and SHA-512 of the selection. |
| **word-count** | Words, characters, lines, paragraphs, reading and speaking time of the selection, the page or the whole note. |
| **Lines** (Sublime's Sort Lines, Filter Lines) | Shuffle, join (with a space or any separator), split on a separator, sort by length or numerically, unique ignoring case, remove adjacent duplicates, trim trailing whitespace, collapse blank lines, number lines and take numbers or bullets off, add a prefix or suffix, keep or remove lines matching text or a /regex/, duplicate lines. |
| **Wrap** (Sublime's Wrap Plus) | Hard-wrap at 72, 80, 100 or any column, keeping list markers, quote marks and indentation; unwrap paragraphs. |
| **Typography** (SmartyPants) | Straight to smart quotes and back, dashes and ellipses (and back to ASCII), normalize spaces, fix all. With nothing selected and no field, the whole page (code blocks left alone). |
| **Unicode** | Strip accents, normalize (NFC, NFD, NFKC), remove invisible characters, transliterate to ASCII, \uXXXX escape and unescape, show code points. |
| **Indentation** | Tabs to spaces and back (width remembered), reindent 2 to 4 and 4 to 2, remove common indentation, indent and outdent lines. |
| **Align** (Sublime's Alignment) | Line up the selected lines on =, :, commas, pipes, any text, or every occurrence of it. |
| **Markdown** (Markdown Table Formatter) | Format a Markdown table, sort a list with its sub-items, toggle task boxes, bullets to numbers and back, renumber, heading level up or down, remove Markdown formatting. |
| **Outliner** (Obsidian Outliner) | In a list: move an item up or down with its children, indent and outdent, sort, toggle done, check or uncheck all, remove done items or move them to the bottom, convert the list's style, copy it as Markdown. |
| **Table tools** (Obsidian Advanced Tables) | In a table: insert, delete and move rows and columns, sort by the column, transpose, remove duplicate or empty rows, trim cells, fill down, toggle the header row, sum the column. |
| **Linter** (Obsidian Linter) | Lint the page or the note (skipped heading levels, stray spaces, empty paragraphs, items and rows, code without a language, very long paragraphs); fix them as one undo step. |
| **Note refactor** (Obsidian Note Refactor) | Extract the selection or the block to a new linked page, split a page at its headings, merge the next page in. |
| **Copy as** | The page, the note, the block or the selection as Markdown, HTML or plain text; a [[link]] to the page. |
| **Links** | Paste a URL over the selection as a link, link the selection, bare URLs to Markdown links and back, list the page's links, remove links. |
| **Daily notes** (Obsidian Daily Notes) | Previous and next daily note, open or make the daily note for any day ("yesterday", "+3", a date), tomorrow's, insert a link to one. |
| **Random** (Obsidian Random Note) | Open a random page, a random page with a tag, or a random note from the vault. |
| **Tags** (Obsidian Tag Wrangler) | Rename or merge a tag (nested tags follow) in this note as one undo step, or in every note through Replace across notes' preview; list tags; add or remove a page's tag. |
| **Statistics** (Vault Statistics, Reading Time) | Note and page statistics (words, reading time, blocks, links, tags, to-dos, code languages); the reading time (on) and to-do progress (off) in the page header. |
| **Diagram snippets** (Mermaid Tools, Excalidraw) | Insert a working Mermaid flowchart, sequence, class, state, ER, Gantt, pie, mind map, timeline, git graph or journey; PlantUML sequence, class or use case; a C4 model; an Excalidraw canvas; a Noter diagram or sequence diagram. |
| **Regex** (RegReplace) | A regex tester over the selection (matches and groups highlighted), replace with a regex, extract or count matches, escape text for a regex. |
| **Compare** (Sublimerge, Compare Side-By-Side) | Compare the selection with the clipboard, this block or page with another, or two texts: a line diff with the changed words marked; copy it as a unified diff. |
| **Data formats** (Pretty JSON, Indent XML) | Format or minify XML and HTML, JSON to YAML and back (a documented subset of YAML), JSON to TypeScript interfaces, query strings to JSON and back, wrap or unwrap a JSON string. |
| **Escape & hash** | MD5, CRC-32 and Adler-32 (shown and copied); hex, binary, ROT13, ROT47; JavaScript and C string escapes, backslash-escape quotes, shell and SQL quoting. |
| **Numbers** (Sublime's Increment Selection, Text Pastry) | Increment or decrement numbers (by any step, keeping leading zeros), insert 1, 2, 3 at every cursor or number the lines, sum, average, min and max, thousands separators on and off, round. |
| **Calculator** (Sublime Calculate, Obsidian Numerals) | Evaluate the selection, append "= result", evaluate each line (with variables and a sum line), or calculate in a prompt. Its own parser: no code is run. |
| **Natural dates** (Obsidian Natural Language Dates) | "tomorrow", "next friday", "in 3 days", "dec 25 at 3pm" to dates: convert the selection, insert from words, or convert every @date in the text. |
| **Date format** (Templater) | Insert the date in any moment-style format (formats remembered), the ISO week, the start or end of the week; reformat the ISO dates in the selection; set the default format. |
| **Timestamps** (Epoch Converter) | Unix to ISO 8601 and back (seconds or milliseconds), show a moment every way (local, UTC, relative), insert now in any form. |
| **Colors** (ColorHelper) | Convert colours between hex, rgb() and hsl(), cycle the format, lighten, darken, invert, mix two, WCAG contrast with swatches, a random colour. |
| **Generate** | ULID, UUID v7, nanoid, a random password, hex string or integer, pick a random line, roll dice. |

## More plugin ideas

- **Snippets**: named text snippets with `{{date}}`-style fields, inserted from the palette.
- **Markdown paste**: turn pasted Markdown into blocks, using `shared/markdown.ts`.
- **Diagram helpers**: auto-layout, align, or recolour the selected nodes (for built-in plugins that import `diagramops.ts`).
- **Language packs**: Terraform/HCL, Nix, Zig or Elixir grammars as stream parsers.
- **Time zones**: convert a time between zones.
- **Spaced repetition**: flashcards from `question :: answer` lines.
- **Kanban from a list**: turn a list with headings into a board.
