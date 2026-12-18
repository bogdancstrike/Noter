import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  addCursorAbove,
  addCursorBelow,
  copyLineDown,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  moveLineDown,
  moveLineUp,
  selectLine,
  simplifySelection,
  toggleComment,
} from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type SelectionRange, type StateCommand } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type Command,
  type KeyBinding,
} from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { codeTokenCss } from "../shared/codehighlight";
import { languageNow, loadLanguage } from "./codelangs";
import type { MenuEntry } from "./dom";
import { formatShortcut } from "./keymap";
import { sublimeEditExtensions } from "./sublimecode";

/**
 * The code block's editor: CodeMirror 6 with a Sublime Text keymap.
 *
 * Highlighting uses `classHighlighter`, so tokens carry the same
 * `tok-*` classes the saved file's static highlighter writes, and one
 * palette (`codeTokenCss`) colours both.
 *
 * Undo: while the editor has focus, Ctrl Z / Ctrl Shift Z / Ctrl Y are
 * CodeMirror's own history, keystroke by keystroke. The app's
 * whole-document undo gets one snapshot per visit — `onChange`'s first
 * call after a focus is the caller's cue to `begin()` — so after leaving
 * the block a single Ctrl Z takes back everything typed in it.
 */

export interface CodeEditorOptions {
  text: string;
  /** Anything `languageFor` understands: "python", "sh", "Dockerfile". */
  language: string;
  /** Every change to the text. `first` is true for the first change since focus. */
  onChange?: (text: string, first: boolean) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Sees a keydown before CodeMirror does; return true to take it. */
  onKey?: (event: KeyboardEvent) => boolean | void;
}

/** The code editor that last had the focus: the Edit menu acts on it while it is still on the page. */
let lastFocused: EditorView | null = null;

/** The code editor the Edit menu should act on: the focused one, or the one focused last if the focus went to the menu. */
export function activeCodeView(): EditorView | null {
  const active = document.activeElement;
  const cm = active instanceof HTMLElement ? active.closest<HTMLElement>(".cm-editor") : null;
  if (cm) return EditorView.findFromDOM(cm);
  if (active instanceof HTMLElement && active !== document.body && !active.closest(".menu, [role=menu], .menubar")) return null;
  return lastFocused?.dom.isConnected ? lastFocused : null;
}

export interface CodeEditor {
  readonly view: EditorView;
  /** The Selection menu: `CODE_COMMANDS`, each run on this editor, with its key. */
  commandEntries(): MenuEntry[];
  setLanguage(language: string): Promise<void>;
  setText(text: string): void;
  focus(): void;
  destroy(): void;
}

/* ------------------------------------------------------------------ *
 * Sublime commands CodeMirror lacks
 * ------------------------------------------------------------------ */

/** Alt F3: every occurrence of the selection (or the word at the caret). */
const selectAllOccurrences: Command = (view) => {
  const { state } = view;
  let main = state.selection.main;
  if (main.empty) {
    const word = state.wordAt(main.head);
    if (!word) return false;
    main = EditorSelection.range(word.from, word.to);
  }
  if (state.selection.ranges.length > 1 || main !== state.selection.main) {
    view.dispatch({ selection: EditorSelection.create([main]) });
  }
  return selectSelectionMatches(view);
};

/** Ctrl Shift L: one caret at the end of every line a selection covers. */
const splitSelectionIntoLines: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.every((r) => r.empty)) return false;
  const ranges: SelectionRange[] = [];
  for (const range of state.selection.ranges) {
    if (range.empty) {
      ranges.push(range);
      continue;
    }
    const first = state.doc.lineAt(range.from).number;
    let last = state.doc.lineAt(range.to).number;
    // A selection ending at the very start of a line does not cover it.
    if (last > first && state.doc.line(last).from === range.to) last--;
    for (let n = first; n <= last; n++) {
      ranges.push(EditorSelection.cursor(Math.min(state.doc.line(n).to, range.to)));
    }
  }
  dispatch(state.update({ selection: EditorSelection.create(ranges), scrollIntoView: true, userEvent: "select" }));
  return true;
};

/** Tab: indent a selection, or insert one indent unit at every caret. */
const tabKey: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore({ state, dispatch });
  dispatch(state.update(state.replaceSelection(state.facet(indentUnit)), { scrollIntoView: true, userEvent: "input" }));
  return true;
};

