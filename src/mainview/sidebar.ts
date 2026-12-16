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
 *     indent, outdent, move, duplicate, export, delete.
 *   - Keyboard (the tree has focus): ↑ ↓ move, ← → fold and unfold (or
 *     go to the parent / first child), Enter opens, F2 renames, Delete
 *     deletes, Alt Shift ← → outdents and indents, Alt Shift ↑ ↓ moves.
 *   - A filter box narrows the tree to matching pages and their parents.
 *
 * Under the page in front, its headings and drawings make an outline to
 * jump to, as before.
 */
import { BLOCK_LABEL, blockSummary, diagramBlock, newFolder, newGraphPage, newPage, projectBlock } from "../shared/document";
import { dailyPage, isoDate, templateById } from "../shared/notetemplates";
import { blankProject } from "../shared/project";
import { iconSvg } from "../shared/icons";
import { uiIcon } from "./uiicons";
import { closeSettings } from "./settingsview";
import { closeDocs } from "./docsview";
import { closeGraph, openGraph } from "./graphview";
import { goTo } from "./navigate";
import { quickPick } from "./commandpalette";
import {
  ancestors,
  canIndent,
  canOutdent,
  descendantCount,
  folderKinds,
  hasChildren,
  isFolder,
  levelOf,
  subtree,
  visiblePages,
} from "../shared/pagetree";
import { plainText } from "../shared/richtext";
import { PAGE_ROLES, PAGE_ROLE_LABEL, type DocPage } from "../shared/types";
import { clear, h, inlineRename, isSecondClick, menu, menuAt, modal, type MenuEntry } from "./dom";
import { startDrag } from "./dnd";
import { clipboard, collapsedPages, pages, paint, rpc, state } from "./state";
import { pagesFor, templateGallery } from "./templategallery";

/* ------------------------------------------------------------------ *
 * Hooks the shell fills in (export and import live in other modules)
 * ------------------------------------------------------------------ */

export interface SidebarHooks {
  /** Extra entries for a page's menu, e.g. "Export this directory…". */
  pageEntries?: (page: DocPage) => MenuEntry[];
  /** Extra entries at the top of the menu for several picked pages (e.g. "Create a graph from them"). */
  selectionEntries?: (ids: string[]) => MenuEntry[];
  /** Exports several pages, each with what is inside it. */
  exportPages?: (ids: string[]) => void;
}

let hooks: SidebarHooks = {};

export function setSidebarHooks(next: SidebarHooks): void {
  hooks = next;
}

/* ------------------------------------------------------------------ *
 * Dialogs: new page, new directory, rename
 * ------------------------------------------------------------------ */

/**
 * New page: a name and Blank (selected) or a template. With `parentId`
 * the pages go inside that page; otherwise beside the page in front.
 */
