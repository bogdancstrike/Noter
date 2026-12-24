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

describe("the three kinds of field", () => {
  function input(value: string, kind = "text"): HTMLInputElement {
    const el = document.createElement("input");
    el.type = kind;
    el.value = value;
    document.body.appendChild(el);
    el.focus();
    return el;
  }

  test("a plain input: read, replace, insert, transform the selection or all of it", () => {
    const el = input("hello world");
    expect(editorApi.field()).toBe("input");
    el.setSelectionRange(0, 5);
    expect(editorApi.selection()).toBe("hello");
    expect(editorApi.fieldText()).toBe("hello world");
    const typed: string[] = [];
    el.addEventListener("input", () => typed.push(el.value));
    expect(editorApi.replaceSelection("HELLO")).toBe(true);
    expect(el.value).toBe("HELLO world");
    el.setSelectionRange(11, 11);
    expect(editorApi.insertText("!")).toBe(true);
    expect(el.value).toBe("HELLO world!");
    expect(typed.length).toBe(2);
    // Nothing selected: the transform takes the whole field.
    el.setSelectionRange(3, 3);
    expect(editorApi.transformSelection((text) => text.toLowerCase())).toBe(true);
    expect(el.value).toBe("hello world!");
    // Unchanged: no input event.
    el.setSelectionRange(0, 5);
    editorApi.transformSelection((text) => text);
    expect(typed.length).toBe(3);
    // A throw is shown; the field is left alone.
    expect(editorApi.transformSelection(() => {
      throw new Error("bad transform");
    })).toBe(true);
    expect($$("#toasts .toast").some((toast) => toast.textContent?.includes("bad transform"))).toBe(true);
    el.remove();

    // A textarea is a field too; a checkbox, a number box and the body are not.
    const area = document.createElement("textarea");
    area.value = "x";
    document.body.appendChild(area);
    area.focus();
    expect(editorApi.field()).toBe("input");
    area.remove();
    const box = input("", "checkbox");
    expect(editorApi.field()).toBeNull();
    expect(editorApi.selection()).toBe("");
    expect(editorApi.fieldText()).toBeNull();
    expect(editorApi.replaceSelection("x")).toBe(false);
    expect(editorApi.insertText("x")).toBe(false);
    box.remove();
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    expect(editorApi.field()).toBeNull();
    button.remove();
  });

  test("a code block's editor: read, replace, insert, transform", async () => {
    const [block] = await page(code("const answer = 42;"));
    const view = await until(() => (document.querySelector(`#doc [data-block="${block!.id}"] .cm-editor`) ? codeView(block!.id) : null));
    view.focus();
    expect(editorApi.field()).toBe("code");
    view.dispatch({ selection: { anchor: 6, head: 12 } });
    expect(editorApi.selection()).toBe("answer");
    expect(editorApi.fieldText()).toBe("const answer = 42;");
    editorApi.replaceSelection("result");
    expect(view.state.doc.toString()).toBe("const result = 42;");
    expect(view.state.selection.main.from).toBe(6);
    expect(view.state.selection.main.to).toBe(12);
    view.dispatch({ selection: { anchor: 18 } });
    editorApi.insertText(" // done");
    expect(view.state.doc.toString()).toBe("const result = 42; // done");
    expect(view.state.selection.main.head).toBe(26);
    // No selection: the whole text.
    view.dispatch({ selection: { anchor: 0 } });
    editorApi.transformSelection((text) => text.toUpperCase());
    expect(view.state.doc.toString()).toBe("CONST RESULT = 42; // DONE");
    // HTML goes in as its plain text.
    view.dispatch({ selection: { anchor: 0 } });
    editorApi.insertHtml("<i>x</i>");
    expect(view.state.doc.toString()).toBe("xCONST RESULT = 42; // DONE");
  });

  test("a code block's editor takes text with Windows line breaks: the caret and the selection are where the text is", async () => {
    const [block] = await page(code("ab"));
    const view = await until(() => (document.querySelector(`#doc [data-block="${block!.id}"] .cm-editor`) ? codeView(block!.id) : null));
    view.focus();
    view.dispatch({ selection: { anchor: 2 } });
    editorApi.insertText("1\r\n2\r\n3");
    expect([view.state.doc.toString(), view.state.selection.main.head]).toEqual(["ab1\n2\n3", 7]);
    editorApi.replaceSelection("x\r\ny");
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([7, 10]);
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(1, 2)]) });
    editorApi.transformSelections((text) => `${text}\r\n`);
    expect(view.state.doc.toString()).toBe("a\nb\n1\n2\n3x\ny");
    expect(view.state.selection.ranges.map((range) => [range.from, range.to])).toEqual([[0, 2], [2, 4]]);
  });

  test("a rich text block: its words, the whole block when nothing is picked", async () => {
    const [p] = await page(paragraph("rich words"));
    const el = field(p!.id);
    el.focus();
    expect(editorApi.field()).toBe("rich");
    selectText(el, 5, 10);
    expect(editorApi.selection()).toBe("words");
    expect(editorApi.fieldText()).toBe(el.innerText);
    cmds.calls.length = 0;
    editorApi.replaceSelection("text");
    expect(cmds.calls).toContainEqual(["insertText", "text"]);
    // The selection outside the field is not this field's.
    window.getSelection()!.removeAllRanges();
    expect(editorApi.selection()).toBe("");
    const outside = document.createElement("p");
    outside.textContent = "elsewhere";
    document.body.appendChild(outside);
    selectText(outside, 0, 4);
    el.focus();
    expect(editorApi.selection()).toBe("");
    outside.remove();
    // Nothing selected: the whole block is selected and transformed.
    window.getSelection()!.removeAllRanges();
    cmds.calls.length = 0;
    editorApi.transformSelection((text) => `[${text}]`);
    expect(cmds.calls[0]![0]).toBe("insertText");
  });

  test("with nothing focused, transformSelection works on the selected code block, or reports none", async () => {
    const [block, p] = await page(code("lower case"), paragraph("x"));
    (document.activeElement as HTMLElement | null)?.blur?.();
    state.blockId = p!.id;
    expect(editorApi.transformSelection((text) => text.toUpperCase())).toBe(false);
    state.blockId = block!.id;
    expect(documentApi.codeBlock()!.id).toBe(block!.id);
    expect(documentApi.tableBlock()).toBeNull();
    expect(editorApi.transformSelection((text) => text.toUpperCase())).toBe(true);
    expect((currentPage().blocks[0] as { text: string }).text).toBe("LOWER CASE");
    // Unchanged: no edit; a throw is shown.
    expect(editorApi.transformSelection((text) => text)).toBe(true);
    expect(editorApi.transformSelection(() => {
      throw "plain";
    })).toBe(true);
    expect($$("#toasts .toast").some((toast) => toast.textContent?.includes("plain"))).toBe(true);
    expect(editorApi.transformSelections((text) => text)).toBe(false);
  });

  test("transformSelections reports a throw in a plain field", () => {
    const el = input("abc");
    el.setSelectionRange(0, 3);
    expect(editorApi.transformSelections(() => {
      throw new Error("ranges failed");
    })).toBe(true);
    expect($$("#toasts .toast").some((toast) => toast.textContent?.includes("ranges failed"))).toBe(true);
    el.remove();
  });
});

