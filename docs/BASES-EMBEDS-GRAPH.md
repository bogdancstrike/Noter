# Embeds, Bases and the Graph view

Three Obsidian features for the pages of a note: **embeds** (`![[note]]`,
`![[note#^block]]`), **bases** (database views over pages and their
properties) and the **graph view**.

## Using them

### Embeds

An embed shows another page, or one block of another page, in place. It
is live: edit the original and every embed of it changes. Embeds are
read-only. To edit what one shows, click its header ("↪ Page › block")
or double-click its content, and you are taken to the original.

- **Insert › Embed a page or block…** (or **+ › Embed**): pick a page,
  then pick either the whole page or one of its blocks.
- **Block menu › Copy link to block**: puts an embed of the block on the
  clipboard. Paste it on any page (Ctrl+V or *Paste below*) and you get
  an embed there.
- **Block menu › Embed this block on another page…**: pick a page and an
  embed of the block is added at the end of that page.
- On an embed: **Pick another…** points it somewhere else, and **Go to the
  original** takes you to the source.

An embed shows a clear note, with **Pick another…** and **Remove**, when:

- the page or block it showed was deleted. If only the block is gone, you
  are also offered **Embed the whole page instead**.
- it would show itself: a page embedding itself, or two pages embedding
  each other. The message is "embeds itself".
- it is nested more than four embeds deep.

In the saved file and the PDF, an embed prints the target's content with
a small "↪ Page" line above it. In Word and Markdown it becomes a line of
text.

### Bases

A base is a table of pages, built from their properties.

- **Insert › Base (a table of pages)**. A new base looks at the pages
  under the page it sits on and shows every property they have.
- Toolbar:
  - **🔍** opens a search box. It filters the rows as you type and
    matches titles, paths and property values. Esc clears it.
  - **Table / Cards / Board** switches the layout. A board needs a
    group, and gives one column per value.
  - **Scope** offers "Under this page", "Under another page…" or "Whole
    note". The page the base looks under is never listed itself.
  - **Filter** takes conditions (`is`, `is not`, `contains`, `is empty`,
    `>`/`<`, `before`/`after` (a date or `today`), `checked`), matched
    as *all* or *any*.
  - **Sort** takes one or more keys. Clicking a column header also sorts:
    once ascending, again descending, a third time to stop.
  - **Group** takes a property. A page whose list property is
    `[a, b]` appears in both the *a* group and the *b* group.
  - **Columns** chooses which fields to show and in what order. Besides
    properties there are built-ins: Title, Path, Level, Blocks, Words.
- Click a title to open the page. Double-click a property cell to edit it
  in place: Enter saves, Esc cancels. On a checkbox, a double-click
  toggles it. If the page lacks the property, it is created with the
  column's type.
- When printed, a base is a table per group, and each title links to its
  page.

**Example: the "Decision log" note template.** It makes an index page
with an "ADR index" base. The base covers the pages under the index,
grouped by `status` and sorted by `date` (newest first). Under the index
are two ADR pages carrying `status`, `date` and `deciders`. Add another
ADR page under the index and it shows up in the base, in its status's
group.

### Graph view

**View › Graph view** (Ctrl+G) or **View › Local graph** (Ctrl+Shift+G).
These shortcuts work when neither the diagram studio nor the planner is
open; in the studio, Ctrl+G groups.

- Each page is a dot. Its size grows with the number of links, and its
  colour comes from the top-level page it sits under (see the legend).
- Links (wikilinks and embeds) are solid lines. Tree edges (parent to
  child) are faint dashes; turn them off with **Tree edges**.
- **Local** shows the current page and what lies within 1–3 links of it
  (set with the **Depth** slider). **Whole note** shows every page.
- **Orphans only** lists pages that no link touches. **Filter** narrows
  the dots by title.
- Hover a dot to highlight its neighbours. Click it to go to the page
  (the graph closes). Drag a dot to move it. Use the wheel to zoom, drag
  the background to pan, and **Fit** to frame everything.
- **List** shows the same pages with "Links to / Linked from" as
  buttons. This is the keyboard and screen-reader way through the graph.
- **Layout** switches between **Links** (the force graph above),
  **Tags** (tags as squares, tied to the pages that carry them),
  **Tree by tags** (a left-to-right tree: tags are the branches, `a`
  above `a/b`, pages the leaves; a page with several tags hangs from its
  most nested one and is tied to the others by a dotted line; untagged
  pages hang from "Untagged") and **Tree by directories** (the page
  tree, Project › Module › Page). The choice is remembered.
- A page's tags are its `tags` property plus the tags in its text (tag
  chips and plain `#words`). In Links mode, **Tags** adds them.
- **Links** and **Mentions** show or hide those lines; an @-mention is
  drawn dashed. **Orphans** shows, hides, or shows only the pages no link
  touches (in the tag modes: the pages with no tag).
- **Find** lights up matching pages and tags; Enter (Shift+Enter) moves
  to the next (previous) one. Click a tag to list its pages in a panel
  and light them up; click the background or press Esc to let go.
- Esc closes the graph, or clears the filter first if the filter has
  focus. If your system asks for reduced motion, the layout settles
  before it is shown.

## For developers

### Block shapes (`src/shared/types.ts`)

