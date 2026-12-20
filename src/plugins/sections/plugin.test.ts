import { describe, expect, test } from "bun:test";
import { activateAll, docWith, fakeApi } from "../fakeapi";
import { heading, newPage, paragraph } from "../../shared/document";
import { cutSection, moveSection, sectionAt, sibling, sortSections } from "./sections";
import plugin from "./index";
import type { Block } from "../../shared/types";

const words = (blocks: Block[]) => blocks.map((b) => ("html" in b ? (b.kind === "heading" ? `${"#".repeat(b.level)} ${b.html}` : b.html) : b.kind));

function page() {
  return [
    paragraph("intro"),
    heading("Gamma", 1),
    paragraph("g"),
    heading("G2", 2),
    paragraph("g2"),
    heading("Alpha", 1),
    paragraph("a"),
    heading("Beta", 1),
    heading("B1", 2),
    heading("B0", 2),
  ];
}

describe("sections", () => {
  test("the section at a block, and its neighbours at the same level within the parent", () => {
    const blocks = page();
    expect(sectionAt(blocks, 0)).toBeNull();
    expect(sectionAt(blocks, 2)).toEqual({ start: 1, end: 5, level: 1 });
    expect(sectionAt(blocks, 4)).toEqual({ start: 3, end: 5, level: 2 });
    expect(sibling(blocks, sectionAt(blocks, 4)!, -1)).toBeNull();
    expect(sibling(blocks, sectionAt(blocks, 4)!, 1)).toBeNull();
    expect(sibling(blocks, sectionAt(blocks, 6)!, -1)).toEqual({ start: 1, end: 5, level: 1 });
    expect(sibling(blocks, sectionAt(blocks, 8)!, 1)).toEqual({ start: 9, end: 10, level: 2 });
  });

  test("moves a section past its neighbour, children and all", () => {
    expect(words(moveSection(page(), 2, 1)!)).toEqual(["intro", "# Alpha", "a", "# Gamma", "g", "## G2", "g2", "# Beta", "## B1", "## B0"]);
    expect(words(moveSection(page(), 9, -1)!)).toEqual(["intro", "# Gamma", "g", "## G2", "g2", "# Alpha", "a", "# Beta", "## B0", "## B1"]);
    expect(moveSection(page(), 2, -1)).toBeNull();
    expect(moveSection(page(), 0, 1)).toBeNull();
  });

  test("sorts the sections at a level within their parent; null when in order", () => {
    expect(words(sortSections(page(), 6)!)).toEqual(["intro", "# Alpha", "a", "# Beta", "## B1", "## B0", "# Gamma", "g", "## G2", "g2"]);
    expect(words(sortSections(page(), 8)!).slice(-2)).toEqual(["## B0", "## B1"]);
    expect(sortSections(page(), 4)).toBeNull();
    const sorted = sortSections(page(), 6)!;
    expect(sortSections(sorted, 2)).toBeNull();
    expect(words(sortSections(sorted, 2, true)!).filter((w) => w.startsWith("# "))).toEqual(["# Gamma", "# Beta", "# Alpha"]);
    expect(cutSection(page(), 2)!.section).toHaveLength(4);
  });
});

describe("sections commands", () => {
  test("up, down, sort, duplicate, delete, move to page: one undo step each", async () => {
    const blocks = page();
    const { doc, page: here } = docWith(blocks);
    const other = newPage("Other", [paragraph("o")]);
    doc.pages.push(other);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: blocks[6]!.id }, picks: [other.id] }), plugin);
    await api.run("sections.up");
    expect(words(here.blocks).slice(0, 3)).toEqual(["intro", "# Alpha", "a"]);
    await api.run("sections.down");
    expect(words(here.blocks).slice(0, 3)).toEqual(["intro", "# Gamma", "g"]);
    await api.run("sections.sort");
    expect(words(here.blocks).filter((w) => w.startsWith("# "))).toEqual(["# Alpha", "# Beta", "# Gamma"]);
    await api.run("sections.sort-desc");
    expect(words(here.blocks).filter((w) => w.startsWith("# "))).toEqual(["# Gamma", "# Beta", "# Alpha"]);
    await api.run("sections.duplicate");
    expect(words(here.blocks).filter((w) => w === "# Alpha")).toHaveLength(2);
    const copies = here.blocks.filter((b) => b.kind === "heading" && b.html === "Alpha");
    expect(copies[0]!.id).not.toBe(copies[1]!.id);
    await api.run("sections.delete");
    expect(words(here.blocks).filter((w) => w === "# Alpha")).toHaveLength(1);
    // The caret's block went with the section; put it in the copy.
    api.caretState.blockId = copies[1]!.id;
    await api.run("sections.move-to-page");
    expect(words(other.blocks)).toEqual(["o", "# Alpha", "a"]);
    expect(words(here.blocks)).not.toContain("# Alpha");
    expect(api.visited.at(-1)!.pageId).toBe(other.id);
    expect(api.edits).toBe(7);
  });

  test("outside a section, or at an edge, nothing changes", async () => {
    const blocks = page();
    const { doc } = docWith(blocks);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: blocks[0]!.id } }), plugin);
    await api.run("sections.up");
    api.caretState.blockId = blocks[2]!.id;
    await api.run("sections.up");
    await api.run("sections.move-to-page");
    expect(api.edits).toBe(0);
    expect(api.toasts.map((t) => t.message)).toEqual(["Put the caret under a heading first", "This is the first section at its level", "This note has no other page"]);
  });
});
