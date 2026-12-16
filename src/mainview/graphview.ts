import { findBlock, newGraphPage, pageById } from "../shared/document";
import { DEFAULT_FORCES, FORCE_LIMITS, ForceSim, normalizeForces, type ForceParams, type SimLink } from "../shared/forcesim";
import { groupMatcher, normalizeGroups, type GraphGroup, type GroupSubject } from "../shared/graphgroups";
import { directoryTreeItems, pageLinkKinds, tagLabel, tagNodeId, tagTreeItems, UNTAGGED_ID } from "../shared/graphmodel";
import { linkGraph, type GraphNode } from "../shared/links";
import { ancestors, levelOf } from "../shared/pagetree";
import { propertyOf } from "../shared/properties";
import { pageTags, tagAncestors, tagIndex } from "../shared/tags";
import { tidyTree, type TreeItem } from "../shared/treelayout";
import { iconSvg } from "../shared/icons";
import { h, menuAt, menuIsOpen, toast, type MenuEntry } from "./dom";
import { goTo } from "./navigate";
import { splitWith } from "./splitview";
import { activeNote, pages as pageOps, state } from "./state";
import type { GraphMode } from "../shared/types";

/**
 * The graph view (Obsidian's graph): the note's pages as dots, the
 * links between them as lines, and the tags they carry.
 *
 * It is an overlay over the document area rather than a pane: it owns no
 * document state, reads the note when it opens and whenever a control
 * changes, and closes on Escape, on its close button, or by going to a
 * page. The models are `shared/links.ts`, `shared/tags.ts`,
 * `shared/graphmodel.ts`, `shared/treelayout.ts`, the physics
 * `shared/forcesim.ts` and the colour groups `shared/graphgroups.ts`.
 *
 * Four modes (the choice is kept in localStorage):
 *
 *   Links              a live force layout of pages and links; tags optional
 *   Tags               a live force layout of tags and the pages that carry them
 *   Tree by tags       a tidy tree: tags are the branches (`a` above
 *                      `a/b`), pages the leaves
 *   Tree by directories  the same, with the page tree (Project › Module ›
 *                      Page) as the hierarchy
 *
 * It is drawn on a `<canvas>` (crisp at any devicePixelRatio), so a
 * thousand pages and a few thousand links stay smooth; a hit test finds
 * the dot under the pointer. The canvas takes the keyboard too: the
 * arrow keys go to the nearest dot that way, Enter opens it, and an
 * aria-live line says which page has the focus and how many links it
 * has. **List** shows the same pages and links as plain buttons.
 *
 *   dots     pages, sized by how many links touch them (log scale),
 *            coloured by the first matching colour group, else by the
 *            top-level page (project) they sit under; orphans are dimmer
 *   squares  tags; click one to list its pages and light them up
 *   lines    a link is solid, an @-mention dashed; the page tree's
 *            parent → child is faint; tag lines take the accent colour
 *   local    a page and what lies within 1–5 steps of it
 *
 * The Display panel holds everything else, in collapsible sections:
 * Filters, Groups, Display (sizes, arrows, label fade, Animate) and
 * Forces. Those settings are kept in localStorage.
 *
 * With `prefers-reduced-motion` the layout settles before it is shown,
 * hover fades are instant, dragging a dot moves only that dot, and
 * Animate shows the pages in order without moving them.
 */

export interface GraphOptions {
  local?: boolean;
  /** With `local`: the page to centre on (by default, the open page). */
  centre?: string;
  /**
   * Show only these pages (and the tags and links among them), with a
   * chip in the bar to go back to every page. Ids that name no page are
   * ignored. Left out, the whole note is shown.
   */
  pageIds?: string[];
  /** Open in this layout, for this time only (the stored choice is kept). */
  mode?: GraphMode;
}

/** Categorical colours for the projects; mid-tone so they read on light and dark alike. */
const PALETTE = ["#5b8def", "#e5813e", "#3fb37f", "#d65db1", "#c9a227", "#8a6be0", "#2bb3c0", "#e05d5d", "#7d9a3a", "#b07d56"];

type Mode = GraphMode;
const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "links", label: "Links", hint: "Pages and the links between them" },
  { id: "tags", label: "Tags", hint: "Tags and the pages that carry them" },
  { id: "tagtree", label: "Tree by tags", hint: "A tree: tags are the branches, pages the leaves" },
  { id: "dirtree", label: "Tree by directories", hint: "A tree of the pages: Project › Module › Page" },
];
const MODE_KEY = "noter.graph.mode";
const PREFS_KEY = "noter.graph.prefs";

type EdgeKind = "link" | "mention" | "tree" | "tag" | "tagtree" | "also";

interface SimNode extends GraphNode {
  /** Position in `data.nodes`. */
  index: number;
  kind: "page" | "tag";
  x: number;
  y: number;
  /** The radius before the "Node size" slider. */
  baseR: number;
  r: number;
  color: string;
  /** The project's colour, used when no group matches. */
  baseColor: string;
  project: string;
  /** For a page: what colour-group queries look at. */
  subject: GroupSubject | null;
  /** A page that no link touches (in the tag modes: that has no tag). */
  orphan: boolean;
  /** Sort key for Animate: a created date if the page has one, else note order. */
  order: number;
  /** For a tag: the pages that carry it or a tag nested under it. */
  pages: string[];
  /** For a tag: how it is shown in full, `#area/work` (or "Untagged"). */
  tagName: string;
  /** In a tree: whether the node has children (its label goes on the other side). */
  branch: boolean;
}

interface SimEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  s: number;
  t: number;
}

type Orphans = "show" | "hide" | "only";

/** What is kept in localStorage, besides the mode. */
interface Prefs {
  depth: number;
  tree: boolean;
  tags: boolean;
  links: boolean;
  mentions: boolean;
  orphans: Orphans;
  arrows: boolean;
  /** Labels fade in from this zoom: −3 (always) … 3 (only close up). */
  textFade: number;
  nodeSize: number;
  lineWidth: number;
  forces: ForceParams;
  groups: GraphGroup[];
  /** The Display panel's open sections. */
  open: string[];
}

interface Settings extends Prefs {
  mode: Mode;
  local: boolean;
  filter: string;
  list: boolean;
}

const DEFAULT_PREFS: Prefs = {
  depth: 1,
  tree: true,
  tags: false,
  links: true,
  mentions: true,
  orphans: "show",
  arrows: false,
  textFade: 0,
  nodeSize: 1,
  lineWidth: 1,
  forces: { ...DEFAULT_FORCES },
  groups: [],
  open: ["filters"],
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function storedMode(): Mode {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(MODE_KEY);
    return MODES.some((mode) => mode.id === value) ? (value as Mode) : "links";
  } catch {
    return "links";
  }
}

function storeMode(mode: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Not kept: the graph still works.
  }
}

function storedPrefs(): Prefs {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") ?? {};
  } catch {
    raw = {};
  }
  const bool = (key: keyof Prefs, fallback: boolean) => (typeof raw[key] === "boolean" ? (raw[key] as boolean) : fallback);
  const num = (key: keyof Prefs, fallback: number, min: number, max: number) =>
    typeof raw[key] === "number" && Number.isFinite(raw[key]) ? clamp(raw[key] as number, min, max) : fallback;
  return {
    depth: Math.round(num("depth", DEFAULT_PREFS.depth, 1, 5)),
    tree: bool("tree", DEFAULT_PREFS.tree),
    tags: bool("tags", DEFAULT_PREFS.tags),
    links: bool("links", DEFAULT_PREFS.links),
    mentions: bool("mentions", DEFAULT_PREFS.mentions),
    orphans: raw.orphans === "hide" || raw.orphans === "only" ? raw.orphans : "show",
    arrows: bool("arrows", DEFAULT_PREFS.arrows),
    textFade: num("textFade", DEFAULT_PREFS.textFade, -3, 3),
    nodeSize: num("nodeSize", DEFAULT_PREFS.nodeSize, 0.3, 3),
    lineWidth: num("lineWidth", DEFAULT_PREFS.lineWidth, 0.2, 5),
    forces: normalizeForces(raw.forces),
    groups: normalizeGroups(raw.groups),
    open: Array.isArray(raw.open) ? raw.open.filter((entry): entry is string => typeof entry === "string") : [...DEFAULT_PREFS.open],
  };
}

/** Remembered between openings, like Obsidian's graph settings; the prefs are kept across sessions too. */
const settings: Settings = {
  mode: storedMode(),
  local: false,
  filter: "",
  list: false,
  ...(typeof localStorage === "undefined" ? DEFAULT_PREFS : storedPrefs()),
};

function storePrefs(): void {
  const prefs: Prefs = {
    depth: settings.depth,
    tree: settings.tree,
    tags: settings.tags,
    links: settings.links,
    mentions: settings.mentions,
    orphans: settings.orphans,
    arrows: settings.arrows,
    textFade: settings.textFade,
    nodeSize: settings.nodeSize,
    lineWidth: settings.lineWidth,
    forces: settings.forces,
    groups: settings.groups,
    open: settings.open,
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Not kept: the graph still works.
  }
}

const isTree = (mode: Mode) => mode === "tagtree" || mode === "dirtree";
const showsTags = () => settings.mode === "tags" || settings.mode === "tagtree" || (settings.mode === "links" && settings.tags);

let overlay: HTMLElement | null = null;

/** The pages the open graph is limited to (`openGraph({ pageIds })`), or null for all. Fed to `gather`. */
let chosen: Set<string> | null = null;
/** The page a local graph centres on, when it is not the open page. */
let localCentre: string | null = null;
/** Nodes put away with "Hide this node", for this session (Display › Show hidden brings them back). */
const hiddenIds = new Set<string>();
/** Nodes pinned in place with "Pin position", for this session: id → where. */
const pinned = new Map<string, { x: number; y: number }>();

export function graphOpen(): boolean {
  return overlay !== null;
}

export function closeGraph(): void {
  overlay?.dispatchEvent(new CustomEvent("graph-close"));
}

/* ------------------------------------------------------------------ *
 * What to show
 * ------------------------------------------------------------------ */

interface GraphData {
  nodes: SimNode[];
  edges: SimEdge[];
  centre: string | null;
  projects: { id: string; title: string; color: string }[];
  pageCount: number;
  tagCount: number;
}

/** How long and how hard each kind of line pulls, relative to the Forces sliders. */
const REST: Record<EdgeKind, [number, number]> = {
  link: [1, 1],
  mention: [1, 1],
  tree: [0.75, 0.35],
  tag: [0.9, 0.6],
  tagtree: [0.75, 0.8],
  also: [0.9, 0.25],
};

const pageRadius = (degree: number) => 3.5 + 2.4 * Math.log2(1 + degree);
const tagRadius = (pages: number) => 4.5 + 2 * Math.log2(1 + pages);

/** A date property (created, date) as a number, or NaN. */
function createdOf(page: Parameters<typeof propertyOf>[0]): number {
  for (const key of ["created", "date", "created at"]) {
    const value = propertyOf(page, key)?.value;
    if (typeof value === "string" && value) {
      const time = Date.parse(value);
      if (Number.isFinite(time)) return time;
    }
  }
  return Number.NaN;
}