describe("document blocks", () => {
  test("block, insertBlocks after the selected one or a given one, replaceBlock", async () => {
    const grid = table(1, 1);
    const [a, b] = await page(paragraph("a"), paragraph("b"), grid);
    state.blockId = grid.id;
    expect(documentApi.tableBlock()!.id).toBe(grid.id);
    expect(documentApi.findBlock(a!.id)!.block.id).toBe(a!.id);
    // The block of the focused field wins over the selected one.
    field(b!.id).focus();
    expect(documentApi.block()!.id).toBe(b!.id);
    (document.activeElement as HTMLElement).blur();

    state.blockId = a!.id;
    const x = paragraph("x");
    documentApi.insertBlocks([x]);
    expect(currentPage().blocks.map((block) => block.id)).toEqual([a!.id, x.id, b!.id, grid.id]);
    expect(state.blockId).toBe(x.id);
    const y = paragraph("y");
    documentApi.insertBlocks([y], grid.id);
    expect(currentPage().blocks.at(-1)!.id).toBe(y.id);
    const z = paragraph("z");
    documentApi.insertBlocks([z], null);
    expect(currentPage().blocks.at(-1)!.id).toBe(z.id);
    documentApi.insertBlocks([]);

    state.blockId = b!.id;
    const c = paragraph("c");
    const d = paragraph("d");
    documentApi.replaceBlock(b!.id, [c, d]);
    expect(currentPage().blocks.map((block) => block.id)).toEqual([a!.id, x.id, c.id, d.id, grid.id, y.id, z.id]);
    expect(state.blockId).toBe(c.id);
    documentApi.replaceBlock(z.id, []);
    expect(currentPage().blocks.some((block) => block.id === z.id)).toBe(false);
    documentApi.replaceBlock("no-such-block", [paragraph("ignored")]);
    expect(documentApi.doc()).toBe(state.doc);
    expect(documentApi.page()).toBe(currentPage());
  });
});

