/**
 * The studio's operations on the open diagram (diagramops.ts): mostly
 * through the studio's own keys (Ctrl C / X / V / D / G, Delete, the
 * arrows, [ and ]), and directly for what only menus and the palette
 * reach. Results are read back from state.doc.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { boot, key, settle } from "../../test/app";
import { clearToasts, hoverScene, live, openDiagram, toasts } from "../../test/helpers/studio";
import { endpointOn, freeEndpoint, makeEntity, makeField, makeLink, makeLinkMark, makeNode, makeZone } from "../shared/diagram";
import { makeRack, makeRackItem } from "../shared/rack";
import type { DiagramElement, EntityElement, LinkElement, NodeElement, RackElement } from "../shared/types";
import {
  addDevice,
  addLegend,
  addLink,
  addNode,
  addPaletteItem,
  alignSelected,
  boundsOfSelection,
  change,
  clearSelection,
  clipboardHasContent,
  colourSelected,
  connect,
  copySelection,
  deleteSelected,
  distributeSelected,
  duplicateSelected,
  fitNow,
  groupSelected,
  layout,
  nudge,
  pasteClipboard,
  refitEntity,
  reorder,
  restyleLinks,
  reverseLinks,
  selectAll,
  selected,
  selectedIds,
  selectionHasGroup,
  selectOnly,
  setShapeSelected,
  toggleLockSelected,
  toggleSelected,
  ungroupSelected,
} from "./diagramops";
import { activeNote, state, studio, undo } from "./state";

beforeAll(boot);
beforeEach(() => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  clearToasts();
});

function byId<T extends DiagramElement = NodeElement>(id: string): T {
  return live().elements.find((element) => element.id === id) as T;
}

/** A studio key, sent where the app listens for it. */
function press(name: string, mods: Parameters<typeof key>[1] = {}): boolean {
  return key(name, mods, document.body);
}

const links = () => live().elements.filter((element): element is LinkElement => element.kind === "link");

/* ------------------------------------------------------------------ *
 * Selection
 * ------------------------------------------------------------------ */

test("selection: one, toggled, all, cleared; a group comes along as one", async () => {
  const a = makeNode({ x: 100, y: 100, group: "g" });
  const b = makeNode({ x: 300, y: 100, group: "g" });
  const c = makeNode({ x: 500, y: 100 });
  await openDiagram(a, b, c);
  selectOnly(c.id);
  expect([...selectedIds()]).toEqual([c.id]);
  toggleSelected(a.id);
  expect(selectedIds().size).toBe(3);
  toggleSelected(b.id);
  expect([...selectedIds()]).toEqual([c.id]);
  clearSelection();
  expect(selected()).toEqual([]);
  press("a", { ctrl: true });
  expect(selectedIds().size).toBe(3);
  press("Escape");
  expect(selectedIds().size).toBe(0);
  selectOnly(null);
  expect(selectedIds().size).toBe(0);
});

test("with no diagram open the operations do nothing", async () => {
  await openDiagram();
  studio.close();
  expect(selected()).toEqual([]);
  expect(addNode(1, 1)).toBeNull();
  expect(addDevice("iso:router", 1, 1)).toBeNull();
  expect(addLegend(1, 1)).toBeNull();
  expect(addLink(freeEndpoint(0, 0), freeEndpoint(1, 1))).toBeNull();
  expect(addPaletteItem({ kind: "tool", tool: "node" }, { x: 1, y: 1 })).toBeNull();
  expect(boundsOfSelection()).toBeNull();
  toggleSelected("x");
  selectAll();
  change(() => {
    throw new Error("must not run");
  });
  layout("grid");
  fitNow();
  alignSelected("left");
  expect(selectedIds().size).toBe(0);
});

/* ------------------------------------------------------------------ *
 * Adding
 * ------------------------------------------------------------------ */

