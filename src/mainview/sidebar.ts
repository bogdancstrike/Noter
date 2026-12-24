/**
 * The sidebar: the note's pages as a tree of directories and pages.
 *
 * A directory is a page with a kind the person named ("Project",
 * "Module", "Epic" …; `DocPage.folderKind`); a page with pages under it
 * is a parent whether or not it is a directory. The tree is the flat
 * `doc.pages` list read through `shared/pagetree.ts`; every change goes
 * through `pages` in state.ts, so each is one undo step.
 *
 * What it offers
 *   - Click a row to go to the page (leaving the studio or planner).
 *   - The caret folds a branch; Fold all / Unfold all in the head.
 *   - "+" on a row adds inside it; the head's buttons add a page (with
 *     the template picker, Blank by default) or a directory (name + kind).
 *   - Drag a row onto another: the top quarter puts it before, the
 *     bottom quarter after, the middle inside (see dnd.ts).
 *   - Right-click or "⋯" for everything else: rename, change kind,
 *     indent, outdent, move, duplicate, export, delete. The menu hangs
 *     below the row and the row is outlined while it is open (rowmenu.ts).
 *   - Keyboard: the rows are `treeitem`s of the explorer's one tree
 *     (vaultview.ts), which moves the focus over them with ↑ ↓ Home End
 *     and ← → (fold and unfold, or go to the parent / first child);
 *     `pageRowKey` adds Enter (open), F2 (rename in place), Delete,
 *     Alt Shift ← → (outdent, indent), Alt Shift ↑ ↓ (move), Ctrl A and
 *     the Menu key.
 *   - A new page, directory or template page takes the caret
 *     (`focusNewPage`): its first empty block, or its title when no
 *     name was given.
 *   - A filter box narrows the tree to matching pages and their parents.
 *
 * Under the page in front, its headings and drawings make an outline to
 * jump to, as before.
 */
import { contextContributions, menuAdditions } from "./menuregistry";
import { BLOCK_LABEL, blockSummary, diagramBlock, newFolder, newGraphPage, newPage } from "../shared/document";
import { sameNote } from "../shared/itemref";
import { dailyPage, isoDate, templateById } from "../shared/notetemplates";
import { iconSvg } from "../shared/icons";
import { uiIcon } from "./uiicons";
import { closeSettings } from "./settingsview";
import { closeDocs } from "./docsview";
import { closeGraph, openGraph } from "./graphview";
import { reveal } from "./reveal";
import { exportPages } from "./actions";
import { renamePageWithLinks } from "./renamelinks";
import { clearSelection, isSelected, onSelection, pruneSelection, select, selection, selectionAnchor, selectModeOn, setSelectionAnchor, setSelectMode } from "./selection";
import { activeNoteKey, confirmDeleteDialog, pageRef, selectionMenu } from "./platform";
import { platformMenu } from "./itemactions";
import { quickPick } from "./commandpalette";
import {
  ancestors,
  canIndent,
  canOutdent,
  nudgePage,
  descendantCount,
  folderKinds,
  hasChildren,
  isFolder,
  levelOf,
  subtree,
  visiblePages,
} from "../shared/pagetree";
import { plainText } from "../shared/richtext";
import { freshName, newPagePlace, pageRoots, placeLabel, type NewPlace } from "../shared/treemoves";
import { cutPages, isCutPage, pagesCut, pastePages } from "./explorercut";
import { PAGE_ROLES, PAGE_ROLE_LABEL, type Block, type DocPage } from "../shared/types";
import { clear, h, inlineRename, isSecondClick, menu, menuAt, modal, toast, type MenuEntry } from "./dom";
import { startDrag } from "./dnd";
import { explorerRows, filtering, passesFilter, pickRange, rowElement, RowList, type ExplorerRow } from "./explorertree";
import { openRowMenu } from "./rowmenu";
import type { Strip } from "./rowboxes";
import { activeNote, allNotes, clipboard, collapsedPages, noteLabel, pages, paint, rpc, state } from "./state";
import { pagesFor, templateGallery } from "./templategallery";

/* ------------------------------------------------------------------ *
 * Hooks the shell fills in (export and import live in other modules)
 * ------------------------------------------------------------------ */

export interface SidebarHooks {
  /** Extra entries for a page's menu, e.g. "Export this directory…". */
  pageEntries?: (page: DocPage) => MenuEntry[];
}

let hooks: SidebarHooks = {};

export function setSidebarHooks(next: SidebarHooks): void {
  hooks = next;
}

/* ------------------------------------------------------------------ *
 * The caret after creating (A12)
 * ------------------------------------------------------------------ */

/** Puts the caret at the start (or, with `all`, selects all) of an editable field. */
function caretInto(field: HTMLElement, all: boolean): void {
  field.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(field);
  if (!all) range.collapse(true);
  const chosen = window.getSelection();
  chosen?.removeAllRanges();
  chosen?.addRange(range);
  field.scrollIntoView({ block: "nearest" });
}

/**
 * Where the caret goes in a page just made: its first empty text block
 * (a template's first blank to fill), else its first text block; its
 * title, all selected so typing replaces it, when the name was left
 * empty (`named` false) or the page has no text block at all.
 */
function newPageField(doc: HTMLElement, named: boolean): { field: HTMLElement; all: boolean } | null {
  const title = doc.querySelector<HTMLElement>('.sheet__title[contenteditable="true"]');
  if (!named && title) return { field: title, all: true };
  const fields = [...doc.querySelectorAll<HTMLElement>('.blk[data-block] .rt[contenteditable="true"], .blk[data-block] [contenteditable="true"]')];
  const field = fields.find((entry) => !entry.textContent?.trim()) ?? fields[0];
  if (field) return { field, all: false };
  return title ? { field: title, all: true } : null;
}

/**
 * After New page / directory / template page (or a new note): the caret
 * goes into the page in front, so one can type at once, keyboard only.
 * The dialog that asked has just closed and handed the focus back to
 * whatever opened it (often a menu that is gone, so <body>); this waits
 * for the page to be drawn, then takes the focus, and checks a few
 * frames later that nothing took it back.
 */
