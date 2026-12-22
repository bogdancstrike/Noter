/**
 * Hover preview of links: hold Ctrl (Cmd on a Mac) over a link to see
 * where it goes without going there.
 *
 * Works on any page link in the app: `[[links]]` and `@mentions` in the
 * editor (both are `<a href="#pg…">`), links still waiting for their
 * page (`#wiki:Title`), links to a block, links in embeds and read-only
 * panes, and anything tagged `data-preview-page="pg…"`, which the
 * backlinks at the foot of a page are. A link to another note in the
 * vault (`file:` or a relative `.md`, `.noter.html`, `.canvas` path)
 * shows that note's first page, or the page it names (`…#pg…`): from the
 * open note, else read from its file, which opens nothing and leaves the
 * recent list alone. The popover is there at once and fills in then.
 *
 * The popover opens when Ctrl goes down while the pointer is on a link,
 * or when the pointer reaches a link with Ctrl already held. It sits
 * under the link (above it when there is no room), clamped to the
 * window, about 420 × 320 and scrollable, and shows the page's title,
 * the directories above it, and its first blocks drawn read-only with
 * the markup embeds use (`embeddedMarkup`), so it is exactly what the
 * page prints. It closes on Esc, when the pointer leaves the link and
 * does not reach the popover within 200 ms, or when Ctrl is released
 * with the pointer outside it.
 *
 * Right-click on the popover (or its "⋯" button) offers the shared
 * actions for what it shows (`platformMenu`, docs/PLATFORM.md "Menus"):
 * the page, the block, or the note on disk.
 *
 * Attached once at start-up (`attachHoverPreview` in index.ts).
 */
import { embeddedMarkup } from "../shared/blocks";
import { findBlock, pageById } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { pageByTitle, pageIdOfHref } from "../shared/links";
import { ancestors } from "../shared/pagetree";
import { wikiTarget } from "../shared/workspaceindex";
import type { Block, DocPage, NoterDoc } from "../shared/types";
import type { ItemRef } from "../shared/itemref";
import { h, menuAt } from "./dom";
import { platformMenu, resolveTarget } from "./itemactions";
import { isRooted, pathOfFileUrl } from "../shared/paths";
import { activeNoteKey } from "./platform";
import { reveal } from "./reveal";
import { activeNote, allNotes, rpc, state } from "./state";

/** How long the pointer has to get from the link into the popover. */
const GRACE_MS = 200;
/** The first blocks of a page are enough to recognise it. */
const MAX_BLOCKS = 12;
const WIDTH = 420;
const HEIGHT = 320;
const GAP = 6;
const MARGIN = 8;

const isMac = navigator.platform.toLowerCase().includes("mac");
const MOD_KEY = isMac ? "Meta" : "Control";
const modHeld = (event: MouseEvent | KeyboardEvent) => (isMac ? event.metaKey : event.ctrlKey);

/** What a link points at. */
export type Target =
  | { kind: "page"; page: DocPage; block: Block | null }
  | { kind: "missing"; title: string; why: string }
  /** Another note; `part` is the page (or block) of it the link names. `found`: that note, once read (null: it does not read). */
  | { kind: "file"; path: string; name: string; part?: string | null; found?: NoterDoc | null }
  /** A `[[Note#Page]]` link that names no page of this note: looked for in the vault. */
  | { kind: "wiki"; title: string };

/** The page of another note a preview shows: the one named, else its first. */
function pageOfFile(target: Extract<Target, { kind: "file" }>): { doc: NoterDoc; page: DocPage; block: Block | null; named: boolean } | null {
  const doc = target.found;
  if (!doc?.pages.length) return null;
  const page = target.part ? pageById(doc, target.part) : null;
  const site = target.part && !page ? findBlock(doc, target.part) : null;
  return { doc, page: page ?? site?.page ?? doc.pages[0]!, block: site?.block ?? null, named: !!(page ?? site) };
}

/* ------------------------------------------------------------------ *
 * Reading another note
 * ------------------------------------------------------------------ */

/** Notes read for a preview, the last used at the end. One that changed since is read again. */
const read = new Map<string, { doc: NoterDoc; stamp: string }>();
const KEPT = 6;

function openDoc(path: string): NoterDoc | null {
  return allNotes().find((note) => note.path?.replace(/\\/g, "/") === path.replace(/\\/g, "/"))?.doc ?? null;
}

