/**
 * "Apply template…" (docs/PLATFORM.md, "Integration matrix", Templates):
 * a template's content poured into pages that already exist.
 *
 *   - Its blocks go at the end of the page, or at the start, as fresh
 *     copies (`copyBlocks`: new ids, so applying twice is fine). A page
 *     that holds nothing but one empty paragraph takes them in its place.
 *   - Its properties are merged in: a key the page lacks is added, a key
 *     the page has with no value takes the template's value, two lists
 *     are joined, and a value the page already has is kept.
 *
 * DOM-free: the view applies it inside one `edit`, so the whole apply,
 * over any number of pages, is one undo step.
 */
import { copyBlocks } from "./document";
import type { Block, DocPage, PageProperty } from "./types";

export type TemplatePlace = "start" | "end";

/** What a template brings: its first page's blocks and properties. */
export interface TemplateContent {
  blocks: Block[];
  properties: PageProperty[];
}

export interface ApplyResult {
  /** Blocks added. */
  blocks: number;
  /** Properties added or filled in. */
  properties: number;
}

/** The content of a template's pages: the first (top) page's, which is the page a template makes. */
export function templateContent(pages: readonly DocPage[]): TemplateContent | null {
  const first = pages[0];
  return first ? { blocks: first.blocks, properties: first.properties ?? [] } : null;
}

function emptyValue(value: PageProperty["value"]): boolean {
  return value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

function copyValue(value: PageProperty["value"]): PageProperty["value"] {
  return Array.isArray(value) ? [...value] : value;
}

/** Merges `incoming` into `into` (changed in place); answers how many were added or filled in. */
export function mergeProperties(into: PageProperty[], incoming: readonly PageProperty[]): number {
  let changed = 0;
  for (const property of incoming) {
    const key = property.key.trim();
    if (!key) continue;
    const own = into.find((entry) => entry.key.trim().toLowerCase() === key.toLowerCase());
    if (!own) {
      into.push({ key: property.key, type: property.type, value: copyValue(property.value) });
      changed += 1;
    } else if (emptyValue(own.value) && !emptyValue(property.value)) {
      own.value = copyValue(property.value);
      changed += 1;
    } else if (Array.isArray(own.value) && Array.isArray(property.value)) {
      const extra = property.value.filter((entry) => !(own.value as string[]).includes(entry));
      if (extra.length) {
        own.value = [...own.value, ...extra];
        changed += 1;
      }
    }
  }
  return changed;
}

/** A page with nothing in it but one empty paragraph (a new page). */
function blankPage(page: DocPage): boolean {
  if (page.blocks.length !== 1) return false;
  const only = page.blocks[0]!;
  return only.kind === "paragraph" && !only.html.replace(/<br\s*\/?>/g, "").trim();
}

/** Applies a template's content to one page (changed in place). */
export function applyTemplate(page: DocPage, content: TemplateContent, place: TemplatePlace): ApplyResult {
  const blocks = copyBlocks(content.blocks);
  if (blocks.length) {
    if (blankPage(page)) page.blocks = blocks;
    else if (place === "start") page.blocks.unshift(...blocks);
    else page.blocks.push(...blocks);
  }
  page.properties ??= [];
  return { blocks: blocks.length, properties: mergeProperties(page.properties, content.properties) };
}
