/**
 * The code block's CodeMirror editor (codeeditor.ts): mounted on its
 * own for the editor's behaviour, and as the app's code block for the
 * Selection menu and language picker.
 */
import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { EditorSelection } from "@codemirror/state";
import { $, $$, boot, byText, click, settle, type as typeIn, until } from "../../test/app";
import { code, newPage } from "../shared/document";
import { registerLanguage } from "./codelangs";
import { CODE_COMMANDS, codeMirrorKey, mountCodeEditor, type CodeEditor, type CodeEditorOptions } from "./codeeditor";
import { currentPage, pages } from "./state";

beforeAll(boot);

const mounted: { editor: CodeEditor; host: HTMLElement }[] = [];

function mount(options: Partial<CodeEditorOptions> = {}): { editor: CodeEditor; host: HTMLElement } {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = mountCodeEditor(host, { text: "", language: "", ...options });
  const entry = { editor, host };
  mounted.push(entry);
  return entry;
}

afterEach(() => {
  for (const { editor, host } of mounted.splice(0)) {
    if (host.isConnected) {
      editor.destroy();
      host.remove();
    }
  }
});

const text = (editor: CodeEditor) => editor.view.state.doc.toString();
const select = (editor: CodeEditor, ...ranges: [number, number?][]) =>
  editor.view.dispatch({ selection: EditorSelection.create(ranges.map(([a, b]) => EditorSelection.range(a, b ?? a))) });
const carets = (editor: CodeEditor) => editor.view.state.selection.ranges.map((range) => [range.from, range.to]);
const run = (label: string, editor: CodeEditor) => CODE_COMMANDS.find((command) => command.label === label)!.run(editor.view as never);

