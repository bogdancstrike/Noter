/**
 * The studio's right-click menus (studiomenus.ts): on a shape, on a
 * connector, on the empty canvas and on the palette, and the
 * ContextMenu key / Shift F10. Each test opens a fresh diagram, opens a
 * menu the way a person does (a right-click on the drawn SVG, a key),
 * clicks through it and checks the drawing in state.doc.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, until } from "../../test/app";
import {
  choose,
  clearToasts,
  closeMenus,
  drawn,
  hitOf,
  live,
  menuEntry,
  menuLabels,
  menus,
  openDiagram,
  rightClick,
  scene,
  toasts,
} from "../../test/helpers/studio";
import { endpointOn, freeEndpoint, makeLink, makeNode, makeZone } from "../shared/diagram";
import type { DiagramElement, LinkElement, NodeElement } from "../shared/types";
import { copySelection, selectOnly } from "./diagramops";
import { state } from "./state";

beforeAll(boot);
afterEach(() => {
  closeMenus();
  (document.activeElement as HTMLElement | null)?.blur?.();
  for (const box of $$("#modal-root .backdrop")) box.remove();
  clearToasts();
  backend.reset();
});

function byId<T extends DiagramElement = NodeElement>(id: string): T {
  return live().elements.find((element) => element.id === id) as T;
}

/** Right-click on an element's drawn shape (at its middle). */
function menuOn(id: string): string[] {
  const el = byId(id) as NodeElement;
  rightClick(hitOf(id), el.x + 5, el.y + 5);
  return menuLabels();
}

function menuOnCanvas(x = 900, y = 700): string[] {
  rightClick(scene(), x, y);
  return menuLabels();
}

test("a shape's menu: edit text, duplicate, clipboard, shape, colour, connect, order, lock, delete", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  const b = makeNode({ x: 400, y: 100, label: "Beta" });
  const c = makeNode({ x: 400, y: 400, label: "Beta" });
  await openDiagram(a, b, c);
  const labels = menuOn(a.id);
  expect([...state.dia.selection]).toEqual([a.id]);
  for (const label of ["Edit text", "Duplicate", "Cut", "Copy", "Paste", "Change shape", "Colour", "Connect to", "Order", "Lock", "Delete"]) {
    expect(labels).toContain(label);
  }
  // Nothing copied yet: Paste is off.
  expect(menuEntry("Paste").disabled).toBe(true);
  // Two shapes share a name: the second gets a number.
  click(menuEntry("Connect to"));
  await settle(1);
  expect(menuLabels()).toEqual(["Beta", "Beta (2)"]);
  await choose("Beta (2)");
  const link = live().elements.find((element) => element.kind === "link") as LinkElement;
  expect(link.from.nodeId).toBe(a.id);
  expect(link.to.nodeId).toBe(c.id);
});

test("Change shape, Colour and Order act on the picked shape", async () => {
  const a = makeNode({ x: 100, y: 100, shape: "round" });
  const b = makeNode({ x: 300, y: 100 });
  await openDiagram(a, b);
  menuOn(a.id);
  click(menuEntry("Change shape"));
  await settle(1);
  expect(menuLabels()).toEqual(["Basic", "Flowchart and data", "BPMN"]);
  await choose("Basic", "Decision");
  expect(byId(a.id).shape).toBe("diamond");

  menuOn(a.id);
  await choose("Colour");
  const hues = menuLabels();
  expect(hues.length).toBeGreaterThan(3);
  const before = JSON.stringify(byId(a.id));
  await choose(hues.at(-2)!);
  expect(JSON.stringify(byId(a.id))).not.toBe(before);

  // a is drawn first; "Bring to front" moves it last.
  expect(live().elements[0]!.id).toBe(a.id);
  menuOn(a.id);
  await choose("Order", "Bring to front");
  expect(live().elements.at(-1)!.id).toBe(a.id);
  menuOn(a.id);
  await choose("Order", "Send to back");
  expect(live().elements[0]!.id).toBe(a.id);
});

