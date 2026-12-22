/**
 * The app's side of the platform services (docs/PLATFORM.md): what
 * ties ItemRef, the Selection, the Actions and Reveal to the open notes.
 *
 * - Refs for what is open: `activeNoteKey`, `noteKeyOf`, `pageRef`,
 *   `fileRef`, `focusRef`, and `sessionFor` to find the tab a NoteKey
 *   names; `refTitle` resolves a ref to a live title for `refLabel`.
 * - `currentContext(surface)`: the ActionContext surfaces hand to
 *   `actionsFor` and `actionBarFor`.
 * - The selection bar at the explorer's foot (`selectionBar`), the menu
 *   for picked things (`selectionMenu`), and the extra entries a single
 *   row's own menu appends (`itemActionEntries`), so a right-click on
 *   one row and on several offer the same shared actions.
 * - `installPlatform(hooks)`: registers the core actions over the app
 *   (`CoreOps`), the palette's "Selection" group, and keeps the
 *   selection free of refs to pages and notes that are gone.
 * - `confirmDeleteDialog`: the one confirmation every delete of pages
 *   or files goes through (Cancel focused; Enter alone never deletes).
 */
import { findItem } from "../shared/blockitems";
import { newGraphPage } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { hasNote, noteFileName, sameNote, type ItemRef, type NoteKey } from "../shared/itemref";
import { ancestors, descendantCount, subtree } from "../shared/pagetree";
import { plainText } from "../shared/richtext";
import { vaultBaseName } from "../shared/treemoves";
import { actionBarFor, actionsFor, registerCoreActions, type ActionContext, type CoreOps } from "./actions";
import { addCommandSource } from "./commands";
import { h, menu, modal, toast, type MenuEntry } from "./dom";
import { formatShortcut } from "./keymap";
import { openGraph } from "./graphview";
import { reveal } from "./reveal";
import { clearSelection, pruneSelection, selection, selectModeOn, setSelectMode, type Surface } from "./selection";
import { moveSelectionInto } from "./sidebar";
import { allNotes, pages, state, tabs, type Session } from "./state";
import type { NoterDoc } from "../shared/types";
import { trashFiles } from "./vaultfiles";
import { movePathsInto } from "./vaultview";
import { exportNotesDialog } from "./vaultops";
import { workspacePages } from "./workspace";
import { describePicks, installItemActions, platformMenu } from "./itemactions";
import { installTemplateActions } from "./templategallery";

/* ------------------------------------------------------------------ *
 * Refs for what is open
 * ------------------------------------------------------------------ */

export function noteKeyOf(session: Session): NoteKey {
  return { path: session.path, noteId: session.id };
}

/** The note in front. */
/** A link to a page of another note, as a wikilink resolves it: `[[Note#Page]]`, or `[[Page]]` when the note has no name. */
export function crossNoteLink(noteTitle: string, pageTitle: string): string {
  return noteTitle.trim() ? `[[${noteTitle.trim()}#${pageTitle}]]` : `[[${pageTitle}]]`;
}

export function activeNoteKey(): NoteKey {
  return { path: state.path, noteId: tabs.activeId() };
}

/** The open tab a NoteKey names, or null when the note is not open. */
export function sessionFor(note: NoteKey): Session | null {
  return allNotes().find((session) => sameNote(noteKeyOf(session), note)) ?? null;
}

/** A page of the note in front (or of `note`). */
export function pageRef(pageId: string, note: NoteKey = activeNoteKey()): ItemRef {
  return { kind: "page", note, pageId };
}

/** A vault row: a folder, or a note file (with its tab's id when it is open). */
export function fileRef(path: string, folder: boolean): ItemRef {
  if (folder) return { kind: "folder", path };
  const open = allNotes().find((session) => session.path === path);
  return { kind: "note", note: { path, noteId: open?.id ?? "" } };
}

/** The open page: the focus actions are given beside the selection. */
export function focusRef(): ItemRef {
  return pageRef(state.pageId);
}

