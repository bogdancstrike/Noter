/**
 * Network-science insights over a graph of pages (docs/PLATFORM.md,
 * Analytics › Network; in the spirit of InfraNodus): which pages form
 * communities, which ones hold the network together, and where two
 * large clusters barely touch (a "gap": an idea worth connecting).
 *
 *   communities   Louvain (local moving + aggregation, repeated until
 *                 modularity stops rising), deterministic: nodes are
 *                 visited in index order, ties keep the current
 *                 community, else take the lowest id
 *   betweenness   Brandes' algorithm on the undirected, unweighted graph;
 *                 above `sampleAbove` nodes it runs from an evenly spaced
 *                 sample of sources and scales up (O(V·E) is too slow
 *                 for thousands of pages on every open)
 *   hubs          the most connected nodes (degree)
 *   bridges       nodes with neighbours in two or more communities, by
 *                 betweenness: the pages that join clusters
 *   gaps          pairs of communities (each at least `minGapSize`
 *                 nodes) with the fewest links between them for their
 *                 sizes
 *   density       2E / (V(V − 1))
 *
 * Input is node count plus edges as index pairs; direction is ignored,
 * self-loops and repeats are dropped. DOM-free and pure.
 */

export interface NetworkOptions {
  /** How many hubs, bridges and gaps to list. Default 10. */
  top?: number;
  /** Sample betweenness sources above this many nodes. Default 2000. */
  sampleAbove?: number;
  /** Sources used when sampling. Default 300. */
  samples?: number;
  /** Communities smaller than this are not considered for gaps. Default 3. */
  minGapSize?: number;
}

export interface Community {
  /** 0 is the largest. */
  id: number;
  members: number[];
  /** Edges with both ends inside. */
  internalEdges: number;
  /** Its best-connected member. */
  hub: number;
}

export interface Bridge {
  node: number;
  /** Betweenness, normalised to 0–1 over the graph. */
  score: number;
  /** The communities its neighbours belong to (its own first). */
  communities: number[];
}

export interface Gap {
  a: number;
  b: number;
  /** Edges between the two communities. */
  links: number;
  /** links / (size a × size b): how well the pair is connected for its size. */
  ratio: number;
}

export interface NetworkInsights {
  nodeCount: number;
  edgeCount: number;
  density: number;
  /** Newman's modularity of `community`: above ~0.3 means clear clusters. */
  modularity: number;
  /** Connected components (isolated nodes count). */
  components: number;
  /** Each node's community id. */
  community: number[];
  communities: Community[];
  /** Each node's betweenness, normalised to 0–1 (the highest is 1 unless all are 0). */
  betweenness: number[];
  /** Whether betweenness came from a sample of sources. */
  sampled: boolean;
  degree: number[];
  hubs: { node: number; degree: number }[];
  bridges: Bridge[];
  gaps: Gap[];
}

/** Undirected adjacency lists, without self-loops or repeats, each list sorted. */
export function adjacency(n: number, edges: readonly (readonly [number, number])[]): number[][] {
  const sets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (const [a, b] of edges) {
    if (a === b || a < 0 || b < 0 || a >= n || b >= n) continue;
    sets[a]!.add(b);
    sets[b]!.add(a);
  }
  return sets.map((set) => [...set].sort((x, y) => x - y));
}

/* ------------------------------------------------------------------ *
 * Communities: Louvain
 * ------------------------------------------------------------------ */

/** A weighted undirected graph for one Louvain level: neighbour → weight, and self-loop weight. */
interface Level {
  links: Map<number, number>[];
  self: number[];
}

/** One pass of local moving; returns each node's community (renumbered 0…k−1) and whether anything moved. */
function localMoving(level: Level): { community: number[]; moved: boolean } {
  const n = level.links.length;
  const strength = level.links.map((links, i) => {
    let sum = level.self[i]! * 2;
    for (const w of links.values()) sum += w;
    return sum;
  });
  const m2 = strength.reduce((sum, value) => sum + value, 0);
  const community = Array.from({ length: n }, (_, i) => i);
  if (m2 === 0) return { community, moved: false };
  const tot = [...strength];
  let moved = false;
  for (let pass = 0; pass < 100; pass += 1) {
    let changed = false;
    for (let i = 0; i < n; i += 1) {
      const own = community[i]!;
      const ki = strength[i]!;
      // Weights from i into each neighbouring community.
      const into = new Map<number, number>();
      for (const [j, w] of level.links[i]!) into.set(community[j]!, (into.get(community[j]!) ?? 0) + w);
      tot[own]! -= ki;
      let best = own;
      let bestGain = (into.get(own) ?? 0) - (tot[own]! * ki) / m2;
      for (const [c, w] of [...into].sort((x, y) => x[0] - y[0])) {
        const gain = w - (tot[c]! * ki) / m2;
        if (gain > bestGain + 1e-12) {
          best = c;
          bestGain = gain;
        }
      }
      tot[best]! += ki;
      if (best !== own) {
        community[i] = best;
        changed = true;
        moved = true;
      }
    }
    if (!changed) break;
  }
  // Renumber in order of first appearance.
  const renumber = new Map<number, number>();
  return { community: community.map((c) => renumber.get(c) ?? (renumber.set(c, renumber.size), renumber.size - 1)), moved };
}