test("Duplicate, Copy then Paste, Cut and Delete", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  menuOn(a.id);
  await choose("Duplicate");
  expect(live().elements.filter((element) => element.kind === "node").length).toBe(2);

  selectOnly(a.id);
  menuOn(a.id);
  await choose("Copy");
  expect(toasts().join(" ")).toContain("Copied");
  menuOn(a.id);
  expect(menuEntry("Paste").disabled).toBe(false);
  await choose("Paste");
  expect(live().elements.filter((element) => element.kind === "node").length).toBe(3);

  menuOn(a.id);
  await choose("Cut");
  expect(live().elements.some((element) => element.id === a.id)).toBe(false);

  const b = live().elements[0]!;
  menuOn(b.id);
  await choose("Delete");
  expect(live().elements.some((element) => element.id === b.id)).toBe(false);
});

test("Edit text opens the inline editor on the shape", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  menuOn(a.id);
  await choose("Edit text");
  await settle(1);
  const inline = $("#inline") as HTMLTextAreaElement;
  expect(inline.value).toBe("Alpha");
  key("Escape", {}, inline);
  await settle(1);
});

test("several shapes: Align, Distribute, Group, Ungroup, Lock and Unlock", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 300, y: 160 });
  const c = makeNode({ x: 700, y: 220 });
  await openDiagram(a, b, c);
  state.dia.selection = new Set([a.id, b.id, c.id]);
  const labels = menuOn(a.id);
  expect(labels).toContain("Align");
  expect(labels).toContain("Distribute");
  expect(labels).toContain("Group");
  expect(labels).not.toContain("Edit text");
  expect(labels).not.toContain("Connect to");
  await choose("Align");
  await choose(menuLabels()[0]!);
  expect(new Set([byId(a.id).x, byId(b.id).x, byId(c.id).x]).size).toBe(1);

  state.dia.selection = new Set([a.id, b.id, c.id]);
  // Spread them out again, then distribute vertically.
  live().elements.forEach((element, i) => Object.assign(element, { y: [100, 130, 600][i] }));
  menuOn(a.id);
  await choose("Distribute", "Vertically");
  expect(byId(b.id).y).not.toBe(130);
  state.dia.selection = new Set([a.id, b.id, c.id]);
  menuOn(a.id);
  await choose("Distribute", "Horizontally");

  state.dia.selection = new Set([a.id, b.id, c.id]);
  menuOn(a.id);
  await choose("Group");
  expect(byId(a.id).group).toBeTruthy();
  expect(byId(b.id).group).toBe(byId(a.id).group);
  const grouped = menuOn(a.id);
  expect(grouped).toContain("Ungroup");
  expect(grouped).not.toContain("Group");
  await choose("Ungroup");
  expect(byId(a.id).group).toBeNull();

  state.dia.selection = new Set([a.id, b.id]);
  menuOn(a.id);
  await choose("Lock");
  expect(byId(a.id).locked).toBe(true);
  expect(byId(b.id).locked).toBe(true);
  // Locked shapes cannot be aligned: no Align now.
  const locked = menuOn(a.id);
  expect(locked).toContain("Unlock");
  expect(locked).not.toContain("Align");
  await choose("Unlock");
  expect(byId(a.id).locked).toBeFalsy();
});

test("a lone shape with nothing to connect to has Connect to switched off", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const z = makeZone({ x: 500, y: 400, w: 200, h: 150 });
  await openDiagram(a, z);
  menuOn(a.id);
  expect(menuEntry("Connect to").disabled).toBe(true);
  closeMenus();
  // A zone is no node: no Change shape.
  const zoneMenu = menuOn(z.id);
  expect(zoneMenu).not.toContain("Change shape");
  expect(zoneMenu).toContain("Colour");
});