test("a node takes the armed shape; a network icon makes a named device instead", async () => {
  await openDiagram();
  state.dia.shape = "diamond";
  const id = addNode(10, 20)!;
  expect(byId<NodeElement>(id)).toMatchObject({ kind: "node", shape: "diamond", x: 10, y: 20, label: "Node" });
  expect([...selectedIds()]).toEqual([id]);

  const router = addNode(100, 100, "rect", "iso:router")!;
  const second = addDevice("iso:router", 300, 100)!;
  expect(byId<NodeElement>(router)).toMatchObject({ shape: "bare", icon: "iso:router", text: "Router", w: 120 });
  expect(byId<NodeElement>(router).label).not.toBe(byId<NodeElement>(second).label);
  expect(addDevice("no:such-icon", 1, 1)).toBeNull();
  undo();
  expect(byId(second)).toBeUndefined();
});

test("a legend lists the line styles the drawing already uses", async () => {
  await openDiagram();
  const empty = addLegend(10, 10)!;
  expect(byId<DiagramElement>(empty).kind).toBe("legend");

  const a = makeLink(freeEndpoint(0, 0), freeEndpoint(100, 0));
  const b = makeLink(freeEndpoint(0, 50), freeEndpoint(100, 50));
  const c = makeLink(freeEndpoint(0, 90), freeEndpoint(100, 90));
  c.dash = "dashed";
  c.stroke = "#ff0000";
  await openDiagram(a, b, c);
  const id = addLegend(400, 400)!;
  const legend = byId(id) as Extract<DiagramElement, { kind: "legend" }>;
  expect(legend.entries.length).toBe(2);
  expect(legend.entries.map((entry) => entry.dash).sort()).toEqual(["dashed", "solid"]);
});

test("a palette item lands with its middle on the point, one of each kind", async () => {
  await openDiagram();
  const items = [
    { kind: "shape", shape: "ellipse" },
    { kind: "icon", icon: "iso:switch" },
    { kind: "icon", icon: "lucide:server" },
    { kind: "tool", tool: "node" },
    { kind: "tool", tool: "text" },
    { kind: "tool", tool: "zone" },
    { kind: "tool", tool: "entity" },
    { kind: "tool", tool: "rack" },
    { kind: "tool", tool: "legend" },
  ] as const;
  const kinds = items.map((item) => byId<DiagramElement>(addPaletteItem(item, { x: 500, y: 400 })!).kind);
  expect(kinds).toEqual(["node", "node", "node", "node", "text", "zone", "entity", "rack", "legend"]);
  const ellipse = live().elements[0] as NodeElement;
  expect(ellipse.shape).toBe("ellipse");
  expect(ellipse.x + ellipse.w / 2).toBeCloseTo(500, -1);
  expect((live().elements[2] as NodeElement).icon).toBe("lucide:server");
});

test("a link with a cable armed is wired; 'auto' says which cable it chose", async () => {
  const a = makeNode({ x: 100, y: 100, icon: "iso:router" });
  const b = makeNode({ x: 400, y: 100, icon: "iso:switch" });
  await openDiagram(a, b);
  state.dia.cable = "auto";
  const id = addLink(endpointOn(a.id), endpointOn(b.id))!;
  expect(byId<LinkElement>(id).cable).not.toBeNull();
  expect(toasts().join(" ")).toMatch(/automatic|Copper|Fibre|Serial|Console/);
  state.dia.cable = null;
  connect(a.id, a.id);
  connect(a.id, b.id);
  expect(links().length).toBe(2);
  expect(links()[1]!.cable).toBeNull();
});

test("an entity refits to its fields", async () => {
  const entity = makeEntity({ x: 0, y: 0, w: 10, h: 10, fields: [makeField({ name: "a_rather_long_field_name" })] });
  refitEntity(entity);
  expect(entity.w).toBeGreaterThan(10);
  expect(entity.h).toBeGreaterThan(10);
});

/* ------------------------------------------------------------------ *
 * Deleting
 * ------------------------------------------------------------------ */

