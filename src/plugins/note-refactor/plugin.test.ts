import { describe, expect, test } from "bun:test";
import { heading, newPage, paragraph } from "../../shared/document";
import { activateAll, docWith, fakeApi, fieldOf } from "../fakeapi";
import refactor from "./index";

async function setup(field: ReturnType<typeof fieldOf> | null = null, picks: (string | null)[] = []) {
  const first = paragraph("Some words");
  const { doc, page } = docWith([first, heading("One", 1), paragraph("1"), heading("Two", 1)], "Main");
  const next = newPage("Next", [paragraph("n")]);
  doc.pages.push(next);
  const api = fakeApi({ doc, field, picks, caret: { blockId: first.id } });
  await activateAll(api, refactor);
  return { api, doc, page, first, next };
}

describe("note refactor commands", () => {
  test("extract selection from a rich field leaves a link and adds a child page", async () => {
    const { api, doc, page } = await setup(fieldOf("My title\n\nbody", "rich"));
    await api.run("note-refactor.extract-selection");
    const created = doc.pages[1]!;
    expect(created.title).toBe("My title");
    expect(created.level).toBe(page.level + 1);
    expect(api.field!.text).toBe(`<a href="#${created.id}">My title</a>`);
    expect(api.pageId).toBe(created.id);
    expect(api.toasts.at(-1)!.message).toBe("Moved to “My title”");
  });
  test("extract selection from code writes a wiki link; needs a selection", async () => {
    const { api } = await setup(fieldOf("Title", "code"));
    await api.run("note-refactor.extract-selection");
    expect(api.field!.text).toBe("[[Title]]");
    const empty = await setup(null);
    await empty.api.run("note-refactor.extract-selection");
    expect(empty.api.toasts.at(-1)!.message).toMatch(/Select the text/);
  });
  test("extract block: one undo step, link left behind", async () => {
    const { api, doc, page } = await setup();
    await api.run("note-refactor.extract-block");
    expect(api.edits).toBe(1);
    const created = doc.pages[1]!;
    expect(created.title).toBe("Some words");
    expect((created.blocks[0] as { html: string }).html).toBe("Some words");
    expect((page.blocks[0] as { html: string }).html).toContain(`#${created.id}`);
    expect(api.visited.at(-1)!.pageId).toBe(created.id);
    api.caretState.blockId = null;
    await api.run("note-refactor.extract-block");
    expect(api.toasts.at(-1)!.message).toMatch(/caret in a block/);
  });
  test("split at headings, and the refusals", async () => {
    const { api, doc } = await setup(null, ["1", null, "3"]);
    await api.run("note-refactor.split-headings");
    expect(doc.pages.map((entry) => entry.title)).toEqual(["Main", "One", "Two", "Next"]);
    expect(api.edits).toBe(1);
    expect(api.toasts.at(-1)!.message).toBe("Split into 2 pages");
    await api.run("note-refactor.split-headings"); // cancelled
    expect(api.edits).toBe(1);
    await api.run("note-refactor.split-headings"); // no headings left
    expect(api.toasts.at(-1)!.message).toMatch(/no heading of level 3/);
  });
  test("split into one page says so", async () => {
    const { api, page } = await setup(null, ["1"]);
    page.blocks = [heading("Only", 1)];
    await api.run("note-refactor.split-headings");
    expect(api.toasts.at(-1)!.message).toBe("Split into 1 page");
  });
  test("merge the next page", async () => {
    const { api, doc, page } = await setup();
    await api.run("note-refactor.merge-next");
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]!.blocks.length).toBe(5);
    expect(doc.pages[0]!.id).toBe(page.id);
    expect(api.toasts.at(-1)!.message).toBe("Merged “Next” into this page");
    await api.run("note-refactor.merge-next");
    expect(api.toasts.at(-1)!.message).toBe("There is no page after this one");
    expect(api.edits).toBe(1);
  });
  test("merging an untitled page", async () => {
    const { api, next } = await setup();
    next.title = "";
    await api.run("note-refactor.merge-next");
    expect(api.toasts.at(-1)!.message).toBe("Merged “Untitled page” into this page");
  });
});
