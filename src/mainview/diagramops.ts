import { makeRack, makeRackItem } from "../shared/rack";
import {
  LINK_PRESETS,
  fitCanvas,
  fitEntity,
  growCanvas,
  isBox,
  legendHeight,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
  endpointOn,
  newId,
  nodeById,
  rectOf,
  withGroups,
  type BoxElement,
  type Rect,
} from "../shared/diagram";
import { autoLayout, type LayoutKind } from "../shared/layout";
import {
  alignRects,
  defaultNodeSize,
  distributeRects,
  dropTopLeft,
  type AlignHow,
} from "../shared/studiogeom";
import { ICONS } from "../shared/icons";
import { baseName, resolveCable, uniqueName, wiredLink } from "../shared/network";
import { entityWidth } from "../shared/render";
import {
  CABLE_LABEL,
  type Diagram,
  type DiagramElement,
  type Endpoint,
  type EntityElement,
  type LegendEntry,
  type LinkElement,
  type NodeElement,
  type NodeShape,
} from "../shared/types";
import { toast } from "./dom";
import { activeDiagram, begin, commit, edit, paint, state } from "./state";

/**
 * What the diagram studio does to the diagram it has open.
 *
 * Selection lives in the UI state, the elements live in the document,
 * and every change here goes through the document's own undo stack, so
 * an undo in the studio and an undo in the text both mean the same
 * thing.
 */

export function diagram(): Diagram | null {
  return activeDiagram();
}

export function selectedIds(): Set<string> {
  return state.dia.selection;
}

export function selected(): DiagramElement[] {
  const current = diagram();
  if (!current) return [];
  return current.elements.filter((element) => state.dia.selection.has(element.id));
}

/** Selecting one member of a group selects the whole group. */
export function selectOnly(id: string | null): void {
  const current = diagram();
  state.dia.selection.clear();
  if (id && current) {
    for (const member of withGroups(current, [id])) state.dia.selection.add(member);
  }
  paint("canvas", "inspector");
}

export function toggleSelected(id: string): void {
  const current = diagram();
  if (!current) return;
  const family = withGroups(current, [id]);
  const on = state.dia.selection.has(id);
  for (const member of family) {
    if (on) state.dia.selection.delete(member);
    else state.dia.selection.add(member);
  }
  paint("canvas", "inspector");
}

export function addToSelection(ids: Iterable<string>): void {
  const current = diagram();
  if (!current) return;
  for (const id of withGroups(current, ids)) state.dia.selection.add(id);
}

export function selectAll(): void {
  const current = diagram();
  if (!current) return;
  state.dia.selection = new Set(current.elements.map((element) => element.id));
  paint("canvas", "inspector");
}

export function clearSelection(): void {
  state.dia.selection.clear();
  paint("canvas", "inspector");
}

/* ------------------------------------------------------------------ *
 * Changing the drawing
 * ------------------------------------------------------------------ */

/** Runs a change on the diagram, keeping the canvas big enough after it. */
export function change(mutate: (diagram: Diagram) => void, ...panes: Parameters<typeof commit>): void {
  const current = diagram();
  if (!current) return;
  begin();
  mutate(current);
  if (current.canvas.autoFit) growCanvas(current);
  commit(...(panes.length ? panes : (["canvas", "inspector"] as const)));
}

/**
 * Drops a node with its top-left corner at `x`, `y`. The shape and icon
 * default to what the palette has armed.
 */
export function addNode(
  x: number,
  y: number,
  shape: NodeShape = state.dia.shape,
  icon: string | null = state.dia.icon,
): string | null {
  const current = diagram();
  if (!current) return null;
  // A network device's icon makes a device rather than a box with an
  // icon in it: see `addDevice`.
  if (icon && ICONS[icon]?.role) return addDevice(icon, x, y);
  const node = makeNode({
    x,
    y,
    shape,
    icon,
    label: "Node",
    ...defaultNodeSize(shape),
  });
  change((d) => {
    d.elements.push(node);
    state.dia.selection = new Set([node.id]);
  });
  return node.id;
}

/**
 * Drops a network device, the way Topology Bench and Packet Tracer do:
 * the icon with its name under it and no box round it, called Router0,
 * Switch1 and so on, with the model it is — the icon's own name — on the
 * line below. `x`, `y` is the top-left corner, as for any other node.
 */