/**
 * The Sublime keys, named: the keymap below is made from this list, and
 * so is the code block's Selection menu (the button in its head), so
 * every one of them can be had with the mouse too. Keys are written as
 * keymap.ts writes them ("Mod+Shift+L").
 */
export const CODE_COMMANDS: readonly { label: string; keys: string; run: Command | StateCommand; group: "select" | "lines" }[] = [
  { label: "Select the next occurrence", keys: "Mod+D", run: selectNextOccurrence, group: "select" },
  { label: "Select every occurrence", keys: "Alt+F3", run: selectAllOccurrences, group: "select" },
  { label: "A caret on every selected line", keys: "Mod+Shift+L", run: splitSelectionIntoLines, group: "select" },
  { label: "Add a caret above", keys: "Mod+Alt+ArrowUp", run: addCursorAbove, group: "select" },
  { label: "Add a caret below", keys: "Mod+Alt+ArrowDown", run: addCursorBelow, group: "select" },
  { label: "Select the line", keys: "Mod+L", run: selectLine, group: "select" },
  { label: "Comment or uncomment", keys: "Mod+/", run: toggleComment, group: "lines" },
  { label: "Move the line up", keys: "Mod+Shift+ArrowUp", run: moveLineUp, group: "lines" },
  { label: "Move the line down", keys: "Mod+Shift+ArrowDown", run: moveLineDown, group: "lines" },
  { label: "Copy the line down", keys: "Mod+Shift+D", run: copyLineDown, group: "lines" },
  { label: "Delete the line", keys: "Mod+Shift+K", run: deleteLine, group: "lines" },
  { label: "Indent", keys: "Mod+]", run: indentMore, group: "lines" },
  { label: "Outdent", keys: "Mod+[", run: indentLess, group: "lines" },
];

/** "Mod+Shift+L" as CodeMirror writes it: "Mod-Shift-l". */
export function codeMirrorKey(accelerator: string): string {
  const parts = accelerator.split("+");
  const key = parts.pop()!;
  return [...parts, key.length === 1 ? key.toLowerCase() : key].join("-");
}

/** Ahead of CodeMirror's defaults, so these win where both bind a key. */
const sublimeKeymap: KeyBinding[] = [
  ...CODE_COMMANDS.map((command) => ({ key: codeMirrorKey(command.keys), run: command.run as Command, preventDefault: true })),
  { key: "Escape", run: simplifySelection },
  { key: "Tab", run: tabKey, preventDefault: true },
  { key: "Shift-Tab", run: indentLess, preventDefault: true },
];

/**
 * App-wide shortcuts that still reach the window from inside a code
 * block when CodeMirror does not use them: file commands, tabs, the
 * command palette, find. Everything else stops at the editor, so Ctrl D
 * here never duplicates the block and Ctrl B never runs a rich-text
 * command over CodeMirror's DOM.
 */
const PASS_THROUGH = new Set(["s", "n", "o", "w", "q", "p", "f", "g", ",", "tab"]);

function leaksToApp(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return false;
  if (event.key === "Escape" || /^F\d{1,2}$/.test(event.key)) return true;
  if (!(event.ctrlKey || event.metaKey)) return false;
  return PASS_THROUGH.has(event.key.toLowerCase());
}

/* ------------------------------------------------------------------ *
 * Look
 * ------------------------------------------------------------------ */

