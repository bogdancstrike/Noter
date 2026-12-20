import { blockItems } from "../shared/blockitems";
import { canvasText, CANVAS_TAG, isCanvasPage, svgDataUri, type CanvasMenuAction, type FromCanvas, type ToCanvas } from "../shared/canvas";
import type { ItemRef } from "../shared/itemref";
import { findBlock } from "../shared/document";
import { drawingIds } from "../shared/shapeexport";
import { iconSvg } from "../shared/icons";
import type { CanvasBlock, CanvasScene, DocPage, NoterDoc } from "../shared/types";
import { h, menuAt, toast } from "./dom";
import { platformMenu } from "./itemactions";
import { registerItemReveal } from "./reveal";
import { viewUrl } from "../shared/viewurl";
import { clearSelection, select, selectionSource } from "./selection";
import { svgToPng } from "./raster";
import { activeNote, begin, edit, paint, rpc, state, typed, type Session } from "./state";
import { onScreen } from "./pagetone";
import { currentTheme, onThemeChange } from "./theme";

/**
 * Canvas pages and canvas blocks: Excalidraw, shown in the editor.
 *
 * Excalidraw runs in its own view (`src/canvasview/`, served as
 * `views://canvasview/index.html`), inside ONE <iframe> that lives for
 * the whole session on <body>, outside everything the editor repaints.
 * Wherever a canvas is shown — a canvas page filling the document area,
 * or a canvas block opened over the window — a placeholder is put in the
 * layout and the frame is laid over it. Moving between canvases then
 * swaps the scene rather than reloading 8 MB of script, and a change still
 * on its way when the page changes is not lost with the frame.
 *
 * Undo: Excalidraw keeps its own history while it has the keyboard, so
 * Ctrl+Z inside the canvas undoes a stroke. The note's history gets one
 * step per spell of drawing — a snapshot (`begin()`) when the first change
 * of a spell arrives, then every further change is written with no
 * snapshot (`typed()`); the spell ends when the canvas loses focus or
 * after `SPELL_PAUSE` without a change. That is how typing in a text
 * block works too. Undo in the note puts the earlier scene back into the
 * frame. See docs/CANVAS.md.
 */

/** Electrobun's `views://canvasview/index.html`, or the same page under Tauri (shared/viewurl.ts). */
const VIEW_URL = viewUrl("canvasview/index.html");
const SPELL_PAUSE = 1500;

/** Where a scene that is showing came from: one load of one block of one note. */
interface Ticket {
  key: string;
  note: Session;
  blockId: string;
  /** The scene object the block held when this ticket last wrote it; a different one means undo replaced it. */
  scene: CanvasScene;
}

let frame: HTMLIFrameElement | null = null;
let ready = false;
let queue: ToCanvas[] = [];
let current: Ticket | null = null;
const tickets = new Map<string, Ticket>();
let placeholder: HTMLElement | null = null;
let overlay: HTMLElement | null = null;
let watching = 0;
let spellOpen = false;
let spellTimer: ReturnType<typeof setTimeout> | null = null;
let requestId = 0;
const waiting = new Map<number, (message: FromCanvas) => void>();

/* ------------------------------------------------------------------ *
 * The frame
 * ------------------------------------------------------------------ */

function send(message: ToCanvas): void {
  if (!frame?.contentWindow || !ready) {
    // Only the newest load matters; everything else waits its turn.
    if (message.type === "load") queue = queue.filter((entry) => entry.type !== "load");
    queue.push(message);
    return;
  }
  frame.contentWindow.postMessage({ ...message, tag: CANVAS_TAG }, "*");
}

function ensureFrame(): HTMLIFrameElement {
  if (frame) return frame;
  frame = h("iframe.canvas-frame", {
    src: VIEW_URL,
    title: "Canvas",
    // Clipboard reads and writes, for pasting pictures and copying shapes.
    allow: "clipboard-read; clipboard-write; fullscreen",
  }) as HTMLIFrameElement;
  frame.hidden = true;
  document.body.appendChild(frame);
  window.addEventListener("message", onMessage);
  onThemeChange(() => send({ type: "theme", theme: currentTheme() }));
  return frame;
}