/** Where a `[[Note#Page]]` link goes, as the target it stands for. */
async function lookUp(title: string): Promise<Target> {
  const to = wikiTarget(title);
  const ref = to ? await resolveTarget(to, activeNote()).catch(() => null) : null;
  const path = (ref && "note" in ref ? ref.note.path : null)?.replace(/\\/g, "/");
  if (!ref || !path) return { kind: "missing", title, why: `No page is called “${title}” yet.` };
  return fileTarget(path, ref.kind === "page" ? ref.pageId : null);
}

function fileTarget(path: string, part: string | null): Target {
  const found = openDoc(path);
  return { kind: "file", path, name: path.split(/[\\/]/).pop() || path, part, ...(found ? { found } : {}) };
}

async function readNote(path: string): Promise<NoterDoc | null> {
  const kept = read.get(path);
  read.delete(path);
  if (kept && !(await rpc.filesChanged({ files: [{ path, stamp: kept.stamp }] })).changed.length) {
    read.set(path, kept);
    return kept.doc;
  }
  const { doc, stamp } = await rpc.readForImport({ path });
  // Without a stamp (Markdown, a canvas) there is no telling later whether it changed.
  if (doc && stamp) read.set(path, { doc, stamp });
  if (read.size > KEPT) read.delete(read.keys().next().value!);
  return doc;
}

/* ------------------------------------------------------------------ *
 * Reading a link
 * ------------------------------------------------------------------ */

const NOTE_FILE = /\.(md|markdown|canvas|noter\.html|noter\.json)$/i;

/** The element a preview could be for: a link with a target, or a tagged row. */
function candidateOf(node: EventTarget | null): HTMLElement | null {
  const el = node instanceof Element ? node : null;
  const found = el?.closest<HTMLElement>("a[href], [data-preview-page]") ?? null;
  if (!found || found.closest(".hoverpreview")) return null;
  return targetOf(found) ? found : null;
}

/** A path from a link, made absolute against the open note's folder. */
function filePath(href: string): string | null {
  if (/^file:/i.test(href)) {
    try {
      return pathOfFileUrl(decodeURIComponent(new URL(href).pathname));
    } catch {
      return null;
    }
  }
  if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("#")) return null;
  const clean = decodeURIComponent(href.split(/[?#]/)[0]!);
  if (!NOTE_FILE.test(clean)) return null;
  if (isRooted(clean)) return clean;
  const base = state.path ? state.path.replace(/[\\/][^\\/]*$/, "") : null;
  if (!base) return null;
  // Resolve ./ and ../ by hand: the view has no path module.
  const parts = `${base}/${clean}`.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && (part !== "" || out.length === 0)) out.push(part);
  }
  return out.join("/");
}

