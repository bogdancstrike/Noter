/**
 * The studio canvas (canvas.ts), driven the way a person drives it:
 * mouse events on the drawn SVG, keys, the wheel, and the inline text
 * editor. Each test opens a fresh diagram and checks the drawing in
 * state.doc (and what the overlay draws).
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { $, boot, key, settle } from "../../test/app";
import {
  dblclick,
  down,
  pressTwiceRedrawn,
  dragOn,
  drawn,
  hitOf,
  hoverScene,
  live,
  move,
  openDiagram,
  pointAt,
  scene,
  up,
} from "../../test/helpers/studio";
import {
  endpointOn,
  entityMetrics,
  freeEndpoint,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
} from "../shared/diagram";
import { makeRack, makeRackItem, rackItemRect, rackMetrics } from "../shared/rack";
import type { DiagramElement, LinkElement, NodeElement, RackElement } from "../shared/types";
import {
  canvasPointAt,
  centreOnPoint,
  clientPointOf,
  elementOfEvent,
  fitToContent,
  pasteAnchor,
  setDropPreview,
  setZoom,
  startEditing,
  viewCentre,
  zoomBy,
  zoomToFit,
} from "./canvas";
import { selectOnly } from "./diagramops";
import { activeNote, state, undo } from "./state";

beforeAll(boot);
beforeEach(() => {
  state.dia.zoom = 1;
});

function byId<T extends DiagramElement = NodeElement>(id: string): T {
  return live().elements.find((element) => element.id === id) as T;
}

function inline(): HTMLTextAreaElement {
  return $("#inline") as HTMLTextAreaElement;
}

function overlay(): Element {
  return scene().querySelector("g.overlay")!;
}

/* ------------------------------------------------------------------ *
 * Painting
 * ------------------------------------------------------------------ */

test("paints the drawing at the zoom, with a grid when it is on", async () => {
  const node = makeNode({ x: 100, y: 100, label: "Alpha" });
  const d = await openDiagram(node);
  expect(scene().getAttribute("viewBox")).toBe("0 0 1000 800");
  expect(scene().getAttribute("width")).toBe("1000");
  expect(drawn(node.id).textContent).toContain("Alpha");
  expect(scene().innerHTML).not.toContain("url(#");

  d.canvas.showGrid = true;
  setZoom(2);
  expect(state.dia.zoom).toBe(2);
  expect(scene().getAttribute("width")).toBe("2000");
  expect(($("#canvas-stage") as HTMLElement).style.width).toBe("2000px");
  expect(scene().querySelectorAll(":scope > rect").length).toBe(2);
});

test("a picked box gets an outline, eight handles and four ports; a locked one a padlock and no handles", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const zone = makeZone({ x: 500, y: 100, locked: true });
  await openDiagram(node, zone);
  selectOnly(node.id);
  expect(overlay().querySelectorAll("[data-handle]").length).toBe(8);
  expect(overlay().querySelectorAll(`[data-port][data-node="${node.id}"]`).length).toBe(4);

  selectOnly(zone.id);
  expect(overlay().querySelectorAll("[data-handle]").length).toBe(0);
  expect(overlay().querySelector("g[transform] circle")).not.toBeNull(); // the padlock

  // Two picked: outlines only.
  state.dia.selection = new Set([node.id, zone.id]);
  selectOnly(null);
  state.dia.selection = new Set([node.id, zone.id]);
  setZoom(1);
  expect(overlay().querySelectorAll("[data-handle]").length).toBe(0);
  expect(overlay().querySelectorAll("rect[stroke-dasharray]").length).toBe(2);
});

test("a group shows one frame round its members", async () => {
  const a = makeNode({ x: 100, y: 100, group: "g1" });
  const b = makeNode({ x: 400, y: 300, group: "g1" });
  await openDiagram(a, b);
  selectOnly(a.id);
  expect([...state.dia.selection].sort()).toEqual([a.id, b.id].sort());
  const frame = overlay().querySelector('rect[stroke="#8b5cf6"]')!;
  expect(Number(frame.getAttribute("x"))).toBe(92);
  expect(Number(frame.getAttribute("width"))).toBe(400 + 180 - 100 + 16);
});

test("a picked link shows its ends, its midpoints and a ghost on each long leg", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 600, y: 100 });
  const link = makeLink(endpointOn(a.id), endpointOn(b.id));
  link.points = [{ x: 450, y: 400 }];
  await openDiagram(a, b, link);
  selectOnly(link.id);
  expect(overlay().querySelector('[data-endpoint="from"]')).not.toBeNull();
  expect(overlay().querySelector('[data-endpoint="to"]')).not.toBeNull();
  expect(overlay().querySelectorAll("[data-waypoint]").length).toBe(1);
  expect(overlay().querySelectorAll("[data-addpoint]").length).toBe(2);
});

test("setDropPreview outlines where a drop would land, and clears", async () => {
  await openDiagram();
  setDropPreview({ x: 10, y: 20, w: 30, h: 40 });
  const outline = () => overlay().querySelector('rect[fill-opacity="0.08"]');
  expect(outline()?.getAttribute("x")).toBe("10");
  // The same rect again changes nothing; null clears it.
  setDropPreview({ x: 10, y: 20, w: 30, h: 40 });
  expect(outline()).not.toBeNull();
  setDropPreview(null);
  expect(outline()).toBeNull();
});

