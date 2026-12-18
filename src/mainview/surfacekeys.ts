/**
 * The keys one surface answers on its own (the planner, the diagram
 * studio, the explorer, a code block…), beside the keymap's commands
 * (keymap.ts). The F1 sheet lists them, and each says where the same
 * thing is a button or a menu entry, so nobody has to know the key:
 *
 * - `button`: the visible control that does what the key does
 *   ("Right-click a task › Duplicate");
 * - `exempt`: why there is none: the key moves the caret or the
 *   keyboard focus, answers a dialog, or the row is a mouse gesture to
 *   begin with.
 *
 * keymap.test.ts fails when a row has neither, and docs/SHORTCUTS.md
 * is the same table written out. Keys are written as accelerators
 * ("Mod+D", "Alt+Shift+ArrowUp") or as words with one inside
 * ("Mod+click"); `formatShortcut` shows them in the app's one notation.
 *
 * DOM-free, so the test can read it.
 */

export interface SurfaceKey {
  keys: string;
  what: string;
  /** Where the same thing is a visible button or menu entry. */
  button?: string;
  /** Why it needs none (a text-navigation or focus key, a dialog's Enter, a mouse gesture). */
  exempt?: string;
}

export interface SurfaceGroup {
  group: string;
  /** Listed in the planner's own sheet (F1 inside the planner). */
  planner?: boolean;
  rows: SurfaceKey[];
}

/** Reasons that recur. */
const MOUSE = "A mouse gesture already";
const FOCUS = "Moves the keyboard focus or the pick; with a mouse, click where you want to be";
const MENU_KEY = "The keyboard's right-click; with a mouse, right-click";
const DIALOG = "Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons";

