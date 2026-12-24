/**
 * Sublime Text's Edit menu, for code blocks (CodeMirror): every command
 * the menu offers there, with Sublime's keys. The menu itself, and what
 * the same entries do in ordinary text, is editmenu.ts.
 *
 * Each command is a CodeMirror `Command` (run on a view, true when it
 * did something), so the keymap and the menu share one list:
 * `SUBLIME_EDIT`. Keys are Sublime's, written as keymap.ts writes them;
 * "Mod+K Mod+U" is two strokes, which CodeMirror's keymap understands.
 *
 * The mark (Set Mark, Select to Mark…) is kept per editor in a state
 * field that follows edits, as Sublime's does.
 */
import { autocompletion, completeAnyWord, startCompletion } from "@codemirror/autocomplete";
import {
  copyLineDown,
  deleteGroupBackward,
  deleteGroupForward,
  deleteLine,
  deleteLineBoundaryBackward,
  deleteToLineEnd,
  indentLess,
  indentMore,
  indentSelection,
  insertBlankLine,
  moveLineDown,
  moveLineUp,
  redoSelection,
  toggleBlockComment,
  toggleComment,
  transposeChars,
  undoSelection,
} from "@codemirror/commands";
import { codeFolding, foldAll, foldCode, foldEffect, foldGutter, foldable, getIndentUnit, unfoldAll, unfoldCode } from "@codemirror/language";
import { EditorSelection, StateEffect, StateField, countColumn, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, type Command, type KeyBinding } from "@codemirror/view";
import { highlightCodeHtml } from "../shared/codehighlight";
import { expandToTag, permute, swapCase, tagToClose, type Permutation } from "../shared/textops";
import { camelCase, kebabCase, lowerCase, pascalCase, reverseLines, snakeCase, sortLines, titleCase, uniqueLines, upperCase } from "../plugins/text-tools/transforms";
import { joinLines, shuffleLines } from "../plugins/line-tools/lines";
import { wrapText } from "../plugins/wrap/wrap";
import { uiApi } from "./plugins/context";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** The whole lines the selections touch, or the whole text when nothing is selected. */
function lineSpan(state: EditorState, wholeIfEmpty: boolean): { from: number; to: number } {
  const ranges = state.selection.ranges;
  // Nothing selected, or nothing past one line (sorting one line does nothing): the whole block.
  const oneLine = ranges.every((range) => state.doc.lineAt(range.from).number === state.doc.lineAt(range.to).number);
  if (wholeIfEmpty && oneLine) return { from: 0, to: state.doc.length };
  const from = state.doc.lineAt(Math.min(...ranges.map((range) => range.from))).from;
  const last = Math.max(...ranges.map((range) => range.to));
  const lastLine = state.doc.lineAt(last);
  // A selection ending at the very start of a line does not take that line.
  const to = last === lastLine.from && last > from ? state.doc.lineAt(last - 1).to : lastLine.to;
  return { from, to };
}

/** Replaces the lines the selection touches (or the whole text) with `fn` of them. */
function onLines(fn: (text: string) => string, wholeIfEmpty = true): Command {
  return (view) => {
    const { from, to } = lineSpan(view.state, wholeIfEmpty);
    const text = view.state.sliceDoc(from, to);
    const out = fn(text);
    if (out === text) return true;
    view.dispatch({ changes: { from, to, insert: out }, selection: EditorSelection.range(from, from + out.length), userEvent: "input", scrollIntoView: true });
    return true;
  };
}

/** Changes each selection's text — or, where nothing is selected, the word at the caret. */
function onSelections(fn: (text: string) => string): Command {
  return (view) => {
    const { state } = view;
    const changes = state.changeByRange((range) => {
      const span = range.empty ? state.wordAt(range.head) : range;
      if (!span) return { range };
      const text = state.sliceDoc(span.from, span.to);
      const out = fn(text);
      return { changes: { from: span.from, to: span.to, insert: out }, range: EditorSelection.range(span.from, span.from + out.length) };
    });
    view.dispatch(state.update(changes, { userEvent: "input", scrollIntoView: true }));
    return true;
  };
}

/* ------------------------------------------------------------------ *
 * Lines and text
 * ------------------------------------------------------------------ */

/** Ctrl ⇧ Enter: a new line above, indented like this one. */
const insertLineBefore: Command = (view) => {
  const { state } = view;
  const changes = state.changeByRange((range) => {
    const line = state.doc.lineAt(range.head);
    const indent = /^\s*/.exec(line.text)![0];
    return { changes: { from: line.from, insert: `${indent}\n` }, range: EditorSelection.cursor(line.from + indent.length) };
  });
  view.dispatch(state.update(changes, { userEvent: "input", scrollIntoView: true }));
  return true;
};