function keydown(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe("mounting", () => {
  test("shows the text with line numbers, and installs the token colours once", () => {
    const { editor, host } = mount({ text: "print(1)\nprint(2)", language: "python" });
    expect(host.querySelector(".cm-editor")).not.toBeNull();
    expect(text(editor)).toBe("print(1)\nprint(2)");
    expect(host.querySelector(".cm-content")!.getAttribute("spellcheck")).toBe("false");
    mount();
    expect($$("style#code-tokens")).toHaveLength(1);
    expect($("style#code-tokens").textContent).toContain(".cm-editor");
  });

  test("an editor whose host has left the page is destroyed on the next mount", () => {
    const first = mount({ text: "a" });
    const destroy = mock(first.editor.view.destroy.bind(first.editor.view));
    first.editor.view.destroy = destroy;
    first.host.remove();
    mount();
    expect(destroy).toHaveBeenCalled();
  });

  test("an editor built off the page, not attached yet, survives the next mount", () => {
    // The sheet is built whole off the page: two code blocks mount in turn.
    const off = document.createElement("div");
    const editor = mountCodeEditor(off, { text: "kept", language: "" });
    mount();
    document.body.appendChild(off);
    expect(off.querySelector(".cm-content")?.textContent).toBe("kept");
    expect(editor.view.dom.isConnected).toBe(true);
    off.remove();
  });
});

describe("changes and focus", () => {
  test("onChange gets every change; `first` is true for the first since focus", () => {
    const onChange = mock((_text: string, _first: boolean) => {});
    const onFocus = mock(() => {});
    const onBlur = mock(() => {});
    const { editor } = mount({ text: "x", onChange, onFocus, onBlur });
    editor.view.dispatch({ changes: { from: 1, insert: "y" } });
    editor.view.dispatch({ changes: { from: 2, insert: "z" } });
    expect(onChange.mock.calls).toEqual([
      ["xy", true],
      ["xyz", false],
    ]);
    editor.view.contentDOM.dispatchEvent(new FocusEvent("focus"));
    expect(onFocus).toHaveBeenCalled();
    editor.view.dispatch({ changes: { from: 0, insert: "-" } });
    expect(onChange.mock.calls.at(-1)).toEqual(["-xyz", true]);
    editor.view.contentDOM.dispatchEvent(new FocusEvent("blur"));
    expect(onBlur).toHaveBeenCalled();
    // A selection alone is no change.
    select(editor, [1]);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  test("without callbacks the same events are harmless", () => {
    const { editor } = mount({ text: "x" });
    editor.view.contentDOM.dispatchEvent(new FocusEvent("focus"));
    editor.view.contentDOM.dispatchEvent(new FocusEvent("blur"));
    editor.view.dispatch({ changes: { from: 0, insert: "a" } });
    keydown(editor.view.contentDOM, "q");
    expect(text(editor)).toBe("ax");
  });

  test("setText replaces the text, and does nothing when it is the same", () => {
    const onChange = mock(() => {});
    const { editor } = mount({ text: "one", onChange });
    editor.setText("one");
    expect(onChange).not.toHaveBeenCalled();
    editor.setText("two");
    expect(text(editor)).toBe("two");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test("focus() focuses the editor", () => {
    const { editor } = mount({ text: "one" });
    const focus = mock(() => {});
    editor.view.focus = focus;
    editor.focus();
    expect(focus).toHaveBeenCalled();
  });
});

describe("keys", () => {
  test("onKey sees a key first and may take it", () => {
    const onKey = mock((event: KeyboardEvent) => event.key === "Tab");
    const { editor } = mount({ text: "x", onKey });
    keydown(editor.view.contentDOM, "Tab");
    expect(onKey).toHaveBeenCalled();
    expect(text(editor)).toBe("x");
  });

  test("Tab inserts an indent at the caret, or indents a selection; Shift Tab outdents", () => {
    const { editor } = mount({ text: "a\nb" });
    select(editor, [0]);
    keydown(editor.view.contentDOM, "Tab");
    expect(text(editor)).toBe("    a\nb");
    select(editor, [0, 7]);
    keydown(editor.view.contentDOM, "Tab");
    expect(text(editor)).toBe("        a\n    b");
    keydown(editor.view.contentDOM, "Tab", { shiftKey: true });
    expect(text(editor)).toBe("    a\nb");
  });

  test("only file, tab, palette and find shortcuts (and Escape, F keys) reach the app", () => {
    const { editor } = mount({ text: "x" });
    const seen: string[] = [];
    const listen = (event: Event) => seen.push((event as KeyboardEvent).key);
    document.addEventListener("keydown", listen);
    try {
      keydown(editor.view.dom, "b", { ctrlKey: true });
      keydown(editor.view.dom, "d");
      keydown(editor.view.dom, "s", { ctrlKey: true });
      keydown(editor.view.dom, "P", { metaKey: true });
      keydown(editor.view.dom, "F5");
      keydown(editor.view.dom, "Escape");
      const used = new KeyboardEvent("keydown", { key: "F6", bubbles: true, cancelable: true });
      used.preventDefault();
      editor.view.dom.dispatchEvent(used);
    } finally {
      document.removeEventListener("keydown", listen);
    }
    expect(seen).toEqual(["s", "P", "F5", "Escape"]);
  });

  test("paste, copy and cut stay in the editor", () => {
    const { editor } = mount({ text: "x" });
    const seen: string[] = [];
    const listen = (event: Event) => seen.push(event.type);
    for (const type of ["paste", "copy", "cut"]) document.addEventListener(type, listen);
    try {
      for (const type of ["paste", "copy", "cut"]) editor.view.dom.dispatchEvent(new Event(type, { bubbles: true }));
    } finally {
      for (const type of ["paste", "copy", "cut"]) document.removeEventListener(type, listen);
    }
    expect(seen).toEqual([]);
  });

  test("codeMirrorKey writes keymap.ts accelerators the CodeMirror way", () => {
    expect(codeMirrorKey("Mod+Shift+L")).toBe("Mod-Shift-l");
    expect(codeMirrorKey("Mod+Alt+ArrowUp")).toBe("Mod-Alt-ArrowUp");
    expect(codeMirrorKey("Alt+F3")).toBe("Alt-F3");
  });
});

describe("Sublime commands", () => {
  test("Select every occurrence: of the word at the caret, or of the selection", () => {
    const { editor } = mount({ text: "cat dog cat bird cat" });
    select(editor, [1]);
    expect(run("Select every occurrence", editor)).toBe(true);
    expect(carets(editor)).toEqual([
      [0, 3],
      [8, 11],
      [17, 20],
    ]);
    // Several ranges: the main one decides.
    select(editor, [4, 7], [12, 16]);
    run("Select every occurrence", editor);
    expect(carets(editor)).toEqual([[4, 7]]);
    // No word at the caret.
    const blank = mount({ text: "   " }).editor;
    select(blank, [1]);
    expect(run("Select every occurrence", blank)).toBe(false);
  });

  test("A caret on every selected line: at each line's end, the last line only when covered", () => {
    const { editor } = mount({ text: "one\ntwo\nthree\nfour" });
    select(editor, [0]);
    expect(run("A caret on every selected line", editor)).toBe(false);
    // From "one" to the very start of "three": three is not covered.
    select(editor, [0, 8], [17]);
    expect(run("A caret on every selected line", editor)).toBe(true);
    expect(carets(editor)).toEqual([
      [3, 3],
      [7, 7],
      [17, 17],
    ]);
    // Ending inside a line: its caret is where the selection ends.
    select(editor, [0, 10]);
    run("A caret on every selected line", editor);
    expect(carets(editor)).toEqual([
      [3, 3],
      [7, 7],
      [10, 10],
    ]);
  });

  test("the rest are CodeMirror's own, bound to their keys", () => {
    const { editor } = mount({ text: "alpha\nbeta" });
    select(editor, [0]);
    run("Copy the line down", editor);
    expect(text(editor)).toBe("alpha\nalpha\nbeta");
    run("Delete the line", editor);
    expect(text(editor)).toBe("alpha\nbeta");
    expect(CODE_COMMANDS.map((command) => command.keys)).toContain("Mod+Shift+L");
  });

  test("commandEntries is the Selection menu: two groups, each entry with its key, run on the editor", () => {
    const { editor } = mount({ text: "x y x" });
    const focus = mock(() => {});
    editor.view.focus = focus;
    const entries = editor.commandEntries();
    expect(entries[0]).toEqual({ group: "Selection" });
    const lines = entries.findIndex((entry) => "group" in entry && entry.group === "Lines");
    expect(lines).toBe(CODE_COMMANDS.filter((command) => command.group === "select").length + 1);
    expect(entries).toHaveLength(CODE_COMMANDS.length + 2);
    const selectLine = entries.find((entry) => "label" in entry && entry.label === "Select the line") as { run: () => void; shortcut: string };
    expect(selectLine.shortcut).toMatch(/L$/);
    selectLine.run();
    expect(carets(editor)).toEqual([[0, 5]]);
    expect(focus).toHaveBeenCalled();
  });
});

describe("languages", () => {
  test("a language still loading is put in once it arrives; a later choice wins", async () => {
    let resolveSlow!: (value: never) => void;
    const offSlow = registerLanguage({ id: "slowlang", label: "Slow", load: () => new Promise((resolve) => (resolveSlow = resolve as (value: never) => void)) });
    const offFast = registerLanguage({ id: "fastlang", label: "Fast", load: async () => [] as never });
    try {
      const { editor } = mount({ text: "x", language: "slowlang" });
      const pending = editor.setLanguage("fastlang");
      await until(() => resolveSlow, 1000, "the slow grammar to be asked for");
      resolveSlow([] as never);
      await pending;
      await settle();
      expect(text(editor)).toBe("x");
      // Destroyed while loading: nothing is dispatched to it.
      const late = mount({ text: "y", language: "" });
      const loading = late.editor.setLanguage("fastlang");
      late.editor.destroy();
      await loading;
      await late.editor.setLanguage("python");
    } finally {
      offSlow();
      offFast();
    }
  });
});

describe("in the app's code block", () => {
  test("the Selection and lines menu runs its commands on the block, and the text is stored", async () => {
    const block = code("first line\nsecond line", "js");
    pages.insert([newPage("Code test", [block])]);
    await settle(1);
    const shell = $(`[data-block="${block.id}"]`);
    click($("button.code__tools", shell));
    const entry = await until(() => [...document.querySelectorAll<HTMLElement>(".menu button, [role=menuitem]")].find((el) => el.textContent?.includes("Delete the line")));
    expect(byText("Select the next occurrence", "*", entry.parentElement!.parentElement!)).toBeTruthy();
    click(entry);
    await settle();
    const stored = currentPage().blocks.find((entry) => entry.id === block.id);
    expect(stored && stored.kind === "code" && stored.text).toBe("second line");
  });

  test("the language picker switches the grammar and stores the language", async () => {
    const block = code("SELECT 1", "");
    pages.insert([newPage("Code language", [block])]);
    await settle(1);
    const shell = $(`[data-block="${block.id}"]`);
    const input = $("input.code__lang", shell) as HTMLInputElement;
    typeIn(input, "sql");
    await settle();
    const stored = currentPage().blocks.find((entry) => entry.id === block.id);
    expect(stored && stored.kind === "code" && stored.language).toBe("sql");
  });
});