/** The graph of communities: one node per community, weights summed. */
function aggregate(level: Level, community: number[]): Level {
  const k = Math.max(-1, ...community) + 1;
  const links: Map<number, number>[] = Array.from({ length: k }, () => new Map());
  const self = new Array<number>(k).fill(0);
  level.links.forEach((neighbours, i) => {
    const ci = community[i]!;
    self[ci]! += level.self[i]!;
    for (const [j, w] of neighbours) {
      const cj = community[j]!;
      if (ci === cj) self[ci]! += w / 2; // each internal edge is seen from both ends
      else links[ci]!.set(cj, (links[ci]!.get(cj) ?? 0) + w);
    }
  });
  return { links, self };
}

/** Each node's community, by Louvain; ids by size, largest first (ties: lowest member first). */
export function louvain(adj: readonly number[][]): number[] {
  const n = adj.length;
  let level: Level = { links: adj.map((list) => new Map(list.map((j) => [j, 1]))), self: new Array<number>(n).fill(0) };
  let membership = Array.from({ length: n }, (_, i) => i);
  for (let round = 0; round < 20; round += 1) {
    const { community, moved } = localMoving(level);
    if (!moved) break;
    membership = membership.map((c) => community[c]!);
    level = aggregate(level, community);
  }
  // Largest community first.
  const groups = new Map<number, number[]>();
  membership.forEach((c, i) => {
    const list = groups.get(c) ?? [];
    list.push(i);
    groups.set(c, list);
  });
  const order = [...groups.values()].sort((a, b) => b.length - a.length || a[0]! - b[0]!);
  const out = new Array<number>(n);
  order.forEach((members, id) => members.forEach((i) => (out[i] = id)));
  return out;
}

/** Newman's modularity of a partition. */
export function modularity(adj: readonly number[][], community: readonly number[]): number {
  const m2 = adj.reduce((sum, list) => sum + list.length, 0);
  if (!m2) return 0;
  const tot = new Map<number, number>();
  let inside = 0;
  adj.forEach((list, i) => {
    tot.set(community[i]!, (tot.get(community[i]!) ?? 0) + list.length);
    for (const j of list) if (community[j] === community[i]) inside += 1;
  });
  let expected = 0;
  for (const value of tot.values()) expected += (value / m2) ** 2;
  return inside / m2 - expected;
}

/* ------------------------------------------------------------------ *
 * Betweenness: Brandes
 * ------------------------------------------------------------------ */

/**
 * Betweenness centrality (undirected, unweighted), raw counts of
 * shortest paths through each node. `sources` limits the start nodes
 * (a sample); the result is then scaled by n / sources.
 */
export function betweenness(adj: readonly number[][], sources?: readonly number[]): number[] {
  const n = adj.length;
  const score = new Float64Array(n);
  const sigma = new Float64Array(n);
  const dist = new Int32Array(n);
  const delta = new Float64Array(n);
  const stack = new Int32Array(n);
  const queue = new Int32Array(n);
  const preds: number[][] = Array.from({ length: n }, () => []);
  const starts = sources ?? Array.from({ length: n }, (_, i) => i);
  for (const s of starts) {
    for (let i = 0; i < n; i += 1) {
      preds[i]!.length = 0;
      sigma[i] = 0;
      dist[i] = -1;
      delta[i] = 0;
    }
    sigma[s] = 1;
    dist[s] = 0;
    let head = 0;
    let tail = 0;
    let top = 0;
    queue[tail++] = s;
    while (head < tail) {
      const v = queue[head++]!;
      stack[top++] = v;
      for (const w of adj[v]!) {
        if (dist[w]! < 0) {
          dist[w] = dist[v]! + 1;
          queue[tail++] = w;
        }
        if (dist[w] === dist[v]! + 1) {
          sigma[w]! += sigma[v]!;
          preds[w]!.push(v);
        }
      }
    }
    while (top > 0) {
      const w = stack[--top]!;
      for (const v of preds[w]!) delta[v]! += (sigma[v]! / sigma[w]!) * (1 + delta[w]!);
      if (w !== s) score[w]! += delta[w]!;
    }
  }
  // Undirected: every path was counted from both ends.
  const scale = (sources ? n / Math.max(1, starts.length) : 1) / 2;
  return [...score].map((value) => value * scale);
}