test("a connector's menu: label, route, arrowheads, style, colour, reverse, clipboard, delete", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  const link = makeLink(endpointOn(a.id), endpointOn(b.id), { label: "uses" });
  await openDiagram(a, b, link);
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  const labels = menuLabels();
  for (const label of ["Edit label…", "Route", "Arrowheads", "Style", "Colour", "Reverse direction", "Cut", "Copy", "Delete"]) {
    expect(labels).toContain(label);
  }

  await choose("Route");
  expect(menuLabels()).toEqual(["Straight", "Elbow", "Curved", "Zigzag (WAN)"]);
  await choose("Curved");
  expect(byId<LinkElement>(link.id).router).toBe("curve");

  for (const [entry, start, end] of [
    ["At the start", "arrow", "none"],
    ["Both ends", "arrow", "arrow"],
    ["None", "none", "none"],
    ["At the end", "none", "arrow"],
  ] as const) {
    selectOnly(link.id);
    key("F10", { shift: true }, document.body);
    await settle(1);
    await choose("Arrowheads", entry);
    expect(byId<LinkElement>(link.id).arrowStart).toBe(start);
    expect(byId<LinkElement>(link.id).arrowEnd).toBe(end);
  }

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Arrowheads", "End style", "Dot");
  expect(byId<LinkElement>(link.id).arrowEnd).toBe("dot");
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Arrowheads", "Start style", "Crow's foot");
  const crow = menuLabels();
  expect(crow.length).toBeGreaterThan(0);
  await choose(crow[0]!);
  expect(byId<LinkElement>(link.id).arrowStart).not.toBe("none");

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Style");
  const style = menuLabels();
  expect(style).toContain("Bold");
  await choose("Bold");
  expect(byId<LinkElement>(link.id).strokeWidth).toBe(2.5);
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Style", style[0]!);
  expect(byId<LinkElement>(link.id).dash).toBeTruthy();

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Reverse direction");
  expect(byId<LinkElement>(link.id).from.nodeId).toBe(b.id);

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Copy");
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Cut");
  // A tied connector does not travel without its ends: it stays.
  expect(live().elements.some((element) => element.id === link.id)).toBe(true);
});

test("a loose connector's Cut takes it off the drawing, Copy keeps it", async () => {
  const loose = makeLink(freeEndpoint(100, 500), freeEndpoint(400, 500));
  await openDiagram(loose);
  selectOnly(loose.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Copy");
  expect(live().elements.length).toBe(1);
  selectOnly(loose.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Cut");
  expect(live().elements.length).toBe(0);
});

test("Edit label… asks for the connector's label; Enter or Save keep it, Cancel does not", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  const link = makeLink(endpointOn(a.id), endpointOn(b.id), { label: "uses" });
  await openDiagram(a, b, link);
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Edit label…");
  const input = $("#modal-root input[aria-label=Label]") as HTMLInputElement;
  expect(input.value).toBe("uses");
  input.value = "calls";
  key("Enter", {}, input);
  await settle(1);
  expect(byId<LinkElement>(link.id).label).toBe("calls");
  expect($$("#modal-root .modal").length).toBe(0);

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Edit label…");
  const again = $("#modal-root input[aria-label=Label]") as HTMLInputElement;
  again.value = "reads";
  click($$("#modal-root button").find((el) => el.textContent === "Save")!);
  await settle(1);
  expect(byId<LinkElement>(link.id).label).toBe("reads");

  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Edit label…");
  ($("#modal-root input[aria-label=Label]") as HTMLInputElement).value = "nope";
  click($$("#modal-root button").find((el) => el.textContent === "Cancel")!);
  await settle(1);
  expect(byId<LinkElement>(link.id).label).toBe("reads");

  // Unchanged and saved: nothing to undo for it.
  selectOnly(link.id);
  key("ContextMenu", {}, document.body);
  await settle(1);
  await choose("Edit label…");
  key("a", {}, $("#modal-root input[aria-label=Label]"));
  key("Enter", {}, $("#modal-root input[aria-label=Label]"));
  await settle(1);
  expect(byId<LinkElement>(link.id).label).toBe("reads");
});

test("two connectors: Edit label… is off", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 500, y: 100 });
  const one = makeLink(endpointOn(a.id), endpointOn(b.id));
  const two = makeLink(freeEndpoint(100, 500), freeEndpoint(400, 500));
  await openDiagram(a, b, one, two);
  state.dia.selection = new Set([one.id, two.id]);
  key("ContextMenu", {}, document.body);
  await settle(1);
  expect(menuEntry("Edit label…").disabled).toBe(true);
});

