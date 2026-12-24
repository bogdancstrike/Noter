import { createTransport } from "./transport";
import {
  beginStep,
  changeNote,
  isSaving,
  loadNote,
  newSession,
  noteChanged,
  noteMoved,
  onNoteChange,
  onNoteSaved,
  redoNote,
  rereadNote,
  restoreUnsaved,
  revertNote,
  saveNote,
  undoNote,
  type DiagramUI,
  type Session,
  type Tool,
} from "./opennote";
import { afterRelease } from "./finishedit";
import { Late, within } from "./inturn";
import { writeNew } from "./writenew";
import { closeModes, modeOpen, paintModes, setModeOpening } from "./modes";
import { noteFormatSpec, textOpener } from "../shared/docformats";
import { kindFormat, onPluginBlockFormats, PLUGIN_KINDS } from "../shared/pluginblocks";
import type {
  ListBlock,
  Block,
  BlockKind,
  Diagram,
  DocPage,
  ExportFormat,
  NodeShape,
  NoterDoc,
  Orientation,
  PageRole,
  PrintSetup,
  Project,
  SaveFormat,
  SaveResult,
  TableBlock,
  WindowAction,
  ColorScheme,
  PageProperty,
} from "../shared/types";
import { normalizeProperties } from "../shared/properties";
import { blockLabel, copyBlocks, emptyDoc, findBlock, findDiagram, newBlock, newPage, paragraph } from "../shared/document";import { newFolder } from "../shared/document";
import {
  canIndent,
  canOutdent,
  hasChildren,
  indentPage,
  insertAfter,
  insertUnder,
  normalizeLevels,
  nudgePage,
  outdentPage,
  placePage,
  removeSubtree,
  subtree,
  type PagePlacement,
} from "../shared/pagetree";
import { pageRoots, placePages } from "../shared/treemoves";
import { fitCanvas, newId } from "../shared/diagram";
import {
  clipBlocks,
  clipColumns,
  clipHtml,
  clipItems,
  clipLabel,
  clipOfBlocks,
  clipOfColumns,
  clipOfPage,
  clipOfRows,
  clipRows,
  clipText,
  insertColumns,
  insertItems,
  insertRows,
  isEmptyTable,
  removeColumns,
  removeRows,
  tableWidth,
  type Clip,
} from "../shared/clip";
import { isBlank } from "../shared/richtext";
import { docFromHtml } from "../shared/import";
import { fromHtml, normalizeDoc } from "../shared/serialize";
import { toast } from "./dom";
import { docxRasters } from "./raster";
import { docForScope, fileStem, openingType, openRefusal, renderWith, savesBack, extensionsParam, writingType, type FileType, type WriteScope } from "./filetypes";
import { readViewFile } from "../shared/filereaders";
import type { ExportPreset } from "../shared/exportpresets";
import type { JsonValue as FileJson } from "../shared/types";

/**
 * The open document lives here, in the view.
 *
 * The back end owns files and windows; the editor owns the document
 * and hands a copy over when something needs writing. That keeps every
 * keystroke and drag local, with no round trip in the way.
 */

const schemeListeners: ((scheme: ColorScheme) => void)[] = [];

/** Called when the desktop's light or dark preference changes. */
export function onSystemScheme(listener: (scheme: ColorScheme) => void): void {
  schemeListeners.push(listener);
}

const vaultListeners: (() => void)[] = [];

/** Called when the back end sees files come or go in a watched vault folder (vaultwatch.ts). */
export function onVaultChanged(listener: () => void): void {
  vaultListeners.push(listener);
}

/** Makes a folder the vault; set by index.ts (the explorer imports this module, not the other way round). */
let openVaultFolder: (folder: string) => Promise<void> = async () => {};

export function setVaultFolderOpener(opener: (folder: string) => Promise<void>): void {
  openVaultFolder = opener;
}

// The Tauri app's requests to the Rust back end (transport.ts).
const transport = createTransport({
  command: ({ name }: { name: string }) => {
    if (name === "save") void file.save();
    // The desktop's close button or shortcut (the Tauri app holds the window until this answers):
    // the same questions as the app's own close button.
    if (name === "close") void windowChrome.control("close");
  },
  openPaths: ({ paths, folder }: { paths: string[]; folder?: string }) => {
    void (async () => {
      if (folder) await openVaultFolder(folder);
      for (const path of paths) await file.open(path);
    })();
  },
  // A file came or went in a vault folder the explorer shows (native/src/rpc/watch.rs).
  vaultChanged: () => {
    for (const listener of vaultListeners) listener();
  },
  // The desktop switched between light and dark (see native/src/rpc/appearance.rs).
  systemScheme: ({ scheme }: { scheme: ColorScheme }) => {
    for (const listener of schemeListeners) listener(scheme);
  },
});

/**
 * Called when a page or a note is chosen (the explorer, a tab, a link):
 * the app closes what covers the page, Documentation and Settings, so
 * the choice shows. Set by index.ts.
 */
let navigatedHook: (() => void) | null = null;

export function onNavigate(hook: () => void): void {
  navigatedHook = hook;
}

function navigated(): void {
  navigatedHook?.();
}

export const rpc = transport.request;

export function log(msg: string): void {
  transport.log(msg);
}

// The end-to-end bridge (desktop/src/e2e.rs) talks through this; harmless otherwise.
(globalThis as { __noterLog?: (msg: string) => void }).__noterLog = log;

/* ------------------------------------------------------------------ *
 * State
 * ------------------------------------------------------------------ */

// What one open note is, and the rules for changing and saving it, are in opennote.ts.
export { onNoteChange, onNoteSaved, type DiagramUI, type Session, type Tool };

export interface UIState {
  doc: NoterDoc;
  path: string | null;
  dirty: boolean;
  recent: string[];
  /** The page being edited. */
  pageId: string;
  /** The block the caret is in, or that is selected. */
  blockId: string | null;
  dia: DiagramUI;
}

const sessions: Session[] = [newSession(emptyDoc(), null)];
let activeSessionId = sessions[0]!.id;
/** The notes that were in front before, most recent last: closing the front note goes back to the one before it. */
let frontBefore: string[] = [];

/**
 * Called while the note in front is still in front, just before another
 * takes its place or it is closed: the last moment for what is half
 * typed to go into the note it was typed in. Set by appevents.ts.
 */
let leaveHook: (() => void) | null = null;

export function onNoteLeave(hook: () => void): void {
  leaveHook = hook;
}

/** Takes what is half typed in the note in front and leaves it open (appevents.ts `noteRead`). */
let readHook: (() => void) | null = null;

export function onNoteRead(hook: () => void): void {
  readHook = hook;
}

/** Puts the note `id` in front, remembering the one it replaces. */
function bringToFront(id: string): void {
  if (id === activeSessionId) return;
  leaveHook?.();
  frontBefore = frontBefore.filter((entry) => entry !== activeSessionId && entry !== id);
  frontBefore.push(activeSessionId);
  activeSessionId = id;
}

/** The pages folded shut in the sidebar, for the note in front. */
export function collapsedPages(): Set<string> {
  return activeNote().collapsed;
}

/** An open note's file moved to `path`, or (null) went to the Trash (opennote.ts `noteMoved`): its tab and the title follow. */
export function noteFileMoved(note: Session, path: string | null): void {
  noteMoved(note, path);
  void refreshTitle();
}

/** The note being edited. Every pane reads the document through this. */
export function activeNote(): Session {
  return sessions.find((session) => session.id === activeSessionId) ?? sessions[0]!;
}

/** Things that belong to the window rather than to any one note. */
let recentFiles: string[] = [];

/**
 * A view onto whichever note is in front. It is the same shape the
 * single-document version had, so the rest of the app is unchanged by
 * there being several.
 */
export const state: UIState = {
  get doc(): NoterDoc {
    return activeNote().doc;
  },
  set doc(value: NoterDoc) {
    activeNote().doc = value;
  },
  get path(): string | null {
    return activeNote().path;
  },
  set path(value: string | null) {
    activeNote().path = value;
  },
  get dirty(): boolean {
    return activeNote().dirty;
  },
  set dirty(value: boolean) {
    activeNote().dirty = value;
  },
  get recent(): string[] {
    return recentFiles;
  },
  set recent(value: string[]) {
    recentFiles = value;
  },
  get pageId(): string {
    return activeNote().pageId;
  },
  set pageId(value: string) {
    activeNote().pageId = value;
  },
  get blockId(): string | null {
    return activeNote().blockId;
  },
  set blockId(value: string | null) {
    activeNote().blockId = value;
  },
  get dia(): DiagramUI {
    return activeNote().dia;
  },
  set dia(value: DiagramUI) {
    activeNote().dia = value;
  },
};

export function currentPage(): DocPage {
  return state.doc.pages.find((page) => page.id === state.pageId) ?? state.doc.pages[0]!;
}

export function activeDiagram(): Diagram | null {
  return findDiagram(state.doc, state.dia.blockId);
}

export function studioOpen(): boolean {
  return state.dia.blockId !== null;
}

/** Whether a plugin's mode (the planner) covers the window for the note in front (modes.ts). */
export { modeOpen };

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

export type Pane = "chrome" | "sidebar" | "doc" | "canvas" | "palette" | "inspector" | "modes";

const ALL: Pane[] = ["chrome", "sidebar", "doc", "canvas", "palette", "inspector", "modes"];

// Plugins' modes (the planner) are drawn with every whole-window paint (modes.ts).
const painters = new Map<Pane, () => void>([["modes", () => paintModes()]]);

export function setPainter(pane: Pane, painter: () => void): void {
  painters.set(pane, painter);
}

