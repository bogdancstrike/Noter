import { findBlock, pageById } from "../shared/document";
import { pageIdOfHref } from "../shared/links";
import { pages, paint, state } from "./state";

/**
 * Going to a page, or to one block of it, from somewhere that is not
 * the sidebar: an embed's header, a row of a base, a dot in the graph.
 * The same moves the sidebar's outline makes — pick the page, mark the
 * block, scroll it into the middle.
 */
export function goTo(pageId: string | null, blockId: string | null = null): void {
  // A block may have moved since the reference was made; its page now is the one to open.
  const site = blockId ? findBlock(state.doc, blockId) : null;
  const target = site?.page.id ?? pageId;
  if (!target || !pageById(state.doc, target)) return;
  pages.select(target);
  if (!site) return;
  state.blockId = site.block.id;
  paint("doc");
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-block="${CSS.escape(site.block.id)}"]`);
    el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  });
}

/**
 * Follows a link inside read-only markup (an embed's content, a base's
 * printed table): `#pg…` opens a page, `#<block id>` goes to the block.
 * Returns true when the href was one of ours.
 */
export function followHref(href: string | null): boolean {
  const pageId = pageIdOfHref(href);
  if (pageId) {
    goTo(pageId);
    return true;
  }
  const id = /^#([\w-]+)$/.exec(href ?? "")?.[1];
  if (id && findBlock(state.doc, id)) {
    goTo(null, id);
    return true;
  }
  return false;
}