export function addDevice(iconId: string, x: number, y: number): string | null {
  const current = diagram();
  const icon = ICONS[iconId];
  if (!current || !icon) return null;
  const node = deviceNode(current, iconId, x, y);
  change((d) => {
    d.elements.push(node);
    state.dia.selection = new Set([node.id]);
  });
  return node.id;
}

/** The node a device is, before it is placed. */
export function deviceNode(current: Diagram, iconId: string, x: number, y: number): NodeElement {
  const icon = ICONS[iconId];
  return makeNode({
    x,
    y,
    w: 120,
    h: 100,
    shape: "bare",
    fill: "transparent",
    stroke: "#1B2A3A",
    icon: iconId,
    iconPlacement: "top",
    iconSize: 52,
    label: uniqueName(current, baseName(iconId)),
    text: icon?.name ?? "",
    // Topology Bench's proportions: a name a little bigger than the
    // model under it, both small enough to leave the cables room.
    fontSize: 12,
  });
}

export function addCaption(x: number, y: number): string | null {
  const element = makeCaption({ x, y, text: "Text" });
  change((d) => {
    d.elements.push(element);
    state.dia.selection = new Set([element.id]);
  });
  return element.id;
}

/**
 * Drops a legend, filled in from the lines the drawing already uses so
 * it says something true the moment it lands.
 */
export function addLegend(x: number, y: number): string | null {
  const current = diagram();
  if (!current) return null;
  const used = new Map<string, LegendEntry>();
  for (const element of current.elements) {
    if (element.kind !== "link") continue;
    const key = `${element.stroke}|${element.strokeWidth}|${element.dash}|${element.router}`;
    if (used.has(key)) continue;
    const preset = LINK_PRESETS.find((entry) =>
      Object.entries(entry.apply).every(
        ([field, value]) => element[field as keyof typeof element] === value,
      ),
    );
    used.set(key, {
      id: newId("le"),
      label: preset?.label ?? "",
      stroke: element.stroke,
      strokeWidth: element.strokeWidth,
      dash: element.dash,
      router: element.router,
    });
  }
  const entries = [...used.values()];
  const legend = makeLegend({
    x,
    y,
    ...(entries.length ? { entries, h: legendHeight(entries.length) } : {}),
  });
  change((d) => {
    d.elements.push(legend);
    state.dia.selection = new Set([legend.id]);
  });
  return legend.id;
}

/**
 * Drops an entity: a table with a key column, which is the shape every
 * ERD starts from. It is sized to the fields it carries rather than to
 * a default box, so the first thing typed into it fits.
 */
export function addEntity(x: number, y: number): string | null {
  const entity = makeEntity({
    x,
    y,
    name: "Entity",
    fields: [
      makeField({ name: "id", type: "int", key: "pk", required: true }),
      makeField({ name: "name", type: "text" }),
    ],
  });
  entity.w = entityWidth(entity);
  fitEntity(entity);
  change((d) => {
    d.elements.push(entity);
    state.dia.selection = new Set([entity.id]);
  });
  return entity.id;
}

/** Keeps an entity the size its own field list asks for. */
export function refitEntity(entity: EntityElement): void {
  entity.w = Math.max(entity.w, entityWidth(entity));
  fitEntity(entity);
}

/** A new, empty cabinet with a patch panel and a switch at the top. */
export function addRack(x: number, y: number): string | null {
  const rack = makeRack({
    x,
    y,
    items: [
      makeRackItem({ kind: "patch", label: "Patch panel", unit: 24, size: 1 }),
      makeRackItem({ kind: "switch", label: "Switch", unit: 23, size: 1 }),
    ],
  });
  change((d) => {
    d.elements.push(rack);
    state.dia.selection = new Set([rack.id]);
  });
  return rack.id;
}

export function addZone(x: number, y: number): string | null {
  const zone = makeZone({ x, y });
  change((d) => {
    d.elements.push(zone);
    state.dia.selection = new Set([zone.id]);
  });
  return zone.id;
}

/**
 * Draws a link between two endpoints. Either end can be a node or a
 * bare spot on the page, so this covers a plain connection, a line that
 * trails off into nothing, and a free-floating line with no node at
 * either end.
 */