test("the empty canvas: paste here, add shapes and tools, select all, view, grid, layout", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  state.dia.selection = new Set([a.id]);
  const labels = menuOnCanvas(800, 600);
  // A right-click on nothing lets go of the selection.
  expect(state.dia.selection.size).toBe(0);
  for (const label of ["Paste here", "Add shape", "Select all", "Fit to screen", "Zoom", "Show grid", "Snap to grid", "Auto layout", "Export"]) {
    expect(labels).toContain(label);
  }

  await choose("Add shape", "Basic", "Ellipse");
  const ellipse = live().elements.find((element) => element.kind === "node" && element.shape === "ellipse") as NodeElement;
  expect(ellipse).toBeTruthy();
  // Named on the spot: the inline editor opens on it.
  await settle(1);
  key("Escape", {}, $("#inline"));
  await settle(1);

  for (const [tool, kind] of [
    ["Text", "text"],
    ["Zone", "zone"],
    ["Entity (table)", "entity"],
    ["Rack", "rack"],
    ["Legend", "legend"],
  ] as const) {
    const count = live().elements.length;
    state.dia.selection.clear();
    menuOnCanvas(800, 600);
    await choose("Add shape", tool);
    expect(live().elements.length).toBe(count + 1);
    expect(live().elements.some((element) => element.kind === kind || (kind === "text" && element.kind === "node"))).toBe(true);
    const inline = document.querySelector("#inline") as HTMLTextAreaElement | null;
    if (inline && inline.style.display !== "none") key("Escape", {}, inline);
    await settle(1);
  }

  state.dia.selection.clear();
  menuOnCanvas(800, 600);
  await choose("Select all");
  expect(state.dia.selection.size).toBe(live().elements.length);

  state.dia.selection.clear();
  const grid = live().canvas.showGrid;
  menuOnCanvas(800, 600);
  await choose("Show grid");
  expect(live().canvas.showGrid).toBe(!grid);
  const snap = live().canvas.snap;
  menuOnCanvas(800, 600);
  await choose("Snap to grid");
  expect(live().canvas.snap).toBe(!snap);

  for (const entry of ["Zoom in", "Zoom out", "Actual size", "Fit to screen"]) {
    menuOnCanvas(800, 600);
    await choose("Zoom", entry);
  }
  menuOnCanvas(800, 600);
  await choose("Zoom", "Actual size");
  expect(state.dia.zoom).toBe(1);
  menuOnCanvas(800, 600);
  await choose("Fit to screen");

  menuOnCanvas(800, 600);
  await choose("Auto layout");
  const layouts = menuLabels();
  expect(layouts).toContain("Shrink canvas to the drawing");
  await choose(layouts[0]!);
  menuOnCanvas(800, 600);
  await choose("Auto layout", "Shrink canvas to the drawing");
});

test("Paste here puts the copy at the clicked point", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  selectOnly(a.id);
  copySelection();
  state.dia.selection.clear();
  menuOnCanvas(700, 500);
  expect(menuEntry("Paste here").disabled).toBe(false);
  await choose("Paste here");
  const copies = live().elements.filter((element) => element.kind === "node" && element.id !== a.id) as NodeElement[];
  expect(copies.length).toBe(1);
  expect(copies[0]!.x).toBeGreaterThan(400);
});

test("an empty diagram has Select all switched off", async () => {
  await openDiagram();
  menuOnCanvas(400, 300);
  expect(menuEntry("Select all").disabled).toBe(true);
});