/**
 * Builds what the graph shows from a list of page ids (null: every page
 * of the note), plus the settings. This is the one data seam: a
 * vault-wide index can later feed it other pages (docs/PLATFORM.md, P0-2).
 */
function gather(previous: Map<string, SimNode>, pageIds: ReadonlySet<string> | null): GraphData {
  const doc = state.doc;
  const mode = settings.mode;
  const graph = linkGraph(doc, true);

  // Page → page edges: links, @-mentions, and embeds (a link too, as in Obsidian).
  type RawEdge = { from: string; to: string; kind: EdgeKind };
  const pageEdges: RawEdge[] = [];
  const seen = new Set<string>();
  const kindsOf = new Map(doc.pages.map((page) => [page.id, pageLinkKinds(page)]));
  for (const edge of graph.edges) {
    if (edge.kind !== "link") continue;
    seen.add(`${edge.from}>${edge.to}`);
    pageEdges.push({ ...edge, kind: kindsOf.get(edge.from)?.get(edge.to) === "mention" ? "mention" : "link" });
  }
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "embed") continue;
      const to = (block.blockId ? findBlock(doc, block.blockId)?.page.id : null) ?? block.pageId;
      if (!to || to === page.id || !pageById(doc, to) || seen.has(`${page.id}>${to}`)) continue;
      seen.add(`${page.id}>${to}`);
      pageEdges.push({ from: page.id, to, kind: "link" });
    }
  }
  const degree = new Map<string, number>();
  for (const edge of pageEdges) for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) ?? 0) + 1);

  // Every page's top-level page, for its colour, and its path of titles, for the groups.
  const projectOf = new Map<string, string>();
  const projects: { id: string; title: string; color: string }[] = [];
  const pathOf = new Map<string, string[]>();
  const trail: string[] = [];
  let current = "";
  for (const page of doc.pages) {
    const level = levelOf(page);
    if (level === 0) {
      current = page.id;
      projects.push({ id: page.id, title: page.title || "Untitled page", color: PALETTE[projects.length % PALETTE.length]! });
    }
    projectOf.set(page.id, current);
    trail.length = Math.min(trail.length, level);
    trail.push(page.title || "Untitled page");
    pathOf.set(page.id, [...trail]);
  }
  const colorOf = new Map(projects.map((project) => [project.id, project.color]));

  // Tags: each one's pages, its own and those of tags nested under it.
  const tags = showsTags() ? tagIndex(doc) : null;
  const under = new Map<string, Set<string>>();
  if (tags) {
    for (const [pageId, keys] of tags.byPage) {
      for (const key of keys) {
        for (const ancestor of tagAncestors(key)) {
          const set = under.get(ancestor) ?? new Set<string>();
          set.add(pageId);
          under.set(ancestor, set);
        }
      }
    }
  }

  // Which pages are left once orphans and the filter have had their say.
  const tagged = (id: string) => (tags?.byPage.get(id)?.length ?? 0) > 0;
  const linked = new Set(pageEdges.flatMap((edge) => [edge.from, edge.to]));
  const isOrphan = (id: string) => (mode === "tags" || mode === "tagtree" ? !tagged(id) : !linked.has(id));
  const words = settings.filter.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (title: string) => words.every((word) => title.toLowerCase().includes(word));
  let pages = graph.nodes.filter((node) => {
    if (pageIds && !pageIds.has(node.id)) return false;
    if (hiddenIds.has(node.id)) return false;
    if (settings.orphans === "only" && !isOrphan(node.id)) return false;
    if (settings.orphans === "hide" && isOrphan(node.id)) return false;
    return true;
  });
  const wantedCentre = localCentre && pageById(doc, localCentre) ? localCentre : state.pageId;
  const centreId = settings.local ? wantedCentre : null;
  if (words.length) pages = pages.filter((node) => node.id === centreId || matches(node.title));
  const pageKeep = new Set(pages.map((node) => node.id));
  if (mode === "dirtree" && (words.length || settings.orphans !== "show")) {
    // The directories above a page that is kept stay, so it still reads as a tree.
    const up = new Map(directoryTreeItems(doc.pages).map((item) => [item.id, item.parent]));
    for (const id of [...pageKeep]) {
      for (let parent = up.get(id); parent && !pageKeep.has(parent); parent = up.get(parent)) pageKeep.add(parent);
    }
  }
  const tagKeep = new Set<string>();
  if (tags) {
    for (const tag of tags.tags) {
      const reaches = [...(under.get(tag.key) ?? [])].some((id) => pageKeep.has(id));
      if (hiddenIds.has(tagNodeId(tag.key))) continue;
      if (reaches || (words.length && settings.orphans !== "only" && matches(tag.name))) tagKeep.add(tag.key);
    }
    // A tag kept for its name keeps its parents too, so the tree holds together.
    for (const key of [...tagKeep]) for (const ancestor of tagAncestors(key)) if (!hiddenIds.has(tagNodeId(ancestor))) tagKeep.add(ancestor);
  }

  // The edges this mode draws.
  const edges: RawEdge[] = [];
  const parentOf = new Map<string, string>();
  for (const edge of pageEdges) {
    if (edge.kind === "link" && settings.links) edges.push(edge);
    if (edge.kind === "mention" && settings.mentions) edges.push(edge);
  }
  let treeItems: TreeItem[] | null = null;
  let untagged = false;
  if (mode === "links" && settings.tree) {
    for (const edge of graph.edges) if (edge.kind === "tree") edges.push({ from: edge.from, to: edge.to, kind: "tree" });
  }
  if (tags && (mode === "links" || mode === "tags")) {
    for (const tag of tags.tags) {
      if (tag.parent && tagKeep.has(tag.parent)) edges.push({ from: tagNodeId(tag.parent), to: tagNodeId(tag.key), kind: "tagtree" });
    }
    for (const [pageId, keys] of tags.byPage) for (const key of keys) edges.push({ from: tagNodeId(key), to: pageId, kind: "tag" });
  }
  if (tags && mode === "tagtree") {
    const keptPages = doc.pages.filter((page) => pageKeep.has(page.id));
    const tree = tagTreeItems(
      { tags: tags.tags.filter((tag) => tagKeep.has(tag.key)), byPage: tags.byPage },
      { pages: keptPages, untagged: settings.orphans !== "hide" },
    );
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
    treeItems = directoryTreeItems(doc.pages);
    for (const item of treeItems) {
      if (!item.parent) continue;
      parentOf.set(item.id, item.parent);
      edges.push({ from: item.parent, to: item.id, kind: "tree" });
    }
  }

  // The nodes: pages, then tags.
  const all = new Map<string, SimNode>();
  const blank = { index: 0, x: 0, y: 0, branch: false, tagName: "", orphan: false, order: 0, subject: null };
  const pageIndex = new Map(doc.pages.map((page, index) => [page.id, index]));
  const created = new Map(doc.pages.map((page) => [page.id, createdOf(page)]));
  const anyCreated = [...created.values()].some((time) => Number.isFinite(time));
  for (const node of graph.nodes) {
    if (!pageKeep.has(node.id)) continue;
    const d = degree.get(node.id) ?? 0;
    const page = pageById(doc, node.id);
    const base = colorOf.get(projectOf.get(node.id) ?? "") ?? PALETTE[0]!;
    const at = pageIndex.get(node.id) ?? 0;
    const time = created.get(node.id) ?? Number.NaN;
    all.set(node.id, {
      ...node,
      ...blank,
      degree: d,
      kind: "page",
      baseR: pageRadius(d),
      r: pageRadius(d) * settings.nodeSize,
      project: projectOf.get(node.id) ?? "",
      color: base,
      baseColor: base,
      // Dated pages first, by date; undated ones after, in note order.
      order: anyCreated ? (Number.isFinite(time) ? time : 8.64e15 + at) : at,
      orphan: isOrphan(node.id),
      subject: page ? { title: page.title || "Untitled page", path: pathOf.get(node.id) ?? [page.title], tags: [] } : null,
      pages: [],
    });
  }
  if (tags) {
    for (const tag of tags.tags) {
      if (!tagKeep.has(tag.key)) continue;
      const pagesUnder = [...(under.get(tag.key) ?? [])].filter((id) => pageKeep.has(id));
      all.set(tagNodeId(tag.key), {
        ...blank,
        id: tagNodeId(tag.key),
        title: mode === "tagtree" ? tagLabel(tag.name) : `#${tag.name}`,
        level: 0,
        degree: pagesUnder.length,
        kind: "tag",
        baseR: tagRadius(pagesUnder.length),
        r: tagRadius(pagesUnder.length) * settings.nodeSize,
        project: "",
        color: "",
        baseColor: "",
        order: Math.min(...pagesUnder.map((id) => all.get(id)?.order ?? Infinity), Infinity),
        pages: pagesUnder,
        tagName: `#${tag.name}`,
      });
    }
    if (untagged) {
      const pagesUnder = doc.pages.filter((page) => pageKeep.has(page.id) && !tagged(page.id)).map((page) => page.id);
      all.set(UNTAGGED_ID, {
        ...blank,
        id: UNTAGGED_ID,
        title: "Untagged",
        level: 0,
        degree: pagesUnder.length,
        kind: "tag",
        baseR: tagRadius(0),
        r: tagRadius(0) * settings.nodeSize,
        project: "",
        color: "",
        baseColor: "",
        order: -1,
        pages: pagesUnder,
        tagName: "Untagged",
      });
    }
  }

  // Local: what lies within `depth` steps of the centre page, over the edges drawn.
  let keep = new Set(all.keys());
  const centre = centreId && all.has(centreId) ? centreId : null;
  if (centre) {
    const reach = new Set([centre]);
    let frontier = new Set([centre]);
    for (let step = 0; step < settings.depth; step += 1) {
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
    if (treeItems) {
      for (const id of [...reach]) {
        let up = parentOf.get(id);
        while (up && !reach.has(up)) {
          reach.add(up);
          up = parentOf.get(up);
        }
      }
    }
    keep = new Set([...keep].filter((id) => reach.has(id)));
  }

  const nodes: SimNode[] = [];
  for (const node of all.values()) {
    if (!keep.has(node.id)) continue;
    const before = isTree(mode) ? undefined : (pinned.get(node.id) ?? previous.get(node.id));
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

  // The tree modes are laid out once, from the data; no simulation.
  if (treeItems) {
    const items = treeItems.filter((item) => byId.has(item.id)).map((item) => ({ id: item.id, parent: item.parent && byId.has(item.parent) ? item.parent : null }));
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

  // Groups read the tags too; collected only when some group exists.
  if (settings.groups.length) {
    for (const node of nodes) {
      if (!node.subject) continue;
      const page = pageById(doc, node.id);
      if (page) node.subject.tags = pageTags(page);
    }
  }

  return {
    nodes,
    edges: drawn.map((edge) => ({ ...edge, s: byId.get(edge.from)!.index, t: byId.get(edge.to)!.index })),
    centre,
    projects: projects.filter((project) => nodes.some((node) => node.project === project.id)),
    pageCount: nodes.filter((node) => node.kind === "page").length,
    tagCount: nodes.filter((node) => node.kind === "tag").length,
  };
}

/** Puts each page in its first matching group's colour; the rest keep their project's. */
function applyGroups(data: GraphData): number[] {
  const match = groupMatcher(settings.groups);
  const used: number[] = [];
  for (const node of data.nodes) {
    if (!node.subject) continue;
    const at = settings.groups.length ? match(node.subject) : -1;
    node.color = at >= 0 ? settings.groups[at]!.color : node.baseColor;
    if (at >= 0 && !used.includes(at)) used.push(at);
  }
  return used.sort((a, b) => a - b);
}

/**
 * Export (Markdown, a note, PDF or Word) through the shared actions
 * (`actions.ts` `exportPages`), fetched when used: that module is the
 * platform's, and may not offer it yet.
 */
function exportPagesLater(pageIds: string[]): void {
  void import("./actions")
    .then((actions) => {
      const run = (actions as unknown as { exportPages?: (ids: string[]) => void }).exportPages;
      if (typeof run === "function") run(pageIds);
      else toast("Export is not available here yet", "info");
    })
    .catch(() => toast("Export is not available here yet", "info"));
}

/* ------------------------------------------------------------------ *
 * Copy link and Reveal in sidebar, from a dot's menu
 * ------------------------------------------------------------------ */

/** Puts a link to the page on the system clipboard: HTML for the editor, `[[Title]]` as text. */
function copyLink(id: string): void {
  const page = pageById(state.doc, id);
  if (!page) return;
  const title = page.title || "Untitled page";
  const html = `<a href="#${page.id}">${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</a>`;
  const text = `[[${title}]]`;
  let written = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    event.clipboardData.setData("text/html", html);
    written = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } catch {
    // Handled below.
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  if (!written) void navigator.clipboard?.writeText(text).catch(() => {});
  toast(`Link to “${title}” copied`, "ok");
}

/** Unfolds the directories above a page in the sidebar, scrolls to it and marks it a moment. */
function revealInSidebar(id: string): void {
  for (const parent of ancestors(state.doc.pages, id)) pageOps.toggleCollapsed(parent.id, false);
  requestAnimationFrame(() => {
    const row = document.getElementById(`tree-${id}`);
    if (!row) {
      toast("The sidebar is hidden, or its filter hides this page", "info");
      return;
    }
    row.scrollIntoView({ block: "center" });
    row.classList.remove("graph-revealed");
    void row.offsetWidth;
    row.classList.add("graph-revealed");
    setTimeout(() => row.classList.remove("graph-revealed"), 1600);
  });
}

/* ------------------------------------------------------------------ *
 * The overlay
 * ------------------------------------------------------------------ */

export function openGraph(options: GraphOptions = {}): void {
  if (overlay) {
    closeGraph();
  }
  if (options.local !== undefined) settings.local = options.local;
  localCentre = options.local && options.centre ? options.centre : null;
  if (options.mode && MODES.some((mode) => mode.id === options.mode)) settings.mode = options.mode;
  chosen = options.pageIds ? new Set(options.pageIds.filter((id) => pageById(state.doc, id))) : null;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const returnFocus = document.activeElement as HTMLElement | null;

  let data: GraphData = { nodes: [], edges: [], centre: null, projects: [], pageCount: 0, tagCount: 0 };
  /** Each node's neighbours, by index. */
  let adjacent: number[][] = [];
  let sim: ForceSim | null = null;
  /** sim index → node index, and back (−1: not in the simulation). */
  let simNodes: number[] = [];
  let simIndexOf = new Int32Array(0);
  let frame = 0;
  let view = { x: 0, y: 0, k: 1 };
  let userMoved = false;
  let lastMode: Mode | null = null;
  /**
   * The node picked by a click (today: a tag, whose pages are lit). The
   * one place a pick lives, written only by `selectTag` (and cleared
   * when it leaves the graph), so it can be routed to the shared
   * Selection service later (docs/PLATFORM.md, P0-1). Hover and keyboard
   * focus are drawing state, not picks.
   */
  let selected: string | null = null;
  /**
   * The picked nodes (click, Shift-click, Space, "Select neighbours"):
   * written only through `pick()`, the seam for the shared Selection.
   */
  let picked = new Set<string>();
  let findMatches: SimNode[] = [];
  let findAt = -1;
  let findSet = new Set<number>();
  let hovered = -1;
  let focused = -1;
  let dragging = -1;
  /** Whether the canvas has the focus from the keyboard (not from a click on it). */
  let keyMode = false;
  const keyFocus = () => keyMode && document.activeElement === canvas;
  /** What stands out (hover, focus, a drag or a picked tag), and how far the rest has faded. */
  let lit: Set<number> | null = null;
  let litFrom = -1;
  let fade = 0;
  let fadeTarget = 0;
  /** Animate: which nodes are shown so far. */
  let lapse: { order: number[]; shown: number; start: number; duration: number } | null = null;
  let revealed: Uint8Array | null = null;

  /* ---- controls ---- */
  const modeButtons = MODES.map((mode) =>
    h("button.btn.btn--tiny", {
      text: mode.label,
      title: mode.hint,
      onClick: () => {
        if (settings.mode === mode.id) return;
        settings.mode = mode.id;
        storeMode(mode.id);
        selected = null;
        userMoved = false;
        rebuild(true);
      },
    }),
  );
  const scopeButtons = (["note", "local"] as const).map((scope) =>
    h("button.btn.btn--tiny", {
      text: scope === "note" ? "Whole note" : "Local",
      title: scope === "note" ? "Every page of the note" : "This page and what is near it",
      onClick: () => {
        settings.local = scope === "local";
        localCentre = null;
        userMoved = false;
        rebuild(true);
      },
    }),
  );

  const persist = () => storePrefs();

  /** A labelled range input with its value beside it. */
  const slider = (label: string, hint: string, min: number, max: number, step: number, get: () => number, set: (value: number) => void, format = (v: number) => String(v)) => {
    const input = h("input.graph__range", { type: "range", min: String(min), max: String(max), step: String(step), value: String(get()), "aria-label": label }) as HTMLInputElement;
    const out = h("output.graph__rangeout", { text: format(get()) });
    input.addEventListener("input", () => {
      set(Number(input.value));
      out.textContent = format(Number(input.value));
    });
    const sync = () => {
      input.value = String(get());
      out.textContent = format(get());
    };
    return { el: h("label.graph__slider", { title: hint }, h("span.graph__sliderlabel", { text: label }), input, out), sync };
  };

  const depth = slider("Depth", "How many links away from the page", 1, 5, 1, () => settings.depth, (value) => {
    settings.depth = value;
    persist();
    rebuild(true);
  });
  const depthWrap = depth.el;

  const checkbox = (label: string, key: "tree" | "tags" | "links" | "mentions" | "arrows", hint: string, relayout = true) => {
    const input = h("input", { type: "checkbox" }) as HTMLInputElement;
    input.checked = settings[key];
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      persist();
      if (relayout) rebuild(true);
      else kick();
    });
    return h("label.graph__field", { title: hint }, input, label);
  };
  const treeBox = checkbox("Tree edges", "tree", "Draw each page's line to its parent page, faintly");
  const tagsBox = checkbox("Tags", "tags", "Show tags as squares, tied to the pages that carry them");
  const linksBox = checkbox("Links", "links", "Draw links between pages (solid lines)");
  const mentionsBox = checkbox("Mentions", "mentions", "Draw @-mentions between pages (dashed lines)");
  const arrowsBox = checkbox("Arrows", "arrows", "Show which way each link points", false);

  const orphanSelect = h(
    "select.graph__select",
    { "aria-label": "Orphan pages" },
    h("option", { value: "show", text: "Show" }),
    h("option", { value: "hide", text: "Hide" }),
    h("option", { value: "only", text: "Only" }),
  ) as HTMLSelectElement;
  orphanSelect.value = settings.orphans;
  orphanSelect.addEventListener("change", () => {
    settings.orphans = orphanSelect.value as Orphans;
    persist();
    rebuild(true);
  });
  const orphanWrap = h("label.graph__field", {}, "Orphans", orphanSelect);

  const filter = h("input.graph__filter", { type: "search", placeholder: "Filter pages…", value: settings.filter, "aria-label": "Filter pages by title" }) as HTMLInputElement;
  filter.addEventListener("input", () => {
    settings.filter = filter.value;
    rebuild(true);
  });

  const find = h("input.graph__filter.graph__find", {
    type: "search",
    placeholder: "Find…",
    "aria-label": "Find a page or tag: Enter goes to the next match",
  }) as HTMLInputElement;
  const findOut = h("span.graph__count", { "aria-live": "polite" });
  find.addEventListener("input", () => runFind());
  const findKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !findMatches.length) return;
    event.preventDefault();
    findAt = (findAt + (event.shiftKey ? -1 : 1) + findMatches.length) % findMatches.length;
    const node = findMatches[findAt]!;
    centreOn(node);
    findOut.textContent = `${findAt + 1} of ${findMatches.length}: ${node.title}`;
  };

  /* ---- Display: sizes, arrows, labels, Animate ---- */
  const nodeSize = slider("Node size", "How big the dots are; a dot grows with its links", 0.3, 3, 0.05, () => settings.nodeSize, (value) => {
    settings.nodeSize = value;
    for (const node of data.nodes) node.r = node.baseR * value;
    persist();
    kick();
  });
  const lineWidth = slider("Line thickness", "How thick the lines are", 0.2, 5, 0.1, () => settings.lineWidth, (value) => {
    settings.lineWidth = value;
    persist();
    kick();
  });
  const textFade = slider("Text fade threshold", "Labels fade in as you zoom in; lower shows them sooner", -3, 3, 0.1, () => settings.textFade, (value) => {
    settings.textFade = value;
    persist();
    kick();
  });
  const animateButton = h("button.btn.btn--tiny.graph__animate", {
    text: "Animate",
    title: "Show the pages appearing one after another (by created date when pages have one, else in note order)",
    onClick: () => (lapse ? stopLapse() : startLapse()),
  });

  /* ---- Forces ---- */
  const forceSlider = (key: keyof ForceParams, label: string, hint: string) =>
    slider(label, hint, FORCE_LIMITS[key].min, FORCE_LIMITS[key].max, FORCE_LIMITS[key].step, () => settings.forces[key], (value) => {
      settings.forces = { ...settings.forces, [key]: value };
      persist();
      if (sim) {
        sim.params = { ...settings.forces };
        sim.reheat(0.3);
      }
      kick();
    });
  const forces = [
    forceSlider("centre", "Centre force", "How strongly everything is pulled to the middle"),
    forceSlider("repel", "Repel force", "How strongly dots push each other away"),
    forceSlider("link", "Link force", "How strongly a line pulls its two ends together"),
    forceSlider("distance", "Link distance", "How long a line likes to be"),
  ];
  const resetForces = h("button.btn.btn--tiny", {
    text: "Reset",
    title: "Put the forces back as they were",
    onClick: () => {
      settings.forces = { ...DEFAULT_FORCES };
      forces.forEach((entry) => entry.sync());
      persist();
      if (sim) {
        sim.params = { ...settings.forces };
        sim.reheat(0.5);
      }
      kick();
    },
  });

  /* ---- Groups: query → colour ---- */
  const groupList = h("ul.graph__groups", { "aria-label": "Colour groups" });
  const drawGroups = () => {
    groupList.replaceChildren(
      ...settings.groups.map((group, index) => {
        const colour = h("input.graph__groupcolor", { type: "color", value: group.color, "aria-label": `Colour of group ${index + 1}` }) as HTMLInputElement;
        const query = h("input.graph__filter.graph__groupquery", {
          type: "text",
          value: group.query,
          placeholder: "tag:#x, path:Project, title:…",
          "aria-label": `Query of group ${index + 1}`,
          spellcheck: "false",
        }) as HTMLInputElement;
        colour.addEventListener("input", () => {
          settings.groups[index] = { ...settings.groups[index]!, color: colour.value };
          groupsChanged();
        });
        query.addEventListener("input", () => {
          settings.groups[index] = { ...settings.groups[index]!, query: query.value };
          groupsChanged();
        });
        const remove = h("button.graph__close", {
          title: "Remove this group",
          "aria-label": `Remove group ${index + 1}`,
          html: iconSvg("lucide:x", 13),
          onClick: () => {
            settings.groups.splice(index, 1);
            drawGroups();
            groupsChanged(true);
          },
        });
        return h("li.graph__group", {}, colour, query, remove);
      }),
    );
  };
  const addGroup = h("button.btn.btn--tiny", {
    text: "New group",
    title: "Colour the pages a query matches",
    onClick: () => {
      settings.groups.push({ query: "", color: PALETTE[(settings.groups.length + 3) % PALETTE.length]! });
      drawGroups();
      groupsChanged(true);
      groupList.querySelector<HTMLInputElement>("li:last-child .graph__groupquery")?.focus();
    },
  });
  /** Groups need each page's tags; the first group (or a tag query) means a fresh gather. */
  let groupsHadTags = settings.groups.length > 0;
  function groupsChanged(structural = false): void {
    persist();
    if (settings.groups.length && !groupsHadTags) {
      groupsHadTags = true;
      rebuild(false);
      return;
    }
    groupsHadTags = settings.groups.length > 0;
    applyGroups(data);
    drawLegend();
    if (structural && settings.list) drawList();
    kick();
  }
  drawGroups();

  const listToggle = h("button.btn.btn--tiny", {
    text: "List",
    title: "Show the pages and their links as a list",
    "aria-pressed": String(settings.list),
    onClick: () => {
      settings.list = !settings.list;
      rebuild(false);
    },
  });
  const fitButton = h("button.btn.btn--tiny", {
    text: "Fit",
    title: "Fit the graph to the window",
    onClick: () => {
      userMoved = false;
      fit();
      kick();
    },
  });
  const closeButton = h("button.graph__close", { title: "Close (Esc)", "aria-label": "Close the graph", html: iconSvg("lucide:x", 16), onClick: () => close() });
  const count = h("span.graph__count", { "aria-live": "polite" });
  // Limited to some pages: say so, and offer the way back to all of them.
  const chosenChip = h("button.graph__chip", {
    title: "Show every page of the note",
    hidden: !chosen,
    onClick: () => {
      chosen = null;
      chosenChip.hidden = true;
      userMoved = false;
      rebuild(true);
    },
  });
  if (chosen) {
    const n = chosen.size;
    chosenChip.append(`Showing ${n} chosen page${n === 1 ? "" : "s"}`, h("span.graph__chipx", { html: iconSvg("lucide:x", 12), "aria-hidden": "true" }));
    chosenChip.setAttribute("aria-label", `Showing ${n} chosen page${n === 1 ? "" : "s"}: show every page instead`);
  }

  // Everything but the few controls used all the time: in a panel under
  // "Display", in collapsible sections whose open state is remembered.
  const section = (id: string, title: string, ...children: (HTMLElement | null)[]) => {
    const details = h("details.graph__section", { open: settings.open.includes(id) }, h("summary.graph__sectionhead", { text: title }), h("div.graph__sectionbody", {}, ...children));
    details.addEventListener("toggle", () => {
      const open = (details as HTMLDetailsElement).open;
      settings.open = open ? [...new Set([...settings.open, id])] : settings.open.filter((entry) => entry !== id);
      persist();
    });
    return details;
  };
  const displayPanel = h(
    "div.graph__panel",
    { id: "graph-display", role: "group", "aria-label": "Display options", hidden: true },
    section(
      "filters",
      "Filters",
      filter,
      depthWrap,
      h("div.graph__panelrow", {}, linksBox, mentionsBox),
      h("div.graph__panelrow", {}, tagsBox, treeBox),
      orphanWrap,
    ),
    section(
      "groups",
      "Groups",
      groupList,
      h("div.graph__panelrow", {}, addGroup),
      h("p.graph__hint", { text: "A page takes the first group it matches. Queries: tag:#x, path:Project/Module, title:text, or plain text; -term to exclude." }),
    ),
    section("display", "Display", h("div.graph__panelrow", {}, arrowsBox), textFade.el, nodeSize.el, lineWidth.el, h("div.graph__panelrow", {}, animateButton)),
    section("forces", "Forces", ...forces.map((entry) => entry.el), h("div.graph__panelrow", {}, resetForces)),
  );
  const displayButton = h("button.btn.btn--tiny", {
    text: "Display",
    title: "Filters, colour groups, sizes, forces and Animate",
    "aria-expanded": "false",
    "aria-controls": "graph-display",
    onClick: () => {
      displayPanel.hidden = !displayPanel.hidden;
      displayButton.setAttribute("aria-expanded", String(!displayPanel.hidden));
      if (!displayPanel.hidden) displayPanel.querySelector<HTMLElement>("summary")?.focus();
    },
  });
  const bar = h(
    "div.graph__bar",
    {},
    h("h2.graph__title", { id: "graph-title" }, h("span", { html: iconSvg("lucide:share-2", 15), "aria-hidden": "true" }), "Graph"),
    h("div.graph__seg", { role: "group", "aria-label": "Layout" }, ...modeButtons),
    h("div.graph__seg", { role: "group", "aria-label": "Which pages" }, ...scopeButtons),
    chosenChip,
    find,
    findOut,
    h("span.graph__spacer"),
    count,
    displayButton,
    fitButton,
    listToggle,
    closeButton,
    displayPanel,
  );

  /* ---- the drawing ---- */
  const canvas = h("canvas.graph__canvas", {
    tabindex: "0",
    role: "application",
    "aria-roledescription": "graph",
    "aria-describedby": "graph-keys",
  }) as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const keysHelp = h("p.graph__sr", { id: "graph-keys", text: "Arrow keys go to the nearest page that way, Enter opens it, Control+Enter opens it and keeps the graph, Shift+F10 opens its menu, Home goes to the open page." });
  const live = h("p.graph__sr", { "aria-live": "polite", role: "status" });
  const legend = h("ul.graph__legend", { "aria-label": "Key" });
  const tagPanel = h("section.graph__tagpanel", { "aria-label": "Pages with this tag", hidden: true });
  const stage = h("div.graph__stage", {}, canvas, legend, tagPanel, keysHelp, live);
  const list = h("div.graph__list");
  const empty = h("p.graph__empty");
  // Reads the theme's colours for the canvas (it cannot use CSS variables).
  const probe = h("span.graph__probe", { "aria-hidden": "true" });

  const root = h("div.graph", { role: "region", "aria-labelledby": "graph-title", tabindex: "-1" }, bar, stage, list, empty, probe);
  overlay = root;

  /* ---- colours ---- */
  const ink = { bg: "#000", text: "#fff", dim: "#aaa", muted: "#888", accent: "#7b96ff", accentDim: "#334", raised: "#222" };
  const readInk = () => {
    const read = (variable: string, fallback: string) => {
      probe.style.color = fallback;
      probe.style.color = `var(${variable}, ${fallback})`;
      return getComputedStyle(probe).color || fallback;
    };
    ink.bg = read("--bg", "#0f1216");
    ink.text = read("--text", "#e6e9ee");
    ink.dim = read("--text-dim", "#a4adb9");
    ink.muted = read("--muted", "#7d8896");
    ink.accent = read("--accent", "#7b96ff");
    ink.accentDim = read("--accent-dim", "#2a3352");
    ink.raised = read("--raised", "#1d232b");
  };
  const themeWatch = new MutationObserver(() => {
    readInk();
    kick();
  });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });

  /* ---- the canvas's size, crisp at any devicePixelRatio ---- */
  let width = 0;
  let height = 0;
  let dpr = 1;
  const resize = () => {
    const box = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    width = box.width;
    height = box.height;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    if (!userMoved) fit();
    draw();
  };
  const sizeWatch = new ResizeObserver(() => resize());
  sizeWatch.observe(canvas);

  function fit(): void {
    const shown = data.nodes.filter((node) => !revealed || revealed[node.index]);
    if (!shown.length || !width) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of shown) {
      minX = Math.min(minX, node.x);
      maxX = Math.max(maxX, node.x);
      minY = Math.min(minY, node.y);
      maxY = Math.max(maxY, node.y);
    }
    // A tree's labels run sideways, so leave room for them.
    const side = isTree(settings.mode) ? 130 : 40;
    minX -= side;
    maxX += side;
    minY -= 40;
    maxY += 40;
    const k = clamp(Math.min(width / (maxX - minX || 1), height / (maxY - minY || 1)), 0.05, 2);
    view = { k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k };
  }

  function centreOn(node: SimNode): void {
    const k = Math.max(view.k, 0.9);
    view = { k, x: width / 2 - node.x * k, y: height / 2 - node.y * k };
    userMoved = true;
    kick();
  }

  /** Pans just enough to bring a node into view. */
  function keepInView(node: SimNode): void {
    const sx = view.x + node.x * view.k;
    const sy = view.y + node.y * view.k;
    const margin = 60;
    if (sx < margin || sx > width - margin || sy < margin || sy > height - margin) centreOn(node);
  }

  /* ---- the simulation ---- */
  /** (Re)makes the simulation over the shown nodes, starting from where they are. */
  function buildSim(alpha: number): void {
    if (isTree(settings.mode)) {
      sim = null;
      return;
    }
    simNodes = data.nodes.filter((node) => !revealed || revealed[node.index]).map((node) => node.index);
    simIndexOf = new Int32Array(data.nodes.length).fill(-1);
    simNodes.forEach((nodeIndex, i) => (simIndexOf[nodeIndex] = i));
    const links: SimLink[] = [];
    for (const edge of data.edges) {
      const s = simIndexOf[edge.s]!;
      const t = simIndexOf[edge.t]!;
      if (s < 0 || t < 0) continue;
      const [distance, strength] = REST[edge.kind];
      links.push({ source: s, target: t, distance, strength });
    }
    const before = sim;
    sim = new ForceSim(simNodes.length, links, {
      seed: 1,
      params: settings.forces,
      x: simNodes.map((i) => data.nodes[i]!.x),
      y: simNodes.map((i) => data.nodes[i]!.y),
    });
    sim.alpha = alpha;
    simNodes.forEach((nodeIndex, i) => {
      if (pinned.has(data.nodes[nodeIndex]!.id)) sim!.fixed[i] = 1;
    });
    if (before && dragging >= 0 && simIndexOf[dragging]! >= 0) {
      sim.fixed[simIndexOf[dragging]!] = 1;
      sim.alphaTarget = 0.3;
    }
  }

  /** Copies the simulation's positions back onto the nodes. */
  const readBack = () => {
    if (!sim) return;
    for (let i = 0; i < simNodes.length; i += 1) {
      const node = data.nodes[simNodes[i]!]!;
      node.x = sim.x[i]!;
      node.y = sim.y[i]!;
    }
  };

  /* ---- the frame loop: runs only while something moves ---- */
  let scheduled = false;
  function kick(): void {
    if (scheduled || !overlay) return;
    scheduled = true;
    frame = requestAnimationFrame(step);
  }

  function step(now: number): void {
    scheduled = false;
    let again = false;
    if (lapse) again = lapseStep(now) || again;
    if (sim && !sim.settled && !reduced) {
      sim.tick();
      readBack();
      if (!userMoved) fit();
      again = true;
    }
    if (Math.abs(fade - fadeTarget) > 0.01) {
      fade += (fadeTarget - fade) * 0.22;
      again = true;
    } else fade = fadeTarget;
    if (fade === 0 && fadeTarget === 0 && litFrom < 0 && !selected) lit = null;
    draw();
    if (again) kick();
  }

  /** Starts the layout moving (or, with reduced motion, settles it at once). */
  function run(alpha: number): void {
    if (!sim) {
      if (!userMoved) fit();
      kick();
      return;
    }
    sim.alpha = Math.max(sim.alpha, alpha);
    if (reduced) {
      sim.settle(800);
      readBack();
      if (!userMoved) fit();
    }
    kick();
  }

  /* ---- Animate: the pages appear one after another ---- */
  function startLapse(): void {
    if (!data.nodes.length || settings.list) return;
    const order = data.nodes
      .map((node) => node.index)
      .sort((a, b) => data.nodes[a]!.order - data.nodes[b]!.order || a - b);
    if (!reduced && !isTree(settings.mode)) {
      // Every node will be dropped in beside a neighbour that is already there.
      for (const node of data.nodes) {
        node.x = 0;
        node.y = 0;
      }
    } else if (sim) {
      sim.settle(800);
      readBack();
    }
    revealed = new Uint8Array(data.nodes.length);
    lapse = { order, shown: 0, start: performance.now(), duration: clamp(order.length * 70, 2500, 12000) };
    animateButton.textContent = "Stop";
    animateButton.setAttribute("aria-pressed", "true");
    userMoved = false;
    live.textContent = `Animating ${order.length} pages`;
    kick();
  }

  function stopLapse(): void {
    if (!lapse) return;
    for (const index of lapse.order) placeNew(index);
    lapse = null;
    revealed = null;
    animateButton.textContent = "Animate";
    animateButton.setAttribute("aria-pressed", "false");
    buildSim(0.3);
    run(0.3);
  }

  /** Drops a node in beside a neighbour that is already shown (or near the middle). */
  function placeNew(index: number): void {
    if (!revealed || revealed[index]) return;
    revealed[index] = 1;
    if (reduced || isTree(settings.mode)) return;
    const node = data.nodes[index]!;
    const anchor = adjacent[index]?.find((other) => revealed![other]);
    const angle = index * 2.399963;
    const reach = anchor === undefined ? 30 + Math.sqrt(lapse?.shown ?? 0) * 12 : 18;
    const base = anchor === undefined ? { x: 0, y: 0 } : data.nodes[anchor]!;
    node.x = base.x + Math.cos(angle) * reach;
    node.y = base.y + Math.sin(angle) * reach;
  }

  function lapseStep(now: number): boolean {
    if (!lapse || !revealed) return false;
    const due = Math.min(lapse.order.length, Math.floor(((now - lapse.start) / lapse.duration) * lapse.order.length) + 1);
    if (due > lapse.shown) {
      while (lapse.shown < due) {
        placeNew(lapse.order[lapse.shown]!);
        lapse.shown += 1;
      }
      if (!reduced && !isTree(settings.mode)) {
        buildSim(Math.max(sim?.alpha ?? 0, 0.4));
        if (sim) sim.alphaTarget = 0.1;
      }
      if (!userMoved && (reduced || isTree(settings.mode))) fit();
    }
    if (lapse.shown >= lapse.order.length) {
      lapse = null;
      revealed = null;
      animateButton.textContent = "Animate";
      animateButton.setAttribute("aria-pressed", "false");
      live.textContent = "Animation finished";
      if (sim) sim.alphaTarget = 0;
      return true;
    }
    return true;
  }

  /* ---- hover, focus and selection: a dot and its neighbours stand out ---- */
  /** The set a clicked tag lights up: the tag, its pages and the tags between. */
  const selectedSet = (): Set<number> | null => {
    if (!selected) return null;
    const node = data.nodes.find((entry) => entry.id === selected);
    if (!node) return null;
    const ids = new Set([node.id, ...node.pages]);
    if (node.id !== UNTAGGED_ID) {
      const prefix = `${node.id}/`;
      for (const other of data.nodes) if (other.id.startsWith(prefix)) ids.add(other.id);
    }
    return new Set(data.nodes.filter((entry) => ids.has(entry.id)).map((entry) => entry.index));
  };
  /** Recomputes what stands out: the dragged, hovered or focused dot, else a picked tag. */
  const relight = () => {
    const active = dragging >= 0 ? dragging : hovered >= 0 ? hovered : keyFocus() ? focused : -1;
    if (active >= 0) {
      if (active !== litFrom || !lit) lit = new Set([active, ...(adjacent[active] ?? [])]);
      litFrom = active;
      fadeTarget = 1;
    } else if (selected) {
      lit = selectedSet();
      litFrom = -1;
      fadeTarget = lit ? 1 : 0;
    } else if (picked.size) {
      // The picks and their neighbours stand out.
      const set = new Set<number>();
      for (const node of data.nodes) {
        if (!picked.has(node.id)) continue;
        set.add(node.index);
        for (const other of adjacent[node.index] ?? []) set.add(other);
      }
      lit = set;
      litFrom = -1;
      fadeTarget = 1;
    } else {
      // Keep the last set while it fades out.
      litFrom = -1;
      fadeTarget = 0;
    }
    if (reduced) fade = fadeTarget;
    kick();
  };

  const titleOf = (id: string) => data.nodes.find((node) => node.id === id)?.title ?? "";
  const pageButton = (id: string, main = false) =>
    h(main ? "button.graph__pagebtn.graph__pagebtn--main" : "button.graph__pagebtn", { text: titleOf(id) || pageById(state.doc, id)?.title || "Untitled page", onClick: () => openNode(id) });

  /**
   * Changes the picked nodes: the one place picks are written, so they
   * can be routed to the shared Selection service later
   * (docs/PLATFORM.md, P0-1).
   */
  function pick(ids: string[], mode: "replace" | "add" | "toggle" | "clear"): void {
    if (mode === "clear") picked = new Set();
    else if (mode === "replace") picked = new Set(ids);
    else for (const id of ids) {
      if (mode === "toggle" && picked.has(id)) picked.delete(id);
      else picked.add(id);
    }
    if (mode !== "clear" || ids.length) live.textContent = picked.size ? `${picked.size} selected` : "Nothing selected";
    relight();
  }

  function showLocal(id: string): void {
    settings.local = true;
    localCentre = id;
    userMoved = false;
    rebuild(true);
  }

  function setPinned(node: SimNode, on: boolean): void {
    const si = simIndexOf[node.index] ?? -1;
    if (on) pinned.set(node.id, { x: node.x, y: node.y });
    else pinned.delete(node.id);
    if (sim && si >= 0) {
      sim.fixed[si] = on ? 1 : 0;
      if (!on) {
        sim.reheat(0.2);
        kick();
      }
    }
    kick();
  }

  function hideNodes(ids: string[]): void {
    for (const id of ids) hiddenIds.add(id);
    pick(ids, "clear");
    picked = new Set([...picked].filter((id) => !hiddenIds.has(id)));
    rebuild(false);
    live.textContent = `${ids.length} hidden. Right-click the background to show hidden nodes.`;
  }

  function selectTag(node: SimNode | null): void {
    selected = node?.id ?? null;
    if (!node) {
      tagPanel.hidden = true;
      tagPanel.replaceChildren();
    } else {
      const name = node.tagName;
      tagPanel.replaceChildren(
        h(
          "div.graph__tagpanelhead",
          {},
          h("h3", { text: name }),
          h("span.graph__deg", { text: `${node.pages.length} page${node.pages.length === 1 ? "" : "s"}` }),
          h("button.graph__close", { title: "Close", "aria-label": `Close the list of pages tagged ${name}`, html: iconSvg("lucide:x", 14), onClick: () => selectTag(null) }),
        ),
        node.pages.length
          ? h("ul.graph__tagpages", {}, ...node.pages.map((id) => h("li", {}, pageButton(id))))
          : h("p.graph__deg", { text: "No pages shown carry it." }),
      );
      tagPanel.hidden = false;
    }
    relight();
  }

  function runFind(): void {
    const wanted = find.value.trim().toLowerCase();
    findMatches = wanted ? data.nodes.filter((node) => node.title.toLowerCase().includes(wanted)) : [];
    findAt = -1;
    findSet = new Set(findMatches.map((node) => node.index));
    findOut.textContent = wanted ? (findMatches.length ? `${findMatches.length} found` : "None found") : "";
    kick();
  }

  const describe = (node: SimNode) => {
    if (node.kind === "tag") return `Tag ${node.tagName}, ${node.pages.length} page${node.pages.length === 1 ? "" : "s"}`;
    const parts = [`${node.title || "Untitled page"}, ${node.degree} link${node.degree === 1 ? "" : "s"}`];
    if (node.id === state.pageId) parts.push("the open page");
    if (node.orphan) parts.push("orphan");
    return parts.join(", ");
  };

  function focusNode(index: number, announce = true): void {
    focused = index;
    const node = data.nodes[index];
    if (!node) return;
    keepInView(node);
    if (announce) live.textContent = describe(node);
    relight();
  }

  /* ---- drawing ---- */
  const isShown = (index: number) => !revealed || revealed[index] === 1;
  const DASH: Partial<Record<EdgeKind, number[]>> = { mention: [5, 3], tree: [3, 3], also: [1, 4] };

  /** `roundRect`, where the engine has it (older WebKitGTK does not). */
  const roundRect = (x: number, y: number, w: number, hgt: number, radius: number) => {
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, hgt, radius);
    else ctx.rect(x, y, w, hgt);
  };

  function draw(): void {
    if (!width || !height || stage.hidden) return;
    // Moved to another screen, or the zoom changed: redo the backing store.
    if ((window.devicePixelRatio || 1) !== dpr) {
      resize();
      return;
    }
    const { k } = view;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!data.nodes.length) return;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * view.x, dpr * view.y);

    const focusing = !!lit && fade > 0.001;
    const dimmed = 1 - 0.85 * fade;
    const finding = findSet.size > 0 || !!find.value.trim();
    const hotEdge = (edge: SimEdge) => {
      if (!lit) return false;
      if (litFrom >= 0) return edge.s === litFrom || edge.t === litFrom;
      return lit.has(edge.s) && lit.has(edge.t);
    };

    // Lines: one path per kind, the standing-out ones last and on top.
    const lw = settings.lineWidth / k;
    for (const hot of [false, true]) {
      if (hot && !focusing) break;
      const byKind = new Map<EdgeKind, SimEdge[]>();
      for (const edge of data.edges) {
        if (!isShown(edge.s) || !isShown(edge.t)) continue;
        if (focusing && hotEdge(edge) !== hot) continue;
        const group = byKind.get(edge.kind);
        if (group) group.push(edge);
        else byKind.set(edge.kind, [edge]);
      }
      for (const [kind, edges] of byKind) {
        const tagLine = kind === "tag" || kind === "tagtree" || kind === "also";
        let alpha = kind === "tree" ? 0.25 : kind === "tagtree" ? 0.6 : tagLine ? 0.4 : 0.5;
        if (finding) alpha *= 0.6;
        if (focusing) alpha = hot ? 0.95 : alpha * dimmed;
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = hot ? ink.accent : tagLine ? ink.accent : ink.muted;
        ctx.lineWidth = (kind === "tagtree" ? 1.5 : 1.1) * lw * (hot ? 1.5 : 1);
        ctx.setLineDash((DASH[kind] ?? []).map((dash) => dash / k));
        ctx.beginPath();
        for (const edge of edges) {
          const a = data.nodes[edge.s]!;
          const b = data.nodes[edge.t]!;
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
        // Arrowheads, at the target's rim.
        if (settings.arrows && (kind === "link" || kind === "mention")) {
          const size = (4 + settings.lineWidth * 1.5) / k;
          ctx.fillStyle = ctx.strokeStyle;
          ctx.beginPath();
          for (const edge of edges) {
            const a = data.nodes[edge.s]!;
            const b = data.nodes[edge.t]!;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.hypot(dx, dy);
            if (d < b.r + size * 2) continue;
            const ux = dx / d;
            const uy = dy / d;
            const tipX = b.x - ux * (b.r + 1 / k);
            const tipY = b.y - uy * (b.r + 1 / k);
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(tipX - ux * size * 1.6 - uy * size * 0.7, tipY - uy * size * 1.6 + ux * size * 0.7);
            ctx.lineTo(tipX - ux * size * 1.6 + uy * size * 0.7, tipY - uy * size * 1.6 - ux * size * 0.7);
            ctx.closePath();
          }
          ctx.fill();
        }
      }
    }
    ctx.setLineDash([]);

    // Dots and squares.
    const nodeAlpha = (node: SimNode) => {
      let alpha = node.orphan && node.kind === "page" ? 0.45 : 1;
      if (finding && !findSet.has(node.index)) alpha *= 0.4;
      if (focusing && !lit!.has(node.index)) alpha *= dimmed;
      return alpha;
    };
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      ctx.globalAlpha = nodeAlpha(node);
      if (node.kind === "tag") {
        const side = node.r * 1.7;
        ctx.fillStyle = node.id === UNTAGGED_ID ? ink.raised : ink.accentDim;
        ctx.strokeStyle = node.id === UNTAGGED_ID ? ink.muted : ink.accent;
        ctx.lineWidth = (node.id === selected ? 3 : 1.5) / k;
        ctx.beginPath();
        roundRect(node.x - side / 2, node.y - side / 2, side, side, 2.5);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = node.color;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Rings: the open page, the local graph's centre, find matches, the keyboard focus.
    const ring = (node: SimNode, colour: string, widthPx: number, gapPx: number) => {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colour;
      ctx.lineWidth = widthPx / k;
      ctx.beginPath();
      if (node.kind === "tag") {
        const side = node.r * 1.7 + (gapPx * 2) / k;
        roundRect(node.x - side / 2, node.y - side / 2, side, side, 3);
      } else ctx.arc(node.x, node.y, node.r + gapPx / k, 0, Math.PI * 2);
      ctx.stroke();
    };
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      if (findSet.has(node.index)) ring(node, ink.accent, 2.5, 2);
      if (node.id === data.centre) ring(node, ink.accent, 2.5, 2.5);
      if (node.id === state.pageId) ring(node, ink.text, 2, 3);
      if (picked.has(node.id)) ring(node, ink.accent, 3.5, node.id === state.pageId ? 6.5 : 3);
      if (pinned.has(node.id)) {
        // A pin: a small dot on the rim.
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink.text;
        ctx.beginPath();
        ctx.arc(node.x + node.r * 0.75, node.y - node.r * 0.75, 2.2 / k, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (focused >= 0 && keyFocus() && data.nodes[focused] && isShown(focused)) {
      const node = data.nodes[focused]!;
      ring(node, ink.accent, 2.5, 5.5);
    }

    // Labels, in screen space so they stay crisp: they fade in as you zoom
    // in; those of what stands out always show.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const tree = isTree(settings.mode);
    const threshold = 0.6 * Math.pow(2, settings.textFade) * (tree ? 0.6 : 1);
    const zoomAlpha = clamp((k - threshold * 0.7) / (threshold * 0.6), 0, 1);
    ctx.font = "11px system-ui, -apple-system, 'Segoe UI', sans-serif";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = ink.bg;
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      const isLit = focusing && lit!.has(node.index);
      const special = isLit || findSet.has(node.index) || node.index === hovered || node.index === focused || node.id === selected;
      let alpha = special ? 1 : zoomAlpha * nodeAlpha(node);
      if (alpha < 0.03) continue;
      if (special && focusing && !isLit && !findSet.has(node.index)) alpha *= dimmed;
      const sx = view.x + node.x * k;
      const sy = view.y + node.y * k;
      if (sx < -200 || sx > width + 200 || sy < -40 || sy > height + 40) continue;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = node.kind === "tag" ? (node.id === UNTAGGED_ID ? ink.muted : ink.accent) : special ? ink.text : ink.dim;
      let lx = sx;
      let ly = sy;
      if (tree) {
        ctx.textAlign = node.branch ? "right" : "left";
        ctx.textBaseline = "middle";
        lx = sx + (node.branch ? -1 : 1) * (node.r * k + 5);
      } else {
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ly = sy + (node.kind === "tag" ? node.r * 0.85 : node.r) * k + 3;
      }
      const text = node.title.length > 48 ? `${node.title.slice(0, 47)}…` : node.title;
      ctx.strokeText(text, lx, ly);
      ctx.fillText(text, lx, ly);
    }
    ctx.globalAlpha = 1;
  }

  /* ---- pointer: drag a dot, pan the background, pinch, click to go ---- */
  const toWorld = (clientX: number, clientY: number) => {
    const box = canvas.getBoundingClientRect();
    return { x: (clientX - box.left - view.x) / view.k, y: (clientY - box.top - view.y) / view.k };
  };

  /** The dot under a point, topmost first; a small dot still has a few pixels to aim at. */
  const hit = (clientX: number, clientY: number): number => {
    const at = toWorld(clientX, clientY);
    const slack = 4 / view.k;
    let best = -1;
    let bestD = Infinity;
    for (let i = data.nodes.length - 1; i >= 0; i -= 1) {
      if (!isShown(i)) continue;
      const node = data.nodes[i]!;
      const d = Math.hypot(node.x - at.x, node.y - at.y);
      const reach = Math.max(node.r, 5 / view.k) + slack;
      if (d <= reach && d < bestD) {
        best = i;
        bestD = d;
      }
    }
    return best;
  };

  const zoomAt = (px: number, py: number, factor: number) => {
    const k = clamp(view.k * factor, 0.03, 8);
    view = { k, x: px - ((px - view.x) / view.k) * k, y: py - ((py - view.y) / view.k) * k };
    userMoved = true;
    kick();
  };

  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; k: number } | null = null;
  let gesture: { kind: "node" | "pan"; index: number; start: { x: number; y: number }; origin: { x: number; y: number }; moved: boolean } | null = null;

  canvas.addEventListener("pointerdown", (event) => {
    keyMode = false;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      // A second finger: pinch, and whatever the first was doing stops.
      endDrag();
      gesture = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, k: view.k };
      return;
    }
    if (pointers.size > 2) return;
    const index = hit(event.clientX, event.clientY);
    gesture = {
      kind: index >= 0 ? "node" : "pan",
      index,
      start: { x: event.clientX - view.x, y: event.clientY - view.y },
      origin: { x: event.clientX, y: event.clientY },
      moved: false,
    };
    if (index < 0) canvas.classList.add("graph__canvas--panning");
  });

  canvas.addEventListener("pointermove", (event) => {
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1;
      const box = canvas.getBoundingClientRect();
      zoomAt((a!.x + b!.x) / 2 - box.left, (a!.y + b!.y) / 2 - box.top, (pinch.k * (d / pinch.d)) / view.k);
      return;
    }
    if (!gesture) {
      // Hover.
      const index = hit(event.clientX, event.clientY);
      if (index !== hovered) {
        hovered = index;
        canvas.classList.toggle("graph__canvas--over", index >= 0);
        relight();
      }
      return;
    }
    if (!gesture.moved && Math.hypot(event.clientX - gesture.origin.x, event.clientY - gesture.origin.y) < 3) return;
    gesture.moved = true;
    if (gesture.kind === "pan") {
      userMoved = true;
      view.x = event.clientX - gesture.start.x;
      view.y = event.clientY - gesture.start.y;
      kick();
      return;
    }
    // Dragging a dot: it follows the pointer and, with live physics, pulls its neighbours along.
    const index = gesture.index;
    const node = data.nodes[index]!;
    const at = toWorld(event.clientX, event.clientY);
    node.x = at.x;
    node.y = at.y;
    if (dragging !== index) {
      dragging = index;
      relight();
    }
    const si = simIndexOf[index] ?? -1;
    if (sim && si >= 0 && !reduced) {
      sim.fixed[si] = 1;
      sim.x[si] = at.x;
      sim.y[si] = at.y;
      sim.alphaTarget = 0.3;
      sim.reheat(0.3);
    } else if (sim && si >= 0) {
      sim.x[si] = at.x;
      sim.y[si] = at.y;
    }
    userMoved = true;
    kick();
  });

  function endDrag(): void {
    if (dragging < 0) return;
    const si = simIndexOf[dragging] ?? -1;
    const node = data.nodes[dragging];
    if (node && pinned.has(node.id)) pinned.set(node.id, { x: node.x, y: node.y });
    if (sim && si >= 0) {
      // Let go: it floats again (unless pinned) and the whole settles.
      sim.fixed[si] = node && pinned.has(node.id) ? 1 : 0;
      sim.alphaTarget = lapse ? 0.1 : 0;
    }
    dragging = -1;
    relight();
  }

  const pointerUp = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (pinch) {
      if (pointers.size < 2) pinch = null;
      return;
    }
    canvas.classList.remove("graph__canvas--panning");
    const done = gesture;
    gesture = null;
    endDrag();
    if (!done || done.moved || event.type === "pointercancel") return;
    if (done.kind === "pan") {
      // A click on the background lets go of a shown tag and of the picks.
      if (selected) selectTag(null);
      if (picked.size && !event.shiftKey) pick([], "clear");
      return;
    }
    const node = data.nodes[done.index];
    if (!node) return;
    focused = done.index;
    clickNode(node, event);
  };

  /**
   * A click on a node: Shift adds it to (or takes it from) the picks;
   * otherwise it is picked and, unless a second click follows (a
   * double-click shows its local graph), opened: Ctrl keeps the graph.
   */
  let pendingClick: { id: string; at: number; timer: number } | null = null;
  function clickNode(node: SimNode, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void {
    if (event.shiftKey) {
      pick([node.id], "toggle");
      return;
    }
    const now = performance.now();
    if (pendingClick && pendingClick.id === node.id && now - pendingClick.at < 350) {
      clearTimeout(pendingClick.timer);
      pendingClick = null;
      if (node.kind === "page") showLocal(node.id);
      return;
    }
    if (pendingClick) clearTimeout(pendingClick.timer);
    pick([node.id], "replace");
    if (node.kind === "tag") {
      selectTag(selected === node.id ? null : node);
      pendingClick = null;
      return;
    }
    const keep = event.ctrlKey || event.metaKey;
    pendingClick = {
      id: node.id,
      at: now,
      timer: window.setTimeout(() => {
        pendingClick = null;
        openNode(node.id, keep ? "keep" : "close");
      }, 260),
    };
  }
  canvas.addEventListener("pointerup", pointerUp);
  canvas.addEventListener("pointercancel", pointerUp);
  canvas.addEventListener("pointerleave", () => {
    if (gesture || hovered < 0) return;
    hovered = -1;
    canvas.classList.remove("graph__canvas--over");
    relight();
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      // A trackpad pinch arrives as a wheel with Ctrl held: small steps, so a stronger factor.
      const rate = event.ctrlKey ? 0.01 : 0.0015;
      zoomAt(event.clientX - box.left, event.clientY - box.top, Math.exp(-event.deltaY * lines * rate));
    },
    { passive: false },
  );

  canvas.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const index = hit(event.clientX, event.clientY);
    if (index < 0) {
      menuAt(event.clientX, event.clientY, canvasMenuEntries());
      return;
    }
    focused = index;
    nodeMenu(index, event.clientX, event.clientY);
  });

  let pointerFocus = false;
  canvas.addEventListener("mousedown", () => (pointerFocus = true));
  canvas.addEventListener("focus", () => {
    // Focus from a click is not keyboard focus: no ring, no announcement, no panning.
    keyMode = !pointerFocus;
    pointerFocus = false;
    if (!keyMode) return;
    if (focused < 0 || !data.nodes[focused]) {
      const current = data.nodes.find((node) => node.id === (data.centre ?? state.pageId));
      focused = current?.index ?? nearestToMiddle();
    }
    if (focused >= 0) focusNode(focused);
  });
  canvas.addEventListener("blur", () => relight());

  const nearestToMiddle = () => {
    const at = toWorld(canvas.getBoundingClientRect().left + width / 2, canvas.getBoundingClientRect().top + height / 2);
    let best = -1;
    let bestD = Infinity;
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      const d = Math.hypot(node.x - at.x, node.y - at.y);
      if (d < bestD) {
        best = node.index;
        bestD = d;
      }
    }
    return best;
  };

  /** The nearest dot in a direction, preferring those straight ahead. */
  const nearestToward = (from: number, dx: number, dy: number): number => {
    const origin = data.nodes[from];
    if (!origin) return nearestToMiddle();
    let best = -1;
    let bestScore = Infinity;
    for (const node of data.nodes) {
      if (node.index === from || !isShown(node.index)) continue;
      const vx = node.x - origin.x;
      const vy = node.y - origin.y;
      const d = Math.hypot(vx, vy);
      if (d < 1e-6) continue;
      const cos = (vx * dx + vy * dy) / d;
      if (cos < 0.3) continue;
      const score = d * (1 + 2.5 * (1 - cos));
      if (score < bestScore) {
        best = node.index;
        bestScore = score;
      }
    }
    return best;
  };

  function canvasKey(event: KeyboardEvent): void {
    if (!keyMode && /^(Arrow|Enter|Home|F10|ContextMenu)/.test(event.key)) {
      // Keys after a click: from here on the keyboard drives.
      keyMode = true;
      if (focused < 0 || !data.nodes[focused]) focused = data.nodes.find((node) => node.id === (data.centre ?? state.pageId))?.index ?? nearestToMiddle();
      if (event.key.startsWith("Arrow") && focused >= 0) {
        event.preventDefault();
        focusNode(focused);
        return;
      }
    }
    const directions: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const node = data.nodes[focused];
    if (directions[event.key]) {
      event.preventDefault();
      const [dx, dy] = directions[event.key]!;
      const next = focused >= 0 ? nearestToward(focused, dx, dy) : nearestToMiddle();
      if (next >= 0) focusNode(next);
      else if (node) live.textContent = `Nothing further that way. ${describe(node)}`;
    } else if (event.key === "Enter" && node) {
      event.preventDefault();
      if (node.kind === "tag") selectTag(selected === node.id ? null : node);
      else openNode(node.id, event.ctrlKey || event.metaKey ? "keep" : "close");
    } else if (event.key === " " && node) {
      event.preventDefault();
      pick([node.id], "toggle");
    } else if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && node) {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      nodeMenu(focused, box.left + view.x + node.x * view.k, box.top + view.y + node.y * view.k);
    } else if (event.key === "Home") {
      event.preventDefault();
      const current = data.nodes.find((entry) => entry.id === state.pageId);
      if (current) focusNode(current.index);
    } else if (event.key === "+" || event.key === "=" || event.key === "-") {
      event.preventDefault();
      zoomAt(width / 2, height / 2, event.key === "-" ? 1 / 1.25 : 1.25);
    }
  }

  /**
   * A node's right-click menu. The entries are built in one place,
   * `nodeMenuEntries`, so the shared `actionsFor()` can take over later
   * (docs/PLATFORM.md, P0-1).
   */
  function nodeMenu(index: number, x: number, y: number): void {
    const node = data.nodes[index];
    if (!node) return;
    // Right-clicking outside the picks makes this node the pick.
    if (!picked.has(node.id)) pick([node.id], "replace");
    menuAt(x, y, nodeMenuEntries(node));
  }

  function nodeMenuEntries(node: SimNode): MenuEntry[] {
    const ic = (name: string) => iconSvg(name, 14);
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    if (picked.size > 1 && picked.has(node.id)) {
      const ids = data.nodes.filter((entry) => picked.has(entry.id)).map((entry) => entry.id);
      const pageIds = ids.filter((id) => !id.startsWith("tag:"));
      return [
        { group: `${plural(ids.length, "node")} selected` },
        {
          label: "Create a graph page from them",
          icon: ic("lucide:share-2"),
          disabled: !pageIds.length,
          run: () => {
            const page = newGraphPage(`Graph of ${plural(pageIds.length, "page")}`, pageIds);
            close();
            pageOps.insert([page]);
            goTo(page.id);
          },
        },
        {
          label: "Show only these",
          icon: ic("lucide:scan-eye"),
          disabled: !pageIds.length,
          run: () => {
            chosen = new Set(pageIds);
            userMoved = false;
            rebuild(true);
          },
        },
        { label: "Export…", icon: ic("lucide:external-link"), hint: "Markdown, a note, PDF or Word", disabled: !pageIds.length, run: () => exportPagesLater(pageIds) },
        { separator: true },
        { label: "Hide them", icon: ic("lucide:eye-off"), run: () => hideNodes(ids) },
        { label: "Clear selection", shortcut: "Esc", run: () => pick([], "clear") },
      ];
    }
    const pin: MenuEntry = pinned.has(node.id)
      ? { label: "Unpin position", icon: ic("lucide:lock-open"), run: () => setPinned(node, false) }
      : { label: "Pin position", icon: ic("lucide:lock"), hint: "Stays where it is; drag it to move the pin", disabled: isTree(settings.mode), run: () => setPinned(node, true) };
    const hide: MenuEntry = { label: "Hide this node", icon: ic("lucide:eye-off"), run: () => hideNodes([node.id]) };
    if (node.kind === "tag") {
      const query = node.id === UNTAGGED_ID ? "" : `tag:${node.tagName}`;
      return [
        { group: node.tagName },
        { label: selected === node.id ? "Stop showing its pages" : "Show pages with this tag", icon: ic("lucide:list"), run: () => selectTag(selected === node.id ? null : node) },
        { label: "Select them", icon: ic("lucide:check-check"), hint: plural(node.pages.length, "page"), run: () => pick([node.id, ...node.pages], "replace") },
        {
          label: "Colour its pages (new group)",
          icon: ic("lucide:palette"),
          disabled: !query,
          run: () => {
            settings.groups.push({ query, color: PALETTE[(settings.groups.length + 3) % PALETTE.length]! });
            drawGroups();
            groupsChanged(true);
          },
        },
        { separator: true },
        pin,
        hide,
      ];
    }
    return [
      { label: "Open", icon: ic("lucide:file-text"), shortcut: "Click", run: () => openNode(node.id) },
      { label: "Open to the side", icon: ic("lucide:columns-3"), hint: "In a split pane", run: () => openNode(node.id, "side") },
      { label: "Open, keep the graph", icon: ic("lucide:external-link"), shortcut: "Ctrl+click", run: () => openNode(node.id, "keep") },
      { label: "Show local graph", icon: ic("lucide:share-2"), shortcut: "Double-click", run: () => showLocal(node.id) },
      { separator: true },
      {
        label: "Select neighbours",
        icon: ic("lucide:check-check"),
        hint: plural(adjacent[node.index]?.length ?? 0, "node"),
        run: () => pick([node.id, ...(adjacent[node.index] ?? []).map((other) => data.nodes[other]!.id)], "replace"),
      },
      pin,
      hide,
      { separator: true },
      { label: "Copy link", icon: ic("lucide:link"), run: () => copyLink(node.id) },
      { label: "Reveal in sidebar", icon: ic("lucide:list-tree"), run: () => revealInSidebar(node.id) },
    ];
  }

  /** The background's right-click menu. */
  function canvasMenuEntries(): MenuEntry[] {
    const ic = (name: string) => iconSvg(name, 14);
    return [
      {
        label: "Fit",
        icon: ic("lucide:maximize"),
        run: () => {
          userMoved = false;
          fit();
          kick();
        },
      },
      {
        label: "Reset zoom",
        icon: ic("lucide:zoom-in"),
        hint: "100 %",
        run: () => {
          const at = toWorld(canvas.getBoundingClientRect().left + width / 2, canvas.getBoundingClientRect().top + height / 2);
          view = { k: 1, x: width / 2 - at.x, y: height / 2 - at.y };
          userMoved = true;
          kick();
        },
      },
      {
        label: "Layout",
        icon: ic("lucide:share-2"),
        submenu: () =>
          MODES.map((mode) => ({
            label: mode.label,
            hint: mode.hint,
            className: settings.mode === mode.id ? "on" : "",
            run: () => modeButtons[MODES.indexOf(mode)]!.click(),
          })),
      },
      {
        label: "Display",
        icon: ic("lucide:sliders-horizontal"),
        submenu: () => [
          {
            label: "Open the Display panel",
            run: () => {
              if (displayPanel.hidden) displayButton.click();
            },
          },
          { separator: true },
          { label: "Arrows", className: settings.arrows ? "on" : "", run: () => (arrowsBox.querySelector("input") as HTMLInputElement).click() },
          ...(settings.mode === "links" ? [{ label: "Tags", className: settings.tags ? "on" : "", run: () => (tagsBox.querySelector("input") as HTMLInputElement).click() }] : []),
          { label: "Animate", run: () => startLapse() },
          { label: "List", run: () => listToggle.click() },
        ],
      },
      { separator: true },
      {
        label: hiddenIds.size ? `Show hidden nodes (${hiddenIds.size})` : "Show hidden nodes",
        icon: ic("lucide:eye"),
        disabled: !hiddenIds.size,
        run: () => {
          hiddenIds.clear();
          rebuild(true);
        },
      },
      {
        label: "Unpin all",
        icon: ic("lucide:lock-open"),
        disabled: !pinned.size,
        run: () => {
          pinned.clear();
          if (sim) {
            sim.fixed.fill(0);
            sim.reheat(0.3);
          }
          kick();
        },
      },
      { label: "Clear selection", shortcut: "Esc", disabled: !picked.size, run: () => pick([], "clear") },
    ];
  }

  /* ---- the list alternative ---- */
  const drawList = () => {
    const joined = (ids: string[]) => ids.flatMap((id, index) => (index ? [", ", pageButton(id)] : [pageButton(id)]));
    const pagesOnly = (ids: string[]) => ids.filter((id) => !id.startsWith("tag:"));
    const linesOf = (kind: EdgeKind, side: "out" | "in", id: string) =>
      data.edges.filter((edge) => edge.kind === kind && (side === "out" ? edge.from : edge.to) === id).map((edge) => (side === "out" ? edge.to : edge.from));
    const byIdName = new Map(data.nodes.map((entry) => [entry.id, entry.tagName]));
    const items = data.nodes.map((node) => {
      if (node.kind === "tag") {
        const name = node.tagName;
        return h(
          "li.graph__item",
          {},
          h(
            "div.graph__itemhead",
            {},
            h("span.graph__swatch.graph__swatch--tag", { "aria-hidden": "true" }),
            h("strong", { text: name }),
            h("span.graph__deg", { text: `${node.pages.length} page${node.pages.length === 1 ? "" : "s"}` }),
          ),
          node.pages.length ? h("p.graph__links", {}, h("span", { text: "Pages: " }), ...joined(node.pages)) : null,
        );
      }
      const out = pagesOnly(linesOf("link", "out", node.id));
      const into = pagesOnly(linesOf("link", "in", node.id));
      const mentions = linesOf("mention", "out", node.id);
      const mentionedBy = linesOf("mention", "in", node.id);
      const tagsOf = data.edges.filter((edge) => (edge.kind === "tag" || edge.kind === "also") && edge.to === node.id && edge.from !== UNTAGGED_ID).map((edge) => byIdName.get(edge.from) ?? edge.from);
      return h(
        "li.graph__item",
        {},
        h(
          "div.graph__itemhead",
          {},
          h("span.graph__swatch", { style: { background: node.color }, "aria-hidden": "true" }),
          pageButton(node.id, true),
          h("span.graph__deg", { text: `${node.degree} link${node.degree === 1 ? "" : "s"}` }),
        ),
        tagsOf.length ? h("p.graph__links", {}, h("span", { text: `Tags: ${tagsOf.join(", ")}` })) : null,
        out.length ? h("p.graph__links", {}, h("span", { text: "Links to: " }), ...joined(out)) : null,
        into.length ? h("p.graph__links", {}, h("span", { text: "Linked from: " }), ...joined(into)) : null,
        mentions.length ? h("p.graph__links", {}, h("span", { text: "Mentions: " }), ...joined(mentions)) : null,
        mentionedBy.length ? h("p.graph__links", {}, h("span", { text: "Mentioned by: " }), ...joined(mentionedBy)) : null,
      );
    });
    list.replaceChildren(h("ul.graph__items", { "aria-label": "Pages, tags and their links" }, ...items));
  };

  function drawLegend(): void {
    const used = applyGroups(data);
    const keys: HTMLElement[] = [];
    if (data.tagCount) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--tag", { "aria-hidden": "true" }), "Tag"));
    if (data.edges.some((edge) => edge.kind === "mention")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--mention", { "aria-hidden": "true" }), "@-mention"));
    if (data.edges.some((edge) => edge.kind === "also")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--also", { "aria-hidden": "true" }), "Also tagged"));
    if (data.nodes.some((node) => node.orphan && node.kind === "page")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--orphan", { "aria-hidden": "true" }), "Orphan (no links)"));
    const groups = used.map((at) => settings.groups[at]!).map((group) => h("li", { title: group.query }, h("span.graph__swatch", { style: { background: group.color }, "aria-hidden": "true" }), group.query));
    // The projects still shown in their own colour.
    const fallback = data.projects.filter((project) => data.nodes.some((node) => node.project === project.id && node.color === node.baseColor));
    legend.replaceChildren(
      ...keys,
      ...groups,
      ...fallback.slice(0, 10).map((project) => h("li", {}, h("span.graph__swatch", { style: { background: project.color }, "aria-hidden": "true" }), project.title)),
      ...(fallback.length > 10 ? [h("li", { text: `+ ${fallback.length - 10} more` })] : []),
    );
  }

  function rebuild(relayout: boolean): void {
    if (lapse) {
      lapse = null;
      revealed = null;
      animateButton.textContent = "Animate";
      animateButton.setAttribute("aria-pressed", "false");
    }
    const modeChanged = lastMode !== settings.mode;
    lastMode = settings.mode;
    const previous = modeChanged ? new Map<string, SimNode>() : new Map(data.nodes.map((node) => [node.id, node]));
    const keptFocus = data.nodes[focused]?.id;
    data = gather(previous, chosen);
    adjacent = data.nodes.map(() => []);
    for (const edge of data.edges) {
      adjacent[edge.s]!.push(edge.t);
      adjacent[edge.t]!.push(edge.s);
    }
    focused = keptFocus ? (data.nodes.find((node) => node.id === keptFocus)?.index ?? -1) : -1;
    hovered = -1;
    dragging = -1;
    lit = null;
    litFrom = -1;
    fade = fadeTarget = 0;
    picked = new Set([...picked].filter((id) => data.nodes.some((node) => node.id === id)));
    if (selected && !data.nodes.some((node) => node.id === selected)) {
      selected = null;
      tagPanel.hidden = true;
    }
    const press = (button: HTMLElement, on: boolean) => {
      button.classList.toggle("btn--on", on);
      button.setAttribute("aria-pressed", String(on));
    };
    modeButtons.forEach((button, index) => press(button, MODES[index]!.id === settings.mode));
    scopeButtons.forEach((button, index) => press(button, (index === 1) === settings.local));
    press(listToggle, settings.list);
    depthWrap.hidden = !settings.local;
    tagsBox.hidden = settings.mode !== "links";
    treeBox.hidden = settings.mode !== "links";
    orphanWrap.title =
      settings.mode === "tags" || settings.mode === "tagtree" ? "Orphans here are pages with no tag" : "Orphans are pages no link or mention touches";

    const links = data.edges.filter((edge) => edge.kind === "link").length;
    const mentions = data.edges.filter((edge) => edge.kind === "mention").length;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    count.textContent = [
      plural(data.pageCount, "page"),
      ...(data.tagCount ? [plural(data.tagCount, "tag")] : []),
      plural(links, "link"),
      ...(mentions ? [plural(mentions, "mention")] : []),
    ].join(" · ");
    canvas.setAttribute("aria-label", `A ${MODES.find((mode) => mode.id === settings.mode)!.label.toLowerCase()} graph of ${count.textContent}. The List button shows it as a list.`);
    empty.textContent = data.nodes.length
      ? ""
      : settings.orphans === "only"
        ? settings.mode === "tags" || settings.mode === "tagtree"
          ? "No orphan pages: every page has a tag."
          : "No orphan pages: every page has a link."
        : "No pages match.";
    empty.hidden = data.nodes.length > 0;
    stage.hidden = settings.list || !data.nodes.length;
    list.hidden = !settings.list || !data.nodes.length;
    fitButton.hidden = settings.list;
    find.hidden = settings.list;
    findOut.hidden = settings.list;
    animateButton.toggleAttribute("disabled", settings.list);
    drawLegend();
    if (settings.list) {
      drawList();
      return;
    }
    runFind();
    if (selected) selectTag(data.nodes.find((node) => node.id === selected) ?? null);
    if (modeChanged) userMoved = false;
    const warm = sim && !sim.settled;
    buildSim(previous.size ? 0.5 : 1);
    if (relayout || warm || !previous.size) run(previous.size ? 0.5 : 1);
    else {
      if (sim) sim.alpha = 0;
      kick();
    }
    // The canvas was hidden (the list was showing): it has a size again.
    if (!width) requestAnimationFrame(resize);
  }

  /* ---- opening and closing ---- */
  const onKey = (event: KeyboardEvent) => {
    // A menu open over the graph has the keys.
    if (menuIsOpen()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (document.activeElement === filter && filter.value) {
        filter.value = "";
        settings.filter = "";
        rebuild(true);
      } else if (document.activeElement === find && find.value) {
        find.value = "";
        runFind();
      } else if (!displayPanel.hidden && displayPanel.contains(document.activeElement)) {
        displayPanel.hidden = true;
        displayButton.setAttribute("aria-expanded", "false");
        displayButton.focus();
      } else if (lapse) stopLapse();
      else if (selected) selectTag(null);
      else if (picked.size) pick([], "clear");
      else close();
    } else if (event.key === "Tab") {
      // Keep the focus inside the graph.
      const focusable = [...root.querySelectorAll<HTMLElement>("button, input, select, summary, canvas")].filter((el) => !el.closest("[hidden]") && !el.hasAttribute("disabled"));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    } else if (event.target === canvas) canvasKey(event);
    else if (event.target === find) findKey(event);
    // Nothing typed here is meant for the note behind. (Caught at the
    // document, so the graph's own keys are handled just above.)
    event.stopPropagation();
  };
  // Captured at the document, so the keys reach the graph first wherever the focus is.
  document.addEventListener("keydown", onKey, true);

  function close(): void {
    cancelAnimationFrame(frame);
    scheduled = false;
    sizeWatch.disconnect();
    themeWatch.disconnect();
    document.removeEventListener("keydown", onKey, true);
    root.remove();
    if (overlay === root) overlay = null;
    returnFocus?.focus?.();
  }
  root.addEventListener("graph-close", () => close());

  /**
   * Opening a page from the graph: a click, Enter, the menu, the list.
   * The one place that navigates, so it can move to the shared
   * `reveal()` (with the linking text highlighted) later
   * (docs/PLATFORM.md, P0-1).
   *
   *   close  open it and close the graph (a click, Enter)
   *   keep   open it behind and leave the graph open (Ctrl-click, Ctrl+Enter)
   *   side   close the graph and open it in a split pane beside this one
   */
  function openNode(id: string, how: "close" | "keep" | "side" = "close"): void {
    if (how === "side") {
      close();
      splitWith({ noteId: activeNote().id, pageId: id }, "right");
      return;
    }
    if (how === "close") {
      close();
      goTo(id);
      return;
    }
    goTo(id);
    // A local graph of the open page follows it.
    if (settings.local && !localCentre) rebuild(true);
    else kick();
    live.textContent = `Opened ${titleOf(id) || "the page"}`;
  }

  document.body.appendChild(root);
  // The colour probe inherits theme variables only once it is in the document.
  readInk();
  rebuild(true);
  resize();
  root.focus();
}