/* ------------------------------------------------------------------ *
 * Coordinates
 * ------------------------------------------------------------------ */

test("client points convert to drawing points over the visible canvas only", async () => {
  const node = makeNode({ x: 100, y: 100 });
  await openDiagram(node);
  expect(canvasPointAt(50, 60)).toEqual({ x: 50, y: 60 });
  expect(canvasPointAt(5000, 60)).toBeNull();
  setZoom(2);
  expect(canvasPointAt(50, 60)).toEqual({ x: 25, y: 30 });
  expect(clientPointOf({ x: 10, y: 10 })).toEqual({ x: 20, y: 20 });
  // Reveal: the point is scrolled to the middle of the window.
  const scroller = $("#canvas-scroll");
  const scrolled: unknown[] = [];
  scroller.scrollBy = ((options: unknown) => void scrolled.push(options)) as never;
  centreOnPoint({ x: 400, y: 300 });
  expect(scrolled).toEqual([{ left: 300, top: 200 }]);
  // The middle of the window, clamped to the canvas.
  expect(viewCentre()).toEqual({ x: 250, y: 200 });
  setZoom(0.5);
  expect(viewCentre()).toEqual({ x: 1000, y: 800 });

  const event = new MouseEvent("click", { bubbles: true });
  hitOf(node.id).dispatchEvent(event);
  expect(elementOfEvent(event)?.id).toBe(node.id);
  const bare = new MouseEvent("click", { bubbles: true });
  scene().dispatchEvent(bare);
  expect(elementOfEvent(bare)).toBeNull();
});

test("the pointer's last spot is where a paste goes, snapped; leaving the canvas forgets it", async () => {
  await openDiagram();
  hoverScene(123, 87);
  expect(pasteAnchor()).toEqual({ x: 120, y: 90 });
  scene().dispatchEvent(new MouseEvent("mouseleave"));
  expect(pasteAnchor()).toBeNull();
});

test("hovering near a shape offers its connection dots, faintly", async () => {
  const node = makeNode({ x: 100, y: 100 });
  await openDiagram(node);
  hoverScene(90, 120); // just off its left edge
  const dots = overlay().querySelectorAll(`[data-port][data-node="${node.id}"]`);
  expect(dots.length).toBe(4);
  expect(dots[0]!.getAttribute("fill-opacity")).toBe("0.6");
  hoverScene(700, 700);
  expect(overlay().querySelectorAll("[data-port]").length).toBe(0);
  // The pan tool does not offer them.
  state.dia.tool = "pan";
  hoverScene(90, 120);
  expect(overlay().querySelectorAll("[data-port]").length).toBe(0);
  state.dia.tool = "select";
});

/* ------------------------------------------------------------------ *
 * Zoom and pan
 * ------------------------------------------------------------------ */

test("zoom steps, clamps, fits the window, and follows Ctrl + wheel", async () => {
  await openDiagram();
  zoomBy(1.1);
  expect(state.dia.zoom).toBe(1.1);
  setZoom(99);
  expect(state.dia.zoom).toBe(4);
  setZoom(0.01);
  expect(state.dia.zoom).toBe(0.2);
  zoomToFit();
  expect(state.dia.zoom).toBe(0.94);

  setZoom(1);
  const scroller = $("#canvas-scroll");
  const wheel = (init: WheelEventInit) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    // happy-dom's WheelEvent drops the modifier keys.
    Object.defineProperty(event, "ctrlKey", { value: !!init.ctrlKey });
    Object.defineProperty(event, "metaKey", { value: !!init.metaKey });
    scroller.dispatchEvent(event);
    return event;
  };
  wheel({ deltaY: -10 });
  expect(state.dia.zoom).toBe(1);
  wheel({ deltaY: -10, ctrlKey: true });
  expect(state.dia.zoom).toBe(1.1);
  wheel({ deltaY: 10, metaKey: true });
  expect(state.dia.zoom).toBe(1);
});

test("the hand tool, the middle button and Space-drag all pan", async () => {
  await openDiagram(makeNode({ x: 100, y: 100 }));
  const scroller = $("#canvas-scroll");
  let left = 0;
  let top = 0;
  Object.defineProperty(scroller, "scrollLeft", { configurable: true, get: () => left, set: (v) => (left = v) });
  Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v) => (top = v) });

  state.dia.tool = "pan";
  dragOn(scene(), [300, 300], [250, 280]);
  expect([left, top]).toEqual([50, 20]);
  state.dia.tool = "select";

  left = top = 0;
  down(hitOf(live().elements[0]!.id), 300, 300, { button: 1 });
  move(310, 290);
  up(310, 290);
  expect([left, top]).toEqual([-10, 10]);
  expect((live().elements[0] as NodeElement).x).toBe(100); // the node under it did not move

  left = top = 0;
  key(" ", { code: "Space" }, document.body);
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " " }));
  dragOn(scene(), [300, 300], [200, 300]);
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " " }));
  expect(left).toBe(100);
  // Space released: a press on the page is a marquee again.
  left = 0;
  dragOn(scene(), [300, 300], [200, 300]);
  expect(left).toBe(0);
});

