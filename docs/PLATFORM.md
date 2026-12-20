# Noter as a platform — architecture (P0)

> **Requirement (P0, from the product owner):** "All features should feel integrated, like a platform. I want to be able to select some files → generate knowledge graph → the graph appears. Search in a graph, when click a node show me the files (and highlight the respective text), etc. This is a platform with integrated features, not distinct features."

This document is the contract every feature builds on. A feature that keeps its own idea of "what is selected", "how to open a thing" or "what you can do with it" is a bug against this document.

## The six shared services

```
          ┌──────────────────────────── surfaces ─────────────────────────────┐
          │ Explorer · Editor · Graph · Search results · Base/Board · Analytics │
          │ · Backlinks · Command palette · Split panes · Hover preview         │
          └──────┬───────────────┬───────────────┬───────────────┬──────────┘
                 │ refs          │ select        │ actions       │ reveal
          ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐ ┌──────▼──────┐
          │ 1 ItemRef   │ │ 2 Selection │ │ 3 Actions   │ │ 4 Reveal    │
          └──────┬──────┘ └─────────────┘ └──────┬──────┘ └──────┬──────┘
                 │                               │               │
          ┌──────▼───────────────────────────────▼───────────────▼──────┐
          │ 5 Workspace index (vault-wide: pages, links, mentions, tags, │
          │   headings, words, dates, activity) — Bun side, incremental   │
          └──────────────────────────────┬──────────────────────────────┘
                                         │
          ┌──────────────────────────────▼──────────────────────────────┐
          │ 6 Explorer model: vault folders › notes › pages › headings   │
          └─────────────────────────────────────────────────────────────┘
```

### 1. ItemRef — one way to point at anything (`src/shared/itemref.ts`)

```ts
type NoteKey = { path: string | null; noteId: string }; // null path: unsaved / open only
type TextRange = { field?: string; start: number; end: number }; // plain-text offsets in a block field
type ItemRef =
  | { kind: "folder"; path: string }
  | { kind: "note"; note: NoteKey }
  | { kind: "page"; note: NoteKey; pageId: string }
  | { kind: "block"; note: NoteKey; pageId: string; blockId: string; range?: TextRange }
  | { kind: "heading"; note: NoteKey; pageId: string; blockId: string }
  | { kind: "tag"; name: string };
```

- Serialisable (`refToString` / `parseRef`), so it travels through drag and drop, the RPC, sessions and links.
- `sameRef`, `refLabel`, `refIcon` and `refParent` live next to it.

### 2. Selection — one selection, whatever surface made it (`src/mainview/selection.ts`)

- `select(refs, { from: surface, mode: "replace" | "add" | "toggle" | "range" })`, `selection()`, `onSelection(fn)`, `clearSelection()`.
- The explorer's Ctrl/Shift-click, graph node picks (Shift-click, lasso), search-result picks and board card picks all write here. The selection bar (sidebar foot) and every surface's highlight read it.
- The open page is not "the selection": it is the *focus*. Actions get both.

### 3. Actions — registered once, offered everywhere (`src/mainview/actions.ts`)

```ts
interface ActionContext { selection: ItemRef[]; focus: ItemRef | null; surface: Surface }
interface Action {
  id: string;
  title: string | ((ctx: ActionContext) => string);
  icon?: string;
  group: "open" | "create" | "view" | "organise" | "share" | "danger";
  appliesTo(ctx: ActionContext): boolean;
  run(ctx: ActionContext): void | Promise<void>;
  shortcut?: string;
  keywords?: string;
}
```

- **Surfaces never hand-build their action lists.** Each asks `actionsFor(ctx)`, which returns the right-click menu, the selection bar, the command palette group "Selection" and the graph node menu, all grouped and ordered the same way.
- **Core actions:**
  - **Open:** Open, Open to the side (split view), Reveal in explorer.
  - **Create:** Knowledge graph from these, Analytics for these, Board from these.
  - **Organise:** Move into…, Duplicate, Rename, Tag…
  - **Share:** Export…, Copy link(s).
  - **Danger:** Delete…, always confirmed.
- Plugins register actions through the plugin API (`registerAction`), so a plugin's action shows up in every surface at once.

