import { fitCanvas, snapTo } from "./diagram";
import type { Diagram, EntityElement, LinkElement, NodeElement } from "./types";

/**
 * Automatic arrangement.
 *
 * Flow and architecture diagrams are graphs, so the useful layouts are
 * the graph ones: rank the nodes by how the arrows run, then place each
 * rank and shuffle within it to keep the lines short. Grid and circle
 * are there for the cases where the links do not carry the meaning.
 *
 * Only nodes and entities move. Zones, captions and the links
 * themselves follow.
 */

export type LayoutKind = "layered-tb" | "layered-lr" | "tree-tb" | "tree-lr" | "grid" | "circle";

export const LAYOUTS: { id: LayoutKind; label: string; hint: string }[] = [
  { id: "layered-tb", label: "Flow ↓", hint: "Rank by the arrows, top to bottom" },
  { id: "layered-lr", label: "Flow →", hint: "Rank by the arrows, left to right" },
  { id: "tree-tb", label: "Tree ↓", hint: "Parents above their children" },
  { id: "tree-lr", label: "Tree →", hint: "Parents left of their children" },
  { id: "grid", label: "Grid", hint: "Even rows and columns" },
  { id: "circle", label: "Circle", hint: "Around a ring" },
];

export interface LayoutOptions {
  /** Restrict to these elements. Everything else stays put. */
  only?: Iterable<string>;
  /** Gap along the flow direction. */
  rankGap?: number;
  /** Gap across it. */
  nodeGap?: number;
}

/** Anything the layout can place: a plain node, or an ERD entity. */
type Placeable = NodeElement | EntityElement;

interface Graph {
  nodes: Placeable[];
  index: Map<string, number>;
  out: number[][];
  in: number[][];
}

function placeable(diagram: Diagram, only?: Set<string>): Placeable[] {
  return diagram.elements.filter(
    (element): element is Placeable =>
      (element.kind === "node" || element.kind === "entity") &&
      (!only || only.has(element.id)),
  );
}

/** Whether there is anything to lay out: `autoLayout` changes nothing otherwise. */
export function canLayout(diagram: Diagram, only?: Set<string>): boolean {
  return placeable(diagram, only).length > 1;
}

function build(diagram: Diagram, only?: Set<string>): Graph {
  const nodes = placeable(diagram, only);
  const index = new Map(nodes.map((node, at) => [node.id, at]));
  const out: number[][] = nodes.map(() => []);
  const incoming: number[][] = nodes.map(() => []);
  for (const element of diagram.elements) {
    if (element.kind !== "link") continue;
    const link = element as LinkElement;
    const from = link.from.nodeId ? index.get(link.from.nodeId) : undefined;
    const to = link.to.nodeId ? index.get(link.to.nodeId) : undefined;
    if (from === undefined || to === undefined || from === to) continue;
    out[from]!.push(to);
    incoming[to]!.push(from);
  }
  return { nodes, index, out, in: incoming };
}

/**
 * Ranks nodes so every arrow points forward. Cycles are broken by
 * ignoring the edges that close them, which is what a reader does when
 * they follow a loop back to where they started.
 */
function ranks(graph: Graph): number[] {
  const { nodes, out } = graph;
  const state = new Array(nodes.length).fill(0); // 0 unseen, 1 on stack, 2 done
  const back = new Set<string>();

  const findBackEdges = (at: number): void => {
    state[at] = 1;
    for (const next of out[at]!) {
      if (state[next] === 1) back.add(`${at}>${next}`);
      else if (state[next] === 0) findBackEdges(next);
    }
    state[at] = 2;
  };
  for (let i = 0; i < nodes.length; i += 1) if (state[i] === 0) findBackEdges(i);

  const forward = out.map((targets, from) => targets.filter((to) => !back.has(`${from}>${to}`)));
  const indegree = new Array(nodes.length).fill(0);
  for (const targets of forward) for (const to of targets) indegree[to] += 1;

  const rank = new Array(nodes.length).fill(0);
  const queue: number[] = [];
  for (let i = 0; i < nodes.length; i += 1) if (indegree[i] === 0) queue.push(i);
  // Longest path layering: a node sits one rank below its deepest parent.
  while (queue.length) {
    const at = queue.shift()!;
    for (const next of forward[at]!) {
      rank[next] = Math.max(rank[next]!, rank[at]! + 1);
      indegree[next] -= 1;
      if (indegree[next] === 0) queue.push(next);
    }
  }
  return rank;
}

