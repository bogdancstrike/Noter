# @@NAME@@

A Noter plugin. `plugin.js` is the whole of it: an ES module whose default
export is `{ id, name, version, apiVersion, activate(api) }`.

- Folder: `@@FOLDER@@`
- Id: `@@ID@@` — its commands are `@@ID@@.<command id>`

## Try it

1. In Noter, open the command palette (Ctrl+Shift+P) and run **Plugins: Reload**.
2. Type "@@NAME@@" in the palette: its commands are listed there.
3. Edit `plugin.js`, then **Plugins: Reload** again.

Errors show as a message in Noter and under the plugin in **Settings › Plugins**,
where it can also be switched off. Console output (`api.log`) goes to the
web inspector.

## The API

Commands (with keys), actions over picked things, code-block languages,
note templates, page-header labels, blocks of its own, menu bar entries
and menus, right-click entries, views, a Settings section, status-bar
items, sidebar panels, events, save/open transforms and CSS — each
`register…` call returns a function that undoes it, and everything is
undone when the plugin is turned off. Plus `api.editor`, `api.document`
(read the note, `edit` it as one undo step), `api.workspace`, `api.ui` and
`api.settings`. The JSDoc at the top of `plugin.js` lists every call;
docs/PLUGINS.md in the Noter source explains each with an example.
`noter generate plugin "<name>" --kind all` writes an example of every one.

A plugin runs with the same rights as Noter itself. Only install plugins you trust.