/** A live title for a ref, where the note is open: for `refLabel`. */
export function refTitle(ref: ItemRef): string | null {
  if (!hasNote(ref)) return null;
  const session = sessionFor(ref.note);
  if (!session) return null;
  if (ref.kind === "note") return session.path ? noteFileName(session.path) : session.doc.title || "Untitled note";
  const page = session.doc.pages.find((entry) => entry.id === ref.pageId);
  if (ref.kind === "page") return page ? page.title || "Untitled page" : null;
  const block = page?.blocks.find((entry) => entry.id === ref.blockId);
  if (!block) return null;
  // A board's card, a plan's task: its own title.
  if (ref.kind === "block" && ref.item) return findItem(block, ref.item)?.label ?? null;
  return "html" in block && typeof block.html === "string" ? plainText(block.html).slice(0, 80) || null : null;
}

/** The context a surface hands to the action registry. */
export function currentContext(surface: Surface, refs: readonly ItemRef[] = selection()): ActionContext {
  return { selection: [...refs], focus: focusRef(), surface };
}

/* ------------------------------------------------------------------ *
 * Menus and the selection bar
 * ------------------------------------------------------------------ */

/** The right-click menu over picked things (and the bar's "More"), in the order every menu uses (`platformMenu`). */
export function selectionMenu(surface: Surface): MenuEntry[] {
  return platformMenu(selection(), surface, {
    heading: `${describePicks(selection())} selected`,
    own: [{ label: "Clear the selection", shortcut: "Esc", keywords: "deselect none unselect", run: () => clearSelection(surface) }],
  });
}

/**
 * The bar at the foot of the explorer while things are picked (or in
 * select mode): how many, the primary actions, More, and Done. Each
 * button acts on the selection as it is when clicked (not as painted),
 * so the explorer can keep a bar that would be drawn the same across a
 * repaint (vaultview.ts).
 */
