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
| `api.document.doc()` / `page()` / `block()` | The open note, the current page, and the current block (read-only views). |
| `api.document.codeBlock()` / `tableBlock()` | The current block if it is a code block or a table, otherwise `null`. |
| `api.document.edit(mutate)` | Changes the note as **one undo step** and repaints. Inside `mutate`, look blocks up again by id. |
| `api.document.findBlock(id)` | `{ page, block, index }` or `null`. |
| `api.document.insertBlocks(blocks, afterId?)` | Inserts blocks after the current block (or after `afterId`) as one undo step. Build blocks with the factories in `shared/document.ts` (built-in plugins), or as plain objects shaped like `shared/types.ts`. |
| `api.document.replaceBlock(id, blocks)` | Swaps one block for others. |
| `api.ui.toast(message, kind?)` | Shows a message: `"info"`, `"ok"` or `"error"`. |
| `api.ui.prompt({ title, label?, value?, placeholder?, ok?, multiline? })` | Asks for text. Resolves to `null` when cancelled. |
| `api.ui.pick(title, [{ value, label, hint? }])` | Asks for one choice in a quick pick: the command palette's look, with the list narrowed by fuzzy matching as you type (↑ ↓ to move, Enter to choose). Resolves to the chosen `value`, or `null` when cancelled (Escape). The focus and selection it took are given back before it resolves. |
| `api.ui.show(title, textOrElement)` | Shows a dialog with a Close button. |
| `api.ui.copy(text)` | Copies text to the clipboard. Resolves to whether it worked. |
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

| Plugin | Commands |
| --- | --- |
| **syntax-highlighting** | Category *Syntax*: `Highlight as <language>` for every known language (Bash, Python, Java, Dockerfile, Go, Rust, SQL, YAML, …), `Choose highlighting language…` (a quick pick), `Remove highlighting (plain text)`, `Detect language and highlight` (shebang and telltale lines). Each acts on what you are on, like Sublime's Set Syntax: the **selection** (selected text in a paragraph, heading or quote becomes a code block in that language), else the **code block** the caret is in, else **every code block on the page** (on a page without code, the text block the caret is in becomes code). Also `Code: Insert code block…`. Registers extra languages from `@codemirror/legacy-modes`: Haskell, Erlang, Clojure, Elm, Julia, Fortran, Pascal, Tcl, Visual Basic, Verilog, VHDL, Puppet, HTTP, Gherkin, LaTeX, Jinja, Octave/MATLAB, OCaml, F#, Scheme, Common Lisp, D, Crystal, Sass, Stylus, Pug, CoffeeScript, SPARQL, Cypher, NSIS. |
| **text-tools** | Sort lines (A→Z, Z→A, natural order), unique lines, reverse lines or characters, trim whitespace, remove blank lines, UPPER, lower, Title, Sentence, camelCase, PascalCase, snake_case, CONSTANT_CASE, kebab-case, slugify. |
| **insert** | Date, long date, time, ISO timestamp, Unix timestamp, UUID, lorem ipsum (one paragraph or N). |
| **csv-tools** | `CSV: Convert CSV to table` (from the selection or a code block; the delimiter is detected). `Table: Export as CSV / TSV / Markdown table / SQL INSERT statements` (added as a code block under the table, and copied). |
| **json-tools** | Format, minify, sort keys, validate; convert an array of objects to a table. |
| **encode** | Base64, URL and HTML encode/decode; SHA-1, SHA-256 and SHA-512 of the selection. |
| **word-count** | Words, characters, lines, paragraphs, reading and speaking time of the selection, the page or the whole note. |

## More plugin ideas

- **Snippets**: named text snippets with `{{date}}`-style fields, inserted from the palette.
- **Markdown paste**: turn pasted Markdown into blocks, using `shared/markdown.ts`.
- **Regex replace**: a prompt for a pattern and a replacement over the selection or the page.
- **Number tools**: sum, average and min/max of the numbers in the selection or a table column; increment numbers in a column.
- **Table tools**: transpose, sort a table by a column, de-duplicate rows.
- **Diagram helpers**: auto-layout, align, or recolour the selected nodes (for built-in plugins that import `diagramops.ts`).
- **Language packs**: Terraform/HCL, Nix, Zig or Elixir grammars as stream parsers.
- **Daily note**: open or create today's page with a template.
- **Timestamps**: convert epoch ↔ ISO, and convert between time zones.
- **Hash and ID**: ULID, nanoid, and short random passwords.
- **Export helpers**: copy the page as Markdown or plain text, or copy a table as HTML.
- **Unicode**: normalise quotes, strip diacritics, show the code points of a character.