export function focusNewPage(named = true): void {
  const pageId = state.pageId;
  let frames = 0;
  let held = 0;
  const step = () => {
    frames += 1;
    // Gone to another page meanwhile, or the page never drew (a canvas page has no sheet).
    if (state.pageId !== pageId || frames > 30) return;
    const doc = document.getElementById("doc");
    const target = doc ? newPageField(doc, named) : null;
    if (target) {
      if (!doc!.contains(document.activeElement)) caretInto(target.field, target.all);
      // Kept for a few frames: a closing dialog may hand the focus back late.
      held += 1;
      if (held >= 4) return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ *
 * Where new pages go (task 161, shared/treemoves.ts)
 *
 * Every "New" takes a `parentId`: a page's id puts the new page inside
 * that page; `TOP_LEVEL` at the note's top level; null "here" — inside
 * the open page when it is a directory, else beside the open page.
 * ------------------------------------------------------------------ */

/** The `parentId` that means the note's top level. */
export const TOP_LEVEL = ":top";

/** Where a new page goes for a `parentId` (see above). */
export function newPlaceFor(parentId: string | null): NewPlace {
  if (parentId === TOP_LEVEL) return newPagePlace(state.doc.pages, state.pageId, "root");
  if (parentId) return { parentId, afterId: null, inside: state.doc.pages.find((page) => page.id === parentId) ?? null };
  return newPagePlace(state.doc.pages, state.pageId, "here");
}

/** What `pages.insert` takes for a `parentId`. */
export function whereFor(parentId: string | null): { parentId?: string | null; afterId?: string | null } {
  const place = newPlaceFor(parentId);
  return place.parentId ? { parentId: place.parentId } : place.afterId ? { afterId: place.afterId } : {};
}

/** "in “Payments”" or "at the top level": where a new page for `parentId` lands, for titles and tooltips. */
export function newPlaceLabel(parentId: string | null): string {
  return placeLabel(newPlaceFor(parentId));
}

/** The row's title becomes a text box; the page is renamed in the note it was in then. */
function renameRow(title: HTMLElement, page: DocPage): void {
  const note = activeNote();
  inlineRename(title, page.title, (name) => void renamePageWithLinks(note, page.id, name));
}

/**
 * Puts the title of a page's row (once drawn) into rename mode, the row
 * scrolled into view: what a page made by a quick "New" button gets, so
 * its name is typed at once.
 */
export function renamePageRowWhenDrawn(pageId: string): void {
  let frames = 0;
  const step = () => {
    frames += 1;
    const title = rowElement(`page:${pageId}`)?.querySelector<HTMLElement>(".tree__title");
    const page = state.doc.pages.find((entry) => entry.id === pageId);
    if (!page || frames > 60) return;
    if (!title?.isConnected) {
      requestAnimationFrame(step);
      return;
    }
    title.closest<HTMLElement>(".tree__row")?.scrollIntoView({ block: "nearest" });
    renameRow(title, page);
  };
  requestAnimationFrame(step);
}

/**
 * A page or a directory made at once (no dialog) where `parentId` says,
 * named "New page" / "New directory" (or "… 2"), opened, and its row in
 * rename mode: type the name, Enter. The explorer's quick buttons.
 */
export function quickNew(kind: "page" | "directory", parentId: string | null = null): void {
  const titles = state.doc.pages.map((page) => page.title);
  const page =
    kind === "directory"
      ? newFolder(freshName("New directory", titles), folderKinds(state.doc.pages)[0] ?? "Folder")
      : newPage(freshName("New page", titles));
  closeSettings();
  closeDocs();
  closeGraph();
  pages.insert([page], whereFor(parentId));
  renamePageRowWhenDrawn(page.id);
}

/** A page made at once right after `afterId` (and what is under it), its row in rename mode: Insert on a page row. */
export function quickNewAfter(afterId: string): void {
  const page = newPage(freshName("New page", state.doc.pages.map((entry) => entry.title)));
  pages.insert([page], { afterId });
  renamePageRowWhenDrawn(page.id);
}

/* ------------------------------------------------------------------ *
 * Dialogs: new page, new directory, rename
 * ------------------------------------------------------------------ */

/**
 * New page: a name and Blank (selected) or a template. With `parentId`
 * the pages go inside that page; otherwise beside the page in front.
 */
export function newPageDialog(parentId: string | null = null): void {
  templateGallery({
    mode: "page",
    title: `New page ${newPlaceLabel(parentId)}`,
    defaultName: "",
    onChoose: async (choice, name) => {
      const made = await pagesFor(choice, state.doc);
      if (!made) return;
      const run = made.pages.length ? made.pages : [newPage()];
      if (name) run[0]!.title = name;
      else if (choice.kind === "builtin" && choice.template.id === "blank") run[0]!.title = `Page ${state.doc.pages.length + 1}`;
      pages.insert(run, whereFor(parentId));
      focusNewPage(!!name);
    },
  });
}

/**
 * New directory: a name and a kind. The kind is free text with the
 * note's own kinds and some suggestions one click away, so a team can
 * call its directories whatever it calls them.
 */
export function newFolderDialog(parentId: string | null = null, kind = ""): void {
  const kinds = folderKinds(state.doc.pages);
  modal(`New directory ${newPlaceLabel(parentId)}`, (close) => {
    const name = h("input", { type: "text", placeholder: "e.g. Payments", "aria-label": "Name" }) as HTMLInputElement;
    const kindInput = h("input", {
      type: "text",
      value: kind || kinds[0] || "Project",
      list: "folder-kinds",
      "aria-label": "Kind",
    }) as HTMLInputElement;
    const chips = h(
      "div.chips",
      { role: "group", "aria-label": "Suggested kinds" },
      ...kinds.slice(0, 8).map((entry) =>
        h("button.chip.chip--button", {
          text: entry,
          type: "button",
          onClick: () => {
            kindInput.value = entry;
            name.focus();
          },
        }),
      ),
    );
    const accept = () => {
      const title = name.value.trim() || `New ${kindInput.value.trim() || "directory"}`;
      close();
      pages.insert([newFolder(title, kindInput.value.trim() || "Folder")], whereFor(parentId));
      focusNewPage(!!name.value.trim());
    };
    for (const input of [name, kindInput]) {
      input.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter") accept();
      });
    }
    setTimeout(() => name.focus(), 20);
    return [
      h(
        "div.modal__body",
        {},
        h("div.field", {}, h("label", { text: "Name" }), name),
        h("div.field", {}, h("label", { text: "Kind" }), kindInput),
        h("datalist#folder-kinds", {}, ...kinds.map((entry) => h("option", { value: entry }))),
        chips,
        h("p.modal__note", {
          text: "A directory groups pages. Name its kind after how your team works: Project, Module, Epic, Service…",
        }),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Create directory", onClick: accept }),
      ),
    ];
  });
}

/** Renames a page; for a directory, its kind too. */
export function renamePageDialog(page: DocPage): void {
  const folder = isFolder(page);
  const note = activeNote();
  modal(folder ? `Rename ${page.folderKind.toLowerCase()}` : "Rename page", (close) => {
    const name = h("input", { type: "text", value: page.title, "aria-label": "Name" }) as HTMLInputElement;
    const kindInput = h("input", { type: "text", value: page.folderKind, list: "folder-kinds-rename", "aria-label": "Kind" }) as HTMLInputElement;
    const accept = () => {
      close();
      void renamePageWithLinks(note, page.id, name.value.trim() || page.title);
      if (folder && kindInput.value.trim() && kindInput.value.trim() !== page.folderKind) {
        pages.setFolderKind(page.id, kindInput.value);
      }
    };
    for (const input of [name, kindInput]) {
      input.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter") accept();
      });
    }
    setTimeout(() => name.select(), 20);
    return [
      h(
        "div.modal__body",
        {},
        h("div.field", {}, h("label", { text: "Name" }), name),
        folder ? h("div.field", {}, h("label", { text: "Kind" }), kindInput) : null,
        h("datalist#folder-kinds-rename", {}, ...folderKinds(state.doc.pages).map((entry) => h("option", { value: entry }))),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Rename", onClick: accept }),
      ),
    ];
  });
}

