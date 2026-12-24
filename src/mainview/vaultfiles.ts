/**
 * Vault files on disk: making, renaming, moving, trashing and undoing
 * them, whoever asks — a drag in the explorer, cut and paste
 * (explorercut.ts), "Move to…", a rename in place, the Delete action
 * (platform.ts). Everything such a step needs happens here:
 *
 *   - what cannot be done is refused with why (shared/treemoves.ts);
 *   - the links to what moves are counted first and offered an update
 *     (renamelinks.ts); Cancel there moves nothing;
 *   - the open notes follow: a tab saves to where its file is now, and a
 *     tab whose file went to the Trash is an unsaved note with no file;
 *   - a name already taken is never written over: the toast offers "Keep
 *     both"; what else failed says why, and the rest still moves;
 *   - the last move or rename can be undone, from its toast or with
 *     `undoLastFileMove` (Ctrl Z on a vault row).
 *
 * How the explorer shows it is not known here: it hands over a
 * `VaultFilesView` and is told each change (`FileChange`) as soon as the
 * disk has it, before the links are updated and the toast is shown.
 */
import { safeFileName } from "../shared/markdown";
import type { FileMove } from "../shared/renameplan";
import { vaultBaseName, vaultDropRefusal, vaultMovers, vaultParent, vaultTops } from "../shared/treemoves";
import { actionToast, toast } from "./dom";
import { inTurnAll } from "./inturn";
import { moveWithLinks } from "./renamelinks";
import { allNotes, noteFileMoved, noteLabel, paint, rpc } from "./state";

/** Something that changed on disk. Moves are from → where it really landed. */
export type FileChange =
  /** Moved into the folder `into`; no moves: every one of them failed. */
  | { kind: "moved"; moves: FileMove[]; into: string }
  | { kind: "renamed"; moves: FileMove[] }
  /** A move undone. */
  | { kind: "back"; moves: FileMove[] }
  | { kind: "made"; path: string; what: "note" | "folder"; into: string }
  | { kind: "trashed"; paths: string[] };

/** What the explorer gives this module. */
export interface VaultFilesView {
  /** The vault's top folder: a toast says "the top of Noter" rather than its name alone. */
  root(): string | null;
  /** Shows a change; waited for, so what follows finds the new rows. */
  changed(change: FileChange): Promise<void> | void;
}

let view: VaultFilesView = { root: () => null, changed: () => {} };

export function setVaultFilesView(next: VaultFilesView): void {
  view = next;
}

/** What came of a move. */
export interface MoveReport {
  /** What moved, and where it landed ("Name 2" when both are kept). */
  landed: FileMove[];
  /** The paths left where they were because their name is taken there. */
  clashes: string[];
  /** Why anything else did not move; empty when nothing failed. */
  failed: string;
}

/** Where `path` is after `from` became `to` (itself, or a folder it is in); null when it did not move. */
export function pathAfter(path: string, { from, to }: FileMove): string | null {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : null;
}

/**
 * Moves or trashes `path` between the saves of the open notes on or under
 * it: a save under way lands first, at the old path, and one asked for
 * meanwhile waits, then finds the new one.
 */
function betweenSaves<T>(path: string, work: () => Promise<T>): Promise<T> {
  return inTurnAll(allNotes().filter((note) => note.path && pathAfter(note.path, { from: path, to: path })), work);
}

/** Every open note whose file moved saves to where it is now (each tab, not only the one in front). */
function followTabs(move: FileMove): void {
  if (move.from === move.to) return;
  for (const note of allNotes()) {
    const next = note.path ? pathAfter(note.path, move) : null;
    if (next) noteFileMoved(note, next);
  }
  paint("chrome");
}

/* ------------------------------------------------------------------ *
 * Undo: one step, the last move or rename
 * ------------------------------------------------------------------ */

/** The last move or rename, for its toast's Undo and Ctrl Z on a vault row; one step, so an older toast's Undo goes with it. */
let lastUndo: (() => Promise<void>) | null = null;
let undoToast: HTMLElement | null = null;

function offerUndo(message: string, undo: () => Promise<void>): void {
  const once = async () => {
    if (lastUndo !== once) return;
    lastUndo = null;
    undoToast?.remove();
    undoToast = null;
    await undo();
  };
  lastUndo = once;
  undoToast?.remove();
  undoToast = actionToast(`${message} · Ctrl Z on a row undoes it`, "ok", [{ label: "Undo", run: () => void once() }]);
}

/** Undoes the last move or rename of files. Null when there is none; else settles once it is done. */
export function undoLastFileMove(): Promise<void> | null {
  return lastUndo ? lastUndo() : null;
}

/* ------------------------------------------------------------------ *
 * Moving
 * ------------------------------------------------------------------ */

/**
 * Moves vault files and folders into `folder` (a folder takes what is in
 * it along; what is already there stays). `keepBoth`: a name taken there
 * lands as "Name 2" instead of being refused.
 */
