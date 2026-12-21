/**
 * The graph block's picture: some pages of a note and how they connect,
 * as one static SVG string.
 *
 * Used twice — by the editor (mainview/graphblock.ts), which shows it
 * and makes its dots clickable, and by `blocks.ts`, which puts the very
 * same markup in the saved file, so printing, PDF and HTML export show
 * the graph the editor showed. Word and Markdown get it as a picture.
 *
 * Three steps, each pure:
 *
 *   graphData    what to draw: the chosen pages (and, in the tag
 *                modes, tags) and the edges between them; cheap, and
 *                the editor keys its cache on it
 *   layoutGraph  where: a short force run from a fixed spiral for
 *                "links" and "tags" (no randomness, so the same note
 *                always gives the same picture), `tidyTree` for the
 *                two tree modes
 *   graphSvg     the markup
 *
 * Colours are presentation attributes (light, for paper); each part
 * also carries an `ngraph__…` class, which the app's stylesheet uses to
 * re-colour it for the current theme. Every page dot is an
 * `<a href="#pg…">`, which is a working link in the exported HTML and
 * PDF, where every page is a section with that id.
 *
 * DOM-free: the view, the export renderers and the tests all run it.
 */
import { findBlock, pageById } from "./document";
import { directoryTreeItems, pageLinkKinds, tagLabel, tagNodeId, tagTreeItems, UNTAGGED_ID } from "./graphmodel";
import { linkGraph } from "./links";
import { levelOf } from "./pagetree";
import { escapeHtml } from "./richtext";
import { tagAncestors, tagIndex } from "./tags";
import { tidyTree, type TreeItem } from "./treelayout";
import type { DocPage, GraphMode, NoterDoc } from "./types";

/** Categorical colours, one per top-level page; the graph view's. Mid-tone, to read on light and dark. */
export const GRAPH_PALETTE = ["#5b8def", "#e5813e", "#3fb37f", "#d65db1", "#c9a227", "#8a6be0", "#2bb3c0", "#e05d5d", "#7d9a3a", "#b07d56"];

export type GraphEdgeKind = "link" | "mention" | "tree" | "tag" | "also";

export interface GraphDataNode {
  /** A page id, or a tag node id (`tag:…`, see graphmodel.ts). */
  id: string;
  kind: "page" | "tag";
  title: string;
  /** A page's colour, from the top-level page it sits under; empty for a tag. */
  color: string;
}

export interface GraphDataEdge {
  from: string;
  to: string;
  kind: GraphEdgeKind;
}

export interface GraphData {
  mode: GraphMode;
  nodes: GraphDataNode[];
  edges: GraphDataEdge[];
  /** For the tree modes: the forest to lay out. */
  tree: TreeItem[] | null;
}

export interface PlacedNode extends GraphDataNode {
  x: number;
  y: number;
  r: number;
  /** In a tree, whether it has children (its label then goes on the left). */
  branch: boolean;
}

export interface GraphLayout {
  mode: GraphMode;
  nodes: PlacedNode[];
  edges: GraphDataEdge[];
  width: number;
  height: number;
}

/**
 * The pages a choice names, in note order. `null` is every page; an id
 * that names no page (one deleted since) is skipped.
 */
export function graphPages(doc: NoterDoc, pageIds: string[] | null): DocPage[] {
  if (pageIds === null) return doc.pages;
  const wanted = new Set(pageIds);
  return doc.pages.filter((page) => wanted.has(page.id));
}

/**
 * Every page → page edge in the note: links and @-mentions (a mention
 * when every link that way is one), and embeds, which count as links as
 * they do in the graph view. One edge per pair, whichever way it runs.
 */
function pageEdges(doc: NoterDoc): GraphDataEdge[] {
  const byPair = new Map<string, GraphDataEdge>();
  const add = (from: string, to: string, kind: "link" | "mention") => {
    if (from === to) return;
    const key = from < to ? `${from}|${to}` : `${to}|${from}`;
    const had = byPair.get(key);
    if (!had) byPair.set(key, { from, to, kind });
    else if (kind === "link") had.kind = "link";
  };
  const kinds = new Map(doc.pages.map((page) => [page.id, pageLinkKinds(page)]));
  for (const edge of linkGraph(doc, false).edges) {
    add(edge.from, edge.to, kinds.get(edge.from)?.get(edge.to) === "mention" ? "mention" : "link");
  }
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "embed") continue;
      const to = (block.blockId ? findBlock(doc, block.blockId)?.page.id : null) ?? block.pageId;
      if (to && pageById(doc, to)) add(page.id, to, "link");
    }
  }
  return [...byPair.values()];
}

