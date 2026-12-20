/**
 * What the graph view (mainview/graphview.ts) draws, built from the
 * workspace index's graph (`workspaceindex.ts` `workspaceGraph`): the
 * "Vault" and "Chosen" scopes, where pages come from many notes
 * (docs/PLATFORM.md, the flagship flow). The "This note" scope builds
 * the same shapes from the open note in graphview's `gather`; both end
 * in `finishGraph` here, which applies the local graph, places the
 * nodes and numbers the edges.
 *
 * `indexedGraphData(graph, options)`:
 *   - page nodes: `baseR` from their link degree (`pageRadius`), colour
 *     from their note (one palette colour per note, in reading order) or
 *     from a community when `communities` is given, `seed: false` for
 *     pages brought in by depth (the view draws them dimmer), `ref` for
 *     Reveal;
 *   - the filters the view keeps: hidden nodes, orphans (show / hide /
 *     only), the filter words on titles, links / mentions / tree edges,
 *     tags in the Links layout, the local graph around `centre`;
 *   - what pages say (the Links layout): pages related by content at
 *     least `relatedMin` alike, and unlinked mentions;
 *   - the four layouts: Links and Tags (live physics), Tree by tags and
 *     Tree by directories (laid out once by `tidyTree`);
 *   - with `blocks` (the Links layout only), the boards, plans, diagrams
 *     and drawings on the kept pages as diamonds (`addBlockNodes`, which
 *     the "This note" scope uses too), each tied to its page and linked
 *     to the pages its cards, tasks or shapes link to.
 *
 * DOM-free and pure (positions come from `previous`, never from chance).
 */
import { tagNodeId, tagTreeItems, UNTAGGED_ID } from "./graphmodel";
import type { GroupSubject } from "./graphgroups";
import type { ItemRef } from "./itemref";
import type { GraphNode } from "./links";
import { tagParent } from "./tags";
import { tidyTree, type TreeItem } from "./treelayout";
import type { GraphMode } from "./types";
import type { WorkspaceGraph } from "./workspaceindex";

/** Categorical colours for notes (or projects, or communities); mid-tone so they read on light and dark alike. */
export const GRAPH_PALETTE = ["#5b8def", "#e5813e", "#3fb37f", "#d65db1", "#c9a227", "#8a6be0", "#2bb3c0", "#e05d5d", "#7d9a3a", "#b07d56"];

/** "related": pages related by content; "unlinked": a page whose text names another's title (shared/kbcontent.ts). */
export type EdgeKind = "link" | "mention" | "tree" | "tag" | "tagtree" | "also" | "item" | "related" | "unlinked";

export interface SimNode extends GraphNode {
  /** Position in the data's `nodes`. */
  index: number;
  /** A page (a dot), a tag (a square), or a board, plan, diagram or drawing on a page (a diamond: `blocks`). */
  kind: "page" | "tag" | "block";
  /** For a block node: which kind of block, and how many cards, tasks or shapes it holds. */
  feature?: { kind: "board" | "project" | "diagram" | "canvas"; items: number };
  x: number;
  y: number;
  /** The radius before the "Node size" slider. */
  baseR: number;
  r: number;
  color: string;
  /** The project's (note's, community's) colour, used when no group matches. */
  baseColor: string;
  project: string;
  /** For a page: what colour-group queries look at. */
  subject: GroupSubject | null;
  /** A page that no link touches (in the tag modes: that has no tag). */
  orphan: boolean;
  /** Sort key for Animate: a created date if the page has one, else reading order. */
  order: number;
  /** For a tag: the pages that carry it or a tag nested under it. */
  pages: string[];
  /** For a tag: how it is shown in full, `#area/work` (or "Untagged"). */
  tagName: string;
  /** In a tree: whether the node has children (its label goes on the other side). */
  branch: boolean;
  /** What a click reveals (pages of any note; tags). */
  ref?: ItemRef;
  /** False for a page brought in by depth, outside the chosen scope: drawn dimmer. */
  seed?: boolean;
  /** For a page from the workspace: its note's title. */
  noteTitle?: string;
}

export interface SimEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** A "related" edge's similarity (0–1); an "unlinked" one's number of mentions. */
  weight?: number;
  s: number;
  t: number;
}