export async function moveFiles(paths: string[], folder: string, options: { keepBoth?: boolean } = {}): Promise<MoveReport> {
  const report: MoveReport = { landed: [], clashes: [], failed: "" };
  const refused = vaultDropRefusal(paths, folder);
  if (refused) {
    toast(refused, "error");
    return { ...report, failed: refused };
  }
  const movers = vaultMovers(paths, folder);
  if (!movers.length) return report;
  await moveWithLinks(
    movers.map((path) => ({ from: path, to: `${folder}/${vaultBaseName(path)}` })),
    async () => {
      for (const path of movers) {
        await betweenSaves(path, async () => {
          const result = await rpc.vaultMove({ path, folder, ...(options.keepBoth ? { keepBoth: true } : {}) });
          if (result.path) {
            const move = { from: path, to: result.path };
            report.landed.push(move);
            followTabs(move);
          } else if (/already has something called/.test(result.message)) report.clashes.push(path);
          else report.failed = result.message || "Could not move it";
        });
      }
      await view.changed({ kind: "moved", moves: report.landed, into: folder });
      return report.landed;
    },
    "Move",
  );
  const { landed, clashes, failed } = report;
  if (landed.length) {
    const what = landed.length === 1 ? vaultBaseName(landed[0]!.to) : `${landed.length} items`;
    const where = folder === view.root() ? `the top of ${vaultBaseName(folder)}` : vaultBaseName(folder);
    offerUndo(`Moved ${what} to ${where}`, () => moveBack(landed));
  }
  if (clashes.length) {
    actionToast(`${vaultBaseName(folder)} already has something called ${clashes.map(vaultBaseName).join(", ")}. Nothing was written over.`, "error", [
      { label: "Keep both", run: () => void moveFiles(clashes, folder, { keepBoth: true }) },
    ]);
  }
  if (failed) toast(failed, "error");
  return report;
}

/** Puts moved files back where they were (Undo), under their old names. */
async function moveBack(landed: FileMove[]): Promise<void> {
  const back = landed.map((move) => ({ from: move.to, to: move.from }));
  await moveWithLinks(
    back,
    async () => {
      const done: FileMove[] = [];
      for (const move of back) {
        await betweenSaves(move.from, async () => {
          const result = await rpc.vaultMove({ path: move.from, folder: vaultParent(move.to) });
          let at = result.path;
          if (!at) {
            toast(result.message || "Could not move it back", "error");
            return;
          }
          // Moved as "Name 2" (Keep both): its old name again.
          if (vaultBaseName(at) !== vaultBaseName(move.to)) {
            const renamed = await rpc.vaultRename({ path: at, name: vaultBaseName(move.to) });
            if (renamed.path) at = renamed.path;
          }
          followTabs({ from: move.from, to: at });
          done.push({ from: move.from, to: at });
        });
      }
      await view.changed({ kind: "back", moves: done });
      if (done.length) toast(`Moved ${done.length === 1 ? vaultBaseName(done[0]!.to) : `${done.length} items`} back`, "ok");
      return done;
    },
    "Move",
  );
}

/* ------------------------------------------------------------------ *
 * Renaming
 * ------------------------------------------------------------------ */

/** Where a rename will land, as the back end (native/src/rpc/wp2/vaultops.rs) names it (links are planned against it). */
function renamedPath(path: string, name: string, folder: boolean): string {
  const ending = folder ? "" : (/\.noter\.(html|json)$|\.(md|markdown|canvas)$/i.exec(vaultBaseName(path))?.[0] ?? "");
  let clean = safeFileName(name.trim());
  if (ending && !clean.toLowerCase().endsWith(ending.toLowerCase())) clean += ending;
  return `${vaultParent(path)}/${clean}`;
}

/** Renames a file or `folder` in its place; a file keeps its ending. Returns where it is now, or null when it was not renamed. */
export async function renameFile(path: string, name: string, folder: boolean): Promise<string | null> {
  const to = renamedPath(path, name, folder);
  if (to === path) return path;
  let landed: string | null = null;
  await moveWithLinks([{ from: path, to }], async () => {
    const result = await betweenSaves(path, async () => {
      const answer = await rpc.vaultRename({ path, name });
      if (answer.path) followTabs({ from: path, to: answer.path });
      return answer;
    });
    if (!result.path) {
      toast(result.message || "Could not rename it", "error");
      return null;
    }
    landed = result.path;
    const moves = [{ from: path, to: landed }];
    await view.changed({ kind: "renamed", moves });
    if (landed !== path) {
      const now = landed;
      offerUndo(`Renamed to ${vaultBaseName(now)}`, async () => void (await renameFile(now, vaultBaseName(path), folder)));
    }
    return moves;
  });
  return landed;
}

/* ------------------------------------------------------------------ *
 * Making and trashing
 * ------------------------------------------------------------------ */

/** Makes a note file or a folder in `folder` (a taken name gets a number). Returns its path, or null after saying why not. */
export async function makeFile(what: "note" | "folder", folder: string, name: string): Promise<string | null> {
  const result = await rpc.vaultCreate({ folder, kind: what, name });
  if (!result.path) {
    toast(result.message || "Could not create it", "error");
    return null;
  }
  await view.changed({ kind: "made", path: result.path, what, into: folder });
  return result.path;
}

/**
 * Moves vault files and folders to the Trash (after the confirmation the
 * Delete action asks). A note open in a tab stays open, unsaved and with
 * no file: closing it asks, and Save asks where, so it neither puts the
 * trashed file back nor writes over one restored from the Trash since.
 * Returns the paths that went.
 */
export async function trashFiles(paths: string[]): Promise<string[]> {
  const gone: string[] = [];
  const kept: string[] = [];
  let failed = "";
  for (const path of vaultTops(paths)) {
    await betweenSaves(path, async () => {
      const result = await rpc.vaultTrash({ path });
      if (!result.ok) {
        failed = result.message;
        return;
      }
      gone.push(path);
      for (const note of allNotes()) {
        if (!note.path || !pathAfter(note.path, { from: path, to: path })) continue;
        kept.push(noteLabel(note));
        noteFileMoved(note, null);
      }
    });
  }
  if (gone.length) toast(`Moved ${gone.length} item${gone.length === 1 ? "" : "s"} to the Trash`, "ok");
  if (kept.length) {
    paint("chrome");
    toast(`Still open, now unsaved: ${kept.join(", ")}`, "info");
  }
  if (failed) toast(failed, "error");
  await view.changed({ kind: "trashed", paths: gone });
  return gone;
}