/** Each page's colour: that of the top-level page above it, in note order. */
function pageColours(doc: NoterDoc): Map<string, string> {
  const out = new Map<string, string>();
  let projects = 0;
  let current = GRAPH_PALETTE[0]!;
  for (const page of doc.pages) {
    if (levelOf(page) === 0) {
      current = GRAPH_PALETTE[projects % GRAPH_PALETTE.length]!;
      projects += 1;
    }
    out.set(page.id, current);
  }
  return out;
}

/** What a graph of these pages, in this mode, has to draw. */
export function graphData(doc: NoterDoc, pageIds: string[] | null, mode: GraphMode): GraphData {
  const pages = graphPages(doc, pageIds);
  const chosen = new Set(pages.map((page) => page.id));
  const colours = pageColours(doc);
  const nodes: GraphDataNode[] = pages.map((page) => ({
    id: page.id,
    kind: "page",
    title: page.title || "Untitled page",
    color: colours.get(page.id) ?? GRAPH_PALETTE[0]!,
  }));
  const edges: GraphDataEdge[] = [];
  let tree: TreeItem[] | null = null;

  if (mode === "links") {
    for (const edge of pageEdges(doc)) if (chosen.has(edge.from) && chosen.has(edge.to)) edges.push(edge);
  } else if (mode === "dirtree") {
    // Each chosen page under its nearest chosen ancestor in the page tree.
    const up = new Map(directoryTreeItems(doc.pages).map((item) => [item.id, item.parent]));
    tree = pages.map((page) => {
      let parent = up.get(page.id) ?? null;
      while (parent && !chosen.has(parent)) parent = up.get(parent) ?? null;
      return { id: page.id, parent };
    });
    for (const item of tree) if (item.parent) edges.push({ from: item.parent, to: item.id, kind: "tree" });
  } else {
    // The tags the chosen pages carry, and the tags above those.
    const index = tagIndex(doc);
    const used = new Set<string>();
    for (const page of pages) for (const key of index.byPage.get(page.id) ?? []) for (const ancestor of tagAncestors(key)) used.add(ancestor);
    const tags = index.tags.filter((tag) => used.has(tag.key));
    if (mode === "tags") {
      for (const tag of tags) {
        nodes.push({ id: tagNodeId(tag.key), kind: "tag", title: `#${tag.name}`, color: "" });
        if (tag.parent && used.has(tag.parent)) edges.push({ from: tagNodeId(tag.parent), to: tagNodeId(tag.key), kind: "tree" });
      }
      for (const page of pages) for (const key of index.byPage.get(page.id) ?? []) edges.push({ from: tagNodeId(key), to: page.id, kind: "tag" });
    } else {
      const forest = tagTreeItems({ tags, byPage: index.byPage }, { pages, untagged: true });
      for (const tag of tags) nodes.push({ id: tagNodeId(tag.key), kind: "tag", title: tagLabel(tag.name), color: "" });
      if (forest.hasUntagged) nodes.push({ id: UNTAGGED_ID, kind: "tag", title: "Untagged", color: "" });
      tree = forest.items;
      for (const item of forest.items) {
        if (item.parent) edges.push({ from: item.parent, to: item.id, kind: item.id.startsWith("tag:") ? "tree" : "tag" });
      }
      for (const line of forest.also) edges.push({ ...line, kind: "also" });
    }
  }
  return { mode, nodes, edges, tree };
}

/* ------------------------------------------------------------------ *
 * Layout
 * ------------------------------------------------------------------ */

const PAD = 16;
const FONT = 11;
/** Longest label shown; the full title is the node's tooltip. */
const LABEL_MAX = 28;

function label(title: string): string {
  return title.length > LABEL_MAX ? `${title.slice(0, LABEL_MAX - 1).trimEnd()}…` : title;
}

/** A label's width, roughly, for keeping it inside the picture. */
function labelWidth(title: string): number {
  return label(title).length * FONT * 0.56;
}

/**
 * A force layout, run to rest, from a fixed phyllotaxis spiral: every
 * pair pushes apart, every edge pulls to a rest length, and a weak pull
 * holds the middle. The number of steps shrinks as the graph grows, so
 * a whole large note still draws in a moment.
 */
