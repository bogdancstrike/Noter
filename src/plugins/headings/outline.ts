/**
 * Headings as an outline: numbering them (1, 1.1, 1.1.1), shifting their
 * levels, and the outline as Markdown or as a list of links.
 */
import { escapeHtml, plainText } from "../../shared/richtext";
import { list } from "../../shared/document";
import type { Block, DocPage, HeadingBlock, ListBlock } from "../../shared/types";

/** A number at the start of a heading: "2.1 ", "3. ", "3 ". */
const NUMBERED = /^(\s*)([1-9]\d*(?:\.[1-9]\d*)*\.?)(?:\s|&nbsp;)+/;
/** A plain number past this is a year or an amount, not a heading's place. */
const HIGHEST = 99;

function headings(blocks: Block[]): HeadingBlock[] {
  return blocks.filter((block): block is HeadingBlock => block.kind === "heading");
}

/** The plain number a heading starts with ("3 little pigs" → 3), or null. */
function plainNumber(block: HeadingBlock): number | null {
  const number = NUMBERED.exec(block.html)?.[2];
  return number && !number.includes(".") && Number(number) <= HIGHEST ? Number(number) : null;
}

/**
 * The headings whose first number is their place in the outline and not the
 * first word of what they say. One with a dot is ("2.1", "3."). A plain one
 * is when the headings of its level are counted: it is the first and says 1,
 * or most of them have a number, and these start at 1 or follow each other.
 */
function numberedAmong(all: HeadingBlock[]): Set<HeadingBlock> {
  const found = new Set(all.filter((block) => NUMBERED.exec(block.html)?.[2]?.includes(".")));
  for (const level of new Set(all.map((block) => block.level))) {
    const peers = all.filter((block) => block.level === level);
    const plain = peers.filter((block) => plainNumber(block) !== null);
    const numbers = plain.map((block) => plainNumber(block)!);
    const counted = plain.length > 1 && plain.length * 2 > peers.length && (numbers.includes(1) || numbers.every((n, i) => i === 0 || n === numbers[i - 1]! + 1));
    if (counted) plain.forEach((block) => found.add(block));
    else if (plainNumber(peers[0]!) === 1) found.add(peers[0]!);
  }
  return found;
}

const withoutNumber = (html: string) => html.replace(NUMBERED, "$1");

/**
 * Numbers a page's headings 1, 1.1, 1.1.1 (the shallowest level used
 * is the first number), replacing numbers already there. Returns how
 * many changed.
 */
export function numberHeadings(blocks: Block[]): number {
  const list = headings(blocks);
  if (!list.length) return 0;
  const top = Math.min(...list.map((block) => block.level));
  const counters = [0, 0, 0];
  let changed = 0;
  const numbered = numberedAmong(list);
  for (const block of list) {
    const depth = block.level - top;
    counters[depth]! += 1;
    for (let i = depth + 1; i < counters.length; i += 1) counters[i] = 0;
    const label = counters.slice(0, depth + 1).map((n) => Math.max(n, 1)).join(".");
    const before = block.html;
    const text = numbered.has(block) ? withoutNumber(before) : before;
    block.html = `${label} ${text.trimStart()}`;
    if (block.html !== before) changed += 1;
  }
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