```ts
interface EmbedBlock { kind: "embed"; id; pageId: string | null; blockId: string | null }  // blockId null = whole page

interface BaseBlock {
  kind: "base"; id; title: string;
  source: { scope: "note" | "subtree"; pageId: string | null };  // subtree + null = the base's own page
  filters: { key; op: BaseOp; value: string }[];  // is, is-not, contains, empty, not-empty, gt, lt, before, after, checked, unchecked
  match: "all" | "any";
  sort: { key; dir: "asc" | "desc" }[];
  groupBy: string | null;
  columns: string[];  // property names + built-ins title, path, level, blocks, words; [] = title + every property
  view: "table" | "cards" | "board";
  search: string;
}
```

Factories: `embedBlock(pageId, blockId)` and `baseBlock(patch)` in
`document.ts`. Both blocks store only references and the query; nothing
derived is saved. `copyBlocks` gives them new block ids and keeps their
targets. `blockSummary` of an embed is `""`, because its words belong to
its source.

### Files

| File | What |
| --- | --- |
| `shared/embeds.ts` | `resolveEmbed(doc, embed, trail)` → ok / unset / missing-page / missing-block / loop / too-deep; `embedTitle`, `embedText`, `embedPlainLines` (for exporters), `embedsOf`, `normalizeEmbed` |
| `shared/bases.ts` | the engine: `runBase(doc, base, {hostPageId, today})` → `{groups: {key, label, rows}[], columns, inScope, matched}`; `fieldValue`, `passes`, `compareFields`, `scopePages`, `normalizeBase`, `baseText`, `decisionLogPages` |
| `shared/blocks.ts` | `MarkupContext {doc, host, trail}` is threaded through `blockMarkup(block, orientation, context?)` and `pageMarkup(page, doc?)`, plus `embedMarkup`, `embeddedMarkup` and `baseMarkup`. Without a context (a lone block copied to the clipboard), each falls back to a line of text. |
| `mainview/embedview.ts` | the embed view, the page/block picker (`pickTarget`), `insertEmbed`, `repoint`, `embedElsewhere`, `copyBlockLink`, `copyPageLink` |
| `mainview/baseview.ts` | the toolbar, table/cards/board, the filter/sort/columns dialogs, inline cell editing, `insertBase` |
| `mainview/graphview.ts` | `openGraph({local})`, `closeGraph`, `graphOpen`: a force layout drawn as SVG, plus the list alternative |
| `shared/tags.ts`, `shared/graphmodel.ts`, `shared/treelayout.ts` | `pageTags`, `tagIndex` (tags and nesting); `pageLinkKinds` (link vs @-mention), `tagTreeItems`, `directoryTreeItems`; `tidyTree(items, {direction, breadth, depthGap})`, a pure tree layout |
| `mainview/navigate.ts` | `goTo(pageId, blockId)` and `followHref(href)`, the sidebar outline's "go there" for everyone else |
| `mainview/embed-base.css`, `mainview/graph.css` | styles. These use only theme variables, plus `color-mix` of them. |

Tests: `shared/bases.test.ts` covers filters per type, sorts per type,
grouping including list properties, search, columns, the normaliser, the
round trip and printed markup. `shared/embeds.test.ts` covers
resolution, moved blocks, the broken states, self and mutual loops,
anchors in print, copying and the round trip.

### Why an embed draws the printed markup

The editor's own block views are `contenteditable` fields whose blur
writes back into the model. A read-only mode for them would have to be
threaded through every view, and any view that missed it would let
someone edit the original from the wrong page. The printed markup
(`embeddedMarkup`) has none of that risk:

- it is a pure, sanitised string built from the model, with nothing to
  wire up;
- it already draws every kind of block, with diagrams, sequences and
  plans as SVG;
- it already handles nested embeds and loops;
- it is exactly what will print.

Block ids inside an embed become `data-embed-of` attributes, so headings
and contents links keep pointing at the original. Links inside the embed
are caught by `followHref`, so the webview never navigates away.

### Loops

Drawing a page starts a trail of `page:<id>`. Drawing an embed adds
`embed:<id>`, and for a whole-page embed it also adds `page:<target>`.
An embed is a loop when its target page is already on the trail, or
when its target block is an embed on the trail (or is the embed
itself). `MAX_EMBED_DEPTH` (4) caps chains that aren't loops.

### Limitations

- `links.ts` (`outgoingLinks`, `backlinks`, `linkGraph`) does not count
  embeds. The graph view adds embed edges itself; backlinks do not show
  embeds yet. `embedsOf(doc, pageId)` is there to merge them.
- Markdown export (`markdown.ts`) currently prints its generic "no
  Markdown form" note for both kinds. The natural mappings:
  - embed → `![[Page]]`, or `![[Page#^blockid]]` via `ctx.linkName`;
  - base → a GFM table from `runBase`, or a `.base` file.
- In a saved template (`pagesFromSavedTemplate`), page ids are
  renumbered. Embeds and bases that name a page of the template by id
  (rather than with `pageId: null`) then point at nothing and show as
  broken.
- The board has no drag between columns, and cards are not editable in
  place. Only table cells are.
- The graph's layout is O(n²) per tick. That is fine for a few hundred
  pages; past that it gets slow.
- Dragged positions in the graph last only while it is open.
- Graph settings (scope, depth, toggles, filter, list) are remembered
  for the session, not saved; only the layout mode is kept in localStorage.
