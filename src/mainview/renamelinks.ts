/**
 * Link-safe rename: renaming a page, or renaming or moving a vault file
 * or folder, first counts the links that point to it and offers to
 * update them (docs/SEARCH.md, "Rename with links"):
 *
 *   Rename “Old” to “New”? 12 links in 4 notes point to it.
 *   [Update links] [Rename only] [Cancel]          (the list folds open)
 *
 * The edits come from `shared/renameplan.ts`: the open notes are planned
 * here from their live documents, the saved notes that are not open by
 * the back end (`planRenameInFiles`; for a page, only the notes the
 * workspace index says link to it). Updating goes through the same apply
 * as Replace across notes (`replaceacross.ts` `applyEdits`): open notes
 * through the editor, files atomically with a backup, and one Undo for
 * the lot. With no link pointing at it, a rename just happens.
 */
import type { NoteKey } from "../shared/itemref";
import { planFileMoves, planPageRename, renameCounts, type FileMove, type RenameSource, type TitleInVault } from "../shared/renameplan";
import { countLine, type NoteEdit } from "../shared/replaceplan";
import { vaultBaseName } from "../shared/treemoves";
import { h, modal, toast } from "./dom";
import { applyEdits } from "./replaceacross";
import { changeNote } from "./opennote";
import { allNotes, noteLabel, paint, rpc, type Session } from "./state";

type Choice = "update" | "only" | "cancel";

function openSources(): RenameSource[] {
  return allNotes().map((note) => ({ note: { path: note.path, noteId: note.id }, path: note.path, title: noteLabel(note), doc: note.doc }));
}

function openPaths(): string[] {
  return allNotes().flatMap((note) => (note.path ? [note.path] : []));
}

/** The link edits, in the open notes and the saved ones; `unchecked`: the back end could not say about the saved ones. */
interface Links {
  edits: NoteEdit[];
  unchecked: boolean;
}

/** `open` plans the open notes, told what the saved ones say of the page's title: another page may bear it. */
async function withDisk(open: (vault?: TitleInVault) => NoteEdit[], params: Parameters<typeof rpc.planRenameInFiles>[0]): Promise<Links> {
  try {
    const { edits, vault } = await rpc.planRenameInFiles(params);
    if (!Array.isArray(edits)) throw new Error("not a plan");
    // A note opened while the back end planned is planned as it is in its tab, not in its file too.
    const opened = new Set(openPaths());
    return { edits: [...open(vault), ...edits.filter((edit) => !edit.path || !opened.has(edit.path))], unchecked: false };
  } catch (error) {
    console.error("the links could not be checked", error);
    return { edits: open(), unchecked: true };
  }
}

/**
 * What to do about the links to what is renamed: asked when there are any,
 * and when it is not known. The count first, the list folded under it.
 */
async function askAboutLinks(what: string, from: string, to: string, { edits, unchecked }: Links, verb: "Rename" | "Move" = "Rename"): Promise<Choice> {
  if (!edits.length && !unchecked) return "only";
  const { links, notes } = renameCounts(edits);
  return new Promise((done) => {
    let answered = false;
    const answer = (choice: Choice, close: () => void) => {
      if (answered) return;
      answered = true;
      close();
      done(choice);
    };
    modal(
      `${verb} ${what}`,
      (close) => {
        const update = edits.length ? h("button.btn.btn--primary", { type: "button", text: "Update links", onClick: () => answer("update", close) }) : null;
        const only = h("button.btn", { type: "button", text: unchecked && !update ? `${verb} anyway` : `${verb} only`, onClick: () => answer("only", close) });
        const list = h(
          "ul.rename-links__list",
          {},
          ...edits.flatMap((edit) => [
            h("li.rename-links__note", { text: `${edit.title} (${edit.count})` }),
            ...edit.changes.flatMap((change) => (change.links ?? []).map((link) => h("li", { text: `${link.from}  →  ${link.to}` }))),
          ]),
        );
        setTimeout(() => (update ?? only).focus(), 20);
        return [
          h(
            "div.modal__body.rename-links",
            {},
            h("p", {}, `${verb} `, h("strong", { text: `“${from}”` }), " to ", h("strong", { text: `“${to}”` }), "?"),
            unchecked ? h("p", { text: `Links ${update ? "in the notes that are not open " : ""}could not be checked: some may still point to the old ${verb === "Move" ? "place" : "name"}.` }) : null,
            update ? h("p", { text: `${countLine(links, notes, "link")} ${links === 1 ? "points" : "point"} to it.` }) : null,
            update ? h("details", {}, h("summary", { text: "Show the links" }), list) : null,
          ),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", { type: "button", text: "Cancel", onClick: () => answer("cancel", close) }),
            only,
            update,
          ),
        ];
      },
      () => {
        if (!answered) {
          answered = true;
          done("cancel");
        }
      },
    );
  });
}

