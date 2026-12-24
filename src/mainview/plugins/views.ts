/**
 * Plugin views (`api.registerView`, docs/PLUGINS.md, Views): a full
 * view of a plugin's own, in the document area, opened from a menu or a
 * command. It can be shown two ways, drawn by the same `render`:
 *
 *   panel  over the document area like Settings (the title bar, tabs and
 *          sidebar stay; Escape or ✕ goes back to the note). Its state
 *          lives for the session.
 *   page   kept as a page of the note: the page's one block is the view
 *          (a plugin block drawn as the whole page, plugins/blocks.ts),
 *          so it is saved with the note, its state is the block's data
 *          (undo covers it), it is in the note's tab and the explorer,
 *          and it can be dragged into a split pane.
 *
 * "Keep as a page" in the panel's bar turns the one into the other; a
 * view with `asBlocks` puts blocks of the app's own on the page instead.
 */
import { newPage } from "../../shared/document";
import { iconSvg } from "../../shared/icons";
import { jsonValue, pluginBlock } from "../../shared/pluginblocks";
import type { Block, JsonValue, PluginBlock } from "../../shared/types";
import { clear, h, viewClose } from "../dom";
import { afterRelease } from "../finishedit";
import { onNoteChange, pages, paint, state } from "../state";
import type { ViewContext } from "./api";
import { registerBlockType } from "./blocks";
import { onAppEvent } from "../appevents";

export interface ViewType {
  /** "<plugin id>.<view id>": also the type of the block that keeps it as a page. */
  id: string;
  title: string;
  icon?: string;
  initialState(): unknown;
  render(ctx: ViewContext<any>): void | (() => void);
  html?(state: any): string;
  text?(state: any): string;
  asBlocks?(state: any): { title: string; blocks: Block[] };
  failed(where: string, error: unknown): void;
}

const views = new Map<string, ViewType>();
const panelStates = new Map<string, JsonValue>();

interface OpenPanel {
  id: string;
  root: HTMLElement;
  body: HTMLElement;
  cleanup: (() => void) | null;
}

let panel: OpenPanel | null = null;

function iconOf(icon: string | undefined, size: number): string {
  if (!icon) return iconSvg("lucide:panel-top", size);
  return icon.trimStart().startsWith("<") ? icon : iconSvg(icon, size);
}

/** Runs the view's render into `el`; a throw is shown in its place and reported. */
function draw(view: ViewType, el: HTMLElement, ctx: ViewContext<any>): (() => void) | null {
  clear(el);
  try {
    const cleanup = view.render(ctx);
    return typeof cleanup === "function" ? cleanup : null;
  } catch (error) {
    view.failed("render", error);
    el.replaceChildren(
      h("div.pblock__broken", { role: "alert", text: `${view.title} could not be drawn: ${error instanceof Error ? error.message : String(error)}` }),
    );
    return null;
  }
}

function settle(cleanup: (() => void) | null, view: ViewType): void {
  try {
    cleanup?.();
  } catch (error) {
    view.failed("cleanup", error);
  }
}

/** The bar over a view: its icon and name, then buttons. */
function viewBar(view: ViewType, ...buttons: (HTMLElement | null)[]): HTMLElement {
  return h(
    "header.setp__bar.view__bar",
    {},
    h("span.setp__icon", { html: iconOf(view.icon, 16), "aria-hidden": "true" }),
    h("h1.setp__title", { text: view.title }),
    h("span.spacer"),
    ...buttons,
  );
}

/* ------------------------------ as a panel ------------------------------ */

/** A field being typed in (not a checkbox, a button or a radio). */
function typingIn(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null;
  if (!el) return false;
  if (el.closest("textarea, select, [contenteditable]:not([contenteditable=false])")) return true;
  return el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(el.type);
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !panel || document.querySelector("#modal-root .backdrop, .pop")) return;
  // Escape in a text field of the view is the field's.
  if (typingIn(event.target)) return;
  event.preventDefault();
  event.stopPropagation();
  closeViewPanel();
}

function paintPanel(): void {
  if (!panel) return;
  const view = views.get(panel.id);
  if (!view) {
    closeViewPanel();
    return;
  }
  const id = panel.id;
  settle(panel.cleanup, view);
  const ctx: ViewContext<any> = {
    el: panel.body,
    state: structuredClone(panelStates.get(id) ?? null),
    mode: "panel",
    setState(next) {
      const current = structuredClone(panelStates.get(id) ?? null);
      const made = typeof next === "function" ? (next as (s: unknown) => unknown)(current) : next;
      panelStates.set(id, jsonValue(made === undefined ? current : made));
      if (panel?.id === id) paintSoon();
    },
    close: closeViewPanel,
  };
  panel.cleanup = draw(view, panel.body, ctx);
}

/** Draws the panel once no mouse button is held: what is being clicked in it stays until its click. */
const paintSoon = () => afterRelease(panelStates, paintPanel);