test("Export: SVG goes to the save dialog under the caption's name; PNG that cannot be drawn says so", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  const block = state.doc.pages.flatMap((page) => page.blocks).find((b) => b.id === state.dia.blockId);
  if (block && block.kind === "diagram") block.caption = "My: net/work";
  backend.on("exportImage", () => ({ cancelled: false, message: "Saved diagram" }));
  menuOnCanvas();
  await choose("Export", "Save as SVG…");
  await until(() => backend.callsTo("exportImage").length);
  const call = backend.callsTo("exportImage")[0];
  expect(call.format).toBe("svg");
  expect(call.filename).toBe("My- net-work.svg");
  expect(call.data).toContain("<svg");
  await until(() => toasts().join(" ").includes("Saved diagram"));

  backend.on("exportImage", () => ({ cancelled: true, message: "" }));
  if (block && block.kind === "diagram") block.caption = "";
  menuOnCanvas();
  await choose("Export", "Save as SVG…");
  await until(() => toasts().join(" ").includes("Export cancelled"));
  expect(backend.callsTo("exportImage").at(-1).filename).toBe("diagram.svg");

  menuOnCanvas();
  await choose("Export", "Save as PNG…");
  await until(() => toasts().length > 1);
});

test("Copy SVG markup writes the drawing to the clipboard, or says the clipboard is missing", async () => {
  const a = makeNode({ x: 100, y: 100, label: "Alpha" });
  await openDiagram(a);
  const written: string[] = [];
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void written.push(text) },
  });
  try {
    menuOnCanvas();
    await choose("Export", "Copy SVG markup");
    await until(() => toasts().join(" ").includes("SVG copied"));
    expect(written[0]).toContain("<svg");

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error("denied")) },
    });
    menuOnCanvas();
    await choose("Export", "Copy SVG markup");
    await until(() => toasts().join(" ").includes("clipboard is not available"));
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  }
});

test("the palette's menu adds the item at the view's centre, or reshapes the picked nodes", async () => {
  const a = makeNode({ x: 100, y: 100, shape: "round" });
  await openDiagram(a);
  await settle(1);
  const diamond = $('#palette button.shape[aria-label="Decision"]');
  diamond.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }));
  expect(menuLabels()).toEqual(["Add decision to canvas"]);
  const count = live().elements.length;
  await choose("Add decision to canvas");
  expect(live().elements.length).toBe(count + 1);

  selectOnly(a.id);
  await settle(1);
  $('#palette button.shape[aria-label="Decision"]').dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
  );
  expect(menuLabels()).toContain("Make the selection decision");
  await choose("Make the selection decision");
  expect(byId(a.id).shape).toBe("diamond");

  // A right-click on the palette but off any item: no menu.
  closeMenus();
  $("#palette").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  expect(menus().length).toBe(0);
});

test("the menu key opens the selection's menu at its middle, and stays out of text fields and dialogs", async () => {
  const a = makeNode({ x: 100, y: 100 });
  await openDiagram(a);
  selectOnly(a.id);
  expect(key("ContextMenu", {}, document.body)).toBe(false);
  await settle(1);
  expect(menuLabels()).toContain("Duplicate");
  closeMenus();

  // Nothing picked: the canvas menu.
  state.dia.selection.clear();
  key("F10", { shift: true }, document.body);
  await settle(1);
  expect(menuLabels()).toContain("Add shape");
  closeMenus();

  // F10 alone, or other keys: nothing.
  key("F10", {}, document.body);
  expect(menus().length).toBe(0);

  const field = document.createElement("input");
  document.body.appendChild(field);
  field.focus();
  key("ContextMenu", {}, field);
  expect(menus().length).toBe(0);
  field.remove();

  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";
  $("#modal-root").appendChild(backdrop);
  key("ContextMenu", {}, document.body);
  expect(menus().length).toBe(0);
  backdrop.remove();
});

test("with the studio closed, the menu key and a canvas right-click do nothing", async () => {
  const a = makeNode({ x: 100, y: 100 });
  await openDiagram(a);
  const { studio } = await import("./state");
  studio.close();
  await settle(1);
  key("ContextMenu", {}, document.body);
  expect(menus().length).toBe(0);
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  $("#canvas").dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
});

test("a right-click on a shape outside the selection picks it alone", async () => {
  const a = makeNode({ x: 100, y: 100 });
  const b = makeNode({ x: 400, y: 100 });
  await openDiagram(a, b);
  state.dia.selection = new Set([a.id]);
  menuOn(b.id);
  expect([...state.dia.selection]).toEqual([b.id]);
  expect(drawn(b.id)).toBeTruthy();
});
