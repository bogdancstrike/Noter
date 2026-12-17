import { describe, expect, test } from "bun:test";
import { networkInsights } from "./netinsights";

/** `count` cliques of `size` nodes; extra edges join them. */
function cliques(count: number, size: number, joins: [number, number][]): [number, number][] {
  const edges: [number, number][] = [];
  for (let c = 0; c < count; c += 1) {
    for (let i = 0; i < size; i += 1) for (let j = i + 1; j < size; j += 1) edges.push([c * size + i, c * size + j]);
  }
  return [...edges, ...joins];
}

describe("gaps between several clusters", () => {
  test("a chain of three clusters: the two ends are the widest gap", () => {
    // Clusters 0-4, 5-9, 10-14; the first and last only meet through the middle.
    const result = networkInsights(15, cliques(3, 5, [[4, 5], [9, 10]]));
    expect(result.communities.length).toBe(3);
    expect(result.gaps.length).toBe(3);
    const first = result.gaps[0]!;
    const ends = [result.community[0], result.community[14]].sort();
    expect([first.a, first.b].sort()).toEqual(ends as number[]);
    expect(first.links).toBe(0);
    expect(result.gaps.slice(1).every((gap) => gap.links === 1)).toBe(true);
    // The middle cluster's two bridge ends rank as bridges.
    expect(result.bridges.map((bridge) => bridge.node)).toEqual(expect.arrayContaining([4, 5, 9, 10]));
  });
});

describe("sampling with more samples than nodes", () => {
  test("uses every node as a source, so the numbers match the full run", () => {
    const edges = cliques(2, 5, [[4, 5]]);
    const full = networkInsights(10, edges);
    const sampled = networkInsights(10, edges, { sampleAbove: 3, samples: 1000 });
    expect(sampled.sampled).toBe(true);
    expect(sampled.betweenness).toEqual(full.betweenness);
  });
});