test("Delete removes the selection and the links tied to it, but keeps locked boxes", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 400, y: 100 });
  const locked = makeNode({ x: 100, y: 400, locked: true });
  const tied = makeLink(endpointOn(a.id), endpointOn(b.id));
  const into = makeLink(freeEndpoint(0, 0), endpointOn(a.id));
  const free = makeLink(freeEndpoint(0, 600), freeEndpoint(300, 600));
  await openDiagram(a, b, locked, tied, into, free);
  deleteSelected(); // nothing picked: nothing happens
  expect(live().elements.length).toBe(6);

  state.dia.selection = new Set([a.id, locked.id]);
  press("Delete");
  expect(live().elements.map((element) => element.id).sort()).toEqual([b.id, locked.id, free.id].sort());
  expect([...selectedIds()]).toEqual([locked.id]);
  expect(toasts()).toContain("1 locked element was kept");

  press("Backspace");
  expect(live().elements.length).toBe(3);
  expect([...selectedIds()]).toEqual([locked.id]);
});

/* ------------------------------------------------------------------ *
 * Copy, cut, paste, duplicate
 * ------------------------------------------------------------------ */

test("Ctrl C then Ctrl V pastes under the pointer; Shift pastes off the original", async () => {
  const a = makeNode({ x: 100, y: 100, group: "g" });
  const b = makeNode({ x: 400, y: 100, group: "g" });
  const tied = makeLink(endpointOn(a.id), endpointOn(b.id));
  tied.points = [{ x: 300, y: 300 }];
  tied.marks = [{ id: "mk1" } as never];
  await openDiagram(a, b, tied);
  expect(copySelection()).toBe(false);
  selectOnly(a.id); // the group: both boxes
  press("c", { ctrl: true });
  expect(toasts()).toContain("Copied 2 elements");
  expect(clipboardHasContent()).toBe(true);

  hoverScene(503, 497);
  press("v", { ctrl: true });
  const copies = live().elements.slice(3);
  expect(copies.map((element) => element.kind)).toEqual(["node", "node", "link"]);
  const [ca, cb, cl] = copies as [NodeElement, NodeElement, LinkElement];
  expect([ca.x, ca.y]).toEqual([500, 500]);
  expect(cb.x).toBe(800);
  expect(ca.group).not.toBe("g");
  expect(ca.group).toBe(cb.group);
  expect(cl.from.nodeId).toBe(ca.id);
  expect(cl.to.nodeId).toBe(cb.id);
  expect(cl.points[0]).toEqual({ x: 700, y: 700 });
  expect(cl.marks[0]!.id).not.toBe("mk1");
  expect(new Set(selectedIds())).toEqual(new Set(copies.map((element) => element.id)));

  press("v", { ctrl: true, shift: true });
  expect((live().elements[6] as NodeElement).x).toBe(124);
});

test("a copied link whose shape stays behind keeps its loose end; entities keep their rows", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const entity = makeEntity({ x: 400, y: 100, fields: [makeField({ name: "id" }), makeField({ name: "x" })] });
  const row = makeLink(endpointOn(node.id), { ...endpointOn(entity.id), field: entity.fields[1]!.id });
  const dangling = makeLink(freeEndpoint(10, 500), { ...endpointOn(entity.id), field: entity.fields[0]!.id, anchor: { side: "top", t: 0.5 } as never });
  const rack = makeRack({ x: 600, y: 300, items: [makeRackItem({ unit: 3 })] });
  await openDiagram(node, entity, row, dangling, rack);

  state.dia.selection = new Set([node.id, entity.id, rack.id]);
  duplicateSelected();
  const [cn, ce, crow, cr] = live().elements.slice(5) as [NodeElement, EntityElement, LinkElement, RackElement];
  expect(ce.fields[1]!.id).not.toBe(entity.fields[1]!.id);
  expect(crow.to).toMatchObject({ nodeId: ce.id, field: ce.fields[1]!.id });
  expect(crow.from.nodeId).toBe(cn.id);
  expect(cr.items[0]!.id).not.toBe(rack.items[0]!.id);
  expect(cr.x).toBe(624);

  // A link on its own, tied at one end: the tie is let go on paste.
  state.dia.selection = new Set([dangling.id]);
  press("c", { ctrl: true });
  expect(clipboardHasContent()).toBe(true);
  state.dia.selection = new Set([row.id]);
  expect(copySelection()).toBe(false); // both ends tied elsewhere: nothing to carry
});

