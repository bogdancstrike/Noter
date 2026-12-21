/**
 * Split view: the document area as a layout of panes.
 *
 * The layout is a binary tree. A leaf is a pane showing one page of one
 * open note (two panes may show the same page); a split cuts its box in
 * two, side by side (`row`) or one above the other (`column`), with
 * `ratio` the share of the first child. One pane is active: the editor,
 * the sidebar and the outline follow it (mainview/splitview.ts).
 *
 * Everything here is pure and DOM-free: each operation returns a new
 * layout and leaves its input alone, so the view can compare before and
 * after, and the tests can drive it directly. The saved form (the
 * session's `layout`, see native/src/rpc/wp2/session.rs) names notes by their tab
 * index rather than by the view's session ids, which change every run.
 */

export type SplitDirection = "row" | "column";

/** Which part of a pane a drop lands on: one half, or the whole of it. */
export type DropEdge = "left" | "right" | "top" | "bottom" | "center";

/** What a pane shows. `noteId` is the view's session id of an open note. */
export interface PaneContent {
  noteId: string;
  pageId: string;
}

export interface PaneLeaf extends PaneContent {
  kind: "pane";
  id: string;
}

export interface PaneSplit {
  kind: "split";
  id: string;
  direction: SplitDirection;
  /** The first child's share of the box, between MIN_RATIO and 1 - MIN_RATIO. */
  ratio: number;
  a: PaneNode;
  b: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export interface PaneLayout {
  root: PaneNode;
  /** The pane with the keyboard. Always names a leaf of `root`. */
  active: string;
  /** A pane shown alone for now (Maximise); the others keep their place. */
  maximised: string | null;
}

/** A box as fractions of the whole area. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** No pane may be squeezed below a tenth of its split. */
export const MIN_RATIO = 0.1;

/** How far in from a pane's edge a drop still means that edge (a fraction of the pane). */
export const EDGE_ZONE = 0.3;

/** More panes than a screen can hold usefully; a bound on what a bad file can ask for. */
export const MAX_PANES = 16;

let counter = 0;

/** A fresh id for a pane or a split. */
export function paneId(prefix: "pn" | "sp" = "pn"): string {
  counter += 1;
  return `${prefix}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function leaf(content: PaneContent, id = paneId()): PaneLeaf {
  return { kind: "pane", id, noteId: content.noteId, pageId: content.pageId };
}

function split(direction: SplitDirection, a: PaneNode, b: PaneNode, ratio = 0.5): PaneSplit {
  return { kind: "split", id: paneId("sp"), direction, ratio: clampRatio(ratio), a, b };
}

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, ratio));
}

/* ------------------------------------------------------------------ *
 * Reading a layout
 * ------------------------------------------------------------------ */

/** One pane showing `content`: the unsplit document area. */
export function singleLayout(content: PaneContent): PaneLayout {
  const only = leaf(content);
  return { root: only, active: only.id, maximised: null };
}

/** The panes in reading order: left to right, top to bottom. */
export function leaves(node: PaneNode): PaneLeaf[] {
  return node.kind === "pane" ? [node] : [...leaves(node.a), ...leaves(node.b)];
}

export function findPane(layout: PaneLayout, id: string): PaneLeaf | null {
  return leaves(layout.root).find((entry) => entry.id === id) ?? null;
}

export function activePane(layout: PaneLayout): PaneLeaf {
  return findPane(layout, layout.active) ?? leaves(layout.root)[0]!;
}

export function isSplit(layout: PaneLayout): boolean {
  return layout.root.kind === "split";
}

/**
 * Where each pane sits, as fractions of the area. Splitters take no room
 * here; the view draws them on the seams.
 */
export function paneRects(node: PaneNode, frame: Rect = { x: 0, y: 0, w: 1, h: 1 }): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const walk = (at: PaneNode, box: Rect) => {
    if (at.kind === "pane") {
      out.set(at.id, box);
      return;
    }
    if (at.direction === "row") {
      const w = box.w * at.ratio;
      walk(at.a, { x: box.x, y: box.y, w, h: box.h });
      walk(at.b, { x: box.x + w, y: box.y, w: box.w - w, h: box.h });
    } else {
      const h = box.h * at.ratio;
      walk(at.a, { x: box.x, y: box.y, w: box.w, h });
      walk(at.b, { x: box.x, y: box.y + h, w: box.w, h: box.h - h });
    }
  };
  walk(node, frame);
  return out;
}

/**
 * Which part of a pane a pointer means, from where it is inside the pane
 * (`x`, `y` as fractions of its width and height): the nearest edge when
 * it is within `zone` of one, otherwise the centre.
 */
export function edgeAt(x: number, y: number, zone = EDGE_ZONE): DropEdge {
  const distances: [DropEdge, number][] = [
    ["left", x],
    ["right", 1 - x],
    ["top", y],
    ["bottom", 1 - y],
  ];
  distances.sort((p, q) => p[1] - q[1]);
  const [edge, distance] = distances[0]!;
  return distance < zone ? edge : "center";
}

/** The part of a pane a drop on `edge` previews, as fractions of the pane. */
export function edgeRect(edge: DropEdge): Rect {
  switch (edge) {
    case "left":
      return { x: 0, y: 0, w: 0.5, h: 1 };
    case "right":
      return { x: 0.5, y: 0, w: 0.5, h: 1 };
    case "top":
      return { x: 0, y: 0, w: 1, h: 0.5 };
    case "bottom":
      return { x: 0, y: 0.5, w: 1, h: 0.5 };
    case "center":
      return { x: 0, y: 0, w: 1, h: 1 };
  }
}

/* ------------------------------------------------------------------ *
 * Changing a layout
 * ------------------------------------------------------------------ */

/** The tree with the node `id` replaced by what `swap` returns for it. */
function replaceNode(node: PaneNode, id: string, swap: (found: PaneNode) => PaneNode): PaneNode {
  if (node.id === id) return swap(node);
  if (node.kind === "pane") return node;
  const a = replaceNode(node.a, id, swap);
  const b = replaceNode(node.b, id, swap);
  return a === node.a && b === node.b ? node : { ...node, a, b };
}

/** The tree without leaf `id`: its sibling takes its parent's place. Null if it was the root. */
function removeLeaf(node: PaneNode, id: string): PaneNode | null {
  if (node.kind === "pane") return node.id === id ? null : node;
  if (node.a.id === id) return node.b;
  if (node.b.id === id) return node.a;
  const a = removeLeaf(node.a, id);
  const b = removeLeaf(node.b, id);
  if (a === node.a && b === node.b) return node;
  return { ...node, a: a!, b: b! };
}

/** `target` and `incoming` side by side or stacked, `incoming` on `edge`. */
function wrap(target: PaneNode, incoming: PaneLeaf, edge: Exclude<DropEdge, "center">): PaneSplit {
  const direction: SplitDirection = edge === "left" || edge === "right" ? "row" : "column";
  const first = edge === "left" || edge === "top";
  return split(direction, first ? incoming : target, first ? target : incoming);
}

/**
 * Puts `content` on `edge` of pane `targetId`: a half of it for an edge
 * (a new pane, which becomes active), the whole of it for the centre
 * (the pane shows `content` instead). Returns the layout and the pane
 * that shows `content`. A full layout (MAX_PANES) only takes the centre.
 */
export function splitPane(
  layout: PaneLayout,
  targetId: string,
  edge: DropEdge,
  content: PaneContent,
): { layout: PaneLayout; paneId: string } {
  const target = findPane(layout, targetId);
  if (!target) return { layout, paneId: layout.active };
  if (edge === "center" || leaves(layout.root).length >= MAX_PANES) {
    const root = replaceNode(layout.root, targetId, () => leaf(content, targetId));
    return { layout: { ...layout, root, active: targetId, maximised: null }, paneId: targetId };
  }
  const incoming = leaf(content);
  const root = replaceNode(layout.root, targetId, (found) => wrap(found, incoming, edge));
  return { layout: { root, active: incoming.id, maximised: null }, paneId: incoming.id };
}

/**
 * Takes pane `id` away; its neighbour grows into the room. The last pane
 * cannot be closed. If it was active, the pane after it in reading order
 * (or before, at the end) becomes active.
 */
export function closePane(layout: PaneLayout, id: string): PaneLayout {
  const order = leaves(layout.root);
  const at = order.findIndex((entry) => entry.id === id);
  if (at === -1 || order.length < 2) return layout;
  const root = removeLeaf(layout.root, id)!;
  const rest = leaves(root);
  const active = layout.active === id ? rest[Math.min(at, rest.length - 1)]!.id : layout.active;
  return { root, active, maximised: layout.maximised === id ? null : layout.maximised };
}

/** Moves the seam of split `splitId` (kept between MIN_RATIO and 1 - MIN_RATIO). */
export function setRatio(layout: PaneLayout, splitId: string, ratio: number): PaneLayout {
  const root = replaceNode(layout.root, splitId, (found) =>
    found.kind === "split" ? { ...found, ratio: clampRatio(ratio) } : found,
  );
  return root === layout.root ? layout : { ...layout, root };
}

/** What pane `id` shows, changed; nothing else moves. */
export function setPaneContent(layout: PaneLayout, id: string, content: PaneContent): PaneLayout {
  const current = findPane(layout, id);
  if (!current || (current.noteId === content.noteId && current.pageId === content.pageId)) return layout;
  return { ...layout, root: replaceNode(layout.root, id, () => leaf(content, id)) };
}

/**
 * Moves pane `id` to `edge` of pane `targetId` (dragging a pane by its
 * header). The centre puts its page in the target and closes it.
 */
export function movePane(layout: PaneLayout, id: string, targetId: string, edge: DropEdge): PaneLayout {
  const moving = findPane(layout, id);
  if (!moving || !findPane(layout, targetId) || id === targetId) return layout;
  if (edge === "center") {
    const shown = setPaneContent(layout, targetId, moving);
    return { ...closePane(shown, id), active: targetId };
  }
  const root = removeLeaf(layout.root, id)!;
  const placed = replaceNode(root, targetId, (found) => wrap(found, moving, edge));
  return { root: placed, active: id, maximised: null };
}

/** Panes `a` and `b` trade pages; the active pane stays where it is on screen. */
export function swapPanes(layout: PaneLayout, a: string, b: string): PaneLayout {
  const first = findPane(layout, a);
  const second = findPane(layout, b);
  if (!first || !second || a === b) return layout;
  let root = replaceNode(layout.root, a, () => leaf(second, a));
  root = replaceNode(root, b, () => leaf(first, b));
  return { ...layout, root };
}

/** Shows pane `id` alone, or brings the others back if it already is. */
export function toggleMaximise(layout: PaneLayout, id: string): PaneLayout {
  if (!findPane(layout, id)) return layout;
  return { ...layout, active: id, maximised: layout.maximised === id ? null : id };
}

export function setActive(layout: PaneLayout, id: string): PaneLayout {
  if (layout.active === id || !findPane(layout, id)) return layout;
  // Moving the keyboard to another pane while one is maximised shows them all again.
  return { ...layout, active: id, maximised: null };
}

/** The pane `delta` steps from the active one in reading order, wrapping round. */
export function stepPane(layout: PaneLayout, delta: number): PaneLayout {
  const order = leaves(layout.root);
  if (order.length < 2) return layout;
  const at = Math.max(0, order.findIndex((entry) => entry.id === layout.active));
  const next = order[(((at + delta) % order.length) + order.length) % order.length]!;
  return setActive(layout, next.id);
}

/**
 * Keeps only the panes `keep` returns content for (possibly changed),
 * folding away the splits left with one side. Null when none is left.
 */
export function prunePanes(layout: PaneLayout, keep: (pane: PaneLeaf) => PaneContent | null): PaneLayout | null {
  const walk = (node: PaneNode): PaneNode | null => {
    if (node.kind === "pane") {
      const content = keep(node);
      if (!content) return null;
      return content.noteId === node.noteId && content.pageId === node.pageId ? node : leaf(content, node.id);
    }
    const a = walk(node.a);
    const b = walk(node.b);
    if (!a || !b) return a ?? b;
    return a === node.a && b === node.b ? node : { ...node, a, b };
  };
  const root = walk(layout.root);
  if (!root) return null;
  const order = leaves(root);
  const active = order.some((entry) => entry.id === layout.active) ? layout.active : order[0]!.id;
  const maximised = order.some((entry) => entry.id === layout.maximised) ? layout.maximised : null;
  return { root, active, maximised };
}

/* ------------------------------------------------------------------ *
 * Tiling presets (the picker that slides in while dragging)
 * ------------------------------------------------------------------ */

export type PresetId = "columns-2" | "rows-2" | "one-two" | "grid-4" | "columns-3";

export interface TilingPreset {
  id: PresetId;
  label: string;
  /** How many panes it has. */
  zones: number;
  /** The tree for exactly `zones` panes, given in zone order. */
  build(panes: PaneLeaf[]): PaneNode;
}

export const PRESETS: readonly TilingPreset[] = [
  { id: "columns-2", label: "Two columns", zones: 2, build: ([a, b]) => split("row", a!, b!) },
  { id: "rows-2", label: "Two rows", zones: 2, build: ([a, b]) => split("column", a!, b!) },
  {
    id: "one-two",
    label: "One and two",
    zones: 3,
    build: ([a, b, c]) => split("row", a!, split("column", b!, c!)),
  },
  {
    id: "grid-4",
    label: "Grid of four",
    zones: 4,
    build: ([a, b, c, d]) => split("column", split("row", a!, b!), split("row", c!, d!)),
  },
  {
    id: "columns-3",
    label: "Three columns",
    zones: 3,
    build: ([a, b, c]) => split("row", a!, split("row", b!, c!), 1 / 3),
  },
];

export function presetById(id: string): TilingPreset | null {
  return PRESETS.find((preset) => preset.id === id) ?? null;
}

/** A preset's zones as fractions of the area, in zone order: what the picker draws. */
export function presetZones(id: PresetId): Rect[] {
  const preset = presetById(id);
  if (!preset) return [];
  const blanks = Array.from({ length: preset.zones }, (_, index) => leaf({ noteId: "", pageId: "" }, `z${index}`));
  const rects = paneRects(preset.build(blanks));
  return blanks.map((blank) => rects.get(blank.id)!);
}

/**
 * Rebuilds the layout as preset `id`, with `content` in zone `zone` (and
 * active there). The other zones take the panes already open, in reading
 * order, keeping their ids; `movedPaneId` (a pane being dragged into the
 * picker) is not counted among them. Zones left over show the page that
 * was active, so nothing is blank; panes left over are closed.
 */
export function applyPreset(
  layout: PaneLayout,
  id: PresetId,
  zone: number,
  content: PaneContent,
  movedPaneId: string | null = null,
): PaneLayout {
  const preset = presetById(id);
  if (!preset) return layout;
  const at = Math.min(Math.max(0, Math.floor(zone)), preset.zones - 1);
  const others = leaves(layout.root).filter((entry) => entry.id !== movedPaneId);
  const fallback = activePane(layout);
  const placed = leaf(content, movedPaneId ?? paneId());
  const panes: PaneLeaf[] = [];
  let next = 0;
  for (let index = 0; index < preset.zones; index += 1) {
    if (index === at) panes.push(placed);
    else panes.push(others[next++] ?? leaf(fallback));
  }
  return { root: preset.build(panes), active: placed.id, maximised: null };
}

/* ------------------------------------------------------------------ *
 * The saved form
 * ------------------------------------------------------------------ */

/** A pane as the session stores it: the tab (its index) and the page. */
export interface SavedPaneLeaf {
  tab: number;
  pageId: string | null;
}

export interface SavedPaneSplit {
  direction: SplitDirection;
  ratio: number;
  a: SavedPaneNode;
  b: SavedPaneNode;
}

export type SavedPaneNode = SavedPaneLeaf | SavedPaneSplit;

export interface SavedPaneLayout {
  root: SavedPaneNode;
  /** The active pane, by its place in reading order. */
  active: number;
}

/** Splits nested deeper than this are not read back. */
const MAX_DEPTH = 8;

/**
 * The layout as the session stores it. `tabOf` gives a note's index in
 * the saved tab list, or null for a note that is not saved (a blank
 * one): its panes are left out. Null when one pane or none is left,
 * which is the unsplit area and needs no record.
 */
export function saveLayout(layout: PaneLayout, tabOf: (noteId: string) => number | null): SavedPaneLayout | null {
  let activeIndex = 0;
  let count = 0;
  const walk = (node: PaneNode): SavedPaneNode | null => {
    if (node.kind === "pane") {
      const tab = tabOf(node.noteId);
      if (tab === null) return null;
      if (node.id === layout.active) activeIndex = count;
      count += 1;
      return { tab, pageId: node.pageId };
    }
    const a = walk(node.a);
    const b = walk(node.b);
    if (!a || !b) return a ?? b;
    return { direction: node.direction, ratio: Math.round(node.ratio * 1000) / 1000, a, b };
  };
  const root = walk(layout.root);
  if (!root || count < 2) return null;
  return { root, active: activeIndex };
}

/**
 * A saved layout as read from disk, each field checked: leaves must name
 * a tab below `tabCount`; `remap` (when given) turns an old tab index
 * into the one it has now, or null for a tab that is gone. Damaged parts
 * are dropped, never thrown on; null when fewer than two panes are left.
 */
export function normalizeSavedLayout(
  raw: unknown,
  tabCount: number,
  remap: (tab: number) => number | null = (tab) => tab,
): SavedPaneLayout | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  let count = 0;
  const walk = (value: unknown, depth: number): SavedPaneNode | null => {
    if (!value || typeof value !== "object" || depth > MAX_DEPTH || count >= MAX_PANES) return null;
    const node = value as Record<string, unknown>;
    if (typeof node.tab === "number") {
      if (!Number.isInteger(node.tab)) return null;
      const tab = remap(node.tab);
      if (tab === null || tab < 0 || tab >= tabCount) return null;
      count += 1;
      return { tab, pageId: typeof node.pageId === "string" && node.pageId ? node.pageId : null };
    }
    if (node.direction !== "row" && node.direction !== "column") return null;
    const a = walk(node.a, depth + 1);
    const b = walk(node.b, depth + 1);
    if (!a || !b) return a ?? b;
    return { direction: node.direction, ratio: clampRatio(Number(node.ratio)), a, b };
  };
  const root = walk(input.root, 0);
  if (!root || count < 2) return null;
  const active = typeof input.active === "number" && Number.isInteger(input.active) ? input.active : 0;
  return { root, active: Math.min(Math.max(0, active), count - 1) };
}

/**
 * The live layout from a saved one. `resolve` turns a tab and page into
 * what the pane shows, or null to leave the pane out (its note did not
 * come back). Null when fewer than two panes are left.
 */
export function restoreLayout(
  saved: SavedPaneLayout,
  resolve: (tab: number, pageId: string | null) => PaneContent | null,
): PaneLayout | null {
  const order: PaneLeaf[] = [];
  let index = 0;
  let activeId: string | null = null;
  const walk = (node: SavedPaneNode): PaneNode | null => {
    if ("tab" in node) {
      const at = index++;
      const content = resolve(node.tab, node.pageId);
      if (!content) return null;
      const made = leaf(content);
      if (at === saved.active) activeId = made.id;
      order.push(made);
      return made;
    }
    const a = walk(node.a);
    const b = walk(node.b);
    if (!a || !b) return a ?? b;
    return split(node.direction, a, b, node.ratio);
  };
  const root = walk(saved.root);
  if (!root || order.length < 2) return null;
  return { root, active: activeId ?? order[0]!.id, maximised: null };
}
