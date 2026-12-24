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
import { activeNote, allNotes, noteLabel, pages, rpc } from "./state";

type Choice = "update" | "only" | "cancel";

function openSources(): RenameSource[] {
  return allNotes().map((note) => ({ note: { path: note.path, noteId: note.id }, path: note.path, title: noteLabel(note), doc: note.doc }));
}

function openPaths(): string[] {
  return allNotes().flatMap((note) => (note.path ? [note.path] : []));
}

/** The link edits in the saved notes (none when the back end cannot say), and what the vault says of a page's title. */
async function planOnDisk(params: Parameters<typeof rpc.planRenameInFiles>[0]): Promise<{ edits: NoteEdit[]; vault?: TitleInVault }> {
  try {
    const result = await rpc.planRenameInFiles(params);
    return { edits: Array.isArray(result?.edits) ? result.edits : [], vault: result?.vault };
  } catch {
    return { edits: [] };
  }
}

/** The dialog: the count first, the list folded under it. */
function askAboutLinks(what: string, from: string, to: string, edits: readonly NoteEdit[], onlyLabel: string): Promise<Choice> {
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
      `Rename ${what}`,
      (close) => {
        const update = h("button.btn.btn--primary", { type: "button", text: "Update links", onClick: () => answer("update", close) });
        const list = h(
          "ul.rename-links__list",
          {},
          ...edits.flatMap((edit) => [
            h("li.rename-links__note", { text: `${edit.title} (${edit.count})` }),
            ...edit.changes.flatMap((change) => (change.links ?? []).map((link) => h("li", { text: `${link.from}  →  ${link.to}` }))),
          ]),
        );
        setTimeout(() => update.focus(), 20);
        return [
          h(
            "div.modal__body.rename-links",
            {},
            h("p", {}, "Rename ", h("strong", { text: `“${from}”` }), " to ", h("strong", { text: `“${to}”` }), "?"),
            h("p", { text: `${countLine(links, notes, "link")} ${links === 1 ? "points" : "point"} to it.` }),
            h("details", {}, h("summary", { text: "Show the links" }), list),
          ),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", { type: "button", text: "Cancel", onClick: () => answer("cancel", close) }),
            h("button.btn", { type: "button", text: onlyLabel, onClick: () => answer("only", close) }),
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
 * Renames a page of the note in front (inline, F2, the menu), offering
 * to update the links that name it by title first.
 */
export async function renamePageWithLinks(pageId: string, title: string): Promise<void> {
  const note = activeNote();
  const page = note.doc.pages.find((entry) => entry.id === pageId);
  const next = title.trim();
  if (!page || !next || page.title === next) return;
  const old = page.title;
  const noteKey: NoteKey = { path: note.path, noteId: note.id };
  const first = note.doc.pages.find((entry) => entry.title.trim().toLowerCase() === old.trim().toLowerCase())?.id === pageId;
  const target = { note: noteKey, pageId, noteTitle: note.doc.title || noteLabel(note), first };
  let edits: NoteEdit[] = [];
  if (old.trim()) {
    const saved = await planOnDisk({ kind: "page", target, oldTitle: old, newTitle: next, exclude: openPaths() });
    edits = [...planPageRename(openSources(), { ...target, vault: saved.vault }, old, next), ...saved.edits];
  }
  if (!edits.length) {
    pages.rename(pageId, next);
    return;
  }
  const choice = await askAboutLinks("page", old, next, edits, "Rename only");
  if (choice === "cancel") return;
  // The note in front may have changed while the dialog was up.
  if (activeNote().id !== note.id || !note.doc.pages.some((entry) => entry.id === pageId)) {
    toast("The note changed while the dialog was open; nothing was renamed.", "error");
    return;
  }
  pages.rename(pageId, next);
  if (choice === "update") await applyEdits(edits, `Update links to “${next}”`, "Updated", "link");
}

/* ------------------------------------------------------------------ *
 * Vault files and folders
 * ------------------------------------------------------------------ */

async function planMoves(moves: FileMove[]): Promise<NoteEdit[]> {
  const edits = planFileMoves(openSources(), moves);
  edits.push(...(await planOnDisk({ kind: "files", moves, exclude: openPaths() })).edits);
  return edits;
}

/**
 * Renames or moves vault files and folders (`moves`, from → where they
 * are expected to land), offering to update the links to them first.
 * `perform` does the move and answers where each really landed (null:
 * it failed, and said so). Links are planned again when a name came out
 * different from the one expected.
 */
export async function moveWithLinks(moves: FileMove[], perform: () => Promise<FileMove[] | null>, verb: "Rename" | "Move" = "Rename"): Promise<void> {
  let edits: NoteEdit[] = [];
  try {
    edits = await planMoves(moves);
  } catch {
    edits = [];
  }
  if (!edits.length) {
    await perform();
    return;
  }
  const from = moves.length === 1 ? vaultBaseName(moves[0]!.from) : `${moves.length} items`;
  const to = moves.length === 1 ? (verb === "Move" ? moves[0]!.to : vaultBaseName(moves[0]!.to)) : "their new places";
  const choice = await askAboutLinks(moves.length === 1 ? vaultBaseName(moves[0]!.from) : `${moves.length} items`, from, to, edits, `${verb} only`);
  if (choice === "cancel") return;
  const landed = await perform();
  if (!landed || choice === "only") return;
  const real = landed.filter((move) => move.from !== move.to);
  if (!real.length) return;
  const same = real.length === moves.length && real.every((move, at) => move.to === moves[at]?.to && move.from === moves[at]?.from);
  // Planned again when a name came out different (the disk's rules for names).
  const final = same ? edits : await planMoves(real);
  if (final.length) await applyEdits(final, `Update links after ${verb.toLowerCase()}`, "Updated", "link");
}