/* ------------------------------------------------------------------ *
 * "+": choose what kind of page to add
 * ------------------------------------------------------------------ */

/**
 * Page kinds beyond the built-in ones (the canvas page registers here),
 * so "+" offers them without this file knowing how they are made.
 */
export interface PageKind {
  label: string;
  hint: string;
  icon: string;
  /** Makes the page(s); level 0, the tree places them. */
  make: () => DocPage[];
  /** Ask for a name before adding. Default: true. */
  named?: boolean;
}

const extraKinds: PageKind[] = [];

export function registerPageKind(kind: PageKind): void {
  extraKinds.push(kind);
}

/** A small "what you get" picture beside the menu. */
function kindPreview(title: string, lines: string[]): () => HTMLElement {
  return () =>
    h(
      "div.kind-preview",
      {},
      h("div.kind-preview__title", { text: title }),
      ...lines.map((line) => h("div.kind-preview__line", { text: line })),
    );
}

/**
 * What "+" opens: the kinds of page there are. With `parentId` the new
 * page goes inside that page; otherwise beside the page in front.
 */
export function addMenu(anchor: HTMLElement | { x: number; y: number }, parentId: string | null = null): void {
  const entries = addMenuEntries(parentId);
  if ("x" in anchor) menuAt(anchor.x, anchor.y, entries);
  else menu(anchor, entries);
}

/** The entries of the "+" menu: the kinds of page, quick templates, and More. */
export function addMenuEntries(parentId: string | null = null): MenuEntry[] {
  return [
    { group: parentId && parentId !== TOP_LEVEL ? "New inside" : `New ${newPlaceLabel(parentId)}` },
    ...kindEntries(parentId, true),
    { group: "From a template" },
    ...quickCreateEntries(parentId),
    { separator: true },
    {
      label: "More",
      icon: iconSvg("lucide:plus", 15),
      keywords: "project plan gantt daily journal",
      // Kinds of page plugins add ("page.new": the planner's Project plan) come first.
      submenu: () => [
        ...menuAdditions("page.new"),
        { label: "Daily note", hint: "Today's page under Journal", icon: iconSvg("lucide:notebook-pen", 15), run: () => openDailyNote() },
      ],
    },
  ];
}

/** Asks for a name, then runs `apply` with it. */
function nameThen(kind: string, suggested: string, apply: (title: string) => void): void {
  modal(`New ${kind.toLowerCase()}`, (close) => {
    const input = h("input", { type: "text", value: suggested, "aria-label": "Name" }) as HTMLInputElement;
    const accept = () => {
      close();
      apply(input.value.trim() || suggested);
      focusNewPage(!!input.value.trim());
    };
    input.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Enter") accept();
    });
    setTimeout(() => input.select(), 20);
    return [
      h("div.modal__body", {}, h("div.field", {}, h("label", { text: "Name" }), input)),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Create", onClick: accept }),
      ),
    ];
  });
}

/**
 * Today's daily note (Obsidian's daily notes): the page titled with
 * today's date under a "Journal" directory, made from the Daily note
 * template the first time and simply opened after that.
 */
export function openDailyNote(): void {
  const now = new Date();
  const title = isoDate(now);
  const list = state.doc.pages;
  let journal = list.find((page) => isFolder(page) && page.title === "Journal" && levelOf(page) === 0);
  const existing = journal
    ? subtree(list, journal.id).find((page) => page.title === title)
    : list.find((page) => page.title === title);
  if (existing) {
    pages.select(existing.id);
    return;
  }
  if (!journal) {
    journal = newFolder("Journal", "Journal");
    pages.insert([journal], {});
  }
  pages.insert([dailyPage(now)], { parentId: journal.id });
  focusNewPage();
}

/* ------------------------------------------------------------------ *
 * Quick create: one click makes a page from a common template
 * ------------------------------------------------------------------ */

/** The templates offered without opening the gallery, most used first. */
export const QUICK_TEMPLATES = ["adr", "hld", "lld", "test-case", "meeting", "runbook"];

/** How many of them show at the top level of a menu; the rest are one level down. */
const QUICK_SHOWN = 3;

