/**
 * Dragging palette items onto the studio canvas (studiodrag.ts) and the
 * studio's shapes as platform items (studioitems.ts): a press that
 * travels becomes a drag with a ghost and a drop outline, letting go
 * over the canvas adds the item there, Escape and pointercancel drop
 * it; two picked shapes become the app's Selection; reveal at a shape
 * opens the studio on it.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, boot, click, key, settle, until } from "../../test/app";
import { live, openDiagram } from "../../test/helpers/studio";
import { endpointOn, makeLink, makeNode } from "../shared/diagram";
import type { DiagramElement, NodeElement } from "../shared/types";
import { selectOnly, type PaletteItem } from "./diagramops";
import { reveal } from "./reveal";
import { clearSelection, select, selection, selectionSource } from "./selection";
import { paint, state, studio, tabs } from "./state";
import { addAtViewCentre, itemLabel, makeDraggable, paletteItemAt, selectionIsJustAdded } from "./studiodrag";
import { shapeRefs, syncStudioPick } from "./studioitems";

beforeAll(boot);
afterEach(() => {
  pointer("pointercancel", 0, 0);
  for (const el of $$(".test-source")) el.remove();
});

function pointer(type: string, x: number, y: number, init: PointerEventInit = {}, target: EventTarget = window): PointerEvent {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, button: 0, ...init });
  target.dispatchEvent(event);
  return event;
}

/** A palette-like button for any item, with a picture, in the page. */
function source(item: PaletteItem, picture = true): HTMLButtonElement {
  const button = document.createElement("button");
  button.className = "test-source";
  if (picture) button.innerHTML = `<svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg>`;
  document.body.appendChild(button);
  makeDraggable(button, item);
  return button;
}

function ghost(): HTMLElement | null {
  return document.querySelector(".studio-ghost");
}

function nodes(): NodeElement[] {
  return live().elements.filter((element): element is NodeElement => element.kind === "node");
}

/* ------------------------------------------------------------------ *
 * studiodrag
 * ------------------------------------------------------------------ */

test("item labels name shapes, icons and tools", () => {
  expect(itemLabel({ kind: "shape", shape: "diamond" })).toBe("Decision");
  expect(itemLabel({ kind: "icon", icon: "iso:router" })).toBe("Router");
  expect(itemLabel({ kind: "icon", icon: "no:such-icon" })).toBe("Icon");
  expect(itemLabel({ kind: "tool", tool: "zone" })).toBe("Zone");
  expect(itemLabel({ kind: "tool", tool: "legend" })).toBe("Legend");
});

test("dragging a palette shape onto the canvas drops it under the pointer, with a ghost on the way", async () => {
  await openDiagram();
  const button = $('#palette button.shape[aria-label="Decision"]');
  expect(paletteItemAt(button.querySelector("svg") ?? button)).toEqual({ kind: "shape", shape: "diamond" });
  pointer("pointerdown", 10, 10, {}, button);
  // A small wobble is still a click.
  pointer("pointermove", 12, 11);
  expect(ghost()).toBeNull();
  // Another pointer moving is not this drag.
  pointer("pointermove", 400, 400, { pointerId: 2 });
  expect(ghost()).toBeNull();
  pointer("pointermove", 300, 250);
  expect(ghost()).not.toBeNull();
  expect(document.body.classList.contains("studio-dragging")).toBe(true);
  expect(ghost()!.textContent).toContain("Decision");
  expect(ghost()!.classList.contains("studio-ghost--over")).toBe(true);
  expect(ghost()!.style.transform).toBe("translate(312px, 262px)");
  // Off the canvas: no outline, the ghost says so.
  pointer("pointermove", 5000, 5000);
  expect(ghost()!.classList.contains("studio-ghost--over")).toBe(false);
  pointer("pointermove", 300, 250);
  const up = pointer("pointerup", 300, 250);
  expect(up.defaultPrevented).toBe(false);
  expect(ghost()).toBeNull();
  expect(document.body.classList.contains("studio-dragging")).toBe(false);
  const added = nodes();
  expect(added.length).toBe(1);
  expect(added[0]!.shape).toBe("diamond");
  // The click that follows the release is the drag's, not the button's.
  const before = state.dia.shape;
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
  button.dispatchEvent(clickEvent);
  expect(clickEvent.defaultPrevented).toBe(true);
  expect(state.dia.shape).toBe(before);
  // The dropped one is just added: a click on another shape adds a second, leaving the first a diamond.
  expect(selectionIsJustAdded()).toBe(true);
  await new Promise((done) => setTimeout(done, 1));
  click($('#palette button.shape[aria-label="Rectangle"]'));
  expect(nodes().map((node) => node.shape)).toEqual(["diamond", "rect"]);
});