/** Ctrl J: the next line joined onto this one (or the selected lines into one), with one space. */
const joinTheLines: Command = (view) => {
  const { state } = view;
  const { doc } = state;
  // The lines each selection joins; those that share a line are joined together, once.
  const runs: { from: number; to: number }[] = [];
  for (const range of state.selection.ranges) {
    const from = doc.lineAt(range.from).number;
    const last = doc.lineAt(range.to).number;
    const to = Math.min(doc.lines, Math.max(last, from + 1));
    const before = runs.at(-1);
    if (before && from <= before.to) before.to = Math.max(before.to, to);
    else runs.push({ from, to });
  }
  const changes = runs.map((run) => {
    const first = doc.line(run.from);
    // Sublime keeps the first line's indentation and joins the rest with one space.
    const joined = /^\s*/.exec(first.text)![0] + joinLines(state.sliceDoc(first.from, doc.line(run.to).to));
    return { from: first.from, to: doc.line(run.to).to, insert: joined, caret: first.text.trimEnd().length };
  });
  let shift = 0;
  const carets = changes.map((change) => {
    const caret = EditorSelection.cursor(change.from + shift + change.caret);
    shift += change.insert.length - (change.to - change.from);
    return caret;
  });
  view.dispatch({ changes, selection: EditorSelection.create(carets, carets.length - 1), userEvent: "input", scrollIntoView: true });
  return true;
};

/** Ctrl ⇧ V: pastes, then re-indents what came in to fit where it went. */
const pasteAndIndent: Command = (view) => {
  void uiApi.readClipboard().then((text) => {
    if (!text) return;
    const from = view.state.selection.main.from;
    view.dispatch(view.state.replaceSelection(text));
    view.dispatch({ selection: EditorSelection.range(from, from + text.length) });
    indentSelection(view);
    view.dispatch({ selection: EditorSelection.cursor(view.state.selection.main.to) });
    view.focus();
  });
  return true;
};

/** Copy as HTML: the selection (or the whole block), coloured as it shows, as HTML. */
const copyAsHtml: Command = (view) => {
  const range = view.state.selection.main;
  const text = range.empty ? view.state.doc.toString() : view.state.sliceDoc(range.from, range.to);
  const language = view.dom.closest<HTMLElement>("[data-block]")?.querySelector<HTMLInputElement>(".code__lang")?.value ?? "";
  void uiApi.copy(`<pre><code${language ? ` class="language-${language}"` : ""}>${highlightCodeHtml(text, language)}</code></pre>`).then((ok) => {
    if (ok) uiApi.toast("Copied as HTML", "ok");
  });
  return true;
};

/* ------------------------------------------------------------------ *
 * The mark
 * ------------------------------------------------------------------ */

const setMarkEffect = StateEffect.define<number | null>();

/** Where the mark is, moved along by edits; null when there is none. */
const markField = StateField.define<number | null>({
  create: () => null,
  update(mark, tr) {
    for (const effect of tr.effects) if (effect.is(setMarkEffect)) return effect.value;
    return mark === null ? null : tr.changes.mapPos(mark);
  },
});

/** What Delete to Mark took, for Yank. */
let yankBuffer = "";

const markOf = (view: EditorView) => view.state.field(markField, false) ?? null;

const setMark: Command = (view) => {
  view.dispatch({ effects: setMarkEffect.of(view.state.selection.main.head) });
  uiApi.toast("Mark set", "info");
  return true;
};

const selectToMark: Command = (view) => {
  const mark = markOf(view);
  if (mark === null) return false;
  view.dispatch({ selection: EditorSelection.range(mark, view.state.selection.main.head), scrollIntoView: true });
  return true;
};

const deleteToMark: Command = (view) => {
  const mark = markOf(view);
  if (mark === null) return false;
  const head = view.state.selection.main.head;
  const from = Math.min(mark, head);
  const to = Math.max(mark, head);
  yankBuffer = view.state.sliceDoc(from, to);
  view.dispatch({ changes: { from, to }, selection: EditorSelection.cursor(from), userEvent: "delete" });
  return true;
};

const swapWithMark: Command = (view) => {
  const mark = markOf(view);
  if (mark === null) return false;
  const head = view.state.selection.main.head;
  view.dispatch({ selection: EditorSelection.cursor(mark), effects: setMarkEffect.of(head), scrollIntoView: true });
  return true;
};

const clearMark: Command = (view) => {
  view.dispatch({ effects: setMarkEffect.of(null) });
  return true;
};