function forceLayout(nodes: PlacedNode[], edges: GraphDataEdge[]): void {
  nodes.forEach((node, index) => {
    const radius = 30 * Math.sqrt(0.5 + index);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    node.x = radius * Math.cos(angle);
    node.y = radius * Math.sin(angle);
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const springs = edges.map((edge) => [byId.get(edge.from)!, byId.get(edge.to)!] as const).filter(([a, b]) => a && b);
  const n = nodes.length;
  const steps = Math.max(40, Math.min(300, Math.floor(2e7 / Math.max(1, n * n))));
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const at = new Map(nodes.map((node, index) => [node, index]));
  let alpha = 1;
  for (let step = 0; step < steps; step += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = nodes[i]!;
      for (let j = i + 1; j < n; j += 1) {
        const b = nodes[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 250000) continue;
        if (d2 < 1) {
          dx = (i - j) * 0.5 || 0.5;
          dy = 0.5;
          d2 = dx * dx + dy * dy;
        }
        const force = (-900 * alpha) / d2;
        vx[i]! += dx * force;
        vy[i]! += dy * force;
        vx[j]! -= dx * force;
        vy[j]! -= dy * force;
      }
    }
    for (const [a, b] of springs) {
      const i = at.get(a)!;
      const j = at.get(b)!;
      const dx = b.x - a.x || 0.01;
      const dy = b.y - a.y || 0.01;
      const d = Math.sqrt(dx * dx + dy * dy);
      const pull = ((d - 90) / d) * alpha * 0.25;
      vx[i]! += dx * pull;
      vy[i]! += dy * pull;
      vx[j]! -= dx * pull;
      vy[j]! -= dy * pull;
    }
    for (let i = 0; i < n; i += 1) {
      const node = nodes[i]!;
      vx[i] = (vx[i]! - node.x * 0.03 * alpha) * 0.6;
      vy[i] = (vy[i]! - node.y * 0.03 * alpha) * 0.6;
      node.x += vx[i]!;
      node.y += vy[i]!;
    }
    alpha = Math.max(0.02, alpha * 0.985);
  }
}

/** Positions for a graph's nodes, and the size of the picture they make. */
export function layoutGraph(data: GraphData): GraphLayout {
  const degree = new Map<string, number>();
  for (const edge of data.edges) for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const nodes: PlacedNode[] = data.nodes.map((node) => ({
    ...node,
    x: 0,
    y: 0,
    r: node.kind === "tag" ? 5 : Math.min(11, 4 + Math.sqrt(degree.get(node.id) ?? 0) * 2),
    branch: false,
  }));
  const tree = data.tree;
  if (tree) {
    const at = tidyTree(tree, { direction: "right", breadth: 24, depthGap: 200 });
    for (const item of tree) {
      if (!item.parent) continue;
      const parent = nodes.find((node) => node.id === item.parent);
      if (parent) parent.branch = true;
    }
    for (const node of nodes) {
      const point = at.get(node.id);
      if (point) {
        node.x = point.x;
        node.y = point.y;
      }
    }
  } else forceLayout(nodes, data.edges);

  // The box round the dots and their labels, then everything moved into it.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const w = labelWidth(node.title);
    let left = node.x - node.r;
    let right = node.x + node.r;
    let bottom = node.y + node.r;
    if (tree) {
      if (node.branch) left = Math.min(left, node.x - node.r - 6 - w);
      else right = Math.max(right, node.x + node.r + 6 + w);
      bottom = Math.max(bottom, node.y + FONT / 2);
    } else {
      left = Math.min(left, node.x - w / 2);
      right = Math.max(right, node.x + w / 2);
      bottom = node.y + node.r + 4 + FONT;
    }
    minX = Math.min(minX, left);
    maxX = Math.max(maxX, right);
    minY = Math.min(minY, node.y - Math.max(node.r, FONT / 2));
    maxY = Math.max(maxY, bottom);
  }
  if (!nodes.length) {
    minX = minY = 0;
    maxX = 200;
    maxY = 40;
  }
  for (const node of nodes) {
    node.x = round(node.x - minX + PAD);
    node.y = round(node.y - minY + PAD);
  }
  return {
    mode: data.mode,
    nodes,
    edges: data.edges,
    width: Math.ceil(Math.max(200, maxX - minX + PAD * 2)),
    height: Math.ceil(Math.max(60, maxY - minY + PAD * 2)),
  };
}

const round = (value: number) => Math.round(value * 10) / 10;

/* ------------------------------------------------------------------ *
 * Markup
 * ------------------------------------------------------------------ */