test("a right-button press does nothing on the canvas", async () => {
  const node = makeNode({ x: 100, y: 100 });
  await openDiagram(node);
  down(hitOf(node.id), 150, 150, { button: 2 });
  move(300, 300);
  up(300, 300);
  expect(byId(node.id).x).toBe(100);
  expect(state.dia.selection.size).toBe(0);
});

/* ------------------------------------------------------------------ *
 * Selecting and moving
 * ------------------------------------------------------------------ */

test("dragging a box moves it on the grid, in one undo step; a plain click moves nothing", async () => {
  const node = makeNode({ x: 100, y: 100 });
  await openDiagram(node);
  const steps = activeNote().past.length;

  dragOn(hitOf(node.id), [150, 150]);
  expect(state.dia.selection.has(node.id)).toBe(true);
  expect(activeNote().past.length).toBe(steps);

  dragOn(hitOf(node.id), [150, 150], [190, 170], [213, 184]);
  expect(byId(node.id).x).toBe(160);
  expect(byId(node.id).y).toBe(130);
  expect(activeNote().past.length).toBe(steps + 1);
  undo();
  expect(byId(node.id).x).toBe(100);
});

test("Alt drags off the grid; a locked box stays put", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const locked = makeNode({ x: 600, y: 500, locked: true });
  await openDiagram(node, locked);
  dragOn(hitOf(node.id), [150, 150]);
  down(hitOf(node.id), 150, 150, { alt: true });
  move(163, 157);
  up(163, 157);
  expect(byId(node.id).x).toBe(113);
  expect(byId(node.id).y).toBe(107);

  // Alt pressed mid-drag frees it too.
  down(hitOf(node.id), 150, 150);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
  move(151, 151);
  up(151, 151);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
  expect(byId(node.id).x).toBe(114);

  dragOn(hitOf(locked.id), [650, 550], [700, 600]);
  expect(byId(locked.id).x).toBe(600);
  expect(state.dia.selection.has(locked.id)).toBe(true);
});

test("a drag lines up with the boxes around it and shows the guide while it does", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const other = makeNode({ x: 500, y: 303 });
  await openDiagram(node, other);
  down(hitOf(node.id), 150, 150);
  move(150, 350); // top-left would land at y 300: three off the other box
  expect(byId(node.id).y).toBe(303);
  expect(overlay().querySelector('line[stroke="#f43f5e"]')).not.toBeNull();
  up(150, 350);
  expect(overlay().querySelector('line[stroke="#f43f5e"]')).toBeNull();
});

test("Shift-click adds to and takes from the selection, and the lot moves together", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 400, y: 100 });
  const tied = makeLink(endpointOn(a.id), endpointOn(b.id));
  tied.points = [{ x: 340, y: 300 }];
  const loose = makeLink(freeEndpoint(100, 500), freeEndpoint(300, 500));
  loose.points = [{ x: 200, y: 600 }];
  const half = makeLink(endpointOn(a.id), freeEndpoint(200, 700));
  await openDiagram(a, b, tied, loose, half);
  dragOn(hitOf(a.id), [150, 150]);
  down(hitOf(b.id), 450, 150, { shift: true });
  up(450, 150);
  state.dia.selection.add(loose.id);
  state.dia.selection.add(half.id);
  expect(state.dia.selection.size).toBe(4);

  dragOn(hitOf(a.id), [150, 150], [170, 160]);
  expect(byId(a.id).x).toBe(120);
  expect(byId(b.id).x).toBe(420);
  expect(byId<LinkElement>(tied.id).points[0]).toEqual({ x: 360, y: 310 });
  expect(byId<LinkElement>(loose.id).from).toMatchObject({ x: 120, y: 510 });
  expect(byId<LinkElement>(loose.id).to).toMatchObject({ x: 320, y: 510 });
  expect(byId<LinkElement>(loose.id).points[0]).toEqual({ x: 220, y: 610 });
  expect(byId<LinkElement>(half.id).to).toMatchObject({ x: 220, y: 710 });

  down(hitOf(b.id), 450, 150, { shift: true });
  up(450, 150);
  expect(state.dia.selection.has(b.id)).toBe(false);
});

test("a marquee picks what lies wholly inside it, but not links tied to a shape", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 400, y: 100 });
  const far = makeNode({ x: 700, y: 500 });
  const tied = makeLink(endpointOn(a.id), endpointOn(b.id));
  const free = makeLink(freeEndpoint(120, 300), freeEndpoint(400, 300));
  await openDiagram(a, b, far, tied, free);
  down(scene(), 50, 50);
  move(300, 200);
  expect(overlay().querySelector('rect[fill-opacity="0.08"]')).not.toBeNull();
  move(650, 400);
  up(650, 400);
  expect([...state.dia.selection].sort()).toEqual([a.id, b.id, free.id].sort());

  // A Shift marquee adds; a tiny one picks nothing new.
  down(scene(), 690, 490, { shift: true });
  move(950, 650);
  up(950, 650);
  expect(state.dia.selection.has(far.id)).toBe(true);
  expect(state.dia.selection.size).toBe(4);
  dragOn(scene(), [800, 50], [801, 51]);
  expect(state.dia.selection.size).toBe(0);
});

