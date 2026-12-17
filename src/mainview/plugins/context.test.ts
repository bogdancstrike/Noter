/**
 * The parts of the plugin api in context.ts added for the built-in
 * plugins (docs/PLUGINS.md): every cursor of a code block, markup at the
 * caret, where the caret is, the words of a whole page, putting the
 * caret back, the workspace (pages, vault files, replace across notes),
 * the clipboard, markup dialogs, and a prompt giving the selection back.
 * Run in the booted app (test/app.ts).
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { $, $$, backend, boot, settle, until } from "../../../test/app";
import { caret, field, page, recordCommands, selectText } from "../../../test/helpers/editor";
import { code, list, newPage, paragraph, table, tableRow } from "../../shared/document";
import { canUndo, currentPage, state, undo } from "../state";
import { documentApi, editorApi, uiApi, workspaceApi } from "./context";

let cmds: ReturnType<typeof recordCommands>;

beforeAll(async () => {
  await boot();
  cmds = recordCommands(true);
});

afterEach(async () => {
  cmds.calls.length = 0;
  document.getElementById("modal-root")!.innerHTML = "";
  (document.activeElement as HTMLElement | null)?.blur?.();
  backend.reset();
  await settle();
});

function codeView(blockId: string): EditorView {
  const el = $(`#doc [data-block="${blockId}"] .cm-editor`);
  return EditorView.findFromDOM(el)!;
}

describe("editor", () => {
  test("transformSelections: every cursor of a code block, as one change", async () => {
    const [block] = await page(code("a\nb\nc"));
    const view = await until(() => (document.querySelector(`#doc [data-block="${block!.id}"] .cm-editor`) ? codeView(block!.id) : null));
    view.focus();
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(2), EditorSelection.range(4, 5)], 0) });
    expect(editorApi.transformSelections((text, index, count) => `${index + 1}/${count}${text}`)).toBe(true);
    expect(view.state.doc.toString()).toBe("1/3a\n2/3b\n3/3c");
    // Empty ranges end as carets after the insert, a selection keeps its new text selected.
    expect(view.state.selection.ranges.map((range) => [range.from, range.to])).toEqual([[3, 3], [8, 8], [10, 14]]);
    // A throw is shown, and nothing changes.
    expect(editorApi.transformSelections(() => {
      throw new Error("nope");
    })).toBe(true);
    expect(view.state.doc.toString()).toBe("1/3a\n2/3b\n3/3c");
    expect($$("#toasts .toast").some((el) => el.textContent?.includes("nope"))).toBe(true);
  });

  test("transformSelections in a text block, and with nothing focused", async () => {
    const [p] = await page(paragraph("hello"));
    const el = field(p!.id);
    el.focus();
    selectText(el, 1, 3);
    expect(editorApi.transformSelections((text) => text.toUpperCase())).toBe(true);
    expect(cmds.calls).toContainEqual(["insertText", "EL"]);
    caret(el, 2);
    cmds.calls.length = 0;
    editorApi.transformSelections((text) => text); // nothing to change: no edit
    expect(cmds.calls).toEqual([]);
    el.blur();
    expect(editorApi.transformSelections((text) => text)).toBe(false);
  });

  test("insertHtml: markup in a text block, its plain text in an input", async () => {
    const [p] = await page(paragraph("x"));
    field(p!.id).focus();
    expect(editorApi.insertHtml('<a href="#pg1">Page</a>')).toBe(true);
    expect(cmds.calls).toContainEqual(["insertHTML", '<a href="#pg1">Page</a>']);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(editorApi.insertHtml("<b>bold</b> &amp; more")).toBe(true);
    expect(input.value).toBe("bold & more");
    input.remove();
    expect(editorApi.insertHtml("<b>x</b>")).toBe(false);
  });

  test("caret: the block, list item and table cell", async () => {
    const items = list("bullet", ["one", "two"]);
    const grid = table(0, 0);
    grid.rows = [tableRow(["a", "b"])];
    const [p] = await page(paragraph("text"), items, grid);
    field(p!.id).focus();
    expect(editorApi.caret()).toEqual({ blockId: p!.id, itemId: null, cellId: null });
    field(items.id, items.items[1]!.id).focus();
    expect(editorApi.caret()).toEqual({ blockId: items.id, itemId: items.items[1]!.id, cellId: null });
    field(grid.id, grid.rows[0]!.cells[1]!.id).focus();
    expect(editorApi.caret()).toEqual({ blockId: grid.id, itemId: null, cellId: grid.rows[0]!.cells[1]!.id });
    (document.activeElement as HTMLElement).blur();
    state.blockId = p!.id;
    expect(editorApi.caret()).toEqual({ blockId: p!.id, itemId: null, cellId: null });
  });
});

describe("document", () => {
  test("transformPageText: the words of every block, one undo step, code only when asked", async () => {
    const [p, items, snippet] = await page(paragraph('say "hi" <b>"bold"</b>'), list("bullet", ['"x"']), code('"code"'));
    const before = currentPage().blocks.map((block) => JSON.stringify(block));
    const curly = (text: string) => text.replace(/"/g, "'");
    expect(documentApi.transformPageText(curly)).toBe(2);
    const blocks = currentPage().blocks;
    expect((blocks[0] as typeof p & { html: string }).html).toBe("say 'hi' <b>'bold'</b>");
    expect((blocks[1] as typeof items & { items: { html: string }[] }).items[0]!.html).toBe("'x'");
    expect((blocks[2] as typeof snippet & { text: string }).text).toBe('"code"');
    expect(canUndo()).toBe(true);
    undo();
    expect(currentPage().blocks.map((block) => JSON.stringify(block))).toEqual(before);
    expect(documentApi.transformPageText(curly, { code: true })).toBe(3);
    expect(documentApi.transformPageText((text) => text)).toBe(0);
  });

  test("focus: the caret goes into the block, or one of its items", async () => {
    const items = list("bullet", ["one", "two"]);
    const [p] = await page(paragraph("text"), items);
    documentApi.focus(p!.id);
    expect(state.blockId).toBe(p!.id);
    expect(document.activeElement).toBe(field(p!.id));
    documentApi.focus(items.id, { itemId: items.items[1]!.id, at: "start" });
    expect(document.activeElement).toBe(field(items.id, items.items[1]!.id));
  });
});

describe("workspace", () => {
  test("goTo a page and a block; addPages inside, after, at the end and beside", async () => {
    const doc = state.doc;
    const first = doc.pages[0]!;
    const child = newPage("Child");
    workspaceApi.addPages([child], { parentId: first.id });
    expect(state.pageId).toBe(child.id);
    expect(doc.pages.find((entry) => entry.id === child.id)!.level).toBe(first.level + 1);
    const after = newPage("After");
    workspaceApi.addPages([after], { afterId: first.id });
    // After the first page's subtree (its new child), as its sibling.
    const ids = state.doc.pages.map((entry) => entry.id);
    expect(ids.indexOf(after.id)).toBe(ids.indexOf(child.id) + 1);
    expect(state.doc.pages.find((entry) => entry.id === after.id)!.level).toBe(first.level);
    const end = newPage("End");
    workspaceApi.addPages([end], { atEnd: true });
    expect(state.doc.pages.at(-1)!.id).toBe(end.id);
    expect(state.doc.pages.at(-1)!.level).toBe(0);
    const beside = newPage("Beside");
    workspaceApi.addPages([beside]);
    expect(state.pageId).toBe(beside.id);
    workspaceApi.goTo(first.id);
    expect(state.pageId).toBe(first.id);
    const [p] = await page(paragraph("target"));
    workspaceApi.goTo(currentPage().id, p!.id);
    await settle();
    expect(state.pageId).toBe(first.id);
  });

  test("recent files, the vault, opening a file, replace across notes", async () => {
    expect(Array.isArray(workspaceApi.recentFiles())).toBe(true);
    const files = await workspaceApi.vaultFiles();
    expect(Array.isArray(files)).toBe(true);
    for (const entry of files) expect(entry.kind).not.toBe("folder");
    await workspaceApi.openFile("/definitely/not/here.noter.html").catch(() => {});
    const [p] = await page(paragraph("alpha beta alpha"));
    void p;
    const done = workspaceApi.replaceAcross({ query: "alpha", replacement: "gamma" }, "page");
    await done;
    await settle();
    // The preview lists the matches and waits for Apply.
    expect(document.getElementById("modal-root")!.textContent).toMatch(/alpha|gamma|replacement/i);
  });
});

describe("ui", () => {
  test("readClipboard and showHtml", async () => {
    const clip = navigator.clipboard as unknown as { readText: () => Promise<string> };
    const real = clip.readText;
    clip.readText = async () => "from the clipboard";
    expect(await uiApi.readClipboard()).toBe("from the clipboard");
    clip.readText = async () => {
      throw new Error("denied");
    };
    expect(await uiApi.readClipboard()).toBe("");
    clip.readText = real;
    uiApi.showHtml("Report", "<table><tr><td>cell</td></tr></table>");
    expect($("#modal-root .plugin-html table td").textContent).toBe("cell");
  });

  test("a prompt gives the selection back before it answers", async () => {
    const [p] = await page(paragraph("pick me"));
    const el = field(p!.id);
    el.focus();
    selectText(el, 0, 4);
    const answer = uiApi.prompt({ title: "Name", value: "x" });
    await settle();
    const input = $("#modal-root input") as HTMLInputElement;
    input.value = "answer";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await answer).toBe("answer");
    expect(document.activeElement).toBe(el);
    expect(window.getSelection()!.toString()).toBe("pick");
  });
});
