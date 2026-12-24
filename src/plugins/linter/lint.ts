/**
 * The page linter (after Obsidian's Linter): finds untidy spots in a
 * page's blocks and fixes the ones that have one right answer. Pure and
 * DOM-free: `lintBlocks` reports, `fixBlocks` returns fixed copies and
 * never changes its input. Tested in lint.test.ts.
 */
import { decodeEntities } from "../../shared/encode";
import { mapHtmlText } from "../../shared/htmltext";
import { isBlank, plainText } from "../../shared/richtext";
import type { Block } from "../../shared/types";

export type IssueKind =
  | "heading-skip"
  | "empty-heading"
  | "trailing-space"
  | "double-space"
  | "empty-run"
  | "empty-end"
  | "empty-item"
  | "empty-row"
  | "code-language"
  | "long-paragraph";

export interface Issue {
  kind: IssueKind;
  blockId: string;
  message: string;
  /** A few words of the block, to find it by. */
  text: string;
}

/** What each kind is called when fixes are counted. */
export const FIX_LABEL: Record<IssueKind, string> = {
  "heading-skip": "heading levels",
  "empty-heading": "empty headings",
  "trailing-space": "trailing spaces",
  "double-space": "double spaces",
  "empty-run": "runs of empty paragraphs",
  "empty-end": "empty paragraphs at the end",
  "empty-item": "empty list items",
  "empty-row": "empty table rows",
  "code-language": "code blocks without a language",
  "long-paragraph": "long paragraphs",
};

export const LONG_PARAGRAPH_WORDS = 300;

/** The words of a block's text fields (rich text), each as plain text with line breaks kept. */
function rawTexts(block: Block): string[] {
  const raw = (html: string) => decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""));
  switch (block.kind) {
    case "paragraph":
    case "heading":
    case "quote":
      return [raw(block.html)];
    case "list":
      return block.items.map((item) => raw(item.html));
    case "table":
      return block.rows.flatMap((row) => row.cells.map((cell) => raw(cell.html)));
    default:
      return [];
  }
}

const TRAILING = /[ \t\u00a0]+(?=\n|$)/;
const DOUBLE = /[^\s\u00a0][ \u00a0]{2,}(?=[^\s\u00a0])/;

/** A short label for a block: its first words, or its kind. */
export function snippet(block: Block): string {
  let text = "";
  if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote") text = plainText(block.html);
  else if (block.kind === "list") text = block.items.map((item) => plainText(item.html)).find(Boolean) ?? "";
  else if (block.kind === "code") text = block.text.trim().split("\n")[0] ?? "";
  else if (block.kind === "table") text = block.rows.flatMap((row) => row.cells.map((cell) => plainText(cell.html))).find(Boolean) ?? "";
  text = text.trim();
  if (!text) return `(${block.kind === "paragraph" ? "empty paragraph" : block.kind})`;
  return text.length > 48 ? `${text.slice(0, 47)}…` : text;
}

const blankParagraph = (block: Block | undefined) => block?.kind === "paragraph" && isBlank(block.html);

export function lintBlocks(blocks: readonly Block[]): Issue[] {
  const issues: Issue[] = [];
  const add = (kind: IssueKind, block: Block, message: string) => issues.push({ kind, blockId: block.id, message, text: snippet(block) });
  let previousLevel: number | null = null;
  let end = blocks.length;
  while (end > 1 && blankParagraph(blocks[end - 1])) end -= 1;
  blocks.forEach((block, index) => {
    if (block.kind === "heading") {
      if (isBlank(block.html)) add("empty-heading", block, "Empty heading");
      if (previousLevel !== null && block.level > previousLevel + 1) add("heading-skip", block, `H${block.level} after H${previousLevel}: skips a level`);
      previousLevel = block.level;
    }
    const texts = rawTexts(block);
    if (texts.some((text) => TRAILING.test(text))) add("trailing-space", block, "Spaces at the end of a line");
    if (texts.some((text) => DOUBLE.test(text))) add("double-space", block, "Two or more spaces between words");
    if (blankParagraph(block) && blankParagraph(blocks[index + 1]) && !blankParagraph(blocks[index - 1]) && index + 1 < end) {
      add("empty-run", block, "Several empty paragraphs in a row");
    }
    if (index === end && blankParagraph(block)) add("empty-end", block, "Empty paragraphs at the end of the page");
    if (block.kind === "list" && block.items.length > 1 && block.items.some((item) => isBlank(item.html))) add("empty-item", block, "Empty list items");
    if (block.kind === "table" && block.rows.length > 1 && block.rows.some((row) => row.cells.every((cell) => isBlank(cell.html)))) {
      add("empty-row", block, "Empty table rows");
    }
    if (block.kind === "code" && !block.language && block.text.trim()) add("code-language", block, "Code block without a language");
    if (block.kind === "paragraph") {
      const words = plainText(block.html).split(/\s+/).filter(Boolean).length;
      if (words > LONG_PARAGRAPH_WORDS) add("long-paragraph", block, `A long paragraph (${words} words)`);
    }
  });
  return issues;
}