test("a press that does not travel is the button's own click", async () => {
  await openDiagram();
  const button = $('#palette button.shape[aria-label="Decision"]');
  pointer("pointerdown", 10, 10, {}, button);
  pointer("pointerup", 10, 10);
  expect(nodes().length).toBe(0);
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
  button.dispatchEvent(clickEvent);
  expect(clickEvent.defaultPrevented).toBe(false);
  // A right-button press starts nothing.
  pointer("pointerdown", 10, 10, { button: 2 }, button);
  pointer("pointermove", 300, 300);
  expect(ghost()).toBeNull();
});

test("letting go off the canvas places nothing; the stray click is forgotten after a tick", async () => {
  await openDiagram();
  const button = source({ kind: "shape", shape: "round" }, false);
  // A pointer that cannot be captured (a synthetic one) still drags.
  button.setPointerCapture = () => {
    throw new Error("not a live pointer");
  };
  button.releasePointerCapture = () => {
    throw new Error("not captured");
  };
  expect(paletteItemAt(document.body)).toBeNull();
  pointer("pointerdown", 10, 10, {}, button);
  pointer("pointermove", 4000, 4000);
  expect(ghost()).not.toBeNull();
  // No picture on the source: the ghost has only its name.
  expect(ghost()!.querySelector(".studio-ghost__art")).toBeNull();
  pointer("pointerup", 4000, 4000);
  expect(nodes().length).toBe(0);
  await settle(2);
  const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
  button.dispatchEvent(clickEvent);
  expect(clickEvent.defaultPrevented).toBe(false);
});

test("Escape and pointercancel drop a drag without placing anything", async () => {
  await openDiagram();
  const button = source({ kind: "tool", tool: "zone" });
  pointer("pointerdown", 10, 10, {}, button);
  pointer("pointermove", 200, 200);
  expect(ghost()).not.toBeNull();
  expect(key("Escape", {}, document.body)).toBe(false);
  expect(ghost()).toBeNull();
  pointer("pointerup", 200, 200);
  expect(live().elements.length).toBe(0);

  pointer("pointerdown", 10, 10, {}, button);
  pointer("pointermove", 200, 200);
  pointer("pointercancel", 200, 200);
  expect(ghost()).toBeNull();
  pointer("pointerup", 200, 200);
  expect(live().elements.length).toBe(0);
});

test("every kind of item can be dragged on, each sized for its outline", async () => {
  const items: PaletteItem[] = [
    { kind: "icon", icon: "iso:router" },
    { kind: "icon", icon: "lucide:star" },
    { kind: "tool", tool: "node" },
    { kind: "tool", tool: "text" },
    { kind: "tool", tool: "zone" },
    { kind: "tool", tool: "entity" },
    { kind: "tool", tool: "rack" },
    { kind: "tool", tool: "legend" },
  ];
  await openDiagram();
  for (const [i, item] of items.entries()) {
    if (item.kind === "tool" && item.tool === "node") state.dia.icon = i % 2 ? "iso:switch" : null;
    const button = source(item);
    const count = live().elements.length;
    pointer("pointerdown", 10, 10, {}, button);
    pointer("pointermove", 100 + i * 10, 100);
    expect(ghost()).not.toBeNull();
    pointer("pointerup", 100 + i * 10, 100);
    expect(live().elements.length).toBeGreaterThanOrEqual(count + 1);
    button.remove();
  }
  // A node tool with a network icon picked drops a device.
  state.dia.icon = "iso:switch";
  const nodeTool = source({ kind: "tool", tool: "node" });
  pointer("pointerdown", 10, 10, {}, nodeTool);
  pointer("pointermove", 600, 500);
  pointer("pointerup", 600, 500);
  state.dia.icon = null;
  const kinds = new Set(live().elements.map((element) => element.kind));
  for (const kind of ["node", "zone", "entity", "rack", "legend"]) expect(kinds.has(kind as DiagramElement["kind"])).toBe(true);
});

