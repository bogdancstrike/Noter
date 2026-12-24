import { describe, expect, test } from "bun:test";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import { heading, newPage, paragraph } from "../../shared/document";
import { headingLinks, nearHeading, numberHeadings, outlineMarkdown, shiftHeadings, unnumberHeadings } from "./outline";
import plugin from "./index";
import type { Block, ContentsBlock, HeadingBlock, ListBlock } from "../../shared/types";

const texts = (blocks: Block[]) => blocks.filter((b): b is HeadingBlock => b.kind === "heading").map((b) => `${b.level}:${b.html}`);

describe("outline helpers", () => {
  test("numbers 1, 1.1, 1.1.1 from the shallowest level used, replacing old numbers", () => {
    const blocks = [heading("Intro", 2), paragraph("x"), heading("Scope", 3), heading("Out", 3), heading("Detail", 3), heading("Design", 2), heading("<b>API</b>", 3)];
    expect(numberHeadings(blocks)).toBe(6);
    expect(texts(blocks)).toEqual(["2:1 Intro", "3:1.1 Scope", "3:1.2 Out", "3:1.3 Detail", "2:2 Design", "3:2.1 <b>API</b>"]);
    expect(numberHeadings(blocks)).toBe(0);
    expect(unnumberHeadings(blocks)).toBe(6);
    expect(texts(blocks)).toEqual(["2:Intro", "3:Scope", "3:Out", "3:Detail", "2:Design", "3:<b>API</b>"]);
    // A deeper heading before any shallower one counts from 1.
    const odd = [heading("Deep", 3), heading("Top", 1)];
    numberHeadings(odd);
    expect(texts(odd)).toEqual(["3:1.1.1 Deep", "1:1 Top"]);
    expect(numberHeadings([paragraph("none")])).toBe(0);
  });

  test("a number that is part of the words stays; one that is a place is replaced", () => {
    const numbered = (...lines: string[]) => {
      const blocks = lines.map((line) => heading(line, 2));
      numberHeadings(blocks);
      return blocks.map((block) => block.html);
    };
    expect(numbered("2024 roadmap", "3 little pigs", "Notes")).toEqual(["1 2024 roadmap", "2 3 little pigs", "3 Notes"]);
    expect(numbered("7 dwarfs", "3 pigs")).toEqual(["1 7 dwarfs", "2 3 pigs"]);
    expect(numbered("1.5 million users", "3.14 is pi", "2.0 release notes")).toEqual(["1 1.5 million users", "2 3.14 is pi", "3 2.0 release notes"]);
    expect(numbered("1.4.2 Fixed the save", "1.4.1 First")).toEqual(["1 1.4.2 Fixed the save", "2 1.4.1 First"]);
    expect(numbered("3.5mm jacks", "1.5 litre bottles")).toEqual(["1 3.5mm jacks", "2 1.5 litre bottles"]);
    // One added, one moved, one taken out, the first taken out; "3." as a person writes it.
    expect(numbered("1 Intro", "New", "2 Body")).toEqual(["1 Intro", "2 New", "3 Body"]);
    expect(numbered("2 Body", "1 Intro", "3 End")).toEqual(["1 Body", "2 Intro", "3 End"]);
    expect(numbered("1 Intro", "3 Design", "4 End")).toEqual(["1 Intro", "2 Design", "3 End"]);
    expect(numbered("2 Body", "3 More", "4 End")).toEqual(["1 Body", "2 More", "3 End"]);
    expect(numbered("1. Intro", "2. Body")).toEqual(["1 Intro", "2 Body"]);
    // Not sure: kept.
    expect(numbered("1 Intro", "3 little pigs")).toEqual(["1 Intro", "2 3 little pigs"]);
    const blocks = [heading("2024 roadmap", 2), heading("3 little pigs", 2)];
    expect(unnumberHeadings(blocks)).toBe(0);
    numberHeadings(blocks);
    expect(numberHeadings(blocks)).toBe(0);
    expect(unnumberHeadings(blocks)).toBe(2);
    expect(texts(blocks)).toEqual(["2:2024 roadmap", "2:3 little pigs"]);
  });

  test("a sub-heading's number is one when it is of its section", () => {
    const outline = (...lines: [number, string][]) => lines.map(([level, line]) => heading(line, level as 1 | 2 | 3));
    const after = (blocks: HeadingBlock[]) => (numberHeadings(blocks), blocks.map((block) => block.html));
    expect(after(outline([1, "1 Intro"], [2, "1.1 Cost"], [2, "1.5 million users"]))).toEqual(["1 Intro", "1.1 Cost", "1.2 1.5 million users"]);
    // The second section moved to the front with its own.
    expect(after(outline([1, "2 Body"], [2, "2.1 a"], [2, "2.2 b"], [1, "1 Intro"], [2, "1.1 c"]))).toEqual(["1 Body", "1.1 a", "1.2 b", "2 Intro", "2.1 c"]);
    // Versions under a heading without a number.
    const log = outline([1, "Changelog"], [2, "1.4 Spring"], [3, "1.4.2 Fixed"], [3, "1.4.1 First"]);
    expect(unnumberHeadings(log)).toBe(0);
  });

  test("numbered, numbered again and unnumbered, any headings are as they were", () => {
    let seed = 2;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const words = ["Alpha", "2024 plan", "3 pigs", "7 wolves", "1.5 million", "Beta 2", "100 days", "1.4.2 Fixed"];
    for (let i = 0; i < 3_000; i++) {
      const blocks = Array.from({ length: 1 + rand(6) }, () => heading(words[rand(words.length)]!, (1 + rand(3)) as 1 | 2 | 3));
      const before = texts(blocks);
      expect(unnumberHeadings(blocks)).toBe(0);
      numberHeadings(blocks);
      expect([before, numberHeadings(blocks)]).toEqual([before, 0]);
      unnumberHeadings(blocks);
      expect(texts(blocks)).toEqual(before);
    }
  });

  test("shifts levels only when every heading stays within 1 to 3", () => {
    const blocks = [heading("A", 1), heading("B", 2)];
    expect(shiftHeadings(blocks, -1)).toBe(false);
    expect(shiftHeadings(blocks, 1)).toBe(true);
    expect(texts(blocks)).toEqual(["2:A", "3:B"]);
    expect(shiftHeadings(blocks, 1)).toBe(false);
  });

  test("outline as Markdown, links to the headings, the heading near the caret", () => {
    const page = newPage("Design", [heading("Goals", 1), paragraph("p"), heading("A &amp; B", 2)]);
    expect(outlineMarkdown([page, newPage("", [])])).toBe("# Design\n## Goals\n### A & B\n\n# Untitled page\n");
    const links = headingLinks(page)!;
    expect(links.items.map((item) => [item.html, item.indent])).toEqual([
      [`<a href="#${page.blocks[0]!.id}">Goals</a>`, 0],
      [`<a href="#${page.blocks[2]!.id}">A &amp; B</a>`, 1],
    ]);
    expect(headingLinks(newPage("x", [paragraph("p")]))).toBeNull();
    expect(nearHeading(page.blocks, 1, 1)!.id).toBe(page.blocks[2]!.id);
    expect(nearHeading(page.blocks, 1, -1)!.id).toBe(page.blocks[0]!.id);
    expect(nearHeading(page.blocks, 2, 1)).toBeNull();
  });
});