/** Opens a view over the document area (one at a time). */
export function openViewPanel(id: string, initial?: unknown): void {
  const view = views.get(id);
  if (!view) throw new Error(`There is no view “${id}”`);
  if (initial !== undefined) panelStates.set(id, jsonValue(initial));
  else if (!panelStates.has(id)) panelStates.set(id, jsonValue(safeInitial(view)));
  closeViewPanel();
  const body = h("div.view__body", { tabindex: "-1" });
  const root = h(
    "section.view-panel",
    { role: "region", "aria-label": view.title, dataset: { view: id } },
    viewBar(
      view,
      h("button.btn.btn--small.btn--quiet", {
        text: "Keep as a page",
        title: "Add this view to the note as a page of its own: saved with it, in its tab and in split view",
        onClick: () => openViewPage(id, panelStates.get(id)),
      }),
      viewClose(view.title, closeViewPanel),
    ),
    body,
  );
  panel = { id, root, body, cleanup: null };
  (document.getElementById("body") ?? document.body).appendChild(root);
  document.body.classList.add("view-open");
  document.addEventListener("keydown", onKey, true);
  paintPanel();
  requestAnimationFrame(() => {
    if (panel?.root === root && !root.contains(document.activeElement)) body.focus({ preventScroll: true });
  });
}

export function closeViewPanel(): void {
  if (!panel) return;
  const open = panel;
  panel = null;
  const view = views.get(open.id);
  if (view) settle(open.cleanup, view);
  open.root.remove();
  document.body.classList.remove("view-open");
  document.removeEventListener("keydown", onKey, true);
}

/** Draws a view again where it shows: its panel, or its page when that is the page in front. */
export function refreshView(id: string): void {
  if (panel?.id === id) paintSoon();
  else if (viewPageOf(id)?.id === state.pageId) afterRelease(views, () => paint("doc"));
}

export function viewPanelOpen(id?: string): boolean {
  return !!panel && (id === undefined || panel.id === id);
}

// The view follows the note: drawn again a moment after it changes.
let redrawTimer: ReturnType<typeof setTimeout> | null = null;
onNoteChange(() => {
  if (!panel) return;
  if (redrawTimer) clearTimeout(redrawTimer);
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    // Not under the person's fingers: a text field of the view keeps its focus and what is typed.
    if (panel && !(panel.root.contains(document.activeElement) && typingIn(document.activeElement))) paintSoon();
  }, 200);
});

// Another note in front (a tab, a new note, one opened): the panel was about the note it
// was opened over, so it closes and the note shows.
onAppEvent("note-switch", () => closeViewPanel());
onAppEvent("note-open", () => closeViewPanel());

/* ------------------------------ as a page ------------------------------ */

function safeInitial(view: ViewType): unknown {
  try {
    return view.initialState();
  } catch (error) {
    view.failed("initialState", error);
    return null;
  }
}

/** The page of the note in front that keeps this view, if there is one. */
function viewPageOf(id: string) {
  return state.doc.pages.find((page) => page.blocks.length === 1 && page.blocks[0]!.kind === "plugin" && (page.blocks[0] as PluginBlock).type === id);
}

/** Goes to the view's page in the note in front, adding it (with `initial` as its state) if there is none. */
export function openViewPage(id: string, initial?: unknown): void {
  const view = views.get(id);
  if (!view) throw new Error(`There is no view “${id}”`);
  if (view.asBlocks) {
    const { title, blocks } = view.asBlocks(initial === undefined ? safeInitial(view) : structuredClone(initial));
    closeViewPanel();
    pages.insert([newPage(title, blocks)], { afterId: state.pageId });
    return;
  }
  closeViewPanel();
  const found = viewPageOf(id);
  if (found) {
    pages.select(found.id);
    return;
  }
  const data = jsonValue(initial === undefined ? safeInitial(view) : initial);
  const page = newPage(view.title, [pluginBlock(id, data, "")]);
  page.showTitle = false;
  pages.insert([page], { afterId: state.pageId });
}

/** Leaves a view's page for the page beside it. */
function leavePage(): void {
  const all = state.doc.pages;
  const at = all.findIndex((page) => page.id === state.pageId);
  const other = all[at - 1] ?? all[at + 1];
  if (other) pages.select(other.id);
}

/** Registers a view: its panel, and the block type that keeps it as a page. */
export function registerViewType(view: ViewType): () => void {
  views.set(view.id, view);
  const undoBlock = registerBlockType({
    type: view.id,
    title: view.title,
    icon: view.icon,
    pick: false,
    fullPage: true,
    create: () => safeInitial(view),
    text: view.text,
    html: view.html,
    failed: view.failed,
    render(ctx) {
      const body = h("div.view__body");
      ctx.el.classList.add("view-page");
      ctx.el.append(
        viewBar(
          view,
          h("button.btn.btn--small.btn--quiet", {
            text: "Open as a panel",
            title: "Show this view over the document area instead (the page stays)",
            onClick: () => openViewPanel(view.id, ctx.data),
          }),
        ),
        body,
      );
      return draw(view, body, { el: body, state: ctx.data, mode: "page", setState: (next) => ctx.update(next), close: leavePage }) ?? undefined;
    },
  });
  return () => {
    if (views.get(view.id) === view) views.delete(view.id);
    if (panel?.id === view.id) closeViewPanel();
    undoBlock();
  };
}