function targetOf(el: HTMLElement): Target | null {
  const tagged = el.dataset.previewPage;
  if (tagged) {
    const page = pageById(state.doc, tagged);
    return page ? { kind: "page", page, block: null } : null;
  }
  const href = el.getAttribute("href") ?? "";
  const pageId = pageIdOfHref(href);
  if (pageId) {
    const page = pageById(state.doc, pageId);
    // An older note's paragraph may have an id that starts like a page's (diagram.ts `newId`).
    const site = page ? null : findBlock(state.doc, pageId);
    if (site) return { kind: "page", page: site.page, block: site.block };
    return page
      ? { kind: "page", page, block: null }
      : { kind: "missing", title: el.textContent?.replace(/^@/, "") || "Page", why: "This page has been deleted." };
  }
  if (href.startsWith("#wiki:")) {
    const title = decodeURIComponent(href.slice(6));
    const page = pageByTitle(state.doc, title);
    return page ? { kind: "page", page, block: null } : { kind: "wiki", title };
  }
  const blockId = /^#([\w-]+)$/.exec(href)?.[1];
  if (blockId) {
    const site = findBlock(state.doc, blockId);
    return site ? { kind: "page", page: site.page, block: site.block } : null;
  }
  const path = filePath(href);
  if (path) return fileTarget(path, /#([\w-]+)$/.exec(href)?.[1] ?? null);
  return null;
}

/* ------------------------------------------------------------------ *
 * The popover
 * ------------------------------------------------------------------ */

let pop: HTMLElement | null = null;
let anchor: HTMLElement | null = null;
/** The candidate under the pointer, whether or not a preview is open. */
let hovered: HTMLElement | null = null;
let pointerInPop = false;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

function cancelClose(): void {
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = null;
}

function closeSoon(): void {
  cancelClose();
  closeTimer = setTimeout(close, GRACE_MS);
}

/** Closes the preview, if one is open. */
export function closeHoverPreview(): void {
  close();
}

function close(): void {
  cancelClose();
  pop?.remove();
  pop = null;
  anchor = null;
  pointerInPop = false;
}

/** The directories and pages above a page, "Design › Services". */
function trailOf(doc: NoterDoc, page: DocPage): string {
  return ancestors(doc.pages, page.id)
    .map((entry) => entry.title || "Untitled")
    .join(" › ");
}

function button(label: string, icon: string, run: () => void, primary = false): HTMLElement {
  return h(
    `button.btn.btn--tiny${primary ? ".btn--primary" : ""}`,
    {
      type: "button",
      onClick: () => {
        close();
        run();
      },
    },
    h("span.hoverpreview__icon", { html: iconSvg(icon, 12), "aria-hidden": "true" }),
    label,
  );
}

function pageBody(doc: NoterDoc, page: DocPage, block: Block | null): HTMLElement {
  const blocks = block ? [block] : page.blocks.slice(0, MAX_BLOCKS);
  if (!blocks.length) return h("p.hoverpreview__empty", { text: "This page is empty." });
  const body = h("div.hoverpreview__body.embed__body.rt", {
    // The printed markup, as an embed draws it: read-only and sanitised.
    html: embeddedMarkup(
      doc,
      // The page's own trail: an embed of itself inside it shows as a loop.
      { status: "ok", page, block, blocks, trail: [`page:${page.id}`] },
      page.orientation,
    ),
  });
  if (!block && page.blocks.length > MAX_BLOCKS) {
    body.append(h("p.hoverpreview__more", { text: `… and ${page.blocks.length - MAX_BLOCKS} more blocks` }));
  }
  // Links inside a preview are not followed from here: Open goes to the page.
  body.addEventListener("click", (event) => {
    if ((event.target as Element).closest("a")) event.preventDefault();
  });
  return body;
}

/** What a preview shows, as a ref for the shared actions; null for a missing page. */
export function previewRef(target: Target): ItemRef | null {
  if (target.kind === "page") {
    const note = activeNoteKey();
    return target.block ? { kind: "block", note, pageId: target.page.id, blockId: target.block.id } : { kind: "page", note, pageId: target.page.id };
  }
  if (target.kind === "file") {
    const note = { path: target.path, noteId: "" };
    const at = pageOfFile(target);
    // A Markdown file's pages get new ids each time it is read: only the note can be named.
    if (!at?.named || !/\.noter\.\w+$/i.test(target.path)) return { kind: "note", note };
    return at.block ? { kind: "block", note, pageId: at.page.id, blockId: at.block.id } : { kind: "page", note, pageId: at.page.id };
  }
  return null;
}

/** The shared actions for what the preview shows, at a point; the preview closes first. */
function actionsMenu(ref: ItemRef, x: number, y: number): void {
  close();
  menuAt(x, y, platformMenu([ref], "preview"));
}

/** What the popover says of a target: its head and its body. */
function contents(target: Target, ref: ItemRef | null): HTMLElement[] {
  let title: string;
  let trail = "";
  let icon = "lucide:file";
  let body: HTMLElement;
  if (target.kind === "page") {
    title = target.page.title || "Untitled page";
    trail = trailOf(state.doc, target.page);
    body = pageBody(state.doc, target.page, target.block);
  } else if (target.kind === "missing" || target.kind === "wiki") {
    title = target.title;
    icon = "lucide:file-search";
    body = h("p.hoverpreview__empty", { text: target.kind === "wiki" ? "Looking in the vault\u2026" : target.why });
  } else {
    title = target.name;
    trail = target.path.replace(/[\\/][^\\/]*$/, "");
    icon = "lucide:file-text";
    const at = pageOfFile(target);
    if (at) {
      if (at.named) {
        title = at.page.title || "Untitled page";
        trail = [target.name, trailOf(at.doc, at.page)].filter(Boolean).join(" \u203a ");
      }
      body = pageBody(at.doc, at.page, at.block);
    } else {
      body = h("p.hoverpreview__empty", { text: target.found === undefined ? "Reading the note\u2026" : "A note in the vault. Open it to read it." });
    }
  }
  const actions = h("div.hoverpreview__actions", {});
  // Beside the Open buttons, not among them: it opens a menu, not the page.
  let more: HTMLElement | null = null;
  if (ref) {
    actions.append(
      button("Open", "lucide:arrow-right", () => void reveal(ref), true),
      button("Open to the side", "lucide:columns-3", () => void reveal(ref, { pane: "side" })),
    );
    const menuButton = h(
      "button.btn.btn--tiny.hoverpreview__more-btn",
      { type: "button", title: "More actions (or right-click the preview)", "aria-label": "More actions" },
      h("span.hoverpreview__icon", { html: iconSvg("lucide:ellipsis", 12), "aria-hidden": "true" }),
    );
    menuButton.addEventListener("click", () => {
      const rect = menuButton.getBoundingClientRect();
      actionsMenu(ref, rect.left, rect.bottom + 2);
    });
    more = menuButton;
  }
  return [
    h(
      "div.hoverpreview__head",
      {},
      h("span.hoverpreview__icon", { html: iconSvg(icon, 14), "aria-hidden": "true" }),
      h(
        "div.hoverpreview__titles",
        {},
        h("div.hoverpreview__title", { text: title }),
        trail ? h("div.hoverpreview__trail", { text: trail, title: trail }) : null,
      ),
      actions,
      more,
    ),
    h("div.hoverpreview__scroll", { tabindex: "-1" }, body),
  ];
}

/** Puts a target into the popover: when it opens, and again once another note is read. */
function fill(popover: HTMLElement, target: Target): void {
  const ref = previewRef(target);
  popover.replaceChildren(...contents(target, ref));
  popover.setAttribute("aria-label", `Preview of ${popover.querySelector(".hoverpreview__title")!.textContent}`);
  popover.oncontextmenu = (event) => {
    if (!ref) return;
    event.preventDefault();
    actionsMenu(ref, event.clientX, event.clientY);
  };
}

/** Finds and reads what the popover could not show at once. Closed meanwhile, or showing another link: left alone. */
async function complete(popover: HTMLElement, target: Target): Promise<void> {
  if (target.kind === "wiki") {
    target = await lookUp(target.title);
    if (pop !== popover) return;
    fill(popover, target);
  }
  if (target.kind !== "file" || target.found) return;
  const found = await readNote(target.path).catch(() => null);
  if (pop === popover) fill(popover, { ...target, found });
}

function build(target: Target): HTMLElement {
  const popover = h("div.hoverpreview", { role: "dialog" });
  fill(popover, target);
  popover.addEventListener("pointerenter", () => {
    pointerInPop = true;
    cancelClose();
  });
  popover.addEventListener("pointerleave", () => {
    pointerInPop = false;
    closeSoon();
  });
  return popover;
}

/** Under the link, or above it when there is no room; always inside the window. */
function place(popover: HTMLElement, link: HTMLElement): void {
  const rect = link.getBoundingClientRect();
  const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN);
  const height = Math.min(HEIGHT, window.innerHeight - 2 * MARGIN);
  popover.style.width = `${width}px`;
  popover.style.maxHeight = `${height}px`;
  const below = rect.bottom + GAP;
  const above = rect.top - GAP - height;
  const top = below + height <= window.innerHeight - MARGIN ? below : above >= MARGIN ? above : Math.max(MARGIN, window.innerHeight - MARGIN - height);
  const left = Math.min(Math.max(MARGIN, rect.left), window.innerWidth - MARGIN - width);
  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
}

