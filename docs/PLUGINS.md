# Plugins and the command palette

Noter's **command palette** (Ctrl+Shift+P) lists every command the app has:
the File, Edit, Insert, Project and View menus, and everything plugins add.
Type a few letters of a command's name, in any order (`set py`, `py set`,
`tsb` for "Toggle sidebar"), and press Enter. Commands run recently come first.

The palette remembers what was selected before it opened. A command like
"Text: Sort lines" works on the text you selected, and Escape leaves
everything as it was.

**Plugins** extend every part of Noter: commands and keys, blocks of
their own in a page, entries in the menu bar and in right-click menus,
whole views, sections of Settings, the status bar and the sidebar, and
what happens as notes are opened and saved (see
[Extension points](#extension-points)). Some ship with Noter. You can
write your own as one JavaScript file each.

## Writing a plugin

```sh
noter generate plugin "My tools"            # installed app
bun run noter generate plugin "My tools"    # in a source checkout
```

That creates `~/Noter/plugins/my-tools/plugin.js` and a README. In Noter,
run **Plugins: Reload** from the palette, then type "My tools": the example
commands are listed. Edit `plugin.js` and reload again. `--kind block`
(or `view`, `menu`, `context-menu`, `settings`, `status`, `panel`,
`events`, several with commas, or `all`) starts from an example of those
extension points instead.

A plugin is an ES module whose default export is a `NoterPlugin`:

```js
export default {
  id: "my-tools",            // lower-case letters, digits, . _ -
  name: "My tools",          // the palette category for its commands
  version: "0.1.0",
  apiVersion: 3,             // the plugin API it was written for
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
   Plugins) first removes everything the plugin registered through `api`:
   commands, keys, blocks' drawing (the blocks stay in the notes), menus,
   modes, file types, views, settings sections, status items, panels,
   listeners, transforms and styles. Then it calls `deactivate()`, so the
   plugin is still whole while the app repaints without it. Use
   `deactivate` only for your own timers and listeners.

A plugin that fails (a syntax error, a throw in `activate`, an id already
taken, or a newer `apiVersion` than the app's) gets an error toast, and the
error shows in **Settings › Plugins**. The rest of the app and the other
plugins carry on. A command that throws shows its message in a toast;
what fails later while it runs (a block that cannot be drawn, a key already
taken, a listener that throws) is listed under the plugin there too.

**Settings › Plugins** lists every plugin, built in or yours, with a switch.
Each row shows its description, what it adds while on ("Adds: 4 commands,
1 block, 1 menu, 7 menu items, 1 mode, 1 file type, 4 formats", counted
from its `register…` calls), and a **core feature** mark for Noter's own
features built as plugins (`core: true`: the planner, Word, PDF, CSV,
syntax highlighting). Turning one off asks nothing: a line above the list
says what went ("Project planner is off. Gone until you turn it back on:
…; its blocks stay in your notes as placeholders and are saved exactly as
they are"), and the row keeps saying what turning it on brings back. The
filter matches names, descriptions, "core" and what a plugin adds.

Which plugins are off is kept in localStorage (`noter.plugins.disabled`).
A plugin with `enabledByDefault: false` (the Developer tools) is installed
but off until turned on (`noter.plugins.enabled`).

### API reference

`activate(api)` receives:

| | |
| --- | --- |
| `api.pluginId` | The plugin's id. |
| `api.apiVersion` | The plugin API this Noter has (6). |
| `api.registerCommand(cmd)` | Adds a palette command. `cmd` is `{ id, title, category?, keywords?, keys?, shortcut?, icon?, hint?, when?, run }`. The id is prefixed with `"<plugin id>."`. `category` defaults to the plugin's name. `when()` hides the command while it returns false. `keys` binds a key to it (see [Commands and keys](#commands-and-keys)); `shortcut` is display only. `icon` is SVG markup or an icon id such as `"lucide:hash"`. Returns a disposer. |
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
| `api.document.path()` | The open note's file, or `null` while it has never been saved. |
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
| `api.document.noteId()` / `dirty()` / `revision()` | The open note's id (stable while it is open, for state of your own per note), whether it has unsaved changes, and a number every change moves on: keep what you worked out from the note until it does. |
| `api.document.undo()` / `redo()` / `canUndo()` / `canRedo()` | The note's own undo history, for a plugin's editor that has its own Undo buttons (the planner's). |
| `api.document.save()` / `revert()` | Save (as Ctrl+S does), and discard the changes since the last save (asking first, as File › Revert does). |
| `api.document.change(mutate, paint?)` | Like `edit`, but repaints only the parts named: `"doc"`, `"sidebar"`, `"chrome"`, `"modes"`. For an editor that redraws itself. `api.document.repaint(...parts)` repaints without a change. |
| `api.document.itemRef(blockId, item)` | An ItemRef for something inside a block (a task in a plan), for actions and the shared selection. |
| `api.workspace.openNote(doc, { path?, format?, message? })` | Opens a note the plugin built (a project file read into a plan) in a new tab, with the format it should be saved back in. |
| `api.workspace.replaceAcross({ query, replacement, regex?, caseSensitive?, wholeWord? }, scope?)` | Replace across notes with Find in Notes' preview: every change can be checked before it is applied, and undone after. `scope` is `"everywhere"` (default), `"open"`, `"note"` or `"page"`. |
| `api.registerFileType(spec)` | A file format of its own: the extensions it opens, how, and how a note is written back to it. See [File types](#file-types). Returns a disposer, which takes the format away (opening such a file then says which plugin to turn on). |
| `api.files.export(type, { scope?, pageId?, withChildren?, preset?, directory?, filename? })` | Writes the note, a page (with its subpages) or the picked blocks to a file through a registered type's `write`, asking for the name and folder unless given. Resolves to whether a file was written. |
| `api.files.saveText(text, { extension, filename, title?, directory? })` | Asks where, then writes text to a file (a CSV, an SVG…). A name that is taken is asked about, never replaced by itself. |
| `api.files.saveNoteAs(type)` / `api.files.open()` | Save the note as a registered type (it is then saved back there), or the Open dialog. |
| `api.files.types()` / `pickFolder()` / `presets()` | The registered types, a folder picker, the export presets (Settings › Export). |
| `api.files.exportFormat(id, { target?, title?, filename? })` | Exports through a format of `registerExportFormat` (asking for the name). |
| `api.files.saveImage(data, { format, title, filename })` | Asks where, then writes a picture: SVG text, a PNG data URI, or a function that draws it once the name is chosen. A taken name is asked about too. |
| `api.registerMode(spec)` | An editor over the whole window: see [Modes](#modes). |
| `api.registerShortcuts({ group, surface?, rows })` | A group of the keyboard-shortcut sheet (F1). With `surface`, the group belongs to the plugin's own sheet: `api.ui.showShortcuts(surface)` shows only those groups and a way to all. |
| `api.registerItemReveal(kind, (blockId, item) => boolean)` | What "Reveal" does for an ItemRef inside a block of that kind (the planner opens on the task). |
| `api.registerExportFormat({ id, label, extension, render(doc, target?) })` | A side export (MS Project XML, an Excel workbook, a CSV task list) rendered in the view and written by the back end. |
| `api.registerNoteFormat({ id, label, extension, write(doc), warn?, available?, hint? })` | A format whole notes are saved in, offered in Save as when `available(doc)` (MS Project XML for a note holding a plan); `warn(doc)` says what it cannot keep. |
| `api.registerTextOpener({ test(name, text), open(text, name) })` | A dropped or opened text file the plugin reads into a note (an MS Project XML file). |
| `api.registerFileRecipe(kind, build)` | How a recipe the back end sends (a project file it read) becomes a note. |
| `api.registerFileDrop({ test(name), open(file) })` | A file dropped on the window that the plugin opens from its bytes (an .mpp). |
| `api.registerPracticePage(title, build)` | A page of the practice note (Documentation › Practice). |
| `api.selection` | The shared selection of ItemRefs: `get()`, `source()`, `set(refs, from)`, `clear(from?)`, `onChange(listener)`. |
| `api.backend.request(name, params?)` | A back-end request by name (the planner's `openProject`, `projectTools`). |
| `api.ui.kit` | The app's own widgets, so a plugin's editor looks like Noter: `h`, `clear`, `select`, `menu`, `menuAt`, `closeMenu`, `modal`, `announce`, the date picker, `dateField`, `quickPick`, `actionsMenu`, `svgToPng`. |
| `api.ui.modeOpening(id)` / `api.ui.showShortcuts(surface?)` | Tell the app a mode is opening (other modes and the diagram studio close), and show the shortcut sheet. |
| `api.registerPageBadge((page, doc) => label \| null)` | Adds a short label to every page header's meta line, after the word count ("4 min read"); refreshed as you type. Returns a disposer. |
| `api.ui.toast(message, kind?)` | Shows a message: `"info"`, `"ok"` or `"error"`. |
| `api.ui.prompt({ title, label?, value?, placeholder?, ok?, multiline? })` | Asks for text. Resolves to `null` when cancelled. |
| `api.ui.pick(title, [{ value, label, hint? }])` | Asks for one choice in a quick pick: the command palette's look, with the list narrowed by fuzzy matching as you type (↑ ↓ to move, Enter to choose). Resolves to the chosen `value`, or `null` when cancelled (Escape). The focus and selection it took are given back before it resolves. |
| `api.ui.show(title, textOrElement)` | Shows a dialog with a Close button. |
| `api.ui.copy(text)` | Copies text to the clipboard. Resolves to whether it worked. |
| `api.ui.readClipboard()` | The clipboard's text (`""` when it cannot be read). |
| `api.ui.showHtml(title, html)` | Shows markup (a report, a table, a diff) in a dialog. Escape anything from the note or the user with `escapeHtml`. |
| `api.ui.afterRelease(key, repaint)` | Runs `repaint` when no mouse button is held: at once, or after the release and its click, once for each `key`. A redraw between a press and its click takes away what is being clicked. `views.refresh` and a view's `setState` wait like this by themselves. |
| `api.ui.finishField(root)` | Finishes the field in use inside `root` as leaving it would (`change`, `blur`), before you change what it shows. True when there was one. |
| `api.ui.refreshStatus()` | Works out the status bar's items again. |
| `api.settings.get(key, fallback?)` / `set(key, value)` / `remove(key)` / `keys()` / `onChange(listener)` | Per-plugin settings, stored as JSON under `noter.plugin.<id>.`. Without a fallback, `get` gives the default of the field `registerSettings` declared. `onChange` hears changes made in Settings and by `set`. |
| `api.registerBlock(spec)` | A block of its own: see [Blocks](#blocks). |
| `api.registerMenuItem(menu, item)` / `registerMenu(menu)` | Menu bar entries and menus: see [Menus](#menus). |
| `api.registerContextMenuItem(where, item)` | Right-click entries: see [Right-click menus](#right-click-menus). |
| `api.registerView(spec)` / `api.views.open(id, { state?, asPage? })` / `close(id)` / `isOpen(id)` / `refresh(id)` | Views: see [Views](#views). |
| `api.registerSettings(spec)` | A section of Settings: see [Settings](#settings). |
| `api.registerStatusItem(item)` / `registerSidebarPanel(panel)` | See [Status bar and sidebar](#status-bar-and-sidebar). |
| `api.events.on(name, listener)` / `api.registerTransform(name, fn)` | See [Events and transforms](#events-and-transforms). |
| `api.registerStyle(css)` | CSS for the app: see [Styles](#styles). |
| `api.commands.run(id)` / `list()` | Runs or lists any command, including menu commands (`menu.file.save`, …) and other plugins' commands. |
| `api.vault.tasks()` / `readTasks()` / `setTask(task, done)` / `changeTask(task, { status, text, deadline })` / `removeTask(task)` / `addTask(text, { status, deadline })` / `showTask(task)` / `front()` | The to-dos and dated board cards of every note, open or saved. `tasks()` answers at once with what is known; `readTasks()` reads the saved notes that changed (true: ask again). `setTask` is one undo step in an open note and is written to the file of one that is not, never over a version that was not read. |
| `api.vault.showBase(el, base, { change, leave? })` | Draws a base over every page of the vault in `el`, following the notes as they change. `change(base)` is given the query after each change, for the plugin to keep; `leave()` is called before a page is opened from it. |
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
`src/mainview/plugins/extensions.test.ts` drives every extension point in
the booted app through one user plugin; `src/e2e/scenarios/pluginpoints.ts`
does the same in the real app.

## Extension points

Everything Noter shows can be added to by a plugin, and what a plugin adds
looks and behaves like Noter's own: its blocks sit in the same picker, its
menu entries in the same menus, its settings in the same Settings page.
Noter's own blocks, menus and status counts go through the same registries
(`mainview/blockregistry.ts`, `menuregistry.ts`, `statusitems.ts`,
`sidebarpanels.ts`), so a plugin is not a second-class citizen.

Three rules hold for every point:

- **Every `register…` returns a disposer**, and everything a plugin registered
  is undone when it is turned off or reloaded. `deactivate` is only for your
  own timers and listeners.
- **A plugin's failure stays its own.** A throw in a render, a menu, a status
  item or a listener is caught, shown where it happened (a red box in place of
  a block, a toast for something you clicked) and listed under the plugin in
  **Settings › Plugins**. The app and the other plugins carry on.
- **Ids are the plugin's.** Every id (`"counter"`) becomes `"<plugin id>.counter"`.

| Point | Call | Built-in plugins using it |
| --- | --- | --- |
| Palette commands (with keys) | `registerCommand` | all of them; Callout binds a key |
| Actions over picked things | `registerAction` | Bookmarks |
| Code-block languages | `registerLanguage` | Syntax highlighting |
| Note templates | `registerTemplate` | — (see `shared/notetemplates.ts`) |
| Page-header labels | `registerPageBadge` | Statistics, ADR |
| File types (open, save back, export) | `registerFileType`, `files` | Word, CSV, PDF |
| Blocks | `registerBlock` | Callout, Project planner (a kind of its own: `kind: "project"`) |
| Full-window editors | `registerMode` | Project planner |
| Shortcut sheet groups | `registerShortcuts`, `ui.showShortcuts` | Project planner (its own F1 sheet) |
| Side exports and note formats | `registerExportFormat`, `registerNoteFormat`, `files.exportFormat` | Project planner (MS Project XML, Excel, CSV task list) |
| Files read by the plugin | `registerTextOpener`, `registerFileRecipe`, `registerFileDrop` | Project planner |
| Reveal inside a block, shared selection | `registerItemReveal`, `selection`, `document.itemRef` | Project planner |
| Practice-note pages | `registerPracticePage` | Project planner |
| Menu bar entries and menus | `registerMenuItem`, `registerMenu` | Tasks (View › Tasks), Developer (a menu of its own), Project planner (the Project menu, File › New, Open, Export, Insert, the explorer's + › More) |
| Right-click menus | `registerContextMenuItem`, a block's `menu` | Bookmarks (page, text, tab), Callout (its block menu) |
| Views | `registerView`, `views.open` | Tasks, Database, Developer |
| Settings sections | `registerSettings` | Statistics, Date format, JSON, Linter, Writing goal |
| Status bar | `registerStatusItem` | Writing goal (and Noter's own counts) |
| Sidebar panels | `registerSidebarPanel` | Bookmarks |
| Events | `events.on` | Bookmarks, Writing goal, Developer |
| Transforms | `registerTransform` | Linter (fix on save), Callout (Markdown callouts on import) |
| Styles | `registerStyle` | Callout, Tasks, Bookmarks, Developer |

`noter generate plugin "<name>" --kind all` writes a working example of
each of these into one `plugin.js`.

### Commands and keys

```js
api.registerCommand({
  id: "shout",
  title: "Shout the selection",
  keys: "Mod+Alt+Shift+U", // Mod is Ctrl (Cmd on a Mac)
  run: () => api.editor.transformSelection((text) => text.toUpperCase() + "!"),
});
```

`keys` binds the key for real: it is listed in **Settings › Keyboard**
(under "Plugin: <name>") where it can be changed like Noter's own. A key
that is already taken, cannot be bound, or would fire while typing (no
Ctrl, Alt or function key) is left unbound and reported on the plugin in
**Settings › Plugins**. `shortcut` is still accepted, as display only.

### Blocks

A block of the plugin's own: offered in the `/` picker, **Insert** and the
"+" menus (under `group`, default "Plugins"), drawn and edited by the
plugin, saved in the `.noter.html` note as the plugin's JSON.

```js
api.registerBlock({
  id: "counter",
  title: "Counter",
  icon: "lucide:plus",
  create: () => ({ count: 0 }),
  render(ctx) {
    const button = document.createElement("button");
    button.textContent = "Clicked " + ctx.data.count + " times";
    button.onclick = () => ctx.update((data) => ({ count: data.count + 1 }));
    ctx.el.append(button);
  },
  text: (data) => "Clicked " + data.count + " times",
  markdown: (data) => "**Clicked " + data.count + " times**",
  menu: (ctx) => [{ label: "Back to zero", run: () => ctx.update({ count: 0 }) }],
});
```

- `render(ctx)` draws into `ctx.el` (the frame, picking and the
  block's menu are Noter's). It runs again after every change, undo and
  repaint; return a function to clean up timers before the next one.
- `ctx.update(next)` changes the data as **one undo step** and draws again.
  `ctx.set(next)` is for a field being typed in: it changes the data
  without drawing again, one undo step per run of typing.
- In the note the block is `{ kind: "plugin", id, type: "<plugin>.counter",
  data, text }`. `text` is what `text(data)` returned at the last change:
  search, the word count, the outline and Word export read it, so they work
  without the plugin (and in the Rust back end, which never runs plugins).
- `html(data)` is the block printed, in PDF and in the saved file (escape
  what came from the note); without it the text is printed. `markdown(data)`
  is its Markdown export; without it the text is.
- Copy and paste, drag and drop, duplicate, move to another page and undo
  work as for any block: they move the data.
- **A kind of its own.** With `kind: "project"` the block is saved as
  `{ kind: "project", id, … }` (the block itself is the data) rather than
  as `{ kind: "plugin", … }`: how the planner keeps the stored format notes
  had before it was a plugin. Such a block may also give `normalize(raw,
  id)` (what the note reader may trust), `open(ctx)` (what double-click
  does: the planner opens), `docx(data, word)` and `pictures(data)` (Word
  export), `svg(data)` (one picture), `renew(data)` (new ids for a copy's
  parts), `pick: false` (kept out of the picker) and `noun: "plan"` (the
  status bar counts "· 2 plans"). While the plugin is off the block is kept
  raw, exactly as read; when it comes back the open notes read it again.
- **The plugin turned off, or never installed:** the block stays in the
  note, shown as a placeholder with its words ("Counter — its plugin
  (my-tools) is off or not installed"), and is saved exactly as it was read.
  Turn the plugin on and it draws again. Both note readers (TypeScript
  `shared/serialize.ts` and Rust `native/src/note/norm.rs`) keep it whole.

### Menus

```js
// An entry at the end of File, Edit, Insert or View, of File › New ("file.new"), File › Open
// other ("file.open"), File › Export ("file.export"), the explorer's + › More ("page.new"),
// or of another plugin's menu by its full id ("planner.project"; "project" is kept as its alias).
api.registerMenuItem("view", { label: "Tasks", icon: "lucide:list-checks", command: "tasks.open" });
// Or entries worked out each time the menu opens.
api.registerMenuItem("file", () => recent.map((path) => ({ label: path, run: () => api.workspace.openFile(path) })));
// A menu of its own in the menu bar, after View (also in the compact "Menu").
api.registerMenu({
  id: "menu",
  title: "Developer",
  items: [
    { label: "Event log", run: () => api.views.open("events") },
    { separator: true },
    { label: "More", submenu: [{ label: "Reload plugins", command: "plugins.reload" }] },
  ],
});
```

A menu of its own goes after View, or before `"edit"`, `"insert"` or
`"view"` with `before` (the planner's Project menu sits before View, where
it was when it was part of the core).

An entry runs `run`, or a command by its full id (`command`), whose key
is then shown beside it. Entries take `icon`, `hint`, `shortcut`,
`checked`, `disabled`, `danger`, `separator` and `submenu`.

### Right-click menus

```js
api.registerContextMenuItem(["page", "editor"], {
  label: "Bookmark",
  when: (ctx) => !!ctx.pageId,
  run: (ctx) => bookmark(ctx.path, ctx.pageId),
});
```

`where` is `"editor"` (in a text field, with the selection in
`ctx.selection`), `"block"` (a block's menu: a right-click or the Menu key
on a block that is not text), `"page"` (the page header and the page's
row in the explorer), `"tab"` or `"pane"` (a split pane's header). `ctx`
is `{ where, path, noteId, pageId, blockId, block, selection }`. A
plugin block's own entries come from its spec's `menu(ctx)`. For actions
over several picked things (the explorer's selection), use
`registerAction`.

### Views

A page of its own in the document area, like the graph or Settings: a
board, a dashboard, an inspector.

```js
api.registerView({
  id: "tasks",
  title: "Tasks",
  initialState: () => ({ filter: "open" }),
  render(ctx) {
    // ctx.el, ctx.state, ctx.setState(next), ctx.mode ("panel" | "page"), ctx.close()
  },
  text: (state) => "…", // its words, when it is kept as a page (search)
});
api.registerCommand({ id: "open", title: "Open the tasks", run: () => api.views.open("tasks") });
```

`views.open(id)` shows it over the document area (Escape or × closes it);
the state lasts for the session and the view is drawn again as the note
changes. Its **Keep as a page** button (or `views.open(id, { asPage: true })`)
makes it a page of the note: saved with it (the state is the page's block
data), in its tab, in split view, undoable, and "Open as a panel" again.
`views.refresh(id)` draws it again when something it shows changed
elsewhere; `views.close(id)` and `views.isOpen(id)` do what they say. A
view with `asBlocks(state)` puts blocks of the app's own on that page
instead of itself (Database: a base).

### Settings

```js
api.registerSettings({
  description: "The goal shows in the status bar.",
  fields: [
    { key: "enabled", type: "toggle", label: "Show the goal", default: true },
    { key: "goal", type: "number", label: "Target", default: 1000, min: 1, step: 50 },
    { key: "scope", type: "select", label: "Counts", default: "note", options: [{ value: "note", label: "The note" }, { value: "page", label: "The page" }] },
    { key: "title", type: "text", label: "Title", default: "", placeholder: "…" },
  ],
});
api.settings.get("goal");               // the saved value, else the field's default
api.settings.onChange((key, value) => { /* follow a change made in Settings */ });
```

The section is listed in **Settings** under "Plugin settings" (and from
the plugin's row in **Settings › Plugins**), drawn with Noter's own
controls, and saved per plugin (`noter.plugin.<id>.<key>`) as each control
changes. `text` takes `multiline`; `number` takes `min`, `max`, `step`.

### Status bar and sidebar

```js
api.registerStatusItem({
  id: "progress",
  text: () => words() + " words",      // null or "" hides it
  title: "Writing goal",
  run: () => api.commands.run("writing-goal.set"), // optional: a button
  align: "right",
});
api.registerSidebarPanel({
  id: "bookmarks",
  title: "Bookmarks",
  render({ el, refresh }) {
    el.textContent = "…";
    return api.settings.onChange(() => refresh()); // a cleanup, run before the next draw
  },
});
```

Status items are worked out again whenever the app repaints, after any of
the plugin's settings changes, and on `api.ui.refreshStatus()`. A sidebar
panel sits under the explorer, folds (remembered) and is drawn again on
`refresh()`; with `when()`, it shows only while that is true (asked again
as the sidebar is drawn and after any of the plugin's settings changes:
Bookmarks shows once there is a bookmark).

### Events and transforms

```js
api.events.on("page-change", ({ noteId, pageId }) => {});
// "note-open", "note-close", "note-leave" (still in front: keep what is half typed), "note-read" (about to be saved or exported, or Noter closed: take what is half typed and leave it open, the person may go on typing), "note-switch", "page-change", "change", "save", "vault-change", "selection-change"

api.registerTransform("before-save", (doc, { path, format }) => {
  doc.title = doc.title.trim(); // one undo step; what is saved
});
api.registerTransform("after-open", (doc, { path, format }) => {
  // a note opened or made in a tab (path null for imports, templates, New)
});
```

`change` and `selection-change` come a moment after the last change, not
on every keystroke. `before-save` runs on Save and Save as; `after-open`
before the note is shown, so a plugin can turn imported Markdown that
means one of its blocks (`> [!note]`) into that block, as Callout does.

### Styles

```js
api.registerStyle(".callout { border-left: 4px solid var(--accent); }");
```

CSS for the app, removed when the plugin is turned off. Use the app's
variables (`--accent`, `--text`, `--text-dim`, `--panel`, `--line`,
`--radius`, `--danger`) to follow the theme. A plugin block is
`<div class="pblock" data-type="<plugin>.<id>">`.

### File types

```js
api.registerFileType({
  id: "org",                      // also the note's format when it is saved back
  label: "Org-mode file",
  extensions: [".org"],
  // Opened in the view: the bytes come to `open`, which returns a note.
  open: (file) => orgToNote(file.text()),
  saveBack: true,                 // Ctrl+S writes the .org file again
  saveBackNote: "Comments and pictures are not kept in Org files.",
  write: (doc, ctx) => ({ text: noteToOrg(doc) }),
});
```

A type says **what it opens** and **how it writes**:

- `open: "native"` uses a reader Noter has (Word, RTF, PDF, CSV, Excel, project plans: the
  Rust back end reads them); a function gets `{ name, path, bytes, text() }` and returns a
  `NoterDoc` (or a promise of one). `afterOpen(doc, info)` tidies what was read
  (CSV guesses the header row there) and may note things in `info.meta` for the save.
- `write(doc, ctx)` returns `{ text }`, `{ bytes }`, `{ entries: [{ name, data }] }` (a zip, such
  as a .docx) or `{ printHtml, preset? }` (printed to PDF). `ctx` says why (`"save"` or
  `"export"`), the file's `path` and `meta`, the export `preset`, the `scope`
  (`"note"`, `"page"`, `"selection"`) and the `whole` note. A throw is shown as the error.
- `saveBack` (or a function of the open file) means a file opened this way is the note's
  file: Save writes it back with `write`. With `saveBackNote`, the first save of each note
  asks first, showing that note (Cancel, Save as a Noter note…, or Save as the format).
  A type without `saveBack` leaves an opened file alone: Save asks for a new Noter note.
- `exportMenu: false` keeps it out of File › Export; `saveAs: true` offers it in Save As
  for any note (otherwise only a note opened from that format sees it there).

Only one plugin may open an extension. Turning the plugin off takes its types away, and
opening such a file then says which plugin to turn on. The Word, CSV and PDF plugins
are built this way (`src/plugins/word`, `csv`, `pdf`). The Project planner registers the
project files (`.mpp`, `.mpt`, `.mpx`, MS Project XML and the other planners' formats) with
`open: "native"`: the Rust back end reads them into a plan.

### Modes

An editor over the whole window, as the planner is: the tabs, the explorer
and the status bar stay; the page gives way.

```js
api.registerMode({
  id: "planner",
  title: "Planner",
  mount(root) { /* build your bar and body inside root, once */ },
  isOpen: () => openBlockId !== null,
  paint() { /* draw again from the note */ },
  close() { openBlockId = null; },
  key(event, inText) { return false; },  // true: handled (Escape, F1, your keys)
  hint: () => "Drag a bar to move it",   // the status bar's hint while open
});
```

Open it by setting your state, calling `api.ui.modeOpening("planner")`
(other modes and the diagram studio close) and `api.document.repaint("modes")`.
Choosing a page in the explorer closes every mode. The mode is taken away
with the plugin; a mode left open when the plugin is turned off simply goes.

### API version

`apiVersion` in the plugin says which plugin API it was written for
(`PLUGIN_API_VERSION` in `api.ts`, now **6**: 3 added `registerFileType` and `files`; 4 added
what the planner needed to become a plugin: modes, shortcut groups, item reveal, side
exports and note formats, text openers, file recipes and drops, practice pages, the shared
selection, `backend.request`, `ui.kit`, the note's undo, save and revert, and kind blocks; 5
added `vault` and the event "vault-change"; 6 added `vault.changeTask` and `removeTask`, and a
stage and a deadline to `addTask`.
Plugins without one are taken
as 1, which still loads). A plugin asking for a newer API than the app has
is refused, saying which it needs. `api.apiVersion` is the app's.


## The big example: the Project planner

The planner (`src/plugins/planner/`) is a whole application inside Noter,
and it is a plugin like any other: turn it off in Settings › Plugins and
the Project menu, its commands, its block in the pickers, its file types
and exports go; notes that hold plans keep them as placeholders, saved byte
for byte, and get them back when it is on again. The core never imports
it (`plannerguard.test.ts` fails if anything outside `src/plugins` does),
and it reaches the app only through `api` (one module, `bridge.ts`, holds
the api and wraps it for the rest of the planner).

| What | How it is registered |
| --- | --- |
| The plan block (Gantt chart, its own toolbar, Word and PDF export) | `registerBlock({ kind: "project", group: "Planning", normalize, open, docx, pictures, svg, renew, noun: "plan", … })`; drawn by `blockview.ts` |
| The planner over the whole window | `registerMode` (`planner.ts` draws it; its own undo buttons use `document.undo` / `canUndo`; Save and Discard `document.save` / `revert`) |
| Its CSS | `registerStyle(planner.css)` |
| The Project menu, before View | `registerMenu({ id: "project", before: "view", items })` |
| File › New project plan (Ctrl Shift N), from an example, Open a project file, Export, Insert › Project plan, + › More › Project plan | `registerCommand`, `registerMenuItem("file.new" / "file.open" / "file.export" / "insert" / "page.new")` |
| .mpp, .mpt, .mpx, MS Project XML, Primavera, GanttProject … | `registerFileType({ id: "msproject", open: "native" })`, `registerFileDrop`, `registerTextOpener`, `registerFileRecipe` |
| MS Project XML, Excel workbook, CSV task list | `registerExportFormat`, `registerNoteFormat` (Save as MS Project XML) |
| Its F1 sheet and View › Planner keyboard shortcuts | `registerShortcuts({ surface: "planner" })`, `ui.showShortcuts("planner")` |
| Reveal on a task, tasks in the shared selection | `registerItemReveal("project")`, `selection`, `document.itemRef` |
| Its page of the practice note | `registerPracticePage` |
| The .mpp check (Java and the reader) | `backend.request("projectTools")` |

Notes saved before the move open unchanged: the stored kind stayed
`"project"`, and both note readers keep a block of a plugin kind whole.

## The CLI

```
noter generate plugin <name> [--kind <kinds>] [--builtin] [--dir <folder>] [--repo <folder>] [--id <id>] [--force]
noter plugin new <name>       same as generate plugin
noter plugin list             your plugins: id, version, name, file
noter plugin path             the plugins folder
noter --help-cli              help
```

The CLI is part of the app binary: `noter-tauri --cli …` (desktop/src/cli.rs,
scaffolds in desktop/templates/). The installed `noter` command hands it its
arguments when the first one is `generate`, `plugin` or `--help-cli`. Any other
argument still opens files. In a checkout, use `bun run noter …` (it runs
`cargo run --release --manifest-path desktop/Cargo.toml -- --cli`, after
`bun run app` has built the window once). `$NOTER_PLUGINS_DIR` overrides `~/Noter/plugins`.

## Built-in plugins

There are 47. Each is one switch in **Settings › Plugins** (with a filter,
what each adds, and the core features marked) and one group in the palette: type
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
| **CSV** (was csv-tools) | The **.csv** and **.tsv** file types: opened as a table (delimiter, quotes, encoding (UTF-8, UTF-16 by its BOM, else Windows-1252) and line ends detected; the header row guessed), and saved back in the same style, cells nobody changed exactly as they were; a character Windows-1252 does not have makes the file UTF-8, and Noter says so. `CSV: Open a CSV file…`, `Save the note as a CSV file…`, `Convert CSV to table` (from the selection or a code block), `Export base as CSV…`, `Copy base as a table below it`. In a table: `Copy as CSV`, `Copy as TSV (paste into a spreadsheet)`, `Copy as Markdown table`, `Save as a CSV file…`, `Save as a TSV file…`, and `Export as CSV / TSV / Markdown table / SQL INSERT statements` (added as a code block under the table). |
| **Word** | The **.docx** file type (opened, saved back as .docx, exported) and .doc/.rtf (opened). `Word: Open…`, `Export note…`, `Export page…`, `Export page with its subpages…`, `Export selected blocks…`, `Export note with a preset…`, `Save note as a Word document…`. The export keeps headings, lists, tables, pictures, links, code, callouts (shaded boxes), review comments (as Word comments) and the preset's header and footer; the import keeps footnotes and endnotes (numbered, listed at the end). |
| **PDF** | The **.pdf** file type: opened (headings by type size, paragraphs joined over page breaks, running heads and page numbers dropped, lists) and exported. `PDF: Open…`, `Export note…`, `Export page…`, `Export page with its subpages…`, `Export selected blocks…`, `Export note with a preset…`, `Export each page as PDF…` (one file a page, into a folder), `Page size…`, `Orientation of this page…`, `Orientation of every page…`, `Margins…`. |
| **json-tools** | Format, minify, sort keys, validate; convert an array of objects to a table. No number, repeated key or string is changed by it. The indentation is set in Settings › JSON. |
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
| **Table tools** (Obsidian Advanced Tables) | In a table: insert, delete and move rows and columns, sort by the column, transpose, remove duplicate or empty rows, trim cells, fill down, toggle the header row, sum the column; keep or remove the rows matching text or a /regex/ (in a column or any), split a column at a separator, merge a column with the next. |
| **Linter** (Obsidian Linter) | Lint the page or the note (skipped heading levels, stray spaces, empty paragraphs, items and rows, code without a language, very long paragraphs); fix them as one undo step; fix on save (Settings › Linter, off by default). |
| **Note refactor** (Obsidian Note Refactor) | Extract the selection or the block to a new linked page, split a page at its headings, merge the next page in. |
| **Copy as** | The page, the note, the block or the selection as Markdown, HTML or plain text; a [[link]] to the page. |
| **Links** | Paste a URL over the selection as a link, link the selection, bare URLs to Markdown links and back, list the page's links, remove links; check the note for broken links (to deleted pages or blocks, or empty), copy a link to this block or page, link to a heading. |
| **Daily notes** (Obsidian Daily Notes) | Previous and next daily note, open or make the daily note for any day ("yesterday", "+3", a date), tomorrow's, insert a link to one. |
| **Random** (Obsidian Random Note) | Open a random page, a random page with a tag, or a random note from the vault. |
| **Tags** (Obsidian Tag Wrangler) | Rename or merge a tag (nested tags follow) in this note as one undo step, or in every note through Replace across notes' preview; list tags; add or remove a page's tag. |
| **Statistics** (Vault Statistics, Reading Time) | Note and page statistics (words, reading time, blocks, links, tags, to-dos, code languages); the reading time (on) and to-do progress (off) in the page header, switched in Settings › Statistics. |
| **Diagram snippets** (Mermaid Tools, Excalidraw) | Insert a working Mermaid flowchart, sequence, class, state, ER, Gantt, pie, mind map, timeline, git graph or journey; PlantUML sequence, class or use case; a C4 model; an Excalidraw canvas; a Noter diagram or sequence diagram. On a Mermaid, PlantUML or C4 block: show or hide its source, draw a code block as one of them, copy the diagram as SVG or save it as an .svg file. |
| **Regex** (RegReplace) | A regex tester over the selection (matches and groups highlighted), replace with a regex, extract or count matches, escape text for a regex. |
| **Compare** (Sublimerge, Compare Side-By-Side) | Compare the selection with the clipboard, this block or page with another, or two texts: a line diff with the changed words marked, whatever their size (very long or very different texts are compared coarsely, and it says so; long unchanged stretches folded); copy it as a unified diff. |
| **Data formats** (Pretty JSON, Indent XML) | Format or minify XML and HTML, JSON to YAML and back (a documented subset of YAML), JSON to TypeScript interfaces, query strings to JSON and back, wrap or unwrap a JSON string. |
| **Escape & hash** | MD5, CRC-32 and Adler-32 (shown and copied); hex, binary, ROT13, ROT47; JavaScript and C string escapes, backslash-escape quotes, shell and SQL quoting. |
| **Numbers** (Sublime's Increment Selection, Text Pastry) | Increment or decrement numbers (by any step, keeping leading zeros), insert 1, 2, 3 at every cursor or number the lines, sum, average, min and max, thousands separators on and off, round. |
| **Calculator** (Sublime Calculate, Obsidian Numerals) | Evaluate the selection, append "= result", evaluate each line (with variables and a sum line), or calculate in a prompt. Its own parser: no code is run. |
| **Natural dates** (Obsidian Natural Language Dates) | "tomorrow", "next friday", "in 3 days", "dec 25 at 3pm" to dates: convert the selection, insert from words, or convert every @date in the text. |
| **Date format** (Templater) | Insert the date in any moment-style format (formats remembered), the ISO week, the start or end of the week; reformat the ISO dates in the selection; set the default format. |
| **Timestamps** (Epoch Converter) | Unix to ISO 8601 and back (seconds or milliseconds), show a moment every way (local, UTC, relative), insert now in any form. |
| **Colors** (ColorHelper) | Convert colours between hex, rgb() and hsl(), cycle the format, lighten, darken, invert, mix two, WCAG contrast with swatches, a random colour. |
| **Generate** | ULID, UUID v7, nanoid, a random password, hex string or integer, pick a random line, roll dice. |
| **Callout** (Obsidian and GitHub callouts) | A block: a note, tip, warning or danger box with a title and words, in the `/` picker under Text and Insert; its kind changed from its menu or its button. `Insert a callout` (Ctrl+Alt+Shift+C) wraps the selected words. Printed in colour; Markdown `> [!warning] Title`, and imported Markdown callouts come back as callouts. |
| **Database** (Obsidian Bases) | View › Database: the pages of every note as a base over the vault: *Every page*, *Decisions*, *By status*, and the person's own, each in the View menu too. Kept as they were left; "Keep as a page" adds a base block to the note. |
| **Tasks** (Obsidian Tasks) | View › Tasks: one to-do planner, as a board (To do, In progress, Done) or a list. Tasks added there go to the board of the note `~/Noter/Tasks.noter.html`, whatever the vault; the to-dos of every note and the board cards with a deadline are in it too. Added, dragged on, changed, given a deadline, ticked and deleted (with Undo, also Ctrl+Z) in place: one undo step in an open note, written to the file of one that is not. `Add a task…` from the palette. "Keep as a page" adds the view to the note. |
| **Bookmarks** (Obsidian Bookmarks) | Bookmark a page from its menu, the text's right-click menu, a tab's menu or the explorer's selection; a Bookmarks panel in the sidebar opens them (any saved note), follows renames, removes them. |
| **Writing goal** (Better Word Count goals) | A word target for the note or the page, its progress in the status bar (click to change it), a toast when it is reached; set in Settings › Writing goal. |
| **ADR** (adr-tools, log4brains) | `New decision record…` (the next ADR number, under the note's Decisions page or beside the other ADRs), `Set the status of this ADR…`, `Supersede this ADR with a new one…` (status and links written both ways), `Go to a decision record…`, `Insert an index of the decision records` (a table with links); the status in the ADR page's header. |
| **Headings** (Markdown All in One, Number Headings) | Number the headings on this page or every page (1, 1.1, 1.1.1) and take the numbers off (one that is part of the words, as in “2024 roadmap”, stays), promote or demote every heading, insert a table of contents or links to this page's headings, copy the page's or the note's outline as Markdown, next and previous heading. |
| **Sections** (VS Code's outline, Outliner) | A heading and what is under it: move up or down past its neighbour, sort the sections at a level (A→Z, Z→A), duplicate, delete, move to another page. One undo step each. |
| **Project planner** (core feature) | Project plans: the plan block (a Gantt chart with its own toolbar), the planner over the whole window (task sheet, Gantt, network, calendar, resources, usage, its own undo and F1 sheet), the Project menu, `New project plan` (Ctrl+Shift+N), `New project plan from an example`, `Open a project file…`; opens .mpp, .mpt, .mpx, MS Project XML and other planners' files, saves as MS Project XML, exports an Excel workbook, a CSV task list, a picture (PNG, SVG) and the Gantt in PDF and Word. Off, plans stay in notes as placeholders, kept exactly. |
| **Developer** (off until turned on) | A Developer menu for plugin writers: a live event log, every command with its id, reload the plugins, open their folder. |

## More plugin ideas

- **Snippets**: named text snippets with `{{date}}`-style fields, inserted from the palette.
- **Markdown paste**: turn pasted Markdown into blocks, using `shared/markdown.ts`.
- **Diagram helpers**: auto-layout, align, or recolour the selected nodes (for built-in plugins that import `diagramops.ts`).
- **Language packs**: Terraform/HCL, Nix, Zig or Elixir grammars as stream parsers.
- **Time zones**: convert a time between zones.
- **Spaced repetition**: flashcards from `question :: answer` lines.
- **Kanban from a list**: turn a list with headings into a board.
- **Embeds**: a block showing a YouTube video or a web page (`registerBlock` with an `<iframe>`).
- **Pomodoro**: a status-bar timer (`registerStatusItem` and `ui.refreshStatus`).
- **Themes**: a whole look as `registerStyle` over the app's CSS variables, with a settings section to choose.