/** Paper colours; the app's stylesheet overrides them by class for the theme. */
const INK = "#334155";
const EDGE = "#94a3b8";
const ACCENT = "#3b5bdb";

const EDGE_STYLE: Record<GraphEdgeKind, string> = {
  link: `stroke="${EDGE}" stroke-width="1.2"`,
  mention: `stroke="${EDGE}" stroke-width="1.2" stroke-dasharray="5 3"`,
  tree: `stroke="${EDGE}" stroke-width="1.2"`,
  tag: `stroke="${ACCENT}" stroke-width="1" stroke-opacity="0.5"`,
  also: `stroke="${ACCENT}" stroke-width="1" stroke-opacity="0.4" stroke-dasharray="1 4"`,
};

export interface GraphSvgOptions {
  /** The picture's accessible name; a summary by default. */
  title?: string;
  /** Where a page node links to; `#<page id>` by default (a site gives each page its URL). */
  href?: (id: string) => string;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** A graph, laid out, as SVG markup. Text is escaped; the result is safe to insert. */
export function layoutSvg(layout: GraphLayout, options: GraphSvgOptions = {}): string {
  const { nodes, edges, width, height } = layout;
  const tree = layout.mode === "tagtree" || layout.mode === "dirtree";
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pages = nodes.filter((node) => node.kind === "page").length;
  const links = edges.filter((edge) => edge.kind === "link" || edge.kind === "mention").length;
  const summary = `Graph of ${plural(pages, "page")}${links ? ` and ${plural(links, "link")}` : ""}`;
  const name = escapeHtml(options.title || summary);
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="ngraph" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ` +
      `role="img" aria-label="${name}" font-family="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif" font-size="${FONT}">`,
    `<title>${name}</title>`,
  ];
  if (!nodes.length) {
    out.push(`<text class="ngraph__empty" x="${width / 2}" y="${height / 2 + 4}" text-anchor="middle" fill="${INK}">No pages chosen</text></svg>`);
    return out.join("");
  }

  out.push(`<g class="ngraph__edges" fill="none">`);
  for (const edge of edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    // A tree's lines bend into their child; the others are straight.
    const mid = round((a.x + b.x) / 2);
    const d = tree && edge.kind !== "also" ? `M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}` : `M${a.x} ${a.y}L${b.x} ${b.y}`;
    out.push(`<path class="ngraph__edge ngraph__edge--${edge.kind}" d="${d}" ${EDGE_STYLE[edge.kind]}/>`);
  }
  out.push(`</g><g class="ngraph__nodes">`);
  for (const node of nodes) {
    const full = escapeHtml(node.title);
    const text = escapeHtml(label(node.title));
    const labelAt = tree
      ? node.branch
        ? `x="${round(node.x - node.r - 5)}" y="${round(node.y + 4)}" text-anchor="end"`
        : `x="${round(node.x + node.r + 5)}" y="${round(node.y + 4)}"`
      : `x="${node.x}" y="${round(node.y + node.r + FONT + 2)}" text-anchor="middle"`;
    if (node.kind === "page") {
      const id = escapeHtml(node.id);
      const href = escapeHtml(options.href ? options.href(node.id) : `#${node.id}`);
      out.push(
        `<a class="ngraph__node" href="${href}" data-page="${id}"><title>${full}</title>` +
          `<circle cx="${node.x}" cy="${node.y}" r="${round(node.r)}" fill="${escapeHtml(node.color)}" stroke="#ffffff" stroke-width="1.5"/>` +
          `<text class="ngraph__label" ${labelAt} fill="${INK}">${text}</text></a>`,
      );
    } else {
      const s = node.r * 2;
      out.push(
        `<g class="ngraph__node ngraph__node--tag"><title>${full}</title>` +
          `<rect x="${round(node.x - node.r)}" y="${round(node.y - node.r)}" width="${s}" height="${s}" rx="2" fill="#e0e7ff" stroke="${ACCENT}" stroke-width="1.5"/>` +
          `<text class="ngraph__label ngraph__label--tag" ${labelAt} fill="${ACCENT}" font-weight="600">${text}</text></g>`,
      );
    }
  }
  out.push(`</g></svg>`);
  return out.join("");
}

/** The whole thing: a graph block's choice in a note, as SVG markup. */
export function graphSvg(doc: NoterDoc, pageIds: string[] | null, mode: GraphMode, options: GraphSvgOptions = {}): string {
  return layoutSvg(layoutGraph(graphData(doc, pageIds, mode)), options);
}
