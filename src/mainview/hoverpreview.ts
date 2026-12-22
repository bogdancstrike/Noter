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
 * shows its file name and an Open button.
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
import type { Block, DocPage } from "../shared/types";
import type { ItemRef } from "../shared/itemref";
import { h, menuAt } from "./dom";
import { platformMenu } from "./itemactions";
import { activeNoteKey } from "./platform";
import { goTo } from "./navigate";
import { file, state } from "./state";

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
  | { kind: "file"; path: string; name: string };

/* ------------------------------------------------------------------ *
 * "Open to the side": a hook for split view
 * ------------------------------------------------------------------ */

let openToSide: ((pageId: string, blockId: string | null) => void) | null = null;

/**
 * Lets split view offer "Open to the side" in the popover. Until it is
 * set, only "Open" is shown.
 *
 * TODO(split view): call this from index.ts once split view can open a
 * page of the active note in a new pane, e.g.
 * `setOpenToSide((pageId) => splitWith({ noteId: <active note>, pageId }, "right"))`.
 */
export function setOpenToSide(open: ((pageId: string, blockId: string | null) => void) | null): void {
  openToSide = open;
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
      return decodeURIComponent(new URL(href).pathname);
    } catch {
      return null;
    }
  }
  if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("#")) return null;
  const clean = decodeURIComponent(href.split(/[?#]/)[0]!);
  if (!NOTE_FILE.test(clean)) return null;
  if (clean.startsWith("/")) return clean;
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
    return page ? { kind: "page", page, block: null } : { kind: "missing", title, why: `No page is called “${title}” yet.` };
  }
  const blockId = /^#([\w-]+)$/.exec(href)?.[1];
  if (blockId) {
    const site = findBlock(state.doc, blockId);
    return site ? { kind: "page", page: site.page, block: site.block } : null;
  }
  const path = filePath(href);
  if (path) return { kind: "file", path, name: path.split(/[\\/]/).pop() || path };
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
function trailOf(page: DocPage): string {
  return ancestors(state.doc.pages, page.id)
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

function pageBody(page: DocPage, block: Block | null): HTMLElement {
  const blocks = block ? [block] : page.blocks.slice(0, MAX_BLOCKS);
  if (!blocks.length) return h("p.hoverpreview__empty", { text: "This page is empty." });
  const body = h("div.hoverpreview__body.embed__body.rt", {
    // The printed markup, as an embed draws it: read-only and sanitised.
    html: embeddedMarkup(
      state.doc,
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
  if (target.kind === "file") return { kind: "note", note: { path: target.path, noteId: "" } };
  return null;
}

/** The shared actions for what the preview shows, at a point; the preview closes first. */
function actionsMenu(ref: ItemRef, x: number, y: number): void {
  close();
  menuAt(x, y, platformMenu([ref], "preview"));
}

function build(target: Target): HTMLElement {
  const title = target.kind === "page" ? target.page.title || "Untitled page" : target.kind === "file" ? target.name : target.title;
  const trail = target.kind === "page" ? trailOf(target.page) : target.kind === "file" ? target.path.replace(/[\\/][^\\/]*$/, "") : "";
  const actions = h("div.hoverpreview__actions", {});
  let body: HTMLElement;
  if (target.kind === "page") {
    const { page, block } = target;
    actions.append(button("Open", "lucide:arrow-right", () => goTo(page.id, block?.id ?? null), true));
    if (openToSide) {
      const side = openToSide;
      actions.append(button("Open to the side", "lucide:columns-3", () => side(page.id, block?.id ?? null)));
    }
    body = pageBody(page, block);
  } else if (target.kind === "file") {
    actions.append(button("Open", "lucide:arrow-right", () => void file.open(target.path), true));
    body = h("p.hoverpreview__empty", { text: "A note in the vault. Open it to read it." });
  } else {
    body = h("p.hoverpreview__empty", { text: target.why });
  }
  const ref = previewRef(target);
  // Beside the Open buttons, not among them: it opens a menu, not the page.
  let more: HTMLElement | null = null;
  if (ref) {
    more = h(
      "button.btn.btn--tiny.hoverpreview__more-btn",
      { type: "button", title: "More actions (or right-click the preview)", "aria-label": "More actions" },
      h("span.hoverpreview__icon", { html: iconSvg("lucide:ellipsis", 12), "aria-hidden": "true" }),
    );
    const button = more;
    button.addEventListener("click", () => {
      const rect = button.getBoundingClientRect();
      actionsMenu(ref, rect.left, rect.bottom + 2);
    });
  }
  const icon = target.kind === "file" ? "lucide:file-text" : target.kind === "missing" ? "lucide:file-search" : "lucide:file";
  const popover = h(
    "div.hoverpreview",
    { role: "dialog", "aria-label": `Preview of ${title}` },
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
  );
  if (ref) {
    popover.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      actionsMenu(ref, event.clientX, event.clientY);
    });
  }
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
  pop = build(target);
  anchor = link;
  document.body.appendChild(pop);
  place(pop, link);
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