export function addLink(from: Endpoint, to: Endpoint): string | null {
  const current = diagram();
  if (!current) return null;
  // The endpoints are copied outright: an anchor is an object, and two
  // links must never end up sharing one.
  const ends: [Endpoint, Endpoint] = [
    { ...from, anchor: from.anchor ? { ...from.anchor } : null },
    { ...to, anchor: to.anchor ? { ...to.anchor } : null },
  ];
  // With a cable armed on the rail the link is wired, not just drawn:
  // the cable's look, a port named at each end, and its lights on.
  const cable = state.dia.cable;
  const link = cable ? wiredLink(current, ends[0], ends[1], cable) : makeLink(ends[0], ends[1]);
  if (cable === "auto" && link.cable) {
    const hint = resolveCable(cable, nodeById(current, from.nodeId), nodeById(current, to.nodeId)).why;
    toast(`${CABLE_LABEL[link.cable]}${hint ? ` (automatic: ${hint})` : ""}`, "info");
  }
  change((d) => {
    d.elements.push(link);
    state.dia.selection = new Set([link.id]);
  });
  return link.id;
}

export function connect(fromId: string, toId: string): void {
  if (fromId === toId) return;
  addLink(endpointOn(fromId), endpointOn(toId));
}

export function deleteSelected(): void {
  if (!state.dia.selection.size) return;
  const current = diagram();
  // A locked box stays, and stays picked, so it is clear what was kept.
  const kept = current ? current.elements.filter((element) => isLocked(element) && state.dia.selection.has(element.id)) : [];
  if (kept.length) {
    for (const element of kept) state.dia.selection.delete(element.id);
    toast(`${kept.length} locked element${kept.length === 1 ? " was" : "s were"} kept`, "info");
    if (!state.dia.selection.size) {
      state.dia.selection = new Set(kept.map((element) => element.id));
      return;
    }
  }
  change((d) => {
    const gone = state.dia.selection;
    d.elements = d.elements.filter((element) => {
      if (gone.has(element.id)) return false;
      // A link cannot outlive the node it was tied to.
      if (element.kind === "link") {
        return !(
          (element.from.nodeId && gone.has(element.from.nodeId)) ||
          (element.to.nodeId && gone.has(element.to.nodeId))
        );
      }
      return true;
    });
    gone.clear();
    for (const element of kept) state.dia.selection.add(element.id);
  });
}

/* ------------------------------------------------------------------ *
 * Copying
 *
 * Duplicate and paste are the same operation with a different landing
 * spot, so both go through one cloner. It hands out fresh ids, keeps
 * links pointing at the copies rather than the originals, and gives a
 * copied group its own group name so the two do not move together.
 * ------------------------------------------------------------------ */

function cloneElements(source: DiagramElement[], dx: number, dy: number): DiagramElement[] {
  const ids = new Map<string, string>();
  const groups = new Map<string, string>();
  const copies = source.map((element) => {
    const copy = JSON.parse(JSON.stringify(element)) as DiagramElement;
    copy.id = newId(element.kind[0]);
    ids.set(element.id, copy.id);
    if (copy.group) {
      const renamed = groups.get(copy.group) ?? newId("g");
      groups.set(copy.group, renamed);
      copy.group = renamed;
    }
    return copy;
  });
  // An entity's fields are addressed by id, so a copy gets its own set
  // and the links that pointed at the originals are redirected.
  const fields = new Map<string, string>();
  for (const [index, copy] of copies.entries()) {
    if (copy.kind !== "entity") continue;
    const original = source[index];
    copy.fields.forEach((field, at) => {
      const was = original && original.kind === "entity" ? original.fields[at] : undefined;
      const renamed = newId("f");
      if (was) fields.set(was.id, renamed);
      field.id = renamed;
    });
  }

  for (const copy of copies) {
    if (copy.kind === "rack") for (const item of copy.items) item.id = newId("ru");
    if (copy.kind !== "link") {
      copy.x += dx;
      copy.y += dy;
      continue;
    }
    for (const point of copy.points) {
      point.x += dx;
      point.y += dy;
    }
    for (const mark of copy.marks) mark.id = newId("mk");
    for (const end of [copy.from, copy.to]) {
      if (end.nodeId) {
        // A node that did not come along leaves the end pinned instead.
        end.nodeId = ids.get(end.nodeId) ?? null;
      }
      if (end.field) end.field = fields.get(end.field) ?? (end.nodeId ? end.field : null);
      if (!end.nodeId) {
        end.x += dx;
        end.y += dy;
        end.anchor = null;
        end.field = null;
      }
    }
  }
  return copies;
}