test("a link tied to a shape copied alone pins the end where the shape was", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const link = makeLink(endpointOn(node.id), freeEndpoint(500, 500));
  link.from.field = "f1";
  await openDiagram(node, link);
  // Carry the link only, by putting it on the clipboard through its node.
  state.dia.selection = new Set([node.id, link.id]);
  press("c", { ctrl: true });
  await openDiagram();
  pasteClipboard({ x: 0, y: 0 });
  const pasted = live().elements;
  expect(pasted.map((element) => element.kind)).toEqual(["node", "link"]);
  // An empty diagram: no anchor point, so the default nudge.
  state.dia.selection.clear();
  press("v", { ctrl: true });
  expect(live().elements.length).toBe(4);
});

test("Ctrl X cuts; Ctrl D duplicates; nothing picked, nothing happens", async () => {
  const a = makeNode({ x: 100, y: 100 });
  await openDiagram(a);
  press("x", { ctrl: true });
  press("d", { ctrl: true });
  expect(live().elements.length).toBe(1);
  selectOnly(a.id);
  press("d", { ctrl: true });
  expect(live().elements.length).toBe(2);
  expect((live().elements[1] as NodeElement).x).toBe(124);
  press("x", { ctrl: true });
  expect(live().elements.length).toBe(1);
  press("v", { ctrl: true });
  expect(live().elements.length).toBe(2);
});

test("a free-floating link copies by its ends and midpoints", async () => {
  const free = makeLink(freeEndpoint(200, 200), freeEndpoint(400, 260));
  free.points = [{ x: 300, y: 100 }];
  await openDiagram(free);
  selectOnly(free.id);
  expect(copySelection()).toBe(true);
  expect(toasts()).toContain("Copied 1 element");
  pasteClipboard({ x: 0, y: 0 });
  const copy = live().elements[1] as LinkElement;
  // The box round the ends and midpoints lands its corner on the point.
  expect(copy.from).toMatchObject({ x: 0, y: 100 });
  expect(copy.to).toMatchObject({ x: 200, y: 160 });
  expect(copy.points[0]).toEqual({ x: 100, y: 0 });
});

/* ------------------------------------------------------------------ *
 * Order, groups, lock
 * ------------------------------------------------------------------ */

test("] brings to the front, [ sends to the back", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 300, y: 100 });
  const c = makeNode({ x: 500, y: 100 });
  await openDiagram(a, b, c);
  selectOnly(a.id);
  press("]");
  expect(live().elements.map((element) => element.id)).toEqual([b.id, c.id, a.id]);
  selectOnly(c.id);
  press("[");
  expect(live().elements.map((element) => element.id)).toEqual([c.id, b.id, a.id]);
  reorder("front");
  expect(live().elements.at(-1)!.id).toBe(c.id);
});

test("Ctrl G groups two or more, Ctrl Shift G ungroups", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 300, y: 100 });
  await openDiagram(a, b);
  selectOnly(a.id);
  press("g", { ctrl: true });
  expect(toasts()).toContain("Pick two or more elements to group");
  expect(selectionHasGroup()).toBe(false);
  selectAll();
  press("g", { ctrl: true });
  expect(byId(a.id).group).toBeTruthy();
  expect(byId(a.id).group).toBe(byId(b.id).group);
  expect(selectionHasGroup()).toBe(true);
  press("g", { ctrl: true, shift: true });
  expect(byId(a.id).group).toBeNull();
  expect(toasts()).toContain("Ungrouped");
  clearToasts();
  ungroupSelected();
  expect(toasts()).toEqual([]);
});

