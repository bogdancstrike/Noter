# UX audit 2 — the look and feel

Second audit (the first, A1–A29, is in [TASKS.md](TASKS.md#audit--2026-12-16)
and was mostly about function and accessibility). This one is about how
Noter **looks and feels**: visual hierarchy, spacing rhythm, type scale,
colour, button placement, clutter against discoverability, the page
("canvas"), the chrome around it, consistency between features, and the
dark theme. The bar is the polish of Notion, Obsidian, Linear and Craft.

## How it was done

Every surface was opened in the **real app** (the WebKitGTK build, under
Xvfb at 1600×1000, window 1280×850) with real mouse and keyboard input,
in the light and the dark theme, by the `UI tour` scenarios
(`src/e2e/scenarios/uitour.ts`):

    bun run e2e --out <dir> --only "UI tour"

They save `ui-<theme>-<nn>-<surface>.png` for the start screen, a page
with many block types (and hovered, and scrolled), the explorer's "+"
menu, the File and View menus, the right-click menus of a block, a page
row and a tab, the `/` picker, the command palette, Find in notes (with
Replace, its preview, nothing found and no query), the find bar, the
Rename, Keyboard shortcuts, Export, Page setup and template dialogs, every Settings section, Documentation, the graph, Analytics (removed in 143),
the planner, a Kanban board, a diagram, a drawing page, a comment, split
view, a narrow document area (the sidebar dragged to its widest, ≈720
px) and a wide one (the sidebar hidden). Each step
also checks that nothing scrolls sideways and every menu fits in the
window, so the tour stays as a regression test.

Before/after pictures of the fixes are in
[`docs/screenshots/ux-audit-2/`](screenshots/ux-audit-2/) (`before-*` and
`after-*`, same surface, same theme).

Severity: **High** = the first thing anyone notices, or a visible bug;
**Medium** = clutter, inconsistency or a rough edge seen daily;
**Low** = polish.

## The verdict in one paragraph

The structure is right (one explorer, a calm title bar, menus that are
mostly short, good Settings and Documentation pages), but the **page did
not feel like a page**: the block you type in was painted as a selected
row, a rule cut the title off from the text, every page ended in a
seven-button toolbar between two more rules, and lines ran ~150
characters on a wide window. The chrome repeated that busyness: six
icons in the explorer's head, two rows highlighted for one open page, a
saturated blue for every chosen thing in the dark theme, an × on every
tab. And there were no spacing, type or radius scales, so each part had
its own numbers. The fixes below remove noise rather than add features.

## Findings

### U1 — No spacing, type or shape scale (Medium) — DONE
**Problem.** Sizes were one-off numbers everywhere: paddings of 6px 9px,
8px 8px 6px 12px, 10px 12px 8px; type at 10.5, 11, 11.5, 12, 12.5, 13 px;
corners of 3, 4, 6, 8, 10 px. **Why it matters.** Without a scale each
part drifts, and nothing lines up across features. **Change.** Scales in
`index.css` `:root`: `--space-1…7` (4–48 px), `--fs-label/sm/md/lg/title`,
`--radius-sm`, `--radius-menu`, `--row-h`, plus `--measure` and
`--selected`. Every rule touched by this audit uses them. **Accepted
when** new and touched rules use the tokens (no new literal sizes).

### U2 — A rule under the page title (Medium) — DONE
**Problem.** Title, meta line, then a full-width rule before the first
line of text: the title area read as a form header. **Change.** No rule;
the space (`--space-4`) separates. **Accepted when** the title flows into
the text with no line between (after-light-02-page).

### U3 — The block being typed in was painted as a selected row (High) — DONE
**Problem.** `.blk--on, .blk:focus-within` filled the current block (and
its gutter) with an accent tint, so writing always looked like a
selection. Notion, Craft and Obsidian leave text as text. **Change.** No
fill while typing; a block is washed only while its own menu is open
(its handle `aria-expanded`) or its handle has keyboard focus, so it is
still clear which block a menu acts on. **Accepted when** clicking into a
paragraph shows only the caret and the gutter handles (after-dark-20-new-note,
after-light-03-page-hover).

### U4 — Lines too long on a wide window (Medium) — DONE
**Problem.** The page fills the document area (task 29), and so did its
text: ~885 px at the default window, ~1160 px maximised (≈150 characters
a line). **Change.** The sheet still fills the area edge to edge, but its
column stops at `--measure` (900 px) and centres (only for the page on
its own; beside the comments margin the old margins apply). Paper mode
is unchanged. **Accepted when** with the sidebar hidden (a 1230 px
sheet) the blocks column is 900 px and centred (the tour checks it:
after-light-92-wide).

### U5 — Every page ended in a toolbar (Medium) — DONE
**Problem.** "Add a block" plus six quick kinds (Text, Heading, To-do,
Table, Code, Diagram) between two horizontal rules, on every page: the
loudest thing on a short page. **Change.** One quiet "+ Add a block"; the
quick kinds show while the pointer or keyboard is on that row, and on a
page whose only block is empty (where they are the useful next step). The
rule above it is gone, and the empty "links" section no longer draws a
rule below it (U18). **Accepted when** a page with content ends in its
content and one muted "+ Add a block" (after-light-04-page-scrolled).

### U6 — A saturated blue for every chosen thing in the dark theme (Medium) — DONE
**Problem.** `--accent-dim` (#2c3a6b) filled the open page, the open
note, the active menu entry, Settings' section, the scheme card… a
heavy, purple-blue block in a dark UI. **Change.** The token itself is
softer (#273256), so all ~40 uses follow; `--selected` is added for new
rules. **Accepted when** chosen rows read as a wash, not a slab, and the
contrast tests pass.

### U7 — The Cover block looked like a form (Low) — DONE
**Problem.** Title-page fields (Version, Saved, Needs, subtitle) were
bordered input boxes even at rest. **Change.** As in the Contents block:
the fields read as text; a box shows on hover, and the accent edge on
focus. **Accepted when** the sample's cover reads as a title page
(after-light-01-start).

### U8 — Two rows highlighted for one open page (Medium) — DONE
**Problem.** With the open note expanded, both the note's row and the
page's row were filled. **Change.** The open page is the one chosen row;
the note's row shows its pages are open with a bolder label only.
**Accepted when** the explorer shows a single filled row (after-light-02-page).

### U9 — Six icons in the explorer's head (Medium) — DONE
**Problem.** NOTER + Add, Select several, Fold all, Headings, ⋯, Hide
sidebar: a crowded strip, with the Headings toggle drawn as a filled
square even at rest. **Change.** Add, ⋯ and Hide stay; the three rarer
toggles show while the pointer is in the sidebar or the keyboard is in
the head (and Select stays while select mode is on); an "on" toggle is
marked by its icon colour, not a filled square. **Accepted when** the
head at rest reads "NOTER … + ⋯ ▯" and all six are reachable by hover
and Tab.

### U10 — An × on every tab, and a red hover (Low) — DONE
**Problem.** Close buttons on every tab made the bar a row of ×s; hover
turned them into red blocks. **Change.** The × shows on the tab in
front, the hovered one and the one with the keyboard; hover is a quiet
wash. **Accepted when** inactive tabs read as names (after-dark-20-new-note).

### U11 — Dark theme: the `/` preview lost its inline code (Medium, bug) — DONE
**Problem.** The block preview is a scrap of the printed white page, but
the page variables (dark on a dark page) leaked into its shadow root: the
`code` chip was light grey on white, invisible. **Change.** The scrap
pins its own paper colours. **Accepted when** the dark-theme preview
shows "Bold, italic, links and `code`" readably (after-dark-21-slash-picker).

### U12 — Literal light colours on the page (Medium) — DONE
**Problem.** Property fields (hover #f5f7fa, focus #fff), list chips
(#eef2ff), backlink rows (#f5f7fa), the table "+" strip (#f1f5f9), the
directory kind in the breadcrumb (#4c6ef5) and a done tick (#16a34a)
were hard-coded, so on the dark page they flashed white. **Change.** The
page tokens (`--page-hover`, `--paper`, `--page-pick`,
`--page-pick-ink`, `--accent`, `--ok`). **Accepted when** no literal
light colour remains in those page rules.

### U13 — The status bar in a monospace font (Low) — DONE
**Problem.** "Not saved yet" in mono read like a log line. **Change.** The
interface font. **Accepted when** the status bar is one font.

### U14 — The graph's bar broke onto two rows (Medium) — DONE
**Problem.** At the default window, List and Close fell onto a second
row on their own. **Change.** Tighter gaps; the Find field takes a small
basis and grows into what is left. **Accepted when** the bar is one row
at 1280 px (after-light-50-graph).

### U15 — A page row's right-click menu scrolls (Medium) — DONE
**Problem.** About 22 entries: the page's own (New inside, Rename,
Duplicate, Move, Copy and paste, Open local graph, Export and import,
More), then the shared ones (Open, Open to the side, Knowledge graph
from these, Create a graph from it, Analytics for these (removed in 143), Show it in the
graph view, Find in this page and below, Replace…). It overflows at 850
px. **Why it matters.** "Menus that are not crowded" was a user request
(task 53). **Change (proposed).** In `platformMenu` (itemactions.ts,
owned by the integration pass): fold the graph and analytics verbs into
one "Graph ›" submenu (analytics removed in 143) and Find/Replace into "Find ›";
drop the page's own "Open local graph" (the shared "Show in graph"
covers it). **Accepted when** the menu fits at 850 px without
scrolling and keeps every verb one level deep.
**Done.** `platformMenu(…, { compact })` (itemactions.ts): ten entries —
Open, Open to the side, Show in graph, Copy link, Rename, New ›, Move and
copy › (up/down/in/out, Duplicate, Copy, Paste, Move into…), Export ›
(the branch export, Import into it, Publish… (removed in 144)), More › (graphs, analytics (removed in 143),
Find/Replace, directory and print settings, plugins), Delete. "Open local
graph" is gone (Show in graph covers it). Checked by the e2e scenario
"Platform: a page row's menu is short…" (no scroll, order, Delete last).

### U16 — A text ▶ for disclosures on the page (Low) — DONE
**Problem.** "▶ UNLINKED MENTIONS" used the engine's triangle, unlike the
chevrons everywhere else. **Change.** A CSS chevron that turns when open.

### U17 — Settings › Personalization: scheme cards in one tall column (Medium) — DONE
**Problem.** The Colour scheme cards sat in the row's narrow control
column and stacked one under another beside a wide empty space.
**Change.** A row whose control is a card set puts it under its label,
full width. **Accepted when** the cards wrap across the row
(after-light-42-settings-personalization).

### U18 — A bare rule at the foot of every page (Low, bug) — DONE
**Problem.** The backlinks section is `hidden` when there is nothing to
show, but `.links { display: grid }` beat the attribute and its top
border stayed. **Change.** `.links[hidden] { display: none }`.

### U19 — Split view's second pane is a different page (Low) — DONE (checked)
**Problem.** The preview pane draws its own simplified page: no meta
line, no properties, other margins and heading spacing, so the same page
looks different side by side (before-dark-81-split). **Change.** The
other pane keeps drawing the page read-only (a second live editor is not
possible: the editor keeps module state for one sheet, its block views
write back on blur and the app finds blocks by `data-block` across the
document, see the top of `splitview.ts`), but it now draws it like the
editor: the same header with the "Page 3 of 5 · 196 words" line, the
same margins and readable column (`--measure`), the editor's heading
scale and block rhythm, and diagrams in the dark page's colours. A click
still makes it the editing pane. **Accepted when** both panes' titles sit
at the same inset and both show the meta line (the tour checks it:
after-light-81-split, after-dark-81-split).

### U20 — Diagrams are white cards on the dark page (Medium) — DONE (checked)
**Problem.** A diagram block keeps its white canvas on the dark page: the
brightest thing on screen (before-dark-70-diagram). **Change (decided).**
Drawings follow the page. On the dark page (Page colour on screen:
Follow theme, dark theme) diagrams, sequence diagrams and canvas
pictures are shown in a dark-page palette: each colour's lightness is
turned over with its hue and saturation kept, so pale fills become deep
tints of the same hue, dark lines and text become light, mid-tone accents
stay, and white becomes the page (`shared/darksvg.ts`,
`mainview/pagetone.ts`; the split pane's preview too). Mermaid and
PlantUML draw in their dark theme on the dark page and as printed on a
white one ("Always white" now keeps them light in the dark theme), and
their panel takes the page's colours. Only the copy on screen is turned:
printing, PDF, pictures and the saved file stay light. **Accepted when**
in the dark the diagram's card and background are the page's, in light
they are white (the tour checks both: after-dark-70-diagram,
after-light-70-diagram).

### U21 — Full-screen views close in two ways (Low) — DONE (checked)
**Problem.** Settings, Documentation and Analytics (removed in 143) had a "Close" text
button, the planner and the studio a primary "Done", the graph an ×.
**Change (decided).** One pattern: an × icon button at the top right of
every full-screen view (Settings, Documentation, Analytics (removed in 143), graph,
planner, studio), tooltip "Close (Esc)", and Esc closes the view
(`viewClose()` in dom.ts, `.view__close` in index.css). **Accepted when**
each view has exactly one ×, at its top right, no "Close"/"Done" text
buttons, and Esc closes it (the tour checks all six in both themes:
after-dark-72-studio, after-light-60-planner).

### U22 — "NOTER" twice in the explorer (Low) — DONE (checked)
**Problem.** The head was labelled with the vault's name, and so was the
vault's group under "Open notes". **Change (decided).** The head says
"Explorer" (the vault's path is its tooltip); the vault's name is the
heading of its group in the tree, shown always (also when the vault is
empty), so it is on screen once. **Accepted when** the head reads
Explorer and no group heading repeats (the tour checks it:
after-light-01-start).

### U23 — Menus: square corners and tight rows (Low) — DONE
**Problem.** 6 px menus with 3 px rows and an accent-blue hover read
dated next to the rounder dialogs and palette. **Change.** Menus take
`--radius-menu` (8 px), rows `--row-h` and `--radius-sm`, separators
run edge to edge. **Accepted when** menus, the palette and dialogs share
one corner family.

### U24 — A narrow document area (Medium) — DONE (checked)
The tour drags the sidebar to its widest (document area 1016 → 720 px):
the page reflows, keeps its gutter and readable margins, and the "+"
menu fits (after-light-90-narrow, after-light-91-narrow-plus-menu). Nothing scrolls
sideways (checked by the tour). The window itself can't be resized in
the test run: Xvfb has no window manager, and both the window's edge
grips and `setFrame` are ignored there, so the chrome's own narrow
breakpoints (≤ 760 px: the compact Menu) still need a look on a desktop.

### U25 — Dialogs were cousins, not one family (Medium) — DONE (checked)
**Problem.** Every modal came from `modal()` (dom.ts), but each wore it
differently: 8 px corners on dialogs and 10 px on the command palette, a
ruled header, 14–16 px insets, buttons of whatever size their toolbar
gave them, fields the same grey as the dialog in the light theme (only a
hairline told them apart), and the palette's own lighter backdrop.
**Change.** One set of tokens in `index.css` `:root`, used by every
modal, Find in notes, the Replace preview and the command palette:
`--radius-modal` (12 px) and `--radius-control` (6 px) for what is
inside, `--modal-pad-x`/`--modal-pad-y` (20/16 px), `--modal-gap`,
`--modal-w`/`-wide`/`-xl` (560/860/980 px), `--modal-max-h`,
`--modal-shadow`, `--modal-bg`, `--modal-band`, `--field-bg` (sunk in
the dark theme, white in the light one), and `--btn-h`/`--btn-pad-x`/
`--btn-gap` (30 px, 14 px, 8 px) plus `--icon-btn` (26 px). The header
is a 15 px title with no rule; the body has no stray first/last margin;
the footer is a quiet band with buttons 8 px apart (`.modal__actions`
groups them when the foot also holds a hint); tick boxes keep their own
size; selects are drawn by the theme; a button beside a field (Choose…,
Manage presets…) is as tall as the field; Publish (removed in 144) no longer leaves empty
grid slots (status, actions) as a blank band above its footer. Popovers (menus, autocomplete,
date picker, formatting bar) share the smaller `--radius-menu`.
**Accepted when** the UI tour's dialog checks pass in both themes:
every dialog has the shared corner, fits the window, nothing in it
scrolls sideways and no two foot buttons are closer than 6 px
(ui-*-33 … 3b).

### U26 — Find in notes was a stack of misaligned rows (High) — DONE (checked)
**Problem.** The ⇄ toggle sat alone before the query; Replace, when
shown, started at a different x with its own "Replace" label, its
button 8 px from the field; scopes and the file mask were two more rows
with different insets; the option toggles were 22 px glyphs crowded by
the field's clear button; an empty list was a blank box; a bad pattern
was reported in grey. In the Replace preview, Cancel and Replace were
4 px apart (a text space between them).
**Change.** The query row is [⇄][field]; Replace lines up under the
field with its action at the right (its label is kept for screen
readers, the placeholder says "Replace with"); "Search in", "Folder"
and "File mask" are one small form with a label column; result rows
are a row tall with the note's header and the page trail (note › page)
spaced from them; no query shows "Matches show here, grouped by note and
page." in the middle of the list, nothing found shows "Nothing found."
there; a bad pattern's status is red; the preview's buttons are a
`.modal__actions` group. A saved note's path in a note header (and the
file browser's path) no longer shows its leading "/" at the far end (the
right-to-left trick that ellipsises the start now keeps the text a
left-to-right run). The find bar (Ctrl F) takes the same field,
toggle and button sizes. **Accepted when** the tour's shots show the
rows aligned and the checks pass (ui-*-31, 33, 34, 35, 36, 32).

## What stays as it is, on purpose

- The page fills the document area (task 29); Paper mode is in Settings.
- One explorer tree; no Pages/Files tabs (task 84).
- "Page 3 of 5 · 196 words · 1 min read" stays in the meta line (tests
  and the print layout rely on it); it is already in the muted ink.
- Menus keep their keyboard model (roving focus, the accent ring for the
  active entry with the keyboard).
