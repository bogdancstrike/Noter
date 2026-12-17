import { describe, expect, test } from "bun:test";
import { emptyDiagram, endpointOn, makeLink, makeNode } from "./diagram";
import { autoLayout } from "./layout";
import type { Diagram, NodeElement } from "./types";

function family(): Diagram {
  const diagram = emptyDiagram();
  diagram.canvas.snap = false;
  for (const id of ["root", "left", "right", "leaf"]) diagram.elements.push(makeNode({ id, w: 100, h: 50 }));
  diagram.elements.push(
    makeLink(endpointOn("root"), endpointOn("left")),
    makeLink(endpointOn("root"), endpointOn("right")),
    makeLink(endpointOn("left"), endpointOn("leaf")),
  );
  return diagram;
}

const at = (diagram: Diagram, id: string) => diagram.elements.find((element) => element.id === id) as NodeElement;

describe("autoLayout trees and rings", () => {
  test("a top-down tree puts each parent above its children", () => {
    const diagram = family();
    expect(autoLayout(diagram, "tree-tb")).toBe(true);
    expect(at(diagram, "root").y).toBeLessThan(at(diagram, "left").y);
    expect(at(diagram, "left").y).toBeLessThan(at(diagram, "leaf").y);
    expect(at(diagram, "left").y).toBe(at(diagram, "right").y);
  });

  test("a left-right tree puts each parent left of its children", () => {
    const diagram = family();
    autoLayout(diagram, "tree-lr");
    expect(at(diagram, "root").x).toBeLessThan(at(diagram, "left").x);
    expect(at(diagram, "left").x).toBeLessThan(at(diagram, "leaf").x);
  });

  test("a circle sets every node on one ring around the same centre", () => {
    const diagram = family();
    autoLayout(diagram, "circle", { nodeGap: 20 });
    const centres = ["root", "left", "right", "leaf"].map((id) => {
      const node = at(diagram, id);
      return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
    });
    const mid = { x: centres.reduce((sum, p) => sum + p.x, 0) / 4, y: centres.reduce((sum, p) => sum + p.y, 0) / 4 };
    const radii = centres.map((p) => Math.hypot(p.x - mid.x, p.y - mid.y));
    for (const radius of radii) expect(Math.abs(radius - 160)).toBeLessThan(2);
    // Four nodes a quarter-turn apart: top to bottom is the diameter.
    const ys = centres.map((p) => p.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(320, -1);
  });

  test("a grid lays nodes out in rows of the square root of their number", () => {
    const diagram = family();
    autoLayout(diagram, "grid", { nodeGap: 10 });
    const spots = ["root", "left", "right", "leaf"].map((id) => `${at(diagram, id).x},${at(diagram, id).y}`);
    expect(new Set(spots).size).toBe(4);
    const xs = new Set(["root", "left", "right", "leaf"].map((id) => at(diagram, id).x));
    const ys = new Set(["root", "left", "right", "leaf"].map((id) => at(diagram, id).y));
    expect(xs.size).toBe(2);
    expect(ys.size).toBe(2);
  });
});
