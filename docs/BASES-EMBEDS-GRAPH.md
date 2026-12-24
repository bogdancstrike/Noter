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
    property to group by, and gives one column per value (not Level,
    Blocks or Words: a card cannot be given another).
  - **Scope** offers "Under this page", "Under another page…", "Whole
    note" or "Every page of the vault". The page the base looks under is
    never listed itself, nor the base's own page over the vault.
    **View › Database** opens such a base straight away.
  - **Filter** takes conditions (`is`, `is not`, `contains`, `is empty`,
    `>`/`<`, `before`/`after` (a date or `today`), `checked`), matched
    as *all* or *any*. Dates are read as they are written
    (`2026-03-05`, `05.03.2026`, `March 5, 2026`), the same day in every
    time zone (`readDate` in `shared/dates.ts`).
  - **Sort** takes one or more keys. Clicking a column header also sorts:
    once ascending, again descending, a third time to stop.
  - **Group** takes a property. A page whose list property is
    `[a, b]` appears in both the *a* group and the *b* group.
  - **Columns** chooses which fields to show and in what order. Besides
    properties there are built-ins: Title, Note (the note a page is in, over the
    vault), Path, Level, Blocks, Words.
- Click a title to open the page. Double-click a property cell to edit it
  in place: Enter saves, Esc cancels, and a cell left as it was writes
  nothing. On a checkbox, a double-click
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

Open it with **View › Graph view** (Ctrl+G), or **View › Local graph**
(Ctrl+Shift+G) for the pages around the open page. **Open local graph**
in a page's menu (right-click the page in the sidebar, or its title)
shows the pages around that one instead. The shortcuts work when neither
the diagram studio nor the planner is open; in the studio, Ctrl+G
groups.

The graph floats, as Obsidian's does. Each page is a dot that settles
among the others:

- Drag a dot and its neighbours follow it. Let go and the graph settles.
- Drag the background to pan. The wheel zooms toward the pointer, and on
  a touch screen or trackpad you can pinch.
- **Fit** frames everything.

**The bar** holds the layout, Whole note or Local, **Find**, the count,
**Display**, **Fit**, **List** and Close. Everything else is in the
**Display** panel, in four sections that fold away (which are open is
remembered):

- **Filters**:
  - a title filter;
  - **Depth** (1–5, for Local);
  - **Links** and **Mentions** (an @-mention is drawn dashed);
  - **Tags**, which shows tags as squares (Links layout);
  - **Tree edges**, a faint dashed parent → child line (Links layout);
  - **Orphans**: show, hide, or only the pages no link touches. In the
    tag layouts, an orphan is a page with no tag.
