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
