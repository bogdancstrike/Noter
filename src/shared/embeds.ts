/**
 * Embeds: another page, or one block of it, shown in place (Obsidian's
 * `![[note]]`, `![[note#heading]]`, `![[note#^block]]`).
 *
 * An `embed` block stores a reference — a page id and, optionally, a
 * block id — and nothing else. What it shows is looked up here every
 * time it is drawn, so it is always the target as it is now, in the
 * editor, in the saved file and in the PDF alike.
 *
 * Three things can go wrong with a reference, and each has a state of
 * its own rather than an exception:
 *
 *   unset     the block was inserted and no target picked yet
 *   missing   the page or the block it named has since been deleted
 *   loop      showing it would show itself: a page embedding itself,
 *             or two embeds embedding each other
 *
 * Loops are found with a trail: the pages and embeds being drawn on the
 * way down. Whoever draws an embed passes the trail it is drawing inside
 * and gets back the trail to draw the target's blocks with.
 *
 * DOM-free; the markup lives with the other block markup in `blocks.ts`.
 */
import { blockSummary, findBlock, pageById } from "./document";
import { safeId } from "./encode";
import type { Block, DocPage, EmbedBlock, NoterDoc } from "./types";

/** Embeds inside embeds stop here even without a loop, so a long chain cannot run away. */
export const MAX_EMBED_DEPTH = 4;

export type EmbedResolution =
  | { status: "unset" }
  | { status: "missing-page" }
  | { status: "missing-block"; page: DocPage }
  | { status: "loop"; page: DocPage; block: Block | null }
  | { status: "too-deep"; page: DocPage; block: Block | null }
  | {
      status: "ok";
      page: DocPage;
      /** The block embedded, or null for the whole page. */
      block: Block | null;
      /** What to draw: the one block, or every block of the page. */
      blocks: Block[];
      /** The trail to draw `blocks` with. */
      trail: string[];
    };

/** The trail a page starts with: drawing a page is already inside it. */
export function pageTrail(page: Pick<DocPage, "id"> | null): string[] {
  return page ? [`page:${page.id}`] : [];
}

/**
 * Looks an embed up. `trail` is what is being drawn around it — at
 * least the page the embed sits on (see `pageTrail`).
 */
export function resolveEmbed(doc: NoterDoc, embed: EmbedBlock, trail: string[] = []): EmbedResolution {
  if (!embed.pageId) return { status: "unset" };
  const page = pageById(doc, embed.pageId);
  if (!page) return { status: "missing-page" };
  let block: Block | null = null;
  let home = page;
  if (embed.blockId) {
    const site = findBlock(doc, embed.blockId);
    // A block moved to another page is still the block that was meant.
    if (!site) return { status: "missing-block", page };
    block = site.block;
    home = site.page;
  }
  const self = `embed:${embed.id}`;
  const loops = block
    ? trail.includes(`embed:${block.id}`) || block.id === embed.id
    : trail.includes(`page:${page.id}`);
  if (loops || trail.includes(self)) return { status: "loop", page, block };
  const depth = trail.filter((entry) => entry.startsWith("embed:")).length;
  if (depth >= MAX_EMBED_DEPTH) return { status: "too-deep", page, block };
  const next = [...trail, self, ...(block ? [] : [`page:${page.id}`])];
  return { status: "ok", page: home, block, blocks: block ? [block] : page.blocks, trail: next };
}

/** "Page title", or "Page title › what the block says", for the header and the pickers. */
export function embedTitle(doc: NoterDoc, embed: EmbedBlock): string {
  if (!embed.pageId) return "Nothing picked yet";
  const page = pageById(doc, embed.pageId);
  if (!page) return "A page that no longer exists";
  const title = page.title || "Untitled page";
  if (!embed.blockId) return title;
  const site = findBlock(doc, embed.blockId);
  if (!site) return `${title} › a block that no longer exists`;
  return `${site.page.title || "Untitled page"} › ${blockLabel(site.block)}`;
}

/** A block in a few words: its text, or what kind of block it is. */
export function blockLabel(block: Block, max = 60): string {
  const text = block.kind === "embed" || block.kind === "base" ? "" : blockSummary(block).trim();
  const fallback =
    block.kind === "embed" ? "an embed" : block.kind === "base" ? (block.title || "a base") : `a ${block.kind}`;
  const words = text || fallback;
  return words.length > max ? `${words.slice(0, max - 1)}…` : words;
}

/** The embed as one line of text, for Word, Markdown and plain-text copies. */
export function embedText(doc: NoterDoc | null, embed: EmbedBlock): string {
  if (!doc) return "↪ Embedded content";
  return `↪ ${embedTitle(doc, embed)}`;
}

/**
 * The plain words an embed stands for, for exporters that cannot draw
 * one (Markdown): the target's block summaries, one per line, or the
 * header line when it cannot be resolved.
 */
export function embedPlainLines(doc: NoterDoc, embed: EmbedBlock, trail: string[] = []): string[] {
  const found = resolveEmbed(doc, embed, trail);
  if (found.status !== "ok") return [embedText(doc, embed)];
  return found.blocks
    .map((block) => (block.kind === "embed" ? embedText(doc, block) : blockSummary(block)))
    .filter(Boolean);
}

/** Every embed in the note that points at this page (or a block of it). */
export function embedsOf(doc: NoterDoc, pageId: string): { page: DocPage; block: EmbedBlock }[] {
  const out: { page: DocPage; block: EmbedBlock }[] = [];
  const blockIds = new Set(pageById(doc, pageId)?.blocks.map((block) => block.id) ?? []);
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "embed") continue;
      if (block.pageId === pageId || (block.blockId && blockIds.has(block.blockId))) out.push({ page, block });
    }
  }
  return out;
}

/** Reads an embed from disk. A reference is kept even when its target is gone: it shows as broken. */
export function normalizeEmbed(raw: Record<string, unknown>, id: string): EmbedBlock {
  const ref = (value: unknown) => (typeof value === "string" && value.trim() ? safeId(value.trim()) : null);
  return { kind: "embed", id, pageId: ref(raw.pageId), blockId: ref(raw.blockId) };
}
