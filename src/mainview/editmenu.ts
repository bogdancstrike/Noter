/**
 * The Sublime half of the Edit menu: Undo Selection, Copy as HTML,
 * Paste and Indent, Line, Comment, Text, Tag, Mark, Code Folding,
 * Convert Case, Wrap, Show Completions, Sort Lines and Permute, as
 * Sublime Text has them. In a code block every entry works, with
 * Sublime's keys (sublimecode.ts). In ordinary text (paragraphs, lists,
 * headings) the ones that make sense there work on the selection, or on
 * the whole field when nothing is selected: case, sorting, permuting
 * lines and wrapping. The rest are greyed, with a hint saying so.
 */
import { EditorView } from "@codemirror/view";
import { activeCodeView } from "./codeeditor";
import { captureFocus, restoreFocus } from "./commandpalette";
import type { MenuEntry } from "./dom";
import { formatShortcut } from "./keymap";
import { editorApi } from "./plugins/context";
import { uiApi } from "./plugins/context";
import { SUBLIME_EDIT, type EditGroup, type SublimeCommand } from "./sublimecode";

/** "Mod+K Mod+U" → "Ctrl+K, Ctrl+U", as Sublime shows a two-stroke key. */
export function chordLabel(keys: string | undefined): string {
  if (!keys) return "";
  return keys
    .split(" ")
    .map((stroke) => formatShortcut(stroke))
    .join(", ");
}

/**
 * Where the caret was when a menu-bar menu was pressed: pressing the
 * menu's button takes the focus, so the menu bar calls this on
 * mousedown, before that happens, and a command gives it back first.
 */
let before: ReturnType<typeof captureFocus> | null = null;
let beforeAt = 0;

export function noteFocusBeforeMenu(): void {
  before = captureFocus();
  beforeAt = Date.now();
}

/** A capture from a menu opened a while ago (and closed unused) no longer counts. */
function fresh(): void {
  if (before && Date.now() - beforeAt > 60_000) before = null;
}

/** The code editor the caret was in when the menu opened (or is in now). */
function codeViewBefore(): EditorView | null {
  fresh();
  const cm = before?.element?.isConnected ? before.element.closest<HTMLElement>(".cm-editor") : null;
  if (cm) return EditorView.findFromDOM(cm);
  if (before?.element?.isConnected && before.element !== document.body) return null;
  return activeCodeView();
}

/** Runs a command where the caret is: in the code block, or on the selected text. */
export function runEditCommand(command: SublimeCommand): boolean {
  fresh();
  if (before?.element?.isConnected && !before.element.contains(document.activeElement)) restoreFocus(before);
  before = null;
  const view = activeCodeView();
  if (view) {
    view.focus();
    return command.run(view);
  }
  if (!command.text) {
    uiApi.toast(`${command.label} works in code blocks`, "info");
    return false;
  }
  if (!editorApi.transformSelection(command.text)) {
    uiApi.toast("Select some text (or put the caret in a line) first", "info");
    return false;
  }
  return true;
}

function entry(command: SublimeCommand, inCode: boolean): MenuEntry {
  const usable = inCode || !!command.text;
  return {
    label: command.label,
    shortcut: chordLabel(command.keys),
    disabled: !usable,
    hint: usable ? undefined : "In a code block",
    run: () => void runEditCommand(command),
  };
}

function group(name: EditGroup, inCode: boolean): MenuEntry[] {
  return SUBLIME_EDIT.filter((command) => command.group === name).map((command) => entry(command, inCode));
}

function sub(label: string, name: EditGroup, inCode: boolean): MenuEntry {
  return { label, submenu: () => group(name, inCode) };
}

/** The entries, for the Edit menu; built when it opens, so they know where the caret is. */
export function sublimeEditEntries(): MenuEntry[] {
  const inCode = codeViewBefore() !== null;
  return [
    sub("Undo Selection", "undo", inCode),
    ...group("clipboard", inCode),
    { separator: true },
    sub("Line", "line", inCode),
    sub("Comment", "comment", inCode),
    sub("Text", "text", inCode),
    sub("Tag", "tag", inCode),
    sub("Mark", "mark", inCode),
    sub("Code Folding", "fold", inCode),
    sub("Convert Case", "case", inCode),
    sub("Wrap", "wrap", inCode),
    ...group("complete", inCode),
    { separator: true },
    ...group("sort", inCode),
    sub("Permute Lines", "permute-lines", inCode),
    sub("Permute Selections", "permute-selections", inCode),
  ];
}
