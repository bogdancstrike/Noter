/**
 * The graph view on a big graph (thousands of pages, from a generated
 * vault through the real workspaceGraph): drawn by level of detail
 * (only what the window shows, dots of one colour in one path, at most
 * 300 labels, no arrowheads zoomed out), hit-testing still finding the
 * dot under the pointer, and a graph opened again starting from where
 * its nodes settled.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, backend, boot, settle } from "../../test/app";
import { canvasState, ctx, idle, installCanvas, pointer } from "../../test/helpers/graph";
import { syntheticEntries } from "../../scripts/bench-graph";
import { buildWorkspace, workspaceGraph, type WorkspaceGraphOptions } from "../shared/workspaceindex";
import { BIG_GRAPH, closeGraph, forgetLayouts, openGraph } from "./graphview";

const entries = syntheticEntries(560, 5); // 1,680 pages: just over BIG_GRAPH
const ws = buildWorkspace(entries);

beforeAll(async () => {
  installCanvas();
  await boot();
  await settle();
});

afterEach(async () => {
  backend.reset();
  closeGraph();
  await settle();
});

function serve(): void {
  backend.on("workspaceGraph", (options: WorkspaceGraphOptions) => workspaceGraph(ws, { ...options, tags: false }));
}

/** The last frame's calls. */
function frame() {
  const calls = ctx().calls;
  let start = 0;
  for (let i = calls.length - 1; i >= 0; i -= 1) {
    if (calls[i]!.name === "clearRect") {
      start = i;
      break;
    }
  }
  return calls.slice(start);
}

const canvas = () => $("canvas.graph__canvas") as HTMLCanvasElement;

test("a big graph is drawn by level of detail", async () => {
  serve();
  forgetLayouts();
  openGraph({ scope: "vault", local: false, mode: "links" });
  await idle(8000);
  const calls = frame();
  const count = (name: string) => calls.filter((call) => call.name === name).length;
  expect(count("arc") + count("rect")).toBeGreaterThan(BIG_GRAPH);
  // One fill per colour and alpha, not one per dot.
  expect(count("fill")).toBeLessThan(200);
  expect(count("fillText")).toBeLessThanOrEqual(300);

  // Zoomed in (the + key, about the middle): what lies outside the window is not drawn.
  const before = count("arc") + count("rect");
  for (let i = 0; i < 10; i += 1) canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
  await idle(3000);
  const zoomed = frame();
  const dots = zoomed.filter((call) => call.name === "arc" || call.name === "rect").length;
  expect(dots).toBeLessThan(before / 2);
  expect(dots).toBeGreaterThan(0);
  // Every dot drawn lies near the window.
  const world = zoomed.find((call) => call.name === "setTransform" && (call.args[0] as number) !== 1)!;
  const [k, , , , vx, vy] = world.args as number[];
  const { width, height } = canvasState.box;
  for (const call of zoomed) {
    if (call.name !== "arc") continue;
    const [x, y] = call.args as number[];
    const sx = vx! + x! * k!;
    const sy = vy! + y! * k!;
    expect(sx).toBeGreaterThan(-200);
    expect(sx).toBeLessThan(width + 200);
    expect(sy).toBeGreaterThan(-200);
    expect(sy).toBeLessThan(height + 200);
  }
  // Hit-testing finds a dot under the pointer: the canvas says so.
  const arc = zoomed.find((call) => call.name === "arc")!;
  const [ax, ay] = arc.args as number[];
  canvas().dispatchEvent(pointer("pointermove", { x: vx! + ax! * k!, y: vy! + ay! * k! }));
  expect(canvas().classList.contains("graph__canvas--over")).toBe(true);
}, 30000);

test("a graph opened again starts where its nodes settled", async () => {
  serve();
  forgetLayouts();
  openGraph({ scope: "vault", local: false, mode: "links" });
  await idle(8000);
  const settledDots = frame()
    .filter((call) => call.name === "arc")
    .map((call) => (call.args as number[]).slice(0, 2).join(","));
  closeGraph();
  await settle();
  const contexts = canvasState.contexts.length;
  openGraph({ scope: "vault", local: false, mode: "links" });
  // The first frames: already the settled layout (it only settles in, barely moving).
  await settle(3);
  expect(canvasState.contexts.length).toBeGreaterThan(contexts);
  await idle(3000);
  const again = frame()
    .filter((call) => call.name === "arc")
    .map((call) => (call.args as number[]).slice(0, 2).map(Number));
  const before = new Set(settledDots);
  // Positions moved by at most a hair: compare rounded.
  const near = again.filter(([x, y]) => [...before].some((pair) => {
    const [bx, by] = pair.split(",").map(Number);
    return Math.abs(bx! - x!) < 2 && Math.abs(by! - y!) < 2;
  }));
  expect(again.length).toBeGreaterThan(0);
  expect(near.length / again.length).toBeGreaterThan(0.95);
}, 30000);
