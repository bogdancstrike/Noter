import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import { code, newPage, paragraph } from "../../shared/document";

describe("diff plugin", () => {
  test("selection against the clipboard, then copy as unified diff", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("a\nb"), clipboard: "a\nc" }), plugin);
    await api.run("diff.copy-unified");
    expect(api.toasts[0]!.message).toBe("Compare something first");
    await api.run("diff.clipboard");
    expect(api.shown[0]!.title).toBe("Compare: Selection → Clipboard");
    expect(api.shown[0]!.content).toContain("+1 −1");
    await api.run("diff.copy-unified");
    expect(api.clipboard).toBe("--- Selection\n+++ Clipboard\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n");
  });
  test("identical, and nothing at all", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("same"), clipboard: "same" }), plugin);
    await api.run("diff.clipboard");
    expect(api.toasts[0]!.message).toBe("No differences");
    const empty = await activateAll(fakeApi(), plugin);
    await empty.run("diff.clipboard");
    expect(empty.toasts[0]!.message).toMatch(/Select some text/);
  });
  test("this block against another", async () => {
    const one = paragraph("hello world");
    const two = code("hello there", "txt");
    const three = paragraph("");
    const { doc } = docWith([one, two, three]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: one.id } }), plugin);
    await api.run("diff.block");
    expect(api.pickTitles).toEqual(["Compare with which block?"]);
    expect(api.shown[0]!.content).toContain("there");
  });
  test("block: no caret, no other block, cancelled", async () => {
    const one = paragraph("only");
    const { doc } = docWith([one]);
    const none = await activateAll(fakeApi({ doc }), plugin);
    await none.run("diff.block");
    expect(none.toasts[0]!.message).toMatch(/Put the caret/);
    const alone = await activateAll(fakeApi({ doc, caret: { blockId: one.id } }), plugin);
    await alone.run("diff.block");
    expect(alone.toasts[0]!.message).toMatch(/no other block/);
    const two = docWith([paragraph("a"), paragraph("b")]);
    const cancelled = await activateAll(fakeApi({ doc: two.doc, caret: { blockId: two.page.blocks[0]!.id }, picks: [null] }), plugin);
    await cancelled.run("diff.block");
    expect(cancelled.shown).toHaveLength(0);
  });
  test("this page against another", async () => {
    const { doc } = docWith([paragraph("one")], "First");
    doc.pages.push(newPage("", [paragraph("two")]));
    const api = await activateAll(fakeApi({ doc }), plugin);
    await api.run("diff.page");
    expect(api.shown[0]!.title).toBe("Compare: First → Untitled page");
    const single = await activateAll(fakeApi({ doc: docWith([paragraph("x")]).doc }), plugin);
    await single.run("diff.page");
    expect(single.toasts[0]!.message).toBe("This note has only one page");
    doc.pages[0]!.title = "";
    const cancelled = await activateAll(fakeApi({ doc, picks: ["nope"] }), plugin);
    await cancelled.run("diff.page");
    expect(cancelled.shown).toHaveLength(0);
  });
  test("two texts, and cancelling either prompt", async () => {
    const api = await activateAll(fakeApi({ answers: ["x\ny", "x\nz", null, "a", null] }), plugin);
    await api.run("diff.texts");
    expect(api.shown[0]!.title).toBe("Compare: Before → After");
    await api.run("diff.texts");
    await api.run("diff.texts");
    expect(api.shown).toHaveLength(1);
  });
  test("a copy that fails says so", async () => {
    const api = await activateAll(fakeApi({ answers: ["a", "b"] }), plugin);
    await api.run("diff.texts");
    api.ui.copy = async () => false;
    await api.run("diff.copy-unified");
    expect(api.toasts.at(-1)).toEqual({ message: "Could not copy the diff", kind: "error" });
  });
});