/** Spaces before a line break or the end, outside tags, gone. */
export function trimTrailingHtml(html: string): string {
  return html.replace(/(?:[ \t\u00a0]|&nbsp;|&#160;)+(?=(?:<\/[a-z][a-z0-9]*>)*(?:<br\s*\/?>|$))/gi, "");
}

/** Runs of spaces between words made one. */
export function collapseSpacesHtml(html: string): string {
  return mapHtmlText(html, (text) => text.replace(/([^\s\u00a0])[ \u00a0]{2,}(?=[^\s\u00a0])/g, "$1 "));
}

export interface FixResult {
  blocks: Block[];
  /** How many of each kind were fixed (kinds with none are left out). */
  fixed: Partial<Record<IssueKind, number>>;
}

export function fixBlocks(input: readonly Block[]): FixResult {
  const fixed: Partial<Record<IssueKind, number>> = {};
  const count = (kind: IssueKind, by = 1) => (fixed[kind] = (fixed[kind] ?? 0) + by);
  const tidy = (html: string): string => {
    const trimmed = trimTrailingHtml(html);
    if (trimmed !== html) count("trailing-space");
    const collapsed = collapseSpacesHtml(trimmed);
    if (collapsed !== trimmed) count("double-space");
    return collapsed;
  };
  let blocks: Block[] = structuredClone(input) as Block[];

  // Headings: no empty ones, and no level skipped.
  let previousLevel: number | null = null;
  blocks = blocks.filter((block) => {
    if (block.kind !== "heading") return true;
    if (isBlank(block.html)) {
      count("empty-heading");
      return false;
    }
    if (previousLevel !== null && block.level > previousLevel + 1) {
      block.level = (previousLevel + 1) as 1 | 2 | 3;
      count("heading-skip");
    }
    previousLevel = block.level;
    return true;
  });

  // Words: trailing and double spaces; empty list items and table rows.
  for (const block of blocks) {
    if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote") block.html = tidy(block.html);
    else if (block.kind === "list") {
      for (const item of block.items) item.html = tidy(item.html);
      const kept = block.items.filter((item) => !isBlank(item.html));
      if (kept.length !== block.items.length && block.items.length > 1) {
        count("empty-item", block.items.length - Math.max(1, kept.length));
        block.items = kept.length ? kept : block.items.slice(0, 1);
      }
    } else if (block.kind === "table") {
      for (const row of block.rows) for (const cell of row.cells) cell.html = tidy(cell.html);
      const kept = block.rows.filter((row) => !row.cells.every((cell) => isBlank(cell.html)));
      if (kept.length !== block.rows.length && block.rows.length > 1) {
        count("empty-row", block.rows.length - Math.max(1, kept.length));
        block.rows = kept.length ? kept : block.rows.slice(0, 1);
      }
    }
  }

  // Empty paragraphs: one at most in a row, none at the end (but never no blocks at all).
  blocks = blocks.filter((block, index) => {
    if (!blankParagraph(block) || !blankParagraph(blocks[index - 1])) return true;
    count("empty-run");
    return false;
  });
  while (blocks.length > 1 && blankParagraph(blocks[blocks.length - 1])) {
    blocks.pop();
    count("empty-end");
  }
  return { blocks, fixed };
}

/** "3 trailing spaces, 1 heading levels" — or "" when nothing was fixed. */
export function describeFixes(fixed: Partial<Record<IssueKind, number>>): string {
  return (Object.entries(fixed) as [IssueKind, number][])
    .filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} × ${FIX_LABEL[kind]}`)
    .join(", ");
}
