/**
 * The two blocks that show other pages, as Markdown: an embed as a quote
 * of what it shows, under a link to where that is, and a base as the
 * table (one for each group) of the pages it finds. Both are written as
 * they are at the export: Markdown has no block that looks them up.
 */
import { fieldLabel, hiddenText, printLimit, runBase } from "./bases";
import { embedPlainLines, embedText, embedTitle, pageTrail, resolveEmbed } from "./embeds";
import type { BaseBlock, DocPage, EmbedBlock, NoterDoc } from "./types";

/** What the Markdown writer lends: how it writes words, links and tables. */
export interface PageMarkdown {
  doc: NoterDoc;
  /** The page the block is on. */
  host: DocPage | null;
  /** Words as a line of their own. */
  line: (text: string) => string;
  cell: (text: string) => string;
  /** A link to a page of the note, or null when it is not part of the export. */
  link: (pageId: string, words: string) => string | null;
  table: (head: string[], rows: string[][]) => string;
}

export function embedMarkdown(block: EmbedBlock, md: PageMarkdown): string {
  const trail = pageTrail(md.host);
  const found = resolveEmbed(md.doc, block, trail);
  const lines = [md.line(embedText(md.doc, block))];
  if (found.status === "ok") {
    const link = md.link(found.page.id, embedTitle(md.doc, block));
    if (link) lines[0] = `↪ ${link}`;
    lines.push("", ...embedPlainLines(md.doc, block, trail).flatMap((text) => text.split("\n")).map((text) => md.line(text.trim())));
  }
  return lines.map((line) => (line ? `> ${line}` : ">")).join("\n");
}

export function baseMarkdown(block: BaseBlock, md: PageMarkdown): string {
  const result = runBase(md.doc, block, { hostPageId: md.host?.id ?? null, ...printLimit(block) });
  const parts = block.title ? [`**${md.line(block.title.trim())}**`] : [];
  const cell = (text: string) => md.cell(text.replace(/\s+/g, " "));
  if (!result.matched) parts.push("*No pages match.*");
  for (const group of result.matched ? result.groups : []) {
    if (block.groupBy) parts.push(`${cell(fieldLabel(block.groupBy))}: **${cell(group.label)}** (${group.count})`);
    const rows = group.rows.map((row) =>
      row.cells.map((text, at) => {
        const link = result.columns[at]!.key === "title" && !row.from ? md.link(row.pageId, row.title) : null;
        // The bar of a link would end the cell.
        return link ? link.replace(/\|/g, "\\|") : cell(text);
      }),
    );
    parts.push(md.table(result.columns.map((column) => cell(column.label)), rows));
  }
  const hidden = hiddenText(result);
  if (hidden) parts.push(hidden);
  return parts.join("\n\n");
}
