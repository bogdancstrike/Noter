import { describe, expect, test } from "bun:test";
import { code, diagramBlock, divider, heading, list, newPage, paragraph, quote } from "../../shared/document";
import type { Block, DocPage } from "../../shared/types";
import { mergeNext, splitAtHeadings, splitPage, subtreeRange, textToBlocks, titleFromText, withChildPage } from "./refactor";
import { snippetTitle } from "./title";

const page = (title: string, level = 0, blocks = [paragraph(title)]) => newPage(title, blocks, "content", level);
const titles = (pages: DocPage[]) => pages.map((entry) => `${entry.level}${entry.title}`);

describe("text", () => {
  test("titleFromText: first line with words, Markdown marks dropped, trimmed", () => {
    expect(titleFromText("\n  # Heading here \nmore")).toBe("Heading here");
    expect(titleFromText("- item")).toBe("item");
    expect(titleFromText("   \n ")).toBe("");
    expect(titleFromText("x".repeat(100))).toBe(`${"x".repeat(79)}…`);
  });
  test("textToBlocks: paragraphs at blank lines, breaks kept, escaped", () => {
    const blocks = textToBlocks("a <b>\nline 2\r\n\r\n\nnext");
    expect(blocks.map((block) => (block as { html: string }).html)).toEqual(["a &lt;b&gt;<br>line 2", "next"]);
    expect(textToBlocks("  ")).toHaveLength(1);
  });
  test("snippetTitle for each kind of block", () => {
    expect(snippetTitle(paragraph("Hello <b>there</b>"))).toBe("Hello there");
    expect(snippetTitle(quote("Q"))).toBe("Q");
    expect(snippetTitle(list("bullet", ["first", "second"]))).toBe("first");
    expect(snippetTitle({ ...list("bullet"), items: [] })).toBe("List");
    expect(snippetTitle(code("\nconst x = 1"))).toBe("const x = 1");
    expect(snippetTitle(diagramBlock(undefined, "Network"))).toBe("Network");
    expect(snippetTitle(divider())).toBe("Divider");
    expect(snippetTitle(heading(""))).toBe("Heading");
    for (const [kind, label] of [["hologram", "Hologram"], ["constructor", "Constructor"]]) expect(snippetTitle({ kind, id: "x" } as unknown as Block)).toBe(label!);
  });
});

describe("pages", () => {
  const pages = [page("A"), page("A1", 1), page("A1x", 2), page("B")];
  test("subtreeRange", () => {
    expect(subtreeRange(pages, pages[0]!.id)).toEqual({ start: 0, end: 3 });
    expect(subtreeRange(pages, pages[3]!.id)).toEqual({ start: 3, end: 4 });
    expect(subtreeRange(pages, "nope")).toBeNull();
  });
  test("withChildPage puts a copy first under its parent", () => {
    const child = page("New", 5);
    const out = withChildPage(pages, pages[0]!.id, child);
    expect(titles(out)).toEqual(["0A", "1New", "1A1", "2A1x", "0B"]);
    expect(child.level).toBe(5);
    expect(titles(withChildPage(pages, "nope", child))).toEqual(["0A", "1A1", "2A1x", "0B", "5New"]);
  });
  test("mergeNext appends blocks and refuses a page with children", () => {
    const flat = [page("A"), page("B"), page("C", 0)];
    const merged = mergeNext(flat, flat[0]!.id);
    if ("error" in merged) throw new Error(merged.error);
    expect(titles(merged.pages)).toEqual(["0A", "0C"]);
    expect(merged.pages[0]!.blocks.map((block) => (block as { html: string }).html)).toEqual(["A", "B"]);
    expect(flat[0]!.blocks).toHaveLength(1);
    expect(merged.merged.title).toBe("B");
    expect(mergeNext(pages, pages[0]!.id)).toEqual({ error: "“A1” has pages under it: move them first" });
    expect(mergeNext(pages, pages[3]!.id)).toEqual({ error: "There is no page after this one" });
    expect(mergeNext(pages, "nope")).toEqual({ error: "No such page" });
  });
});

describe("splitting at headings", () => {
  const blocks = [paragraph("intro"), heading("One", 1), paragraph("1"), heading("Sub", 2), paragraph("s"), heading("", 1), heading("Two", 1)];
  test("splitAtHeadings cuts at the level and above", () => {
    const at1 = splitAtHeadings(blocks, 1);
    expect(at1.intro.map((block) => (block as { html: string }).html)).toEqual(["intro"]);
    expect(at1.sections.map((section) => `${section.title}:${section.blocks.length}`)).toEqual(["One:3", "Untitled page:1", "Two:1"]);
    expect(splitAtHeadings(blocks, 2).sections.map((section) => section.title)).toEqual(["One", "Sub", "Untitled page", "Two"]);
  });
  test("splitPage: children under the page, links left behind", () => {
    const pages = [newPage("Big", blocks), page("Next")];
    const result = splitPage(pages, pages[0]!.id, 1)!;
    expect(titles(result.pages)).toEqual(["0Big", "1One", "1Untitled page", "1Two", "0Next"]);
    const kept = result.pages[0]!;
    expect(kept.blocks.map((block) => block.kind)).toEqual(["paragraph", "list"]);
    expect((kept.blocks[1] as ReturnType<typeof list>).items[0]!.html).toContain(`href="#${result.created[0]!.id}"`);
    expect(pages[0]!.blocks).toHaveLength(blocks.length);
  });
  test("splitPage: drops an empty intro paragraph; null without headings or page", () => {
    const pages = [newPage("P", [paragraph(""), heading("H", 2), paragraph("x")])];
    expect(splitPage(pages, pages[0]!.id, 2)!.pages[0]!.blocks.map((block) => block.kind)).toEqual(["list"]);
    expect(splitPage(pages, pages[0]!.id, 1)).toBeNull();
    expect(splitPage(pages, "nope", 1)).toBeNull();
  });
});