/** True when a link can travel on its own: both ends are coming too. */
function travels(link: DiagramElement, going: Set<string>): boolean {
  if (link.kind !== "link") return true;
  return [link.from, link.to].every((end) => !end.nodeId || going.has(end.nodeId));
}

/**
 * The selection, plus any link strung between two selected nodes: what
 * looks like one picture on screen copies as one picture.
 */
function selectionToCarry(): DiagramElement[] {
  const current = diagram();
  if (!current) return [];
  const picked = new Set(state.dia.selection);
  if (!picked.size) return [];
  return current.elements.filter((element) => {
    const wanted =
      picked.has(element.id) ||
      (element.kind === "link" &&
        Boolean(element.from.nodeId && picked.has(element.from.nodeId)) &&
        Boolean(element.to.nodeId && picked.has(element.to.nodeId)));
    return wanted && travels(element, picked);
  });
}

/** The box around a detached set of elements, links included. */
function looseBounds(elements: DiagramElement[]): { x: number; y: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const element of elements) {
    if (element.kind !== "link") {
      xs.push(element.x);
      ys.push(element.y);
      continue;
    }
    for (const end of [element.from, element.to]) {
      if (!end.nodeId) {
        xs.push(end.x);
        ys.push(end.y);
      }
    }
    for (const point of element.points) {
      xs.push(point.x);
      ys.push(point.y);
    }
  }
  if (!xs.length) return null;
  return { x: Math.min(...xs), y: Math.min(...ys) };
}

/** What Ctrl C put aside. It outlives the diagram it came from. */
let clipboard: DiagramElement[] = [];

export function clipboardHasContent(): boolean {
  return clipboard.length > 0;
}

export function copySelection(): boolean {
  const carrying = selectionToCarry();
  if (!carrying.length) return false;
  clipboard = JSON.parse(JSON.stringify(carrying)) as DiagramElement[];
  const boxes = carrying.filter((element) => element.kind !== "link").length;
  toast(`Copied ${boxes || carrying.length} element${(boxes || carrying.length) === 1 ? "" : "s"}`, "ok");
  return true;
}

export function cutSelection(): void {
  if (!copySelection()) return;
  deleteSelected();
}

/**
 * Drops the clipboard back on the page — under the pointer when there
 * is one, otherwise nudged off the original so the copy is visible.
 */
export function pasteClipboard(at?: { x: number; y: number }): void {
  const current = diagram();
  if (!current || !clipboard.length) return;
  const origin = looseBounds(clipboard);
  const offset =
    at && origin ? { x: at.x - origin.x, y: at.y - origin.y } : { x: 24, y: 24 };
  const copies = cloneElements(clipboard, Math.round(offset.x), Math.round(offset.y));
  change((d) => {
    d.elements.push(...copies);
    state.dia.selection = new Set(copies.map((copy) => copy.id));
  });
}

export function duplicateSelected(): void {
  const carrying = selectionToCarry();
  if (!carrying.length) return;
  const copies = cloneElements(carrying, 24, 24);
  change((d) => {
    d.elements.push(...copies);
    state.dia.selection = new Set(copies.map((copy) => copy.id));
  });
}

export function reorder(direction: "front" | "back"): void {
  change((d) => {
    const moving = d.elements.filter((element) => state.dia.selection.has(element.id));
    const rest = d.elements.filter((element) => !state.dia.selection.has(element.id));
    d.elements = direction === "front" ? [...rest, ...moving] : [...moving, ...rest];
  });
}

/* ------------------------------------------------------------------ *
 * Groups
 * ------------------------------------------------------------------ */

export function groupSelected(): void {
  const picked = selected();
  if (picked.length < 2) {
    toast("Pick two or more elements to group", "error");
    return;
  }
  const name = newId("g");
  change((d) => {
    for (const element of d.elements) {
      if (state.dia.selection.has(element.id)) element.group = name;
    }
  });
  toast(`Grouped ${picked.length} elements`, "ok");
}