export function selectionBar(surface: Surface, selectAll?: () => void): HTMLElement | null {
  const refs = selection();
  if (!refs.length && !selectModeOn()) return null;
  const none = !refs.length;
  // With nothing ticked yet, show the buttons a page would get, disabled.
  const buttons = actionBarFor(currentContext(surface, none ? [focusRef()] : refs));
  return h(
    "div.selbar",
    { role: "toolbar", "aria-label": "Selected items" },
    h("span.selbar__count", { "aria-live": "polite", text: none ? "Tick pages to select" : `${describePicks(refs)} selected` }),
    h("span.spacer"),
    ...buttons.map((button) =>
      h(`button.selbar__btn${button.danger ? ".selbar__btn--danger" : ""}`, {
        html: button.icon,
        title: button.title,
        "aria-label": button.title,
        disabled: none,
        dataset: { action: button.id },
        onClick: () => {
          const now = selection();
          const ctx = currentContext(surface, now.length ? now : [focusRef()]);
          actionBarFor(ctx).find((action) => action.id === button.id)?.run();
        },
      }),
    ),
    selectAll
      ? h("button.selbar__btn", {
          html: iconSvg("lucide:check-check", 14),
          title: `Select every page (${formatShortcut("Mod+A")} on a page row)`,
          "aria-label": "Select every page",
          onClick: () => selectAll(),
        })
      : null,
    h("button.selbar__btn", {
      html: iconSvg("lucide:ellipsis", 14),
      title: "More actions",
      "aria-label": "More actions",
      disabled: none,
      onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, selectionMenu(surface)),
    }),
    h("button.selbar__btn", {
      html: iconSvg("lucide:x", 14),
      title: "Done selecting (Esc)",
      "aria-label": "Done selecting",
      onClick: () => setSelectMode(false, surface),
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Deleting: always confirmed
 * ------------------------------------------------------------------ */

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Names what goes (the pages inside included, files by name) and
 * resolves true only when the Delete button is pressed. Cancel has the
 * focus, so Enter alone never deletes.
 */
export function confirmDeleteDialog(what: { pageIds: string[]; paths: string[] }): Promise<boolean> {
  const roots = what.pageIds.map((id) => state.doc.pages.find((page) => page.id === id)).filter((page) => !!page);
  const files = what.paths;
  const total = roots.length + files.length;
  if (!total) return Promise.resolve(false);
  const inside = roots.reduce((sum, page) => sum + descendantCount(state.doc.pages, page.id), 0);
  // The pages that go with them, by name (row 63: naming what is inside, not only how many).
  const insideNames = roots.flatMap((page) => subtree(state.doc.pages, page.id).slice(1).map((entry) => entry.title || "Untitled page"));
  const names = [...roots.map((page) => page.title || "Untitled page"), ...files.map((path) => noteFileName(vaultBaseName(path)))];
  const title =
    total === 1
      ? `Delete “${names[0]}”?`
      : `Delete ${[roots.length ? plural(roots.length, "page") : "", files.length ? plural(files.length, "file") : ""].filter(Boolean).join(" and ")}?`;
  return new Promise((resolve) => {
    let answered = false;
    const answer = (yes: boolean) => {
      if (answered) return;
      answered = true;
      resolve(yes);
    };
    modal(
      title,
      (close) => {
        const cancel = h("button.btn.btn--quiet", {
          text: "Cancel",
          onClick: () => {
            close();
            answer(false);
          },
        });
        setTimeout(() => cancel.focus(), 30);
        const shown = names.slice(0, 6);
        const button =
          total === 1 && !inside ? "Delete" : `Delete ${[roots.length + inside ? plural(roots.length + inside, "page") : "", files.length ? plural(files.length, "file") : ""].filter(Boolean).join(" and ")}`;
        return [
          h(
            "div.modal__body",
            {},
            total > 1
              ? h(
                  "ul.confirm__list",
                  {},
                  ...shown.map((name) => h("li", { text: name })),
                  names.length > shown.length ? h("li.confirm__more", { text: `and ${names.length - shown.length} more` }) : null,
                )
              : null,
            inside
              ? h("p.confirm__warn", {
                  text: `This also deletes the ${plural(inside, "page")} inside ${roots.length === 1 ? "it" : "them"}: ${insideNames.slice(0, 6).join(", ")}${insideNames.length > 6 ? ` and ${insideNames.length - 6} more` : ""}.`,
                })
              : null,
            files.length ? h("p.confirm__warn", { text: `${files.length === 1 ? "It goes" : "The files go"} to the Trash (a folder with everything inside it).` }) : null,
            roots.length ? h("p.confirm__hint", { text: "You can bring pages back with Undo (Ctrl Z)." }) : null,
          ),
          h(
            "div.modal__foot",
            {},
            cancel,
            h("button.btn.btn--danger", {
              text: button,
              onClick: () => {
                close();
                answer(true);
              },
            }),
          ),
        ];
      },
      () => answer(false),
    );
  });
}

/* ------------------------------------------------------------------ *
 * Installing: the core actions, the palette group, pruning
 * ------------------------------------------------------------------ */

export interface PlatformHooks {
  /** Exports several pages, each with what is inside it (index.ts's export dialog). */
  exportPages(ids: string[]): void;
}

/** Picked pages without those inside another picked one, in tree order. */
function pageRoots(ids: string[]): string[] {
  const picked = new Set(ids);
  return state.doc.pages
    .filter((page) => picked.has(page.id))
    .filter((page) => !ancestors(state.doc.pages, page.id).some((parent) => picked.has(parent.id)))
    .map((page) => page.id);
}

/** The roots and everything inside them. */
function withInside(roots: string[]): string[] {
  return [...new Set(roots.flatMap((id) => subtree(state.doc.pages, id).map((page) => page.id)))];
}

/** Whether a ref still names something: a page of an open note or of a note on disk, a note that is open or on disk. */
function stillThere(ref: ItemRef): boolean {
  if (!hasNote(ref)) return true;
  const session = sessionFor(ref.note);
  if (ref.kind === "note") return !!session || !!ref.note.path;
  // A page of a note that is only on disk (the vault graph) is
  // still real: the workspace index knows it, and the actions that take
  // vault refs work on it. Only an unsaved note that was closed is gone.
  if (!session) return !!ref.note.path;
  if (ref.kind === "block" && ref.item) {
    // A card or task that was deleted is gone, though its board is still there.
    const block = session.doc.pages.find((page) => page.id === ref.pageId)?.blocks.find((entry) => entry.id === ref.blockId);
    return !!block && !!findItem(block, ref.item);
  }
  return session.doc.pages.some((page) => page.id === ref.pageId);
}

let installed = false;

export function installPlatform(hooks: PlatformHooks): void {
  if (installed) return;
  installed = true;
  const ops: CoreOps = {
    activeNoteId: () => tabs.activeId(),
    pageRoots,
    open: async (refs) => {
      for (const ref of refs) await reveal(ref);
    },
    openToSide: (ref) => void reveal(ref, { pane: "side" }),
    graphFromPages: (roots) => {
      if (!roots.length) return;
      const page = newGraphPage(`Graph of ${plural(roots.length, "page")}`, withInside(roots));
      clearSelection("app");
      pages.insert([page]);
    },
    showInGraph: (roots) => openGraph({ pageIds: withInside(roots) }),
    movePagesInto: (roots) => moveSelectionInto(roots),
    moveFilesInto: (paths) => movePathsInto(paths),
    duplicatePages: (roots) => {
      for (const id of roots) pages.duplicate(id);
    },
    exportPages: (roots) => hooks.exportPages(roots),
    exportRefs: (refs) => {
      // One pick per note: its open tab's document when it is open, else its file (read by the dialog).
      const picks: { note: NoteKey; title: string; pageIds: string[]; doc?: NoterDoc }[] = [];
      for (const ref of refs) {
        if (ref.kind !== "page" && ref.kind !== "note") continue;
        let pick = picks.find((entry) => sameNote(entry.note, ref.note));
        if (!pick) {
          const session = sessionFor(ref.note);
          pick = {
            note: ref.note,
            title: session?.doc.title || (ref.note.path ? noteFileName(ref.note.path) : "Untitled note"),
            pageIds: [],
            ...(session ? { doc: session.doc } : {}),
          };
          picks.push(pick);
        }
        // A whole note wins over some of its pages.
        const whole = refs.some((other) => other.kind === "note" && sameNote(other.note, ref.note));
        if (ref.kind === "page" && !whole) pick.pageIds.push(ref.pageId);
      }
      return exportNotesDialog(picks);
    },
    copyText: async (text, what) => {
      try {
        await navigator.clipboard.writeText(text);
        toast(`Copied ${what}`, "ok");
      } catch {
        toast(text, "info");
      }
    },
    linkFor: (ref) => `[[${refTitle(ref) ?? "Untitled page"}]]`,
    showRefsInGraph: (refs) => openGraph({ refs, reach: 1 }),
    linkAnywhere: async (ref) => {
      if (ref.kind !== "page") return "";
      // An open note answers at once; a note on disk through the workspace index.
      const session = sessionFor(ref.note);
      const fact = session ? null : (await workspacePages([ref]).catch(() => [])).find((page) => page.ref.pageId === ref.pageId);
      const pageTitle = (session ? session.doc.pages.find((page) => page.id === ref.pageId)?.title : fact?.title) || "Untitled page";
      const noteTitle = session?.doc.title || fact?.noteTitle || (ref.note.path ? noteFileName(ref.note.path) : "");
      return crossNoteLink(noteTitle, pageTitle);
    },
    confirmDelete: (what) => confirmDeleteDialog(what),
    deletePages: (roots) => pages.removeMany(roots),
    trashFiles: async (paths) => void (await trashFiles(paths)),
    clearSelection: () => clearSelection("app"),
  };
  registerCoreActions(ops);
  // Cards and tasks as platform things: their shared actions, Reveal into the planner, palette commands.
  installItemActions();
  // "Apply template…" on pages (templategallery.ts).
  installTemplateActions();
  // The palette's "Selection" group: the same actions, while something is picked.
  addCommandSource(() => {
    pruneGone();
    return selection().length ? [{ group: "Selection", entries: actionsFor(currentContext("palette")) }] : [];
  });
}

/** Drops refs that no longer name anything (a page deleted or undone away, a note closed); surfaces call it before they draw. */
export function pruneGone(): void {
  pruneSelection(stillThere);
}
