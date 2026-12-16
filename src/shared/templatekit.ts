/**
 * The template kit: the contract every note template meets, and the
 * small builders templates are written with.
 *
 * Templates themselves live in `notetemplates.ts` (the registry and the
 * everyday ones) and `archtemplates.ts` (architecture and engineering
 * documents). Both build pages only through these helpers and the
 * factories in `document.ts`, so every template is a well-formed note.
 */
import { list, newPage, paragraph, tableRow } from "./document";
import { coerce } from "./properties";
import type { Block, DocPage, NoterDoc, PageProperty, PropertyType, TableBlock, TableStyle } from "./types";
import { newId } from "./diagram";

/* ------------------------------------------------------------------ *
 * The template contract
 * ------------------------------------------------------------------ */

export type TemplateCategory = "Basics" | "Architecture" | "Engineering" | "Quality" | "Meetings" | "Planning" | "Personal";

export const TEMPLATE_CATEGORIES: TemplateCategory[] = [
  "Basics",
  "Architecture",
  "Engineering",
  "Quality",
  "Meetings",
  "Planning",
  "Personal",
];

/** What a template knows about the moment and the note it lands in. */
export interface TemplateContext {
  now: Date;
  /** The note the template's pages are being added to, if any. */
  into?: NoterDoc | null;
}

export interface TemplateResult {
  /** The note's title, when the template starts a new note. */
  title: string;
  /** The pages, in outline order; `level` makes their tree. */
  pages: DocPage[];
}

export interface NoteTemplate {
  id: string;
  name: string;
  description: string;
  /** A `lucide:` icon id. */
  icon: string;
  category: TemplateCategory;
  /** Extra words the gallery's filter matches. */
  keywords?: string[];
  build(context: TemplateContext): TemplateResult;
}

/* ------------------------------------------------------------------ *
 * Small helpers the templates share
 * ------------------------------------------------------------------ */

/** 2026-12-16 */
export function isoDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Wednesday, 16 December 2026 */
export function longDate(date: Date): string {
  return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

export function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** A coloured tag, as the rich-text vocabulary writes one. */
export function tag(text: string, colour: string): string {
  return `<span class="tag tag-${colour}">${text}</span>`;
}

/** A table filled in from rows of cell markup; the first row is the header. */
export function rows(cells: string[][], style: TableStyle = "grid"): TableBlock {
  return {
    kind: "table",
    id: newId("tb"),
    header: style !== "flat" && style !== "rows",
    style,
    rows: cells.map((row) => tableRow(row)),
  };
}

/** A two-column "field: value" table, the look a record's header wants. */
export function facts(entries: [string, string][]): TableBlock {
  return rows(entries.map(([label, value]) => [`<b>${label}</b>`, value]), "flat");
}

export function todo(items: string[]): Block {
  return list("todo", items);
}

export function page(title: string, blocks: Block[], level = 0): DocPage {
  return newPage(title, blocks, "content", level);
}

/**
 * The next number in a series of titled records ("ADR-003"), counting
 * the pages of the note the record is going into.
 */
export function nextNumber(doc: NoterDoc | null | undefined, prefix: string): string {
  const pattern = new RegExp(`^${prefix}-(\\d+)`, "i");
  let highest = 0;
  for (const entry of doc?.pages ?? []) {
    const match = pattern.exec(entry.title.trim());
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `${prefix}-${String(highest + 1).padStart(3, "0")}`;
}

/**
 * Typed page properties, written compactly: `props(["status", "text",
 * "proposed"], ["date", "date", "2026-12-16"])`. Values are coerced to
 * their type, so a template cannot store the wrong shape.
 */
export function props(...entries: [key: string, type: PropertyType, value: unknown][]): PageProperty[] {
  return entries.map(([key, type, value]) => ({ key, type, value: coerce(value, type) }));
}

/** A grey line of guidance: what to write here. Delete it once written. */
export function hint(text: string): Block {
  return paragraph(`<span class="c-grey"><i>${text}</i></span>`);
}

/** A page with properties. */
export function recordPage(title: string, properties: PageProperty[], blocks: Block[], level = 0): DocPage {
  return { ...page(title, blocks, level), properties };
}