describe("workspace files", () => {
  test("the vault's files flattened, none when there is no vault", async () => {
    backend.on("listVault", () => ({
      exists: true,
      tree: [
        { kind: "folder", path: "/v/a", name: "a", children: [{ kind: "note", path: "/v/a/one.noter.html", name: "one" }, { kind: "folder", path: "/v/a/b", name: "b" }] },
        { kind: "markdown", path: "/v/two.md", name: "two" },
        { kind: "file", path: "/v/main.py", name: "main.py" },
      ],
    }));
    expect(await workspaceApi.vaultFiles()).toEqual([
      { path: "/v/a/one.noter.html", name: "one", kind: "note" },
      { path: "/v/two.md", name: "two", kind: "markdown" },
    ]);
    backend.on("listVault", () => ({ exists: false, tree: [] }));
    expect(await workspaceApi.vaultFiles()).toEqual([]);
  });
});

describe("ui dialogs", () => {
  test("a multiline prompt answers on Ctrl Enter; Cancel and the close button answer null", async () => {
    const answer = uiApi.prompt({ title: "Body", multiline: true, label: "Text", placeholder: "Write", ok: "Save" });
    await settle();
    const area = $("#modal-root textarea") as HTMLTextAreaElement;
    expect($("#modal-root label").textContent).toBe("Text");
    area.value = "line one";
    // Enter alone is a new line.
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect($$("#modal-root .modal").length).toBe(1);
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    expect(await answer).toBe("line one");

    const cancelled = uiApi.prompt({ title: "Name" });
    await settle();
    $$("#modal-root button").find((el) => el.textContent === "Cancel")!.click();
    expect(await cancelled).toBeNull();

    const saved = uiApi.prompt({ title: "Name", value: "kept" });
    await settle();
    $$("#modal-root button").find((el) => el.textContent === "OK")!.click();
    expect(await saved).toBe("kept");
    await settle(2);

    const dismissed = uiApi.prompt({ title: "Name" });
    await settle();
    // Escape closes the dialog: no answer.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await dismissed).toBeNull();
    expect($$("#modal-root .modal").length).toBe(0);
  });

  test("show text, pick from a list, copy with and without the clipboard", async () => {
    uiApi.show("Plain", "some\ntext");
    expect($("#modal-root pre").textContent).toBe("some\ntext");
    $$("#modal-root button").find((el) => el.textContent === "Close")!.click();
    await settle();

    const picked = uiApi.pick("Choose", [{ value: "a", label: "Apple" }, { value: "b", label: "Banana", hint: "yellow" }]);
    const field2 = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"))) as HTMLInputElement;
    field2.value = "Banana";
    field2.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    field2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await picked).toBe("b");

    const clip = navigator.clipboard as unknown as { writeText: (text: string) => Promise<void> };
    const real = clip.writeText;
    const written: string[] = [];
    clip.writeText = async (text: string) => void written.push(text);
    expect(await uiApi.copy("copied")).toBe(true);
    expect(written).toEqual(["copied"]);
    clip.writeText = async () => {
      throw new Error("denied");
    };
    cmds.calls.length = 0;
    expect(await uiApi.copy("fallback")).toBe(true);
    expect(cmds.calls).toContainEqual(["copy", undefined]);
    expect($$("textarea").some((el) => (el as HTMLTextAreaElement).value === "fallback")).toBe(false);
    clip.writeText = real;
  });
});
