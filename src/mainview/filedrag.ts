/**
 * Dragging vault files and folders in the explorer: where the pointer
 * aims, that folder marked with words saying so (red with why where they
 * can't go), what is dragged previewed in its place there (dropghost.ts),
 * and the drop, which vaultfiles.ts carries out.
 *
 * The rules are shared/treemoves.ts, the drag itself draglife.ts, the
 * rows explorertree.ts. Pages have their own (dnd.ts): they land next to
 * a page or inside it, files only in a folder.
 */
import { vaultBaseName, vaultDropRefusal, vaultLandsBefore, vaultMovers, vaultPasteFolder } from "../shared/treemoves";
import { beginDrag, clearMarks, endDrag, fadeDragged, holdOpen, leave, letGo, settle, takeDrags, type DraggedFile } from "./draglife";
import { childAt, hideGhosts, showGhosts, type Ghost } from "./dropghost";
import { explorerRows, type ExplorerRow } from "./explorertree";
import { moveFiles } from "./vaultfiles";

/** Where a drag over the vault would put things. */
interface Landing {
  into: string;
  /** The key of the row at the pointer; null on the vault's heading or below the rows (its top folder). */
  row: string | null;
  /** From where down the preview may move rows apart: those above the pointer stay put. */
  openFrom: number;
}

/** The vault as last drawn: its tree, its top folder, and how a folder in it is opened. */
interface VaultPlace {
  tree: HTMLElement;
  top: string;
  open(folder: string): void;
}

let place: VaultPlace | null = null;
let landing: Landing | null = null;

/** Starts dragging files and folders from the row `path`. */
export function startFileDrag(event: DragEvent, path: string, files: DraggedFile[]): void {
  const paths = files.map((file) => file.path);
  beginDrag(
    event,
    { type: "files", files },
    {
      faded: fading(paths),
      redraw: () => {
        if (!landing) return;
        // The row it is over may have moved, or be gone.
        const row = explorerRows().byKey(landing.row);
        if (row) landing.openFrom = bottomOf(row);
        mark(landing, files);
      },
      left: () => (landing = null),
    },
  );
  event.dataTransfer?.setData("text/plain", path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  fadeDragged();
}

/** The rows of `paths`, faded while they are on the move. */
const fading = (paths: string[]) => ({ rows: () => paths.map((moving) => explorerRows().byKey(`file:${moving}`)?.el), as: "vault__row--dragging" });

const bottomOf = (row: ExplorerRow) => (row.el ? row.el.offsetTop + row.el.offsetHeight : 0);

/**
 * Where the pointer is aiming: into the folder at it, or the folder
 * holding the file at it; on the vault's heading or below the last row,
 * the vault's top. Null over Open notes and the open note's pages.
 */
function landingAt({ tree, top }: VaultPlace, event: DragEvent): Landing | null {
  const under = event.target as Element | null;
  if (under?.closest?.(".explorer__open, .explorer__group--fold")) return null;
  if (under?.closest?.(".explorer__group--vault")) return { into: top, row: null, openFrom: 0 };
  const child = childAt(tree, event.clientY);
  const at = child === undefined ? under : child;
  if (at?.closest(".explorer__pages, .explorer__gap")) return null;
  const row = explorerRows().of(at);
  if (!row?.path) return { into: top, row: null, openFrom: Infinity };
  return { into: vaultPasteFolder(row.path, row.kind === "folder"), row: row.key, openFrom: bottomOf(row) };
}

/** Makes the vault's rows, heading and empty space (`vault.tree`, just drawn) take what is dragged from them. */
export function takeFileDrops(vault: VaultPlace): void {
  place = vault;
  takeDrags(vault.tree, ["files"], {
    over(event, { files }) {
      const at = landingAt(vault, event);
      if (!at) return leave();
      // Every row answers a drag from this tree, so nothing further out takes a drop it refuses.
      if (at.row) event.stopPropagation();
      const paths = files.map((file) => file.path);
      const refused = vaultDropRefusal(paths, at.into);
      // Where it already is: nothing to show (the drop would change nothing).
      if (!refused && !vaultMovers(paths, at.into).length) return leave();
      clearMarks();
      landing = at;
      mark(at, files);
      if (refused) {
        letGo();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
        return;
      }
      event.preventDefault();
      // Held over a shut folder, it opens: drop deeper.
      const row = explorerRows().byKey(at.row);
      if (row?.kind === "folder" && !row.expanded) holdOpen(row.key, () => vault.open(at.into));
      else letGo();
    },
    drop(event, { files }) {
      const at = landingAt(vault, event);
      if (!at) return;
      if (at.row) event.stopPropagation();
      const paths = files.map((file) => file.path);
      // Where it already is: nothing moves. A refusal still says why.
      if (!vaultDropRefusal(paths, at.into) && !vaultMovers(paths, at.into).length) return;
      event.preventDefault();
      const refused = vaultDropRefusal(paths, at.into);
      endDrag();
      const moved = moveFiles(paths, at.into);
      if (!refused) settle({ faded: fading(paths), redraw: () => mark(at, files) }, moved);
    },
  });
}

/** The folder a drop would land in, marked: its row (or the vault's heading), with words saying so; red with why where it can't go. */
function mark({ into, openFrom }: Landing, files: DraggedFile[]): void {
  if (!place) return;
  const { tree, top } = place;
  const why = vaultDropRefusal(files.map((file) => file.path), into);
  const atTop = into === top;
  const marked = atTop ? tree.querySelector<HTMLElement>(".explorer__group--vault") : explorerRows().byKey(`file:${into}`)?.el;
  if (marked) marked.dataset.drop = why ?? (atTop ? "Move to the top of the vault" : `Move into ${vaultBaseName(into)}`);
  (atTop ? tree : marked)?.classList.add(why ? "drop-no" : "drop-inside");
  if (why) hideGhosts();
  else showGhosts(tree, fileGhosts(place, into, files), openFrom);
}

/** What is dragged, where the explorer will list it in `folder`: folders first, then files, by name. */
function fileGhosts({ tree, top }: VaultPlace, folder: string, files: DraggedFile[]): Ghost[] {
  const list = explorerRows();
  const into = folder === top ? null : list.byKey(`file:${folder}`);
  if (!into && folder !== top) return [];
  const inside = (into ? list.under(into) : list.rows).flatMap((row) =>
    row.path && row.parent === into ? [{ row, name: vaultBaseName(row.path), kind: row.kind === "folder" ? ("folder" as const) : ("note" as const) }] : [],
  );
  // The end of the folder: the row after everything in it, or the words that end the list.
  const after = into && list.after(into, true);
  const end = after?.el ?? tree.querySelector<HTMLElement>(":scope > .vault__empty");
  const movers = vaultMovers(files.map((file) => file.path), folder);
  return movers.flatMap((path) => {
    const file = files.find((entry) => entry.path === path);
    const next = file && vaultLandsBefore(inside, file);
    // It lands out of sight, where no row is drawn: nothing to preview.
    if (!file || (next ? !next.row.el : after && !after.el)) return [];
    return [{ before: next?.row.el ?? end, depth: into ? into.depth + 1 : 0, icon: file.icon, title: file.title }];
  });
}