export const SURFACE_KEYS: readonly SurfaceGroup[] = [
  {
    group: "Getting about",
    rows: [
      { keys: "?", what: "Keyboard shortcuts (outside a text field)", button: "View › Keyboard shortcuts" },
      { keys: "Mod+1 … 9", what: "Jump to a note by number", button: "View › the numbered notes (two or more open); the tabs" },
      { keys: "F6", what: "Between the page and its comments", exempt: FOCUS },
      { keys: "Drag a page or tab onto the page", what: "Split view: drop on an edge, the centre, or a layout at the top", button: "View › Split view › Split view…" },
      { keys: "Mod+hover", what: "Preview a link: a page link, @mention or backlink (Esc closes)", exempt: MOUSE },
      { keys: "/ on an empty line", what: "Pick a block to put there", button: "The + beside a block; Insert; right-click the page" },
      { keys: "Alt+Shift+← → ↑ ↓ (page tree)", what: "Outdent, indent, move a page", button: "Right-click a page › Move" },
      { keys: "↓, Enter or Space on a menu button", what: "Open its menu; the arrows move, Esc closes", exempt: "Opens a menu from the keyboard; a click opens it" },
    ],
  },
  {
    group: "Explorer",
    rows: [
      { keys: "Enter / Space", what: "Open the page or note", exempt: "A click on the row opens it" },
      { keys: "F2", what: "Rename the page, note or folder in place", button: "Right-click a row › Rename" },
      { keys: "Del", what: "Delete the page (the picked pages, when several are)", button: "Right-click a row › Delete…; the selection bar's delete button" },
      { keys: "Mod+A", what: "Pick every page shown", button: "The selection bar's Select every page (after the Select several button)" },
      { keys: "Esc", what: "Drop the pick", button: "The selection bar's Done (×)" },
      { keys: "Menu key / Shift+F10", what: "The row's menu", exempt: MENU_KEY },
      { keys: "↑ ↓ ← → Home End", what: "Move about the tree, fold and unfold", exempt: FOCUS },
    ],
  },
  {
    group: "Markdown",
    rows: [
      { keys: "# / ## / ### then space", what: "Heading 1, 2, 3 (in a heading: change its level)", button: "Right-click the text › Turn into › Heading; Insert › Heading" },
      { keys: "- / 1. / [ ] / > then space", what: "Bulleted, numbered or to-do list, quote", button: "Right-click the text › Turn into; Insert" },
      { keys: "``` or ```lang, then Enter", what: "Code block (```mermaid, ```plantuml or ```c4 draws a diagram)", button: "Insert › Code; right-click the text › Turn into › Code" },
      { keys: "--- / | a | b |, then Enter", what: "Divider, or a table with that header", button: "Insert › Divider, Table" },
      { keys: "**b** *i* `c` ~~s~~ ==h==", what: "Bold, italic, code, strike, highlight", button: "The selection toolbar (B, I, S, <>, highlight)" },
      { keys: "[text](https://…)", what: "A link", button: "The selection toolbar's link button; right-click › Format › Link to a web address…" },
      { keys: "Mod+Z right after", what: "Back to the typed characters", button: "Edit › Undo" },
      { keys: "Backspace at the start", what: "A heading, quote or list item back to text", button: "Right-click the text › Turn into › Text" },
      { keys: "Mod+Shift+V", what: "Paste as plain text", button: "Right-click the text › Paste as plain text" },
    ],
  },
  {
    group: "Code blocks",
    rows: [
      { keys: "Mod+D", what: "Select the next occurrence", button: "The code block's Selection menu (the button in its head)" },
      { keys: "Alt+F3", what: "Select every occurrence", button: "The code block's Selection menu" },
      { keys: "Mod+Shift+L", what: "A caret on every selected line", button: "The code block's Selection menu" },
      { keys: "Mod+Alt+↑ / Mod+Alt+↓", what: "Add a caret above, below", button: "The code block's Selection menu" },
      { keys: "Mod+L", what: "Select the line", button: "The code block's Selection menu" },
      { keys: "Mod+/", what: "Comment or uncomment", button: "The code block's Selection menu" },
      { keys: "Mod+Shift+↑ / Mod+Shift+↓", what: "Move the line up, down", button: "The code block's Selection menu" },
      { keys: "Mod+Shift+D", what: "Copy the line down", button: "The code block's Selection menu" },
      { keys: "Mod+Shift+K", what: "Delete the line", button: "The code block's Selection menu" },
      { keys: "Mod+] / Mod+[", what: "Indent, outdent", button: "The code block's Selection menu" },
      { keys: "F9 / Mod+F9", what: "Sort lines (case sensitive with Mod)", button: "Edit › Sort Lines" },
      { keys: "Mod+K Mod+U / Mod+K Mod+L", what: "Upper case, lower case", button: "Edit › Convert Case" },
      { keys: "Mod+J", what: "Join lines", button: "Edit › Line › Join Lines" },
      { keys: "Mod+Enter / Mod+Shift+Enter", what: "Insert a line after, before", button: "Edit › Text" },
      { keys: "Mod+T", what: "Transpose", button: "Edit › Text › Transpose" },
      { keys: "Mod+K Mod+K / Mod+K Mod+Backspace", what: "Delete to the end, to the beginning of the line", button: "Edit › Text" },
      { keys: "Mod+Shift+/", what: "Toggle a block comment", button: "Edit › Comment" },
      { keys: "Mod+Shift+V", what: "Paste and indent", button: "Edit › Paste and Indent" },
      { keys: "Mod+U / Mod+Shift+U", what: "Soft undo, soft redo (the selection)", button: "Edit › Undo Selection" },
      { keys: "Alt+. / Mod+Shift+A / Alt+Shift+W", what: "Close tag, expand to tag, wrap with tag", button: "Edit › Tag" },
      { keys: "Mod+K Mod+Space / Mod+K Mod+A / Mod+K Mod+W", what: "Set mark, select to mark, delete to mark", button: "Edit › Mark" },
      { keys: "Mod+Shift+[ / Mod+Shift+] / Mod+K Mod+1…5 / Mod+K Mod+J", what: "Fold, unfold, fold a level, unfold all", button: "Edit › Code Folding" },
      { keys: "Alt+Q", what: "Wrap the paragraph at 80", button: "Edit › Wrap" },
      { keys: "Mod+Space", what: "Show completions (words in the block)", button: "Edit › Show Completions" },
      { keys: "Tab / Shift+Tab", what: "Indent, outdent (or insert an indent)", exempt: "Typing in the code; the Selection menu has Indent and Outdent" },
      { keys: "Esc", what: "Back to one caret", exempt: "A click puts one caret" },
      { keys: "Alt+drag", what: "A rectangular selection", exempt: MOUSE },
    ],
  },
  {
    group: "Planner: tasks",
    planner: true,
    rows: [
      { keys: "Insert", what: "New task below the picked one", button: "The planner toolbar's Add task; right-click a task › Insert task below" },
      { keys: "Shift+Insert", what: "New milestone below the picked one", button: "The planner toolbar's Milestone; right-click a task › Insert other › Milestone below" },
      { keys: "Del / Backspace", what: "Delete the picked tasks (with their subtasks), or the picked link", button: "The planner toolbar's Delete; right-click a task › Delete; right-click a link › Remove dependency" },
      { keys: "F2, Enter, or just type", what: "Edit the picked task's name", button: "Right-click a task › Rename; double-click the cell" },
      { keys: "↑ / ↓", what: "Pick the task above or below", exempt: FOCUS },
      { keys: "Shift+↑ / Shift+↓", what: "Extend the pick", exempt: "Shift+click picks a run" },
      { keys: "Home / End", what: "Pick the first or last task", exempt: FOCUS },
      { keys: "Mod+click / Shift+click", what: "Add a task to the pick, or pick a run", exempt: MOUSE },
      { keys: "Mod+A", what: "Pick every task on show", button: "Right-click the chart's empty space › Select every task" },
      { keys: "Mod+D", what: "Duplicate the picked tasks, subtasks and all", button: "Right-click a task › Duplicate" },
      { keys: "Mod+C / Mod+X / Mod+V", what: "Copy, cut, paste tasks after the pick", button: "Right-click a task › Copy, Cut, Paste after it" },
      { keys: "Menu key / Shift+F10", what: "The picked task's menu", exempt: MENU_KEY },
      { keys: "Esc", what: "Disarm Split, drop the pick, then close the planner", button: "The planner toolbar's Done" },
    ],
  },
  {
    group: "Planner: outline",
    planner: true,
    rows: [
      { keys: "Alt+Shift+→ / Alt+Shift+←", what: "Indent, outdent", button: "The planner toolbar's Indent and Outdent; right-click a task › Indent, Outdent" },
      { keys: "Alt+Shift+↑ / Alt+Shift+↓", what: "Move among its siblings, subtasks and all", button: "The planner toolbar's Move up and Move down; right-click a task › Move up, Move down" },
      { keys: "Alt+→ / Alt+←", what: "Unfold, fold the picked summary", button: "The fold arrow on a summary task's row" },
      { keys: "Alt+Shift+−", what: "Fold the picked summaries", button: "Right-click a task › Outline › Fold selected" },
      { keys: "Alt+Shift+=", what: "Unfold the picked summaries, all levels", button: "Right-click a task › Outline › Unfold selected" },
      { keys: "Alt+Shift+*", what: "Unfold everything", button: "Right-click a task › Outline › Unfold all" },
      { keys: "Drag a row", what: "Move it before or after a task, or onto one to put it inside", exempt: MOUSE },
      { keys: "Pick rows, then drag", what: "Move them together, in order; Esc gives up", exempt: MOUSE },
    ],
  },
  {
    group: "Planner: links",
    planner: true,
    rows: [
      { keys: "Mod+F2", what: "Link the picked tasks, in the order picked", button: "The planner toolbar's Link; right-click a task › Link in a chain" },
      { keys: "Mod+Shift+F2", what: "Remove their links", button: "The planner toolbar's Unlink; right-click a task › Unlink them" },
      { keys: "Drag a bar's dot onto a task", what: "Link them, finish to start", exempt: MOUSE },
      { keys: "Click a link", what: "Pick it (Del removes it)", exempt: MOUSE },
      { keys: "Double-click a link", what: "Set its type and lag", exempt: MOUSE },
    ],
  },
  {
    group: "Planner: editing a cell",
    planner: true,
    rows: [
      { keys: "Enter / Shift+Enter", what: "Save, and go to the row below or above", exempt: DIALOG },
      { keys: "Tab / Shift+Tab", what: "Save, and edit the next or previous column", exempt: DIALOG },
      { keys: "Esc", what: "Leave the cell as it was", exempt: DIALOG },
      { keys: "Alt+↓ in Start or Finish", what: "Into the calendar beside the cell", exempt: "The calendar opens by itself under a date cell; click a day" },
      { keys: "Duration", what: "5, 5d, 2w, 1.5d, 4h, 90m, 0 for a milestone", exempt: "What to type, not a key" },
      { keys: "Start, Finish", what: "2026-10-19, 19.10.2026, 2026-10-19 13:00", exempt: "What to type, not a key" },
      { keys: "Predecessors", what: "3, 5SS+2d, 7FF-4h — rows by number", exempt: "What to type, not a key" },
      { keys: "Resource Names", what: "Ana, Dan[50%] — new names become resources", exempt: "What to type, not a key" },
    ],
  },
  {
    group: "Planner: chart (mouse)",
    planner: true,
    rows: [
      { keys: "Drag a bar", what: "Move the task (an auto task gets start no earlier than)", exempt: MOUSE },
      { keys: "Drag a bar's right or left end", what: "Change its finish or its start, and so its duration", exempt: MOUSE },
      { keys: "Drag the handle at a bar's foot", what: "Set its % complete", exempt: MOUSE },
      { keys: "Split, then click a bar", what: "Pause the task there", exempt: MOUSE },
      { keys: "Double-click a bar", what: "Open its details", exempt: MOUSE },
      { keys: "Right-click a row or a bar", what: "The task menu (a link, a heading or empty space have their own)", exempt: MOUSE },
      { keys: "Click the Timeline strip", what: "Scroll the chart there", exempt: MOUSE },
    ],
  },
  {
    group: "Planner: views and files",
    planner: true,
    rows: [
      { keys: "Mod++ / Mod+−", what: "Zoom in, zoom out (Day, Week, Month)", button: "Right-click the chart's empty space › Zoom › Zoom in, Zoom out" },
      { keys: "Mod+F", what: "Filter the tasks", button: "The planner toolbar's Filter tasks field" },
      { keys: "Mod+Z / Mod+Shift+Z", what: "Undo, redo", button: "The planner toolbar's Undo and Redo" },
      { keys: "Mod+S / Mod+Shift+S", what: "Save, save as (Noter note or MS Project XML)", button: "The planner toolbar's Save; File › Save, Save as…" },
      { keys: "Mod+Shift+N", what: "New project plan", button: "Project › New project plan" },
      { keys: "Date picker: arrows", what: "A day, or a week up and down", exempt: FOCUS },
      { keys: "Date picker: Page Up / Page Down", what: "A month back or on", button: "The date picker's month arrows" },
      { keys: "Date picker: Home / End", what: "Monday, Sunday of the week", exempt: FOCUS },
      { keys: "Date picker: Enter / Esc", what: "Pick, close", exempt: DIALOG },
      { keys: "? or F1", what: "This list", button: "The planner toolbar's Shortcuts" },
      { keys: "Tab, ← / →", what: "Between the toolbars, then along one; Enter or Space presses", exempt: FOCUS },
    ],
  },
  {
    group: "Blocks",
    rows: [
      { keys: "Mod+C / Mod+X", what: "Copy, cut the block the caret is in", button: "Edit › Copy block, Cut block; the block's ⠿ menu" },
      { keys: "Mod+V", what: "Paste blocks below it — any open note", button: "Edit › Paste block" },
      { keys: "Mod+Shift+V", what: "Paste blocks while typing", button: "Edit › Paste block" },
      { keys: "Mod+D", what: "Duplicate the block", button: "Edit › Duplicate block" },
      { keys: "Drag ⠿", what: "Move a block; drop it on a page in the sidebar to send it there", exempt: MOUSE },
      { keys: "Mod+drag", what: "Copy instead of move — blocks, rows, columns, pages", exempt: MOUSE },
      { keys: "Drag across blocks", what: "Pick every block from there to here; Shift+click extends", exempt: MOUSE },
      { keys: "Mod+A", what: "Pick every block (twice while typing)", button: "Right-click the page › Select every block" },
      { keys: "Mod+C / X / V / D", what: "Copy, cut, paste over, duplicate the picked blocks", button: "Right-click the picked blocks › Copy, Cut, Paste over them, Duplicate them" },
      { keys: "Del / Esc", what: "Delete the picked blocks, drop the pick", button: "Right-click the picked blocks › Delete, Clear the selection" },
      { keys: "Esc", what: "Pick the block the caret is in (a second Esc after words were picked)", exempt: "A click beside a picture, table or diagram picks it" },
      { keys: "Enter / ↑ ↓", what: "With one block picked: back to writing in it, or pick the block above or below", exempt: FOCUS },
      { keys: "Click blank space", what: "Write there: above the first block, between two, below the last, or beside a line", exempt: MOUSE },
      { keys: "← → ↑ ↓", what: "Run on across blocks, into and out of code blocks and lists, keeping the column", exempt: FOCUS },
      { keys: "Mod+Home / Mod+End", what: "To the start or end of the page (a new line there before or after a code block or picture)", exempt: FOCUS },
      { keys: "Enter / Backspace / Del", what: "Split a line at the caret; join a line to the one above or below", exempt: "Typing itself" },
      { keys: "Right-click", what: "What the block, the words or the page offer", exempt: MOUSE },
    ],
  },
  {
    group: "Timelines",
    rows: [
      { keys: "Drag a bar", what: "Slide it along its row, or into another row", exempt: MOUSE },
      { keys: "Drag a bar's end", what: "Stretch or shrink it", exempt: MOUSE },
      { keys: "Drag across a row", what: "Draw a new bar; double-click drops a one-column one", exempt: MOUSE },
      { keys: "Mod+drag a bar", what: "Put down a copy", exempt: MOUSE },
      { keys: "Drag ⠇", what: "Move the row", exempt: MOUSE },
      { keys: "Esc", what: "Give the drag up", exempt: "Ends a mouse drag; let go where it began" },
    ],
  },
  {
    group: "Table rows and columns",
    rows: [
      { keys: "Click a grip", what: "Pick the row or column; Shift+click extends", exempt: MOUSE },
      { keys: "Mod+C / Mod+X / Mod+V", what: "Copy, cut, paste after the pick", button: "The pick's bar: Copy, Cut, Paste" },
      { keys: "Mod+D / Del", what: "Duplicate, delete the pick", button: "The pick's bar: Duplicate, Delete" },
      { keys: "Drag a grip", what: "Reorder, or drop into another table, a list, between blocks", exempt: MOUSE },
      { keys: "Mod+V in a cell", what: "Copied rows land below it; spreadsheet cells fill from it", button: "Right-click the cell › Paste" },
    ],
  },
  {
    group: "Selected words",
    rows: [{ keys: "Select words", what: "The toolbar: colour, highlight, tags, links", exempt: MOUSE }],
  },
  {
    group: "Boards",
    rows: [
      { keys: "Enter / Space", what: "Open the card", exempt: "A click on the card opens it" },
      { keys: "Mod+← / Mod+→", what: "Move the card to the column before or after", button: "Right-click a card › Move to …" },
      { keys: "Mod+↑ / Mod+↓", what: "Move the card up or down its column", button: "Right-click a card › Move up, Move down" },
      { keys: "Arrows", what: "Between the cards", exempt: FOCUS },
    ],
  },
  {
    group: "Graph",
    rows: [
      { keys: "Arrows", what: "To the nearest page that way", exempt: FOCUS },
      { keys: "Enter / Mod+Enter", what: "Open the page; beside the graph, keeping it", exempt: "A click on the page opens it; the page's panel has the rest" },
      { keys: "Space", what: "Pick the page, or drop it from the pick", exempt: "Shift+click picks" },
      { keys: "Home", what: "To the open page", exempt: FOCUS },
      { keys: "+ / −", what: "Zoom in, zoom out", button: "Right-click the graph › Zoom in, Zoom out; the wheel" },
      { keys: "Menu key / Shift+F10", what: "The page's menu", exempt: MENU_KEY },
      { keys: "Esc", what: "Clear the field, the pick, then close the graph", button: "The graph's close button (×)" },
    ],
  },
  {
    group: "Diagram tools",
    rows: [
      { keys: "V N E R T Z L H", what: "Select, node, entity, rack, text, zone, link, pan", button: "The studio's tool palette" },
      { keys: "C", what: "Wire with a cable: the last one picked, or automatic", button: "The palette's cable rail (Automatic)" },
      { keys: "Double-click", what: "Edit a heading", exempt: MOUSE },
      { keys: "Shift+double-click", what: "Edit a node's body text", exempt: MOUSE },
      { keys: "Enter / F2", what: "Edit what is selected", exempt: "Double-click edits it" },
      { keys: "Drag a blue dot", what: "Draw a link from that side", exempt: MOUSE },
      { keys: "Drag with the link tool", what: "A line between nodes, or floating free", exempt: MOUSE },
      { keys: "Drag a device in a picked rack", what: "Move it to another slot, or into another rack", exempt: MOUSE },
      { keys: "Double-click a device", what: "Name it", exempt: MOUSE },
    ],
  },
  {
    group: "Diagram editing",
    rows: [
      { keys: "Mod+C / Mod+X / Mod+V", what: "Copy, cut, paste elements", button: "Edit › Cut, Copy, Paste; right-click the canvas" },
      { keys: "Mod+D", what: "Duplicate", button: "Edit › Duplicate; right-click › Duplicate; the inspector's Duplicate" },
      { keys: "Mod+A", what: "Select everything", button: "Edit › Select all; right-click the canvas › Select all" },
      { keys: "Mod+G / Mod+Shift+G", what: "Group, ungroup", button: "Right-click › Group, Ungroup; the inspector's Group, Ungroup" },
      { keys: "Del", what: "Delete", button: "Edit › Delete; the inspector's Delete" },
      { keys: "[ / ]", what: "Send to back, bring to front", button: "Right-click › Send to back, Bring to front; the inspector's Back, Front" },
      { keys: "Arrows", what: "Nudge by one grid step", exempt: "Drag the element" },
      { keys: "Shift+arrows", what: "Nudge by five", exempt: "Drag the element" },
      { keys: "Alt+arrows", what: "Nudge by one unit", exempt: "Alt+drag the element" },
      { keys: "Esc", what: "Drop the selection, then close the diagram", button: "The studio's Done" },
    ],
  },
  {
    group: "While dragging",
    rows: [
      { keys: "Alt", what: "Ignore the grid and the alignment guides", button: "Right-click the canvas › Snap to grid" },
      { keys: "Shift+click", what: "Add to or remove from the selection", exempt: MOUSE },
    ],
  },
  {
    group: "Getting around",
    rows: [
      { keys: "Space-drag, middle-drag", what: "Pan", button: "The palette's Pan tool" },
      { keys: "Mod+wheel", what: "Zoom", button: "The studio's − and + buttons; View › Diagram zoom" },
      { keys: "Mod+0 / Mod+1", what: "Actual size, fit to window", button: "View › Diagram zoom › Actual size, Fit diagram to window; the studio's % and Fit view buttons" },
      { keys: "G", what: "Show or hide the grid", button: "Right-click the canvas › Show grid" },
      { keys: "?", what: "This list", button: "View › Keyboard shortcuts" },
    ],
  },
  {
    group: "Find in notes",
    rows: [
      { keys: "Alt+C / Alt+W / Alt+X", what: "Match case, whole words, regular expression", button: "The Cc, W and .* buttons in the search field" },
      { keys: "Alt+P / Alt+L", what: "Preserve case, include link targets (Replace)", button: "The Aa→ and [[]] buttons in the Replace field" },
      { keys: "Mod+Shift+H", what: "Show or hide Replace", button: "The ⇄ button" },
      { keys: "↑ ↓ / Page Up / Page Down", what: "Move through the results", exempt: FOCUS },
      { keys: "Enter / Mod+Enter", what: "Open the result; open it and keep the list", exempt: "A click on a result opens it" },
    ],
  },
];
