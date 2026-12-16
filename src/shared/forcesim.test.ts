import { describe, expect, test } from "bun:test";
import { DEFAULT_FORCES, ForceSim, normalizeForces, repulsion, seededRandom, type SimLink } from "./forcesim";

/** A random graph: n nodes, about `perNode` links each, from a seed. */
function randomGraph(n: number, m: number, seed = 7): SimLink[] {
  const random = seededRandom(seed);
  const links: SimLink[] = [];
  for (let k = 0; k < m; k += 1) {
    const source = Math.floor(random() * n);
    const target = Math.floor(random() * n);
    if (source !== target) links.push({ source, target });
  }
  return links;
}

describe("seededRandom", () => {
  test("the same seed gives the same numbers, another seed others", () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const c = seededRandom(43);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
    for (const value of first) expect(value >= 0 && value < 1).toBe(true);
  });
});

describe("ForceSim", () => {
  test("is deterministic: same input and seed, same layout", () => {
    const links = randomGraph(200, 400);
    const one = new ForceSim(200, links, { seed: 3 });
    const two = new ForceSim(200, links, { seed: 3 });
    for (let i = 0; i < 120; i += 1) {
      one.tick();
      two.tick();
    }
    expect([...one.x]).toEqual([...two.x]);
    expect([...one.y]).toEqual([...two.y]);
  });

  test("coincident start points are split the same way for the same seed", () => {
    const zeros = new Array(10).fill(0);
    const one = new ForceSim(10, [], { seed: 9, x: zeros, y: zeros });
    const two = new ForceSim(10, [], { seed: 9, x: zeros, y: zeros });
    one.settle(50);
    two.settle(50);
    expect([...one.x]).toEqual([...two.x]);
    // And they did move apart.
    expect(new Set([...one.x].map((v) => v.toFixed(3))).size).toBeGreaterThan(1);
  });

  test("energy falls as it settles, and it stops", () => {
    const sim = new ForceSim(300, randomGraph(300, 600), { seed: 1 });
    for (let i = 0; i < 20; i += 1) sim.tick();
    const early = sim.energy();
    const ticks = sim.settle(1000);
    expect(sim.settled).toBe(true);
    expect(ticks).toBeLessThan(1000);
    expect(sim.energy()).toBeLessThan(early / 50);
  });

  test("a link settles near its rest length", () => {
    const sim = new ForceSim(2, [{ source: 0, target: 1 }], { params: { repel: 0, centre: 0, distance: 120 }, x: [0, 10], y: [0, 0] });
    sim.settle(2000);
    expect(Math.hypot(sim.x[1]! - sim.x[0]!, sim.y[1]! - sim.y[0]!)).toBeCloseTo(120, 0);
  });

  test("repulsion pushes unlinked nodes apart; the centre force keeps them near the middle", () => {
    const sim = new ForceSim(20, [], { seed: 2 });
    sim.settle();
    let far = 0;
    let near = Infinity;
    for (let i = 0; i < 20; i += 1) {
      far = Math.max(far, Math.hypot(sim.x[i]!, sim.y[i]!));
      for (let j = i + 1; j < 20; j += 1) near = Math.min(near, Math.hypot(sim.x[i]! - sim.x[j]!, sim.y[i]! - sim.y[j]!));
    }
    expect(near).toBeGreaterThan(10);
    expect(far).toBeLessThan(2000);
  });

  test("a fixed node stays where it is put; its neighbours follow it", () => {
    const sim = new ForceSim(3, [{ source: 0, target: 1 }, { source: 1, target: 2 }], { seed: 4 });
    sim.settle();
    sim.fixed[0] = 1;
    sim.x[0] = 2000;
    sim.y[0] = 0;
    sim.alphaTarget = 0.3;
    sim.reheat(0.3);
    for (let i = 0; i < 300; i += 1) sim.tick();
    expect(sim.x[0]).toBe(2000);
    expect(sim.x[1]!).toBeGreaterThan(1000);
    // Let go: it cools and stops.
    sim.alphaTarget = 0;
    sim.settle(1000);
    expect(sim.settled).toBe(true);
  });

  test("ignores self-links and links to nodes that are not there", () => {
    const sim = new ForceSim(3, [{ source: 0, target: 0 }, { source: 0, target: 7 }, { source: 1, target: 2 }]);
    expect(sim.linkCount).toBe(1);
    sim.settle(50);
    for (const v of sim.x) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("repulsion (Barnes-Hut)", () => {
  test("stays close to the exact sum", () => {
    const n = 800;
    const random = seededRandom(11);
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      xs[i] = (random() - 0.5) * 2000;
      ys[i] = (random() - 0.5) * 2000;
    }
    const exact = { x: new Float64Array(n), y: new Float64Array(n) };
    const approx = { x: new Float64Array(n), y: new Float64Array(n) };
    repulsion(xs, ys, n, 300, 0, exact.x, exact.y);
    repulsion(xs, ys, n, 300, 0.9, approx.x, approx.y);
    let error = 0;
    let size = 0;
    for (let i = 0; i < n; i += 1) {
      error += Math.hypot(exact.x[i]! - approx.x[i]!, exact.y[i]! - approx.y[i]!);
      size += Math.hypot(exact.x[i]!, exact.y[i]!);
    }
    // On average within a few per cent of the exact force.
    expect(error / size).toBeLessThan(0.05);
  });

  test("theta 0 is the brute-force pairwise sum", () => {
    const xs = new Float64Array([0, 10, 0, 50]);
    const ys = new Float64Array([0, 0, 20, 50]);
    const fx = new Float64Array(4);
    const fy = new Float64Array(4);
    repulsion(xs, ys, 4, 100, 0, fx, fy);
    for (let i = 0; i < 4; i += 1) {
      let ex = 0;
      let ey = 0;
      for (let j = 0; j < 4; j += 1) {
        if (i === j) continue;
        const dx = xs[i]! - xs[j]!;
        const dy = ys[i]! - ys[j]!;
        const d2 = dx * dx + dy * dy;
        ex += (dx * 100) / d2;
        ey += (dy * 100) / d2;
      }
      expect(fx[i]!).toBeCloseTo(ex, 9);
      expect(fy[i]!).toBeCloseTo(ey, 9);
    }
  });

  test("a thousand nodes and three thousand links tick quickly", () => {
    const sim = new ForceSim(1000, randomGraph(1000, 3000), { seed: 5 });
    const start = performance.now();
    for (let i = 0; i < 60; i += 1) sim.tick();
    const perTick = (performance.now() - start) / 60;
    // Generous, for slow CI machines: a frame is 16 ms.
    expect(perTick).toBeLessThan(8);
  });
});

describe("normalizeForces", () => {
  test("clamps, and fills in what is missing", () => {
    expect(normalizeForces(null)).toEqual(DEFAULT_FORCES);
    expect(normalizeForces({ centre: 5, repel: -1, link: "0.5", distance: "x" })).toEqual({ ...DEFAULT_FORCES, centre: 1, repel: 0, link: 0.5 });
  });
});
