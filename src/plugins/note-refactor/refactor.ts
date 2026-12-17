/**
 * Note refactoring (after Obsidian's Note Refactor): text into a page of
 * its own, a page split at its headings, two pages merged. Pure: these
 * take and return plain data and never change their input. DOM-free,
 * tested in refactor.test.ts.
 */
import { list, newPage, paragraph } from "../../shared/document";
import { pageLinkHtml } from "../../shared/links";
import { escapeHtml, plainText } from "../../shared/richtext";
import type { Block, DocPage } from "../../shared/types";

/** A page title from text: its first line with words, trimmed to 80 characters; "" when there is none. */
export function titleFromText(text: string): string {
  const line = text.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean) ?? "";
  const clean = line.replace(/^#+\s*/, "").replace(/^[-*+]\s+/, "");
  return clean.length > 80 ? `${clean.slice(0, 79).trimEnd()}…` : clean;
}

/** Plain text as paragraphs: blank lines part them, single line breaks stay as breaks. */
export function textToBlocks(text: string): Block[] {
  const parts = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts.map((part) => paragraph(escapeHtml(part).replace(/\n/g, "<br>"))) : [paragraph()];
}

/** The index of a page and one past the last page under it. */
export function subtreeRange(pages: readonly DocPage[], pageId: string): { start: number; end: number } | null {
  const start = pages.findIndex((page) => page.id === pageId);
  if (start === -1) return null;
  let end = start + 1;
  while (end < pages.length && pages[end]!.level > pages[start]!.level) end += 1;
  return { start, end };
}

export interface Section {
  title: string;
  blocks: Block[];
}

/**
 * Cuts blocks at headings of `level` or above (an H1 also cuts when
 * splitting at H2): what comes before the first such heading, and one
 * section per heading, titled with its words (the heading itself goes,
 * as the page title takes its place).
 */
export function splitAtHeadings(blocks: readonly Block[], level: 1 | 2 | 3): { intro: Block[]; sections: Section[] } {
  const intro: Block[] = [];
  const sections: Section[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && block.level <= level) sections.push({ title: plainText(block.html) || "Untitled page", blocks: [] });
    else (sections.length ? sections[sections.length - 1]!.blocks : intro).push(structuredClone(block));
  }
  for (const section of sections) if (!section.blocks.length) section.blocks.push(paragraph());
  return { intro, sections };
}

/**
 * Splits a page at its headings: each section becomes a child page right
 * under it, and the page keeps its intro and a list of links to them.
 * Null when the page has no such heading.
 */
export function splitPage(pages: readonly DocPage[], pageId: string, level: 1 | 2 | 3): { pages: DocPage[]; created: DocPage[] } | null {
  const range = subtreeRange(pages, pageId);
  if (!range) return null;
  const page = pages[range.start]!;
  const { intro, sections } = splitAtHeadings(page.blocks, level);
  if (!sections.length) return null;
  const created = sections.map((section) => newPage(section.title, section.blocks, "content", page.level + 1));
  const links = list("bullet", created.map((child) => pageLinkHtml(child)));
  const kept: DocPage = { ...page, blocks: [...intro.filter((block) => !(block.kind === "paragraph" && !plainText(block.html))), links] };
  return { pages: [...pages.slice(0, range.start), kept, ...created, ...pages.slice(range.start + 1)], created };
}

/**
 * The page after `pageId` merged into it: its blocks appended, the page
 * gone. Refused (with a reason) when there is no next page or it has
 * pages under it.
 */
export function mergeNext(pages: readonly DocPage[], pageId: string): { pages: DocPage[]; merged: DocPage } | { error: string } {
  const at = pages.findIndex((page) => page.id === pageId);
  if (at === -1) return { error: "No such page" };
  const next = pages[at + 1];
  if (!next) return { error: "There is no page after this one" };
  if ((pages[at + 2]?.level ?? -1) > next.level) return { error: `“${next.title || "Untitled page"}” has pages under it: move them first` };
  const page = pages[at]!;
  const merged: DocPage = { ...page, blocks: [...page.blocks, ...structuredClone(next.blocks)] };
  return { pages: [...pages.slice(0, at), merged, ...pages.slice(at + 2)], merged: next };
}

/** `child` (a copy, one level below) inserted right under `parentId`, as its first child; at the end when there is no such page. */
export function withChildPage(pages: readonly DocPage[], parentId: string, child: DocPage): DocPage[] {
  const at = pages.findIndex((page) => page.id === parentId);
  if (at === -1) return [...pages, child];
  return [...pages.slice(0, at + 1), { ...child, level: pages[at]!.level + 1 }, ...pages.slice(at + 1)];
}
