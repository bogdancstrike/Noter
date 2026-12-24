import { afterEach, beforeAll, expect, jest, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, until } from "../../test/app";
import { blockEl, openPageWith, openPages, toasts } from "../../test/helpers/blockviews";
import { framesAfter } from "../../test/helpers/work";
import { CANVAS_TAG, emptyScene } from "../shared/canvas";
import { canvasBlock, findBlock, newCanvasPage, newPage, paragraph } from "../shared/document";
import type { CanvasBlock, CanvasScene } from "../shared/types";
import { exportCanvas, flushCanvas, openCanvas } from "./canvaspage";
import { activeNoteKey } from "./platform";
import { reveal } from "./reveal";
import { clearSelection, selection, selectionSource } from "./selection";
import { activeNote, file, paint, state, tabs, undo } from "./state";
import { currentTheme, setThemePreference, themePreference } from "./theme";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  backend.reset();
});

/* ---- a stand-in for the frame's window ---- */

const sent: any[] = [];
/** How the stand-in answers "export": data, or an error. */
let answer: { data: string | null; error?: string } = { data: "<svg>fresh</svg>" };
let replies = true;

const fake = {
  postMessage(message: any) {
    expect(message.tag).toBe(CANVAS_TAG);
    sent.push(message);
    if (!replies) return;
    if (message.type === "flush") setTimeout(() => fromCanvas({ type: "flushed", id: message.id }));
    if (message.type === "export") setTimeout(() => fromCanvas({ type: "exported", id: message.id, ...answer }));
  },
};

function fromCanvas(message: Record<string, unknown>, source: unknown = fake): void {
  window.dispatchEvent(new MessageEvent("message", { data: { ...message, tag: CANVAS_TAG }, source: source as Window }));
}

function frame(): HTMLIFrameElement {
  return $("iframe.canvas-frame") as HTMLIFrameElement;
}

/** Gives the (unloadable, in happy-dom) frame the stand-in window. */
function wire(): HTMLIFrameElement {
  const el = frame();
  if (el.contentWindow !== (fake as unknown)) Object.defineProperty(el, "contentWindow", { value: fake, configurable: true });
  return el;
}

const lastOf = (type: string) => [...sent].reverse().find((message) => message.type === type);

function scene(...texts: string[]): CanvasScene {
  return {
    ...emptyScene(),
    elements: [
      ...texts.map((text, at) => ({ id: `t${at + 1}`, type: "text", text, originalText: text })),
      { id: "line", type: "line" },
    ],
  };
}

function liveCanvas(id: string): CanvasBlock {
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "canvas") throw new Error("canvas gone");
  return site.block;
}

function rect(width: number, height: number): DOMRect {
  return { left: 10, top: 20, width, height, right: 10 + width, bottom: 20 + height, x: 10, y: 20, toJSON() {} } as DOMRect;
}

function exportsTo(name: "exportImage" | "exportFile", reply = { cancelled: false, message: "Saved." }): any[] {
  const calls: any[] = [];
  backend.on(name, (params) => {
    calls.push(params);
    return { ...reply, path: "/x" };
  });
  return calls;
}