/** Makes a page (or pages) from a built-in or customised template, inside `parentId` or beside the page in front. */
export async function quickCreate(templateId: string, parentId: string | null): Promise<void> {
  const template = templateById(templateId);
  if (!template) return;
  const saved = (await rpc.listTemplates({})).templates;
  const custom = saved.find((info) => info.overrides === templateId);
  const made = await pagesFor(custom ? { kind: "saved", info: custom, base: template } : { kind: "builtin", template }, state.doc);
  if (!made?.pages.length) return;
  pages.insert(made.pages, whereFor(parentId));
  focusNewPage();
}

function templateEntry(id: string, parentId: string | null): MenuEntry | null {
  const template = templateById(id);
  if (!template) return null;
  return {
    label: template.name,
    icon: iconSvg(template.icon, 14),
    keywords: (template.keywords ?? []).join(" "),
    run: () => void quickCreate(id, parentId),
  };
}

/**
 * The quick templates: the first few, then "More templates ›" with the
 * rest and the full gallery, so a menu stays short.
 */
export function quickCreateEntries(parentId: string | null): MenuEntry[] {
  const all = QUICK_TEMPLATES.map((id) => templateEntry(id, parentId)).filter((entry): entry is MenuEntry => !!entry);
  return [
    ...all.slice(0, QUICK_SHOWN),
    {
      label: "More templates",
      icon: iconSvg("lucide:layout-grid", 14),
      keywords: all.slice(QUICK_SHOWN).map((entry) => entry.label).join(" "),
      submenu: () => [
        ...all.slice(QUICK_SHOWN),
        { separator: true },
        { label: "All templates…", hint: "The gallery: 25 templates, and yours", run: () => newPageDialog(parentId) },
      ],
    },
  ];
}

