# @@NAME@@

A Noter plugin. `plugin.js` is the whole of it: an ES module whose default
export is `{ id, name, version, activate(api) }`.

- Folder: `@@FOLDER@@`
- Id: `@@ID@@` — its commands are `@@ID@@.<command id>`

## Try it

1. In Noter, open the command palette (Ctrl+Shift+P) and run **Plugins: Reload**.
2. Type "@@NAME@@" in the palette: its commands are listed there.
3. Edit `plugin.js`, then **Plugins: Reload** again.

Errors show as a message in Noter and in **Plugins: List installed**, where the
plugin can also be switched off. Console output (`api.log`) goes to the
web inspector.

## The API

`api.registerCommand`, `api.registerLanguage`, `api.registerTemplate`,
`api.editor` (selection, insert, transform), `api.document` (read the note,
`edit` it as one undo step), `api.ui` (toast, prompt, pick, show, copy),
`api.settings` (per-plugin, stored for you). The JSDoc at the top of
`plugin.js` lists every call; docs/PLUGINS.md in the Noter source explains them.

A plugin runs with the same rights as Noter itself. Only install plugins you trust.
