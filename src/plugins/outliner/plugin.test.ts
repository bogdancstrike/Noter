import { describe, expect, test } from "bun:test";
import { list, paragraph } from "../../shared/document";
import type { ListBlock } from "../../shared/types";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import outliner from "./index";

async function setup(style: ListBlock["style"] = "bullet", caretItem: number | null = 1) {
  const block = list(style, ["b", "a", "c"]);
  block.items[2]!.indent = 1; // c is a child of a
  const { doc } = docWith([block, paragraph("after")]);
  const api = fakeApi({ doc, caret: { blockId: block.id, itemId: caretItem === null ? null : block.items[caretItem]!.id } });
  await activateAll(api, outliner);
  const texts = () => block.items.map((item) => `${item.indent}${item.done ? "x" : ""}${item.html}`);
  return { api, block, texts };
}

describe("outliner commands", () => {
  test("moves carry children, one undo step each, and the caret follows", async () => {
    const { api, block, texts } = await setup();
    const a = block.items[1]!.id;
    await api.run("outliner.move-up");
    expect(texts()).toEqual(["0a", "1c", "0b"]);
    expect(api.edits).toBe(1);
    expect(api.focused.at(-1)).toEqual({ blockId: block.id, itemId: a });
    await api.run("outliner.move-down");
    expect(texts()).toEqual(["0b", "0a", "1c"]);
    await api.run("outliner.move-down");
    expect(api.toasts.at(-1)!.message).toMatch(/already last/);
    expect(api.edits).toBe(2);
  });

  test("indent, outdent and refusals", async () => {
    const { api, texts } = await setup();
    await api.run("outliner.indent");
    expect(texts()).toEqual(["0b", "1a", "2c"]);
    await api.run("outliner.outdent");
    await api.run("outliner.outdent");
    expect(api.toasts.at(-1)!.message).toMatch(/top level/);
    expect(texts()).toEqual(["0b", "0a", "1c"]);
  });

  test("toggle done turns the list into a to-do list", async () => {
    const { api, block, texts } = await setup();
    await api.run("outliner.toggle-done");
    expect(block.style).toBe("todo");
    expect(texts()).toEqual(["0b", "0xa", "1c"]);
    await api.run("outliner.toggle-done");
    expect(texts()).toEqual(["0b", "0a", "1c"]);
  });

  test("whole-list commands", async () => {
    const { api, block, texts } = await setup();
    await api.run("outliner.sort");
    expect(texts()).toEqual(["0a", "1c", "0b"]);
    await api.run("outliner.sort-desc");
    expect(texts()).toEqual(["0b", "0a", "1c"]);
    await api.run("outliner.check-all");
    expect(block.style).toBe("todo");
    expect(texts()).toEqual(["0xb", "0xa", "1xc"]);
    await api.run("outliner.uncheck-all");
    expect(texts()).toEqual(["0b", "0a", "1c"]);
    block.items[0]!.done = true;
    await api.run("outliner.done-to-bottom");
    expect(texts()).toEqual(["0a", "1c", "0xb"]);
    await api.run("outliner.remove-done");
    expect(texts()).toEqual(["0a", "1c"]);
    for (const style of ["bullet", "ordered", "todo", "plain"]) {
      await api.run(`outliner.style-${style}`);
      expect(block.style).toBe(style as ListBlock["style"]);
    }
    expect(api.edits).toBe(10);
  });

  test("copy as Markdown", async () => {
    const { api } = await setup("todo");
    await api.run("outliner.copy-markdown");
    expect(api.clipboard).toBe("- [ ] b\n- [ ] a\n\t- [ ] c");
    expect(api.toasts.at(-1)!.kind).toBe("ok");
  });

  test("offered only in a list; hints without a caret item", async () => {
    const { api } = await setup("bullet", null);
    expect(api.commandsById.get("outliner.sort")!.when!()).toBe(true);
    await api.run("outliner.move-up");
    expect(api.toasts.at(-1)!.message).toMatch(/caret in a list item/);
    api.caretState.blockId = null;
    expect(api.commandsById.get("outliner.sort")!.when!()).toBe(false);
    for (const command of ["outliner.sort", "outliner.copy-markdown"]) {
      await api.run(command);
      expect(api.toasts.at(-1)!.message).toMatch(/caret in a list/);
    }
    expect(api.edits).toBe(0);
  });
});
