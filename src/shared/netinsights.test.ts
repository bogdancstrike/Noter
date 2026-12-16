import { describe, expect, test } from "bun:test";
import { adjacency, betweenness, louvain, networkInsights } from "./netinsights";

/** Two cliques of `size` (0…size−1 and size…2size−1), joined by one edge between their last and first nodes. */
function twoCliques(size: number): [number, number][] {
  const edges: [number, number][] = [];
  for (const base of [0, size]) {
    for (let i = 0; i < size; i += 1) for (let j = i + 1; j < size; j += 1) edges.push([base + i, base + j]);
  }
  edges.push([size - 1, size]);
  return edges;
}

describe("network insights", () => {
  test("two cliques joined by one edge are two communities", () => {
    const result = networkInsights(10, twoCliques(5));
    expect(result.communities.length).toBe(2);
    const [a, b] = [result.community.slice(0, 5), result.community.slice(5)];
    expect(new Set(a).size).toBe(1);
    expect(new Set(b).size).toBe(1);
    expect(a[0]).not.toBe(b[0]);
    expect(result.modularity).toBeGreaterThan(0.3);
  });

  test("the bridge's ends have the highest betweenness", () => {
    const result = networkInsights(10, twoCliques(5));
    const ranked = result.betweenness.map((score, node) => ({ node, score })).sort((x, y) => y.score - x.score);
    expect(new Set([ranked[0]!.node, ranked[1]!.node])).toEqual(new Set([4, 5]));
    expect(ranked[0]!.score).toBe(1);
    expect(result.bridges.map((bridge) => bridge.node).sort()).toEqual([4, 5]);
  });

  test("the gap between the two clusters is found", () => {
    const result = networkInsights(10, twoCliques(5));
    expect(result.gaps.length).toBe(1);
    expect(result.gaps[0]).toMatchObject({ links: 1 });
    expect(result.gaps[0]!.ratio).toBeCloseTo(1 / 25);
  });

  test("density, hubs, components", () => {
    const result = networkInsights(11, twoCliques(5)); // node 10 isolated
    expect(result.edgeCount).toBe(21);
    expect(result.density).toBeCloseTo(42 / 110);
    expect(result.components).toBe(2);
    expect(result.hubs[0]!.degree).toBe(5);
    expect([4, 5]).toContain(result.hubs[0]!.node);
  });

  test("Brandes on a path: the middle carries every path", () => {
    const adj = adjacency(3, [
      [0, 1],
      [1, 2],
    ]);
    expect(betweenness(adj)).toEqual([0, 1, 0]);
  });

  test("sampling scales up and stays close on a large ring of cliques", () => {
    const edges: [number, number][] = [];
    const size = 4;
    const count = 30;
    for (let c = 0; c < count; c += 1) {
      const base = c * size;
      for (let i = 0; i < size; i += 1) for (let j = i + 1; j < size; j += 1) edges.push([base + i, base + j]);
      edges.push([base + size - 1, ((c + 1) % count) * size]);
    }
    const full = networkInsights(count * size, edges);
    const sampled = networkInsights(count * size, edges, { sampleAbove: 10, samples: 60 });
    expect(sampled.sampled).toBe(true);
    expect(full.sampled).toBe(false);
    expect(full.communities.length).toBeGreaterThanOrEqual(10);
    // The ring's connectors outrank the inner clique members either way.
    expect(sampled.betweenness[3]!).toBeGreaterThan(sampled.betweenness[1]!);
  });

  test("ignores self-loops, repeats and empty graphs", () => {
    expect(adjacency(2, [[0, 0], [0, 1], [1, 0]])).toEqual([[1], [0]]);
    const empty = networkInsights(0, []);
    expect(empty.communities).toEqual([]);
    expect(empty.density).toBe(0);
    expect(louvain(adjacency(3, []))).toEqual([0, 1, 2]);
  });
});