const yank: Command = (view) => {
  if (!yankBuffer) return false;
  view.dispatch(view.state.replaceSelection(yankBuffer));
  return true;
};

/* ------------------------------------------------------------------ *
 * Tags
 * ------------------------------------------------------------------ */

/** Alt .: closes the innermost tag still open before the caret. */
const closeTag: Command = (view) => {
  const head = view.state.selection.main.head;
  const name = tagToClose(view.state.doc.toString(), head);
  if (!name) return false;
  view.dispatch(view.state.replaceSelection(`</${name}>`));
  return true;
};

/** Ctrl ⇧ A: the selection grows to the contents of the tag around it, then the whole tag. */
const expandSelectionToTag: Command = (view) => {
  const range = view.state.selection.main;
  const grown = expandToTag(view.state.doc.toString(), range.from, range.to);
  if (!grown) return false;
  view.dispatch({ selection: EditorSelection.range(grown.from, grown.to), scrollIntoView: true });
  return true;
};

/** Alt ⇧ W: asks for a tag (p, div class="x"…) and puts the selection inside it. */
const wrapWithTag: Command = (view) => {
  void uiApi.prompt({ title: "Wrap the selection with a tag", label: "Tag", value: "p", ok: "Wrap" }).then((answer) => {
    const open = (answer ?? "").trim().replace(/^<|>$/g, "");
    if (!open) return;
    const name = open.split(/\s/)[0]!;
    const { state } = view;
    const changes = state.changeByRange((range) => {
      const inner = state.sliceDoc(range.from, range.to);
      const insert = `<${open}>${inner}</${name}>`;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.range(range.from + open.length + 2, range.from + open.length + 2 + inner.length),
      };
    });
    view.dispatch(state.update(changes, { userEvent: "input" }));
    view.focus();
  });
  return true;
};

/* ------------------------------------------------------------------ *
 * Folding and wrapping
 * ------------------------------------------------------------------ */

/** Ctrl K, Ctrl 1…5: folds every block at that depth of indentation (1 the outermost). */
export function foldLevel(level: number): Command {
  return (view) => {
    unfoldAll(view);
    const { state } = view;
    const unit = getIndentUnit(state);
    const effects: StateEffect<unknown>[] = [];
    for (let n = 1; n <= state.doc.lines; n++) {
      const line = state.doc.line(n);
      const range = foldable(state, line.from, line.to);
      if (!range) continue;
      const depth = Math.floor(countColumn(/^\s*/.exec(line.text)![0], state.tabSize) / unit) + 1;
      if (depth === level) effects.push(foldEffect.of(range));
    }
    if (effects.length) view.dispatch({ effects });
    return true;
  };
}

/** Alt Q (80) and Wrap at 70, 78, 80, 100, 120: fills the paragraphs the selection touches. */
export function wrapAt(width: number): Command {
  return (view) => {
    const { state } = view;
    let { from, to } = lineSpan(state, false);
    // With only a caret, the paragraph around it: the lines up to blank ones.
    if (state.selection.ranges.every((range) => range.empty)) {
      let first = state.doc.lineAt(from);
      let last = state.doc.lineAt(to);
      while (first.number > 1 && state.doc.line(first.number - 1).text.trim()) first = state.doc.line(first.number - 1);
      while (last.number < state.doc.lines && state.doc.line(last.number + 1).text.trim()) last = state.doc.line(last.number + 1);
      from = first.from;
      to = last.to;
    }
    const text = state.sliceDoc(from, to);
    const out = wrapText(text, width);
    if (out !== text) view.dispatch({ changes: { from, to, insert: out }, userEvent: "input" });
    return true;
  };
}

/* ------------------------------------------------------------------ *
 * Permuting selections
 * ------------------------------------------------------------------ */

function permuteSelections(how: Permutation): Command {
  return (view) => {
    const ranges = view.state.selection.ranges.filter((range) => !range.empty);
    if (ranges.length < 2) return false;
    const texts = ranges.map((range) => view.state.sliceDoc(range.from, range.to));
    const out = permute(texts, how);
    view.dispatch({ changes: ranges.map((range, i) => ({ from: range.from, to: range.to, insert: out[i]! })), userEvent: "input" });
    return true;
  };
}

/* ------------------------------------------------------------------ *
 * The list
 * ------------------------------------------------------------------ */

export type EditGroup =
  | "undo"
  | "clipboard"
  | "line"
  | "comment"
  | "text"
  | "tag"
  | "mark"
  | "fold"
  | "case"
  | "wrap"
  | "complete"
  | "sort"
  | "permute-lines"
  | "permute-selections";