export type RawEdge = Omit<SimEdge, "s" | "t">;

export interface GraphProject {
  id: string;
  title: string;
  color: string;
}

export interface GraphData {
  nodes: SimNode[];
  edges: SimEdge[];
  centre: string | null;
  projects: GraphProject[];
  pageCount: number;
  tagCount: number;
}

export const pageRadius = (degree: number) => 3.5 + 2.4 * Math.log2(1 + degree);
export const tagRadius = (pages: number) => 4.5 + 2 * Math.log2(1 + pages);

export const isTreeMode = (mode: GraphMode) => mode === "tagtree" || mode === "dirtree";

/* ------------------------------------------------------------------ *
 * The shared tail: local graph, positions, edge indexes
 * ------------------------------------------------------------------ */

export interface FinishOptions {
  mode: GraphMode;
  /** The local graph's centre (a node id), or null for no local graph. */
  centre: string | null;
  depth: number;
  /** For the tree layouts: the forest, and each item's parent. */
  treeItems: TreeItem[] | null;
  parentOf: Map<string, string>;
  /** Where nodes were (kept across rebuilds) and pinned nodes; the tree layouts ignore both. */
  previous: ReadonlyMap<string, { x: number; y: number }>;
  pinned?: ReadonlyMap<string, { x: number; y: number }>;
}

/**
 * From every candidate node and edge to what is drawn: what lies within
 * `depth` steps of the centre (a tree keeps the branches above), each
 * node placed (where it was, else on a phyllotaxis spiral, or by the
 * tidy tree), and each edge given its ends' indexes.
 */
export function finishGraph(all: Map<string, SimNode>, edges: RawEdge[], options: FinishOptions): { nodes: SimNode[]; edges: SimEdge[]; centre: string | null } {
  let keep = new Set(all.keys());
  const centre = options.centre && all.has(options.centre) ? options.centre : null;
  if (centre) {
    const reach = new Set([centre]);
    let frontier = new Set([centre]);
    for (let step = 0; step < options.depth; step += 1) {
      const next = new Set<string>();
      for (const edge of edges) {
        for (const [a, b] of [
          [edge.from, edge.to],
          [edge.to, edge.from],
        ] as const) {
          if (frontier.has(a) && !reach.has(b)) {
            reach.add(b);
            next.add(b);
          }
        }
      }
      frontier = next;
    }
    // In a tree, the branches above what is in reach stay, so it still reads as a tree.
    if (options.treeItems) {
      for (const id of [...reach]) {
        let up = options.parentOf.get(id);
        while (up && !reach.has(up)) {
          reach.add(up);
          up = options.parentOf.get(up);
        }
      }
    }
    keep = new Set([...keep].filter((id) => reach.has(id)));
  }

  const tree = isTreeMode(options.mode);
  const nodes: SimNode[] = [];
  for (const node of all.values()) {
    if (!keep.has(node.id)) continue;
    const before = tree ? undefined : (options.pinned?.get(node.id) ?? options.previous.get(node.id));
    // A phyllotaxis spiral: an even, repeatable start with no randomness.
    const index = nodes.length;
    const radius = 14 * Math.sqrt(0.5 + index);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    node.x = before?.x ?? radius * Math.cos(angle);
    node.y = before?.y ?? radius * Math.sin(angle);
    node.index = index;
    nodes.push(node);
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const drawn = edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to) && edge.from !== edge.to);

  if (options.treeItems) {
    const items = options.treeItems.filter((item) => byId.has(item.id)).map((item) => ({ id: item.id, parent: item.parent && byId.has(item.parent) ? item.parent : null }));
    const at = tidyTree(items, { direction: "right", breadth: 24, depthGap: 190 });
    for (const item of items) if (item.parent) byId.get(item.parent)!.branch = true;
    for (const node of nodes) {
      const point = at.get(node.id);
      if (point) {
        node.x = point.x;
        node.y = point.y;
      }
    }
  }
  return { nodes, edges: drawn.map((edge) => ({ ...edge, s: byId.get(edge.from)!.index, t: byId.get(edge.to)!.index })), centre };
}

/* ------------------------------------------------------------------ *
 * The workspace graph → what the view draws
 * ------------------------------------------------------------------ */