export function paint(...panes: Pane[]): void {
  for (const pane of panes.length ? panes : ALL) {
    try {
      painters.get(pane)?.();
    } catch (error) {
      // One pane failing should not take the rest of the window with it.
      console.error(`painting ${pane} failed`, error);
      log(`painting ${pane} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  onPainted();
  for (const listener of [...paintListeners]) {
    try {
      listener(panes.length ? panes : ALL);
    } catch (error) {
      console.error("a paint listener failed", error);
    }
  }
}

let onPainted: () => void = () => {};
const paintListeners = new Set<(panes: Pane[]) => void>();

/**
 * Called after every paint with the panes painted, besides the one
 * session hook: plugin blocks let go of the views a repaint took away,
 * and plugin events see the note and page in front change.
 */
export function onPaint(listener: (panes: Pane[]) => void): () => void {
  paintListeners.add(listener);
  return () => paintListeners.delete(listener);
}

/**
 * Called after every paint. Opening, closing or switching a tab and
 * moving to another page all end in one, so the session tracker
 * (`session.ts`) listens here instead of at each of them.
 */
export function setPaintedHook(hook: () => void): void {
  onPainted = hook;
}

/**
 * Copies of a run of pages with new ids for the pages and their blocks;
 * with `named` the first is titled "… copy", as Duplicate does.
 */
function copiesOf(run: DocPage[], named = true): DocPage[] {
  const copies = run.map((page) => {
    const copy = JSON.parse(JSON.stringify(page)) as DocPage;
    copy.id = newId("pg");
    copy.blocks = copyBlocks(copy.blocks);
    return copy;
  });
  if (named && copies[0]) copies[0].title = `${run[0]!.title} copy`;
  return copies;
}

/* ------------------------------------------------------------------ *
 * Changing the note in front (opennote.ts keeps its history)
 * ------------------------------------------------------------------ */

/** Records the state to come back to. Call once before a change. */
export function begin(): void {
  beginStep(activeNote());
}

/** A change already applied to `state.doc`: mark dirty and repaint. */
export function commit(...panes: Pane[]): void {
  noteChanged(activeNote());
  paint(...panes);
}

/** One self-contained edit: snapshot, mutate, repaint. */
export function edit(mutate: (doc: NoterDoc) => void, ...panes: Pane[]): void {
  begin();
  mutate(state.doc);
  commit(...panes);
}

/** A change in the middle of a drag: no new snapshot, canvas only. */
export function live(mutate: (doc: NoterDoc) => void): void {
  mutate(state.doc);
  noteChanged(activeNote());
  paint("canvas");
}

/** How long typing must pause before what follows the whole note is redrawn. */
const PAUSE_MS = 350;
let pause: ReturnType<typeof setTimeout> | null = null;

/** Someone is typing: what is worked out from the whole note (the word count) waits for the pause. */
export function midTyping(): boolean {
  return pause !== null;
}

/**
 * A change the person is typing: the DOM already shows it, so nothing
 * repaints but the unsaved marks, once. The rest follows a pause: the
 * counts, and the explorer, which shows the page's headings. One snapshot
 * is taken when a field is first touched (a control bound to the note:
 * spell.ts). `note` is the one typed into, when that may no longer be the
 * one in front.
 */
export function typed(note: Session = activeNote()): void {
  const wasDirty = note.dirty;
  noteChanged(note);
  if (pause) clearTimeout(pause);
  pause = setTimeout(() => {
    pause = null;
    // Not under a held button: the press's row would be redrawn and its click lost.
    afterRelease(typed, () => paint("chrome", "sidebar"));
  }, PAUSE_MS);
  if (!wasDirty) paint("chrome");
}

export function canUndo(): boolean {
  return activeNote().past.length > 0;
}

export function canRedo(): boolean {
  return activeNote().future.length > 0;
}

export function undo(): void {
  if (undoNote(activeNote())) paint();
}

export function redo(): void {
  if (redoNote(activeNote())) paint();
}

/* ------------------------------------------------------------------ *
 * The note itself
 * ------------------------------------------------------------------ */

export function renameDoc(title: string): void {
  const next = title.trim() || "Untitled note";
  if (state.doc.title === next) return;
  edit((doc) => {
    doc.title = next;
  }, "chrome", "doc", "sidebar");
}

/* ------------------------------------------------------------------ *
 * Pages
 * ------------------------------------------------------------------ */

export const pages = {
  /**
   * A page's properties, replaced as a whole (one undo step). The
   * properties editor builds the new list; `normalizeProperties` keeps
   * every value the shape its type says.
   */
  setProperties(id: string, properties: PageProperty[]): void {
    edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === id);
      if (page) page.properties = normalizeProperties(properties);
    }, "doc");
  },

  /**
   * What the page is for when it prints, and which way round the sheet
   * goes. A cover carries no running head and no number; front matter
   * is headed but unnumbered, and the body starts again at one after
   * it.
   */
  setRole(id: string, role: PageRole): void {
    edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === id);
      if (!page) return;
      page.role = role;
      if (role === "cover") page.showTitle = false;
    }, "doc", "sidebar");
  },

  setOrientation(id: string, orientation: Orientation): void {
    edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === id);
      if (page) page.orientation = orientation;
    }, "doc", "sidebar");
  },

  toggleTitle(id: string): void {
    edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === id);
      if (page) page.showTitle = !page.showTitle;
    }, "doc", "sidebar");
  },

  /**
   * Adds pages to the tree and goes to the first of them: as the last
   * children of `parentId`, as siblings right after `afterId`'s subtree,
   * or at the end of the note when neither is given. One undo step.
   */
  insert(run: DocPage[], where: { parentId?: string | null; afterId?: string | null } = {}): void {
    if (!run.length) return;
    edit((doc) => {
      if (where.parentId) doc.pages = insertUnder(doc.pages, where.parentId, run);
      else if (where.afterId) doc.pages = insertAfter(doc.pages, where.afterId, run);
      else doc.pages = insertUnder(doc.pages, null, run);
    });
    if (where.parentId) collapsedPages().delete(where.parentId);
    state.pageId = run[0]!.id;
    state.blockId = run[0]!.blocks[0]?.id ?? null;
    paint();
  },

  /** A blank page beside the current one (or inside `parentId`). */
  add(title = `Page ${state.doc.pages.length + 1}`, parentId: string | null = null): void {
    const page = newPage(title);
    this.insert([page], parentId ? { parentId } : { afterId: state.pageId });
  },

  /** A directory ("Project", "Module" …), beside the current page or inside `parentId`. */
  addFolder(title: string, kind: string, parentId: string | null = null): void {
    const folder = newFolder(title, kind);
    this.insert([folder], parentId ? { parentId } : { afterId: state.pageId });
  },

  /** Makes a page a directory of some kind, or (with "") an ordinary page again. */
  setFolderKind(id: string, kind: string): void {
    edit((doc) => {
      const page = doc.pages.find((entry) => entry.id === id);
      if (page) page.folderKind = kind.trim();
    }, "sidebar", "doc");
  },

  indent(id: string): void {
    if (!canIndent(state.doc.pages, id)) return;
    edit((doc) => {
      doc.pages = indentPage(doc.pages, id);
    }, "sidebar", "doc");
  },

  outdent(id: string): void {
    if (!canOutdent(state.doc.pages, id)) return;
    edit((doc) => {
      doc.pages = outdentPage(doc.pages, id);
    }, "sidebar", "doc");
  },

  /** Moves a page with everything under it, next to or into another. */
  place(id: string, targetId: string, placement: PagePlacement): boolean {
    const next = placePage(state.doc.pages, id, targetId, placement);
    if (next === state.doc.pages) return false;
    edit((doc) => {
      doc.pages = next;
    }, "sidebar", "doc");
    if (placement === "inside") collapsedPages().delete(targetId);
    return true;
  },

  /**
   * Moves several pages (each with what is under it) to one place, their
   * order kept, as one undo step: next to or into a page, or (`targetId`
   * null) to the end of the note's top level. Returns why it could not be
   * done (a directory into its own pages, too deep), or null.
   */
  placeMany(ids: string[], targetId: string | null, placement: PagePlacement): string | null {
    const result = placePages(state.doc.pages, ids, { targetId, placement });
    if ("refused" in result) return result.refused;
    if (result.pages === state.doc.pages) return null;
    edit((doc) => {
      doc.pages = result.pages;
    }, "sidebar", "doc");
    if (targetId && (placement === "inside" || placement === "first")) collapsedPages().delete(targetId);
    return null;
  },

  /**
   * Copies of several pages (each with what is under it, new ids
   * throughout) put at one place, as one undo step; the first copy comes
   * to the front. Returns why not, or null when copied.
   */
  copyTo(ids: string[], targetId: string | null, placement: PagePlacement): string | null {
    const roots = pageRoots(state.doc.pages, ids);
    if (!roots.length) return "Nothing to copy";
    // Each copied branch goes in at the end of the note, its root at the top level…
    const runs = roots.map((id) => {
      const run = copiesOf(subtree(state.doc.pages, id));
      const base = run[0]!.level ?? 0;
      return run.map((page) => ({ ...page, level: (page.level ?? 0) - base }));
    });
    const withCopies = normalizeLevels([...state.doc.pages, ...runs.flat()]);
    const copyRoots = runs.map((run) => run[0]!.id);
    // …then they move where they were dropped: one list, so one undo step.
    const result = targetId === null ? { pages: withCopies } : placePages(withCopies, copyRoots, { targetId, placement });
    if ("refused" in result) return result.refused;
    edit((doc) => {
      doc.pages = result.pages;
    }, "sidebar", "doc");
    if (targetId && (placement === "inside" || placement === "first")) collapsedPages().delete(targetId);
    state.pageId = copyRoots[0]!;
    state.blockId = null;
    paint();
    return null;
  },

  /**
   * Moves (or, with `copy`, copies) pages, each with what is under it,
   * to the end of another open note, at its top level. Each note keeps
   * its own undo: one step here (the pages leaving), one there (them
   * arriving). A note keeps at least one page.
   */
  sendToNote(ids: string[], sessionId: string, copy = false): boolean {
    const target = sessions.find((session) => session.id === sessionId);
    if (!target || target.id === activeNote().id) return false;
    const roots = pageRoots(state.doc.pages, ids);
    const leaving = roots.flatMap((id) => subtree(state.doc.pages, id));
    if (!leaving.length) return false;
    if (!copy && leaving.length >= state.doc.pages.length) {
      toast("A note keeps at least one page", "error");
      return false;
    }
    // New ids for copies, and for any page whose id the other note already uses.
    const taken = new Set(target.doc.pages.map((page) => page.id));
    const arriving = copy || leaving.some((page) => taken.has(page.id)) ? copiesOf(leaving, false) : leaving.map((page) => JSON.parse(JSON.stringify(page)) as DocPage);
    // Each root comes in at the top level; what is under it keeps its depth below it.
    let base = 0;
    const shifted = arriving.map((page, i) => {
      const level = page.level ?? 0;
      if (roots.includes(leaving[i]!.id)) base = level;
      return { ...page, level: level - base };
    });
    changeNote(target, (doc) => {
      doc.pages = normalizeLevels([...doc.pages, ...shifted]);
    });
    if (!copy) {
      const gone = new Set(leaving.map((page) => page.id));
      const at = state.doc.pages.findIndex((page) => gone.has(page.id));
      edit((doc) => {
        doc.pages = doc.pages.filter((page) => !gone.has(page.id));
      });
      if (gone.has(state.pageId)) {
        state.pageId = state.doc.pages[Math.max(0, Math.min(at, state.doc.pages.length) - 1)]!.id;
        state.blockId = null;
      }
    }
    const what = roots.length === 1 ? `“${leaving[0]!.title || "Untitled"}”` : `${roots.length} pages`;
    toast(`${copy ? "Copied" : "Moved"} ${what} to ${target.doc.title || "the other note"}`, "ok");
    paint();
    return true;
  },

  /** Shows or hides what is under a page in the sidebar. View state: no undo, not saved. */
  toggleCollapsed(id: string, force?: boolean): void {
    const collapsed = collapsedPages();
    const fold = force ?? !collapsed.has(id);
    if (fold) collapsed.add(id);
    else collapsed.delete(id);
    paint("sidebar");
  },

  /** Folds or unfolds every page that has pages under it. */
  setAllCollapsed(fold: boolean): void {
    const collapsed = collapsedPages();
    collapsed.clear();
    if (fold) state.doc.pages.forEach((page, index) => hasChildren(state.doc.pages, index) && collapsed.add(page.id));
    paint("sidebar");
  },

  /** Copies a page and everything under it, placed right after it. */
  duplicate(id: string): void {
    const source = subtree(state.doc.pages, id);
    if (!source.length) return;
    this.insert(copiesOf(source), { afterId: id });
  },

  /** Deletes a page and everything under it (one undo step brings them all back). */
  /** Deletes several pages, each with what is inside it, as one undo step. */
  removeMany(ids: string[]): void {
    const gone = new Set(ids.flatMap((id) => subtree(state.doc.pages, id)).map((page) => page.id));
    if (!gone.size) return;
    if (gone.size >= state.doc.pages.length) {
      toast("A note keeps at least one page", "error");
      return;
    }
    const at = state.doc.pages.findIndex((page) => gone.has(page.id));
    edit((doc) => {
      doc.pages = doc.pages.filter((page) => !gone.has(page.id));
    });
    if (gone.has(state.pageId)) {
      state.pageId = state.doc.pages[Math.max(0, Math.min(at, state.doc.pages.length) - 1)]!.id;
      state.blockId = null;
    }
    paint();
  },

  remove(id: string): void {
    const gone = subtree(state.doc.pages, id);
    if (gone.length >= state.doc.pages.length) {
      toast("A note keeps at least one page", "error");
      return;
    }
    const at = state.doc.pages.findIndex((page) => page.id === id);
    edit((doc) => {
      doc.pages = removeSubtree(doc.pages, id);
    });
    if (gone.some((page) => page.id === state.pageId)) {
      state.pageId = state.doc.pages[Math.max(0, Math.min(at, state.doc.pages.length) - 1)]!.id;
      state.blockId = null;
    }
    paint();
    if (gone.length > 1) toast(`Deleted ${gone.length} pages \u00b7 ${navigator.platform.includes("Mac") ? "Cmd" : "Ctrl"} Z brings them back`, "ok");
  },

  rename(id: string, title: string): void {
    const page = state.doc.pages.find((entry) => entry.id === id);
    if (!page || page.title === title) return;
    edit(() => {
      page.title = title;
    }, "sidebar", "chrome");
  },

  /** Moves a page (and what is under it) past its neighbouring sibling. */
  move(id: string, delta: number): void {
    // Past a sibling, or out of the parent at its first or last child (nudgePage).
    const next = nudgePage(state.doc.pages, id, delta < 0 ? -1 : 1);
    if (next === state.doc.pages) return;
    edit((doc) => {
      doc.pages = next;
    }, "sidebar", "doc");
  },

  /** Puts a whole page on the clipboard. */
  copy(id: string): void {
    const page = state.doc.pages.find((entry) => entry.id === id);
    if (!page) return;
    clipboard.hold(clipOfPage(page));
    toast("Copied the page", "ok");
  },

  /**
   * Pastes the clipboard as a page after this one. A copied page comes
   * back whole; anything else — blocks, rows, items — makes a new page
   * holding it.
   */
  paste(afterId: string): void {
    const clip = clipboard.held();
    if (!clip) {
      toast("Nothing to paste", "error");
      return;
    }
    const page = clip.kind === "page" ? copiesOf([clip.page], false)[0]! : newPage(`Page ${state.doc.pages.length + 1}`, clipBlocks(clip));
    if (!page.blocks.length) page.blocks.push(paragraph());
    this.insert([page], { afterId });
    toast(`Pasted ${clipLabel(clip)} as a page`, "ok");
  },

  /**
   * Goes to a page. The studio and plugins' modes (the planner) are over the page
   * in front, so going to another page leaves them: the sidebar is the
   * way back to the pages from either.
   */
  select(id: string): void {
    navigated();
    if (studioOpen()) studio.close();
    if (modeOpen()) closeModes();
    if (state.pageId === id) {
      paint("sidebar", "doc", "chrome");
      return;
    }
    state.pageId = id;
    state.blockId = null;
    paint("sidebar", "doc", "chrome");
  },
};

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ *
 * The clipboard
 *
 * What is waiting to be pasted: blocks, full rows or columns of a
 * table, list items, or a whole page (see `shared/clip.ts`, which also
 * decides what each turns into where it lands).
 *
 * The clipboard belongs to the window rather than to any one note, so
 * something copied out of one open file can be dropped into another —
 * which is the whole point of having one. What is held is a detached
 * copy taken at the moment of copying, so editing or closing the note
 * it came from leaves it alone; every paste re-ids that copy afresh,
 * and so may be repeated as often as one likes.
 *
 * It is also written to the system clipboard, as plain text and HTML,
 * so a table's rows paste into a spreadsheet cell by cell and a block
 * into a mail as formatted text. The HTML carries a marker naming the
 * copy, which is how a paste into a text field later knows it is
 * looking at our own rows rather than at words from somewhere else,
 * and can put them back as rows.
 * ------------------------------------------------------------------ */

let held: Clip | null = null;
let heldMark = "";
let heldText = "";

const CLIP_MIME = "application/x-noter-clip";

function writeSystemClipboard(clip: Clip): void {
  const text = clipText(clip);
  const html = `<!--noter-clip:${heldMark}-->${clipHtml(clip)}`;
  heldText = text;
  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
    try {
      event.clipboardData.setData(CLIP_MIME, heldMark);
    } catch {
      // Not every engine takes a type of our own; the HTML marker does.
    }
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } catch {
    // Handled below.
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  // An engine that fires no copy event with nothing selected still has
  // the async API; the plain text is then what recognises the copy.
  if (!written) void navigator.clipboard?.writeText(text).catch(() => {});
}

export const clipboard = {
  /** Takes something onto the clipboard, and onto the system's. */
  hold(clip: Clip): void {
    held = clip;
    heldMark = newId("clip");
    writeSystemClipboard(clip);
    paint("chrome");
  },

  held(): Clip | null {
    return held;
  },

  has(): boolean {
    return held !== null;
  },

  label(): string {
    return held ? clipLabel(held) : "";
  },

  /**
   * The held clip, when a paste event is carrying our own copy of it
   * rather than something copied elsewhere since.
   */
  recognise(data: DataTransfer | null): Clip | null {
    if (!held || !data) return null;
    const mark = data.getData(CLIP_MIME);
    if (mark) return mark === heldMark ? held : null;
    const html = data.getData("text/html");
    const found = /<!--noter-clip:([^>]*?)-->/.exec(html);
    if (found) return found[1] === heldMark ? held : null;
    if (html) return null;
    const text = data.getData("text/plain");
    return text && text === heldText ? held : null;
  },
};

/* ------------------------------------------------------------------ *
 * Rows and columns picked in a table
 *
 * A table's row and column grips select whole rows or columns, which
 * is what copy, cut, delete and drag then act on. There is at most one
 * pick, and it belongs to the page in front.
 * ------------------------------------------------------------------ */

export interface TablePick {
  blockId: string;
  axis: "row" | "column";
  from: number;
  to: number;
}

let picked: TablePick | null = null;

export const tablePick = {
  /** The pick, if the table and the rows or columns it names are still there. */
  current(): TablePick | null {
    if (!picked) return null;
    const block = currentPage().blocks.find((entry) => entry.id === picked!.blockId);
    if (!block || block.kind !== "table") return (picked = null);
    const size = picked.axis === "row" ? block.rows.length : tableWidth(block);
    if (Math.max(picked.from, picked.to) >= size) return (picked = null);
    return picked;
  },

  /**
   * Picks rows or columns, or nothing. `repaint` false leaves the sheet
   * alone — a drag that has just started must keep the element it
   * started from — and the caller marks the rows itself.
   */
  set(next: TablePick | null, repaint = true): void {
    picked = next;
    if (repaint) paint("doc");
  },

  /** The picked run, lowest index first. */
  span(): [number, number] | null {
    const pick = tablePick.current();
    if (!pick) return null;
    return [Math.min(pick.from, pick.to), Math.max(pick.from, pick.to)];
  },

  /** Whether a row or column of a table is in the pick. */
  has(blockId: string, axis: "row" | "column", index: number): boolean {
    const pick = tablePick.current();
    if (!pick || pick.blockId !== blockId || pick.axis !== axis) return false;
    return index >= Math.min(pick.from, pick.to) && index <= Math.max(pick.from, pick.to);
  },
};

function pickedTable(): { block: TableBlock; pick: TablePick; a: number; b: number } | null {
  const pick = tablePick.current();
  if (!pick) return null;
  const block = currentPage().blocks.find((entry) => entry.id === pick.blockId);
  if (!block || block.kind !== "table") return null;
  return { block, pick, a: Math.min(pick.from, pick.to), b: Math.max(pick.from, pick.to) };
}

/** Takes a table off its page when nothing is left in it. */
export function dropEmptyTable(block: TableBlock): void {
  if (!isEmptyTable(block)) return;
  for (const page of state.doc.pages) {
    const at = page.blocks.indexOf(block);
    if (at === -1) continue;
    page.blocks.splice(at, 1);
    if (!page.blocks.length) page.blocks.push(paragraph());
    if (state.blockId === block.id) state.blockId = page.blocks[Math.max(0, at - 1)]?.id ?? null;
  }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export const tableOps = {
  /** Puts the picked rows or columns on the clipboard. */
  copy(announce = true): boolean {
    const site = pickedTable();
    if (!site) return false;
    const { block, pick, a, b } = site;
    clipboard.hold(pick.axis === "row" ? clipOfRows(block, a, b) : clipOfColumns(block, a, b));
    if (announce) toast(`Copied ${clipboard.label()}`, "ok");
    return true;
  },

  cut(): boolean {
    if (!tableOps.copy(false)) return false;
    const what = clipboard.label();
    tableOps.remove();
    toast(`Cut ${what}`, "ok");
    return true;
  },

  /** Deletes the picked rows or columns; an emptied table goes with them. */
  remove(): boolean {
    const site = pickedTable();
    if (!site) return false;
    const { block, pick, a, b } = site;
    edit(() => {
      if (pick.axis === "row") removeRows(block, a, b);
      else removeColumns(block, a, b);
      dropEmptyTable(block);
    }, "doc", "sidebar");
    picked = null;
    paint("doc");
    return true;
  },

  /** Copies of the picked rows or columns, straight after them. */
  duplicate(): boolean {
    const site = pickedTable();
    if (!site) return false;
    const { block, pick, a, b } = site;
    const clip = pick.axis === "row" ? clipOfRows(block, a, b) : clipOfColumns(block, a, b);
    return pasteIntoTable(block.id, pick.axis === "row" ? { row: b + 1 } : { column: b + 1 }, clip);
  },

  /** Pastes after the pick: rows under picked rows, columns right of picked columns. */
  paste(): boolean {
    const site = pickedTable();
    if (!site || !held) return false;
    const { block, pick, b } = site;
    const place = pick.axis === "row" ? { row: b + 1 } : { column: b + 1 };
    return pasteIntoTable(block.id, place, held);
  },
};

/**
 * Pastes into a table: a column clip as columns at `column`, anything
 * else as rows at `row` — a list's items one to a row, a block of text
 * one row per block, another table its own rows. Either place left out
 * means the far end. What landed is left picked, so it can be seen,
 * and moved on with at once.
 */
export function pasteIntoTable(
  blockId: string,
  place: { row?: number; column?: number },
  clip: Clip | null = held,
): boolean {
  const site = findBlock(state.doc, blockId);
  if (!clip || !site || site.block.kind !== "table") return false;
  const block = site.block;
  let next: TablePick;
  if (clip.kind === "columns") {
    const columns = clipColumns(clip);
    const at = Math.min(place.column ?? tableWidth(block), tableWidth(block));
    edit(() => insertColumns(block, at, columns), "doc", "sidebar");
    next = { blockId, axis: "column", from: at, to: at + columns.length - 1 };
  } else {
    const rows = clipRows(clip);
    if (!rows.length) {
      toast(`There is nothing in ${clipLabel(clip)} a table can hold`, "error");
      return false;
    }
    const at = Math.min(place.row ?? block.rows.length, block.rows.length);
    edit(() => insertRows(block, at, rows), "doc", "sidebar");
    next = { blockId, axis: "row", from: at, to: at + rows.length - 1 };
  }
  state.blockId = blockId;
  picked = next;
  paint("doc", "chrome");
  toast(`Pasted ${clipLabel(clip)} into the table`, "ok");
  return true;
}

/** Pastes into a list as items at `at`, or at the end. */
export function pasteIntoList(blockId: string, at?: number, clip: Clip | null = held): string | null {
  const site = findBlock(state.doc, blockId);
  if (!clip || !site || site.block.kind !== "list") return null;
  const block = site.block;
  const items = clipItems(clip);
  if (!items.length) {
    toast(`There is nothing in ${clipLabel(clip)} a list can hold`, "error");
    return null;
  }
  edit(() => insertItems(block, at ?? block.items.length, items), "doc", "sidebar");
  state.blockId = blockId;
  toast(`Pasted ${clipLabel(clip)} into the list`, "ok");
  return items[items.length - 1]!.id;
}

/* ------------------------------------------------------------------ *
 * A run of whole blocks
 *
 * Every text block is its own editable, and a browser will not carry a
 * selection out of one editable into the next. So a selection that
 * crosses blocks is kept here instead: a drag that leaves the block it
 * started in, a shift-click, or select-all out of a field picks a run
 * of whole blocks on the page in front, which copy, cut, delete,
 * duplicate and drag then act on as one.
 * ------------------------------------------------------------------ */

let run: { anchor: string; head: string } | null = null;

export const blockRange = {
  /** The picked blocks, in page order; empty when there is no run. */
  ids(): string[] {
    if (!run) return [];
    const page = currentPage();
    const a = page.blocks.findIndex((block) => block.id === run!.anchor);
    const b = page.blocks.findIndex((block) => block.id === run!.head);
    if (a === -1 || b === -1) {
      run = null;
      return [];
    }
    return page.blocks.slice(Math.min(a, b), Math.max(a, b) + 1).map((block) => block.id);
  },

  /** True when whole blocks are picked. */
  active(): boolean {
    return blockRange.ids().length > 0;
  },

  has(id: string): boolean {
    return blockRange.ids().includes(id);
  },

  anchor(): string | null {
    return run?.anchor ?? null;
  },

  /** Picks from `anchor` to `head`; `repaint` false leaves the sheet as it is. */
  set(anchor: string, head: string, repaint = true): void {
    run = { anchor, head };
    state.blockId = head;
    if (repaint) paint("doc", "chrome");
  },

  /** Every block on the page in front. */
  all(): void {
    const page = currentPage();
    if (!page.blocks.length) return;
    blockRange.set(page.blocks[0]!.id, page.blocks[page.blocks.length - 1]!.id);
  },

  clear(repaint = true): boolean {
    if (!run) return false;
    run = null;
    if (repaint) paint("doc");
    return true;
  },

  blocks(): Block[] {
    const ids = new Set(blockRange.ids());
    return currentPage().blocks.filter((block) => ids.has(block.id));
  },

  copy(announce = true): boolean {
    const picked = blockRange.blocks();
    if (picked.length < 1) return false;
    clipboard.hold(clipOfBlocks(picked));
    if (announce) toast(`Copied ${clipboard.label()}`, "ok");
    return true;
  },

  cut(): boolean {
    if (!blockRange.copy(false)) return false;
    const what = clipboard.label();
    blockRange.remove();
    toast(`Cut ${what}`, "ok");
    return true;
  },

  remove(): boolean {
    const ids = new Set(blockRange.ids());
    if (ids.size < 1) return false;
    const page = currentPage();
    const first = page.blocks.findIndex((block) => ids.has(block.id));
    edit(() => {
      page.blocks = page.blocks.filter((block) => !ids.has(block.id));
      if (!page.blocks.length) page.blocks.push(paragraph());
    }, "doc", "sidebar");
    // The block that took their place stays picked (the one before, at the
    // end of the page), so the keyboard carries on: Delete again, ↑ ↓,
    // Enter to write in it. Nothing picked would leave the keys nowhere.
    const next = page.blocks[Math.min(first, page.blocks.length - 1)] ?? null;
    run = next ? { anchor: next.id, head: next.id } : null;
    state.blockId = next?.id ?? null;
    paint("doc", "chrome");
    return true;
  },

  duplicate(): boolean {
    const picked = blockRange.blocks();
    if (picked.length < 1) return false;
    const page = currentPage();
    const last = page.blocks.indexOf(picked[picked.length - 1]!);
    const copies = copyBlocks(picked);
    edit(() => {
      page.blocks.splice(last + 1, 0, ...copies);
    }, "doc", "sidebar");
    blockRange.set(copies[0]!.id, copies[copies.length - 1]!.id);
    return true;
  },

  /** Moves the run one place up or down, as one. */
  move(delta: number): boolean {
    const picked = blockRange.blocks();
    if (picked.length < 1) return false;
    const page = currentPage();
    const first = page.blocks.indexOf(picked[0]!);
    const to = first + delta;
    if (to < 0 || to + picked.length > page.blocks.length) return false;
    edit(() => {
      page.blocks.splice(first, picked.length);
      page.blocks.splice(to, 0, ...picked);
    }, "doc");
    return true;
  },

  /** Pastes over the run: the picked blocks go, and the clip takes their place. */
  paste(): boolean {
    const ids = blockRange.ids();
    if (ids.length < 1 || !held) return false;
    const page = currentPage();
    const first = page.blocks.findIndex((block) => block.id === ids[0]);
    const copies = clipBlocks(held);
    if (!copies.length) return false;
    const gone = new Set(ids);
    edit(() => {
      page.blocks = page.blocks.filter((block) => !gone.has(block.id));
      page.blocks.splice(first, 0, ...copies);
    }, "doc", "sidebar");
    run = null;
    state.blockId = copies[copies.length - 1]!.id;
    paint("doc", "chrome");
    toast(`Pasted ${clipLabel(held)}`, "ok");
    return true;
  },
};

/* ------------------------------------------------------------------ *
 * Items of one list, picked by a drag from one to another
 *
 * Each list item is its own field, and a text selection cannot cross
 * from one field into the next: a drag from an item to another picks
 * the items between instead, which copy, cut and delete then act on,
 * as a run of blocks does. A drag out of the list picks whole blocks.
 * ------------------------------------------------------------------ */

let itemRun: { blockId: string; anchor: string; head: string } | null = null;

function pickedList(): ListBlock | null {
  if (!itemRun) return null;
  const block = currentPage().blocks.find((entry) => entry.id === itemRun!.blockId);
  return block?.kind === "list" ? block : null;
}

export const itemRange = {
  /** The picked items' ids, in list order; empty when none are. */
  ids(): string[] {
    const list = pickedList();
    if (!list || !itemRun) return [];
    const a = list.items.findIndex((item) => item.id === itemRun!.anchor);
    const b = list.items.findIndex((item) => item.id === itemRun!.head);
    if (a === -1 || b === -1) return [];
    return list.items.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id);
  },

  active(): boolean {
    return itemRange.ids().length > 0;
  },

  blockId(): string | null {
    return itemRun?.blockId ?? null;
  },

  /** Where the run started, and its moving end (Shift ↑ ↓ carry it). */
  anchor(): string | null {
    return itemRun?.anchor ?? null;
  },

  head(): string | null {
    return itemRun?.head ?? null;
  },

  set(blockId: string, anchor: string, head: string): void {
    itemRun = { blockId, anchor, head };
  },

  clear(): boolean {
    const had = itemRun !== null;
    itemRun = null;
    return had;
  },

  copy(announce = true): boolean {
    const list = pickedList();
    const ids = new Set(itemRange.ids());
    if (!list || !ids.size) return false;
    const part: ListBlock = { ...list, items: list.items.filter((item) => ids.has(item.id)) };
    clipboard.hold(clipOfBlocks([part]));
    if (announce) toast(`Copied ${ids.size} item${ids.size === 1 ? "" : "s"}`, "ok");
    return true;
  },

  remove(): boolean {
    const list = pickedList();
    const ids = new Set(itemRange.ids());
    if (!list || !ids.size) return false;
    const page = currentPage();
    const listId = list.id;
    edit(() => {
      const site = page.blocks.find((entry) => entry.id === listId);
      if (site?.kind !== "list") return;
      site.items = site.items.filter((item) => !ids.has(item.id));
      // A list with every item gone goes too, leaving a line to write on.
      if (!site.items.length) {
        const at = page.blocks.indexOf(site);
        page.blocks.splice(at, 1);
        if (!page.blocks.length) page.blocks.push(paragraph());
      }
    }, "doc", "sidebar");
    itemRun = null;
    return true;
  },

  cut(): boolean {
    if (!itemRange.copy(false)) return false;
    const count = itemRange.ids().length;
    itemRange.remove();
    toast(`Cut ${count} item${count === 1 ? "" : "s"}`, "ok");
    return true;
  },
};

/** A paragraph with nothing typed in it: a paste lands in its place. */
function blankParagraph(block: Block | undefined): boolean {
  return !!block && block.kind === "paragraph" && isBlank(block.html);
}

export const blocks = {
  insert(kind: BlockKind, afterId?: string | null): string {
    const page = currentPage();
    const block = newBlock(kind);
    const at = afterId ? page.blocks.findIndex((entry) => entry.id === afterId) : -1;
    edit(() => {
      if (at === -1) page.blocks.push(block);
      else page.blocks.splice(at + 1, 0, block);
    }, "doc", "sidebar");
    state.blockId = block.id;
    return block.id;
  },

  /**
   * Puts a ready-made block on the page after `afterId` (at the end when
   * null). With `replaceId` naming an empty paragraph — where "/" was
   * typed — the block takes its place instead. One undo step.
   */
  place(block: Block, afterId: string | null, replaceId: string | null = null): string {
    const page = currentPage();
    edit(() => {
      const replaced = replaceId ? page.blocks.findIndex((entry) => entry.id === replaceId) : -1;
      if (replaced !== -1 && blankParagraph(page.blocks[replaced])) {
        page.blocks.splice(replaced, 1, block);
        return;
      }
      const at = afterId ? page.blocks.findIndex((entry) => entry.id === afterId) : -1;
      if (at === -1) page.blocks.push(block);
      else page.blocks.splice(at + 1, 0, block);
    }, "doc", "sidebar");
    state.blockId = block.id;
    return block.id;
  },

  remove(id: string): void {
    const page = currentPage();
    const at = page.blocks.findIndex((block) => block.id === id);
    if (at === -1) return;
    edit(() => {
      page.blocks.splice(at, 1);
      if (!page.blocks.length) page.blocks.push(paragraph());
    }, "doc", "sidebar");
    state.blockId = page.blocks[Math.max(0, at - 1)]?.id ?? null;
  },

  move(id: string, delta: number): void {
    const page = currentPage();
    const at = page.blocks.findIndex((block) => block.id === id);
    const to = at + delta;
    if (at === -1 || to < 0 || to >= page.blocks.length) return;
    edit(() => {
      const [block] = page.blocks.splice(at, 1);
      page.blocks.splice(to, 0, block!);
    }, "doc");
  },

  duplicate(id: string): void {
    const page = currentPage();
    const at = page.blocks.findIndex((block) => block.id === id);
    if (at === -1) return;
    const [copy] = copyBlocks([page.blocks[at]!]);
    edit(() => {
      page.blocks.splice(at + 1, 0, copy!);
    }, "doc");
    state.blockId = copy!.id;
  },

  /** True when there is something to paste, in any open note. */
  clipboardHasContent(): boolean {
    return clipboard.has();
  },

  /** What the clipboard is holding, for a menu label. */
  clipboardLabel(): string {
    return clipboard.label();
  },

  /**
   * Takes a copy of a block. It stays on the clipboard until the next
   * thing is copied, whichever note that happens in.
   */
  copy(id?: string | null, announce = true): boolean {
    const site = findBlock(state.doc, id ?? state.blockId);
    if (!site) {
      toast("Pick a block to copy", "error");
      return false;
    }
    clipboard.hold(clipOfBlocks([site.block]));
    if (announce) toast(`Copied the ${blockLabel(site.block).toLowerCase()}`, "ok");
    return true;
  },

  cut(id?: string | null): void {
    const target = id ?? state.blockId;
    const site = findBlock(state.doc, target);
    if (!site || !blocks.copy(target, false)) return;
    blocks.remove(target!);
    toast(`Cut the ${blockLabel(site.block).toLowerCase()}`, "ok");
  },

  /**
   * Drops the clipboard into the note that is in front, by the block
   * that was passed — or the one the caret is in, which is what a paste
   * with no target means.
   *
   * Where it lands depends on what it is and what it lands by. Rows,
   * columns and items pasted on a table go into that table, and on a
   * list into that list; pasted on a blank paragraph, anything takes
   * the paragraph's place; otherwise it goes in below as blocks of its
   * own — rows as a new table, items as a new list. `below` skips the
   * merging and always does the last. The copies are what the caret
   * lands on, so a second paste follows the first.
   */
  paste(afterId?: string | null, below = false): void {
    const clip = held;
    if (!clip) {
      toast("Nothing to paste", "error");
      return;
    }
    const page = currentPage();
    const anchor = afterId === undefined ? state.blockId : afterId;
    const at = anchor ? page.blocks.findIndex((block) => block.id === anchor) : -1;
    const target = at === -1 ? undefined : page.blocks[at];

    if (!below && target && clip.kind !== "blocks" && clip.kind !== "page") {
      if (target.kind === "table") {
        pasteIntoTable(target.id, {}, clip);
        return;
      }
      if (target.kind === "list") {
        pasteIntoList(target.id, undefined, clip);
        return;
      }
    }

    const copies = clipBlocks(clip);
    if (!copies.length) return;
    const replace = !below && blankParagraph(target);
    edit(() => {
      if (at === -1) page.blocks.push(...copies);
      else page.blocks.splice(replace ? at : at + 1, replace ? 1 : 0, ...copies);
    }, "doc", "sidebar");
    state.blockId = copies[copies.length - 1]!.id;
    paint("chrome");
    toast(`Pasted ${clipLabel(clip)}`, "ok");
  },

  /** Turns one kind of text block into another, keeping the words. */
  convert(id: string, kind: BlockKind): void {
    const site = findBlock(state.doc, id);
    if (!site || site.block.kind === kind) return;
    const blocks = convertBlock(site.block, kind);
    edit(() => {
      site.page.blocks.splice(site.index, 1, ...blocks);
    }, "doc", "sidebar");
  },
};

/** Rich text as the plain lines a code block holds: breaks as new lines, entities as characters. */
function codeTextOf(html: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = html.replace(/<br\s*\/?>/gi, "\n");
  return (holder.textContent ?? "").replace(/\u00a0/g, " ");
}

/** Plain lines as rich text: escaped, each line break a <br>. */
function richTextOf(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
}

/**
 * A block turned into another kind (the handle menu's Turn into, the
 * text menu's Turn into ›), keeping every word: a list becomes one line
 * per item (and a code block one item per line), code going to text is
 * escaped, text going to code loses its markup but not its characters.
 * The first block keeps the id.
 */
export function convertBlock(block: Block, kind: BlockKind): Block[] {
  const lines: string[] =
    block.kind === "list"
      ? block.items.map((item) => item.html)
      : block.kind === "code"
        ? block.text.split("\n").map(richTextOf)
        : block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote"
          ? [block.html]
          : [""];
  if (!lines.length) lines.push("");
  const make = (html: string, first: boolean): Block => {
    const replacement = newBlock(kind);
    if (first) replacement.id = block.id;
    if (replacement.kind === "heading" || replacement.kind === "paragraph" || replacement.kind === "quote") replacement.html = html;
    return replacement;
  };
  if (kind === "heading" || kind === "paragraph" || kind === "quote") {
    // Code stays one block, its lines as breaks; a list gives a line per item.
    if (block.kind === "code") return [make(lines.join("<br>"), true)];
    return lines.map((html, index) => make(html, index === 0));
  }
  const replacement = make("", true);
  if (replacement.kind === "list") {
    const from = block.kind === "list" ? block.items : lines.map((html) => ({ html, indent: 0, done: false }));
    replacement.items = from.map((item) => ({ id: `li${Math.random().toString(36).slice(2, 8)}`, html: item.html, indent: item.indent, done: item.done }));
    if (!replacement.items.length) replacement.items = [{ id: `li${Math.random().toString(36).slice(2, 8)}`, html: "", indent: 0, done: false }];
  } else if (replacement.kind === "code") {
    replacement.text = lines.map(codeTextOf).join("\n");
  }
  return [replacement];
}

/* ------------------------------------------------------------------ *
 * The diagram studio
 * ------------------------------------------------------------------ */

/** The note as it was when the studio opened on it: closing refits a drawing only if something was changed since. */
let openedAt: { note: Session; revision: number } | null = null;

/** Whether fitting would change the drawing (tried on a copy). */
function needsFit(diagram: Diagram): boolean {
  return fitCanvas(structuredClone(diagram));
}

export const studio = {
  open(blockId: string): void {
    const diagram = findDiagram(state.doc, blockId);
    if (!diagram) return;
    closeModes();
    openedAt = { note: activeNote(), revision: activeNote().revision };
    state.dia.blockId = blockId;
    state.dia.selection.clear();
    state.dia.editing = null;
    state.dia.zoom = 1;
    paint();
  },

  close(): void {
    const diagram = activeDiagram();
    const looked = openedAt?.note === activeNote() && openedAt.revision === activeNote().revision;
    openedAt = null;
    // Only looked at, or snug already: no step, or the note would be unsaved and its Redo gone for nothing.
    if (diagram?.canvas.autoFit && !looked && needsFit(diagram)) edit(() => fitCanvas(diagram), "doc");
    state.dia.blockId = null;
    state.dia.selection.clear();
    state.dia.editing = null;
    paint();
  },
};

// A mode opening (the planner): the studio and any other mode give way.
setModeOpening((id) => {
  if (studioOpen()) studio.close();
  closeModes(id);
});

/** The page setup a note prints with. */
export function setPrint(patch: Partial<PrintSetup>): void {
  edit((doc) => {
    doc.print = { ...doc.print, ...patch };
  }, "chrome", "doc");
}

/** Keeps an auto-fitting canvas snug after a diagram edit. */
export function refit(): void {
  const diagram = activeDiagram();
  if (diagram && diagram.canvas.autoFit) fitCanvas(diagram);
}

/* ------------------------------------------------------------------ *
 * Files
 * ------------------------------------------------------------------ */

/**
 * Puts a note in front, in its own tab.
 *
 * A blank untouched note is not worth keeping around, so opening
 * something while one is in front reuses it rather than leaving an
 * empty tab behind; a file that is already open is brought forward
 * instead of being opened twice.
 */
/** A file's bytes as base64, for the trip to the back end. */
async function fileBase64(item: File): Promise<string> {
  const buffer = new Uint8Array(await item.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Files the back end reads into a new note (native/src/rpc/wp3.rs): the window's drop handler asks. */
export const DOCUMENT_FILE = /\.(docx|doc|rtf|pdf|csv|xlsx|xlsm)$/i;

/**
 * A note made from a file: its file type (filetypes.ts) tidies it and,
 * where it writes the format back, the note keeps the file as its own.
 */
function adoptOpened(opened: OpenedDoc, name?: string): Session {
  const { doc, path, format, meta } = readied(opened, name);
  return adopt(doc, path, format, meta, false, path ? opened.stamp : undefined);
}

interface OpenedDoc {
  doc: NoterDoc;
  path: string | null;
  format?: SaveFormat;
  source?: string;
  meta?: Record<string, FileJson>;
  stamp?: string;
}

/** What a file opened as, after its file type had its turn: the note, and the file it saves to. */
function readied(opened: OpenedDoc, name?: string): { doc: NoterDoc; path: string | null; format: SaveFormat; meta: Record<string, FileJson> } {
  const from = opened.source ?? name ?? null;
  const type = !opened.path && !(opened.format && noteFormatSpec(opened.format)) && from ? openingType(from) : null;
  if (!type) return { doc: opened.doc, path: opened.path, format: opened.format ?? "noter", meta: {} };
  const info = { name: (from ?? "").split(/[\\/]/).pop() ?? "", path: opened.source ?? null, meta: { ...(opened.meta ?? {}) } };
  if (type.afterOpen) {
    try {
      type.afterOpen(opened.doc, info);
    } catch (error) {
      console.error(`file type ${type.id}: afterOpen failed`, error);
      toast(`${type.pluginName}: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  }
  const back = info.path !== null && savesBack(type, info);
  return { doc: opened.doc, path: back ? info.path : null, format: back ? type.id : opened.format ?? "noter", meta: info.meta };
}

/** A note's file read again as it is now, as opening it would: null when it does not read (gone, half written). */
export async function readAgain(note: Session): Promise<{ doc: NoterDoc; meta: Record<string, FileJson>; stamp: string | null } | null> {
  if (!note.path) return null;
  const opened = await rpc.openFile({ path: note.path, ...extensionsParam() });
  if (!opened.doc) return null;
  const { doc, path, format, meta } = readied({ ...opened, doc: opened.doc });
  runHook("after-open", () => docHooks.afterOpen(doc, { path, format }));
  return { doc, meta, stamp: opened.stamp ?? null };
}

/** A note a plugin made or read (`api.workspace.openNote`), opened in a tab of its own like any other. */
export function openNoteDoc(doc: NoterDoc, path: string | null = null, format: SaveFormat = "noter"): void {
  adopt(doc, path, format);
}

/**
 * Opens a document in a tab: the one its file already has, the blank
 * note in front, or a new one. A file that is open with unsaved changes
 * comes to the front as it is (`replace` brings back a draft of it, which
 * is newer than what is there).
 */
function adopt(doc: NoterDoc, path: string | null, format: SaveFormat = "noter", meta: Record<string, FileJson> = {}, replace = false, seen: string | null = null): Session {
  const dirty = path && !replace ? sessions.find((session) => session.path === path && session.dirty) : undefined;
  if (dirty) {
    bringToFront(dirty.id);
    settleOpened();
    // After the caller's "Opened …", which is not what happened.
    queueMicrotask(() => toast(`${noteLabel(dirty)} is already open with unsaved changes: they are kept. File › Discard changes goes back to the saved note.`, "info"));
    return dirty;
  }
  runHook("after-open", () => docHooks.afterOpen(doc, { path, format }));
  if (path) {
    const already = sessions.find((session) => session.path === path);
    if (already) {
      loadNote(already, doc, seen);
      already.format = format;
      already.fileMeta = meta;
      bringToFront(already.id);
      settleOpened();
      return already;
    }
  }

  const current = activeNote();
  if (untouched(current)) {
    loadNote(current, doc, seen);
    current.path = path;
    current.format = format;
    current.fileMeta = meta;
    current.saveBackAgreed = undefined;
    current.pageId = doc.pages[0]!.id;
    current.blockId = null;
    current.dia.blockId = null;
    current.dia.selection.clear();
    current.dia.editing = null;
    settleOpened();
    return current;
  }

  const session = newSession(doc, path, format);
  session.fileMeta = meta;
  session.seen = seen;
  sessions.splice(sessions.indexOf(current) + 1, 0, session);
  bringToFront(session.id);
  settleOpened();
  return session;
}

/** A note nobody has typed into, saved, or opened from anywhere. */
function untouched(session: Session): boolean {
  // One being saved will have a file: the document opened in its place would be taken for it.
  if (session.dirty || session.path || isSaving(session)) return false;
  if (session.doc.pages.length !== 1) return false;
  const blocks = session.doc.pages[0]!.blocks;
  if (blocks.length !== 1) return false;
  const only = blocks[0]!;
  return only.kind === "paragraph" && !only.html.trim();
}

function settleOpened(): void {
  void refreshRecent();
  void refreshTitle();
  paint();
  onLoaded();
}

async function refreshTitle(): Promise<void> {
  const note = activeNote();
  const name = note.path ? note.path.split(/[\\/]/).pop()! : note.doc.title || "Untitled note";
  await rpc.setTitle({ title: `Noter  ${name}${note.dirty ? " *" : ""}` });
}

/* ------------------------------------------------------------------ *
 * Tabs
 * ------------------------------------------------------------------ */

export const tabs = {
  list(): Session[] {
    return sessions;
  },

  activeId(): string {
    return activeSessionId;
  },

  select(id: string): void {
    if (sessions.some((session) => session.id === id)) navigated();
    if (id === activeSessionId || !sessions.some((session) => session.id === id)) return;
    bringToFront(id);
    void refreshTitle();
    paint();
  },

  /** Ctrl-Tab and friends: the next or previous note, wrapping round. */
  step(delta: number): void {
    if (sessions.length < 2) return;
    const at = sessions.findIndex((session) => session.id === activeSessionId);
    const next = sessions[(at + delta + sessions.length) % sessions.length]!;
    tabs.select(next.id);
  },

  at(index: number): void {
    const session = sessions[index];
    if (session) tabs.select(session.id);
  },

  /**
   * Shuts one note. Unsaved work is offered up first, with the note it
   * belongs to in front, so the prompt is about something visible.
   */
  async close(id: string): Promise<boolean> {
    const session = sessions.find((entry) => entry.id === id);
    if (!session) return false;
    if (id === activeSessionId) leaveHook?.();
    if (session.dirty) {
      tabs.select(id);
      if (!(await guard(session, "closing this note"))) return false;
    }
    // Looked up now: tabs may have come, gone or been closed during the question and the save.
    const at = sessions.indexOf(session);
    if (at === -1) return true;
    sessions.splice(at, 1);
    onClosed(session);
    if (!sessions.length) sessions.push(newSession(emptyDoc(), null));
    frontBefore = frontBefore.filter((entry) => entry !== id && sessions.some((other) => other.id === entry));
    if (activeSessionId === id) {
      // Back to the note that was in front before this one (a note opened
      // and closed again returns to where one was), else its neighbour.
      activeSessionId = frontBefore.pop() ?? sessions[Math.min(at, sessions.length - 1)]!.id;
    }
    void refreshTitle();
    paint();
    return true;
  },
};

/**
 * Closes every note but the one in front, unsaved ones too and without
 * asking (their drafts go, as a discarded note's do). Only the end-to-end
 * harness calls it (through `__noterCloseOthers`), so a long run does not
 * pile up hundreds of notes from earlier scenarios. Returns how many went.
 */
export function closeOtherNotesQuietly(): number {
  const keep = activeNote();
  const gone = sessions.filter((session) => session !== keep);
  sessions.splice(0, sessions.length, keep);
  for (const session of gone) onClosed(session);
  frontBefore = [];
  void refreshTitle();
  paint();
  return gone.length;
}
(globalThis as { __noterCloseOthers?: () => number }).__noterCloseOthers = closeOtherNotesQuietly;

/** Run after a document opens, so the shell can settle the view. */
let onLoaded: () => void = () => {};

export function setLoadedHook(hook: () => void): void {
  onLoaded = hook;
}

async function refreshRecent(): Promise<void> {
  const info = await rpc.fileInfo({});
  state.recent = info.recent;
  paint("chrome");
}

/**
 * Offers to save before something would throw work away.
 * Returns false when the person backed out.
 */
async function guard(note: Session, action: string): Promise<boolean> {
  if (!note.dirty) return true;
  const { choice } = await rpc.confirmDiscard({
    action,
    detail: note.path ?? `"${note.doc.title || "Untitled note"}" has never been saved.`,
  });
  if (choice === "cancel") return false;
  if (choice === "discard") return true;
  const saved = await file.save(note);
  // Words typed while it was being written are not in the file, half typed ones too: stay, rather than lose them.
  if (note === activeNote()) readHook?.();
  return saved && !note.dirty;
}

/**
 * The same question for every open note, one at a time, with each in
 * front while it is asked. Backing out of any of them calls the whole
 * thing off.
 */
async function guardEvery(action: string): Promise<boolean> {
  for (const session of [...sessions]) {
    if (!session.dirty) continue;
    tabs.select(session.id);
    if (!(await guard(session, action))) return false;
  }
  return true;
}

/**
 * The copy that goes to disk. Typing leaves whatever the engine put in
 * the DOM behind in the model until the field is left, so the document
 * takes the same trip through the normaliser on the way out as it does
 * on the way in: tidy markup, no surprises in the file.
 */
function forSaving(note: Session = activeNote()): NoterDoc {
  const doc = normalizeDoc(JSON.parse(JSON.stringify(note.doc))) ?? note.doc;
  try {
    docHooks.printing(doc);
  } catch (error) {
    console.error("preparing the note for print failed", error);
  }
  return doc;
}

/** Waits only when there is something to wait for: a save starts at once otherwise. */
function prepared(doc: NoterDoc): Promise<void> | void {
  return docHooks.preparing(doc) ?? undefined;
}

/**
 * What the plugin host does at a note's moments (plugins/host.ts):
 * `beforeSave` changes the note just before it is written (as
 * one undo step), `afterOpen` a document just read, before it is shown,
 * `saved` hears that a note was written, and `printing` dresses the copy
 * that is written (a plugin block's printed look).
 */
export interface DocHooks {
  beforeSave(note: Session): void;
  afterOpen(doc: NoterDoc, info: { path: string | null; format: SaveFormat }): void;
  saved(note: Session): void;
  printing(doc: NoterDoc): void;
  /** What the document needs read before it is written (a base over the vault: vaultrows.ts); null: nothing. */
  preparing(doc: NoterDoc): Promise<void> | null;
}

const docHooks: DocHooks = { beforeSave: () => {}, afterOpen: () => {}, saved: () => {}, printing: () => {}, preparing: () => null };

export function setDocHooks(hooks: Partial<DocHooks>): void {
  Object.assign(docHooks, hooks);
}

function runHook(name: string, run: () => void): void {
  try {
    run();
  } catch (error) {
    console.error(`${name} failed`, error);
  }
}

/** How long a save may take before the person can go on without it. */
const SAVE_MS = 10_000;

/**
 * What a save came to, or null when it has not ended in time (a disk that
 * does not answer): whoever waits for it (closing the tab, quitting, Save
 * every open note) goes on with the note still unsaved. The save goes on
 * too, and says how it ended.
 */
async function untilLate(note: Session, save: Promise<SaveResult | null>): Promise<SaveResult | null> {
  try {
    return await within(SAVE_MS, save);
  } catch (error) {
    if (!(error instanceof Late)) throw error;
    toast(`“${noteLabel(note)}” is still being saved. It stays unsaved here until that is done; Save as can put it somewhere else.`, "error");
    // Saved since, by another save: its words are in a file.
    const failed = () => void (note.dirty && toast(`“${noteLabel(note)}” was not saved.`, "error"));
    save.then((saved) => (saved ? announceSaved(note, saved.message) : failed()), failed);
    return null;
  }
}

export const file = {
  async new(): Promise<void> {
    adopt(emptyDoc(), null);
    toast("New note");
  },

  /**
   * Opens a document made in the view (a template, an import) as a new,
   * unsaved note in its own tab. `path` names a file it should save to,
   * for a template being edited in ~/Noter/templates.
   */
  openDoc(doc: NoterDoc, path: string | null = null): void {
    adopt(normalizeDoc(doc) ?? doc, path);
  },

  async open(path?: string): Promise<void> {
    // A workspace file (double-clicked, or from the command line) opens its notes.
    if (path && /\.noter-workspace$/i.test(path) && workspaceOpener) {
      await workspaceOpener(path);
      return;
    }
    // Several files at once when the dialog is doing the choosing; a
    // named path — the recent list, a drop — opens just that one.
    if (path) {
      // A Word, PDF or CSV file whose plugin is off: say which plugin opens it.
      const refused = openRefusal(path);
      if (refused) {
        toast(refused, "error");
        return;
      }
      const result = await rpc.openFile({ path, ...extensionsParam() });
      if (result.doc) {
        adoptOpened({ ...result, doc: result.doc });
        toast(result.message, "ok");
      } else if (result.message) {
        toast(result.message, "error");
      }
      return;
    }
    const result = await rpc.openFiles({ ...extensionsParam() });
    const refusals: string[] = [];
    let opened = 0;
    for (const entry of result.opened) {
      const refused = entry.source ? openRefusal(entry.source) : null;
      if (refused) refusals.push(refused);
      else {
        adoptOpened(entry);
        opened += 1;
      }
    }
    if (refusals.length) toast(refusals.join(" "), "error");
    else if (result.message) toast(result.message, opened ? "ok" : "error");
  },

  /** Reads a plain HTML file — one Noter did not write — as a note. */
  async import(path?: string): Promise<void> {
    const result = await rpc.importFile(path ? { path } : {});
    if (result.doc) {
      adopt(result.doc, result.path);
      toast(result.message, "ok");
    } else if (result.message) {
      toast(result.message, "error");
    }
  },

  async sample(): Promise<void> {
    const result = await rpc.openSample({});
    if (result.doc) {
      adopt(result.doc, result.path);
      toast(result.message, "ok");
    } else if (result.message) {
      toast(result.message, "error");
    }
  },

  /**
   * A Word, RTF, PDF, CSV or Excel file dropped on the window: the back
   * end reads it (native/src/rpc/wp3.rs) into a new note in its own tab,
   * or a plan when a sheet is a task list.
   */
  async dropDocument(item: File): Promise<void> {
    const refused = openRefusal(item.name);
    if (refused) {
      toast(refused, "error");
      return;
    }
    toast(`Reading ${item.name}\u2026`, "info");
    try {
      // A file type a plugin reads in the view: read right here.
      const type = openingType(item.name);
      if (type && typeof type.open === "function") {
        adoptOpened({ doc: readViewFile(item.name, null, new Uint8Array(await item.arrayBuffer())), path: null }, item.name);
        toast(`Opened ${item.name}. Save it to keep it.`, "ok");
        return;
      }
      const result = await rpc.openDocument({ bytes: await fileBase64(item), name: item.name });
      if (result.doc) {
        adoptOpened({ ...result, doc: result.doc, path: null }, item.name);
        toast(result.message, "ok");
      } else {
        toast(result.message || `Could not read ${item.name}`, "error");
      }
    } catch (error) {
      toast(`Could not open ${item.name}: ${error instanceof Error ? error.message : String(error)}`, "error");
    }
  },

  /**
   * Writes a note to its file (the one in front, unless named). Returns
   * true when it ended up on disk. `over`: the version of that file the
   * person agreed to replace.
   */
  async save(note: Session = activeNote(), over?: FileVersion): Promise<boolean> {
    for (;;) {
      const { format } = note;
      const hasFile = !!note.path;
      const asked = hasFile ? writingType(format) : null;
      if (asked && !(await agreeToSaveBack(note, asked))) return false;
      if (hasFile && noteFormatSpec(format) && !asked) warnPlanOnly(note);
      if (hasFile) runHook("before-save", () => docHooks.beforeSave(note));
      const ready = prepared(note.doc);
      if (ready) await ready;
      let next: "again" | "where" | null = null;
      let changed: FileVersion | null = null;
      const saved = await untilLate(note, saveNote(note, async () => {
        const { path } = note;
        const writer = path ? writingType(note.format) : null;
        // Another save gave it a file or a format since the questions above: they are asked again, outside the turn.
        if (note.format !== format || !!path !== hasFile || (writer && mustAgree(note, writer))) {
          next = "again";
          return null;
        }
        const doc = forSaving(note);
        const rendered = writer ? await renderWith(writer, doc, { reason: "save", path, meta: note.fileMeta, scope: "note", whole: doc }) : undefined;
        const seen = over && over.path === path ? over.stamp : note.seen;
        const result = await rpc.saveFile({ doc, path, format, ...(rendered ? { rendered } : {}), ...(seen ? { seen } : {}) });
        // Something later in Noter wrote the file: this note's own save, whose stamp it has by the next turn, or a change to ask about.
        if (result.overtaken) [next, over] = ["again", undefined];
        else if (result.needsSaveAs) next = "where";
        else if (result.changed && path) changed = { path, stamp: result.changed };
        else if (result.cancelled && result.message) toast(result.message, "error");
        return result.needsSaveAs || result.cancelled ? null : { ...result, format };
      }));
      if (next === "again") continue;
      if (next === "where") return askSaveAs(note);
      if (changed) return settleConflict(note, changed);
      if (saved) announceSaved(note, saved.message);
      return !!saved;
    }
  },

  /** `free`: under a name no file has yet, never over one. */
  async saveAs(directory?: string, filename?: string, format?: SaveFormat, note: Session = activeNote(), free = false): Promise<boolean> {
    const chosen = format ?? note.format;
    const writer = writingType(chosen);
    if (noteFormatSpec(chosen) && !writer) warnPlanOnly(note, chosen);
    runHook("before-save", () => docHooks.beforeSave(note));
    const ready = prepared(note.doc);
    if (ready) await ready;
    let saved: SaveResult | null = null;
    await writeNew(async (how) => {
      let answer: SaveResult = { cancelled: true, path: null, message: "" };
      const write = async () => {
        const doc = forSaving(note);
        const rendered = writer ? await renderWith(writer, doc, { reason: "save", path: null, meta: note.fileMeta, scope: "note", whole: doc }) : undefined;
        answer = await rpc.saveFileAs({ doc, directory, filename, format: chosen, ...(rendered && writer ? { rendered, extension: writer.extensions[0]! } : {}), ...(free ? { free } : {}), ...how });
        if (answer.cancelled) {
          // Overtaken by a later save of this note: its words are in a file.
          if (answer.message && !answer.taken && !(answer.overtaken && !note.dirty)) toast(answer.message, "error");
          return null;
        }
        return { ...answer, format: chosen, agreed: !!writer };
      };
      // A new name is safe beside a save that hangs on the old one: it does not wait for ever.
      saved = await untilLate(note, saveNote(note, write, SAVE_MS / 2));
      return answer;
    });
    if (saved) announceSaved(note, (saved as SaveResult).message);
    return !!saved;
  },

  /**
   * Throws away everything since the note was last saved (or opened):
   * the note goes back to that, and the step is on the undo stack, so
   * Undo brings the changes back if that was a mistake.
   */
  revert(): boolean {
    const note = activeNote();
    if (!note.dirty) {
      toast("Nothing to discard: no changes since the last save.", "info");
      return false;
    }
    revertNote(note);
    paint();
    toast("Changes discarded. Undo brings them back.", "ok");
    return true;
  },

  /** Writes every open note that has somewhere to go. */
  async saveAll(): Promise<void> {
    let written = 0;
    for (const session of [...sessions]) {
      if (!session.dirty) continue;
      if (await file.save(session)) written += 1;
    }
    toast(written ? `Saved ${written} note${written === 1 ? "" : "s"}` : "Nothing to save", "ok");
  },

  async export(
    format: ExportFormat,
    directory?: string,
    filename?: string,
    diagramId?: string,
  ): Promise<boolean> {
    const note = activeNote();
    // WeasyPrint takes a moment over a long note, so say what is happening.
    if (format === "pdf") toast("Rendering the PDF\u2026", "info");
    const ready = prepared(note.doc);
    if (ready) await ready;
    const doc = forSaving(note);
    // Word wants a PNG beside every SVG, and only the view can draw one.
    const rasters = format === "docx" ? await docxRasters(doc) : undefined;
    const result = await writeNew((how) => rpc.exportFile({ doc, format, directory, filename, diagramId, rasters, ...how }));
    toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
    return !result.cancelled;
  },

  async close(): Promise<void> {
    await tabs.close(activeSessionId);
  },

  /**
   * Drops a file that was dragged onto the window into the editor. A
   * note Noter wrote comes back exactly; any other HTML is read as best
   * it can be, which is what the import does.
   */
  async openText(source: string, name: string): Promise<void> {
    // A file a plugin reads as text (a plan as MS Project XML or a CSV task list: docformats.ts).
    const opener = textOpener(name, source);
    if (opener) {
      try {
        const opened = opener.open(source, name);
        adopt(opened.doc, null, opened.format ?? "noter");
        toast(opened.message ?? `Opened ${name}. Save to give it a home.`, "ok");
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
      }
      return;
    }
    const own = fromHtml(source);
    const doc = own ?? (/\.x?html?$/i.test(name) ? docFromHtml(source, { title: name.replace(/\.[^.]+$/, "") }) : null);
    if (!doc) {
      toast(`${name} does not carry a Noter document`, "error");
      return;
    }
    adopt(doc, null);
    toast(
      own ? `Opened ${name}. Save to give it a home.` : `Imported ${name}. Save to keep it.`,
      "ok",
    );
  },
};

/** After a note was written: the title, the recent list, the explorer's row and the plugins hear of it. */
function announceSaved(note: Session, message: string): void {
  void refreshRecent();
  void refreshTitle();
  // The explorer too: the note's row loses its unsaved dot and takes the file's name.
  paint("chrome", "sidebar");
  toast(message, "ok");
  runHook("saved", () => docHooks.saved(note));
}

/** What to do with a note whose file another program wrote since it was read. */
export type ConflictChoice = "copy" | "over" | "compare" | "cancel";

/** The dialog that asks (filechange.ts); without one nothing is written. */
let askConflict: (note: Session) => Promise<ConflictChoice> = async () => "cancel";
let showConflict: (note: Session) => Promise<void> = async () => {};

export function setConflictDialog(ask: typeof askConflict, show: typeof showConflict): void {
  askConflict = ask;
  showConflict = show;
}

/** A file as it was when it was looked at. */
interface FileVersion {
  path: string;
  stamp: string;
}

/** A save found something else in the file (`changed`): nothing was written, and the person says what happens. */
async function settleConflict(note: Session, changed: FileVersion): Promise<boolean> {
  tabs.select(note.id);
  note.told = changed.stamp;
  const choice = await askConflict(note);
  if (choice === "compare") await showConflict(note);
  if (choice === "over") {
    // Over the version asked about: one written since then asks again.
    return file.save(note, changed);
  }
  if (choice !== "copy" || !note.path) return false;
  const slash = Math.max(note.path.lastIndexOf("/"), note.path.lastIndexOf("\\"));
  const name = note.path.slice(slash + 1).replace(/(\.noter)?\.[^.]+$/i, "");
  return file.saveAs(note.path.slice(0, slash) || "/", `${name} (my changes)`, note.format, note, true);
}

/** Asks where a note goes, with that note in front: the dialog is about what is on screen. */
function askSaveAs(note: Session): Promise<boolean> {
  tabs.select(note.id);
  return saveAsPrompt();
}

/**
 * Writes the note (or a page of it, or the selected blocks) as a file
 * type's format, beside it: `exportRendered` in the folder and under the
 * name given. The type renders; the back end writes.
 */
export async function exportWithType(
  type: FileType,
  options: { directory?: string; filename?: string; scope?: WriteScope; pageId?: string | null; blockIds?: string[]; withChildren?: boolean; preset?: ExportPreset; doc?: NoterDoc } = {},
): Promise<boolean> {
  const scope = options.scope ?? "note";
  // This note and page, whatever is in front once it is ready.
  const note = activeNote();
  const pageId = options.pageId ?? note.pageId;
  const ready = prepared(note.doc);
  if (ready) await ready;
  const whole = forSaving(note);
  // A part already cut out (a branch of the explorer), or the note cut to the scope.
  const doc = options.doc ?? docForScope(whole, scope, { pageId, blockIds: options.blockIds, withChildren: options.withChildren });
  if (type.id === "pdf") toast("Rendering the PDF\u2026", "info");
  const rendered = await renderWith(type, doc, { reason: "export", path: null, meta: note.fileMeta, scope, whole, ...(options.preset ? { preset: options.preset } : {}) });
  const result = await writeNew((how) => rpc.exportRendered({ rendered, extension: type.extensions[0]!, filename: options.filename || fileStem(doc.title), ...(options.directory ? { directory: options.directory } : {}), ...how }));
  toast(result.message || "Export cancelled", result.cancelled ? (result.message ? "error" : "info") : "ok");
  return !result.cancelled;
}

/**
 * Before the first save back to a file Noter did not write (a .docx):
 * the type's note on what the format does not keep, and a choice. The
 * shell installs the dialog; without one (tests) it goes ahead.
 */
let saveBackConfirm: (type: FileType, path: string) => Promise<"save" | "note" | "cancel"> = async () => "save";

export function setSaveBackConfirm(confirm: typeof saveBackConfirm): void {
  saveBackConfirm = confirm;
}

function mustAgree(note: Session, type: FileType): boolean {
  return note.saveBackAgreed !== note.format && !!type.saveBackNote && !!note.path;
}

async function agreeToSaveBack(note: Session, type: FileType): Promise<boolean> {
  if (!note.path || !mustAgree(note, type)) return true;
  const { format } = note;
  const choice = await saveBackConfirm(type, note.path);
  if (choice === "save") {
    note.saveBackAgreed = format;
    return true;
  }
  if (choice === "note") void askSaveAs(note);
  return false;
}

/**
 * A note saved in a format that keeps only part of it (a plan as MS
 * Project XML: docformats.ts `warn`) says so — once per note, not at
 * every Ctrl S.
 */
const warned = new Set<string>();

function warnPlanOnly(note: Session, format: SaveFormat = note.format): void {
  if (warned.has(note.id)) return;
  const message = noteFormatSpec(format)?.warn?.(note.doc) ?? null;
  if (message) {
    warned.add(note.id);
    toast(message, "info");
  }
}

/**
 * Save as needs a folder and a name. The folder comes from the native
 * picker; the name is asked for by the view, which the shell installs
 * here so file commands can reach it from anywhere.
 */
let saveAsPrompt: () => Promise<boolean> = async () => file.saveAs();

export function setSaveAsPrompt(prompt: () => Promise<boolean>): void {
  saveAsPrompt = prompt;
}

/* ------------------------------------------------------------------ *
 * Window chrome
 * ------------------------------------------------------------------ */

/**
 * What happens before the window closes. By default every unsaved note
 * is offered for saving; with drafts on (`drafts.ts`), nothing is asked
 * and the drafts bring the unsaved notes back next time.
 */
let beforeQuit: () => Promise<boolean> = () => askBeforeQuitting();

/** The default before quitting: every unsaved note offered for saving, one at a time. */
export function askBeforeQuitting(): Promise<boolean> {
  return guardEvery("quitting");
}

export function setBeforeQuit(hook: () => Promise<boolean>): void {
  beforeQuit = hook;
}

let onClosed: (note: Session) => void = () => {};

/** Called when a note's tab is closed (after any question about saving it). */
export function setClosedHook(hook: (note: Session) => void): void {
  onClosed = hook;
}

/** Every open note, in tab order (for drafts and Find in Notes). */
/**
 * A plugin's kind of block whose reader came after notes holding it were
 * opened (plugins start after the first notes are read, or it was turned
 * on again): those blocks were kept exactly as read; now its reader reads
 * them, in each open note and in what each note was when opened, so
 * the note is no more unsaved than it was.
 */
const readKinds = new Set<string>();

function rereadKind(kind: string, read: (raw: Record<string, unknown>, id: string) => Block): void {
  const reread = (doc: NoterDoc) => {
    for (const page of doc.pages) {
      page.blocks = page.blocks.map((block) => {
        if (block.kind !== kind) return block;
        try {
          return read(block as unknown as Record<string, unknown>, block.id);
        } catch (error) {
          console.error(`reading a ${kind} block again failed`, error);
          return block;
        }
      });
    }
  };
  for (const session of sessions) {
    if (!session.doc.pages.some((page) => page.blocks.some((block) => block.kind === kind))) continue;
    rereadNote(session, reread);
  }
}

onPluginBlockFormats(() => {
  for (const kind of PLUGIN_KINDS.keys()) {
    const format = kindFormat(kind);
    if (!format?.normalize) {
      readKinds.delete(kind);
      continue;
    }
    if (readKinds.has(kind)) continue;
    readKinds.add(kind);
    rereadKind(kind, format.normalize);
  }
});

export function allNotes(): readonly Session[] {
  return sessions;
}

/**
 * Brings back a note that was left unsaved when Noter last closed: it
 * opens in a tab, still marked unsaved, still pointing at its file.
 */
export function restoreDraft(doc: NoterDoc, path: string | null, format: SaveFormat, key: string, original: string | null, seen: string | null = null): void {
  const note = adopt(doc, path, restoredFormat(path, format), {}, true, seen);
  note.draftKey = key;
  // What Discard changes goes back to: the file as it is on disk, when known.
  restoreUnsaved(note, original);
  paint();
}

/**
 * Opens a note from the last session in a tab of its own, quietly (no
 * toast per tab; `session.ts` sums it up). Returns its tab.
 */
export function reopenNote(doc: NoterDoc, path: string | null, format: SaveFormat, source?: string, meta?: Record<string, FileJson>, stamp?: string): Session {
  // A Word or CSV file kept as its own file: its file type opens it again (filetypes.ts).
  if (source && !path) return adoptOpened({ doc, path, format, source, ...(meta ? { meta } : {}), ...(stamp ? { stamp } : {}) });
  return adopt(doc, path, format, {}, false, stamp);
}

/** The format a note restored with a file of its own saves in: a plugin's, when the file is one it writes back. */
function restoredFormat(path: string | null, format: SaveFormat): SaveFormat {
  if (!path || format !== "noter" || /\.noter(\.html)?$|\.html?$/i.test(path)) return format;
  const type = openingType(path);
  return type && writingType(type.id) && type.saveBack ? type.id : format;
}

let workspaceOpener: ((path: string) => Promise<unknown>) | null = null;

/** How a `.noter-workspace` path handed to `file.open` is opened (session.ts). */
export function setWorkspaceOpener(open: (path: string) => Promise<unknown>): void {
  workspaceOpener = open;
}

let onQuitting: () => Promise<void> = async () => {};

/** Run once closing is settled (every question answered): the session is written here. */
export function setQuittingHook(hook: () => Promise<void>): void {
  onQuitting = hook;
}

/** A close being settled: a second press of a close button while its questions are up asks nothing more. */
let closing = false;
/** How long quitting waits for the session to be written: the notes are safe by then. */
const SESSION_MS = 3000;

export const windowChrome = {
  async control(action: WindowAction): Promise<void> {
    if (action === "close") {
      // On every press: the shell closes a window it has not heard from for 3 s (desktop/src/shell.rs).
      void refreshTitle().catch(() => {});
      if (closing) return;
      closing = true;
      try {
        // A hook that fails (drafts that cannot be written) falls back to asking about each unsaved note.
        if (!(await beforeQuit().catch(() => guardEvery("quitting")))) return;
        await within(SESSION_MS, onQuitting()).catch((error) => console.error("Writing the session failed", error));
      } finally {
        closing = false;
      }
    }
    const result = await rpc.windowControl({ action });
    // No edge grips on a maximised window (layout.ts).
    document.body.classList.toggle("window-maximized", result.maximized);
  },
};

/**
 * The title bar's file slot: the file's name, or "Not saved" for a note
 * that has no file yet. The unsaved state is the bar's dot, not a "*".
 */
export function fileName(): string {
  return state.path ? state.path.split(/[\\/]/).pop()! : "Not saved";
}

/** How the note in front saves: as itself, or as its plan in MS Project XML. */
export function saveFormat(): SaveFormat {
  return activeNote().format;
}

/** The short name a tab wears: the file, or the note's own title. */
export function noteLabel(session: Session): string {
  if (session.path) return session.path.split(/[\\/]/).pop()!.replace(/\.noter\.html$/i, "");
  return session.doc.title || "Untitled note";
}

void refreshRecent();
