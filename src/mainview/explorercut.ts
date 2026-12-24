/**
 * Cut and paste in the explorer (task 161): Ctrl X on a row (or its
 * menu's Cut) marks what is to move — the picked rows when the row is
 * one of them — and Ctrl V on another row (or "Paste here") moves it
 * there, the way a file manager does:
 *
 *   pages     a directory takes them inside, a page beside it, the
 *             note's own row at its top level (one undo step);
 *   files     a folder takes them inside, a file into its folder, the
 *             vault's heading or empty space into the top folder (real
 *             moves on disk, with the links offered an update, and Undo).
 *
 * What is cut is only marked (the rows fade) until the paste; Esc, or a
 * second Ctrl X elsewhere, forgets it. Pages move within their own note.
 */
import { sameNote, type NoteKey } from "../shared/itemref";
import { pageRoots, pasteDropFor, vaultParent, vaultTops } from "../shared/treemoves";
import { toast } from "./dom";
import { activeNoteKey } from "./platform";
import { pages, paint, state } from "./state";
import { moveFiles } from "./vaultfiles";

type Cut = { kind: "pages"; note: NoteKey; ids: string[] } | { kind: "files"; paths: string[] };

let cut: Cut | null = null;

/** What is cut and waiting for a paste, if anything. */
export function currentCut(): Cut | null {
  return cut;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Marks pages of the note in front to be moved by the next paste. */
export function cutPages(ids: string[]): void {
  const roots = pageRoots(state.doc.pages, ids);
  if (!roots.length) return;
  cut = { kind: "pages", note: activeNoteKey(), ids: roots };
  toast(`Cut ${plural(roots.length, "page")} · Ctrl V on a directory, a page or the note's row moves ${roots.length === 1 ? "it" : "them"} there`, "info");
  paint("sidebar");
}

/** Marks vault files and folders to be moved by the next paste. */
export function cutFiles(paths: string[]): void {
  const tops = vaultTops(paths);
  if (!tops.length) return;
  cut = { kind: "files", paths: tops };
  toast(`Cut ${plural(tops.length, "item")} · Ctrl V on a folder moves ${tops.length === 1 ? "it" : "them"} there`, "info");
  paint("sidebar");
}

/** Forgets what was cut (Esc). Returns whether anything was. */
export function clearCut(): boolean {
  if (!cut) return false;
  cut = null;
  paint("sidebar");
  return true;
}

/** Whether a page of the note in front is cut (its row fades). */
export function isCutPage(pageId: string): boolean {
  return cut?.kind === "pages" && cut.ids.includes(pageId) && sameNote(cut.note, activeNoteKey());
}

/** Whether a vault path is cut (its row fades). */
export function isCutFile(path: string): boolean {
  return cut?.kind === "files" && cut.paths.includes(path);
}

/** Whether pages of the note in front wait for a paste. */
export function pagesCut(): boolean {
  return cut?.kind === "pages" && sameNote(cut.note, activeNoteKey());
}

/** Whether vault files wait for a paste. */
export function filesCut(): boolean {
  return cut?.kind === "files";
}

/**
 * Moves the cut pages to `targetId` (a directory: inside it; a page:
 * after it; null: the note's top level). One undo step; a refusal (a
 * directory into its own pages) says why and keeps the cut.
 */
export function pastePages(targetId: string | null): boolean {
  if (cut?.kind !== "pages") return false;
  if (!sameNote(cut.note, activeNoteKey())) {
    toast("Cut pages move within their own note: go back to it to paste them (or Copy page, then Paste, to bring a copy here)", "error");
    return false;
  }
  const ids = cut.ids.filter((id) => state.doc.pages.some((page) => page.id === id));
  if (!ids.length) {
    cut = null;
    return false;
  }
  const drop = pasteDropFor(state.doc.pages, targetId);
  const refused = pages.placeMany(ids, drop.targetId, drop.placement);
  if (refused) {
    toast(refused, "error");
    return false;
  }
  cut = null;
  const where = targetId === null ? "the top level" : `“${state.doc.pages.find((page) => page.id === targetId)?.title || "Untitled"}”`;
  toast(`Moved ${plural(ids.length, "page")} ${drop.placement === "inside" ? "into" : targetId === null ? "to" : "after"} ${where} · Ctrl Z undoes it`, "ok");
  paint("sidebar");
  return true;
}

/** Moves the cut vault files into `folder` (vaultfiles.ts: the links offered an update, and Undo). What did not move, or a question backed out of, stays cut. */
export async function pasteFiles(folder: string): Promise<boolean> {
  if (cut?.kind !== "files") return false;
  const pasted = cut;
  const { landed } = await moveFiles(pasted.paths, folder);
  // Unless something else was cut meanwhile.
  if (cut === pasted) {
    const left = pasted.paths.filter((path) => vaultParent(path) !== folder && !landed.some((move) => move.from === path));
    cut = left.length ? { kind: "files", paths: left } : null;
  }
  paint("sidebar");
  return true;
}
