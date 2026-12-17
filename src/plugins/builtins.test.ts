/**
 * The first seven built-in plugins' commands, run against the fake api,
 * and the shared helpers (common.ts) and the fake itself where the
 * plugin tests do not reach.
 */
import { describe, expect, test } from "bun:test";
import { code, heading, paragraph, table, tableRow } from "../shared/document";
import { activateAll, docWith, fakeApi, fieldOf } from "./fakeapi";
import { askNumber, insertText, sourceText, transformText } from "./common";
import { urlDecode } from "./encode/encode";
import { uuid } from "./insert/generate";
import { errorPlace } from "./json-tools/json";
import { blockText } from "./word-count/count";
import csvTools from "./csv-tools";
import jsonTools from "./json-tools";
import syntax from "./syntax-highlighting";

describe("common helpers", () => {
  test("transformText: page fallback, its error, and the hint", () => {
    const { doc } = docWith([paragraph("a b")]);
    const api = fakeApi({ doc });
    expect(transformText(api, (text) => text.toUpperCase(), { page: true })).toBe(true);
    expect(api.toasts.pop()).toEqual({ message: "Changed 1 block on this page", kind: "ok" });
    transformText(api, (text) => text, { page: true });
    expect(api.toasts.pop()?.message).toBe("Nothing on this page needed changing");
    transformText(api, () => {
      throw new Error("bad input");
    }, { page: true });
    expect(api.toasts.pop()).toEqual({ message: "bad input", kind: "error" });
    transformText(api, () => {
      throw "plain"; // eslint-disable-line no-throw-literal
    }, { page: true });
    expect(api.toasts.pop()?.message).toBe("plain");
    expect(transformText(api, (text) => text)).toBe(false);
    expect(api.toasts.pop()?.message).toContain("Select some text");
  });
  test("sourceText, insertText, askNumber", async () => {
    const { doc, page } = docWith([code("x = 1")]);
    const api = fakeApi({ doc, caret: { blockId: page.blocks[0]!.id }, answers: ["7", "nope", null, "500"] });
    expect(sourceText(api)).toBe("x = 1");
    expect(sourceText(fakeApi())).toBe("");
    insertText(api, "one\n\ntwo");
    expect(api.document.page().blocks.map((block) => block.kind)).toEqual(["code", "paragraph", "paragraph"]);
    const ask = { title: "T", label: "L", key: "k", fallback: 3, min: 1, max: 100 };
    expect(await askNumber(api, ask)).toBe(7);
    expect(api.prompts[0]!.value).toBe("3");
    expect(await askNumber(api, ask)).toBeNull();
    expect(api.toasts.pop()?.kind).toBe("error");
    expect(await askNumber(api, ask)).toBeNull();
    expect(await askNumber(api, ask)).toBe(100);
    expect(await askNumber(api, { title: "T", label: "L", key: "j", fallback: 1 })).toBe(1);
  });
});