/** The frame follows its placeholder around, and hides when the placeholder goes. */
function watch(): void {
  cancelAnimationFrame(watching);
  const step = () => {
    if (!frame) return;
    const target = placeholder;
    if (!target || !target.isConnected) {
      hideFrame();
      return;
    }
    const box = target.getBoundingClientRect();
    const visible = box.width > 0 && box.height > 0;
    frame.hidden = !visible;
    if (visible) {
      const style = frame.style;
      const want = [`${box.left}px`, `${box.top}px`, `${box.width}px`, `${box.height}px`];
      if (style.left !== want[0] || style.top !== want[1] || style.width !== want[2] || style.height !== want[3]) {
        style.left = want[0]!;
        style.top = want[1]!;
        style.width = want[2]!;
        style.height = want[3]!;
      }
    }
    watching = requestAnimationFrame(step);
  };
  step();
}

function hideFrame(): void {
  cancelAnimationFrame(watching);
  placeholder = null;
  endSpell();
  if (frame) {
    if (frame.contains(document.activeElement) || document.activeElement === frame) frame.blur();
    frame.hidden = true;
    frame.classList.remove("canvas-frame--over");
  }
  current = null;
}

/** Shows `block` in the frame, laid over `target`. */
function show(target: HTMLElement, note: Session, block: CanvasBlock, name: string, closable: boolean): void {
  ensureFrame();
  placeholder = target;
  frame!.classList.toggle("canvas-frame--over", closable);
  const same = current && current.note === note && current.blockId === block.id && current.scene === block.scene;
  if (!same) {
    endSpell();
    const key = `${note.id}:${block.id}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    current = { key, note, blockId: block.id, scene: block.scene };
    tickets.set(key, current);
    // A ticket outlives its load only long enough for late messages.
    if (tickets.size > 32) tickets.delete(tickets.keys().next().value!);
    send({ type: "load", key, scene: block.scene, theme: currentTheme(), name, closable });
  }
  watch();
}

/* ------------------------------------------------------------------ *
 * Messages from the frame
 * ------------------------------------------------------------------ */

function blockFor(ticket: Ticket): CanvasBlock | null {
  const site = findBlock(ticket.note.doc, ticket.blockId);
  return site && site.block.kind === "canvas" ? site.block : null;
}

/** A change to the note a ticket belongs to: undoable if it is the note in front. */
function write(ticket: Ticket, mutate: (block: CanvasBlock) => void, snapshot: boolean): void {
  const block = blockFor(ticket);
  // Undo or another edit replaced the scene since: this message is stale.
  if (!block || block.scene !== ticket.scene) return;
  if (ticket.note === activeNote()) {
    if (snapshot && !spellOpen) {
      begin();
      spellOpen = true;
    }
    mutate(block);
    ticket.scene = block.scene;
    typed();
  } else {
    mutate(block);
    ticket.scene = block.scene;
    ticket.note.dirty = true;
  }
}

function endSpell(): void {
  if (spellTimer) clearTimeout(spellTimer);
  spellTimer = null;
  spellOpen = false;
}

function onMessage(event: MessageEvent): void {
  if (!frame || event.source !== frame.contentWindow) return;
  const message = event.data as (FromCanvas & { tag?: string }) | null;
  if (!message || message.tag !== CANVAS_TAG) return;
  const ticket = "key" in message ? tickets.get(message.key) ?? null : null;

  switch (message.type) {
    case "ready":
      ready = true;
      for (const waitingMessage of queue.splice(0)) send(waitingMessage);
      return;
    case "change":
      if (!ticket) return;
      write(ticket, (block) => {
        block.scene = message.scene;
      }, true);
      if (spellTimer) clearTimeout(spellTimer);
      spellTimer = setTimeout(endSpell, SPELL_PAUSE);
      return;
    case "svg":
      if (!ticket) return;
      write(ticket, (block) => {
        block.svg = message.svg;
      }, false);
      return;
    case "exported":
    case "flushed":
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
      return;
    case "focus":
      return;
    case "blur":
      endSpell();
      return;
    case "key":
      // The app's own shortcut, typed while the canvas had the keyboard.
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: message.key,
          ctrlKey: message.ctrlKey,
          shiftKey: message.shiftKey,
          metaKey: message.metaKey,
          altKey: message.altKey,
          bubbles: true,
          cancelable: true,
        }),
      );
      return;
    case "menu":
      if (current) void menuAction(current.blockId, message.action);
      return;
    case "pick":
      if (ticket) onPick(ticket, message.ids);
      return;
  }
}

function request(message: ToCanvas & { id: number }): Promise<FromCanvas> {
  return new Promise((resolve) => {
    waiting.set(message.id, resolve);
    send(message);
    setTimeout(() => {
      if (waiting.delete(message.id)) resolve({ type: "exported", id: message.id, data: null, error: "The canvas did not answer." });
    }, 30_000);
  });
}

/** Waits until the frame has sent everything it has, the SVG included. */
export async function flushCanvas(): Promise<void> {
  if (!frame || !ready || !current) return;
  await request({ type: "flush", id: ++requestId });
}

/* ------------------------------------------------------------------ *
 * A canvas page: the whole document area
 * ------------------------------------------------------------------ */

/**
 * Called by `paintDoc` for a page that is one canvas (`isCanvasPage`).
 * Paints a placeholder that fills the document area and lays the frame
 * over it; repainting keeps the same scene, so nothing reloads.
 */
export function mountCanvasPage(host: HTMLElement, page: DocPage): void {
  const block = page.blocks[0];
  if (!block || block.kind !== "canvas") return;
  closeOverlay();
  host.replaceChildren();
  const slot = h("div.canvas-page", { dataset: { block: block.id } });
  host.appendChild(slot);
  show(slot, activeNote(), block, page.title || "Canvas", false);
}

/* ------------------------------------------------------------------ *
 * A canvas block on an ordinary page
 * ------------------------------------------------------------------ */

/** The block on the sheet: the cached picture, and a way in. */
export function canvasBlockView(block: CanvasBlock): HTMLElement {
  const open = () => openCanvas(block.id);
  const preview = block.svg
    ? h("img.canvas-block__picture", { src: svgDataUri(onScreen(block.svg)), alt: block.caption || "Canvas", draggable: "false" })
    : h("div.canvas-block__empty", { text: "Empty canvas. Open it to draw." });
  const body = h("div.canvas-block__preview", { title: "Double-click to open" }, preview);
  body.addEventListener("dblclick", open);

  const caption = h("input.dgm__caption", { value: block.caption, placeholder: "Caption (optional)" }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    edit(() => {
      block.caption = caption.value;
    }, "doc"),
  );
  const words = canvasText(block).length;

  return h(
    "figure.dgm.canvas-block",
    {},
    body,
    h(
      "div.dgm__bar",
      {},
      h("button.btn.btn--primary.btn--tiny", {
        html: `${iconSvg("lucide:pen-line", 12)}<span>Open canvas</span>`,
        onClick: open,
      }),
      h("span.dgm__sep", {}),
      ...(["png", "svg", "html", "pdf"] as const).map((format) =>
        h("button.btn.btn--tiny", {
          text: format.toUpperCase(),
          title: `Export the canvas as ${format.toUpperCase()}`,
          onClick: () => void exportCanvas(block.id, format),
        }),
      ),
      words ? h("span.blk__hint", { text: `${words} text${words === 1 ? "" : "s"}` }) : null,
      caption,
    ),
  );
}

function closeOverlay(): void {
  if (!overlay) return;
  const was = overlay;
  overlay = null;
  if (placeholder && was.contains(placeholder)) hideFrame();
  was.remove();
}

/** Opens a canvas block over the whole window, with a way back. */
export function openCanvas(blockId: string): void {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "canvas") return;
  const block = site.block;
  closeOverlay();
  const slot = h("div.canvas-overlay__slot");
  const close = () => {
    void flushCanvas().finally(() => {
      closeOverlay();
      // The preview on the sheet shows the new picture.
      paint("doc");
    });
  };
  overlay = h(
    "div.canvas-overlay",
    {},
    h(
      "header.canvas-overlay__bar",
      {},
      h("span.canvas-overlay__title", { text: block.caption || site.page.title || "Canvas" }),
      h("span.canvas-overlay__fill"),
      ...(["png", "svg", "html", "pdf"] as const).map((format) =>
        h("button.btn.btn--tiny", { text: format.toUpperCase(), onClick: () => void exportCanvas(blockId, format) }),
      ),
      h("button.btn.btn--primary.btn--tiny", { text: "Done", onClick: close }),
    ),
    slot,
  );
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  document.body.appendChild(overlay);
  show(slot, activeNote(), block, block.caption || site.page.title || "Canvas", true);
}

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

export type CanvasExport = "png" | "svg" | "html" | "pdf";

function fileStem(text: string): string {
  return text.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "canvas";
}

/** A picture of the canvas, drawn fresh when it is the one showing, else from the cache. */
async function picture(blockId: string, format: "svg" | "png", dark: boolean): Promise<string | null> {
  if (current?.blockId === blockId && ready) {
    const answer = await request({ type: "export", id: ++requestId, format, dark });
    if (answer.type === "exported") {
      if (answer.error) toast(answer.error, "error");
      return answer.data;
    }
    return null;
  }
  const site = findBlock(state.doc, blockId);
  const svg = site?.block.kind === "canvas" ? site.block.svg : "";
  if (!svg) return null;
  return format === "svg" ? svg : await svgToPng(svg, 2);
}

/** Whether the drawing `blockId` is the one in the frame, loaded. */
export function drawingShowing(blockId: string): boolean {
  return !!frame && ready && current?.blockId === blockId;
}

/**
 * A picture of some of the showing drawing's elements (`ids`, with the
 * texts bound in them and the shapes they sit in: `drawingIds`), drawn
 * by the frame; null when the drawing is not the one showing or nothing
 * was drawn. "Export the elements…" (pictureexport.ts) uses it.
 */
export async function elementsPicture(blockId: string, ids: readonly string[], format: "svg" | "png", dark: boolean): Promise<string | null> {
  if (!drawingShowing(blockId)) return null;
  const site = findBlock(current!.note.doc, blockId);
  if (!site || site.block.kind !== "canvas") return null;
  const answer = await request({ type: "export", id: ++requestId, format, dark, ids: drawingIds(site.block.scene.elements, ids) });
  return answer.type === "exported" && !answer.error ? answer.data || null : null;
}

function standaloneHtml(title: string, svg: string, dark: boolean): string {
  const escaped = title.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escaped}</title>
<style>
  html, body { margin: 0; background: ${dark ? "#121212" : "#ffffff"}; }
  main { display: flex; justify-content: center; padding: 24px; }
  main svg { max-width: 100%; height: auto; }
</style>
</head>
<body>
<main>${svg}</main>
</body>
</html>
`;
}

/** Exports a canvas: PNG, SVG and HTML in the app's theme, PDF always on white paper. */
export async function exportCanvas(blockId: string, format: CanvasExport): Promise<void> {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "canvas") return;
  const block = site.block;
  const name = fileStem(block.caption || site.page.title || "canvas");
  const dark = currentTheme() === "dark" && format !== "pdf";
  await flushCanvas();

  if (format === "pdf") {
    const svg = (await picture(blockId, "svg", false)) ?? block.svg;
    if (!svg) {
      toast("The canvas is empty.", "info");
      return;
    }
    toast("Rendering the PDF…", "info");
    const doc = JSON.parse(JSON.stringify(state.doc)) as NoterDoc;
    const page = doc.pages.find((entry) => entry.id === site.page.id)!;
    const copy = page.blocks.find((entry) => entry.id === blockId) as CanvasBlock;
    copy.svg = svg;
    doc.pages = [{ ...page, showTitle: false, role: "content", blocks: [copy] }];
    doc.print = { ...doc.print, headerLeft: "", headerRight: "", pageNumbers: false };
    doc.title = name;
    const result = await rpc.exportFile({ doc, format: "pdf", filename: name });
    toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
    return;
  }

  const data = await picture(blockId, format === "png" ? "png" : "svg", dark);
  if (!data) {
    toast("The canvas is empty.", "info");
    return;
  }
  const result = await rpc.exportImage({
    data: format === "html" ? standaloneHtml(name, data, dark) : data,
    format,
    filename: name,
  });
  toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
}