/** Orders each rank so links cross as little as possible. */
function order(graph: Graph, rank: number[]): number[][] {
  const depth = Math.max(0, ...rank) + 1;
  const layers: number[][] = Array.from({ length: depth }, () => []);
  // Seed with the current left-to-right order so a tidy diagram stays put.
  const seeded = graph.nodes
    .map((node, at) => ({ at, key: node.x + node.y }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.at);
  for (const at of seeded) layers[rank[at]!]!.push(at);

  const position = new Map<number, number>();
  const record = () => {
    for (const layer of layers) layer.forEach((at, index) => position.set(at, index));
  };
  record();

  const barycentre = (at: number, neighbours: number[][]): number => {
    const near = neighbours[at]!;
    if (!near.length) return position.get(at) ?? 0;
    return near.reduce((total, other) => total + (position.get(other) ?? 0), 0) / near.length;
  };

  for (let sweep = 0; sweep < 4; sweep += 1) {
    const neighbours = sweep % 2 === 0 ? graph.in : graph.out;
    const range =
      sweep % 2 === 0 ? [...layers.keys()] : [...layers.keys()].reverse();
    for (const level of range) {
      layers[level]!.sort((a, b) => barycentre(a, neighbours) - barycentre(b, neighbours));
      record();
    }
  }
  return layers;
}

function place(
  graph: Graph,
  layers: number[][],
  horizontal: boolean,
  rankGap: number,
  nodeGap: number,
  origin: { x: number; y: number },
): void {
  const { nodes } = graph;
  const layerSize = layers.map((layer) =>
    Math.max(0, ...layer.map((at) => (horizontal ? nodes[at]!.w : nodes[at]!.h))),
  );
  const layerSpan = layers.map((layer) =>
    layer.reduce((total, at) => total + (horizontal ? nodes[at]!.h : nodes[at]!.w) + nodeGap, -nodeGap),
  );
  const widest = Math.max(0, ...layerSpan);

  let along = horizontal ? origin.x : origin.y;
  for (const [level, layer] of layers.entries()) {
    let across =
      (horizontal ? origin.y : origin.x) + (widest - (layerSpan[level] ?? 0)) / 2;
    for (const at of layer) {
      const node = nodes[at]!;
      if (horizontal) {
        node.x = Math.round(along + ((layerSize[level] ?? 0) - node.w) / 2);
        node.y = Math.round(across);
        across += node.h + nodeGap;
      } else {
        node.x = Math.round(across);
        node.y = Math.round(along + ((layerSize[level] ?? 0) - node.h) / 2);
        across += node.w + nodeGap;
      }
    }
    along += (layerSize[level] ?? 0) + rankGap;
  }
}

/** Roots first, then children under their parent, breadth by subtree size. */
function treeLayers(graph: Graph, rank: number[]): number[][] {
  // A tree layout is a layered one where each node hangs off its first
  // parent, so the ordering pass is enough to keep families together.
  return order(graph, rank);
}

export function autoLayout(
  diagram: Diagram,
  kind: LayoutKind,
  options: LayoutOptions = {},
): boolean {
  const only = options.only ? new Set(options.only) : undefined;
  const graph = build(diagram, only);
  if (graph.nodes.length < 2) return false;

  const rankGap = options.rankGap ?? 90;
  const nodeGap = options.nodeGap ?? 40;
  const origin = { x: 40, y: 40 };

  if (kind === "grid") {
    const columns = Math.ceil(Math.sqrt(graph.nodes.length));
    const cellW = Math.max(...graph.nodes.map((node) => node.w)) + nodeGap;
    const cellH = Math.max(...graph.nodes.map((node) => node.h)) + nodeGap;
    const sorted = [...graph.nodes].sort((a, b) => a.y - b.y || a.x - b.x);
    sorted.forEach((node, at) => {
      node.x = Math.round(origin.x + (at % columns) * cellW);
      node.y = Math.round(origin.y + Math.floor(at / columns) * cellH);
    });
  } else if (kind === "circle") {
    const count = graph.nodes.length;
    const widest = Math.max(...graph.nodes.map((node) => Math.max(node.w, node.h)));
    const radius = Math.max(160, ((widest + nodeGap) * count) / (2 * Math.PI));
    const sorted = [...graph.nodes].sort(
      (a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x) || a.x - b.x,
    );
    sorted.forEach((node, at) => {
      const angle = (at / count) * Math.PI * 2 - Math.PI / 2;
      node.x = Math.round(origin.x + radius + radius * Math.cos(angle) - node.w / 2);
      node.y = Math.round(origin.y + radius + radius * Math.sin(angle) - node.h / 2);
    });
  } else {
    const rank = ranks(graph);
    const layers = kind.startsWith("tree") ? treeLayers(graph, rank) : order(graph, rank);
    place(graph, layers, kind.endsWith("lr"), rankGap, nodeGap, origin);
  }

  for (const node of graph.nodes) {
    node.x = snapTo(node.x, diagram.canvas);
    node.y = snapTo(node.y, diagram.canvas);
  }
  if (diagram.canvas.autoFit) fitCanvas(diagram);
  return true;
}
