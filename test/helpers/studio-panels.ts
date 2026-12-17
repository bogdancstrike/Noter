/**
 * Shared set-up for the studio side-panel tests (inspector, palette,
 * rack and network panels).
 *
 * Rather than booting all of index.ts (which pulls in every view of the
 * app), this mounts just the studio — its palette, canvas, inspector and
 * bar — from index.html's real markup, wired to the real state module
 * exactly as index.ts wires them. A diagram block with the given
 * elements is put on the current page and opened.
 */
import { bodyHtml, settle } from "../app";
import { findBlock } from "../../src/shared/document";
import type { Diagram, DiagramElement } from "../../src/shared/types";
import { mountCanvas, paintCanvas } from "../../src/mainview/canvas";
import { mountInspector, paintInspector } from "../../src/mainview/inspector";
import { mountPalette, paintPalette } from "../../src/mainview/palette";
import { blocks, paint, setPainter, state, studio } from "../../src/mainview/state";
import { mountStudio, paintStudio } from "../../src/mainview/studio";

let mounted = false;

function mount(): void {
  if (mounted) return;
  mounted = true;
  document.body.innerHTML = bodyHtml();
  mountPalette(document.getElementById("palette")!);
  mountCanvas(document.getElementById("canvas")!);
  mountInspector(document.getElementById("inspector")!);
  mountStudio(document.getElementById("studio")!, document.getElementById("studio-bar")!);
  setPainter("doc", paintStudio);
  setPainter("canvas", () => {
    paintStudio();
    paintCanvas();
  });
  setPainter("palette", paintPalette);
  setPainter("inspector", paintInspector);
}

export async function openStudio(elements: DiagramElement[] = []): Promise<Diagram> {
  mount();
  if (state.dia.blockId) studio.close();
  const id = blocks.insert("diagram");
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "diagram") throw new Error("no diagram block");
  site.block.diagram.elements = elements;
  site.block.diagram.canvas.autoFit = false;
  studio.open(id);
  await settle(1);
  return site.block.diagram;
}

/** The live diagram the studio has open (re-read after undo etc.). */
export function current(): Diagram {
  const site = findBlock(state.doc, state.dia.blockId);
  if (!site || site.block.kind !== "diagram") throw new Error("studio is not open");
  return site.block.diagram;
}

/** Selects exactly these ids and repaints the side panels. */
export function pick(...ids: string[]): void {
  state.dia.selection = new Set(ids);
  paint("inspector", "palette");
}

export const inspector = (): HTMLElement => document.getElementById("inspector")!;
export const palette = (): HTMLElement => document.getElementById("palette")!;

/** A panel (details.panel) by its title text, inside `root`. */
export function panelTitled(title: string | RegExp, root: ParentNode = inspector()): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>("details.panel")].find((el) => {
    const text = el.querySelector("summary")?.textContent ?? "";
    return typeof title === "string" ? text === title : title.test(text);
  });
  if (!found) {
    const all = [...root.querySelectorAll("details.panel > summary")].map((s) => s.textContent).join(", ");
    throw new Error(`no panel titled ${title} (have: ${all})`);
  }
  return found;
}

/** The button inside `root` whose text (or title) is exactly `text`. */
export function button(text: string, root: ParentNode = inspector()): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => (el.textContent ?? "").trim() === text || el.title === text,
  );
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

/** The control inside the .field whose label is exactly `label`. */
export function control<T extends HTMLElement = HTMLInputElement>(label: string, root: ParentNode = inspector()): T {
  const found = [...root.querySelectorAll<HTMLElement>(".field")].find(
    (el) => el.querySelector(":scope > label")?.textContent === label,
  );
  const ctl = found?.querySelector<T>("input, select, textarea, .segmented, .swatches");
  if (!ctl) throw new Error(`no field ${label}`);
  return ctl;
}

/** Drags a slider: input then change, as a pointer would. */
export function slide(label: string, value: number, root: ParentNode = inspector()): void {
  const input = control(label, root);
  input.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  input.value = String(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Types into a live field: focus, value, input, blur. */
export function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.dispatchEvent(new Event("focus"));
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("blur"));
}

/** Picks an option of a select and fires change. */
export function choose(el: HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Sets a colour input: input (live) then change (commit). */
export function colour(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
