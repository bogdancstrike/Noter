/**
 * Helpers for the diagram studio tests (canvas, diagramops, studiomenus,
 * studio, studiodrag): a fresh diagram open in the studio, a fixed view
 * geometry, and mouse/pointer events aimed at drawing coordinates.
 *
 * happy-dom lays nothing out, so:
 *  - #scene's bounding box is left at zeros: client point == drawing
 *    point at zoom 1 (canvas.ts converts with the box's left/top);
 *  - #canvas-scroll gets a 1000x800 frame at the origin, so points are
 *    "over the canvas" for drops and the context menu;
 *  - `document.elementFromPoint` answers from `pointAt` (set per test),
 *    which canvas.ts uses to find the node/rack under a drag.
 */
import { findDiagram } from "../../src/shared/document";
import type { Diagram, DiagramElement } from "../../src/shared/types";
import { $, $$, click, settle } from "../app";
import { activeNote, blocks, state, studio } from "../../src/mainview/state";
import { closeMenu } from "../../src/mainview/dom";

export const FRAME = { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0 };

let geometryDone = false;

/** Element `document.elementFromPoint` returns next (null: nothing). */
export const pointAt: { el: Element | null } = { el: null };

export function stubGeometry(): void {
  if (geometryDone) return;
  geometryDone = true;
  const scroller = $("#canvas-scroll");
  scroller.getBoundingClientRect = () => ({ ...FRAME, toJSON: () => FRAME }) as DOMRect;
  Object.defineProperty(scroller, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 800 });
  document.elementFromPoint = () => pointAt.el;
}

let blockId: string | null = null;

/**
 * The test file's diagram block, emptied and filled with `elements`, open
 * in the studio with a clean history. One block is reused so the page
 * (and every repaint of it) stays small. Returns the live diagram.
 */
export async function openDiagram(...elements: DiagramElement[]): Promise<Diagram> {
  if (state.dia.blockId) studio.close();
  if (!blockId || !findDiagram(state.doc, blockId)) blockId = blocks.insert("diagram", null);
  const d = findDiagram(state.doc, blockId)!;
  d.elements = [...elements];
  // Big enough that nothing grows it while the test works.
  Object.assign(d.canvas, { width: 1000, height: 800, showGrid: false, snap: true, grid: 10, autoFit: true });
  activeNote().past.length = 0;
  activeNote().future.length = 0;
  state.dia.tool = "select";
  state.dia.cable = null;
  state.dia.icon = null;
  state.dia.shape = "round";
  studio.open(blockId);
  stubGeometry();
  pointAt.el = null;
  await settle(1);
  return d;
}

/** The diagram open now (the document object changes after undo). */
export function live(): Diagram {
  return findDiagram(state.doc, state.dia.blockId)!;
}

export function scene(): SVGSVGElement {
  return $("#scene") as unknown as SVGSVGElement;
}

/** The drawn group of an element. */
export function drawn(id: string): Element {
  const el = scene().querySelector(`[data-id="${id}"]`);
  if (!el) throw new Error(`element ${id} is not drawn`);
  return el;
}

/** The deepest drawn shape inside an element's group (what a click lands on). */
export function hitOf(id: string): Element {
  const group = drawn(id);
  return group.querySelector("rect, path, circle, ellipse, polygon, text") ?? group;
}

type Mods = { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean; button?: number; detail?: number };

function mouse(type: string, x: number, y: number, mods: Mods = {}): MouseEvent {
  return new MouseEvent(type, {
    detail: mods.detail ?? 0,
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: mods.button ?? 0,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
    ctrlKey: !!mods.ctrl,
    metaKey: !!mods.meta,
  });
}

/** Mouse down on `target` (an element inside #scene) at drawing point x, y. */
export function down(target: Element, x: number, y: number, mods: Mods = {}): void {
  target.dispatchEvent(mouse("mousedown", x, y, mods));
}

export function move(x: number, y: number, mods: Mods = {}): void {
  window.dispatchEvent(mouse("mousemove", x, y, mods));
}

export function up(x: number, y: number, mods: Mods = {}): void {
  window.dispatchEvent(mouse("mouseup", x, y, mods));
}

/** A whole drag: down on `target` at `from`, through `via`, up at the last point. */
export function dragOn(target: Element, from: [number, number], ...path: [number, number][]): void {
  down(target, from[0], from[1]);
  for (const [x, y] of path) move(x, y);
  const last = path.at(-1) ?? from;
  up(last[0], last[1]);
}

export function hoverScene(x: number, y: number, target: Element = scene()): void {
  target.dispatchEvent(mouse("mousemove", x, y));
}

export function dblclick(target: Element, x: number, y: number, mods: Mods = {}): void {
  target.dispatchEvent(mouse("dblclick", x, y, mods));
}

/**
 * WebKit's double-click when the first press redrew the scene: the presses
 * and releases (the second release with detail 2), and no click or dblclick.
 */
export function pressTwiceRedrawn(target: Element, x: number, y: number): void {
  for (const detail of [1, 2]) {
    target.dispatchEvent(mouse("mousedown", x, y, { detail }));
    target.dispatchEvent(mouse("mouseup", x, y, { detail }));
  }
}

export function rightClick(target: Element, x: number, y: number): void {
  target.dispatchEvent(mouse("contextmenu", x, y, { button: 2 }));
}

/* ------------------------------------------------------------------ *
 * Menus
 * ------------------------------------------------------------------ */

/** The open menus, root first. */
export function menus(): HTMLElement[] {
  return $$(".pop");
}

/** Labels of the entries of the newest open menu. */
export function menuLabels(pop: HTMLElement = menus().at(-1)!): string[] {
  return $$("button[role^=menuitem]", pop).map((el) => $(".pop__label", el).textContent ?? "");
}

export function menuEntry(label: string, pop: HTMLElement = menus().at(-1)!): HTMLButtonElement {
  const found = $$("button[role^=menuitem]", pop).find((el) => $(".pop__label", el).textContent === label);
  if (!found) throw new Error(`no menu entry ${label} in [${menuLabels(pop).join(", ")}]`);
  return found as HTMLButtonElement;
}

/** Clicks through a path of labels: submenus first, the last entry runs. */
export async function choose(...path: string[]): Promise<void> {
  let pop = menus().at(-1)!;
  for (const label of path) {
    const entry = menuEntry(label, pop);
    click(entry);
    await settle(1);
    pop = menus().at(-1)!;
  }
}

export function closeMenus(): void {
  closeMenu();
}

export function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

export function clearToasts(): void {
  for (const el of $$("#toasts .toast")) el.remove();
}