/* ------------------------------------------------------------------ *
 * Resizing
 * ------------------------------------------------------------------ */

test("each handle resizes from its own side, on the grid, never under the minimum", async () => {
  const node = makeNode({ x: 200, y: 200, w: 200, h: 100 });
  await openDiagram(node);
  const cases: [string, number, number, Partial<NodeElement>][] = [
    ["e", 32, 0, { x: 200, w: 230 }],
    ["s", 0, 28, { y: 200, h: 130 }],
    ["w", -41, 0, { x: 160, w: 240 }],
    ["n", 0, -19, { y: 180, h: 120 }],
    ["se", 50, 50, { w: 250, h: 150 }],
    ["nw", 500, 500, { x: 380, y: 280, w: 24, h: 24 }],
    ["ne", -500, -10, { y: 190, w: 24, h: 110 }],
    ["sw", 10, -500, { x: 210, w: 190, h: 24 }],
  ];
  for (const [handle, dx, dy, want] of cases) {
    Object.assign(byId(node.id), { x: 200, y: 200, w: 200, h: 100 });
    selectOnly(node.id);
    const mark = overlay().querySelector(`[data-handle="${handle}"]`)!;
    const at = { x: Number(mark.getAttribute("x")) + 3, y: Number(mark.getAttribute("y")) + 3 };
    down(mark, at.x, at.y);
    move(at.x + dx, at.y + dy);
    up(at.x + dx, at.y + dy);
    expect({ handle, ...byId(node.id) }).toMatchObject({ handle, ...want });
  }
});

test("Alt resizes freely; a caption and an entity refit as they resize", async () => {
  const node = makeNode({ x: 200, y: 200, w: 200, h: 100 });
  const caption = makeCaption({ x: 500, y: 500, w: 340, text: "word ".repeat(40) });
  const entity = makeEntity({ x: 100, y: 500, name: "T", fields: [makeField({ name: "id" })] });
  await openDiagram(node, caption, entity);
  for (const handle of ["se", "nw"]) {
    Object.assign(byId(node.id), { x: 200, y: 200, w: 200, h: 100 });
    selectOnly(node.id);
    const mark = overlay().querySelector(`[data-handle="${handle}"]`)!;
    down(mark, 300, 300, { alt: true });
    move(303, 307);
    up(303, 307);
  }
  expect(byId(node.id)).toMatchObject({ x: 203, y: 207, w: 197, h: 93 });

  const tall = caption.h;
  for (const [id, alt] of [
    [caption.id, false],
    [caption.id, true],
    [entity.id, false],
    [entity.id, true],
  ] as const) {
    selectOnly(id);
    const mark = overlay().querySelector('[data-handle="e"]')!;
    down(mark, 0, 0, { alt });
    move(-100, 0);
    up(-100, 0);
  }
  expect(byId(caption.id).w).toBe(140);
  expect(byId(caption.id).h).toBeGreaterThan(tall);
  expect(byId(entity.id).h).toBe(entity.h);
});

test("a resized edge snaps onto a neighbour's edge and shows the guide", async () => {
  const node = makeNode({ x: 100, y: 100, w: 200, h: 100 });
  const other = makeNode({ x: 403, y: 403, w: 100, h: 95 });
  const caption = makeCaption({ x: 600, y: 100, text: "T" });
  await openDiagram(node, other, caption);
  for (const [handle, dx, dy, want] of [
    ["se", 100, 200, { w: 303, h: 303 }],
    ["nw", 400, 100, { x: 403, y: 403, w: 97, h: 197 }],
  ] as const) {
    Object.assign(byId(node.id), { x: 100, y: 100, w: 200, h: 100 });
    if (handle === "nw") Object.assign(byId(node.id), { x: 0, y: 300, w: 500, h: 300 });
    selectOnly(node.id);
    down(overlay().querySelector(`[data-handle="${handle}"]`)!, 0, 0);
    move(dx, dy);
    expect(overlay().querySelectorAll('line[stroke="#f43f5e"]').length).toBeGreaterThan(0);
    up(dx, dy);
    expect(byId(node.id)).toMatchObject(want);
  }
  // A caption snapping refits; the n edge of a box snaps too.
  Object.assign(byId(caption.id), { x: 600, y: 100 });
  selectOnly(caption.id);
  down(overlay().querySelector('[data-handle="s"]')!, 0, 0);
  move(0, 400);
  up(0, 400);
  expect(byId(caption.id).y).toBe(100);
});

/* ------------------------------------------------------------------ *
 * Placing tools
 * ------------------------------------------------------------------ */