export interface IndexedGraphOptions {
  mode: GraphMode;
  /** Draw links, @-mentions, page-tree edges; tags in the Links layout. */
  links: boolean;
  mentions: boolean;
  tree: boolean;
  tags: boolean;
  orphans: "show" | "hide" | "only";
  /** Words every kept page title holds (the Filter box). */
  filter: string;
  hidden: ReadonlySet<string>;
  /** Local graph: its centre node id and depth; null for none. */
  centre: string | null;
  depth: number;
  nodeSize: number;
  previous: ReadonlyMap<string, { x: number; y: number }>;
  pinned?: ReadonlyMap<string, { x: number; y: number }>;
  /** Colour by community instead of by note: node id → community, and each community's label and colour. */
  communities?: { of: ReadonlyMap<string, number>; groups: { label: string; color: string }[] } | null;
  /** Draw boards, plans, diagrams and drawings as nodes (the graph must have been asked for them: `workspaceGraph({ blocks })`). */
  blocks?: boolean;
  /** Draw pages related by content (the Links layout; the graph must have them: `workspaceGraph({ related })`), those at least `relatedMin` alike. */
  related?: boolean;
  relatedMin?: number;
  /** Draw unlinked mentions (the Links layout; `workspaceGraph({ unlinked })`). */
  unlinked?: boolean;
}

/** A block node's radius, from how many pages its items link to. */
export const blockRadius = (links: number) => 4 + 2 * Math.log2(1 + links);

export interface BlockNodeOptions {
  /** The view's id for a page node of `graph` (the "This note" scope keys pages by page id); identity by default. */
  idOf?: (nodeId: string) => string;
  links: boolean;
  mentions: boolean;
  hidden: ReadonlySet<string>;
  nodeSize: number;
  /** A colour for a block, from its page's node (it wears its page's colour). */
  colorOf: (pageNode: SimNode) => string;
}

/**
 * Adds `graph`'s block nodes (boards, plans, diagrams, drawings) whose
 * page is in `all`, with an "item" edge from the page and link or
 * mention edges to the pages (in `all`) their items link to. Returns how
 * many it added.
 */
export function addBlockNodes(all: Map<string, SimNode>, edges: RawEdge[], graph: WorkspaceGraph, options: BlockNodeOptions): number {
  const idOf = options.idOf ?? ((id: string) => id);
  let added = 0;
  const blocks = new Set<string>();
  for (const node of graph.nodes) {
    if (node.kind !== "block" || !node.parent || options.hidden.has(node.id)) continue;
    const page = all.get(idOf(node.parent));
    if (!page || page.kind !== "page") continue;
    const color = options.colorOf(page);
    all.set(node.id, {
      index: 0,
      x: 0,
      y: 0,
      branch: false,
      id: node.id,
      title: node.title,
      level: node.level,
      degree: node.degree,
      kind: "block",
      feature: node.feature,
      baseR: blockRadius(node.degree),
      r: blockRadius(node.degree) * options.nodeSize,
      color,
      baseColor: color,
      project: page.project,
      subject: null,
      orphan: false,
      order: page.order,
      pages: [],
      tagName: "",
      ref: node.ref,
      seed: page.seed,
      noteTitle: page.noteTitle,
    });
    blocks.add(node.id);
    edges.push({ from: page.id, to: node.id, kind: "item" });
    added += 1;
  }
  for (const edge of graph.edges) {
    if (!blocks.has(edge.from)) continue;
    if ((edge.kind === "link" && !options.links) || (edge.kind === "mention" && !options.mentions)) continue;
    if (edge.kind !== "link" && edge.kind !== "mention") continue;
    const to = idOf(edge.to);
    if (all.has(to)) edges.push({ from: edge.from, to, kind: edge.kind });
  }
  return added;
}