/* ------------------------------------------------------------------ *
 * Pages
 * ------------------------------------------------------------------ */

/**
 * Renames a page of `note` (inline, F2, the menu), offering to update the
 * links that name it by title first. The note may no longer be in front
 * when the answer comes: it is renamed there all the same.
 */
export async function renamePageWithLinks(note: Session, pageId: string, title: string): Promise<void> {
  const page = note.doc.pages.find((entry) => entry.id === pageId);
  const next = title.trim();
  if (!page || !next || page.title === next) return;
  const old = page.title;
  const noteKey: NoteKey = { path: note.path, noteId: note.id };
  const first = note.doc.pages.find((entry) => entry.title.trim().toLowerCase() === old.trim().toLowerCase())?.id === pageId;
  const target = { note: noteKey, pageId, noteTitle: note.doc.title || noteLabel(note), first };
  let links: Links = { edits: [], unchecked: false };
  if (old.trim()) links = await withDisk((vault) => planPageRename(openSources(), { ...target, vault }, old, next), { kind: "page", target, oldTitle: old, newTitle: next, exclude: openPaths() });
  const choice = await askAboutLinks("page", old, next, links);
  if (choice === "cancel") return;
  if (!allNotes().includes(note) || !note.doc.pages.some((entry) => entry.id === pageId)) {
    toast(`“${old}” is no longer open; nothing was renamed.`, "error");
    return;
  }
  changeNote(note, (doc) => {
    doc.pages.find((entry) => entry.id === pageId)!.title = next;
  });
  paint("sidebar", "chrome");
  if (choice === "update") await applyEdits(links.edits, `Update links to “${next}”`, "Updated", "link");
}

/* ------------------------------------------------------------------ *
 * Vault files and folders
 * ------------------------------------------------------------------ */

function planMoves(moves: FileMove[]): Promise<Links> {
  return withDisk(() => planFileMoves(openSources(), moves), { kind: "files", moves, exclude: openPaths() });
}

/**
 * Renames or moves vault files and folders (`moves`, from → where they
 * are expected to land), offering to update the links to them first.
 * `perform` does the move and answers where each really landed (null:
 * it failed, and said so). Links are planned again when a name came out
 * different from the one expected. True when something moved: not when the
 * person backed out.
 */
export async function moveWithLinks(moves: FileMove[], perform: () => Promise<FileMove[] | null>, verb: "Rename" | "Move" = "Rename"): Promise<boolean> {
  const links = await planMoves(moves);
  const one = moves.length === 1 ? moves[0]! : null;
  const from = one ? vaultBaseName(one.from) : `${moves.length} items`;
  const to = one ? (verb === "Move" ? one.to : vaultBaseName(one.to)) : "their new places";
  const choice = await askAboutLinks(from, from, to, links, verb);
  if (choice === "cancel") return false;
  const landed = await perform();
  if (!landed?.length) return false;
  const real = landed.filter((move) => move.from !== move.to);
  if (choice === "only" || !real.length) return true;
  const same = real.length === moves.length && real.every((move, at) => move.to === moves[at]?.to && move.from === moves[at]?.from);
  // Planned again when a name came out different (the disk's rules for names).
  const final = same ? links : await planMoves(real);
  if (!same && final.unchecked) toast("Some links could not be checked, and may still point to the old name.", "error");
  if (final.edits.length) await applyEdits(final.edits, `Update links after ${verb.toLowerCase()}`, "Updated", "link");
  return true;
}