test("each placing tool drops its element where clicked, names it on the spot, and goes back to Select", async () => {
  await openDiagram();
  const kinds: [typeof state.dia.tool, string, string][] = [
    ["node", "node", "Node"],
    ["text", "text", "Text"],
    ["zone", "zone", ""],
    ["entity", "entity", "Entity"],
  ];
  for (const [tool, kind, value] of kinds) {
    state.dia.tool = tool;
    down(scene(), 403, 298);
    const added = live().elements.at(-1)!;
    expect(added.kind).toBe(kind as DiagramElement["kind"]);
    expect(added).toMatchObject({ x: 400, y: 300 });
    expect(state.dia.tool).toBe("select");
    expect(state.dia.editing).toBe(added.id);
    expect(inline().hidden).toBe(false);
    if (value) expect(inline().value).toBe(value);
    expect(inline().style.left).toBe("400px");
    key("Escape", {}, inline());
    expect(state.dia.editing).toBeNull();
  }
  state.dia.tool = "rack";
  down(scene(), 100, 100);
  expect(live().elements.at(-1)!.kind).toBe("rack");
  expect(state.dia.editing).toBeNull();
});

test("double-clicking the empty page adds a box and names it; not with another tool armed", async () => {
  await openDiagram();
  dblclick(scene(), 300, 300);
  expect(live().elements.length).toBe(1);
  expect(state.dia.editing).toBe(live().elements[0]!.id);
  key("Escape", {}, inline());
  state.dia.tool = "link";
  dblclick(scene(), 600, 600);
  expect(live().elements.length).toBe(1);
  state.dia.tool = "select";
});

test("a double-click whose first press redrew the scene (WebKit sends no dblclick then) still adds one box", async () => {
  await openDiagram();
  pressTwiceRedrawn(scene(), 300, 300);
  await new Promise((done) => setTimeout(done, 5));
  expect(live().elements.length).toBe(1);
  expect(state.dia.editing).toBe(live().elements[0]!.id);
  key("Escape", {}, inline());
  // With the dblclick as well, still one box, not two.
  pressTwiceRedrawn(scene(), 600, 300);
  dblclick(scene(), 600, 300);
  await new Promise((done) => setTimeout(done, 5));
  expect(live().elements.length).toBe(2);
  key("Escape", {}, inline());
});

/* ------------------------------------------------------------------ *
 * Inline text
 * ------------------------------------------------------------------ */

test("double-click edits a box's heading, Shift its body; blur keeps, Escape drops, Ctrl Enter keeps", async () => {
  const node = makeNode({ x: 100, y: 100, label: "Old", text: "Body" });
  await openDiagram(node);
  dblclick(hitOf(node.id), 150, 150);
  expect(state.dia.selection.has(node.id)).toBe(true);
  expect(inline().value).toBe("Old");
  inline().value = "New";
  inline().dispatchEvent(new Event("blur"));
  expect(byId<NodeElement>(node.id).label).toBe("New");
  expect(inline().hidden).toBe(true);

  dblclick(hitOf(node.id), 150, 150, { shift: true });
  expect(inline().value).toBe("Body");
  inline().value = "Changed";
  key("Escape", {}, inline());
  expect(byId<NodeElement>(node.id).text).toBe("Body");

  dblclick(hitOf(node.id), 150, 150, { shift: true });
  inline().value = "Kept";
  key("a", {}, inline()); // an ordinary key stays in the editor
  expect(state.dia.editing).toBe(node.id);
  key("Enter", { ctrl: true }, inline());
  expect(byId<NodeElement>(node.id).text).toBe("Kept");

  // A press on the canvas while typing keeps what was typed.
  startEditing(node.id);
  inline().value = "Pressed";
  down(scene(), 800, 700);
  up(800, 700);
  expect(byId<NodeElement>(node.id).label).toBe("Pressed");
});

test("the editor follows the zoom and the element's text alignment; repaints keep it placed", async () => {
  const node = makeNode({ x: 100, y: 50, w: 200, h: 80, align: "left", fontSize: 14 });
  await openDiagram(node);
  setZoom(2);
  startEditing(node.id);
  const style = inline().style;
  expect([style.left, style.top, style.width, style.height, style.fontSize, style.textAlign]).toEqual([
    "200px",
    "100px",
    "400px",
    "160px",
    "28px",
    "left",
  ]);
  setZoom(1);
  expect(style.left).toBe("100px");
  key("Escape", {}, inline());
});

test("zones, captions and entities edit their one field; an entity keeps its first line", async () => {
  const zone = makeZone({ x: 100, y: 100, label: "Z" });
  const caption = makeCaption({ x: 500, y: 100, text: "C" });
  const entity = makeEntity({ x: 100, y: 400, name: "E", fields: [makeField({ name: "id" })] });
  await openDiagram(zone, caption, entity);
  for (const [id, typed] of [
    [zone.id, "Zone two"],
    [caption.id, "Line one\nLine two"],
    [entity.id, "Users\nignored"],
  ] as const) {
    startEditing(id);
    inline().value = typed;
    key("Enter", { meta: true }, inline());
  }
  expect(byId(zone.id)).toMatchObject({ label: "Zone two" });
  expect(byId(caption.id)).toMatchObject({ text: "Line one\nLine two" });
  expect(byId(entity.id)).toMatchObject({ name: "Users" });
  startEditing(entity.id);
  expect(inline().style.height).toBe(`${entityMetrics(byId(entity.id) as never).header}px`);
  key("Escape", {}, inline());
});