async function menuAction(blockId: string, action: CanvasMenuAction): Promise<void> {
  if (action === "actions") {
    pickMenu(blockId);
    return;
  }
  if (action === "close") {
    overlay?.querySelector<HTMLButtonElement>(".canvas-overlay__bar .btn--primary")?.click();
    return;
  }
  await exportCanvas(blockId, action.slice("export-".length) as CanvasExport);
}

/* ------------------------------------------------------------------ *
 * A drawing's elements as things of the platform (docs/PLATFORM.md)
 * ------------------------------------------------------------------ *
 *
 * A drawing's texts, frames and linked shapes are items (shared/
 * blockitems.ts): the frame tells which are picked ("pick"), two or more
 * go into the app's one Selection, the canvas menu's "Actions for the
 * selection…" offers the shared actions for them (or for the drawing),
 * and Reveal at an element opens the drawing with it picked and in view.
 */

/** The elements picked in the drawing showing now. */
let picked: { ticket: Ticket; ids: string[] } | null = null;
/** What was last copied into the Selection, so an unchanged pick is not copied again. */
let mirrored = "";

/** Refs to the picked elements that are items (strokes and plain shapes are drawing, not things). */
function elementRefs(ticket: Ticket, ids: readonly string[]): ItemRef[] {
  const site = findBlock(ticket.note.doc, ticket.blockId);
  if (!site || site.block.kind !== "canvas") return [];
  const items = new Set(blockItems(site.block).map((item) => item.id));
  const note = { path: ticket.note.path, noteId: ticket.note.id };
  return ids.filter((id) => items.has(id)).map((item) => ({ kind: "block", note, pageId: site.page.id, blockId: ticket.blockId, item }));
}