test("Add to canvas puts the item in the view's middle; again straight away steps it down and right", async () => {
  await openDiagram();
  addAtViewCentre({ kind: "shape", shape: "rect" });
  const [first] = nodes();
  expect(first).toBeTruthy();
  expect(selectionIsJustAdded()).toBe(true);
  addAtViewCentre({ kind: "shape", shape: "rect" });
  const second = nodes().find((node) => node.id !== first!.id)!;
  expect(second.x - first!.x).toBe(30);
  expect(second.y - first!.y).toBe(30);
  state.dia.selection.clear();
  expect(selectionIsJustAdded()).toBe(false);

  studio.close();
  addAtViewCentre({ kind: "shape", shape: "rect" });
  expect(state.dia.blockId).toBeNull();
});

/* ------------------------------------------------------------------ *
 * studioitems
 * ------------------------------------------------------------------ */

test("shape refs: picked shapes are block refs with an item; an unlabelled connector is left out", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  const b = makeNode({ x: 400, y: 100, label: "Beta" });
  const line = makeLink(endpointOn(a.id), endpointOn(b.id), { label: "" });
  await openDiagram(a, b, line);
  const refs = shapeRefs([a.id, line.id, b.id]);
  expect(refs.map((ref) => (ref.kind === "block" ? ref.item : null))).toEqual([a.id, b.id]);
  expect(refs[0]).toMatchObject({ kind: "block", blockId: state.dia.blockId, note: { noteId: tabs.activeId() } });
  studio.close();
  expect(shapeRefs([a.id])).toEqual([]);
});

test("two picked shapes or more are the app's Selection; picking one, or emptying it elsewhere, lets go", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  const b = makeNode({ x: 400, y: 100, label: "Beta" });
  const c = makeNode({ x: 400, y: 400, label: "Gamma" });
  await openDiagram(a, b, c);
  state.dia.selection = new Set([a.id, b.id]);
  paint("canvas");
  syncStudioPick();
  expect(selectionSource()).toBe("studio");
  expect(selection().length).toBe(2);
  // Unchanged: not copied again.
  syncStudioPick();
  expect(selection().length).toBe(2);

  selectOnly(a.id);
  syncStudioPick();
  expect(selection().length).toBe(0);

  state.dia.selection = new Set([a.id, b.id, c.id]);
  syncStudioPick();
  expect(selection().length).toBe(3);
  // The Selection taken over by something else: the studio stops mirroring and lets its pick go.
  select([{ kind: "note", note: { path: null, noteId: tabs.activeId() } }] as never, { from: "explorer" as never, mode: "replace" });
  await settle(1);
  expect(state.dia.selection.size).toBe(0);

  // A change of Selection that still holds this diagram's shapes keeps the pick.
  state.dia.selection = new Set([a.id, b.id]);
  syncStudioPick();
  select(shapeRefs([a.id, b.id]), { from: "explorer" as never, mode: "replace" });
  expect(state.dia.selection.size).toBe(2);
  clearSelection("app");
  expect(state.dia.selection.size).toBe(0);
  // Not mirroring now: a further change leaves a lone pick alone.
  selectOnly(a.id);
  clearSelection("app");
  expect(state.dia.selection.size).toBe(1);
});

test("reveal at a shape opens the studio on its diagram with the shape picked", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  const b = makeNode({ x: 700, y: 600, label: "Beta" });
  await openDiagram(a, b);
  const blockId = state.dia.blockId!;
  const [ref] = shapeRefs([b.id]);
  studio.close();
  expect(state.dia.blockId).toBeNull();
  expect(await reveal(ref!)).toBe(true);
  expect(state.dia.blockId).toBe(blockId);
  expect([...state.dia.selection]).toEqual([b.id]);
  // Already open: it stays, the pick moves.
  const [refA] = shapeRefs([a.id]);
  expect(await reveal(refA!)).toBe(true);
  expect([...state.dia.selection]).toEqual([a.id]);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await settle(2);
  // A shape that is gone: the reveal falls back to the block.
  const gone = { ...refA!, item: "no-such-shape" };
  studio.close();
  expect(await reveal(gone)).toBe(true);
  expect(state.dia.blockId).toBeNull();
  await until(() => document.querySelector(`.blk[data-block="${blockId}"]`), 2000, "the diagram block");
});