function show(link: HTMLElement): void {
  if (anchor === link && pop) {
    cancelClose();
    return;
  }
  const target = targetOf(link);
  if (!target) return;
  close();
  const popover = build(target);
  pop = popover;
  anchor = link;
  document.body.appendChild(popover);
  place(popover, link);
  void complete(popover, target);
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

let attached = false;

/** Listens for Ctrl + hover over links, once for the whole window. */
export function attachHoverPreview(): void {
  if (attached) return;
  attached = true;

  document.addEventListener("pointerover", (event) => {
    if (pop?.contains(event.target as Node)) return;
    hovered = candidateOf(event.target);
    if (hovered && modHeld(event)) show(hovered);
    else if (pop && hovered !== anchor) closeSoon();
    else if (pop && hovered === anchor) cancelClose();
  });

  document.addEventListener("pointerout", (event) => {
    // Leaving the window altogether.
    if (!event.relatedTarget) {
      hovered = null;
      if (pop && !pointerInPop) closeSoon();
    }
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && pop) {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === MOD_KEY && !event.repeat && hovered?.isConnected) show(hovered);
    },
    true,
  );

  document.addEventListener(
    "keyup",
    (event) => {
      if (event.key === MOD_KEY && pop && !pointerInPop) close();
    },
    true,
  );

  // A link that moves (scrolling) or a window that loses focus leaves the popover behind.
  document.addEventListener(
    "scroll",
    (event) => {
      if (pop && !pop.contains(event.target as Node)) close();
    },
    true,
  );
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
}