describe("the fake api", () => {
  test("errors from transforms become toasts; multi-cursor; settings; commands", async () => {
    const boom = () => {
      throw new Error("no");
    };
    const field = fakeApi({ field: fieldOf("abc") });
    field.editor.transformSelection(boom);
    field.editor.transformSelections(boom);
    expect(field.toasts.map((toast) => toast.message)).toEqual(["no", "no"]);
    field.ui.toast("plain");
    const { doc, page } = docWith([code("x")]);
    const block = fakeApi({ doc, caret: { blockId: page.blocks[0]!.id } });
    block.editor.transformSelection(boom);
    expect(block.toasts.pop()?.message).toBe("no");
    expect(block.editor.transformSelection((text) => text + "!")).toBe(true);
    expect((block.docState.pages[0]!.blocks[0] as ReturnType<typeof code>).text).toBe("x!");
    expect(fakeApi().editor.transformSelections((text) => text)).toBe(false);
    expect(fakeApi().editor.replaceSelection("x")).toBe(false);
    const multi = fakeApi({ field: { kind: "code", text: "a b c", from: 4, to: 4, more: [{ from: 0, to: 0 }, { from: 2, to: 2 }] } });
    multi.editor.transformSelections((_text, index) => String(index + 1));
    expect(multi.field!.text).toBe("1a 2b 3c");
    const api = fakeApi();
    api.settings.set("a", 1);
    expect(api.settings.keys()).toEqual(["a"]);
    api.settings.remove("a");
    expect(api.settings.get("a", 2)).toBe(2);
    const dispose = api.registerCommand({ id: "x", title: "X", run: () => api.ui.toast("ran") });
    expect(api.commands.list()).toEqual([{ id: "test.x", title: "X", category: undefined }]);
    expect(await api.commands.run("test.x")).toBe(true);
    expect(await api.commands.run("test.nope")).toBe(false);
    await expect(api.run("test.nope")).rejects.toThrow("no command");
    expect(() => api.registerCommand({ id: "x", title: "X", run: () => {} })).toThrow("twice");
    dispose();
    const action = api.registerAction({ id: "a", title: "A", group: "view", appliesTo: () => true, run: () => {} });
    expect(api.actions).toHaveLength(1);
    action();
    expect(api.actions).toHaveLength(0);
    const language = api.registerLanguage({ id: "zz", label: "ZZ" });
    expect(api.languages().map((entry) => entry.id)).toContain("zz");
    language();
    api.registerTemplate({} as never)();
    api.log("quiet");
    api.document.replaceBlock("missing", []);
    api.document.insertBlocks([]);
    expect(api.document.findBlock("missing")).toBeNull();
    expect(api.document.tableBlock()).toBeNull();
    await api.workspace.openFile("/x");
    await api.workspace.replaceAcross({ query: "a", replacement: "b" });
    expect(api.replaced[0]!.scope).toBe("everywhere");
    api.workspace.addPages([]);
    expect(await api.ui.readClipboard()).toBe("");
    api.ui.show("t", "c");
    expect(await api.ui.pick("t", [])).toBeNull();
  });
});

