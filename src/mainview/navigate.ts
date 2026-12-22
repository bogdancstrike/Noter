import { findBlock, pageById } from "../shared/document";
import { pageIdOfHref } from "../shared/links";
import { activeNoteKey } from "./platform";
import { reveal } from "./reveal";
import { state } from "./state";

/**
 * Going to a page, or to one block of it, of the note in front: an
 * embed's header, a row of a base, a card of a board. A thin wrapper of
 * `reveal` (reveal.ts), which picks the page, scrolls the block into the
 * middle and flashes it.
 */
export function goTo(pageId: string | null, blockId: string | null = null): void {
  if (!pageId && !blockId) return;
  const note = activeNoteKey();
  void reveal(blockId ? { kind: "block", note, pageId: pageId ?? "", blockId } : { kind: "page", note, pageId: pageId! });
}

/**
 * Follows a link inside read-only markup (an embed's content, a base's
 * printed table): `#pg…` opens a page, `#<block id>` goes to the block.
 * Returns true when the href was one of ours.
 */
export function followHref(href: string | null): boolean {
  const pageId = pageIdOfHref(href);
  // Notes from before 2026-12-22 hold a few paragraphs whose id starts like a page's (diagram.ts `newId`).
  if (pageId && !(!pageById(state.doc, pageId) && findBlock(state.doc, pageId))) {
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