export interface SublimeCommand {
  id: string;
  label: string;
  group: EditGroup;
  /** Sublime's key, as keymap.ts writes keys; two strokes separated by a space. */
  keys?: string;
  run: Command;
  /** The same change for ordinary text (a paragraph, a list): absent where it only makes sense in code. */
  text?: (text: string) => string;
}

const caseCommands: [string, string, (text: string) => string, string?][] = [
  ["title", "Title Case", titleCase],
  ["upper", "Upper Case", upperCase, "Mod+K Mod+U"],
  ["lower", "Lower Case", lowerCase, "Mod+K Mod+L"],
  ["swap", "Swap Case", swapCase],
  ["lower-camel", "lowerCamelCase", camelCase],
  ["upper-camel", "UpperCamelCase", pascalCase],
  ["snake", "snake_case", snakeCase],
  ["kebab", "kebab-case", kebabCase],
];

export const SUBLIME_EDIT: readonly SublimeCommand[] = [
  { id: "soft-undo", label: "Soft Undo", group: "undo", keys: "Mod+U", run: undoSelection },
  { id: "soft-redo", label: "Soft Redo", group: "undo", keys: "Mod+Shift+U", run: redoSelection },

  { id: "copy-html", label: "Copy as HTML", group: "clipboard", run: copyAsHtml },
  { id: "paste-indent", label: "Paste and Indent", group: "clipboard", keys: "Mod+Shift+V", run: pasteAndIndent },

  { id: "indent", label: "Indent", group: "line", keys: "Mod+]", run: indentMore },
  { id: "unindent", label: "Unindent", group: "line", keys: "Mod+[", run: indentLess },
  { id: "reindent", label: "Reindent", group: "line", run: indentSelection },
  { id: "swap-up", label: "Swap Line Up", group: "line", keys: "Mod+Shift+ArrowUp", run: moveLineUp },
  { id: "swap-down", label: "Swap Line Down", group: "line", keys: "Mod+Shift+ArrowDown", run: moveLineDown },
  { id: "duplicate-line", label: "Duplicate Line", group: "line", keys: "Mod+Shift+D", run: copyLineDown },
  { id: "delete-line", label: "Delete Line", group: "line", keys: "Mod+Shift+K", run: deleteLine },
  { id: "join", label: "Join Lines", group: "line", keys: "Mod+J", run: joinTheLines },

  { id: "comment", label: "Toggle Comment", group: "comment", keys: "Mod+/", run: toggleComment },
  { id: "block-comment", label: "Toggle Block Comment", group: "comment", keys: "Mod+Shift+/", run: toggleBlockComment },

  { id: "line-before", label: "Insert Line Before", group: "text", keys: "Mod+Shift+Enter", run: insertLineBefore },
  { id: "line-after", label: "Insert Line After", group: "text", keys: "Mod+Enter", run: insertBlankLine },
  { id: "word-forward", label: "Delete Word Forward", group: "text", keys: "Mod+Delete", run: deleteGroupForward },
  { id: "word-backward", label: "Delete Word Backward", group: "text", keys: "Mod+Backspace", run: deleteGroupBackward },
  { id: "text-delete-line", label: "Delete Line", group: "text", keys: "Mod+Shift+K", run: deleteLine },
  { id: "delete-to-end", label: "Delete to End", group: "text", keys: "Mod+K Mod+K", run: deleteToLineEnd },
  { id: "delete-to-start", label: "Delete to Beginning", group: "text", keys: "Mod+K Mod+Backspace", run: deleteLineBoundaryBackward },
  { id: "transpose", label: "Transpose", group: "text", keys: "Mod+T", run: transposeChars },

  { id: "close-tag", label: "Close Tag", group: "tag", keys: "Alt+.", run: closeTag },
  { id: "expand-tag", label: "Expand Selection to Tag", group: "tag", keys: "Mod+Shift+A", run: expandSelectionToTag },
  { id: "wrap-tag", label: "Wrap Selection With Tag", group: "tag", keys: "Alt+Shift+W", run: wrapWithTag },

  { id: "set-mark", label: "Set Mark", group: "mark", keys: "Mod+K Mod+Space", run: setMark },
  { id: "select-mark", label: "Select to Mark", group: "mark", keys: "Mod+K Mod+A", run: selectToMark },
  { id: "delete-mark", label: "Delete to Mark", group: "mark", keys: "Mod+K Mod+W", run: deleteToMark },
  { id: "swap-mark", label: "Swap with Mark", group: "mark", keys: "Mod+K Mod+X", run: swapWithMark },
  { id: "clear-mark", label: "Clear Mark", group: "mark", keys: "Mod+K Mod+G", run: clearMark },
  { id: "yank", label: "Yank", group: "mark", keys: "Mod+K Mod+Y", run: yank },

  { id: "fold", label: "Fold", group: "fold", keys: "Mod+Shift+[", run: foldCode },
  { id: "unfold", label: "Unfold", group: "fold", keys: "Mod+Shift+]", run: unfoldCode },
  { id: "unfold-all", label: "Unfold All", group: "fold", keys: "Mod+K Mod+J", run: unfoldAll },
  { id: "fold-all", label: "Fold All", group: "fold", run: foldAll },
  ...[1, 2, 3, 4, 5].map((level) => ({ id: `fold-${level}`, label: `Fold Level ${level}`, group: "fold" as const, keys: `Mod+K Mod+${level}`, run: foldLevel(level) })),

  ...caseCommands.map(([id, label, fn, keys]) => ({ id: `case-${id}`, label, group: "case" as const, keys, run: onSelections(fn), text: fn })),

  { id: "wrap-ruler", label: "Wrap Paragraph at Ruler", group: "wrap", keys: "Alt+Q", run: wrapAt(80), text: (text) => wrapText(text, 80) },
  ...[70, 78, 80, 100, 120].map((width) => ({ id: `wrap-${width}`, label: `Wrap paragraph at ${width} characters`, group: "wrap" as const, run: wrapAt(width), text: (text: string) => wrapText(text, width) })),

  { id: "completions", label: "Show Completions", group: "complete", keys: "Mod+Space", run: startCompletion },

  { id: "sort", label: "Sort Lines", group: "sort", keys: "F9", run: onLines((text) => sortLines(text)), text: (text) => sortLines(text) },
  { id: "sort-case", label: "Sort Lines (Case Sensitive)", group: "sort", keys: "Mod+F9", run: onLines((text) => sortLines(text, { caseSensitive: true })), text: (text) => sortLines(text, { caseSensitive: true }) },

  { id: "lines-reverse", label: "Reverse", group: "permute-lines", run: onLines(reverseLines), text: reverseLines },
  { id: "lines-unique", label: "Unique", group: "permute-lines", run: onLines((text) => uniqueLines(text)), text: (text) => uniqueLines(text) },
  { id: "lines-shuffle", label: "Shuffle", group: "permute-lines", run: onLines((text) => shuffleLines(text)), text: (text) => shuffleLines(text) },

  { id: "sel-sort", label: "Sort", group: "permute-selections", run: permuteSelections("sort") },
  { id: "sel-sort-case", label: "Sort (Case Sensitive)", group: "permute-selections", run: permuteSelections("sort-case") },
  { id: "sel-reverse", label: "Reverse", group: "permute-selections", run: permuteSelections("reverse") },
  { id: "sel-unique", label: "Unique", group: "permute-selections", run: permuteSelections("unique") },
  { id: "sel-shuffle", label: "Shuffle", group: "permute-selections", run: permuteSelections("shuffle") },
];