### 4. Reveal — open anything and show exactly where (`src/mainview/reveal.ts`)

- `reveal(ref, { highlight?: TextRange | string, pane?: "active" | "side" })`:
  - opens the note (a tab), selects the page, scrolls the block into view and flashes it;
  - with `highlight`, marks the matching text, using a CSS Custom Highlight (`::highlight(noter-reveal)`) with a `<mark>` fallback, until the next click or Esc;
  - with several matches, also shows a small "1 of N ↑↓" chip.
- **Used by:** graph nodes ("show me the files and highlight the text"), search results, backlinks, unlinked mentions, analytics drill-downs, the hover preview's "Open", board cards and the sidebar outline. `navigate.ts goTo` becomes a thin wrapper of `reveal`.

### 5. Workspace index — the vault-wide model

- **Where:** `src/bun/library.ts` grows into it; the shared shapes go in `src/shared/workspaceindex.ts`.
- **What it holds:** for every note in the vault (and every open note, from the view's live copy), per page: title, directory path, tags, properties, headings, outgoing links, mentions and embeds, word count, and created and updated dates. Per file, it also holds the mtime. It is the existing search index, grown sideways.
- **Updates:** incremental, keyed by path, mtime and size. Open notes push their live state on change, debounced.
- **Reading files:** changed Markdown files are read natively (`native/src/markdown/`, Rust, on every core, in ~15 ms batches) into exactly the records the TypeScript pipeline makes (`markdownToPages` → `docUnits` → `indexNote`; held to it by `src/bun/nativemarkdown.test.ts`); script reads them without the module or with `NOTER_NATIVE=0`. `.noter.html` notes are read a batch at a time by the Rust note reader (`native/src/note/`, `src/bun/notenative.ts`: the same document as `fromHtml`, held to it by `src/bun/notenative.test.ts`; what it declines is read with `fromHtml`), their search units and entries then made in script. The walk, the stats and the 256 cache shards yield, so a 100,000-note vault keeps the app responsive.
- **RPCs:** `workspaceGraph({ refs, mode, depth, tags?, tree?, maxNodes? })`, `workspaceStats({ refs, from?, to?, top? })`, `workspaceActivity({ from?, to?, refs? })`, `workspaceOccurrences({ target, scope?, text?, limit? })` and `workspaceUpdate({ note, doc, open? })` (the view's push), plus search, which already exists. Dates: a page's `created`/`updated` (or `date`, `modified`…) property, else the file's mtime (`createdFrom`/`updatedFrom` say which).
- **Consumers:** search, the graph (every note, not just the open one), backlinks across notes, analytics, the hover preview and the explorer's counts.

### 6. One explorer (`src/mainview/vaultview.ts`, replaces the Pages/Files tabs)

- **One tree:** vault folders › notes › pages and directories (today's Pages tree, with all its features) › headings (the outline toggle).
  - Notes open from outside the vault sit under "Open notes" at the top.
  - The open note is expanded.
  - The Files/Pages tab strip goes away.
- **Rows:** every row is an ItemRef. Selection, drag and drop, rename, the context menu and the drop marker work the same at every level. Dropping a page onto another note moves it between notes, after a confirmation.

## The flagship flow (acceptance test for the P0)

1. In the explorer, Ctrl-click three notes and one directory. The selection bar shows "4 selected".
2. Right-click, then **Knowledge graph from these**. The graph opens, built from the workspace index across all four: their pages, links, mentions and tags.
3. Type in the graph's Find box. Nodes filter and highlight, and Enter cycles through them.
4. Click a node. The note opens in the side pane (split view) at that page, with the text that links to or mentions the clicked node highlighted. A "where it appears" list steps through every place.
5. Shift-click more nodes, then use the same right-click actions: Export, Board from these, Analytics for these.
6. **Analytics for these** shows the same selection's stats; clicking any chart element reveals the pages behind it.

### As implemented (P0-4)

- **Steps 1–2.** `src/mainview/analyticsactions.ts` registers **Knowledge graph from these** (`analytics.knowledge-graph`, primary in the selection bar) and **Analytics for these** (`analytics.for`) for any selection, and starts `startWorkspaceSync()`. The first calls `openGraph({ refs })`.
- **The graph's scope.** A Scope control in the graph's bar: **This note** (the open note, drawn from the document as before), **Vault** (every note) and **Chosen** (the refs it was opened with, plus pages within **Reach** links, 0–3). Vault and Chosen read `workspaceGraph` and map it onto the simulation with `indexedGraphData` (`src/shared/graphinput.ts`, pure and tested): colour by note, pages outside the chosen ones dimmer, the filters (orphans, words, hidden, local) on top.
- **Step 3.** Find matches titles at once and, after a short pause, page text through `workspaceSearch` (Bun side, `src/shared/workspacequery.ts`); everything else dims. Enter and Shift Enter step through the matches and centre each.
- **Step 4.** A click on a page node goes through one function, `revealNode`: the graph docks to the left half and `reveal(ref, { pane: "side", highlight })` opens the page in the right pane, highlighting the Find term (else the page title). The **Where it's mentioned** panel lists `workspaceOccurrences` grouped by note › page, with the matched text marked; a click reveals that block with it highlighted. Esc closes the panel, then undocks, then closes the graph.
- **Step 5.** Node picks go to the Selection (`from: "graph"`); a node's or the picks' right-click menu ends with `actionsFor` (**More actions**), so Export, Analytics for these and the rest are there.
- **Step 6.** `src/mainview/analyticsview.ts`: Overview, Activity, Network and Health for the vault or the chosen refs (a chip says which). Every list item reveals its page, a week's bar lists its pages, a tag filters the dashboard, Health's **Select all** fills the Selection, and Network's **Show in graph** opens the graph with those pages coloured by cluster.

## Integration matrix

What each feature does with the shared services. **Yes** means it is wired
to the service; **Partly** means some of it is; **No** means it is an
island there; **n/a** means the column does not apply. Columns:

- **(a) Selection:** what you pick goes into the one Selection.
- **(b) Actions:** its right-click menu offers `actionsFor()`.
- **(c) Reveal:** it opens things through `reveal()`, at the exact place and highlighted.
- **(d) Index:** its content is in the workspace index, so search, the graph, backlinks and analytics see it.
- **(e) Links:** `[[links]]`, @mentions and embeds work to it and from it.
- **(f) Palette:** its main actions are in the command palette.

Each cell gives the state before the integration pass (TASKS row 90), then
the state after it, joined by **→**.

| Feature | (a) Selection | (b) Actions | (c) Reveal | (d) Index | (e) Links | (f) Palette |
| --- | --- | --- | --- | --- | --- | --- |
| Explorer (the reference) | Yes | Yes | Yes | Yes | n/a | Yes |
| Board cards (`board` block, `kanban.ts`) | No → **Yes**: Ctrl or Shift click; a card is a block ref with an `item`; the selection bar says "1 card" | No → **Yes**: `platformMenu` (Open = the card's details, the shared verbs, then the card's moves) | Partly → **Yes**: Reveal scrolls to the card and flashes it (`data-item`) | Partly → **Yes**: descriptions are searchable, and links are filed under their card | Partly → **Yes**: `[[links]]`, picked @mentions and **@Title typed in the title** are page links (index, backlinks in and across notes, graph); **Open linked page** | Partly → **Yes**: **Go to a card, task or shape…**, Insert › Board |
| Bases (table, cards, board views) | No → **Yes**: rows and cards are page refs | No → **Yes**: shared actions on right-click | Yes (`goTo` → reveal) | Yes (pages) | n/a | Partly (Insert) → **Go to a board, plan or drawing…** |
| Planner / Projects (`planner*.ts`) | No (its own row pick) → **Yes**: two or more picked rows (or one Ctrl pick) are copied into the Selection (`from: "planner"`), and a Selection of its tasks picks the rows back (`plannerops.ts`) | No → **Yes**: `platformMenu` in the task menus (`taskMenuOf`) | No → **Yes**: Reveal on a task opens the planner at that task (`registerItemReveal("project")`) | Partly → **Yes**: names and notes are searchable, and links are filed under their task | Partly → **Yes**: `[[links]]` and **@Title typed in a task name** count; **Open linked page** | Yes (`plan.new`, the Project menu) → plus **Go to a card, task or shape…** |
| Diagram studio (`studio*.ts`, `studioitems.ts`) | No → **Yes**: shapes and labelled connectors are items (`noun: "shape"`); two or more picked shapes are copied into the Selection (`from: "studio"`) and back | No → **Yes**: `platformMenu` around the shape and connector menus (shared verbs, then the studio's own, Delete last) | n/a → **Yes**: Reveal on a shape opens the studio with it picked and centred (`registerItemReveal("diagram")`) | Partly → **Yes**: labels are searchable; links are filed under their shape | Partly → **Yes**: `[[links]]` and @Title in labels count; **Open linked page** | Partly → **Yes**: Insert, Export › SVG, **Go to a card, task or shape…** |
| Drawing / Excalidraw canvas pages (`canvasview/`, `canvaspage.ts`) | No → **Yes**: text, frames and linked elements are items (`noun: "element"`); the iframe reports picks (`pick` message) and two or more go into the Selection (`from: "drawing"`) | No → **Yes**: the drawing's menu has **Actions for the selection…** (`platformMenu` over the frame) | Partly → **Yes**: Reveal on an element opens the drawing with it selected and scrolled to (`reveal` message) | Partly → **Yes**: text is searchable; an element's text and link are indexed under it | No → **Yes**: `[[links]]` and @Title in text, and `[[…]]` as an element's link | Partly → **Yes**: a new page of that kind, Insert, **Go to a card, task or shape…** |
| Knowledge graph (`graphview.ts`) | Yes | Yes: `platformMenu` with the graph's own Open, Show local graph and Copy link in the shared slots | Yes (side pane, highlight) | Yes | Yes: tag nodes, links and mentions; links from cards, tasks, shapes and elements → plus **Boards and plans** (Display › Filters): each board, plan, diagram and drawing is a ◆ node joined to its page and to the pages its items link to (`addBlockNodes`, also in "This note") | Yes |
| Analytics (`analyticsview.ts`) | Yes (Health › Select all) → **Yes**: every page row picks with Ctrl or Shift click (`wirePick`) | Partly → **Yes**: every page row has the shared menu | Yes | Yes → plus open comment threads per page | n/a | Yes |
| Review comments (`commentsview.ts`) | No: a thread is a block ref with a range | Its own thread menu (right for it) | Yes (**Go to a comment…**) → plus a Find in notes hit or an Analytics row opens the thread (`showThreadsAt`) | No → **Yes**: remarks are search units (`kind: "comment"`), `threads` counts are in the index, and Analytics shows **Open comments** | No → **Partly**: `[[links]]` in remarks count, on the anchored block | Yes |
| Find in notes and Replace (`findinnotes.ts`, `replaceacross.ts`) | No → **Yes**: Ctrl or Shift click picks a result's page (`wirePick`) | No → **Yes**: right-click a result for the shared menu | Yes | Yes → also finds comments and card descriptions → **Replace edits review comments too** (`replaceableFields`, same preview and undo) | n/a | Yes |
| Backlinks and mentions (`pageheader.ts`) | No → **Yes** for rows from other notes and for items | No → **Yes** for rows from other notes and for items | Yes → a link in a card reveals that card | This note only → **plus "Linked from … in other notes"** from the index (`workspaceOccurrences`) → **plus the cards, tasks, shapes and elements of this note that link or @mention the page** (`itemBacklinks`), each revealing the item | Yes | n/a |
| Split view (`splitview.ts`) | n/a | Its own tab menu; **Open to the side** is a core action, now offered on cards, tasks, base rows and backlinks too | Yes (`pane: "side"`) | n/a | n/a | Yes (`split.right`, View › Split view) |
| Export presets and publishing | n/a | Yes (`core.export`, `export.publish-site`) → **Export… on pages and notes of any note**, open or only on disk (`exportNotesDialog`, `pagesFromNotes`); **Export the card… / task…**; **Export the shapes… / elements…** (a picture of just them with Markdown beside it) | n/a | n/a | n/a | Yes |
| Templates | n/a | No → **Yes**: a gallery card's right-click menu (Create from it, a saved template's file actions, Remove); **Apply template…** on one or many pages (`page.apply-template`) | n/a | n/a | n/a | Yes (`note.template`) |
| Command palette | Yes (the "Selection" group) | Yes | Yes (`go.*`) | Yes | n/a | n/a |
| Hover preview | No | No → **Yes**: right-click (or "⋯") for the shared menu of the page, block or note shown | Yes | n/a | Yes | n/a |

### What the integration pass added

- **Items** (`shared/blockitems.ts`, `ItemRef` `block.item`):
  - A board's cards and a plan's tasks are things of the platform.
  - A ref to one serialises as 5 or 8 parts, and it round-trips.
  - `sameRef` tells two cards of one board apart, and `describeRefs` says "2 items".
  - The Selection drops a card or task once it has been deleted.
- **The index sees inside items** (`workspaceindex.ts`):
  - `PageLink.item` names the card or task that holds a link.
  - `itemLinks()` gives one item's links.
  - `occurrences()` carries `item`, so a backlink from a card reveals the card.
  - `[[links]]` in comments count, and `threads: { open, resolved }` is counted per page and appears in `PageFact`.
  - Comments are not counted in the page's words.
- **Search** (`search.ts`):
  - Comments are units: `kind: "comment"`, on the thread's block.
  - A base card's page comments are units on the page.
  - A card's `description` is searchable.
  - `valueTexts()` reads an item's text.
- **Shared item actions** (`mainview/itemactions.ts`, installed from `installPlatform`):
  - **Open linked page**, **Open linked page to the side**, **Show linked pages in the graph** and **Copy link to the card/task**.
  - The planner's item revealer.
  - Palette commands: **Go to a card or task…**, **Go to a board, plan or drawing…** and **Show the links of this page's cards and tasks in the graph**.
- **Menu helpers** (`mainview/itemactions.ts`; pass 2 replaced the first two with `platformMenu`, see "Menus"):
  - `wirePick()` makes an element behave like an explorer row: a click opens it, Ctrl or Shift click picks it, right-click shows the shared actions, and `is-picked` follows the Selection.
- **Reveal** (`reveal.ts`):
  - `registerItemReveal(kind, fn)` lets a feature show its own item.
  - Otherwise Reveal flashes `[data-item]` inside the block.
- **Wired in:**
  - Board cards and base board cards (`kanban.ts`).
  - Base table rows and cards (`baseview.ts`).
  - The planner's task menus (`plannermenus.ts`).
  - Comment hits in Find in notes (`findinnotes.ts`).
  - **Open comments** in Analytics › Overview (`analyticsview.ts`).
  - Backlinks from other notes (`pageheader.ts`).
- **Tests:**
  - `src/shared/integration.test.ts`: item refs, `blockItems`, links in cards, tasks and comments, thread counts, occurrences with items, and comment and description search.
  - `src/mainview/actions.test.ts`: which actions apply to cards and tasks.

### What integration pass 2 added

- **Shapes and drawing elements are items** (`shared/blockitems.ts`): a diagram's shapes and labelled connectors (`shape`) and a drawing's text, frames and linked elements (`element`); `featureNoun`/`featureName` name the board, plan, diagram or drawing they are in.
- **@Title typed in plain text is a link** (`shared/workspaceindex.ts`): in a card title, a task name, a shape label or a drawing's text, `@Design doc by Friday` resolves to the longest page title it starts with (`mentionPrefixes`), in the note first, then across the workspace. Unresolved ones (`@john`) are not counted as broken links. The index, backlinks, occurrences, the graph and **Open linked page** all see them.
- **Boards and plans in the graph**: `workspaceGraph({ blocks: true })` and `addBlockNodes` (`shared/graphinput.ts`); the graph's **Boards and plans** filter.
- **In-note item backlinks**: `itemBacklinks(doc, note, pageId)` lists the items of a note that link to one of its pages; the page's **Linked from** shows them, each revealing the item.
- **Picks mirrored into the Selection**: the planner (`syncPlanPick`), the studio (`syncStudioPick`) and drawings (`onPick`) copy two or more picks (the planner also one Ctrl pick) into the Selection, and clear it again when the pick collapses; a Selection of their items picks them back. One click on a task or shape stays local, so moving the cursor never takes over the app-wide Selection.
- **Reveal at a shape or element**: `registerItemReveal("diagram")` (`studioitems.ts`) and `registerItemReveal("canvas")` (`canvaspage.ts`, the iframe's `reveal` message).
- **Rows like explorer rows**: Find in notes results and Analytics page rows use `wirePick`.
- **Replace across notes edits comments**, with the same preview and one undo.
- **Export on pages of any note**: `CoreOps.exportRefs`; each note is read from its tab or from disk (`readForImport`) and its pages put together (`pagesFromNotes`: one note as is, several under a directory each).
- **The selection bar names items**: "2 cards, 1 task" (`describePicks`).
- **The index follows a tab's new document**: `flushWorkspace` re-sends a note whose document object changed even without a new revision (the welcome note replacing the blank start-up note used to stay invisible to the graph).
- **Tests**: `src/shared/platformlinks.test.ts` (items, plain mentions, block nodes, comment replace, item backlinks), `src/mainview/exportanynote.test.ts`, `describeRefs` with nouns, the workspace re-send, the drawing menu.
- **Real-app checks** (`src/e2e/scenarios/platform.ts`, `bun run e2e --only Platform`): the flagship flow (pick pages → Knowledge graph from these → Find → click the dot → the page opens beside with the word highlighted); a card picked with Ctrl+click, its menu's shared verbs in order, its @mention opening the page, which lists the card under **Linked from**; the page row menu's ten entries.

## Menus

Every right-click menu is built by `platformMenu(refs, surface, parts)`
(`mainview/itemactions.ts`) over `planMenu` (`actions.ts`), so the same
verbs come in the same order everywhere:

1. **The lead verbs**, in slots: Open · Open to the side · Open linked
   page (items) · Show in graph · Copy link. A feature's own version of a
   verb (`parts.verbs`: a card's Open is its details, the graph's Copy
   link) takes the slot instead of the shared one.
2. **The other shared actions with a selection-bar rank** (Knowledge
   graph from these, Export…, Move into…), then **More actions ›** with
   the rest.
3. **The feature's own entries** (`parts.own`: Move to a column, Rename…).
4. **Delete** last: the feature's own (`parts.danger`), else the shared one.

A short menu (`parts.compact`, the explorer's page rows) keeps at most
about ten entries: the lead verbs, the page's own (Rename, New ›), then
**Move and copy ›**, **Export ›** and **More ›**, which take the shared
actions by group (organise, share, the rest) with the page's rarer
entries, then Delete. The selection bar (`selectionBar`) is the same in
every surface: count ("2 cards, 1 page"), the ranked actions, More, Done.

### What the follow-up added

- **Rename keeps plain @mentions**: `planPageRename` rewrites `@Old` typed in card titles, task names, shape labels and drawing text (not a longer title it names, not another note's own page Old, not paragraphs), with the same count, preview and undo (`src/shared/renamementions.test.ts`).
- **Show in graph and Copy link on pages of any note**: `CoreOps.showRefsInGraph` (the index's graph of them, Reach 1) and `CoreOps.linkAnywhere` (`[[Note#Page]]`, titles from the open tab or the index; `crossNoteLink`).
- **Hover preview and template gallery menus**: right-click a preview (or its "⋯") for the shared menu of its page, block or note (`previewRef`); right-click a gallery card for Create from it, the shared actions of a saved template's file, Use for every new …, and Remove last (`cardMenu`, `src/mainview/sharedmenus.test.ts`).
- **Export one card or task**: **Export the card…** / **Export the task…** (`item.export`): the item as a page (facts, description or notes, checklist, attachments, comments) with the pages it links to under it, through the usual Export dialog, Markdown first (`shared/itemexport.ts`, `src/shared/itemexport.test.ts`, `src/mainview/exportitem.test.ts`).
- **Checked in the real app**: picking two diagram shapes (the bar says "2 shapes"), a shape's menu, Go to a shape opening the studio with it picked and centred; picking two drawing elements ("2 elements") and Go to an element picking it in the drawing ("Platform:" scenarios).

- **Apply template…** (`page.apply-template`, a shared action on pages of the note in front, one or many; in a page row's **More ›**): pick a template, then **At the end** or **At the start**; its first page's blocks go in as fresh copies (a blank page takes them in its place), its properties merge in (missing keys added, empty values filled, lists joined, your values kept), all pages in one undo step (`shared/applytemplate.ts`, `src/shared/applytemplate.test.ts`, `src/mainview/templateapply.test.ts`).
- **Export the shapes… / Export the elements…** (`item.export-picture`, for picked shapes of one diagram or elements of one drawing): a dialog shows the picture of just those items and the Markdown; **Export…** writes the SVG or PNG and, beside it under the same name, a `.md` with their labels, other lines and `[[links]]`. Shapes are drawn from the diagram cut down to them (`subDiagram`: the connectors between them come too); elements are drawn by the drawing's frame (`export` with `ids`, with the texts bound in them: `drawingIds`) (`shared/shapeexport.ts`, `mainview/pictureexport.ts`, `src/shared/shapeexport.test.ts`, `src/mainview/pictureexport.test.ts`).

### What remains

- A drawing's frame is another origin, so its elements' right-click menu stays Excalidraw's own; the shared actions are under its menu › **Actions for the selection…** (and the selection bar's **More actions**).
- **Apply template…** takes a template's first page; the sub-pages some templates make are not added under the page.

## Rules for new features

- **Use the shared services:** take refs, not ids private to the feature; offer actions through `registerAction`; navigate through `reveal`; read vault-wide data from the workspace index.
- **A feature that adds a surface** (a panel, a view) must:
  - write its picks to the Selection;
  - show `actionsFor()` on right-click;
  - call `reveal` to open things;
  - appear in the command palette.
- **Tests:** each service has unit tests in `src/shared/*.test.ts` (refs, action applicability, index updates, graph from refs). Each flow has a scripted check in the browser preview.

## Phases

| Phase | Scope | Done when |
| --- | --- | --- |
| P0-1 | ItemRef, Selection, Actions, Reveal (with highlight). Migrate sidebar and Files multi-select, graph node click, search results, backlinks, outline click, board cards | Every right-click menu and the selection bar come from `actionsFor`; every "open" goes through `reveal`; tests pass. **Built** (`shared/itemref.ts`, `shared/occurrences.ts`, `selection.ts`, `actions.ts`, `reveal.ts`, `platform.ts`); explorer selection and menus, the palette's "Selection" group, outline, Find in Notes, backlinks, mentions, embeds and `goTo` migrated; plugin `registerAction`. Left: the graph's `openNode` seam and node picks (graph agent), board cards' picks (they open through `goTo` already) |
| P0-2 | Workspace index (vault-wide pages, links, tags, stats) + `workspaceGraph` | A graph from refs spanning several notes works; search and backlinks read the index. **Index built** (`shared/workspaceindex.ts`, `bun/workspace.ts`, `bun/workspacerpc.ts`, `mainview/workspace.ts`; tests pass; 500 notes: about 300 ms cold, under 1 ms warm, a graph 3–50 ms). Search reads it; the graph view, backlinks across notes and `startWorkspaceSync()` at start-up are wired in P0-4 |
| P0-3 | One explorer (Pages + Files merged) | One tree, no tabs; every row an ItemRef; drag and drop between notes. **Built in `vaultview.ts`** (one tree, no tabs, "Open notes", the open note's page tree under its row, one filter, rows as ItemRefs). Left: pages of notes not in front (needs P0-2's index), dropping a page onto another note |
| P0-4 | The flagship flow end to end, plus Analytics on the same services | The six steps above pass in the preview and the app. **Built** (see "As implemented" above; `graphview.ts`, `analyticsview.ts`, `analyticscharts.ts`, `analyticsactions.ts`; pure and tested: `shared/graphinput.ts`, `shared/netinsights.ts`, `shared/chartgeom.ts`, `shared/vaulthealth.ts`, `shared/workspacequery.ts`; RPCs `workspacePages` and `workspaceSearch`). Checked in the browser preview; not yet in the packaged app. No 3D view |
| P0-5 | Integration pass (TASKS row 90): cards, tasks, shapes, drawing elements and comments become platform content | See "Integration matrix", "Menus" and "What remains" above. **Built** (passes 1 and 2); checked in the real app by the `Platform:` e2e scenarios |
