/**
 * The WebAssembly physics (native/forcesim) against the script's
 * (shared/forcesim.ts): from the same start, the same positions and
 * velocities to the bit, tick after tick, through held nodes, slider
 * changes, coincident nodes (the seeded jiggle), reheats and settling.
 * Builds the module first when Rust and its wasm32 target are there;
 * skipped without them (the view then runs the script physics).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildForceWasm, FORCE_WASM } from "../../scripts/build-native";
import { syntheticGraph } from "../../scripts/bench-graph";
import { ForceSim, type SimLink, type SimOptions, type Simulation } from "./forcesim";
import { forceWasmReady, loadForceWasm, makeForceSim, unloadForceWasm, WasmForceSim } from "./forcesimwasm";

const built = buildForceWasm(() => {});
let ready = false;
beforeAll(async () => {
  ready = built && (await loadForceWasm(readFileSync(FORCE_WASM)));
});
afterAll(() => unloadForceWasm());

const maybe = built ? test : test.skip;

function same(a: Simulation, b: Simulation, what: string): void {
  for (const key of ["x", "y", "vx", "vy"] as const) {
    const left = a[key];
    const right = b[key];
    for (let i = 0; i < a.n; i += 1) {
      if (!Object.is(left[i], right[i])) throw new Error(`${what}: ${key}[${i}] ${left[i]} ≠ ${right[i]}`);
    }
  }
  expect(a.alpha).toBe(b.alpha);
}

function pair(n: number, links: SimLink[], options: SimOptions = {}): [ForceSim, Simulation] {
  const wasm = makeForceSim(n, links, options);
  expect(wasm).toBeInstanceOf(WasmForceSim);
  return [new ForceSim(n, links, options), wasm];
}

describe("the WebAssembly physics", () => {
  maybe("loads", () => {
    expect(ready).toBe(true);
    expect(forceWasmReady()).toBe(true);
  });

  for (const n of [1, 2, 50, 700, 3000]) {
    maybe(`${n} nodes: the script's positions to the bit, every tick`, () => {
      const links = syntheticGraph(n, n);
      const [ts, wasm] = pair(n, links, { seed: 3 });
      expect(wasm.linkCount).toBe(ts.linkCount);
      same(ts, wasm, "start");
      for (let t = 0; t < 120; t += 1) {
        ts.tick();
        wasm.tick();
        same(ts, wasm, `tick ${t}`);
      }
      expect(wasm.energy()).toBe(ts.energy());
    });
  }

  maybe("held nodes, dragged nodes, slider changes, theta 0 and a reheat", () => {
    const n = 400;
    const links = syntheticGraph(n, 11).map((link, i) => ({ ...link, distance: 1 + (i % 3) * 0.5, strength: i % 4 ? 1 : 0.3 }));
    const [ts, wasm] = pair(n, links, { seed: 9, params: { repel: 4, link: 0.6, distance: 60, centre: 0.2 } });
    for (const sim of [ts, wasm]) {
      sim.fixed[5] = 1;
      sim.fixed[77] = 1;
      sim.alphaTarget = 0.3;
    }
    for (let t = 0; t < 60; t += 1) {
      for (const sim of [ts, wasm]) {
        sim.x[5] = 10 * Math.sin(t);
        sim.y[5] = 10 * Math.cos(t);
        if (t === 20) sim.params = { centre: 1, repel: 20, link: 1, distance: 300 };
        if (t === 30) sim.theta = 0;
        if (t === 40) {
          sim.fixed[77] = 0;
          sim.alphaTarget = 0;
          sim.reheat(0.8);
        }
        sim.tick();
      }
      same(ts, wasm, `tick ${t}`);
    }
  });

  maybe("nodes on one spot are split by the same seeded jiggle", () => {
    const n = 40;
    const x = new Array(n).fill(3);
    const y = new Array(n).fill(-2);
    const links: SimLink[] = [{ source: 0, target: 1 }, { source: 1, target: 2 }, { source: 2, target: 2 }, { source: 3, target: 99 }];
    const [ts, wasm] = pair(n, links, { seed: 42, x, y });
    expect(wasm.linkCount).toBe(2);
    for (let t = 0; t < 30; t += 1) {
      ts.tick();
      wasm.tick();
      same(ts, wasm, `tick ${t}`);
    }
  });

  maybe("settles in the same number of ticks to the same layout", () => {
    const links = syntheticGraph(1200, 5);
    const [ts, wasm] = pair(1200, links, { seed: 1 });
    expect(wasm.settle(800)).toBe(ts.settle(800));
    same(ts, wasm, "settled");
    expect(wasm.settled).toBe(true);
  });

  maybe("its arrays are views that follow the module's memory as it grows", () => {
    const small = makeForceSim(10, []) as WasmForceSim;
    const before = small.x;
    // A big one grows the memory: the small one's old views are detached, its getters are not.
    const big = makeForceSim(200000, []) as WasmForceSim;
    big.tick();
    small.x[3] = 12.5;
    expect(small.x[3]).toBe(12.5);
    expect(before === small.x || before.length === 0).toBe(true);
    big.free();
    small.free();
    expect(() => small.x).toThrow();
    small.tick(); // a freed sim does nothing
  });

  test("without the module, makeForceSim gives the script sim", () => {
    const loaded = forceWasmReady();
    unloadForceWasm();
    expect(makeForceSim(3, [])).toBeInstanceOf(ForceSim);
    if (loaded) return loadForceWasm(readFileSync(FORCE_WASM)).then((ok) => expect(ok).toBe(true));
  });

  test("a broken module or no file is a fallback, not an error", async () => {
    const loaded = forceWasmReady();
    unloadForceWasm();
    expect(await loadForceWasm(new Uint8Array([0, 97, 115, 109, 9, 9]))).toBe(false);
    unloadForceWasm();
    // No page to fetch beside (the tests' location is not a views: or http: page): false.
    expect(await loadForceWasm()).toBe(false);
    unloadForceWasm();
    if (loaded) expect(await loadForceWasm(readFileSync(FORCE_WASM))).toBe(true);
  });
});