export function ungroupSelected(): void {
  const picked = selected().filter((element) => element.group);
  if (!picked.length) return;
  change((d) => {
    for (const element of d.elements) {
      if (state.dia.selection.has(element.id)) element.group = null;
    }
  });
  toast("Ungrouped", "ok");
}

export function selectionHasGroup(): boolean {
  return selected().some((element) => element.group);
}

/* ------------------------------------------------------------------ *
 * Arranging
 * ------------------------------------------------------------------ */

/** Lays out the whole diagram, or just the selection when there is one. */
export function layout(kind: LayoutKind): void {
  const current = diagram();
  if (!current) return;
  const only =
    state.dia.selection.size > 1
      ? [...state.dia.selection]
      : undefined;
  begin();
  const ran = autoLayout(current, kind, only ? { only } : {});
  if (!ran) {
    toast("Add a couple of nodes first", "error");
    return;
  }
  if (current.canvas.autoFit) fitCanvas(current);
  commit("canvas", "inspector", "doc");
}

export function fitNow(): void {
  const current = diagram();
  if (!current) return;
  edit(() => {
    fitCanvas(current);
  }, "canvas", "inspector", "doc");
}

/* ------------------------------------------------------------------ *
 * Nudging
 * ------------------------------------------------------------------ */

export function nudge(dx: number, dy: number): void {
  if (!state.dia.selection.size) return;
  change((d) => {
    for (const element of d.elements) {
      if (!state.dia.selection.has(element.id) || isLocked(element)) continue;
      if (isBox(element)) {
        element.x += dx;
        element.y += dy;
        continue;
      }
      // A selected link moves by the parts of it that are its own: the
      // ends not tied to a box, and its midpoints.
      for (const end of [element.from, element.to]) {
        if (end.nodeId) continue;
        end.x += dx;
        end.y += dy;
      }
      for (const point of element.points) {
        point.x += dx;
        point.y += dy;
      }
    }
  });
}

export function boundsOfSelection(): ReturnType<typeof rectOf> | null {
  const current = diagram();
  const picked = selected();
  if (!current || !picked.length) return null;
  const rects = picked.map((element) => rectOf(element, current));
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x,
    h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y,
  };
}

/* ------------------------------------------------------------------ *
 * Locking
 * ------------------------------------------------------------------ */

/** A locked box is not moved, resized, nudged or deleted by the studio. */
export function isLocked(element: DiagramElement): boolean {
  return element.kind !== "link" && element.locked === true;
}

/** Locks every picked box, or unlocks them all when they all are. */
export function toggleLockSelected(): void {
  const boxes = selected().filter(isBox);
  if (!boxes.length) return;
  const lock = !boxes.every(isLocked);
  change((d) => {
    for (const element of d.elements) {
      if (!state.dia.selection.has(element.id) || !isBox(element)) continue;
      if (lock) element.locked = true;
      else delete element.locked;
    }
  });
}

/* ------------------------------------------------------------------ *
 * Aligning and spreading the selection
 * ------------------------------------------------------------------ */

/** The picked boxes that are free to move, with the rects they are drawn in. */
function movableBoxes(): { element: BoxElement; rect: Rect }[] {
  const current = diagram();
  if (!current) return [];
  return selected()
    .filter((element): element is BoxElement => isBox(element) && !isLocked(element))
    .map((element) => ({ element, rect: rectOf(element, current) }));
}

export function alignSelected(how: AlignHow): void {
  const boxes = movableBoxes();
  if (boxes.length < 2) return;
  const spots = alignRects(boxes.map((box) => box.rect), how);
  change(() => moveBy(boxes, spots));
}

export function distributeSelected(axis: "x" | "y"): void {
  const boxes = movableBoxes();
  if (boxes.length < 3) return;
  const spots = distributeRects(boxes.map((box) => box.rect), axis);
  change(() => moveBy(boxes, spots));
}

/** Moves each box so its drawn rect's corner lands on its spot. */
function moveBy(boxes: { element: BoxElement; rect: Rect }[], spots: { x: number; y: number }[]): void {
  boxes.forEach((box, index) => {
    const spot = spots[index]!;
    box.element.x += spot.x - box.rect.x;
    box.element.y += spot.y - box.rect.y;
  });
}

/* ------------------------------------------------------------------ *
 * Restyling from the context menu
 * ------------------------------------------------------------------ */

