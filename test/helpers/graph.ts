/**
 * Helpers for the graph view's tests (src/mainview/graphview*.test.ts,
 * graphblock.test.ts): a recording 2D context for the canvas happy-dom
 * lacks, a size for the canvas, a note with links, mentions, tags, an
 * embed and a board, and a way to find where a node was drawn.
 */
import { settle } from "../app";

export interface Call {
  name: string;
  args: unknown[];
}

/** A stand-in for CanvasRenderingContext2D: every call is recorded, properties are kept. */
export class FakeContext {
  calls: Call[] = [];
  globalAlpha = 1;
  strokeStyle: unknown = "#000";
  fillStyle: unknown = "#000";
  lineWidth = 1;
  font = "";
  lineJoin = "miter";
  textAlign = "start";
  textBaseline = "alphabetic";
  private record(name: string, args: unknown[]): void {
    this.calls.push({ name, args });
  }
  setTransform(...args: number[]) { this.record("setTransform", args); }
  clearRect(...args: number[]) { this.record("clearRect", args); }
  setLineDash(...args: unknown[]) { this.record("setLineDash", args); }
  beginPath() { this.record("beginPath", []); }
  closePath() { this.record("closePath", []); }
  moveTo(...args: number[]) { this.record("moveTo", args); }
  lineTo(...args: number[]) { this.record("lineTo", args); }
  stroke() { this.record("stroke", []); }
  fill() { this.record("fill", []); }
  arc(...args: number[]) { this.record("arc", args); }
  rect(...args: number[]) { this.record("rect", args); }
  strokeText(...args: unknown[]) { this.record("strokeText", args); }
  fillText(...args: unknown[]) { this.record("fillText", args); }
}

/** With `roundRect`, as recent engines have; `withoutRoundRect` makes the next contexts lack it. */
export class RoundContext extends FakeContext {
  roundRect(...args: number[]) {
    this.calls.push({ name: "roundRect", args });
  }
}

export const canvasState = {
  contexts: [] as FakeContext[],
  roundRect: true,
  box: { left: 0, top: 0, width: 800, height: 600 },
};

/** The context of the most recently made canvas. */
export function ctx(): FakeContext {
  const last = canvasState.contexts[canvasState.contexts.length - 1];
  if (!last) throw new Error("no canvas context was made");
  return last;
}

/** Gives canvases a recording 2D context and a size (happy-dom has neither). */
export function installCanvas(): void {
  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = function (this: HTMLCanvasElement) {
    const made = canvasState.roundRect ? new RoundContext() : new FakeContext();
    canvasState.contexts.push(made);
    return made;
  };
  proto.getBoundingClientRect = () => {
    const { left, top, width, height } = canvasState.box;
    return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON() {} };
  };
}

/** Lets the frame loop run until it stops drawing (the layout has settled). */
export async function idle(ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  let last = -1;
  let still = 0;
  while (Date.now() < end) {
    await settle(2);
    const count = canvasState.contexts.reduce((sum, c) => sum + c.calls.length, 0);
    if (count === last) {
      still += 1;
      if (still >= 4) return;
    } else still = 0;
    last = count;
  }
}

export interface Drawn {
  /** Screen position (canvas coordinates; the canvas sits at 0,0). */
  x: number;
  y: number;
  /** The label as drawn. */
  label: string;
}

/**
 * Where each labelled node was drawn in the last frame, by its label.
 * The dots are drawn in world space under `setTransform(k, 0, 0, k, x, y)`;
 * labels in screen space, centred under the dot (or beside it in a tree).
 */