/** Evenly spaced sources, deterministic. */
function sampleSources(n: number, count: number): number[] {
  if (count >= n) return Array.from({ length: n }, (_, i) => i);
  const step = n / count;
  return Array.from({ length: count }, (_, i) => Math.floor(i * step));
}

/* ------------------------------------------------------------------ *
 * Everything together
 * ------------------------------------------------------------------ */

function componentsOf(adj: readonly number[][]): number {
  const seen = new Uint8Array(adj.length);
  let count = 0;
  for (let i = 0; i < adj.length; i += 1) {
    if (seen[i]) continue;
    count += 1;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const v = stack.pop()!;
      for (const w of adj[v]!) if (!seen[w]) {
        seen[w] = 1;
        stack.push(w);
      }
    }
  }
  return count;
}

export function networkInsights(n: number, edges: readonly (readonly [number, number])[], options: NetworkOptions = {}): NetworkInsights {
  const top = Math.max(1, options.top ?? 10);
  const sampleAbove = options.sampleAbove ?? 2000;
  const minGapSize = Math.max(1, options.minGapSize ?? 3);
  const adj = adjacency(n, edges);
  const degree = adj.map((list) => list.length);
  const edgeCount = degree.reduce((sum, d) => sum + d, 0) / 2;
  const community = louvain(adj);

  const sampled = n > sampleAbove;
  const raw = betweenness(adj, sampled ? sampleSources(n, options.samples ?? 300) : undefined);
  const peak = Math.max(0, ...raw);
  const between = raw.map((value) => (peak > 0 ? value / peak : 0));

  // Communities, their internal edges and hubs.
  const k = n ? Math.max(...community) + 1 : 0;
  const communities: Community[] = Array.from({ length: k }, (_, id) => ({ id, members: [], internalEdges: 0, hub: -1 }));
  community.forEach((c, i) => {
    const entry = communities[c]!;
    entry.members.push(i);
    if (entry.hub < 0 || degree[i]! > degree[entry.hub]!) entry.hub = i;
  });
  // Links between each pair of communities.
  const between2 = new Map<string, number>();
  adj.forEach((list, i) => {
    for (const j of list) {
      if (j < i) continue;
      const a = community[i]!;
      const b = community[j]!;
      if (a === b) communities[a]!.internalEdges += 1;
      else {
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        between2.set(key, (between2.get(key) ?? 0) + 1);
      }
    }
  });

  const hubs = degree
    .map((d, node) => ({ node, degree: d }))
    .filter((entry) => entry.degree > 0)
    .sort((a, b) => b.degree - a.degree || a.node - b.node)
    .slice(0, top);

  const bridges: Bridge[] = [];
  adj.forEach((list, node) => {
    const own = community[node]!;
    const others = [...new Set(list.map((j) => community[j]!))].filter((c) => c !== own).sort((a, b) => a - b);
    if (others.length) bridges.push({ node, score: between[node]!, communities: [own, ...others] });
  });
  bridges.sort((a, b) => b.score - a.score || b.communities.length - a.communities.length || a.node - b.node);

  const big = communities.filter((entry) => entry.members.length >= minGapSize);
  const gaps: Gap[] = [];
  for (let x = 0; x < big.length; x += 1) {
    for (let y = x + 1; y < big.length; y += 1) {
      const a = big[x]!;
      const b = big[y]!;
      const links = between2.get(`${a.id}|${b.id}`) ?? 0;
      gaps.push({ a: a.id, b: b.id, links, ratio: links / (a.members.length * b.members.length) });
    }
  }
  // The least connected for their size first; between equals, the bigger pair.
  gaps.sort((g, h) => g.ratio - h.ratio || communities[h.a]!.members.length * communities[h.b]!.members.length - communities[g.a]!.members.length * communities[g.b]!.members.length);

  return {
    nodeCount: n,
    edgeCount,
    density: n > 1 ? (2 * edgeCount) / (n * (n - 1)) : 0,
    modularity: modularity(adj, community),
    components: componentsOf(adj),
    community,
    communities,
    betweenness: between,
    sampled,
    degree,
    hubs,
    bridges: bridges.slice(0, top),
    gaps: gaps.slice(0, top),
  };
}
