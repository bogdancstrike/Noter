/**
 * Headings as an outline: numbering them (1, 1.1, 1.1.1; which numbers are
 * already there is numbering.ts), shifting their levels, and the outline as Markdown or as a list of links.
 */
import { escapeHtml, plainText } from "../../shared/richtext";
import { list } from "../../shared/document";
import { numberedAmong, placesOf, withoutNumber } from "./numbering";
import type { Block, DocPage, HeadingBlock, ListBlock } from "../../shared/types";

function headings(blocks: Block[]): HeadingBlock[] {
  return blocks.filter((block): block is HeadingBlock => block.kind === "heading");
}

/**
 * Numbers a page's headings 1, 1.1, 1.1.1 (the shallowest level used
 * is the first number), replacing numbers already there. Returns how
 * many changed.
 */
export function numberHeadings(blocks: Block[]): number {
  const list = headings(blocks);
  const numbered = numberedAmong(list);
  let changed = 0;
  placesOf(list).forEach((place, i) => {
    const block = list[i]!;
    const before = block.html;
    block.html = `${place} ${(numbered.has(block) ? withoutNumber(before) : before).trimStart()}`;
    if (block.html !== before) changed += 1;
  });
  return changed;
}

/** Takes the numbers off a page's headings; how many had one. */
export function unnumberHeadings(blocks: Block[]): number {
  const numbered = numberedAmong(headings(blocks));
  for (const block of numbered) block.html = withoutNumber(block.html);
  return numbered.size;
}

/**
 * Moves every heading a level up (-1) or down (+1). Nothing changes,
 * and false comes back, when one would leave levels 1 to 3.
 */
export function shiftHeadings(blocks: Block[], by: -1 | 1): boolean {
  const list = headings(blocks);
  if (!list.length || list.some((block) => block.level + by < 1 || block.level + by > 3)) return false;
  for (const block of list) block.level = (block.level + by) as 1 | 2 | 3;
  return true;
}

/** The outline as Markdown: the page as `#`, its headings one level deeper each. */
export function outlineMarkdown(pages: DocPage[]): string {
  const lines: string[] = [];
  for (const page of pages) {
    lines.push(`# ${page.title || "Untitled page"}`);
    for (const block of headings(page.blocks)) {
      const text = plainText(block.html).trim();
      if (text) lines.push(`${"#".repeat(block.level + 1)} ${text}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd() + "\n";
}

/** A bullet list linking to each heading of the page, nested by level. Null when it has none. */
export function headingLinks(page: DocPage): ListBlock | null {
  const list_ = headings(page.blocks).filter((block) => plainText(block.html).trim());
  if (!list_.length) return null;
  const top = Math.min(...list_.map((block) => block.level));
  const block = list("bullet", list_.map((heading) => `<a href="#${escapeHtml(heading.id)}">${escapeHtml(plainText(heading.html).trim())}</a>`));
  block.items.forEach((item, index) => (item.indent = list_[index]!.level - top));
  return block;
}

/** The heading after (+1) or before (-1) the block at `index`, or null. */
export function nearHeading(blocks: Block[], index: number, way: 1 | -1): HeadingBlock | null {
  for (let i = index + way; i >= 0 && i < blocks.length; i += way) {
    const block = blocks[i]!;
    if (block.kind === "heading") return block;
  }
  return null;
}