/** The kinds of page the "+" menu and "New inside ›" offer: page, drawing, diagram, directory. */
export function kindEntries(parentId: string | null, withPreviews: boolean): MenuEntry[] {
  const where = whereFor(parentId);
  const preview = (title: string, lines: string[]) => (withPreviews ? kindPreview(title, lines) : undefined);
  return [
    {
      label: "Page",
      hint: withPreviews ? "Blank, or from a template" : undefined,
      icon: iconSvg("lucide:file-text", 15),
      keywords: "note document text template blank",
      preview: preview("Page", ["A page of blocks: text, lists, tables, code, drawings.", "Choose Blank or one of 25 pre-filled templates."]),
      run: () => newPageDialog(parentId),
    },
    ...extraKinds.map(
      (kind): MenuEntry => ({
        label: kind.label,
        hint: withPreviews ? kind.hint : undefined,
        icon: kind.icon,
        keywords: "canvas excalidraw whiteboard sketch draw",
        preview: preview(kind.label, [kind.hint]),
        run: () => {
          const run = kind.make();
          if (kind.named === false) {
            pages.insert(run, where);
            focusNewPage();
          }
          else nameThen(kind.label, run[0]!.title, (title) => {
            run[0]!.title = title;
            pages.insert(run, where);
          });
        },
      }),
    ),
    {
      label: "Diagram",
      hint: withPreviews ? "Flowchart, graph, architecture: boxes and arrows" : undefined,
      icon: iconSvg("lucide:workflow", 15),
      keywords: "graph flowchart boxes arrows architecture c4 uml",
      preview: preview("Diagram", ["A page holding a diagram you edit in the studio.", "Flowcharts, graphs, architecture views."]),
      run: () => nameThen("Diagram", "Diagram", (title) => {
        const page = newPage(title, [diagramBlock()]);
        page.orientation = "landscape";
        pages.insert([page], where);
      }),
    },
    {
      label: "Graph",
      hint: withPreviews ? "Pages and the links between them, as a picture" : undefined,
      icon: iconSvg("lucide:share-2", 15),
      keywords: "graph map network links tags tree mindmap",
      preview: preview("Graph", ["A page holding a map of the note's pages and their links.", "Choose the pages and the layout: links, tags, trees."]),
      run: () => nameThen("Graph", "Graph", (title) => {
        pages.insert([newGraphPage(title, parentId && parentId !== TOP_LEVEL ? subtree(state.doc.pages, parentId).slice(1).map((page) => page.id) : null)], where);
      }),
    },
    {
      label: "Directory",
      hint: withPreviews ? "Project, Module, Epic… you name the kind" : undefined,
      icon: iconSvg("lucide:folder", 15),
      keywords: "folder project module group",
      preview: preview("Directory", ["Project › Module › Page", "You choose what each kind of directory is called."]),
      run: () => newFolderDialog(parentId),
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Several pages at once: Ctrl-click and Shift-click in the tree
 * ------------------------------------------------------------------ */

/*
 * The picked pages live in the app-wide Selection (selection.ts) as page
 * refs of the note in front, beside any files picked in the explorer;
 * the bulk actions on them are registered actions (actions.ts), so the
 * right-click menu, the selection bar and the palette offer the same.
 */

/** Whether a page of the note in front is picked. */
function picked(pageId: string): boolean {
  return isSelected(pageRef(pageId));
}

/** The picked pages of the note in front, in tree order. */
export function selectedPageIds(): string[] {
  const note = activeNoteKey();
  const ids = new Set(
    selection()
      .filter((ref) => ref.kind === "page" && sameNote(ref.note, note))
      .map((ref) => (ref as { pageId: string }).pageId),
  );
  return state.doc.pages.filter((page) => ids.has(page.id)).map((page) => page.id);
}

/** The picked pages without those already inside another picked one: what bulk actions act on. */
function selectedRoots(): string[] {
  const ids = selectedPageIds();
  const chosen = new Set(ids);
  return ids.filter((id) => !ancestors(state.doc.pages, id).some((parent) => chosen.has(parent.id)));
}

/** Ticks or unticks one page (select mode and its checkboxes). */
function toggleOne(pageId: string): void {
  select([pageRef(pageId)], { from: "pages", mode: "toggle" });
}

/** Ctrl-click adds or removes a page; Shift-click takes every row from the anchor. */
function pickRow(pageId: string, range: boolean): void {
  if (!selection().length) select([pageRef(state.pageId)], { from: "pages", mode: "add" });
  if (range) {
    const row = explorerRows().byKey(`page:${pageId}`);
    const anchor = selectionAnchor();
    if (row) pickRange(row, "pages", anchor?.kind === "page" ? anchor : pageRef(state.pageId));
  } else if (picked(pageId) && selection().length > 1) {
    select([pageRef(pageId)], { from: "pages", mode: "toggle" });
  } else {
    select([pageRef(pageId)], { from: "pages", mode: "add" });
  }
}

function plural(count: number, word = "page"): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Deleting is always two steps: the menu (or Delete key), then the
 * confirmation (platform.ts), which names what goes — the pages inside
 * included — and has Cancel focused, so Enter alone never deletes.
 */
export function confirmDelete(ids: string[]): void {
  void confirmDeleteDialog({ pageIds: ids, paths: [] }).then((yes) => {
    if (yes) pages.removeMany(ids);
  });
}

/**
 * @deprecated Use `exportPages` from actions.ts. Kept so callers that
 * still import it from here (graphview.ts) work while they move over.
 */
export function exportHook(ids: string[]): void {
  exportPages(ids);
}

/**
 * "Move to…": the picked pages (each with what is inside it) into any
 * directory or page of the note, or to its top level, picked from a
 * searchable list; one undo step. What cannot take them (a page inside
 * one of them) is not offered.
 */
export async function moveSelectionInto(ids: string[]): Promise<void> {
  const roots = pageRoots(state.doc.pages, ids);
  if (!roots.length) return;
  const inside = new Set(roots.flatMap((id) => subtree(state.doc.pages, id).map((page) => page.id)));
  // Directories first: where pages usually go; then the other pages, in the tree's order.
  const targets = state.doc.pages.filter((page) => !inside.has(page.id));
  const ordered = [...targets.filter(isFolder), ...targets.filter((page) => !isFolder(page))];
  const what = roots.length === 1 ? `“${state.doc.pages.find((page) => page.id === roots[0])?.title || "Untitled"}”` : plural(roots.length);
  const chosen = await quickPick(
    `Move ${what} to`,
    [
      { value: "", label: "The top level", hint: `Of ${state.doc.title || "this note"}`, icon: "lucide:arrow-up-to-line" },
      ...ordered.map((page) => ({
        value: page.id,
        label: page.title || "Untitled",
        hint: ancestors(state.doc.pages, page.id).map((entry) => entry.title || "Untitled").join(" › ") || "At the top level",
        category: isFolder(page) ? page.folderKind : "Page",
        icon: isFolder(page) ? "lucide:folder" : "lucide:file-text",
      })),
      // Other open notes: the pages go to the end of that note.
      ...allNotes()
        .filter((note) => note.id !== activeNote().id)
        .map((note) => ({ value: `note:${note.id}`, label: noteLabel(note), hint: "Another open note: at its end", category: "Open note", icon: "lucide:book-open" })),
    ],
    { placeholder: "Move to which directory, page or open note? Type to search" },
  );
  if (chosen === null) return;
  if (chosen.startsWith("note:")) {
    if (pages.sendToNote(roots, chosen.slice(5))) clearSelection("pages");
    return;
  }
  const refused = pages.placeMany(roots, chosen || null, "inside");
  if (refused) {
    toast(refused, "error");
    return;
  }
  clearSelection("pages");
  const where = chosen ? `into “${state.doc.pages.find((page) => page.id === chosen)?.title || "Untitled"}”` : "to the top level";
  toast(`Moved ${what} ${where} · Ctrl Z undoes it`, "ok");
}

// Every change to the selection, wherever it was made (a row, the palette, an action), redraws the explorer's marks and bar.
onSelection(() => paint("sidebar"));

/* ------------------------------------------------------------------ *
 * A page's menu
 * ------------------------------------------------------------------ */

export function pageMenuEntries(page: DocPage): MenuEntry[] {
  const list = state.doc.pages;
  const folder = isFolder(page);
  const under = descendantCount(list, page.id);
  const ic = (name: string) => iconSvg(name, 14);
  const extra = hooks.pageEntries?.(page) ?? [];
  // A short menu (docs/UX-AUDIT.md U15): the shared verbs (Open, Open to the side, Show in graph, Copy link), Rename,
  // New ›, Move and copy ›, Export ›, More ›, then Delete (docs/PLATFORM.md, "Menus"). The rarer entries are one level down.
  const own: MenuEntry[] = [
    { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => renamePageDialog(page) },
    {
      // On a directory, creating is what you came for: its kinds first.
      label: folder ? "New here" : "New inside",
      icon: ic("lucide:plus"),
      submenu: () => [...kindEntries(page.id, false), { separator: true }, ...quickCreateEntries(page.id)],
    },
    { label: "Move to…", icon: ic("lucide:move"), hint: "A directory, a page or the top level", run: () => void moveSelectionInto([page.id]) },
  ];
  const move: MenuEntry[] = [
    { label: "Cut", icon: ic("lucide:scissors"), shortcut: "Ctrl X", hint: "Then Paste here where it goes", run: () => cutPages([page.id]) },
    {
      label: "Paste here",
      icon: ic("lucide:clipboard-paste"),
      shortcut: "Ctrl V",
      hint: folder ? "Inside it" : "After it",
      disabled: !pagesCut(),
      run: () => void pastePages(page.id),
    },
    { separator: true },
    { label: "Up", shortcut: "Alt ⇧ ↑", disabled: nudgePage(list, page.id, -1) === list, run: () => pages.move(page.id, -1) },
    { label: "Down", shortcut: "Alt ⇧ ↓", disabled: nudgePage(list, page.id, 1) === list, run: () => pages.move(page.id, 1) },
    { label: "Into the page above", shortcut: "Alt ⇧ →", disabled: !canIndent(list, page.id), run: () => pages.indent(page.id) },
    { label: "Out one level", shortcut: "Alt ⇧ ←", disabled: !canOutdent(list, page.id), run: () => pages.outdent(page.id) },
    { separator: true },
    { label: "Duplicate", icon: ic("lucide:copy"), hint: under ? `With the ${under} page${under === 1 ? "" : "s"} inside` : undefined, run: () => pages.duplicate(page.id) },
    { label: "Copy page", icon: ic("lucide:clipboard"), run: () => pages.copy(page.id) },
    {
      label: clipboard.has() ? `Paste ${clipboard.label()} after it` : "Paste after it",
      disabled: !clipboard.has(),
      run: () => pages.paste(page.id),
    },
  ];
  const more: MenuEntry[] = [
    folder
      ? { label: "Make it a plain page", run: () => pages.setFolderKind(page.id, "") }
      : { label: "Make it a directory…", hint: "Project, Module, Epic…", run: () => directoryKindDialog(page) },
    { group: "When printed" },
    ...PAGE_ROLES.map((role) => ({
      label: PAGE_ROLE_LABEL[role],
      className: page.role === role ? "on" : "",
      run: () => pages.setRole(page.id, role),
    })),
    {
      label: page.orientation === "landscape" ? "Portrait" : "Landscape",
      run: () => pages.setOrientation(page.id, page.orientation === "landscape" ? "portrait" : "landscape"),
    },
    { label: page.showTitle ? "Hide the title in print" : "Print the title", run: () => pages.toggleTitle(page.id) },
  ];
  // What plugins add to a page's menu, after the page's own entries.
  own.push(...contextContributions("page", { path: state.path, noteId: activeNote().id, pageId: page.id, blockId: null, block: null, selection: "" }));
  return platformMenu([pageRef(page.id)], "pages", {
    own,
    // The page's own Duplicate and "Export this page and its sub-pages…" stand for the shared ones.
    exclude: ["core.duplicate", "core.move-pages", ...(extra.some((entry) => entry.run) ? ["core.export"] : [])],
    compact: { move, export: extra.filter((entry) => !entry.group), more },
    danger: [
      {
        label: under ? `Delete, with the ${under} inside…` : "Delete…",
        icon: ic("lucide:trash-2"),
        shortcut: "Del",
        className: "danger",
        run: () => confirmDelete([page.id]),
      },
    ],
  });
}

/** Turns a page into a directory, asking for its kind. */
function directoryKindDialog(page: DocPage): void {
  modal("Make it a directory", (close) => {
    const kinds = folderKinds(state.doc.pages);
    const input = h("input", { type: "text", value: kinds[0] ?? "Folder", list: "folder-kinds-make", "aria-label": "Kind" }) as HTMLInputElement;
    const accept = () => {
      close();
      pages.setFolderKind(page.id, input.value.trim() || "Folder");
    };
    input.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Enter") accept();
    });
    setTimeout(() => input.select(), 20);
    return [
      h(
        "div.modal__body",
        {},
        h("div.field", {}, h("label", { text: "Kind" }), input),
        h("datalist#folder-kinds-make", {}, ...kinds.map((entry) => h("option", { value: entry }))),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Make it a directory", onClick: accept }),
      ),
    ];
  });
}

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

/** Pages matching the filter, with every ancestor kept for context. */
function filtered(list: DocPage[]): DocPage[] {
  if (!filtering()) return visiblePages(list, collapsedPages());
  const keep = new Set<DocPage>();
  /** The pages the one at hand is inside of, outermost first. */
  const above: DocPage[] = [];
  for (const page of list) {
    while (above.length && levelOf(above.at(-1)!) >= levelOf(page)) above.pop();
    if (passesFilter(`${page.title} ${page.folderKind}`)) for (const kept of [...above, page]) keep.add(kept);
    above.push(page);
  }
  return list.filter((page) => keep.has(page));
}

/**
 * The class of a row of the page's outline: a heading by its level; a
 * drawing one step in from the heading above it (`--in-h2` under a
 * level-2 heading), so it reads as part of that section.
 */
export function outlineRowClass(block: { kind: string; level?: number }, under: number): string {
  if (block.kind === "heading") return `outline__row--h${block.level ?? 1}`;
  return under ? `outline__row--dg outline__row--in-h${under}` : "outline__row--dg";
}

/** The box the open page's headings are in, kept from one drawing to the next. */
const outlineBox = h("div.outline", { role: "group", "aria-label": "On this page" });

/** The open page's headings and drawings, under its row: what someone scrolls looking for. */
function outlineOf(page: DocPage, row: ExplorerRow): Strip | null {
  const rows = new RowList(row);
  const under = new Map<string, number>();
  let heading = 0;
  for (const block of page.blocks) {
    if (block.kind !== "heading" && block.kind !== "diagram" && block.kind !== "sequence") continue;
    under.set(block.id, heading);
    if (block.kind === "heading") heading = block.level;
    rows.add({ kind: "heading", key: `heading:${block.id}`, level: row.level + 1, depth: levelOf(page) + 1, expanded: null, ref: null, el: null, source: block, pageId: page.id });
  }
  if (!rows.own.length) return null;
  outlineBox.style.setProperty("--level", String(levelOf(page)));
  const look = (entry: ExplorerRow) => {
    const block = entry.source as Block;
    const label = block.kind === "heading" ? plainText(block.html) || "Heading" : blockSummary(block) || BLOCK_LABEL[block.kind];
    return { label, class: outlineRowClass(block, under.get(block.id) ?? 0), level: entry.level, depth: entry.depth, page: page.id };
  };
  return {
    el: outlineBox,
    list: rows,
    look,
    draw(entry) {
      const block = entry.source as Block;
      const { label, class: rowClass } = look(entry);
      return h("button.outline__row", {
        class: rowClass,
        style: { "--level": String(entry.depth) },
        text: label,
        // A row of the explorer tree, one level under its page (Enter goes to it).
        role: "treeitem",
        "aria-level": String(entry.level),
        dataset: { key: entry.key },
        tabindex: "-1",
        title: `Go to “${label}”`,
        onClick: () => {
          closeGraph();
          // Opens the page if needed, scrolls the block into view, flashes it, caret at its start.
          void reveal({ kind: block.kind === "heading" ? "heading" : "block", note: activeNoteKey(), pageId: page.id, blockId: block.id }, { caret: true });
        },
      });
    },
  };
}

/** What a page's row shows. */
function pageLook(row: ExplorerRow) {
  const page = row.source as DocPage;
  const { id } = page;
  const parent = row.parent?.kind === "page" ? row.parent.pageId! : null;
  const folded = row.expanded === false;
  return {
    title: page.title,
    folderKind: page.folderKind,
    level: row.depth,
    inTree: row.level,
    on: id === state.pageId,
    onPath: openPath.has(id),
    // Rows between a parent of the open page and the open page carry its guide.
    guided: id === state.pageId || (!!parent && openPath.has(parent) && openPath.has(id)),
    picked: picked(id),
    cut: isCutPage(id),
    picking: selectModeOn() || selection().length > 0,
    parent: row.expanded !== null,
    folded,
    inside: folded ? descendantCount(state.doc.pages, id) : 0,
  };
}

function treeRow(entry: ExplorerRow): HTMLElement {
  const page = entry.source as DocPage;
  const { on, onPath, guided, picked: isPicked, cut, picking, parent, folded, inside, level } = pageLook(entry);
  const folder = isFolder(page);

  const caret = h("button.tree__caret", {
    html: parent ? uiIcon("chevron-right", 12) : "",
    class: parent ? (folded ? "" : "is-open") : "is-leaf",
    tabindex: "-1",
    "aria-hidden": "true",
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      if (parent) pages.toggleCollapsed(page.id);
    },
  });
  const add = h("button.tree__act", {
    html: iconSvg("lucide:plus", 12),
    title: "Add inside: a page, a directory, a canvas…",
    "aria-label": `Add inside ${page.title}`,
    tabindex: "-1",
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      addMenu(add, page.id);
    },
  });
  const more = h("button.tree__act", {
    html: iconSvg("lucide:ellipsis", 13),
    title: "Page options",
    "aria-label": `Options for ${page.title}`,
    tabindex: "-1",
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      menu(more, pageMenuEntries(page));
    },
  });

  const row = h(
    "div.page.tree__row",
    {
      class: [
        on ? "page--on" : "",
        onPath ? "is-path" : "",
        guided ? "is-path-child" : "",
        isPicked ? "is-selected" : "",
        cut ? "is-cut" : "",
        folder ? "tree__row--dir" : "",
      ].join(" "),
      role: "treeitem",
      id: `tree-${page.id}`,
      // The name is the page's alone, not its "+" and "⋯" buttons' too (A16).
      "aria-labelledby": `tree-${page.id}-name`,
      "aria-level": String(entry.level),
      // Roving tabindex: the explorer gives one row of the whole tree tabindex 0 (vaultview.ts).
      tabindex: "-1",
      "aria-selected": on || isPicked ? "true" : "false",
      "aria-expanded": parent ? (folded ? "false" : "true") : undefined,
      "aria-current": on ? "page" : undefined,
      style: { "--level": String(level) },
      draggable: "true",
      dataset: { page: page.id, key: `page:${page.id}` },
      title: folder ? `${page.folderKind} · drag to move, or drop pages onto it` : "Drag to move: drop on a page to put it inside, near its edge to put it beside",
      onClick: (event: MouseEvent) => {
        // Ctrl-click picks several pages; Shift-click a run of them.
        const onControl = !!(event.target as HTMLElement).closest(".tree__caret, .tree__acts");
        if ((event.ctrlKey || event.metaKey || event.shiftKey) && !onControl) {
          pickRow(page.id, event.shiftKey);
          return;
        }
        if (selectModeOn() && !onControl) {
          toggleOne(page.id);
          return;
        }
        if (selection().length) clearSelection("pages");
        setSelectionAnchor(pageRef(page.id));
        // Double-click renames in place (the caret folds and unfolds).
        if (isSecondClick(`page:${page.id}`) && !(event.target as HTMLElement).closest(".tree__caret, .tree__acts")) {
          const fresh = rowElement(entry.key)?.querySelector<HTMLElement>(".tree__title");
          if (fresh) renameRow(fresh, page);
          return;
        }
        closeSettings();
        closeDocs();
        closeGraph();
        pages.select(page.id);
      },
    },
    caret,
    picking
      ? h("input.tree__check", {
          type: "checkbox",
          checked: isPicked,
          tabindex: "-1",
          "aria-label": `Select ${page.title || "Untitled page"}`,
          onClick: (event: MouseEvent) => {
            event.stopPropagation();
            if (event.shiftKey) pickRow(page.id, true);
            else toggleOne(page.id);
          },
        })
      : null,
    h("span.tree__icon", {
      html: iconSvg(folder ? (folded || !parent ? "lucide:folder" : "lucide:folder-open") : "lucide:file-text", 14),
      "aria-hidden": "true",
    }),
    h("span.tree__title", { id: `tree-${page.id}-name`, text: page.title || "Untitled page" }),
    folder ? h("span.chip.tree__kind", { text: page.folderKind }) : null,
    folded ? h("span.tree__count", { text: String(inside), title: "Pages inside" }) : null,
    h("span.tree__acts", {}, add, more),
  );
  // Dragging one of several picked pages moves them all (each with what is inside it).
  row.addEventListener("dragstart", (event) =>
    startDrag(event as DragEvent, { type: "page", pageId: page.id, ...(picked(page.id) && selectedPageIds().length > 1 ? { pageIds: selectedRoots() } : {}) }, row),
  );
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    // On a picked row with others picked: the menu for all of them.
    if (selection().length > 1 && picked(page.id)) {
      openRowMenu(row, selectionMenu("pages"), event.clientX);
      return;
    }
    if (selection().length) clearSelection("pages");
    openRowMenu(row, pageMenuEntries(page), event.clientX);
  });
  return row;
}