const theme = EditorView.theme(
  {
    "&": { color: "#e2e8f0", backgroundColor: "transparent", fontSize: "13px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.55" },
    ".cm-content": { caretColor: "#f8fafc", padding: "6px 0 14px" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#f8fafc", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: "#334a6b" },
    ".cm-gutters": { backgroundColor: "transparent", color: "#7c8aa0", border: "none" }, // 5:1 on the block's #0f172a
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px", minWidth: "28px" },
    ".cm-activeLine": { backgroundColor: "rgba(255, 255, 255, 0.035)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#94a3b8" },
    ".cm-selectionMatch": { backgroundColor: "rgba(250, 204, 21, 0.16)" },
    "&.cm-focused .cm-matchingBracket": { backgroundColor: "rgba(148, 163, 184, 0.28)", outline: "none" },
    "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "rgba(244, 63, 94, 0.3)" },
  },
  { dark: true },
);

let tokenCssInstalled = false;
function installTokenCss(): void {
  if (tokenCssInstalled) return;
  tokenCssInstalled = true;
  const style = document.createElement("style");
  style.id = "code-tokens";
  style.textContent = codeTokenCss(".cm-editor");
  document.head.appendChild(style);
}

/* ------------------------------------------------------------------ *
 * Mounting
 * ------------------------------------------------------------------ */

/**
 * Live editors. The sheet is rebuilt wholesale on structural changes
 * with no teardown hook, so editors whose DOM has left the page are
 * destroyed on the next mount (CodeMirror keeps document-level
 * listeners that would otherwise leak).
 */
const live = new Set<EditorView>();
/** When each live editor was made, and whether it has been on the page yet. */
const born = new WeakMap<EditorView, number>();
const shown = new WeakSet<EditorView>();

/**
 * The sheet is built off the page and attached when it is whole, so an
 * editor mounted moments ago is not connected yet: only one that was on
 * the page and has left it (or was built and never attached, after a
 * while) is gone. Destroying the not-yet-attached ones emptied every
 * code block but the last on a page with two or more.
 */
function sweep(): void {
  const now = Date.now();
  for (const view of live) {
    if (view.dom.isConnected) {
      shown.add(view);
      continue;
    }
    if (shown.has(view) || now - (born.get(view) ?? now) > 10_000) {
      live.delete(view);
      view.destroy();
    }
  }
}

export function mountCodeEditor(host: HTMLElement, options: CodeEditorOptions): CodeEditor {
  installTokenCss();
  sweep();
  const language = new Compartment();
  let first = true;
  let requested = options.language;

  const view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        EditorState.tabSize.of(4),
        indentUnit.of("    "),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        rectangularSelection(), // Alt drag
        crosshairCursor(), // the crosshair while Alt is down
        highlightActiveLine(),
        highlightSelectionMatches(),
        syntaxHighlighting(classHighlighter),
        language.of(languageNow(options.language) ?? []),
        EditorView.contentAttributes.of({ spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
        theme,
        EditorView.domEventHandlers({
          keydown: (event) => options.onKey?.(event) === true,
          focus: () => {
            lastFocused = view;
            first = true;
            options.onFocus?.();
          },
          blur: () => {
            options.onBlur?.();
          },
        }),
        ...sublimeEditExtensions(),
        keymap.of([...sublimeKeymap, ...closeBracketsKeymap, ...historyKeymap, ...defaultKeymap]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const wasFirst = first;
          first = false;
          options.onChange?.(update.state.doc.toString(), wasFirst);
        }),
      ],
    }),
  });
  live.add(view);
  born.set(view, Date.now());
  if (view.dom.isConnected) shown.add(view);

  // CodeMirror's keymap runs on the content element; by the time the
  // event bubbles to the editor's root it is settled whether it was used.
  const stopLeaks = (event: KeyboardEvent) => {
    if (!leaksToApp(event)) event.stopPropagation();
  };
  view.dom.addEventListener("keydown", stopLeaks);
  // The sheet's own paste and copy handlers are for rich text and blocks.
  for (const type of ["paste", "copy", "cut"] as const) {
    view.dom.addEventListener(type, (event) => event.stopPropagation());
  }

  const setLanguage = async (name: string) => {
    requested = name;
    const support = await loadLanguage(name);
    if (requested !== name || !live.has(view)) return;
    view.dispatch({ effects: language.reconfigure(support ?? []) });
  };
  // Built-ins are ready at once; a plugin language may still be loading.
  if (!languageNow(options.language)) void setLanguage(options.language);

  return {
    view,
    commandEntries() {
      const entry = (command: (typeof CODE_COMMANDS)[number]): MenuEntry => ({
        label: command.label,
        shortcut: formatShortcut(command.keys),
        run: () => {
          (command.run as Command)(view);
          view.focus();
        },
      });
      return [
        { group: "Selection" },
        ...CODE_COMMANDS.filter((command) => command.group === "select").map(entry),
        { group: "Lines" },
        ...CODE_COMMANDS.filter((command) => command.group === "lines").map(entry),
      ];
    },
    setLanguage,
    setText(text: string) {
      if (text === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    },
    focus() {
      view.focus();
    },
    destroy() {
      live.delete(view);
      view.destroy();
    },
  };
}