/** "Mod+K Mod+U" as CodeMirror writes a key ("Mod-k Mod-u"). */
export function codeMirrorKeys(keys: string): string {
  return keys
    .split(" ")
    .map((stroke) => {
      const parts = stroke.split("+");
      // "Alt+." ends in the key itself; a trailing "+" would be the plus key.
      const key = parts.pop() || "+";
      return [...parts, key.length === 1 ? key.toLowerCase() : key].join("-");
    })
    .join(" ");
}

/** Keys the code editor's Selection menu (CODE_COMMANDS) binds already. */
const ALREADY = new Set(["Mod+]", "Mod+[", "Mod+Shift+ArrowUp", "Mod+Shift+ArrowDown", "Mod+Shift+D", "Mod+Shift+K", "Mod+/"]);

/** What a code editor needs for these: the mark, folding, completion, and the keys. */
export function sublimeEditExtensions(): Extension[] {
  const seen = new Set<string>();
  const bindings: KeyBinding[] = [];
  for (const command of SUBLIME_EDIT) {
    if (!command.keys || ALREADY.has(command.keys) || seen.has(command.keys)) continue;
    seen.add(command.keys);
    bindings.push({ key: codeMirrorKeys(command.keys), run: command.run, preventDefault: true });
  }
  return [
    markField,
    codeFolding(),
    foldGutter(),
    autocompletion({ override: [completeAnyWord], activateOnTyping: false }),
    keymap.of(bindings),
  ];
}

/** The command with this id. */
export function sublimeCommand(id: string): SublimeCommand | undefined {
  return SUBLIME_EDIT.find((command) => command.id === id);
}