test("links and legends have no in-place editor", async () => {
  const link = makeLink(freeEndpoint(10, 10), freeEndpoint(300, 300));
  const legend = makeLegend({ x: 500, y: 500 });
  await openDiagram(link, legend);
  startEditing(link.id);
  startEditing(legend.id);
  startEditing("nope");
  expect(state.dia.editing).toBeNull();
  expect(inline().hidden).toBe(true);
});

test("a rack's title and its devices' names are typed where they are written", async () => {
  const server = makeRackItem({ kind: "server", label: "Web", unit: 10, size: 2 });
  const rack = makeRack({ x: 100, y: 100, title: "Row A", items: [server] });
  await openDiagram(rack);
  const cabinet = rackMetrics(rack).cabinet;
  const device = rackItemRect(rack, server);

  // Double-click on the device itself.
  const deviceEl = drawn(rack.id).querySelector(`[data-rack-item="${server.id}"]`)!;
  dblclick(deviceEl.querySelector("rect") ?? deviceEl, device.x + 5, device.y + 5);
  expect(inline().value).toBe("Web");
  expect(inline().style.left).toBe(`${cabinet.x + cabinet.w + 6}px`);
  inline().value = "  Web two  ";
  key("Enter", { ctrl: true }, inline());
  expect(byId<RackElement>(rack.id).items[0]!.label).toBe("Web two");

  // Double-click level with it in the names column.
  dblclick(hitOf(rack.id), cabinet.x + cabinet.w + 20, device.y + 4);
  expect(inline().value).toBe("Web two");
  key("Escape", {}, inline());

  // Anywhere else on the cabinet: the title.
  dblclick(hitOf(rack.id), cabinet.x + 5, cabinet.y + 5);
  expect(inline().value).toBe("Row A");
  expect(inline().style.textAlign).toBe("center");
  inline().value = "Row B\nmore";
  key("Enter", { ctrl: true }, inline());
  expect(byId<RackElement>(rack.id).title).toBe("Row B");

  // Names on the left, and none at all.
  byId<RackElement>(rack.id).labelSide = "left";
  startEditing(rack.id, "label", server.id);
  expect(inline().style.left).toBe(`${rack.x}px`);
  expect(inline().style.textAlign).toBe("right");
  key("Escape", {}, inline());
  byId<RackElement>(rack.id).labelSide = "none" as never;
  startEditing(rack.id, "label", server.id);
  expect(inline().style.textAlign).toBe("left");
  key("Escape", {}, inline());
  byId<RackElement>(rack.id).title = "";
  startEditing(rack.id);
  expect(inline().value).toBe("");
  key("Escape", {}, inline());
});

test("fitToContent grows a box to its words and refits captions and entities", () => {
  const node = makeNode({ w: 100, h: 20, label: "A heading long enough to wrap", text: "and a body" });
  fitToContent(node);
  expect(node.h).toBeGreaterThan(48);
  const empty = makeNode({ label: " ", text: "", h: 10 });
  fitToContent(empty);
  expect(empty.h).toBe(48);
  const iconic = makeNode({ label: "x", icon: "lucide:server", iconPlacement: "top", iconSize: 40 });
  fitToContent(iconic);
  expect(iconic.h).toBeGreaterThan(48 + 20);
  const caption = makeCaption({ text: "one\ntwo\nthree", h: 1 });
  fitToContent(caption);
  expect(caption.h).toBeGreaterThan(1);
  const entity = makeEntity({ fields: [makeField(), makeField(), makeField()], h: 1 });
  fitToContent(entity);
  expect(entity.h).toBeGreaterThan(1);
  const zone = makeZone({ h: 5 });
  fitToContent(zone);
  expect(zone.h).toBe(5);
});

/* ------------------------------------------------------------------ *
 * Links
 * ------------------------------------------------------------------ */

test("dragging from a port to another shape links the two; back onto itself does not", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  await openDiagram(a, b);
  selectOnly(a.id);
  const port = overlay().querySelector(`[data-port="right"][data-node="${a.id}"]`)!;
  down(port, 294, 145);
  pointAt.el = hitOf(b.id);
  move(590, 145);
  // The rubber band, the target's outline, and nothing yet in the drawing.
  expect(overlay().querySelector('rect[stroke="#22c55e"]')).not.toBeNull();
  up(590, 145);
  const link = live().elements.find((element) => element.kind === "link") as LinkElement;
  expect(link.from).toMatchObject({ nodeId: a.id, port: "right" });
  expect(link.to).toMatchObject({ nodeId: b.id, port: "auto", anchor: null });
  expect(state.dia.selection.has(link.id)).toBe(true);

  selectOnly(a.id);
  down(overlay().querySelector(`[data-port="top"][data-node="${a.id}"]`)!, 190, 86);
  pointAt.el = hitOf(a.id);
  move(190, 140);
  up(190, 140);
  expect(live().elements.filter((element) => element.kind === "link").length).toBe(1);
});