test("a canvas block shows its cached picture, its words, and a caption", async () => {
  const block = canvasBlock(scene("Hello", "World"), "Plan", "<svg><text>Hello</text></svg>");
  const empty = canvasBlock();
  await openPageWith([block, empty], "Drawings");
  const el = blockEl(block.id);
  const picture = $("img.canvas-block__picture", el) as HTMLImageElement;
  expect(picture.src.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
  expect(picture.alt).toBe("Plan");
  expect($(".blk__hint", el).textContent).toBe("2 texts");
  expect($$(".dgm__bar button", el).map((b) => b.textContent!.trim())).toEqual(["Open canvas", "PNG", "SVG", "HTML", "PDF"]);
  expect($(".canvas-block__empty", blockEl(empty.id)).textContent).toBe("Empty canvas. Open it to draw.");
  expect(blockEl(empty.id).querySelector(".blk__hint")).toBeNull();

  const caption = $(".dgm__caption", el) as HTMLInputElement;
  caption.value = "Floor plan";
  caption.dispatchEvent(new Event("change"));
  expect(liveCanvas(block.id).caption).toBe("Floor plan");
  // No frame until a canvas is opened.
  expect(document.querySelector("iframe.canvas-frame")).toBeNull();
  await flushCanvas(); // nothing showing: nothing to wait for
});

test("exports from the cached picture while no canvas is showing: SVG, HTML, PDF; an empty canvas says so", async () => {
  const block = canvasBlock(scene("A"), 'Bad/name: "x" <y>', "<svg id='cached'></svg>");
  const empty = canvasBlock(emptyScene(), "");
  await openPageWith([block, empty], "Export page");
  const images = exportsTo("exportImage");
  const files = exportsTo("exportFile");

  click($$(".dgm__bar button", blockEl(block.id)).find((b) => b.textContent === "SVG")!);
  await until(() => images.length === 1);
  expect(images[0]).toEqual({ data: "<svg id='cached'></svg>", format: "svg", filename: "Bad name x y" });
  await until(() => toasts().includes("Saved."));

  const theme = themePreference();
  setThemePreference("dark");
  try {
    expect(currentTheme()).toBe("dark");
    await exportCanvas(block.id, "html");
    expect(images[1].format).toBe("html");
    expect(images[1].data).toContain("<title>Bad name x y</title>");
    expect(images[1].data).toContain("background: #121212");
    expect(images[1].data).toContain("<main><svg id='cached'></svg></main>");
  } finally {
    setThemePreference(theme);
  }

  await exportCanvas(block.id, "pdf");
  expect(files.length).toBe(1);
  expect(files[0].format).toBe("pdf");
  expect(files[0].filename).toBe("Bad name x y");
  expect(files[0].doc.pages.length).toBe(1);
  expect(files[0].doc.pages[0].blocks).toHaveLength(1);
  expect(files[0].doc.pages[0].blocks[0].svg).toBe("<svg id='cached'></svg>");
  expect(files[0].doc.print.pageNumbers).toBe(false);
  expect(toasts()).toContain("Rendering the PDF…");

  // An empty canvas has nothing to export, in any format.
  await exportCanvas(empty.id, "svg");
  expect(toasts().filter((t) => t === "The canvas is empty.").length).toBe(1);
  await exportCanvas(empty.id, "pdf");
  // Said again: the toast showing it is restarted, not doubled.
  expect(toasts().filter((t) => t === "The canvas is empty.").length).toBe(1);
  expect(toasts().at(-1)).toBe("The canvas is empty.");
  expect(images.length).toBe(2);
  // Not a canvas: nothing at all.
  await exportCanvas("nope", "svg");
  expect(images.length).toBe(2);

  // A cancelled save says so.
  exportsTo("exportImage", { cancelled: true, message: "" });
  await exportCanvas(block.id, "svg");
  expect(toasts()).toContain("Export cancelled");
});

test("opening a canvas lays the frame over the window; it loads once the frame is ready", async () => {
  const block = canvasBlock(scene("One", "Two"), "Sketch", "<svg/>");
  // With a paragraph beside it: a page that is one canvas and nothing else is a canvas page.
  const host = await openPageWith([paragraph("x"), block], "Canvas host");
  $(".canvas-block__preview", blockEl(block.id)).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  const overlay = $(".canvas-overlay");
  expect($(".canvas-overlay__title", overlay).textContent).toBe("Sketch");
  const el = wire();
  expect(el.getAttribute("src")).toBe("tauri://localhost/canvasview/index.html");
  // The slot has no size in happy-dom: the frame stays hidden.
  expect(el.hidden).toBe(true);
  expect(el.classList.contains("canvas-frame--over")).toBe(true);
  // Nothing goes out before the frame says it is ready.
  expect(sent.length).toBe(0);
  fromCanvas({ type: "ready" });
  expect(sent.map((m) => m.type)).toEqual(["load"]);
  const load = sent[0];
  expect(load).toMatchObject({ name: "Sketch", closable: true, theme: currentTheme() });
  expect(load.scene.elements.length).toBe(3);

  // Messages from anywhere else are not the frame's.
  fromCanvas({ type: "change", key: load.key, scene: emptyScene() }, window);
  window.dispatchEvent(new MessageEvent("message", { data: null, source: fake as unknown as Window }));
  window.dispatchEvent(new MessageEvent("message", { data: { type: "ready" }, source: fake as unknown as Window }));
  expect(liveCanvas(block.id).scene.elements.length).toBe(3);

  // Given a size, the frame follows its slot.
  $(".canvas-overlay__slot").getBoundingClientRect = () => rect(300, 200);
  window.dispatchEvent(new Event("resize"));
  await until(() => !el.hidden);
  expect([el.style.left, el.style.top, el.style.width, el.style.height]).toEqual(["10px", "20px", "300px", "200px"]);
  void host;

  /* ---- drawing: one undo step a spell ---- */
  const past = () => activeNote().past.length;
  const before = past();
  const next = scene("One", "Two", "Three");
  fromCanvas({ type: "change", key: load.key, scene: next });
  expect(liveCanvas(block.id).scene.elements.length).toBe(4);
  expect(past()).toBe(before + 1);
  fromCanvas({ type: "change", key: load.key, scene: scene("One", "Two", "Three", "Four") });
  expect(past()).toBe(before + 1);
  fromCanvas({ type: "focus" });
  fromCanvas({ type: "blur" }); // the spell ends
  fromCanvas({ type: "change", key: load.key, scene: scene("Five") });
  expect(past()).toBe(before + 2);
  fromCanvas({ type: "svg", key: load.key, svg: "<svg>five</svg>" });
  expect(liveCanvas(block.id).svg).toBe("<svg>five</svg>");
  // A key nobody knows: ignored.
  fromCanvas({ type: "change", key: "other", scene: emptyScene() });
  fromCanvas({ type: "svg", key: "other", svg: "" });
  fromCanvas({ type: "pick", key: "other", ids: [] });
  expect(liveCanvas(block.id).svg).toBe("<svg>five</svg>");

  // Undo puts the earlier scene back; a late change from the old scene is dropped.
  undo();
  await settle();
  const undone = liveCanvas(block.id).scene;
  expect(undone.elements.length).toBe(5); // as it was before the spell that drew "Five"
  fromCanvas({ type: "change", key: load.key, scene: scene("late") });
  expect(liveCanvas(block.id).scene).toBe(undone);

  /* ---- the app's shortcuts, typed in the canvas ---- */
  const keys: KeyboardEvent[] = [];
  const listen = (event: KeyboardEvent) => keys.push(event);
  document.addEventListener("keydown", listen);
  fromCanvas({ type: "key", key: "k", ctrlKey: true, shiftKey: false, metaKey: false, altKey: false });
  document.removeEventListener("keydown", listen);
  expect(keys.map((k) => [k.key, k.ctrlKey])).toEqual([["k", true]]);
  await settle();
  for (const pop of $$(".pop, .palette")) pop.remove();
});

test("the canvas menu: actions for the drawing or its picked elements, exports, and close", async () => {
  // The canvas from the last test is still open over the window.
  const blockId = $(".canvas-overlay") && findBlock(state.doc, $$(".blk[data-block]").map((b) => b.dataset.block!).find((id) => findBlock(state.doc, id)?.block.kind === "canvas")!)!.block.id;
  const load = lastOf("load");
  const block = liveCanvas(blockId);
  // Give it texts to pick.
  fromCanvas({ type: "change", key: load.key, scene: scene("Alpha", "Beta") });
  fromCanvas({ type: "blur" });
  expect(block.scene).toBe(liveCanvas(blockId).scene);

  fromCanvas({ type: "menu", action: "actions" });
  expect($(".pop").textContent).toContain("This drawing");
  for (const pop of $$(".pop")) pop.remove();

  clearSelection();
  fromCanvas({ type: "pick", key: load.key, ids: ["t1", "t2", "line"] });
  expect(selection().map((ref: any) => ref.item)).toEqual(["t1", "t2"]);
  expect(selectionSource()).toBe("drawing");
  fromCanvas({ type: "pick", key: load.key, ids: ["t1", "t2", "line"] }); // the same pick again: nothing new
  fromCanvas({ type: "menu", action: "actions" });
  expect($(".pop").textContent).toContain("2 elements");
  for (const pop of $$(".pop")) pop.remove();
  fromCanvas({ type: "pick", key: load.key, ids: ["t1"] });
  expect(selection().length).toBe(0);
  fromCanvas({ type: "menu", action: "actions" });
  expect($(".pop").textContent).toContain("This element");
  for (const pop of $$(".pop")) pop.remove();
  fromCanvas({ type: "pick", key: load.key, ids: [] });

  // Exports draw a fresh picture in the frame.
  const images = exportsTo("exportImage");
  answer = { data: "data:image/png;base64,iVBOR" };
  click($$(".canvas-overlay__bar button").find((b) => b.textContent === "PNG")!);
  await until(() => images.length === 1);
  expect(images[0]).toMatchObject({ data: "data:image/png;base64,iVBOR", format: "png" });
  expect(lastOf("flush")).toBeDefined();
  expect(lastOf("export")).toMatchObject({ format: "png" });

  answer = { data: null, error: "Too big to draw" };
  fromCanvas({ type: "menu", action: "export-svg" });
  await until(() => toasts().includes("Too big to draw"));
  await until(() => toasts().includes("The canvas is empty."));

  answer = { data: "<svg>pdf</svg>" };
  const files = exportsTo("exportFile");
  await exportCanvas(blockId, "pdf");
  expect(files[0].doc.pages[0].blocks[0].svg).toBe("<svg>pdf</svg>");
  expect(lastOf("export")).toMatchObject({ format: "svg", dark: false });

  // An answer of the wrong kind is no picture: the cached one is used.
  replies = false;
  const pending = exportCanvas(blockId, "svg");
  await until(() => lastOf("flush") && sent.at(-1).type === "flush");
  fromCanvas({ type: "flushed", id: sent.at(-1).id });
  await until(() => sent.at(-1).type === "export");
  fromCanvas({ type: "flushed", id: sent.at(-1).id });
  await pending;
  replies = true;

  // Close, from the canvas's own menu: flushes, then the overlay goes and the frame hides.
  fromCanvas({ type: "menu", action: "close" });
  await until(() => !document.querySelector(".canvas-overlay"));
  expect(frame().hidden).toBe(true);
  expect(frame().classList.contains("canvas-frame--over")).toBe(false);
  // No canvas showing: the menu does nothing.
  fromCanvas({ type: "menu", action: "actions" });
  expect(document.querySelector(".pop")).toBeNull();
});

test("Done and Escape close an opened canvas; opening another replaces it", async () => {
  const a = canvasBlock(scene("a"), "");
  const b = canvasBlock(scene("b"), "B");
  await openPageWith([a, b], "Two canvases");
  click($$(".dgm__bar button", blockEl(a.id)).find((x) => x.textContent?.trim() === "Open canvas")!);
  // An untitled canvas is named after its page.
  expect($(".canvas-overlay__title").textContent).toBe("Two canvases");
  expect(lastOf("load").name).toBe("Two canvases");
  openCanvas(b.id);
  expect($$(".canvas-overlay").length).toBe(1);
  expect(lastOf("load").name).toBe("B");
  key("Escape", {}, $(".canvas-overlay__slot"));
  await until(() => !document.querySelector(".canvas-overlay"));
  openCanvas(a.id);
  click($$(".canvas-overlay__bar button").find((x) => x.textContent === "Done")!);
  await until(() => !document.querySelector(".canvas-overlay"));
  // Not a canvas: nothing opens.
  openCanvas("nope");
  openCanvas(state.doc.pages.find((p) => p.id === state.pageId)!.blocks[0]!.id === a.id ? "nope" : a.id);
  expect(document.querySelector(".canvas-overlay")).toBeNull();
});

test("a theme change goes to the frame", async () => {
  const theme = themePreference();
  setThemePreference(currentTheme() === "dark" ? "light" : "dark");
  try {
    expect(lastOf("theme")).toEqual({ type: "theme", theme: currentTheme(), tag: CANVAS_TAG });
  } finally {
    setThemePreference(theme);
  }
});

test("a canvas page fills the document area; repainting does not reload it; leaving it hides the frame", async () => {
  const page = newCanvasPage("Whiteboard");
  const other = newPage("Words", [paragraph("hi")]);
  await openPages([page, other]);
  const slot = $(".canvas-page");
  expect(slot.dataset.block).toBe(page.blocks[0]!.id);
  const load = lastOf("load");
  expect(load).toMatchObject({ name: "Whiteboard", closable: false });
  slot.getBoundingClientRect = () => rect(500, 400);
  document.body.dispatchEvent(new Event("scroll"));
  await until(() => !frame().hidden);
  expect(frame().classList.contains("canvas-frame--over")).toBe(false);

  const loads = sent.filter((m) => m.type === "load").length;
  paint("doc");
  await settle();
  expect(sent.filter((m) => m.type === "load").length).toBe(loads);

  // Reveal at an element of the board in front: no overlay, the frame is asked to show it.
  const block = page.blocks[0] as CanvasBlock;
  const site = findBlock(state.doc, block.id)!;
  (site.block as CanvasBlock).scene = scene("Find me");
  const ref = { kind: "block" as const, note: activeNoteKey(), pageId: page.id, blockId: block.id, item: "t1" };
  expect(await reveal(ref)).toBe(true);
  await until(() => lastOf("reveal")?.id === "t1");
  expect(document.querySelector(".canvas-overlay")).toBeNull();

  // Off to another page: the slot goes, the frame hides.
  state.pageId = other.id;
  paint();
  await until(() => frame().hidden);
});

test("a shown canvas page rests: no frame is asked for until something moves, then one", async () => {
  const board = newCanvasPage("Resting");
  const words = newPage("Beside", [paragraph("hi")]);
  let slot!: HTMLElement;
  // Shown, painted and loaded: it comes to an end by itself.
  await framesAfter(async () => {
    await openPages([board, words]);
    slot = $(".canvas-page");
  });
  expect(await framesAfter(() => settle(5))).toBe(0);

  slot.getBoundingClientRect = () => rect(640, 480);
  const moved = await framesAfter(() => {
    window.dispatchEvent(new Event("resize"));
    document.body.dispatchEvent(new Event("scroll"));
    paint("chrome");
  });
  expect(moved).toBe(1);
  expect(frame().style.width).toBe("640px");
  // Its place gone: hidden with the paint that took it, and nothing listens any more.
  state.pageId = words.id;
  paint("doc");
  expect(frame().hidden).toBe(true);
  expect(await framesAfter(() => window.dispatchEvent(new Event("scroll")))).toBe(0);
});

test("reveal at a drawing's element on an ordinary page opens the drawing; a missing element is not revealed", async () => {
  const block = canvasBlock(scene("Deep"), "Map");
  await openPageWith([paragraph("before"), block], "Revealing");
  const ref = { kind: "block" as const, note: activeNoteKey(), pageId: state.pageId, blockId: block.id, item: "t1" };
  expect(await reveal(ref)).toBe(true);
  await until(() => document.querySelector(".canvas-overlay"));
  await until(() => lastOf("reveal")?.id === "t1");
  click($$(".canvas-overlay__bar button").find((x) => x.textContent === "Done")!);
  await until(() => !document.querySelector(".canvas-overlay"));
  sent.length = 0;
  await reveal({ ...ref, item: "missing" });
  await settle();
  expect(lastOf("reveal")).toBeUndefined();
  expect(document.querySelector(".canvas-overlay")).toBeNull();
});

test("a change that arrives after its note went to the back still lands in that note", async () => {
  const block = canvasBlock(scene("keep"), "Bg");
  await openPageWith([paragraph(), block], "Background");
  const note = activeNote();
  openCanvas(block.id);
  const load = lastOf("load");
  await file.new();
  await settle();
  expect(activeNote()).not.toBe(note);
  fromCanvas({ type: "change", key: load.key, scene: scene("from", "behind") });
  const site = findBlock(note.doc, block.id)!;
  expect((site.block as CanvasBlock).scene.elements.length).toBe(3);
  expect(note.dirty).toBe(true);
  tabs.select(note.id);
  await settle();
  for (const overlay of $$(".canvas-overlay")) overlay.remove();
});

test("a frame that never answers is given up on after 30 seconds", async () => {
  const block = canvasBlock(scene("slow"), "Slow");
  await openPageWith([paragraph(), block], "Slow page");
  openCanvas(block.id);
  replies = false;
  jest.useFakeTimers();
  try {
    let done = false;
    const waiting = flushCanvas().then(() => (done = true));
    jest.advanceTimersByTime(29_000);
    await Promise.resolve();
    expect(done).toBe(false);
    jest.advanceTimersByTime(1_001);
    await waiting;
    expect(done).toBe(true);
  } finally {
    jest.useRealTimers();
    replies = true;
  }
  click($$(".canvas-overlay__bar button").find((x) => x.textContent === "Done")!);
  await until(() => !document.querySelector(".canvas-overlay"));
});
