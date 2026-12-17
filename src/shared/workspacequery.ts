/**
 * Two more questions the workspace index answers, for Analytics and the
 * graph view (docs/PLATFORM.md, service 5), next to the ones in
 * `workspaceindex.ts`:
 *
 *   pageFacts   one flat record per page in scope (dates, words, tags,
 *               links in and out, unresolved links, orphan or not): what
 *               the Analytics dashboard and the health checks
 *               (`vaulthealth.ts`) compute from, small enough to send
 *               over the RPC for a few thousand pages
 *   textSearch  which pages contain some words (every word, case- and
 *               accent-insensitive, as search does), with a snippet of
 *               the first match: the graph's Find over page text
 *   blockSnippet  the words around a block's first match of a text, for
 *               "Where it's mentioned"
 *
 * DOM-free and pure: the Bun side calls these with its cached workspace
 * and each note's search units.
 */
import type { ItemRef } from "./itemref";
import { snippetOf, words as wordsOf, type SearchUnit, type Snippet } from "./search";
import { pageNodeId, scopePages, type NoteEntry, type PageLink, type Workspace } from "./workspaceindex";

export interface PageFact {
  /** The graph node id (`refKey` of the page ref). */
  id: string;
  ref: Extract<ItemRef, { kind: "page" }>;
  title: string;
  noteTitle: string;
  path: string | null;
  /** The directories above it, outermost first. */
  trail: string[];
  /** A directory in its note's page tree. */
  folder: boolean;
  created?: string;
  updated?: string;
  /** Words in the body (the title's own words left out). */
  words: number;
  blocks: number;
  tags: string[];
  /** Distinct pages it links to or mentions (resolved). */
  linksOut: number;
  /** Distinct pages linking to or mentioning it, anywhere in the workspace. */
  inbound: number;
  /** No link or mention touches it, anywhere. */
  orphan: boolean;
  /** Links, mentions and embeds whose target was not found. */
  broken: { blockId: string; text: string }[];
  /** Review comment threads on it, open and resolved. */
  threads: { open: number; resolved: number };
}

/** The pages a set of refs covers (empty: every page), as flat facts, in reading order. */
export function pageFacts(ws: Workspace, refs: readonly ItemRef[]): PageFact[] {
  const scope = scopePages(ws, refs);
  const out: PageFact[] = [];
  const outCount = new Map<string, number>();
  for (const edge of ws.edges) outCount.set(edge.from, (outCount.get(edge.from) ?? 0) + 1);
  const sites = [...scope].map((id) => ws.pages.get(id)).filter((site) => !!site);
  sites.sort((a, b) => a.order - b.order);
  for (const site of sites) {
    const { entry, page } = site;
    const broken: PageFact["broken"] = [];
    const all: PageLink[] = [...page.links, ...page.mentions, ...page.embeds];
    for (const link of all) if (!ws.resolve(entry, link.to)) broken.push({ blockId: link.blockId, text: link.text });
    out.push({
      id: site.id,
      ref: { kind: "page", note: entry.note, pageId: page.pageId },
      title: page.title,
      noteTitle: entry.title,
      path: entry.path,
      trail: page.trail,
      folder: page.folder,
      created: page.created,
      updated: page.updated,
      words: Math.max(0, page.words - wordsOf(page.title).length),
      blocks: page.blockIds.length,
      tags: page.tags,
      linksOut: outCount.get(site.id) ?? 0,
      inbound: ws.inbound.get(site.id) ?? 0,
      orphan: !ws.neighbours.has(site.id),
      broken,
      threads: page.threads ?? { open: 0, resolved: 0 },
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Text search
 * ------------------------------------------------------------------ */

export interface TextHit {
  /** The page's graph node id. */
  id: string;
  ref: Extract<ItemRef, { kind: "page" }>;
  title: string;
  /** Units (the title, each block's text) on the page holding every word. */
  count: number;
  /** Where the first match is (null: the title). */
  blockId: string | null;
  snippet: Snippet;
}

/** Lower case without accents, as search compares. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Pages whose text holds every word of `query` within one unit (the
 * title, or one block's text); ranked by how many units match. `scope`
 * limits it to those node ids.
 */
export function textSearch(notes: readonly { entry: NoteEntry; units: readonly SearchUnit[] }[], query: string, options: { scope?: ReadonlySet<string> | null; limit?: number } = {}): { hits: TextHit[]; truncated: boolean } {
  const wanted = fold(query).split(/\s+/).filter(Boolean);
  if (!wanted.length) return { hits: [], truncated: false };
  const limit = Math.max(1, options.limit ?? 500);
  const byPage = new Map<string, TextHit>();
  for (const { entry, units } of notes) {
    const titles = new Map(entry.pages.map((page) => [page.pageId, page.title]));
    for (const unit of units) {
      const id = pageNodeId(entry.note, unit.pageId);
      if (options.scope && !options.scope.has(id)) continue;
      const text = fold(unit.text);
      if (!wanted.every((word) => text.includes(word))) continue;
      const known = byPage.get(id);
      if (known) {
        known.count += 1;
        continue;
      }
      // Folding can change lengths (ﬁ → fi), rarely: the snippet then falls back to the start.
      const at = text.indexOf(wanted[0]!);
      const span: [number, number] = text.length === unit.text.length && at >= 0 ? [at, at + wanted[0]!.length] : [0, 0];
      byPage.set(id, {
        id,
        ref: { kind: "page", note: entry.note, pageId: unit.pageId },
        title: titles.get(unit.pageId) ?? "",
        count: 1,
        blockId: unit.blockId,
        snippet: snippetOf(unit.text, span),
      });
    }
  }
  const hits = [...byPage.values()].sort((a, b) => b.count - a.count);
  return { hits: hits.slice(0, limit), truncated: hits.length > limit };
}

/** The words around the first match of `text` in a block's units, or null. */
export function blockSnippet(units: readonly SearchUnit[], blockId: string, text: string): Snippet | null {
  const needle = fold(text.trim());
  const own = units.filter((unit) => unit.blockId === blockId);
  for (const unit of own) {
    const folded = fold(unit.text);
    const at = needle ? folded.indexOf(needle) : -1;
    if (at >= 0 && folded.length === unit.text.length) return snippetOf(unit.text, [at, at + needle.length]);
  }
  return own[0] ? snippetOf(own[0].text, [0, 0]) : null;
}
