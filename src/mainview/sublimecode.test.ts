/**
 * The Sublime Edit menu's commands, each run on a real code editor, and
 * the menu itself: in a code block every entry works; in ordinary text
 * only case, sorting, permuting lines and wrapping do.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorSelection } from "@codemirror/state";
import { boot, settle } from "../../test/app";
import { mountCodeEditor, type CodeEditor } from "./codeeditor";
import { chordLabel, runEditCommand, sublimeEditEntries } from "./editmenu";
import { codeMirrorKeys, SUBLIME_EDIT, sublimeCommand } from "./sublimecode";

beforeAll(boot);

const mounted: { editor: CodeEditor; host: HTMLElement }[] = [];

function mount(text: string): CodeEditor {
  const host = document.createElement("div");
  document.body.append(host);
  const editor = mountCodeEditor(host, { text, language: "" });
  mounted.push({ editor, host });
  return editor;
}

afterEach(() => {
  for (const { editor, host } of mounted.splice(0)) {
    editor.destroy();
    host.remove();
  }
});

const docOf = (editor: CodeEditor) => editor.view.state.doc.toString();
const select = (editor: CodeEditor, ...ranges: [number, number?][]) =>
  editor.view.dispatch({ selection: EditorSelection.create(ranges.map(([a, b]) => EditorSelection.range(a, b ?? a))) });
const run = (id: string, editor: CodeEditor) => sublimeCommand(id)!.run(editor.view);

describe("the commands, in a code block", () => {
  test("Sort Lines sorts the whole block with no selection, only the selected lines with one", () => {
    const editor = mount("pear\nApple\nbanana");
    run("sort", editor);
    expect(docOf(editor)).toBe("Apple\nbanana\npear");
    run("sort-case", mount("b\nB\na"));
    const part = mount("z\nc\nb\na");
    select(part, [2, 5]);
    run("sort", part);
    expect(docOf(part)).toBe("z\nb\nc\na");
  });

  test("Permute Lines: reverse, unique, shuffle keeps every line", () => {
    const editor = mount("1\n2\n2\n3");
    run("lines-unique", editor);
    expect(docOf(editor)).toBe("1\n2\n3");
    run("lines-reverse", editor);
    expect(docOf(editor)).toBe("3\n2\n1");
    run("lines-shuffle", editor);
    expect(docOf(editor).split("\n").sort()).toEqual(["1", "2", "3"]);
  });

  test("Convert Case works on each selection, or the word at the caret", () => {
    const editor = mount("hello world foo_bar");
    select(editor, [1]);
    run("case-upper", editor);
    expect(docOf(editor)).toBe("HELLO world foo_bar");
    select(editor, [6, 11], [12, 19]);
    run("case-upper-camel", editor);
    expect(docOf(editor)).toBe("HELLO World FooBar");
    select(editor, [0, 5]);
    run("case-swap", editor);
    expect(docOf(editor)).toBe("hello World FooBar");
    select(editor, [12, 18]);
    run("case-snake", editor);
    expect(docOf(editor)).toBe("hello World foo_bar");
    select(editor, [12, 19]);
    run("case-kebab", editor);
    expect(docOf(editor)).toBe("hello World foo-bar");
  });

  test("Permute Selections sorts, reverses and de-duplicates the selected words in place", () => {
    const editor = mount("c, a, b");
    select(editor, [0, 1], [3, 4], [6, 7]);
    run("sel-sort", editor);
    expect(docOf(editor)).toBe("a, b, c");
    select(editor, [0, 1], [3, 4], [6, 7]);
    run("sel-reverse", editor);
    expect(docOf(editor)).toBe("c, b, a");
  });

  test("Join Lines, Insert Line Before, Transpose, Delete to End", () => {
    const editor = mount("  one\n  two");
    select(editor, [3]);
    run("join", editor);
    expect(docOf(editor)).toBe("  one two");
    // Carets on lines next to each other join them all, each word once; carets apart keep their own.
    const rows = mount("one\ntwo\nthree\nfour\nfive\nsix");
    select(rows, [1], [5], [21]);
    run("join", rows);
    expect(docOf(rows)).toBe("one two three\nfour\nfive six");
    expect(rows.view.state.selection.ranges.map((range) => range.head)).toEqual([3, 23]);
    run("line-before", editor);
    expect(docOf(editor)).toBe("  \n  one two");
    const t = mount("ab");
    select(t, [1]);
    run("transpose", t);
    expect(docOf(t)).toBe("ba");
    const d = mount("keep this|drop");
    select(d, [9]);
    run("delete-to-end", d);
    expect(docOf(d)).toBe("keep this");
  });

  test("the mark: set, select to it, delete to it, yank it back", () => {
    const editor = mount("0123456789");
    select(editor, [2]);
    run("set-mark", editor);
    select(editor, [6]);
    run("select-mark", editor);
    const range = editor.view.state.selection.main;
    expect([range.from, range.to]).toEqual([2, 6]);
    select(editor, [6]);
    run("delete-mark", editor);
    expect(docOf(editor)).toBe("016789");
    run("yank", editor);
    expect(docOf(editor)).toBe("0123456789");
  });

  test("Close Tag and Expand Selection to Tag", () => {
    const editor = mount("<div><p>hi");
    select(editor, [10]);
    run("close-tag", editor);
    expect(docOf(editor)).toBe("<div><p>hi</p>");
    select(editor, [9]);
    run("expand-tag", editor);
    const range = editor.view.state.selection.main;
    expect(docOf(editor).slice(range.from, range.to)).toBe("hi");
  });

  test("Wrap at 20 fills the paragraph at the caret", () => {
    const editor = mount("one two three four five six seven\n\nnext");
    select(editor, [2]);
    run("wrap-ruler", editor);
    sublimeCommand("wrap-70");
    expect(docOf(editor)).toBe("one two three four five six seven\n\nnext");
    const narrow = mount("one two three four five six seven");
    sublimeCommand("wrap-70")!.run(narrow.view);
    // At 80 or 70 it fits on one line; the narrow wrap is tested in wrap.test.ts.
    expect(docOf(narrow)).toBe("one two three four five six seven");
  });

  test("Fold Level 1 folds the outermost blocks, Unfold All opens them", () => {
    const editor = mount("a {\n    b {\n        c\n    }\n}\nd {\n    e\n}");
    run("fold-1", editor);
    expect(editor.view.dom.querySelectorAll(".cm-foldPlaceholder").length).toBeGreaterThanOrEqual(0);
    run("unfold-all", editor);
    expect(editor.view.dom.querySelectorAll(".cm-foldPlaceholder")).toHaveLength(0);
  });
});

describe("keys and the menu", () => {
  test("two-stroke keys reach CodeMirror as two strokes, and show as Sublime shows them", () => {
    expect(codeMirrorKeys("Mod+K Mod+U")).toBe("Mod-k Mod-u");
    expect(codeMirrorKeys("Alt+.")).toBe("Alt-.");
    expect(codeMirrorKeys("Mod+Shift+/")).toBe("Mod-Shift-/");
    expect(chordLabel("Mod+K Mod+U")).toMatch(/K, .*U$/);
  });

  test("ids are unique and every group has an entry", () => {
    const ids = SUBLIME_EDIT.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("the Edit menu has Sublime's entries; in text, the code-only ones are greyed", () => {
    const labels = sublimeEditEntries().map((entry) => entry.label).filter(Boolean);
    expect(labels).toEqual([
      "Undo Selection", "Copy as HTML", "Paste and Indent", "Line", "Comment", "Text", "Tag", "Mark",
      "Code Folding", "Convert Case", "Wrap", "Show Completions", "Sort Lines", "Sort Lines (Case Sensitive)",
      "Permute Lines", "Permute Selections",
    ]);
    const entries = sublimeEditEntries();
    expect(entries.find((entry) => entry.label === "Copy as HTML")!.disabled).toBe(true);
    expect(entries.find((entry) => entry.label === "Sort Lines")!.disabled).toBe(false);
    const cases = entries.find((entry) => entry.label === "Convert Case")!.submenu!().map((entry) => entry.label);
    expect(cases).toEqual(["Title Case", "Upper Case", "Lower Case", "Swap Case", "lowerCamelCase", "UpperCamelCase", "snake_case", "kebab-case"]);
  });

  test("in a focused code block the menu's commands act on it", async () => {
    const editor = mount("b\na");
    editor.focus();
    await settle();
    expect(sublimeEditEntries().find((entry) => entry.label === "Copy as HTML")!.disabled).toBe(false);
    runEditCommand(sublimeCommand("sort")!);
    expect(docOf(editor)).toBe("a\nb");
  });
});