export function newPageDialog(parentId: string | null = null): void {
  const parent = parentId ? state.doc.pages.find((page) => page.id === parentId) : null;
  templateGallery({
    mode: "page",
    title: parent ? `New page in ${parent.title || "Untitled"}` : "New page",
    defaultName: "",
    onChoose: async (choice, name) => {
      const made = await pagesFor(choice, state.doc);
      if (!made) return;
      const run = made.pages.length ? made.pages : [newPage()];
      if (name) run[0]!.title = name;
      else if (choice.kind === "builtin" && choice.template.id === "blank") run[0]!.title = `Page ${state.doc.pages.length + 1}`;
      pages.insert(run, parentId ? { parentId } : { afterId: state.pageId });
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
  const parent = parentId ? state.doc.pages.find((page) => page.id === parentId) : null;
  modal(parent ? `New directory in ${parent.title || "Untitled"}` : "New directory", (close) => {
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
      pages.addFolder(title, kindInput.value.trim() || "Folder", parentId);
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
  modal(folder ? `Rename ${page.folderKind.toLowerCase()}` : "Rename page", (close) => {
    const name = h("input", { type: "text", value: page.title, "aria-label": "Name" }) as HTMLInputElement;
    const kindInput = h("input", { type: "text", value: page.folderKind, list: "folder-kinds-rename", "aria-label": "Kind" }) as HTMLInputElement;
    const accept = () => {
      close();
      pages.rename(page.id, name.value.trim() || page.title);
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
  const where = parentId ? { parentId } : { afterId: state.pageId };
  const entries: MenuEntry[] = [
    { group: parentId ? "New inside" : "New" },
    ...kindEntries(parentId, true),
    { group: "From a template" },
    ...quickCreateEntries(parentId),
    { separator: true },
    {
      label: "More",
      icon: iconSvg("lucide:plus", 15),
      keywords: "project plan gantt daily journal",
      submenu: () => [
        {
          label: "Project plan",
          hint: "Gantt: tasks, links, resources",
          icon: iconSvg("lucide:calendar-clock", 15),
          run: () => nameThen("Project plan", "Plan", (title) => pages.insert([planPage(title)], where)),
        },
        { label: "Daily note", hint: "Today's page under Journal", icon: iconSvg("lucide:notebook-pen", 15), run: () => openDailyNote() },
      ],
    },
  ];
  if ("x" in anchor) menuAt(anchor.x, anchor.y, entries);
  else menu(anchor, entries);
}

/** A page holding a new project plan, printed landscape. */
function planPage(title: string): DocPage {
  const page = newPage(title, [projectBlock(blankProject(title))]);
  page.orientation = "landscape";
  page.showTitle = false;
  return page;
}

/** Asks for a name, then runs `apply` with it. */
function nameThen(kind: string, suggested: string, apply: (title: string) => void): void {
  modal(`New ${kind.toLowerCase()}`, (close) => {
    const input = h("input", { type: "text", value: suggested, "aria-label": "Name" }) as HTMLInputElement;
    const accept = () => {
      close();
      apply(input.value.trim() || suggested);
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
  if (made?.pages.length) pages.insert(made.pages, parentId ? { parentId } : { afterId: state.pageId });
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
  const where = parentId ? { parentId } : { afterId: state.pageId };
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
          if (kind.named === false) pages.insert(run, where);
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
        pages.insert([newGraphPage(title, parentId ? subtree(state.doc.pages, parentId).slice(1).map((page) => page.id) : null)], where);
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

/** Whether a page lies inside one of the open page's parents and above the open page (its branch). */
function inOpenBranch(pageId: string): boolean {
  const parents = ancestors(state.doc.pages, pageId);
  return parents.length > 0 && openPath.has(parents.at(-1)!.id) && (openPath.has(pageId) || pageId === state.pageId);
}

/**
 * Briefly marks a block the sidebar jumped to, and puts the caret at the
 * start of a heading so you can type there at once.
 */
function flashBlock(blockId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`#doc [data-block="${CSS.escape(blockId)}"]`);
      if (!el) return;
      el.classList.remove("is-flash");
      void el.offsetWidth;
      el.classList.add("is-flash");
      setTimeout(() => el.classList.remove("is-flash"), 1300);
      const field = el.querySelector<HTMLElement>('[contenteditable="true"]');
      if (field) {
        field.focus({ preventScroll: true });
        const range = document.createRange();
        range.selectNodeContents(field);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }),
  );
}

/** The pages picked with Ctrl/Shift-click (empty: just the open page). */
const selection = new Set<string>();
/** Where a Shift-click range starts. */
let anchorId: string | null = null;
/** Select mode: a checkbox on every row, and a click ticks instead of opening. */
let selectMode = false;

function setSelectMode(on: boolean): void {
  selectMode = on;
  if (!on) selection.clear();
  paint("sidebar");
}

export function selectedPageIds(): string[] {
  return state.doc.pages.filter((page) => selection.has(page.id)).map((page) => page.id);
}

function clearSelection(): void {
  if (!selection.size && !selectMode) return;
  selection.clear();
  selectMode = false;
  paint("sidebar");
}

/** Ticks or unticks one page (select mode and its checkboxes). */
function toggleOne(pageId: string): void {
  if (selection.has(pageId)) selection.delete(pageId);
  else selection.add(pageId);
  anchorId = pageId;
  paint("sidebar");
}

/**
 * The bar at the foot of the sidebar while pages are picked: how many,
 * and the actions used most (the rest are on right-click).
 */
function selectionBar(): HTMLElement | null {
  if (!selection.size && !selectMode) return null;
  const roots = selectedRoots();
  const none = !roots.length;
  const act = (icon: string, label: string, run: () => void, extra = "") =>
    h(`button.selbar__btn${extra}`, {
      html: iconSvg(icon, 14),
      title: label,
      "aria-label": label,
      disabled: none,
      onClick: run,
    });
  return h(
    "div.selbar",
    { role: "toolbar", "aria-label": "Selected pages" },
    h("span.selbar__count", { "aria-live": "polite", text: none ? "Tick pages to select" : `${plural(selection.size)} selected` }),
    h("span.spacer"),
    act("lucide:share-2", "Create a graph from them", () => graphFromSelection()),
    act("lucide:external-link", "Export…", () => exportHook(roots)),
    act("lucide:move", "Move into…", () => void moveSelectionInto(roots)),
    act("lucide:trash-2", "Delete…", () => confirmDelete(roots), ".selbar__btn--danger"),
    h("button.selbar__btn", {
      html: iconSvg("lucide:more-horizontal", 14),
      title: "More actions",
      "aria-label": "More actions",
      disabled: none,
      onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, selectionMenuEntries()),
    }),
    h("button.selbar__btn", {
      html: iconSvg("lucide:x", 14),
      title: "Done selecting (Esc)",
      "aria-label": "Done selecting",
      onClick: () => clearSelection(),
    }),
  );
}

function selectionIds(): string[] {
  return [...new Set(selectedRoots().flatMap((id) => subtree(state.doc.pages, id).map((page) => page.id)))];
}

function graphFromSelection(): void {
  const roots = selectedRoots();
  if (!roots.length) return;
  const page = newGraphPage(`Graph of ${plural(roots.length)}`, selectionIds());
  clearSelection();
  pages.insert([page]);
}

/** The picked pages without those already inside another picked one: what bulk actions act on. */
function selectedRoots(): string[] {
  const ids = selectedPageIds();
  const picked = new Set(ids);
  return ids.filter((id) => !ancestors(state.doc.pages, id).some((parent) => picked.has(parent.id)));
}

/** Ctrl-click adds or removes a page; Shift-click takes every row from the anchor. */
function pickRow(pageId: string, range: boolean): void {
  if (!selection.size) selection.add(state.pageId);
  if (range) {
    const rows = [...document.querySelectorAll<HTMLElement>(".tree__row[data-page]")].map((row) => row.dataset.page!);
    const from = rows.indexOf(anchorId ?? state.pageId);
    const to = rows.indexOf(pageId);
    if (from !== -1 && to !== -1) {
      for (let at = Math.min(from, to); at <= Math.max(from, to); at += 1) selection.add(rows[at]!);
    }
  } else if (selection.has(pageId) && selection.size > 1) {
    selection.delete(pageId);
  } else {
    selection.add(pageId);
  }
  anchorId = range ? anchorId : pageId;
  paint("sidebar");
}

function plural(count: number, word = "page"): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * Deleting is always two steps: the menu (or Delete key), then this
 * dialog, which names what goes — the pages inside included — and has
 * Cancel focused, so Enter alone never deletes.
 */
export function confirmDelete(ids: string[]): void {
  const roots = ids.map((id) => state.doc.pages.find((page) => page.id === id)).filter((page): page is DocPage => !!page);
  if (!roots.length) return;
  const inside = roots.reduce((sum, page) => sum + descendantCount(state.doc.pages, page.id), 0);
  const title = roots.length === 1 ? `Delete “${roots[0]!.title || "Untitled page"}”?` : `Delete ${plural(roots.length)}?`;
  modal(title, (close) => {
    const cancel = h("button.btn.btn--quiet", { text: "Cancel", onClick: close });
    setTimeout(() => cancel.focus(), 30);
    const shown = roots.slice(0, 6);
    return [
      h(
        "div.modal__body",
        {},
        roots.length > 1
          ? h(
              "ul.confirm__list",
              {},
              ...shown.map((page) => h("li", { text: page.title || "Untitled page" })),
              roots.length > shown.length ? h("li.confirm__more", { text: `and ${roots.length - shown.length} more` }) : null,
            )
          : null,
        inside ? h("p.confirm__warn", { text: `This also deletes the ${plural(inside)} inside ${roots.length === 1 ? "it" : "them"}.` }) : null,
        h("p.confirm__hint", { text: "You can bring it back with Undo (Ctrl Z)." }),
      ),
      h(
        "div.modal__foot",
        {},
        cancel,
        h("button.btn.btn--danger", {
          text: roots.length === 1 && !inside ? "Delete" : `Delete ${plural(roots.length + inside)}`,
          onClick: () => {
            close();
            pages.removeMany(roots.map((page) => page.id));
          },
        }),
      ),
    ];
  });
}

/** Moves the picked pages into a directory (or to the top level), each with what is inside it. */
async function moveSelectionInto(ids: string[]): Promise<void> {
  const picked = new Set(ids.flatMap((id) => subtree(state.doc.pages, id).map((page) => page.id)));
  const targets = state.doc.pages.filter((page) => isFolder(page) && !picked.has(page.id));
  const chosen = await quickPick(
    `Move ${plural(ids.length)} into`,
    [
      { value: "", label: "The top level", icon: "lucide:arrow-up" },
      ...targets.map((page) => ({
        value: page.id,
        label: page.title || "Untitled",
        hint: ancestors(state.doc.pages, page.id).map((entry) => entry.title).join(" › "),
        category: page.folderKind,
        icon: "lucide:folder",
      })),
    ],
    { placeholder: "Move into which directory?" },
  );
  if (chosen === null) return;
  for (const id of ids) {
    if (chosen) pages.place(id, chosen, "inside");
    else {
      const top = state.doc.pages.filter((page) => (page.level ?? 0) === 0).at(-1);
      if (top && top.id !== id) pages.place(id, top.id, "after");
    }
  }
  selection.clear();
  paint("sidebar");
}

/** The right-click menu for several picked pages. */
function selectionMenuEntries(): MenuEntry[] {
  const roots = selectedRoots();
  const ic = (name: string) => iconSvg(name, 14);
  return [
    { group: `${plural(selection.size)} selected` },
    ...(hooks.selectionEntries?.(roots) ?? []),
    {
      label: "Create a graph from them",
      icon: ic("lucide:share-2"),
      hint: "A new page with these pages (and what is inside them) and their links",
      run: () => graphFromSelection(),
    },
    { label: "Show them in the graph view", icon: ic("lucide:scan-eye"), run: () => openGraph({ pageIds: selectionIds() }) },
    { label: "Move into…", icon: ic("lucide:move"), run: () => void moveSelectionInto(roots) },
    {
      label: "Duplicate",
      icon: ic("lucide:copy"),
      run: () => {
        for (const id of roots) pages.duplicate(id);
        clearSelection();
      },
    },
    { label: "Export…", icon: ic("lucide:external-link"), hint: "Markdown, a note, PDF or Word", run: () => exportHook(roots) },
    { separator: true },
    { label: "Clear the selection", shortcut: "Esc", run: () => clearSelection() },
    { label: `Delete ${plural(roots.length)}…`, icon: ic("lucide:trash-2"), className: "danger", shortcut: "Del", run: () => confirmDelete(roots) },
  ];
}

function exportHook(ids: string[]): void {
  if (hooks.exportPages) hooks.exportPages(ids);
}

/* ------------------------------------------------------------------ *
 * A page's menu
 * ------------------------------------------------------------------ */

export function pageMenuEntries(page: DocPage): MenuEntry[] {
  const list = state.doc.pages;
  const folder = isFolder(page);
  const under = descendantCount(list, page.id);
  const ic = (name: string) => iconSvg(name, 14);
  const extra = hooks.pageEntries?.(page) ?? [];
  return [
    // Creating comes first: on a directory it is what you came for.
    ...(folder ? kindEntries(page.id, false).map((entry) => ({ ...entry, label: `New ${entry.label!.toLowerCase()} here` })) : []),
    {
      label: folder ? "New from a template" : "New inside",
      icon: ic("lucide:plus"),
      submenu: () => [
        ...(folder ? [] : kindEntries(page.id, false)),
        ...(folder ? [] : [{ separator: true } as MenuEntry]),
        ...quickCreateEntries(page.id),
      ],
    },
    { separator: true },
    { label: "Rename", icon: ic("lucide:pencil"), shortcut: "F2", run: () => renamePageDialog(page) },
    { label: "Duplicate", icon: ic("lucide:copy"), hint: under ? `With the ${under} page${under === 1 ? "" : "s"} inside` : undefined, run: () => pages.duplicate(page.id) },
    {
      label: "Move",
      icon: ic("lucide:move"),
      submenu: () => [
        { label: "Up", shortcut: "Alt ⇧ ↑", run: () => pages.move(page.id, -1) },
        { label: "Down", shortcut: "Alt ⇧ ↓", run: () => pages.move(page.id, 1) },
        { label: "Into the page above", shortcut: "Alt ⇧ →", disabled: !canIndent(list, page.id), run: () => pages.indent(page.id) },
        { label: "Out one level", shortcut: "Alt ⇧ ←", disabled: !canOutdent(list, page.id), run: () => pages.outdent(page.id) },
      ],
    },
    {
      label: "Copy and paste",
      icon: ic("lucide:clipboard"),
      submenu: () => [
        { label: "Copy page", run: () => pages.copy(page.id) },
        {
          label: clipboard.has() ? `Paste ${clipboard.label()} after it` : "Paste after it",
          disabled: !clipboard.has(),
          run: () => pages.paste(page.id),
        },
      ],
    },
    { label: "Open local graph", icon: ic("lucide:share-2"), hint: "This page and what links to it", run: () => openGraph({ local: true, centre: page.id }) },
    ...(extra.some((entry) => entry.run)
      ? [{ label: "Export and import", icon: ic("lucide:external-link"), submenu: () => extra.filter((entry) => !entry.group) } as MenuEntry]
      : []),
    {
      label: "More",
      icon: ic("lucide:ellipsis"),
      submenu: () => [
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
      ],
    },
    { separator: true },
    {
      label: under ? `Delete, with the ${under} inside…` : "Delete…",
      icon: ic("lucide:trash-2"),
      shortcut: "Del",
      className: "danger",
      run: () => confirmDelete([page.id]),
    },
  ];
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

let filter = "";
/** The row the keyboard is on (can differ from the page in front). */
let cursorId: string | null = null;

/** Pages matching the filter, with every ancestor kept for context. */
function filtered(list: DocPage[]): DocPage[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return visiblePages(list, collapsedPages());
  const keep = new Set<string>();
  for (const page of list) {
    const text = `${page.title} ${page.folderKind}`.toLowerCase();
    if (words.every((word) => text.includes(word))) {
      keep.add(page.id);
      for (const above of ancestors(list, page.id)) keep.add(above.id);
    }
  }
  return list.filter((page) => keep.has(page.id));
}

function outlineOf(page: DocPage): HTMLElement | null {
  const outline = h("div.outline", { role: "group", "aria-label": "On this page", style: { "--level": String(levelOf(page)) } });
  for (const block of page.blocks) {
    // Headings and drawings: what someone scrolls looking for.
    if (block.kind !== "heading" && block.kind !== "diagram" && block.kind !== "sequence") continue;
    const label = block.kind === "heading" ? plainText(block.html) || "Heading" : blockSummary(block) || BLOCK_LABEL[block.kind];
    outline.appendChild(
      h("button.outline__row", {
        class: `outline__row--${block.kind === "heading" ? `h${block.level}` : "dg"}`,
        style: { "--level": String(levelOf(page) + 1) },
        text: label,
        tabindex: "-1",
        title: `Go to “${label}”`,
        onClick: () => {
          closeSettings();
          closeGraph();
          // Opens the page if needed, repaints, then scrolls the block into view.
          goTo(page.id, block.id);
          flashBlock(block.id);
        },
      }),
    );
  }
  return outline.childElementCount ? outline : null;
}

function treeRow(page: DocPage, index: number, list: DocPage[]): HTMLElement {
  const on = page.id === state.pageId;
  const parent = hasChildren(list, index);
  const folded = collapsedPages().has(page.id);
  const folder = isFolder(page);
  const level = levelOf(page);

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
        openPath.has(page.id) ? "is-path" : "",
        // Rows between a parent of the open page and the open page carry its guide.
        state.pageId === page.id || inOpenBranch(page.id) ? "is-path-child" : "",
        selection.has(page.id) ? "is-selected" : "",
        folder ? "tree__row--dir" : "",
        cursorId === page.id && !on ? "is-cursor" : "",
      ].join(" "),
      role: "treeitem",
      id: `tree-${page.id}`,
      "aria-level": String(level + 1),
      "aria-selected": on || selection.has(page.id) ? "true" : "false",
      "aria-expanded": parent ? (folded ? "false" : "true") : undefined,
      "aria-current": on ? "page" : undefined,
      style: { "--level": String(level) },
      draggable: "true",
      dataset: { page: page.id },
      title: folder ? `${page.folderKind} · drag to move, or drop pages onto it` : "Drag to move: drop on a page to put it inside, near its edge to put it beside",
      onClick: (event: MouseEvent) => {
        // Ctrl-click picks several pages; Shift-click a run of them.
        const onControl = !!(event.target as HTMLElement).closest(".tree__caret, .tree__acts");
        if ((event.ctrlKey || event.metaKey || event.shiftKey) && !onControl) {
          pickRow(page.id, event.shiftKey);
          return;
        }
        if (selectMode && !onControl) {
          toggleOne(page.id);
          return;
        }
        if (selection.size) {
          selection.clear();
          anchorId = page.id;
        }
        // Double-click renames in place (the caret folds and unfolds).
        if (isSecondClick(`page:${page.id}`) && !(event.target as HTMLElement).closest(".tree__caret, .tree__acts")) {
          const fresh = document.querySelector<HTMLElement>(`#tree-${page.id} .tree__title`);
          if (fresh) inlineRename(fresh, page.title, (name) => pages.rename(page.id, name));
          return;
        }
        cursorId = page.id;
        closeSettings();
        closeDocs();
        closeGraph();
        pages.select(page.id);
      },
    },
    caret,
    selectMode || selection.size
      ? h("input.tree__check", {
          type: "checkbox",
          checked: selection.has(page.id),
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
    h("span.tree__title", { text: page.title || "Untitled page" }),
    folder ? h("span.chip.tree__kind", { text: page.folderKind }) : null,
    parent && folded ? h("span.tree__count", { text: String(descendantCount(list, page.id)), title: "Pages inside" }) : null,
    h("span.tree__acts", {}, add, more),
  );
  row.addEventListener("dragstart", (event) => startDrag(event as DragEvent, { type: "page", pageId: page.id }, row));
  row.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    // On a picked row with others picked: the menu for all of them.
    if (selection.size > 1 && selection.has(page.id)) {
      menuAt(event.clientX, event.clientY, selectionMenuEntries());
      return;
    }
    if (selection.size) clearSelection();
    menuAt(event.clientX, event.clientY, pageMenuEntries(page));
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

export function paintSidebar(host: HTMLElement): void {
  const hadFocus = host.contains(document.activeElement);
  // The keyboard cursor only means something while the tree has the
  // keys; otherwise the open page is the one place that is marked.
  if (!hadFocus) cursorId = null;
  openPath = new Set(ancestors(state.doc.pages, state.pageId).map((page) => page.id));
  // Picked pages that were deleted (or undone away) drop out of the pick.
  for (const id of [...selection]) if (!state.doc.pages.some((page) => page.id === id)) selection.delete(id);
  const focusFilter = document.activeElement?.classList.contains("side__filter") ?? false;
  clear(host);
  const list = state.doc.pages;
  if (cursorId && !list.some((page) => page.id === cursorId)) cursorId = null;

  const filterInput = h("input.side__filter", {
    type: "search",
    value: filter,
    placeholder: "Filter pages",
    "aria-label": "Filter pages",
  }) as HTMLInputElement;
  filterInput.addEventListener("input", () => {
    filter = filterInput.value;
    paint("sidebar");
  });
  filterInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      host.querySelector<HTMLElement>(".tree")?.focus();
    } else if (event.key === "Escape" && filter) {
      event.stopPropagation();
      filter = "";
      paint("sidebar");
    }
  });

  const tree = h("div.tree.pages", { role: "tree", "aria-label": "Pages", "aria-multiselectable": "true", tabindex: "0" });
  const shown = filtered(list);
  for (const page of shown) {
    const index = list.indexOf(page);
    tree.appendChild(treeRow(page, index, list));
    if (page.id === state.pageId && !filter && outlineShown()) {
      const outline = outlineOf(page);
      if (outline) tree.appendChild(outline);
    }
  }
  if (!shown.length) tree.appendChild(h("div.side__empty", { text: "No page matches the filter." }));
  const cursor = cursorId ?? state.pageId;
  tree.setAttribute("aria-activedescendant", `tree-${cursor}`);
  tree.addEventListener("keydown", (event) => treeKey(event, shown));
  // Right-click on the empty part of the tree: what can be added.
  tree.addEventListener("contextmenu", (event) => {
    if ((event.target as HTMLElement).closest(".tree__row, .outline")) return;
    event.preventDefault();
    addMenu({ x: event.clientX, y: event.clientY });
  });
  tree.addEventListener("focus", () => tree.querySelector(`#tree-${CSS.escape(cursor)}`)?.classList.add("is-cursor"));

  const headButton = (icon: string, label: string, run: (event: MouseEvent) => void) =>
    h("button.side__btn", { html: iconSvg(icon, 14), title: label, "aria-label": label, onClick: run });

  host.append(
    h(
      "div.side__head",
      {},
      h("span.side__label", { text: state.doc.title || "Untitled note", title: "This note" }),
      h("span.spacer"),
      headButton("lucide:plus", "Add a page, directory, canvas, plan…", (event) => addMenu(event.currentTarget as HTMLElement)),
      h("button.side__btn", {
        html: iconSvg("lucide:list-checks", 14),
        class: selectMode || selection.size ? "is-on" : "",
        title: selectMode || selection.size ? "Done selecting (Esc)" : "Select several pages (or Ctrl-click / Shift-click)",
        "aria-label": "Select several pages",
        "aria-pressed": selectMode || selection.size ? "true" : "false",
        onClick: () => (selectMode || selection.size ? clearSelection() : setSelectMode(true)),
      }),
      headButton("lucide:list-tree", "Fold or unfold every directory", () =>
        pages.setAllCollapsed(collapsedPages().size === 0),
      ),
      h("button.side__btn", {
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
    ),
    h("div.side__search", {}, h("span.side__search-icon", { html: iconSvg("lucide:search", 13), "aria-hidden": "true" }), filterInput),
    tree,
    ...[selectionBar()].filter((bar): bar is HTMLElement => !!bar),
  );

  if (focusFilter) {
    filterInput.focus();
    filterInput.setSelectionRange(filter.length, filter.length);
  } else if (hadFocus) tree.focus();
}

/** Keyboard in the tree. */
function treeKey(event: KeyboardEvent, shown: DocPage[]): void {
  const list = state.doc.pages;
  const id = cursorId ?? state.pageId;
  const at = shown.findIndex((page) => page.id === id);
  const page = shown[at];
  if (!page) return;
  const index = list.indexOf(page);
  const go = (next: DocPage | undefined) => {
    if (!next) return;
    cursorId = next.id;
    paint("sidebar");
    document.getElementById(`tree-${next.id}`)?.scrollIntoView({ block: "nearest" });
  };

  if (event.altKey && event.shiftKey) {
    const moves: Record<string, () => void> = {
      ArrowUp: () => pages.move(page.id, -1),
      ArrowDown: () => pages.move(page.id, 1),
      ArrowLeft: () => pages.outdent(page.id),
      ArrowRight: () => pages.indent(page.id),
    };
    const run = moves[event.key];
    if (run) {
      event.preventDefault();
      run();
    }
    return;
  }

  switch (event.key) {
    case "ArrowDown":
      go(shown[at + 1]);
      break;
    case "ArrowUp":
      go(shown[at - 1]);
      break;
    case "Home":
      go(shown[0]);
      break;
    case "End":
      go(shown[shown.length - 1]);
      break;
    case "ArrowRight":
      if (hasChildren(list, index) && collapsedPages().has(page.id)) pages.toggleCollapsed(page.id, false);
      else if (hasChildren(list, index)) go(shown[at + 1]);
      break;
    case "ArrowLeft":
      if (hasChildren(list, index) && !collapsedPages().has(page.id)) pages.toggleCollapsed(page.id, true);
      else go(ancestors(list, page.id).pop());
      break;
    case "Enter":
    case " ":
      pages.select(page.id);
      break;
    case "F2":
      renamePageDialog(page);
      break;
    case "Delete":
      confirmDelete(selection.size > 1 ? selectedRoots() : [page.id]);
      break;
    case "Escape":
      if (!selection.size && !selectMode) return;
      clearSelection();
      break;
    case "a":
    case "A":
      if (!(event.ctrlKey || event.metaKey)) return;
      for (const entry of shown) selection.add(entry.id);
      paint("sidebar");
      break;
    case "ContextMenu": {
      const row = document.getElementById(`tree-${page.id}`);
      const box = row?.getBoundingClientRect();
      if (box) menuAt(box.left + 24, box.bottom, pageMenuEntries(page));
      break;
    }
    default:
      return;
  }
  event.preventDefault();
}