/** Gives every picked node another outline shape. */
export function setShapeSelected(shape: NodeShape): void {
  state.dia.shape = shape;
  if (!selected().some((element) => element.kind === "node")) return;
  change((d) => {
    for (const element of d.elements) {
      if (state.dia.selection.has(element.id) && element.kind === "node") element.shape = shape;
    }
  }, "canvas", "inspector", "palette");
}

/**
 * Colours the selection from one hue: a pale wash inside, the strong
 * ink on the line. Each kind takes the hue where it has room for it.
 */
export function colourSelected(hue: { wash: string; ink: string }): void {
  if (!state.dia.selection.size) return;
  change((d) => {
    for (const element of d.elements) {
      if (!state.dia.selection.has(element.id)) continue;
      switch (element.kind) {
        case "node":
          element.fill = hue.wash;
          element.stroke = hue.ink;
          break;
        case "zone":
          element.fill = hue.ink;
          element.stroke = hue.ink;
          element.labelColor = hue.ink;
          break;
        case "text":
          element.color = hue.ink;
          break;
        case "link":
          element.stroke = hue.ink;
          break;
        default:
          break;
      }
    }
  });
}

/** Sets the same fields on every picked link. */
export function restyleLinks(patch: Partial<Pick<LinkElement, "router" | "arrowStart" | "arrowEnd" | "dash" | "strokeWidth" | "label">>): void {
  if (!selected().some((element) => element.kind === "link")) return;
  change((d) => {
    for (const element of d.elements) {
      if (state.dia.selection.has(element.id) && element.kind === "link") Object.assign(element, patch);
    }
  });
}

/**
 * Turns the picked links round: the ends swap, the midpoints run the
 * other way, and so the arrowhead now points back where it came from.
 */
export function reverseLinks(): void {
  if (!selected().some((element) => element.kind === "link")) return;
  change((d) => {
    for (const element of d.elements) {
      if (!state.dia.selection.has(element.id) || element.kind !== "link") continue;
      [element.from, element.to] = [element.to, element.from];
      [element.fromPort, element.toPort] = [element.toPort, element.fromPort];
      element.points.reverse();
      element.dce = element.dce === "from" ? "to" : "from";
    }
  });
}

/* ------------------------------------------------------------------ *
 * Adding what the palette offers
 * ------------------------------------------------------------------ */

/** Something on the palette that can be put on the canvas. */
export type PaletteItem =
  | { kind: "shape"; shape: NodeShape }
  | { kind: "icon"; icon: string }
  | { kind: "tool"; tool: "node" | "text" | "zone" | "entity" | "rack" | "legend" };

/**
 * Puts a palette item on the canvas with its middle at `centre` (in
 * drawing coordinates), selects it, and returns its id. One undo step.
 */
export function addPaletteItem(item: PaletteItem, centre: { x: number; y: number }): string | null {
  const current = diagram();
  if (!current) return null;
  const x = Math.round(centre.x);
  const y = Math.round(centre.y);
  let id: string | null = null;
  if (item.kind === "shape") id = addNode(x, y, item.shape, null);
  else if (item.kind === "icon") id = ICONS[item.icon]?.role ? addDevice(item.icon, x, y) : addNode(x, y, state.dia.shape, item.icon);
  else if (item.tool === "node") id = addNode(x, y);
  else if (item.tool === "text") id = addCaption(x, y);
  else if (item.tool === "zone") id = addZone(x, y);
  else if (item.tool === "entity") id = addEntity(x, y);
  else if (item.tool === "rack") id = addRack(x, y);
  else id = addLegend(x, y);
  if (id) centreOn(id, centre);
  return id;
}

/**
 * Moves a freshly added element so its middle sits on `centre`. The
 * add already took the undo step, so this only touches the document.
 */
function centreOn(id: string, centre: { x: number; y: number }): void {
  const current = diagram();
  const element = current?.elements.find((entry) => entry.id === id);
  if (!current || !element || !isBox(element)) return;
  const spot = dropTopLeft(centre, { w: element.w, h: element.h }, current.canvas);
  element.x = spot.x;
  element.y = spot.y;
  if (current.canvas.autoFit) growCanvas(current);
  commit("canvas", "inspector", "palette", "doc");
}
