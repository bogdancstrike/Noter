import { describe, expect, test } from "bun:test";
import { heading, list, paragraph } from "../../shared/document";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import copyAs from "./index";

async function setup(field: ReturnType<typeof fieldOf> | null = null, empty = false) {
  const items = list("todo", ["task"]);
  const { doc } = docWith(empty ? [paragraph("")] : [heading("Title", 1), paragraph("Hello <b>world</b>"), items], "My page");
  const api = fakeApi({ doc, field, caret: { blockId: empty ? null : items.id } });
  await activateAll(api, copyAs);
  return api;
}

describe("copy as commands", () => {
  test("page and note as Markdown", async () => {
    const api = await setup();
    await api.run("copy-as.page-markdown");
    expect(api.clipboard).toBe("# Title\n\nHello **world**\n\n- [ ] task\n");
    expect(api.toasts.at(-1)).toEqual({ message: "Copied the page as Markdown", kind: "ok" });
    await api.run("copy-as.note-markdown");
    expect(api.clipboard).toContain("# My page");
    expect(api.edits).toBe(0);
  });
  test("page as HTML and plain text, block as Markdown, page link", async () => {
    const api = await setup();
    await api.run("copy-as.page-html");
    expect(api.clipboard).toBe('<h1>Title</h1>\n<p>Hello <b>world</b></p>\n<ul><li><input type="checkbox" disabled> task</li></ul>');
    await api.run("copy-as.page-text");
    expect(api.clipboard).toBe("Title\n\nHello world\n\n[ ] task");
    await api.run("copy-as.block-markdown");
    expect(api.clipboard).toBe("- [ ] task");
    await api.run("copy-as.page-link");
    expect(api.clipboard).toBe("[[My page]]");
  });
  test("selection as plain text", async () => {
    const api = await setup(fieldOf("picked", "rich"));
    await api.run("copy-as.selection-text");
    expect(api.clipboard).toBe("picked");
  });
  test("hints when there is nothing to copy", async () => {
    const api = await setup(null, true);
    await api.run("copy-as.selection-text");
    expect(api.toasts.at(-1)!.message).toBe("Select some text first");
    await api.run("copy-as.block-markdown");
    expect(api.toasts.at(-1)!.message).toBe("Put the caret in a block first");
    await api.run("copy-as.page-text");
    expect(api.toasts.at(-1)!.message).toBe("Nothing to copy: the page as plain text is empty");
    api.docState.pages[0]!.title = "";
    await api.run("copy-as.page-link");
    expect(api.clipboard).toBe("[[Untitled page]]");
  });
  test("a clipboard that refuses", async () => {
    const api = await setup();
    api.ui.copy = async () => false;
    await api.run("copy-as.page-link");
    expect(api.toasts.at(-1)).toEqual({ message: "Could not copy to the clipboard", kind: "error" });
  });
});