function onPick(ticket: Ticket, ids: string[]): void {
  picked = { ticket, ids };
  const refs = elementRefs(ticket, ids);
  const key = refs.length > 1 ? `${ticket.key}|${ids.join(",")}` : "";
  if (key === mirrored) return;
  mirrored = key;
  if (key) select(refs, { from: "drawing", mode: "replace" });
  else if (selectionSource() === "drawing") clearSelection("drawing");
}

/** "Actions for the selection…": the shared actions for the picked elements, or for the drawing itself. */
function pickMenu(blockId: string): void {
  const ticket = current;
  if (!ticket || ticket.blockId !== blockId) return;
  const site = findBlock(ticket.note.doc, blockId);
  if (!site) return;
  const refs = picked?.ticket === ticket ? elementRefs(ticket, picked.ids) : [];
  const target: ItemRef[] = refs.length ? refs : [{ kind: "block", note: { path: ticket.note.path, noteId: ticket.note.id }, pageId: site.page.id, blockId }];
  const entries = platformMenu(target, "drawing", { exclude: ["core.open"], heading: refs.length ? (refs.length > 1 ? `${refs.length} elements` : "This element") : "This drawing" });
  const box = (placeholder ?? frame)?.getBoundingClientRect();
  menuAt(box ? box.left + box.width / 2 - 120 : 200, box ? box.top + 56 : 120, entries);
}

/** Reveal at an element: the drawing opens (a canvas page is in front already), then the frame picks it and scrolls to it. */
function revealElement(blockId: string, item: string): boolean {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "canvas") return false;
  if (!site.block.scene.elements.some((element) => !!element && typeof element === "object" && (element as { id?: unknown }).id === item)) return false;
  if (!isCanvasPage(site.page)) openCanvas(blockId);
  // After the load the page's paint sends: the frame waits for the scene before it looks for the element.
  requestAnimationFrame(() => send({ type: "reveal", id: item }));
  return true;
}

let itemsInstalled = false;

/** Once, from `installItemActions`: Reveal at a drawing's element. */
export function installCanvasItems(): void {
  if (itemsInstalled) return;
  itemsInstalled = true;
  registerItemReveal("canvas", revealElement);
}
