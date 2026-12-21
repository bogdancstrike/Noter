/**
 * The planner's own keys, for the shortcut sheet (F1, and F1 inside the
 * planner): registered with `api.registerShortcuts`. Each row says where
 * the same thing is a button or a menu entry, or why it needs none
 * (shortcuts.test.ts checks; docs/SHORTCUTS.md is the same table).
 */
import type { PluginShortcutGroup } from "../../mainview/plugins/api";

const MOUSE = "A mouse gesture already";
const FOCUS = "Moves the keyboard focus or the pick; with a mouse, click where you want to be";
const MENU_KEY = "The keyboard's right-click; with a mouse, right-click";
const DIALOG = "Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons";

export const PLANNER_SHORTCUTS: PluginShortcutGroup[] = [
  {
    group: "Planner: tasks",
    surface: "planner",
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
    surface: "planner",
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
    surface: "planner",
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
    surface: "planner",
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
    surface: "planner",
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
    surface: "planner",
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
];