test("dropping near an edge pins the end there; on an entity's row, to the row; Alt means the whole box", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100, w: 200, h: 100 });
  const entity = makeEntity({
    x: 100,
    y: 400,
    name: "Users",
    fields: [makeField({ name: "id" }), makeField({ name: "email" })],
  });
  await openDiagram(a, b, entity);
  const links = () => live().elements.filter((element): element is LinkElement => element.kind === "link");
  const fromA = (x: number, y: number, over: string, mods = {}) => {
    selectOnly(a.id);
    down(overlay().querySelector(`[data-port="right"][data-node="${a.id}"]`)!, 294, 145);
    pointAt.el = hitOf(over);
    move(x, y);
    up(x, y, mods);
  };

  fromA(503, 150, b.id); // just inside b's left edge
  expect(links().at(-1)!.to.anchor).not.toBeNull();
  fromA(503, 150, b.id, { alt: true });
  expect(links().at(-1)!.to.anchor).toBeNull();

  const { header, row } = entityMetrics(entity);
  fromA(120, 400 + header + row * 1.5, entity.id);
  expect(links().at(-1)!.to).toMatchObject({ nodeId: entity.id, field: entity.fields[1]!.id, port: "left" });
  fromA(entity.x + entity.w - 5, 400 + header + row * 0.5, entity.id);
  expect(links().at(-1)!.to).toMatchObject({ field: entity.fields[0]!.id, port: "right" });
  fromA(120, 402, entity.id); // the header: the whole table
  expect(links().at(-1)!.to).toMatchObject({ nodeId: entity.id, field: null });

  // While over a row, the row lights up; over an edge, the spot does.
  selectOnly(a.id);
  down(overlay().querySelector(`[data-port="right"][data-node="${a.id}"]`)!, 294, 145);
  pointAt.el = hitOf(entity.id);
  move(120, 400 + header + row * 0.5);
  expect(overlay().querySelector('rect[fill="#22c55e"]')).not.toBeNull();
  pointAt.el = hitOf(b.id);
  move(503, 150);
  expect(overlay().querySelector('circle[fill="#22c55e"]')).not.toBeNull();
  pointAt.el = null;
  up(800, 700);
  expect(links().at(-1)!.to).toMatchObject({ nodeId: null, x: 800, y: 700 });
});

test("the link tool draws from a shape or from thin air; a flick is not a line", async () => {
  const a = makeNode({ x: 100, y: 100 });
  await openDiagram(a);
  const links = () => live().elements.filter((element): element is LinkElement => element.kind === "link");
  state.dia.tool = "link";
  dragOn(scene(), [400, 400], [600, 401]);
  expect(links().length).toBe(1);
  expect(links()[0]!.from).toMatchObject({ nodeId: null, x: 400, y: 400 });
  expect(links()[0]!.to).toMatchObject({ nodeId: null, x: 600, y: 400 });

  state.dia.tool = "link";
  dragOn(scene(), [400, 400], [403, 402]);
  expect(links().length).toBe(1);

  state.dia.tool = "link";
  down(hitOf(a.id), 150, 150);
  up(700, 700);
  expect(links().length).toBe(2);
  expect(links()[1]!.from.nodeId).toBe(a.id);
  state.dia.tool = "select";
});

test("an end dragged onto another shape moves there; a cable takes a port on the new device", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  const c = makeNode({ x: 500, y: 400 });
  const link = makeLink(endpointOn(a.id), endpointOn(b.id));
  link.cable = "straight";
  link.toPort = "old";
  await openDiagram(a, b, c, link);
  selectOnly(link.id);
  down(overlay().querySelector('[data-endpoint="to"]')!, 500, 145);
  pointAt.el = hitOf(c.id);
  move(590, 445);
  expect(overlay().querySelector('rect[stroke="#22c55e"]')).not.toBeNull();
  up(590, 445);
  expect(byId<LinkElement>(link.id).to.nodeId).toBe(c.id);
  expect(byId<LinkElement>(link.id).toPort).not.toBe("old");
  expect(byId<LinkElement>(link.id).toPort).not.toBe("");

  selectOnly(link.id);
  down(overlay().querySelector('[data-endpoint="from"]')!, 280, 145);
  pointAt.el = null;
  move(50, 600);
  up(50, 600);
  expect(byId<LinkElement>(link.id).from).toMatchObject({ nodeId: null, x: 50, y: 600 });
  expect(byId<LinkElement>(link.id).fromPort).toBe("");

  // A plain line keeps its port fields alone.
  byId<LinkElement>(link.id).cable = null;
  selectOnly(link.id);
  down(overlay().querySelector('[data-endpoint="from"]')!, 50, 600);
  pointAt.el = hitOf(a.id);
  up(150, 150);
  expect(byId<LinkElement>(link.id).from.nodeId).toBe(a.id);
});