describe("headings commands", () => {
  test("number, unnumber, promote, demote: one undo step each, this page or all", async () => {
    const { doc, page } = docWith([heading("One", 2), heading("Two", 3)]);
    const other = newPage("Other", [heading("Else", 1)]);
    doc.pages.push(other);
    const api = await activateAll(fakeApi({ doc }), plugin);
    await api.run("headings.number-page");
    expect(texts(page.blocks)).toEqual(["2:1 One", "3:1.1 Two"]);
    expect(texts(other.blocks)).toEqual(["1:Else"]);
    await api.run("headings.number-note");
    expect(texts(other.blocks)).toEqual(["1:1 Else"]);
    await api.run("headings.unnumber-page");
    expect(texts(page.blocks)).toEqual(["2:One", "3:Two"]);
    await api.run("headings.unnumber-note");
    expect(texts(other.blocks)).toEqual(["1:Else"]);
    await api.run("headings.promote");
    expect(texts(page.blocks)).toEqual(["1:One", "2:Two"]);
    await api.run("headings.demote");
    await api.run("headings.demote");
    expect(texts(page.blocks)).toEqual(["2:One", "3:Two"]);
    expect(api.toasts.at(-1)!.message).toContain("already at level 3");
    expect(api.edits).toBe(6);
  });

  test("table of contents, links to headings, outlines, next and previous", async () => {
    const { doc, page } = docWith([heading("Goals", 1), paragraph("p"), heading("Risks", 2)], "Design");
    const api = await activateAll(fakeApi({ doc, caret: { blockId: page.blocks[1]!.id } }), plugin);
    await api.run("headings.toc");
    const toc = page.blocks[2] as ContentsBlock;
    expect(toc.kind).toBe("contents");
    expect(toc.entries.map((entry) => entry.text)).toEqual(["Design", "Goals"]);
    api.caretState.blockId = page.blocks[1]!.id;
    await api.run("headings.page-toc");
    expect((page.blocks[2] as ListBlock).items).toHaveLength(2);
    await api.run("headings.copy-outline-page");
    expect(api.clipboard).toBe("# Design\n## Goals\n### Risks\n");
    await api.run("headings.copy-outline-note");
    expect(api.clipboard).toBe("# Design\n## Goals\n### Risks\n");
    api.caretState.blockId = page.blocks[1]!.id;
    await api.run("headings.next");
    await api.run("headings.previous");
    expect(api.focused.map((f) => f.blockId)).toEqual([page.blocks.find((b) => b.kind === "heading" && b.html === "Risks")!.id, page.blocks[0]!.id]);
  });

  test("a page without headings says so", async () => {
    const api = await activateAll(fakeApi(), plugin);
    for (const id of ["number-page", "promote", "page-toc", "next"]) await api.run(`headings.${id}`);
    expect(api.toasts.map((t) => t.message)).toEqual(["No heading to change", "This page has no headings", "This page has no headings", "No heading below"]);
  });
});