export function indexedGraphData(graph: WorkspaceGraph, options: IndexedGraphOptions): GraphData {
  const mode = options.mode;
  const tagModes = mode === "tags" || mode === "tagtree";
  const showTags = tagModes || (mode === "links" && options.tags);

  // Colours: by community, else one per note.
  const communities = options.communities ?? null;
  const projects: GraphProject[] = communities
    ? communities.groups.map((group, index) => ({ id: `community:${index}`, title: group.label, color: group.color }))
    : graph.projects.map((project, index) => ({ id: project.id, title: project.title, color: GRAPH_PALETTE[index % GRAPH_PALETTE.length]! }));
  const colorOf = new Map(projects.map((project) => [project.id, project.color]));
  const projectOf = (node: WorkspaceGraph["nodes"][number]) => {
    if (!communities) return node.project;
    const at = communities.of.get(node.id);
    return at === undefined ? "" : `community:${at}`;
  };

  // Which pages are left once orphans, hidden nodes and the filter have had their say.
  const words = options.filter.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (title: string) => words.every((word) => title.toLowerCase().includes(word));
  const pageNodes = graph.nodes.filter((node) => node.kind === "page");
  const tagNodes = showTags ? graph.nodes.filter((node) => node.kind === "tag") : [];
  const pageKeep = new Set<string>();
  for (const node of pageNodes) {
    if (options.hidden.has(node.id)) continue;
    if (options.orphans === "only" && !node.orphan) continue;
    if (options.orphans === "hide" && node.orphan) continue;
    if (words.length && node.id !== options.centre && !matches(node.title)) continue;
    pageKeep.add(node.id);
  }
  const parentOfPage = new Map(pageNodes.map((node) => [node.id, node.parent]));
  if (mode === "dirtree" && (words.length || options.orphans !== "show")) {
    // The directories above a kept page stay, so it still reads as a tree.
    for (const id of [...pageKeep]) {
      for (let parent = parentOfPage.get(id); parent && !pageKeep.has(parent); parent = parentOfPage.get(parent)) {
        if (!options.hidden.has(parent)) pageKeep.add(parent);
      }
    }
  }
  const tagKeep = new Set<string>();
  for (const tag of tagNodes) {
    if (options.hidden.has(tag.id)) continue;
    const reaches = tag.pages.some((id) => pageKeep.has(id));
    if (reaches || (words.length && options.orphans !== "only" && matches(tag.tagName))) tagKeep.add(tag.id);
  }
  // A tag kept keeps its parents, so the tree holds together.
  for (const id of [...tagKeep]) {
    for (let parent = tagParent(id.slice(4)); parent; parent = tagParent(parent)) {
      const parentId = tagNodeId(parent);
      if (!options.hidden.has(parentId) && tagNodes.some((node) => node.id === parentId)) tagKeep.add(parentId);
    }
  }

  // The edges this layout draws.
  const edges: RawEdge[] = [];
  const parentOf = new Map<string, string>();
  let treeItems: TreeItem[] | null = null;
  let untagged = false;
  const isBlock = new Set(graph.nodes.filter((node) => node.kind === "block").map((node) => node.id));
  for (const edge of graph.edges) {
    // A block node's edges come with it (`addBlockNodes`).
    if (edge.kind === "item" || isBlock.has(edge.from)) continue;
    if (edge.kind === "link" && options.links) edges.push(edge as RawEdge);
    else if (edge.kind === "mention" && options.mentions) edges.push(edge as RawEdge);
    else if (edge.kind === "tree" && mode === "links" && options.tree) edges.push(edge as RawEdge);
    else if (edge.kind === "related" && mode === "links" && options.related && (edge.weight ?? 0) >= (options.relatedMin ?? 0)) edges.push(edge as RawEdge);
    else if (edge.kind === "unlinked" && mode === "links" && options.unlinked) edges.push(edge as RawEdge);
    else if ((edge.kind === "tag" || edge.kind === "tagtree") && showTags && (mode === "links" || mode === "tags")) edges.push(edge as RawEdge);
  }
  if (mode === "tagtree") {
    const keyOf = (id: string) => id.slice(4); // "tag:" + key
    const tags = tagNodes
      .filter((node) => tagKeep.has(node.id))
      .map((node) => {
        const key = keyOf(node.id);
        const parent = tagParent(key);
        return { key, name: node.tagName.replace(/^#/, ""), parent: parent ? parent.toLowerCase() : null, pages: [], total: node.pages.length };
      });
    const byPage = new Map(pageNodes.filter((node) => pageKeep.has(node.id)).map((node) => [node.id, node.tags]));
    const tree = tagTreeItems({ tags, byPage }, {
      pages: pageNodes.filter((node) => pageKeep.has(node.id)).map((node) => ({ id: node.id })),
      untagged: options.orphans !== "hide",
    });
    treeItems = tree.items;
    untagged = tree.hasUntagged;
    for (const item of tree.items) {
      if (!item.parent) continue;
      parentOf.set(item.id, item.parent);
      edges.push({ from: item.parent, to: item.id, kind: item.id.startsWith("tag:") ? "tagtree" : "tag" });
    }
    for (const line of tree.also) edges.push({ ...line, kind: "also" });
  }
  if (mode === "dirtree") {
    treeItems = pageNodes.filter((node) => pageKeep.has(node.id)).map((node) => ({ id: node.id, parent: node.parent && pageKeep.has(node.parent) ? node.parent : null }));
    for (const item of treeItems) {
      if (!item.parent) continue;
      parentOf.set(item.id, item.parent);
      edges.push({ from: item.parent, to: item.id, kind: "tree" });
    }
  }

  // The nodes: pages, then tags.
  const all = new Map<string, SimNode>();
  const blank = { index: 0, x: 0, y: 0, branch: false };
  for (const node of pageNodes) {
    if (!pageKeep.has(node.id)) continue;
    const project = projectOf(node);
    const color = colorOf.get(project) ?? GRAPH_PALETTE[0]!;
    all.set(node.id, {
      ...blank,
      id: node.id,
      title: node.title,
      level: node.level,
      degree: node.degree,
      kind: "page",
      baseR: pageRadius(node.degree),
      r: pageRadius(node.degree) * options.nodeSize,
      color,
      baseColor: color,
      project,
      subject: node.subject ? { ...node.subject, tags: [...node.subject.tags] } : null,
      orphan: node.orphan,
      order: node.order,
      pages: [],
      tagName: "",
      ref: node.ref,
      seed: node.seed,
      noteTitle: node.noteTitle,
    });
  }
  for (const node of tagNodes) {
    if (!tagKeep.has(node.id)) continue;
    const pagesUnder = node.pages.filter((id) => pageKeep.has(id));
    const leaf = node.tagName.replace(/^#/, "").split("/").pop() ?? "";
    all.set(node.id, {
      ...blank,
      id: node.id,
      title: mode === "tagtree" ? `#${leaf}` : node.tagName,
      level: 0,
      degree: pagesUnder.length,
      kind: "tag",
      baseR: tagRadius(pagesUnder.length),
      r: tagRadius(pagesUnder.length) * options.nodeSize,
      color: "",
      baseColor: "",
      project: "",
      subject: null,
      orphan: false,
      order: Math.min(...pagesUnder.map((id) => all.get(id)?.order ?? Infinity), Infinity),
      pages: pagesUnder,
      tagName: node.tagName,
      ref: node.ref,
      seed: false,
    });
  }
  if (untagged) {
    const pagesUnder = pageNodes.filter((node) => pageKeep.has(node.id) && !node.tags.length).map((node) => node.id);
    all.set(UNTAGGED_ID, {
      ...blank,
      id: UNTAGGED_ID,
      title: "Untagged",
      level: 0,
      degree: pagesUnder.length,
      kind: "tag",
      baseR: tagRadius(0),
      r: tagRadius(0) * options.nodeSize,
      color: "",
      baseColor: "",
      project: "",
      subject: null,
      orphan: false,
      order: -1,
      pages: pagesUnder,
      tagName: "Untagged",
    });
  }

  if (options.blocks && mode === "links") {
    addBlockNodes(all, edges, graph, { links: options.links, mentions: options.mentions, hidden: options.hidden, nodeSize: options.nodeSize, colorOf: (page) => page.color });
  }

  const done = finishGraph(all, edges, { mode, centre: options.centre, depth: options.depth, treeItems, parentOf, previous: options.previous, pinned: options.pinned });
  return {
    ...done,
    projects: projects.filter((project) => done.nodes.some((node) => node.project === project.id)),
    pageCount: done.nodes.filter((node) => node.kind === "page").length,
    tagCount: done.nodes.filter((node) => node.kind === "tag").length,
  };
}