test("midpoints drag about, Alt-click takes one out, and a ghost adds one", async () => {
  const link = makeLink(freeEndpoint(100, 100), freeEndpoint(700, 100));
  link.points = [{ x: 400, y: 300 }];
  await openDiagram(link);
  selectOnly(link.id);
  down(overlay().querySelector('[data-waypoint="0"]')!, 400, 300);
  move(452, 337);
  up(452, 337);
  expect(byId<LinkElement>(link.id).points).toEqual([{ x: 450, y: 340 }]);

  // Alt pressed mid-drag: off the grid.
  selectOnly(link.id);
  down(overlay().querySelector('[data-waypoint="0"]')!, 450, 340);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
  move(461, 333);
  up(461, 333);
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" }));
  expect(byId<LinkElement>(link.id).points).toEqual([{ x: 461, y: 333 }]);

  selectOnly(link.id);
  down(overlay().querySelector('[data-addpoint="1"]')!, 580, 217);
  expect(byId<LinkElement>(link.id).points.length).toBe(2);
  move(600, 250);
  up(600, 250);
  expect(byId<LinkElement>(link.id).points[1]).toEqual({ x: 600, y: 250 });

  selectOnly(link.id);
  down(overlay().querySelector('[data-waypoint="0"]')!, 461, 333, { alt: true });
  up(461, 333);
  expect(byId<LinkElement>(link.id).points).toEqual([{ x: 600, y: 250 }]);
});

test("a click on a link's end, a midpoint or a resize handle changes nothing and takes no undo step", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  const link = makeLink(endpointOn(a.id), endpointOn(b.id));
  link.points = [{ x: 403, y: 303 }];
  await openDiagram(a, b, link);
  const before = JSON.stringify(live().elements);
  const press = (el: Element, x: number, y: number) => {
    pointAt.el = el; // the browser's: the dot is on top
    down(el, x, y);
    move(x + 1, y + 1);
    up(x + 1, y + 1);
  };
  selectOnly(link.id);
  press(overlay().querySelector('[data-endpoint="to"]')!, 500, 145);
  press(overlay().querySelector('[data-endpoint="from"]')!, 280, 145);
  press(overlay().querySelector('[data-waypoint="0"]')!, 403, 303);
  selectOnly(a.id);
  press(overlay().querySelector('[data-handle="se"]')!, 280, 190);
  expect(JSON.stringify(live().elements)).toBe(before);
  expect(activeNote().past).toHaveLength(0);
});

/* ------------------------------------------------------------------ *
 * Racks
 * ------------------------------------------------------------------ */

test("a device in a picked rack slides to a free slot, swaps with one its size, and moves into another rack", async () => {
  const patch = makeRackItem({ kind: "patch", label: "P", unit: 24, size: 1 });
  const sw = makeRackItem({ kind: "switch", label: "S", unit: 23, size: 1 });
  const big = makeRackItem({ kind: "server", label: "B", unit: 1, size: 4 });
  const rack = makeRack({ x: 100, y: 50, items: [patch, sw, big] });
  const other = makeRack({ x: 600, y: 50, units: 2, items: [] });
  await openDiagram(rack, other);
  const device = (id: string) => drawn(rack.id).querySelector(`[data-rack-item="${id}"]`)!;
  const unitY = (r: RackElement, unit: number) => rackItemRect(r, makeRackItem({ unit, size: 1 })).y + 3;
  const steps = activeNote().past.length;

  // A press that does not move changes nothing.
  selectOnly(rack.id);
  down(device(patch.id), 200, unitY(rack, 24));
  up(200, unitY(rack, 24));
  expect(activeNote().past.length).toBe(steps);

  selectOnly(rack.id);
  down(device(patch.id), 200, unitY(rack, 24));
  move(200, unitY(rack, 12));
  up(200, unitY(rack, 12));
  expect(byId<RackElement>(rack.id).items.find((item) => item.id === patch.id)!.unit).toBe(12);

  selectOnly(rack.id);
  down(device(patch.id), 200, unitY(rack, 12));
  move(200, unitY(rack, 23));
  up(200, unitY(rack, 23));
  const items = byId<RackElement>(rack.id).items;
  expect(items.find((item) => item.id === patch.id)!.unit).toBe(23);
  expect(items.find((item) => item.id === sw.id)!.unit).toBe(12);

  // Too tall for the other rack: stays.
  selectOnly(rack.id);
  down(device(big.id), 200, unitY(rack, 4));
  pointAt.el = hitOf(other.id);
  move(700, unitY(other, 1));
  up(700, unitY(other, 1));
  expect(byId<RackElement>(rack.id).items.length).toBe(3);

  selectOnly(rack.id);
  down(device(sw.id), 200, unitY(rack, 12));
  pointAt.el = hitOf(other.id);
  move(700, unitY(other, 2));
  up(700, unitY(other, 2));
  expect(byId<RackElement>(rack.id).items.map((item) => item.id)).not.toContain(sw.id);
  expect(byId<RackElement>(other.id).items[0]!.id).toBe(sw.id);
  expect([...state.dia.selection]).toEqual([other.id]);

  // A rack that is not the only thing picked moves as a whole instead.
  pointAt.el = null;
  state.dia.selection = new Set([rack.id, other.id]);
  down(device(patch.id), 200, unitY(rack, 23));
  move(230, unitY(rack, 23));
  up(230, unitY(rack, 23));
  expect(byId(rack.id).x).toBe(130);
});
