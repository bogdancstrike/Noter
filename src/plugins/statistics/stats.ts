/**
 * Note and page statistics (Obsidian's Vault Statistics and Better Word
 * Count): words, reading time, blocks by kind, links, tags, to-dos and
 * code languages. DOM-free, tested in stats.test.ts.
 */
import { blockLabel } from "../../shared/document";
import { outgoingLinks, pageIds } from "../../shared/links";
import { isFolder } from "../../shared/pagetree";
import { escapeHtml } from "../../shared/richtext";
import { pageTags } from "../../shared/tags";
import type { DocPage, NoterDoc } from "../../shared/types";
import { blocksText, textStats } from "../word-count/count";

export interface Stats {
  pages: number;
  directories: number;
  blocks: number;
  /** Blocks by label ("Paragraph", "Table" …), most first. */
  kinds: [string, number][];
  words: number;
  characters: number;
  readingMinutes: number;
  /** Links from these pages to pages of the note. */
  links: number;
  /** Distinct tags (case-insensitive). */
  tags: number;
  todosDone: number;
  todosTotal: number;
  /** Code blocks by language ("plain" for none), most first. */
  languages: [string, number][];
}

function ranked(counts: Map<string, number>): [string, number][] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Statistics over some pages of a note (all of them by default). */
export function statsOf(doc: NoterDoc, pages: readonly DocPage[] = doc.pages): Stats {
  const kinds = new Map<string, number>();
  const languages = new Map<string, number>();
  const tags = new Set<string>();
  let blocks = 0;
  let links = 0;
  let todosDone = 0;
  let todosTotal = 0;
  const texts: string[] = [];
  const exists = pageIds(doc);
  for (const page of pages) {
    blocks += page.blocks.length;
    links += outgoingLinks(doc, page, exists).length;
    for (const tag of pageTags(page)) tags.add(tag.toLowerCase());
    texts.push(blocksText(page.blocks));
    for (const block of page.blocks) {
      const label = blockLabel(block);
      kinds.set(label, (kinds.get(label) ?? 0) + 1);
      if (block.kind === "code") {
        const language = block.language.trim() || "plain";
        languages.set(language, (languages.get(language) ?? 0) + 1);
      } else if (block.kind === "list" && block.style === "todo") {
        todosTotal += block.items.length;
        todosDone += block.items.filter((item) => item.done).length;
      }
    }
  }
  const text = textStats(texts.filter((part) => part.trim()).join("\n\n"));
  return {
    pages: pages.filter((page) => !isFolder(page)).length,
    directories: pages.filter(isFolder).length,
    blocks,
    kinds: ranked(kinds),
    words: text.words,
    characters: text.characters,
    readingMinutes: text.readingMinutes,
    links,
    tags: tags.size,
    todosDone,
    todosTotal,
    languages: ranked(languages),
  };
}

/** "4 min read", or null for a page with no words. */
export function readingTimeLabel(page: DocPage): string | null {
  const minutes = textStats(blocksText(page.blocks)).readingMinutes;
  return minutes ? `${minutes} min read` : null;
}

/** "3/7 done", or null for a page with no to-do items. */
export function todoLabel(page: DocPage): string | null {
  let done = 0;
  let total = 0;
  for (const block of page.blocks) {
    if (block.kind !== "list" || block.style !== "todo") continue;
    total += block.items.length;
    done += block.items.filter((item) => item.done).length;
  }
  return total ? `${done}/${total} done` : null;
}

const n = (value: number) => value.toLocaleString("en-US");

/** The statistics as a small HTML report (every value escaped). */
export function statsHtml(stats: Stats): string {
  const row = (label: string, value: string) => `<tr><th style="text-align:left;padding-right:1.5em">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
  const rows = [
    row("Pages", stats.directories ? `${n(stats.pages)} (and ${n(stats.directories)} directories)` : n(stats.pages)),
    row("Words", n(stats.words)),
    row("Characters", n(stats.characters)),
    row("Reading time", stats.readingMinutes ? `${n(stats.readingMinutes)} min` : "—"),
    row("Blocks", n(stats.blocks)),
    row("Links between pages", n(stats.links)),
    row("Tags", n(stats.tags)),
    row("To-dos", stats.todosTotal ? `${n(stats.todosDone)} of ${n(stats.todosTotal)} done (${Math.round((stats.todosDone / stats.todosTotal) * 100)}%)` : "—"),
  ];
  const list = (title: string, entries: [string, number][]) =>
    entries.length
      ? `<h4>${escapeHtml(title)}</h4><table>${entries.map(([label, count]) => row(label, n(count))).join("")}</table>`
      : "";
  return `<table>${rows.join("")}</table>${list("Blocks by kind", stats.kinds)}${list("Code by language", stats.languages)}`;
}
