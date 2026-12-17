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
| Board cards (`board` block, `kanban.ts`) | No → **Yes**: Ctrl or Shift click; a card is a block ref with an `item` | No → **Yes**: the card menu, then the open verbs inline, then **More actions** | Partly → **Yes**: Reveal scrolls to the card and flashes it (`data-item`) | Partly → **Yes**: descriptions are searchable, and links are filed under their card | Partly → **Yes**: `[[links]]` and @mentions in cards are page links; **Open linked page** | Partly → **Yes**: **Go to a card or task…**, Insert › Board |
| Bases (table, cards, board views) | No → **Yes**: rows and cards are page refs | No → **Yes**: shared actions on right-click | Yes (`goTo` → reveal) | Yes (pages) | n/a | Partly (Insert) → **Go to a board, plan or drawing…** |
| Planner / Projects (`planner*.ts`) | No (its own row pick) → **Partly**: tasks are refs for menus and the palette; the planner's pick is not copied into the Selection | No → **Yes**: **More actions** in the task menus | No → **Yes**: Reveal on a task opens the planner at that task (`registerItemReveal("project")`) | Partly → **Yes**: names and notes are searchable, and links are filed under their task | Partly: `[[links]]` in names and notes count (names are plain text, with no @mention picker); **Open linked page** | Yes (`plan.new`, the Project menu) → plus **Go to a card or task…** |
| Diagram studio (`studio*.ts`) | No: its selection is shapes, kept local by design | No: its own shape, connector and canvas menus | n/a → **Partly**: **Go to a board, plan or drawing…** reveals the diagram block | Partly: labels are searchable, and `[[…]]` in a label counts as a link of its page | Partly: no clickable links on shapes | Partly: Insert, Export › SVG |
| Drawing / Excalidraw canvas pages | No | No | Partly: the page opens | Partly: text elements are searchable; links on elements are not indexed | No | Partly: a new page of that kind, Insert → **Go to…** |
| Knowledge graph (`graphview.ts`) | Yes | Yes (**More actions**) | Yes (side pane, highlight) | Yes | Yes: tag nodes, links and mentions; links from cards and tasks now too | Yes |
| Analytics (`analyticsview.ts`) | Yes (Health › Select all) | Partly: the lists are not right-clickable | Yes | Yes → plus open comment threads per page | n/a | Yes |
| Review comments (`commentsview.ts`) | No: a thread is a block ref with a range | Its own thread menu (right for it) | Yes (**Go to a comment…**) → plus a Find in notes hit or an Analytics row opens the thread (`showThreadsAt`) | No → **Yes**: remarks are search units (`kind: "comment"`), `threads` counts are in the index, and Analytics shows **Open comments** | No → **Partly**: `[[links]]` in remarks count, on the anchored block | Yes |
| Find in notes and Replace (`findinnotes.ts`, `replaceacross.ts`) | No: you cannot pick a result | No | Yes | Yes → also finds comments and card descriptions; Replace does not edit comments | n/a | Yes |
| Backlinks and mentions (`pageheader.ts`) | No → **Yes** for rows from other notes | No → **Yes** for rows from other notes | Yes → a link in a card reveals that card | This note only → **plus "Linked from … in other notes"** from the index (`workspaceOccurrences`) | Yes | n/a |
| Split view (`splitview.ts`) | n/a | Its own tab menu; **Open to the side** is a core action, now offered on cards, tasks, base rows and backlinks too | Yes (`pane: "side"`) | n/a | n/a | Yes (`split.right`, View › Split view) |
| Export presets and publishing | n/a | Yes (`core.export`, `export.publish-site`) | n/a | n/a | n/a | Yes |
| Templates | n/a | No ("apply to these" is missing) | n/a | n/a | n/a | Yes (`note.template`) |
| Command palette | Yes (the "Selection" group) | Yes | Yes (`go.*`) | Yes | n/a | n/a |
| Hover preview | No | No: Open and Open to the side only | Yes | n/a | Yes | n/a |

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
- **Menu helpers** (`mainview/itemactions.ts`):
  - `moreActionsEntries()` gives the shared actions as one **More actions** submenu, the same as the graph's.
  - `sharedMenuEntries()` lists the open verbs inline and puts the rest under **More actions**.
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

### What remains

- **The planner's row pick** is not copied into the Selection. Tasks reach the shared actions through the menus and the palette only.
- **Diagram shapes and Excalidraw elements are not items yet.** Nothing can pick them, right-click them for shared actions or link from them.
- **Find in notes results** cannot be picked, and their rows have no right-click menu.
- **Analytics lists** have no right-click menu.
- **Hover preview** offers only Open and Open to the side, not the shared actions.
- **Replace across notes** does not edit comments, though search finds them.
- **Boards and plans are not graph nodes.** Tags are.
- **@mentions in plain-text fields** (task names, card titles) are not recognised. Only `[[links]]` are.
- **Templates** have no "apply to these pages" action.
- **Export** works on pages of the note in front only, not on items or on pages of other notes.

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
| P0-5 | Integration pass (TASKS row 90): cards, tasks and comments become platform content | See "Integration matrix" above. **In progress** |