describe("older plugins", () => {
  test("encode, insert, json and word-count edge cases", () => {
    expect(() => urlDecode("%E0%A4%A")).toThrow("not URL-encoded");
    const real = crypto.randomUUID;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true, writable: true });
    try {
      expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: real, configurable: true, writable: true });
    }
    expect(errorPlace("{\n  oops", "JSON Parse error at line 2 column 3")).toEqual({ line: 2, column: 3 });
    expect(errorPlace("{\n  oops", "Unexpected token o in JSON at position 4")).toEqual({ line: 2, column: 3 });
    expect(errorPlace("x", "something else")).toBeNull();
    expect(blockText({ kind: "quote", id: "q", html: "said", cite: "me" })).toBe("said\nme");
  });

  test("CSV: to a table from a selection or a code block; table exports", async () => {
    const { doc, page } = docWith([code("a,b\n1,2", "csv"), paragraph("x")]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: page.blocks[0]!.id } }), csvTools);
    await api.run("csv-tools.csv-to-table");
    expect(api.document.page().blocks[0]!.kind).toBe("table");
    const selected = await activateAll(fakeApi({ field: fieldOf("a;b\n1;2"), caret: { blockId: page.blocks[1]!.id } }), csvTools);
    await selected.run("csv-tools.csv-to-table");
    expect(selected.document.page().blocks.at(-1)!.kind).toBe("table");
    const blank = await activateAll(fakeApi({ field: fieldOf("   ") }), csvTools);
    await blank.run("csv-tools.csv-to-table");
    expect(blank.toasts.pop()?.message).toContain("Select CSV");
    const grid = table(0, 0);
    grid.rows = [tableRow(["h1", "h2"]), tableRow(["a", "b"])];
    const tabled = docWith([grid]);
    const t = await activateAll(fakeApi({ doc: tabled.doc, caret: { blockId: grid.id }, answers: ["people", null] }), csvTools);
    for (const id of ["table-to-csv", "table-to-tsv", "table-to-markdown", "table-to-sql", "table-to-sql"]) {
      t.caretState.blockId = grid.id; // the caret stays in the table, as it does in the app
      await t.run(`csv-tools.${id}`);
    }
    expect(t.document.page().blocks.map((block) => block.kind)).toEqual(["table", "code", "code", "code", "code"]);
    expect(t.clipboard).toContain("INSERT INTO people");
    const none = await activateAll(fakeApi(), csvTools);
    await none.run("csv-tools.table-to-csv");
    expect(none.edits).toBe(0);
  });

  test("JSON: an array of objects to a table, from a code block or a selection", async () => {
    const { doc, page } = docWith([code('[{"a":1}]', "json")]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: page.blocks[0]!.id } }), jsonTools);
    await api.run("json-tools.to-table");
    expect(api.document.page().blocks[0]!.kind).toBe("table");
    const selected = await activateAll(fakeApi({ field: fieldOf('[{"b":2}]') }), jsonTools);
    await selected.run("json-tools.to-table");
    expect(selected.document.page().blocks.at(-1)!.kind).toBe("table");
  });

  test("syntax highlighting: every way of choosing what to highlight", async () => {
    const run = async (options: Parameters<typeof fakeApi>[0], command: string) => {
      const api = await activateAll(fakeApi(options), syntax);
      await api.run(`syntax-highlighting.${command}`);
      return api;
    };
    // A code block field: that block.
    let p = docWith([code("print(1)")]);
    let api = await run({ doc: p.doc, field: fieldOf("print(1)", "code", 0), caret: { blockId: p.page.blocks[0]!.id } }, "set-language.python");
    expect((api.docState.pages[0]!.blocks[0] as ReturnType<typeof code>).language).toBe("python");
    // All of a paragraph selected: it becomes code.
    p = docWith([paragraph("echo hi"), paragraph("x")]);
    api = await run({ doc: p.doc, field: fieldOf("echo hi", "rich"), caret: { blockId: p.page.blocks[0]!.id } }, "set-language.bash");
    expect(api.docState.pages[0]!.blocks[0]!.kind).toBe("code");
    // Part of a paragraph: a code block after it.
    p = docWith([paragraph("say echo hi")]);
    api = await run({ doc: p.doc, field: { kind: "rich", text: "say echo hi", from: 4, to: 11 }, caret: { blockId: p.page.blocks[0]!.id } }, "set-language.bash");
    expect(api.docState.pages[0]!.blocks.map((block) => block.kind)).toEqual(["paragraph", "code"]);
    // Nothing selected, code on the page: every code block.
    p = docWith([paragraph("x"), code("a"), code("b")]);
    api = await run({ doc: p.doc, caret: { blockId: p.page.blocks[0]!.id } }, "plain-text");
    expect(api.toasts.pop()?.message).toContain("All 2 code blocks");
    // No code on the page: the text block the caret is in.
    p = docWith([heading("SELECT 1")]);
    api = await run({ doc: p.doc, caret: { blockId: p.page.blocks[0]!.id } }, "set-language.json");
    expect(api.docState.pages[0]!.blocks[0]!.kind).toBe("code");
    api = await run({ doc: docWith([paragraph("")]).doc }, "set-language.json");
    expect(api.toasts.pop()?.message).toContain("Nothing to highlight");
    // The picker, detection, and inserting a block.
    p = docWith([code("#!/bin/bash\necho hi")]);
    api = await run({ doc: p.doc, caret: { blockId: p.page.blocks[0]!.id }, picks: ["python"] }, "pick-language");
    expect((api.docState.pages[0]!.blocks[0] as ReturnType<typeof code>).language).toBe("python");
    api = await run({ doc: p.doc, caret: { blockId: p.page.blocks[0]!.id } }, "detect-language");
    expect((api.docState.pages[0]!.blocks[0] as ReturnType<typeof code>).language).toBe("bash");
    api = await run({ doc: docWith([code("echo hi"), paragraph("x")]).doc, field: fieldOf("#!/bin/bash\necho", "rich") }, "detect-language");
    api = await run({ doc: docWith([code("#!/usr/bin/env bash")]).doc }, "detect-language");
    expect(api.toasts.pop()?.message).toContain("code block");
    api = await run({ field: fieldOf("zzz", "rich") }, "detect-language");
    expect(api.toasts.pop()?.message).toBe("Could not tell which language this is");
    api = await run({ picks: ["json"] }, "insert-code-block");
    expect(api.document.page().blocks.at(-1)!.kind).toBe("code");
    api = await run({ picks: [null] }, "insert-code-block");
    expect(api.edits).toBe(0);
  });

  test("syntax highlighting: the extra grammars load", async () => {
    const api = await activateAll(fakeApi(), syntax);
    const extra = api.languages().filter((language) => language.load);
    expect(extra.length).toBeGreaterThan(25);
    for (const language of extra) expect(await language.load!()).toBeTruthy();
  });
});