const OUTLINE_KEY = "noter.sidebar.outline";

/** Whether the open page's headings are listed under it in the tree (on unless turned off). */
export function outlineShown(): boolean {
  try {
    return localStorage.getItem(OUTLINE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setOutlineShown(shown: boolean): void {
  try {
    localStorage.setItem(OUTLINE_KEY, shown ? "on" : "off");
  } catch {
    /* a convenience only */
  }
}

/** The directories (and pages) the open page sits inside, root first: marked as its path. */
let openPath = new Set<string>();

/** Whether the filter leaves any page of the note in front. */
export function pagesMatchFilter(): boolean {
  return !filtering() || filtered(state.doc.pages).length > 0;
}

/**
 * The buttons the explorer's head carries for the pages: select mode,
 * fold or unfold every directory, and the headings under the open page.
 */
export function pageTreeButtons(): HTMLElement[] {
  const picking = selectModeOn() || selection().length > 0;
  return [
    h("button.side__btn", {
      html: iconSvg("lucide:list-checks", 14),
      class: picking ? "is-on" : "side__btn--quiet",
      title: picking ? "Done selecting (Esc)" : "Select several pages and files (or Ctrl-click / Shift-click)",
      "aria-label": "Select several",
      "aria-pressed": picking ? "true" : "false",
      onClick: () => setSelectMode(!picking, "pages"),
    }),
    h("button.side__btn.side__btn--quiet", {
      html: iconSvg("lucide:list-tree", 14),
      title: "Fold or unfold every directory",
      "aria-label": "Fold or unfold every directory",
      onClick: () => pages.setAllCollapsed(collapsedPages().size === 0),
    }),
    h("button.side__btn.side__btn--quiet", {
      html: iconSvg("lucide:list", 14),
      class: outlineShown() ? "is-on" : "",
      title: outlineShown() ? "Hide the headings under the open page" : "Show the headings under the open page",
      "aria-label": "Headings under the open page",
      "aria-pressed": outlineShown() ? "true" : "false",
      onClick: () => {
        setOutlineShown(!outlineShown());
        paint("sidebar");
      },
    }),
  ];
}

/** The box of the pages, kept from one drawing to the next. */
const pagesBox = h("div.tree.pages", {
  role: "group",
  // Right-click on the empty part of the tree: what can be added.
  onContextmenu: (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest(".tree__row, .outline")) return;
    event.preventDefault();
    event.stopPropagation();
    addMenu({ x: event.clientX, y: event.clientY }, TOP_LEVEL);
  },
});

/**
 * The note in front as a tree of its directories and pages (with the
 * open page's outline under it): what the explorer shows under the open
 * note's `row`, whose levels the page rows continue. The boxes to draw
 * (rowwindow.ts), the pages' first. The explorer owns the keyboard: its
 * tree moves the focus over these rows as over its own and hands the
 * page keys to `pageRowKey`.
 */
export function pageTree(row: ExplorerRow): Strip[] {
  const list = state.doc.pages;
  openPath = new Set(ancestors(list, state.pageId).map((page) => page.id));
  pagesBox.setAttribute("aria-label", `Pages of ${state.doc.title || "the open note"}`);
  const rows = new RowList(row);
  const collapsed = collapsedPages();
  const shown = new Set(filtered(list));
  let outline: Strip | null = null;
  list.forEach((page, index) => {
    if (!shown.has(page)) return;
    const level = levelOf(page);
    const entry = rows.add({ kind: "page", key: `page:${page.id}`, level: row.level + level + 1, depth: level, expanded: hasChildren(list, index) ? !collapsed.has(page.id) : null, ref: pageRef(page.id), el: null, source: page, pageId: page.id });
    if (page.id !== state.pageId || filtering() || !outlineShown()) return;
    outline = outlineOf(page, entry);
    if (outline) rows.graft = { after: entry, ...outline };
  });
  const none = shown.size ? [] : [h("div.side__empty", { text: filtering() ? "No page matches the filter." : "No pages." })];
  return [{ el: pagesBox, list: rows, tail: none, look: pageLook, draw: treeRow }, ...(outline ? [outline] : [])];
}

/**
 * Opens or closes a page row's branch (the explorer's ← and →).
 * Returns false when the page has nothing under it to fold.
 */
export function foldPage(pageId: string, folded: boolean): boolean {
  const list = state.doc.pages;
  const index = list.findIndex((page) => page.id === pageId);
  if (index === -1 || !hasChildren(list, index)) return false;
  pages.toggleCollapsed(pageId, folded);
  return true;
}

/**
 * The page keys on a focused page row, beyond moving about (which the
 * explorer's tree does for every row): Enter or Space opens the page,
 * F2 renames it in place, Delete deletes (the picked pages, when several
 * are), Alt Shift arrows move it, Ctrl A picks every page shown, Esc
 * drops the pick, and the Menu key or Shift F10 opens its menu. Returns
 * whether the key was one of them (the event is then handled).
 */
/** Ctrl A on a page row, and the selection bar's "Select every page": every page the filter shows. */
export function selectAllPages(): void {
  select(filtered(state.doc.pages).map((entry) => pageRef(entry.id)), { from: "pages", mode: "add" });
}

export function pageRowKey(event: KeyboardEvent, row: HTMLElement): boolean {
  const page = state.doc.pages.find((entry) => entry.id === row.dataset.page);
  if (!page) return false;

  if (event.altKey && event.shiftKey) {
    const moves: Record<string, () => void> = {
      ArrowUp: () => pages.move(page.id, -1),
      ArrowDown: () => pages.move(page.id, 1),
      ArrowLeft: () => pages.outdent(page.id),
      ArrowRight: () => pages.indent(page.id),
    };
    const run = moves[event.key];
    if (!run) return false;
    run();
    event.preventDefault();
    return true;
  }

  switch (event.key) {
    case "Insert":
      // A page right after this one (with Shift: inside it), its name typed in place.
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.shiftKey) quickNew("page", page.id);
      else quickNewAfter(page.id);
      break;
    case "Enter":
    case " ":
      closeSettings();
      closeDocs();
      closeGraph();
      pages.select(page.id);
      break;
    case "F2": {
      const label = row.querySelector<HTMLElement>(".tree__title");
      if (label) renameRow(label, page);
      else renamePageDialog(page);
      break;
    }
    case "Delete":
      confirmDelete(selectedPageIds().length > 1 ? selectedRoots() : [page.id]);
      break;
    case "Escape":
      if (!selection().length && !selectModeOn()) return false;
      clearSelection("pages");
      break;
    case "x":
    case "X":
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false;
      cutPages(selectedPageIds().length > 1 && picked(page.id) ? selectedRoots() : [page.id]);
      break;
    case "v":
    case "V":
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !pagesCut()) return false;
      pastePages(page.id);
      break;
    case "a":
    case "A":
      if (!(event.ctrlKey || event.metaKey)) return false;
      selectAllPages();
      break;
    case "F10":
      if (!event.shiftKey) return false;
      openRowMenu(row, pageMenuEntries(page));
      break;
    case "ContextMenu":
      openRowMenu(row, pageMenuEntries(page));
      break;
    default:
      return false;
  }
  event.preventDefault();
  return true;
}
