/**
 * Markdown: tools for Markdown written as text (a code block, a plain
 * field): format tables (Obsidian's Advanced Tables), sort a list with
 * its sub-items, toggle task boxes, bullets ↔ numbers, renumber, move
 * headings a level, strip formatting. The transforms are in markdown.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import * as m from "./markdown";

const TOOLS: { id: string; title: string; keywords: string; fn: (text: string) => string }[] = [
  { id: "format-table", title: "Format table", keywords: "advanced tables align pipes pretty tidy columns", fn: m.formatTables },
  { id: "sort-list", title: "Sort list", keywords: "order items alphabetical natural children", fn: (text) => m.sortList(text) },
  { id: "sort-list-desc", title: "Sort list (Z→A)", keywords: "order items descending reverse", fn: (text) => m.sortList(text, true) },
  { id: "toggle-tasks", title: "Toggle task checkboxes", keywords: "todo checklist check done tick box", fn: m.toggleTasks },
  { id: "bullets-to-numbers", title: "Bullets → numbered list", keywords: "ordered numbers convert", fn: m.bulletsToNumbered },
  { id: "numbers-to-bullets", title: "Numbered → bullet list", keywords: "unordered bullets convert", fn: (text) => m.numberedToBullets(text) },
  { id: "renumber", title: "Renumber ordered list", keywords: "fix numbers sequence ordered", fn: m.renumberList },
  { id: "heading-up", title: "Heading level up (## → #)", keywords: "promote heading bigger", fn: (text) => m.shiftHeadings(text, -1) },
  { id: "heading-down", title: "Heading level down (# → ##)", keywords: "demote heading smaller", fn: (text) => m.shiftHeadings(text, 1) },
  { id: "strip", title: "Remove Markdown formatting", keywords: "plain text strip bold italic links clean", fn: m.stripMarkdown },
];

export default definePlugin({
  id: "markdown-text",
  name: "Markdown",
  version: "1.0.0",
  description: "Format Markdown tables, sort lists with their sub-items, toggle task boxes, renumber, shift headings, strip formatting.",

  activate(api) {
    for (const tool of TOOLS) {
      api.registerCommand({ id: tool.id, title: tool.title, keywords: `${tool.keywords} markdown md`, run: () => void transformText(api, tool.fn) });
    }
  },
});
