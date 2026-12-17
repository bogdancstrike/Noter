import { describe, expect, test } from "bun:test";
import { ForceSim, makeQuadTree, repulsion } from "./forcesim";

describe("forcesim edge cases", () => {
  test("repulsion over no nodes leaves the forces alone, with a reused tree", () => {
    const fx = new Float64Array(0);
    const fy = new Float64Array(0);
    const tree = makeQuadTree();
    repulsion(new Float64Array(0), new Float64Array(0), 0, 30, 0.9, fx, fy, tree);
    expect(fx.length).toBe(0);
    // The same tree serves a later, non-empty pass.
    const xs = Float64Array.of(0, 10);
    const ys = Float64Array.of(0, 0);
    const gx = new Float64Array(2);
    const gy = new Float64Array(2);
    repulsion(xs, ys, 2, 30, 0.9, gx, gy, tree);
    expect(gx[0]).toBeLessThan(0);
    expect(gx[1]).toBeGreaterThan(0);
  });

  test("a link between two nodes on the same spot still pulls them apart to its rest length", () => {
    const sim = new ForceSim(2, [{ source: 0, target: 1, distance: 50 }], { x: [5, 5], y: [5, 5], params: { centre: 0, repel: 0, link: 1, distance: 50 } });
    sim.tick();
    expect(Number.isFinite(sim.x[0]!) && Number.isFinite(sim.x[1]!)).toBe(true);
    const gap = () => Math.hypot(sim.x[1]! - sim.x[0]!, sim.y[1]! - sim.y[0]!);
    expect(gap()).toBeGreaterThan(0);
    for (let k = 0; k < 200; k += 1) sim.tick();
    expect(gap()).toBeGreaterThan(1);
  });
});