- **Groups**: rows of *query → colour*. A page takes the colour of the
  first group it matches. Pages no group matches keep the colour of their
  top-level page. The colour key, a strip under the drawing (so it never
  covers a dot, and its **Key** button folds it away), lists the groups in
  use and the projects that colour two pages or more; when colour tells
  no pages apart it is not shown. A layout with nothing to show says so
  above the drawing ("No tags yet: add a `tags` property or a #tag to a
  page.", "No links yet: link pages with [[ or @."). A query is one or
  more terms, and a page must match all of them:
  - `tag:#area/work`: the page has the tag, or a tag nested under it.
  - `path:Payments/API`: its directories' titles, then its own, start
    with this.
  - `title:retro`, or plain `retro`: the title contains this.
  - `-tag:#draft`: a leading `-` excludes.
  - `"two words"`: quotes keep the spaces in a term.
- **Display**:
  - **Arrows** shows which way each link points.
  - **Text fade threshold**: labels fade in as you zoom in. Lower shows
    them sooner. The labels of the hovered, focused, picked or found dots
    and their neighbours always show.
  - **Node size**: a dot grows with the log of its link count; this scales
    them all.
  - **Line thickness**.
  - **Animate**: the pages appear one after another, in note order, or by
    a `created` / `date` property when pages have one. Stop or Esc ends it.
- **Forces**: **Centre force**, **Repel force**, **Link force** and **Link
  distance** act at once. **Reset** puts them back.

These settings, the mode and the groups are kept between sessions.

**What the dots show:**

- A dot's colour comes from its group, or else from its top-level page.
- Orphans are dimmer.
- The open page has a ring. A Local graph's centre has an accent ring.
- A dot pinned in place has a small mark on its rim.
- The colours follow the theme, light or dark.

**Pointing:**

- **Hover** a dot: it, its lines and its neighbours stand out, and the
  rest fades.
- **Click** a dot: it is picked and the page opens (the graph closes).
  **Ctrl-click** opens it behind and keeps the graph.
- **Double-click** a dot to show its local graph.
- **Shift-click** adds a dot to the picks, or takes it out. The picks and
  their neighbours stand out. Click the background or press Esc to clear
  them.
- Click a **tag** to list its pages in a panel and light them up.
- **Right-click a page** for: Open, Open to the side (a split pane), Open
  and keep the graph, Show local graph, Select neighbours, Pin or Unpin
  position, Hide this node, Copy link (`[[Title]]` as text, a link as
  HTML) and Reveal in sidebar.
- **Right-click with several picked** for: Create a graph page from them,
  Show only these, Export…, Hide them, Clear selection.
- **Right-click a tag** for: Show pages with this tag, Select them, Colour
  its pages (adds a group), Pin, Hide.
- **Right-click the background** for: Fit, Reset zoom, Layout ›,
  Display ›, Show hidden nodes, Unpin all, Clear selection.

Hidden and pinned nodes last for the session.

**Keyboard:** Tab to the graph.

| Key | Does |
| --- | --- |
| Arrow keys | Go to the nearest dot that way |
| Enter | Open the page (Ctrl+Enter keeps the graph) |
| Space | Pick the dot, or unpick it |
| Home | Go to the open page |
| `+` / `-` | Zoom |
| Shift+F10, or the Menu key | Open the dot's menu |

A live region reads out the focused page and how many links it has.
**List** shows the same pages with "Links to / Linked from" as buttons,
for reading the graph without the drawing: 200 pages at a time
(**Show more**), and 30 names in a line until its button asks for more.

The vault's graph is read again each time the graph is opened.

**Layout** switches between:

- **Links**: the force graph above.
- **Tags**: tags and the pages that carry them.
- **Tree by tags**: a left-to-right tree. Tags are the branches (`a` above
  `a/b`) and pages the leaves. A page with several tags hangs from its
  most nested one, with a dotted line to each of the others. Untagged
  pages hang from "Untagged".
- **Tree by directories**: the page tree, Project › Module › Page.

A page's tags are its `tags` property plus the tags in its text (tag
chips and plain `#words`).

**Find** lights up matching pages and tags. Enter (Shift+Enter) goes to
the next (previous) one.

**Esc**, in order:

1. clears the filter or Find, when one has the focus;
2. closes the Display panel;
3. stops Animate;
4. lets go of a tag;
5. clears the picks;
6. closes the graph.

**Reduced motion:** if your system asks for it, the layout settles before
it is shown, fades are instant, and a dragged dot moves alone. Animate
then shows the pages in place, without movement.

## For developers

### Block shapes (`src/shared/types.ts`)

```ts
interface EmbedBlock { kind: "embed"; id; pageId: string | null; blockId: string | null }  // blockId null = whole page

interface BaseBlock {
  kind: "base"; id; title: string;
  source: { scope: "note" | "subtree" | "vault"; pageId: string | null };  // subtree + null = the base's own page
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
| `mainview/graphlist.ts` | the graph as a list, a part at a time |
| `mainview/graphview.ts` | `openGraph({local, centre, pageIds, mode})`, `closeGraph`, `graphOpen`: the canvas renderer, hit test, panels, menus, keyboard, Animate, and the list alternative |
| `shared/forcesim.ts` | `ForceSim`: a d3-force–style simulation on typed arrays, with Barnes-Hut repulsion (`repulsion`), `ForceParams` / `DEFAULT_FORCES` / `normalizeForces`, `seededRandom` |
| `shared/graphgroups.ts` | colour groups: `parseGroupQuery`, `matchesQuery`, `groupColour`, `groupMatcher`, `normalizeGroups` |
| `shared/tags.ts`, `shared/graphmodel.ts`, `shared/treelayout.ts` | `pageTags`, `tagIndex` (tags and nesting); `pageLinkKinds` (link vs @-mention), `tagTreeItems`, `directoryTreeItems`; `tidyTree(items, {direction, breadth, depthGap})`, a pure tree layout |
| `mainview/navigate.ts` | `goTo(pageId, blockId)` and `followHref(href)`, the sidebar outline's "go there" for everyone else |
| `mainview/embed-base.css`, `mainview/graph.css` | styles. These use only theme variables, plus `color-mix` of them. |

Tests: `shared/bases.test.ts` covers filters per type, sorts per type,
grouping including list properties, search, columns, the normaliser, the
round trip and printed markup. `shared/embeds.test.ts` covers
resolution, moved blocks, the broken states, self and mutual loops,
anchors in print, copying and the round trip.
`shared/forcesim.test.ts` covers determinism with a seed, falling energy and settling, rest lengths, pinned nodes, and Barnes-Hut against the exact sum (under 5 % mean error at θ 0.9, exact at θ 0) plus a speed check at 1,000 nodes and 3,000 links. `shared/graphgroups.test.ts` covers parsing, each query field, negation, first-match order and the normaliser.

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
- The graph's physics is `shared/forcesim.ts`: Barnes-Hut repulsion,
  O(n log n) a tick. Measured in Chrome with 1,000 pages and 3,083 links:
  about 0.5 ms a tick in Bun. In the page, a frame's script took 1.1 ms
  (median) and 3.2 ms at most, and frames came every 16.9 ms (60 fps)
  while it settled and while a dot was dragged. WebKitGTK has not been
  measured.
- Hidden and pinned nodes, and dragged positions, last only for the
  session.
- **Seams for the platform services** (docs/PLATFORM.md):
  - `gather(previous, pageIds)` builds the graph from a set of page ids,
    ready for a vault-wide index.
  - `pick()` is the only writer of the picked nodes, ready for the shared
    Selection.
  - `openNode(id, how)` is the only place that navigates, ready for
    `reveal()`.
  - `nodeMenuEntries()` and `canvasMenuEntries()` build the menus, ready
    for `actionsFor()`.
  - Export goes through `actions.ts` `exportPages`, loaded when it is
    used.