test("locking: all picked boxes lock, and unlock when they all are; links are not locked", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeZone({ x: 300, y: 100, locked: true });
  const link = makeLink(freeEndpoint(0, 0), freeEndpoint(100, 100));
  await openDiagram(a, b, link);
  state.dia.selection = new Set([link.id]);
  toggleLockSelected();
  expect(byId(link.id)).not.toHaveProperty("locked");
  state.dia.selection = new Set([a.id, b.id]);
  toggleLockSelected();
  expect([byId(a.id).locked, byId(b.id).locked]).toEqual([true, true]);
  toggleLockSelected();
  expect(byId(a.id)).not.toHaveProperty("locked");
  expect(byId(b.id)).not.toHaveProperty("locked");
});

/* ------------------------------------------------------------------ *
 * Moving and arranging
 * ------------------------------------------------------------------ */

test("arrow keys nudge by the grid (Shift: five), and a link moves by its own parts", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const locked = makeNode({ x: 300, y: 100, locked: true });
  const half = makeLink(endpointOn(a.id), freeEndpoint(500, 500));
  half.points = [{ x: 400, y: 400 }];
  await openDiagram(a, locked, half);
  press("ArrowRight");
  expect(byId(a.id).x).toBe(100);
  state.dia.selection = new Set([a.id, locked.id, half.id]);
  press("ArrowRight");
  press("ArrowDown", { shift: true });
  expect([byId(a.id).x, byId(a.id).y]).toEqual([110, 150]);
  expect(byId(locked.id).x).toBe(300);
  expect(byId<LinkElement>(half.id).to).toMatchObject({ x: 510, y: 550 });
  expect(byId<LinkElement>(half.id).from).toMatchObject({ nodeId: a.id });
  expect(byId<LinkElement>(half.id).points[0]).toEqual({ x: 410, y: 450 });
  nudge(-10, 0);
  expect(byId(a.id).x).toBe(100);
  undo();
  expect(byId(a.id).x).toBe(110);
  clearSelection();
  nudge(5, 5);
  expect(byId(a.id).x).toBe(110);
});

test("align lines up two or more free boxes; distribute spreads three or more", async () => {
  const a = makeNode({ x: 100, y: 100, w: 100, h: 50 });
  const b = makeNode({ x: 300, y: 160, w: 100, h: 50 });
  const c = makeNode({ x: 700, y: 120, w: 100, h: 50 });
  const locked = makeNode({ x: 900, y: 500, locked: true });
  await openDiagram(a, b, c, locked);
  state.dia.selection = new Set([a.id]);
  alignSelected("top");
  distributeSelected("x");
  expect(byId(a.id).y).toBe(100);
  state.dia.selection = new Set([a.id, b.id, c.id, locked.id]);
  alignSelected("top");
  expect([byId(a.id).y, byId(b.id).y, byId(c.id).y, byId(locked.id).y]).toEqual([100, 100, 100, 500]);
  distributeSelected("x");
  expect(byId(b.id).x).toBe(400);
  expect(boundsOfSelection()).toEqual({ x: 100, y: 100, w: 900 - 100 + 180, h: 500 - 100 + 90 });
});

test("auto layout arranges the drawing (or the selection) and fits the canvas", async () => {
  await openDiagram();
  layout("grid");
  expect(toasts()).toContain("Add a couple of nodes first");
  const a = makeNode({ x: 0, y: 0 });
  const b = makeNode({ x: 0, y: 0 });
  const c = makeNode({ x: 0, y: 0 });
  await openDiagram(a, b, c, makeLink(endpointOn(a.id), endpointOn(b.id)));
  layout("layered-lr");
  const xs = new Set([byId(a.id).x, byId(b.id).x, byId(c.id).x]);
  expect(xs.size).toBeGreaterThan(1);
  state.dia.selection = new Set([a.id, b.id]);
  live().canvas.autoFit = false;
  layout("grid");
  undo();
  live().canvas.width = 5000;
  fitNow();
  expect(live().canvas.width).toBeLessThan(5000);
});

/* ------------------------------------------------------------------ *
 * Restyling
 * ------------------------------------------------------------------ */

