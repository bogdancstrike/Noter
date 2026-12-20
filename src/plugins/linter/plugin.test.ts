import { describe, expect, test } from "bun:test";
import { heading, newPage, paragraph } from "../../shared/document";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import linter from "./index";

async function setup() {
  const { doc, page } = docWith([heading("A", 1), heading("<b>C</b>", 3), paragraph("x  y")], "First");
  const other = newPage("Second", [paragraph("a "), paragraph("<i>&lt;tag&gt;</i>")]);
  doc.pages.push(other);
  const api = fakeApi({ doc });
  await activateAll(api, linter);
  return { api, page, other };
}

describe("linter commands", () => {
  test("lint this page shows a report with each block", async () => {
    const { api } = await setup();
    await api.run("linter.lint-page");
    expect(api.shown[0]!.title).toBe("Lint: First");
    expect(api.shown[0]!.content).toContain("<strong>2 issues</strong>");
    expect(api.shown[0]!.content).toContain("H3 after H1");
    expect(api.shown[0]!.content).not.toContain("<h4>");
  });
  test("lint the whole note groups by page; escapes words", async () => {
    const { api, other } = await setup();
    other.blocks[0] = paragraph("a&nbsp;&nbsp;<b>&lt;b&gt;</b>");
    await api.run("linter.lint-note");
    expect(api.shown[0]!.content).toContain("<h4>Second</h4>");
    expect(api.shown[0]!.content).toContain("&lt;b&gt;");
  });
  test("fix this page is one undo step; then nothing is left", async () => {
    const { api, page, other } = await setup();
    await api.run("linter.fix-page");
    expect(api.edits).toBe(1);
    expect(page.blocks[1]).toMatchObject({ level: 2 });
    expect(api.toasts.at(-1)!.message).toMatch(/^Fixed 1 × heading levels, 1 × double spaces/);
    expect((other.blocks[0] as { html: string }).html).toBe("a ");
    await api.run("linter.lint-page");
    expect(api.toasts.at(-1)!.message).toBe("No issues found");
    await api.run("linter.fix-page");
    expect(api.toasts.at(-1)!.message).toBe("Nothing to fix");
    expect(api.edits).toBe(1);
  });
  test("fix the whole note", async () => {
    const { api, other } = await setup();
    await api.run("linter.fix-note");
    expect(api.edits).toBe(1);
    expect((other.blocks[0] as { html: string }).html).toBe("a");
  });
});

describe("linter fix on save", () => {
  test("off by default: the note is saved as it is", async () => {
    const { api } = await setup();
    expect(api.settingsSpecs[0]!.fields[0]).toMatchObject({ key: "fixOnSave", type: "toggle", default: false });
    const before = structuredClone(api.docState);
    const transform = api.transforms.find((entry) => entry.name === "before-save")!.transform as (doc: unknown, info: unknown) => void;
    transform(api.docState, { path: "/a", format: "noter" });
    expect(api.docState).toEqual(before);
  });

  test("turned on: every page is tidied as it is saved", async () => {
    const { api, other } = await setup();
    api.settings.set("fixOnSave", true);
    const transform = api.transforms.find((entry) => entry.name === "before-save")!.transform as (doc: unknown, info: unknown) => void;
    transform(api.docState, { path: "/a", format: "noter" });
    expect(api.docState.pages[0]!.blocks.map((block) => (block.kind === "heading" ? block.level : null))).toEqual([1, 2, null]);
    expect(other.blocks.map((block) => (block.kind === "paragraph" ? block.html : ""))).toEqual(["a", "<i>&lt;tag&gt;</i>"]);
  });
});