export function drawnNodes(context: FakeContext = ctx()): Map<string, Drawn> {
  const calls = context.calls;
  // The last frame: from the last clearRect on.
  let start = -1;
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i]!.name === "clearRect") {
      start = i;
      break;
    }
  }
  const frame = start >= 0 ? calls.slice(start) : calls;
  const world = frame.find((call) => call.name === "setTransform" && (call.args[0] as number) !== 1)
    ?? frame.filter((call) => call.name === "setTransform")[1];
  const [k, , , , vx, vy] = (world?.args ?? [1, 0, 0, 1, 0, 0]) as number[];
  const centres: { x: number; y: number }[] = [];
  for (const call of frame) {
    const [a, b, c] = call.args as number[];
    if (call.name === "arc") centres.push({ x: vx! + a! * k!, y: vy! + b! * k! });
    else if (call.name === "roundRect" || call.name === "rect") centres.push({ x: vx! + (a! + c! / 2) * k!, y: vy! + (b! + c! / 2) * k! });
  }
  // Diamonds (blocks): moveTo(x, y - half) then lineTo(x + half, y)
  for (let i = 0; i < frame.length - 1; i++) {
    const a = frame[i]!;
    const b = frame[i + 1]!;
    if (a.name === "moveTo" && b.name === "lineTo" && frame[i + 2]?.name === "lineTo" && frame[i + 3]?.name === "lineTo" && frame[i + 4]?.name === "closePath") {
      const [x] = a.args as number[];
      const [, y] = b.args as number[];
      if (frame[i + 5]?.name === "fill") centres.push({ x: vx! + x! * k!, y: vy! + y! * k! });
    }
  }
  const out = new Map<string, Drawn>();
  for (const call of frame) {
    if (call.name !== "fillText") continue;
    const [label, lx, ly] = call.args as [string, number, number];
    // Centred label (force layouts): same x, below the dot.
    let best: { x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const c of centres) {
      const d = Math.abs(c.x - lx) < 0.01 && c.y <= ly ? ly - c.y : Math.abs(c.y - ly) < 0.01 ? Math.abs(c.x - lx) + 1000 : Infinity;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) out.set(label, { x: best.x, y: best.y, label });
  }
  return out;
}

/** Where the node labelled `label` was drawn (throws when it was not). */
export function nodeAt(label: string, context?: FakeContext): Drawn {
  const found = drawnNodes(context).get(label);
  if (!found) throw new Error(`no node labelled ${label}; drawn: ${[...drawnNodes(context).keys()].join(", ")}`);
  return found;
}

/** A pointer event (happy-dom's PointerEvent drops some fields: set them by hand). */
export function pointer(type: string, init: { x: number; y: number; id?: number; button?: number; shift?: boolean; ctrl?: boolean; pointerType?: string }): PointerEvent {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: init.x, clientY: init.y, button: init.button ?? 0, shiftKey: !!init.shift, ctrlKey: !!init.ctrl });
  Object.defineProperty(event, "pointerId", { value: init.id ?? 1 });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  Object.defineProperty(event, "clientX", { value: init.x });
  Object.defineProperty(event, "clientY", { value: init.y });
  Object.defineProperty(event, "button", { value: init.button ?? 0 });
  Object.defineProperty(event, "shiftKey", { value: !!init.shift });
  Object.defineProperty(event, "ctrlKey", { value: !!init.ctrl });
  return event;
}

/** A click on the canvas at a point: pointerdown then pointerup. */
export function tap(canvas: Element, x: number, y: number, init: { shift?: boolean; ctrl?: boolean } = {}): void {
  canvas.dispatchEvent(pointer("pointerdown", { x, y, ...init }));
  canvas.dispatchEvent(pointer("pointerup", { x, y, ...init }));
}

/* ------------------------------------------------------------------ *
 * A note to graph
 * ------------------------------------------------------------------ */

import { embedBlock, emptyDoc, newPage, paragraph } from "../../src/shared/document";
import { boardBlock, newCard } from "../../src/shared/kanban";
import type { DocPage, NoterDoc } from "../../src/shared/types";

function page(id: string, title: string, html: string, level = 0): DocPage {
  return { ...newPage(title, [paragraph(html)], "content", level), id };
}

/**
 * Alpha (project, created 2024) › Beta (links to Alpha… no: Alpha links
 * Beta, mentions Gamma); Beta carries #red/dark, embeds Gamma, and holds
 * a board whose card links [[Alpha]]; Gamma (project) is #blue; Delta is
 * an orphan with no tag; Epsilon is tagged #red only.
 */
export function sampleDoc(): NoterDoc {
  const doc = emptyDoc("Graph note");
  const alpha = page("pgA", "Alpha", `Goes to <a href="#pgB">Beta</a> and <a class="mention" href="#pgC">@Gamma</a> #red`);
  alpha.properties = [{ key: "created", type: "date", value: "2024-01-02" }];
  const beta = page("pgB", "Beta", `Child <span class="tag">red/dark</span> back to <a href="#pgA">Alpha</a>`, 1);
  const board = boardBlock("Tasks");
  board.cards.push({ ...newCard("See [[Alpha]]", board.columns[0]!.id) });
  beta.blocks.push({ ...embedBlock("pgC"), id: "emb1" }, board);
  const gamma = page("pgC", "Gamma", "Blue page #blue");
  gamma.properties = [{ key: "date", type: "date", value: "not a date" }];
  const delta = page("pgD", "Delta", "All alone");
  const epsilon = page("pgE", "", "Untitled but #red");
  doc.pages = [alpha, beta, gamma, delta, epsilon];
  return doc;
}