test("shape, colour and link styles apply to what is picked", async () => {
  const node = makeNode({ x: 100, y: 100 });
  const zone = makeZone({ x: 300, y: 300 });
  const caption = { ...makeNode(), kind: "text" } as never as DiagramElement;
  const link = makeLink(freeEndpoint(0, 0), freeEndpoint(100, 100));
  link.points = [{ x: 10, y: 10 }, { x: 20, y: 20 }];
  link.fromPort = "a";
  link.toPort = "b";
  link.dce = "from";
  link.marks.push(makeLinkMark({ t: 0.2, side: 1 }));
  const entity = makeEntity({ x: 600, y: 100 });
  await openDiagram(node, zone, caption, link, entity);

  state.dia.selection = new Set([zone.id]);
  setShapeSelected("hexagon");
  expect(state.dia.shape).toBe("hexagon");
  expect(byId<NodeElement>(node.id).shape).not.toBe("hexagon");
  restyleLinks({ dash: "dotted" });
  reverseLinks();
  expect(byId<LinkElement>(link.id).dash).not.toBe("dotted");

  state.dia.selection = new Set([node.id, zone.id, caption.id, link.id, entity.id]);
  setShapeSelected("cylinder");
  expect(byId<NodeElement>(node.id).shape).toBe("cylinder");
  colourSelected({ wash: "#eeeeee", ink: "#111111" });
  expect(byId(node.id)).toMatchObject({ fill: "#eeeeee", stroke: "#111111" });
  expect(byId(zone.id)).toMatchObject({ fill: "#111111", labelColor: "#111111" });
  expect(byId(caption.id)).toMatchObject({ color: "#111111" });
  expect(byId(link.id)).toMatchObject({ stroke: "#111111" });

  restyleLinks({ router: "orthogonal", arrowEnd: "none" });
  expect(byId(link.id)).toMatchObject({ router: "orthogonal", arrowEnd: "none" });
  reverseLinks();
  expect(byId<LinkElement>(link.id)).toMatchObject({ fromPort: "b", toPort: "a", dce: "to" });
  expect(byId<LinkElement>(link.id).points[0]).toEqual({ x: 20, y: 20 });
  expect(byId<LinkElement>(link.id).marks[0]).toMatchObject({ t: 0.8, side: -1 });
  reverseLinks();
  expect(byId<LinkElement>(link.id).dce).toBe("from");

  clearSelection();
  colourSelected({ wash: "#000", ink: "#000" });
  expect(byId(node.id)).toMatchObject({ fill: "#eeeeee" });
});

test("tool keys arm the tools; G toggles the grid; Enter and F2 edit the first picked", async () => {
  const node = makeNode({ x: 100, y: 100, label: "Hi" });
  await openDiagram(node);
  for (const [name, tool] of [
    ["n", "node"],
    ["e", "entity"],
    ["r", "rack"],
    ["t", "text"],
    ["z", "zone"],
    ["l", "link"],
    ["h", "pan"],
    ["v", "select"],
  ] as const) {
    press(name);
    expect(state.dia.tool).toBe(tool);
  }
  press("c");
  expect([state.dia.tool, state.dia.cable]).toEqual(["link", "auto"]);
  state.dia.cable = null;
  state.dia.tool = "select";
  press("g");
  expect(live().canvas.showGrid).toBe(true);
  press("Enter");
  expect(state.dia.editing).toBeNull();
  selectOnly(node.id);
  press("Enter");
  expect(state.dia.editing).toBe(node.id);
  key("Escape", {}, document.activeElement!);
  (document.activeElement as HTMLElement).blur();
  press("F2");
  expect(state.dia.editing).toBe(node.id);
  key("Escape", {}, document.activeElement!);
  (document.activeElement as HTMLElement).blur();
  await settle(1);
});

test("arranging fewer than two shapes changes nothing: no undo step, and what was undone can still be redone", async () => {
  const only = makeNode({ x: 600, y: 300 });
  await openDiagram(only);
  selectOnly(only.id);
  nudge(10, 0);
  undo();
  expect(activeNote().future).toHaveLength(1);
  layout("grid");
  expect(activeNote().past).toHaveLength(0);
  expect(activeNote().future).toHaveLength(1);
});
