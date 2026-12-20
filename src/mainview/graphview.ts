import { findBlock, newGraphPage, pageById } from "../shared/document";
import { DEFAULT_FORCES, FORCE_LIMITS, normalizeForces, type ForceParams, type SimLink, type Simulation } from "../shared/forcesim";
import { loadForceWasm, makeForceSim } from "../shared/forcesimwasm";
import { groupMatcher, normalizeGroups, type GraphGroup, type GroupSubject } from "../shared/graphgroups";
import { colourKey, graphHint } from "../shared/graphlegend";
import { directoryTreeItems, pageLinkKinds, tagLabel, tagNodeId, tagTreeItems, UNTAGGED_ID } from "../shared/graphmodel";
import { linkGraph } from "../shared/links";
import { ancestors, levelOf } from "../shared/pagetree";
import { propertyOf } from "../shared/properties";
import { pageTags, tagAncestors, tagIndex } from "../shared/tags";
import type { TreeItem } from "../shared/treelayout";
import { iconSvg } from "../shared/icons";
import {
  addBlockNodes,
  finishGraph,
  GRAPH_PALETTE as PALETTE,
  indexedGraphData,
  pageRadius,
  tagRadius,
  type EdgeKind,
  type GraphData,
  type RawEdge,
  type SimEdge,
  type SimNode,
} from "../shared/graphinput";
import { refKey, sameNote, type ItemRef } from "../shared/itemref";
import type { Snippet } from "../shared/search";
import type { GraphMode, NoterDoc, WorkspaceOccurrence } from "../shared/types";
import { indexNote, workspaceGraph as noteGraph, type WorkspaceGraph } from "../shared/workspaceindex";
import { contentRelations, pageTerms, similarity, type ContentPage } from "../shared/kbcontent";
import { docUnits, isCommentUnit } from "../shared/search";
import type { TextHit } from "../shared/workspacequery";
import { h, menuAt, menuIsOpen, toast, viewClose, type MenuEntry } from "./dom";
import { goTo } from "./navigate";
import { platformMenu } from "./itemactions";
import { reveal } from "./reveal";
import { clearSelection, select, selectionSource } from "./selection";
import { activeNote, pages as pageOps, state } from "./state";
import { noteKeyOf, workspaceGraph, workspaceOccurrences, workspaceSearch } from "./workspace";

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
 * Scope (docs/PLATFORM.md, the flagship flow): "This note" draws the
 * open note (`gather`); "Vault" and "Chosen" (`openGraph({ refs })`, the
 * "Knowledge graph from these" action) draw the workspace index's graph
 * across notes (`workspaceGraph`, mapped by `shared/graphinput.ts`),
 * fetched once per scope, layout and reach and cached. Pages brought in
 * by Reach (outside the chosen refs) are drawn dimmer.
 *
 * Find matches titles, and page text through the index
 * (`workspaceSearch`); the rest dims and Enter steps through the
 * matches. A click on a page docks the graph to the left half, reveals
 * the page in the pane beside it with the Find term (else its title)
 * highlighted, and lists "Where it's mentioned" (`workspaceOccurrences`)
 * with snippets; each entry reveals its block. Every open goes through
 * `revealNode`. Picks go to the shared Selection; the node menus end in
 * the shared actions (`actionsFor`).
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
  /**
   * Graph these, across notes, from the workspace index (the "Chosen"
   * scope): folders, notes, pages, headings, tags.
   */
  refs?: ItemRef[];
  /** Start in this scope: the open note, or the whole vault. Default: "chosen" with refs, else the note. */
  scope?: "note" | "vault";
  /** With refs: how many link steps out of them to follow too (0–3; default: as last set, 1 at first). */
  reach?: number;
  /** Colour the pages by these groups (node ids), with a legend: the Network tab's communities. */
  communities?: { label: string; color: string; ids: string[] }[];
}

type Mode = GraphMode;
const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "links", label: "Links", hint: "Pages and the links between them" },
  { id: "tags", label: "Tags", hint: "Tags and the pages that carry them" },
  { id: "tagtree", label: "Tree by tags", hint: "A tree: tags are the branches, pages the leaves" },
  { id: "dirtree", label: "Tree by directories", hint: "A tree of the pages: Project › Module › Page" },
];
const MODE_KEY = "noter.graph.mode";
const PREFS_KEY = "noter.graph.prefs";
/** Whether the colour key is folded away ("1") or open. */
const KEY_FOLDED = "noter.graph.keyFolded";

type Orphans = "show" | "hide" | "only";

/** What is kept in localStorage, besides the mode. */
interface Prefs {
  depth: number;
  tree: boolean;
  tags: boolean;
  links: boolean;
  mentions: boolean;
  /** Boards, plans, diagrams and drawings as nodes of their own (the Links layout). */
  blocks: boolean;
  /** What pages say (the Links layout): pages related by content, at least `relatedMin` alike, and unlinked mentions. */
  related: boolean;
  relatedMin: number;
  unlinked: boolean;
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
  blocks: false,
  related: false,
  relatedMin: 0.2,
  unlinked: false,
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
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
    blocks: bool("blocks", DEFAULT_PREFS.blocks),
    related: bool("related", DEFAULT_PREFS.related),
    relatedMin: num("relatedMin", DEFAULT_PREFS.relatedMin, 0.1, 0.9),
    unlinked: bool("unlinked", DEFAULT_PREFS.unlinked),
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
    blocks: settings.blocks,
    related: settings.related,
    relatedMin: settings.relatedMin,
    unlinked: settings.unlinked,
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
/** A block node's kind in words, and what its items are called. */
const BLOCK_WORDS = { board: ["Board", "card"], project: ["Plan", "task"], diagram: ["Diagram", "shape"], canvas: ["Drawing", "element"] } as const;
const blockNoun = (node: SimNode) => BLOCK_WORDS[node.feature?.kind ?? "board"][0];
const itemWord = (node: SimNode) => BLOCK_WORDS[node.feature?.kind ?? "board"][1];

/**
 * The open note as the workspace index sees it (one note's graph), for
 * what the document's own links do not show: `[[links]]` and typed
 * @mentions in cards, tasks and shapes, and (with `blocks`) the boards,
 * plans, diagrams and drawings as nodes. Page node ids map back to page
 * ids with `pageOf`.
 */
function noteIndexGraph(doc: NoterDoc, blocks: boolean): { graph: WorkspaceGraph; pageOf: (nodeId: string) => string } {
  const graph = noteGraph([indexNote(doc, noteKeyOf(activeNote()))], { refs: [], tags: false, tree: false, blocks });
  const ids = new Map<string, string>();
  for (const node of graph.nodes) if (node.kind === "page" && node.ref.kind === "page") ids.set(node.id, node.ref.pageId);
  return { graph, pageOf: (nodeId) => ids.get(nodeId) ?? nodeId };
}
const showsTags = () => settings.mode === "tags" || settings.mode === "tagtree" || (settings.mode === "links" && settings.tags);

// The physics in WebAssembly (native/forcesim): loaded once, in the
// background; until it is (or if it cannot be) the script physics runs,
// with the same layout.
void loadForceWasm();

/**
 * Where the nodes were when a graph was last shown, by graph (its
 * source, scope and mode: `layoutKey`), then node id: the same graph
 * opened again starts from its settled layout instead of laying itself
 * out from scratch (at 20,000 nodes that is seconds of physics saved).
 * Kept for the session: the last LAYOUTS_KEPT graphs.
 */
const layoutCache = new Map<string, Map<string, { x: number; y: number }>>();
const LAYOUTS_KEPT = 8;

/** Which graph is on screen, for `layoutCache`. */
function layoutKey(): string {
  return source === "note" ? JSON.stringify(["note", activeNote().id, settings.mode]) : indexQuery().key;
}

/** Remembers the shown nodes' positions as graph `key`'s layout (not for the tree layouts, which are fixed). */
function rememberLayout(key: string, mode: Mode, nodes: readonly { id: string; x: number; y: number }[]): void {
  if (isTree(mode) || !nodes.length) return;
  const saved = new Map<string, { x: number; y: number }>();
  for (const node of nodes) if (Number.isFinite(node.x) && Number.isFinite(node.y)) saved.set(node.id, { x: node.x, y: node.y });
  layoutCache.delete(key);
  layoutCache.set(key, saved);
  // The least recently shown go first.
  while (layoutCache.size > LAYOUTS_KEPT) layoutCache.delete(layoutCache.keys().next().value!);
}

/** Forgets the remembered layouts (tests). */
export function forgetLayouts(): void {
  layoutCache.clear();
}

let overlay: HTMLElement | null = null;

/** The pages the open graph is limited to (`openGraph({ pageIds })`), or null for all. Fed to `gather`. */
let chosen: Set<string> | null = null;
/** The page a local graph centres on, when it is not the open page. */
let localCentre: string | null = null;
/** Nodes put away with "Hide this node", for this session (Display › Show hidden brings them back). */
const hiddenIds = new Set<string>();
/** Nodes pinned in place with "Pin position", for this session: id → where. */
const pinned = new Map<string, { x: number; y: number }>();

/**
 * Where the pages come from: the open note, the whole vault, or the refs
 * `openGraph({ refs })` was given (each from the workspace index).
 */
type Source = "note" | "vault" | "chosen";
let source: Source = "note";
let chosenRefs: ItemRef[] = [];
/** With "Chosen": how many link steps out of the chosen refs to follow (pages so reached are dimmer). */
let reach = 1;
/** The workspace graph for the current scope (null: not fetched yet), and the query it answers. */
let indexed: { key: string; graph: WorkspaceGraph } | null = null;
/** Colours by community (`openGraph({ communities })`): node id → group, and the groups. */
let communities: { of: Map<string, number>; groups: { label: string; color: string }[] } | null = null;

/** The node id of a page of the open note, in the current scope. */
function openPageNodeId(pageId: string | null = state.pageId): string | null {
  if (!pageId) return null;
  return source === "note" ? pageId : refKey({ kind: "page", note: noteKeyOf(activeNote()), pageId });
}

/** What the workspace query for the current scope is, as a cache key. */
function indexQuery(): { key: string; refs: ItemRef[]; depth: number } {
  const refs = source === "chosen" ? chosenRefs : [];
  const depth = source === "chosen" ? reach : 0;
  // What pages say is asked for only when shown (the strength is a filter here, not part of the query).
  const content = settings.mode === "links" ? [settings.related, settings.unlinked] : [false, false];
  return { key: JSON.stringify([source, refs.map(refKey), depth, settings.mode, settings.blocks, ...content]), refs, depth };
}

export function graphOpen(): boolean {
  return overlay !== null;
}

export function closeGraph(): void {
  overlay?.dispatchEvent(new CustomEvent("graph-close"));
}

/* ------------------------------------------------------------------ *
 * What to show
 * ------------------------------------------------------------------ */

/** How long and how hard each kind of line pulls, relative to the Forces sliders. */
/**
 * Above this many nodes the canvas is drawn by level of detail: culled
 * to the window, dots batched by colour (one path each instead of one
 * per dot: measured in WebKitGTK, see src/e2e/scenarios/graph-perf.ts),
 * small ones as squares, no arrowheads below 0.6×, and at most
 * LABELS_MAX labels. Smaller graphs are drawn exactly as before.
 */
export const BIG_GRAPH = 1500;
const LABELS_MAX = 300;

const REST: Record<EdgeKind, [number, number]> = {
  link: [1, 1],
  mention: [1, 1],
  tree: [0.75, 0.35],
  tag: [0.9, 0.6],
  tagtree: [0.75, 0.8],
  also: [0.9, 0.25],
  item: [0.6, 0.6],
  related: [1.3, 0.15],
  unlinked: [1.1, 0.35],
};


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
function gather(previous: ReadonlyMap<string, { x: number; y: number }>, pageIds: ReadonlySet<string> | null): GraphData {
  if (source !== "note") {
    if (!indexed) return { nodes: [], edges: [], centre: null, projects: [], pageCount: 0, tagCount: 0 };
    const centre = settings.local ? (localCentre ?? openPageNodeId()) : null;
    return indexedGraphData(indexed.graph, {
      mode: settings.mode,
      links: settings.links,
      mentions: settings.mentions,
      tree: settings.tree,
      tags: settings.tags,
      orphans: settings.orphans,
      filter: settings.filter,
      hidden: hiddenIds,
      centre,
      depth: settings.depth,
      nodeSize: settings.nodeSize,
      previous,
      pinned,
      communities,
      blocks: settings.blocks,
      related: settings.related,
      relatedMin: settings.relatedMin,
      unlinked: settings.unlinked,
    });
  }
  const doc = state.doc;
  const mode = settings.mode;
  const graph = linkGraph(doc, true);

  // Page → page edges: links, @-mentions, and embeds (a link too, as in Obsidian).
  const pageEdges: RawEdge[] = [];
  const seen = new Set<string>();
  const kindsOf = new Map(doc.pages.map((page) => [page.id, pageLinkKinds(page)]));
  for (const edge of graph.edges) {
    if (edge.kind !== "link") continue;
    seen.add(`${edge.from}>${edge.to}`);
    pageEdges.push({ ...edge, kind: kindsOf.get(edge.from)?.get(edge.to) === "mention" ? "mention" : "link" });
  }
  // Links the markup does not hold: `[[…]]` and typed @mentions in cards, tasks and shapes.
  const fromIndex = noteIndexGraph(doc, settings.blocks && mode === "links");
  for (const edge of fromIndex.graph.edges) {
    if (edge.kind !== "link" && edge.kind !== "mention") continue;
    const from = fromIndex.pageOf(edge.from);
    const to = fromIndex.pageOf(edge.to);
    if (from === edge.from || to === edge.to || from === to || seen.has(`${from}>${to}`)) continue;
    seen.add(`${from}>${to}`);
    pageEdges.push({ from, to, kind: edge.kind });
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
  if (mode === "links" && (settings.related || settings.unlinked)) edges.push(...noteContentEdges(doc, pageEdges));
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
      ref: { kind: "page", note: noteKeyOf(activeNote()), pageId: node.id },
      seed: true,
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

  if (settings.blocks && mode === "links") {
    addBlockNodes(all, edges, fromIndex.graph, {
      idOf: fromIndex.pageOf,
      links: settings.links,
      mentions: settings.mentions,
      hidden: hiddenIds,
      nodeSize: settings.nodeSize,
      colorOf: (page) => page.color,
    });
  }

  const { nodes, edges: drawn, centre } = finishGraph(all, edges, { mode, centre: centreId, depth: settings.depth, treeItems, parentOf, previous, pinned });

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
    edges: drawn,
    centre,
    projects: projects.filter((project) => nodes.some((node) => node.project === project.id)),
    pageCount: nodes.filter((node) => node.kind === "page").length,
    tagCount: nodes.filter((node) => node.kind === "tag").length,
  };
}

/**
 * What the open note's pages say ("This note" scope; `shared/kbcontent.ts`
 * over the note alone): pages related by content (at least the strength
 * set), and unlinked mentions, leaving out pairs a link already joins.
 */
function noteContentEdges(doc: NoterDoc, linked: readonly RawEdge[]): RawEdge[] {
  const byPage = new Map<string, { titles: string[]; body: string[] }>();
  for (const unit of docUnits(doc)) {
    if (isCommentUnit(unit)) continue;
    let page = byPage.get(unit.pageId);
    if (!page) byPage.set(unit.pageId, (page = { titles: [], body: [] }));
    (unit.kind === "title" ? page.titles : page.body).push(unit.text);
  }
  const at = new Map(doc.pages.map((page, index) => [page.id, index]));
  const pages: ContentPage[] = doc.pages.map((page) => {
    const text = byPage.get(page.id);
    return { title: page.title || "Untitled page", terms: text ? pageTerms(text.titles, text.body) : null, body: () => text?.body ?? [] };
  });
  const pairs = linked.filter((edge) => at.has(edge.from) && at.has(edge.to));
  const content = contentRelations(pages, { from: pairs.map((edge) => at.get(edge.from)!), to: pairs.map((edge) => at.get(edge.to)!) });
  const out: RawEdge[] = [];
  if (settings.related) {
    const seen = new Set<string>();
    const { from, to, score } = content.related;
    for (let i = 0; i < from.length; i += 1) {
      const a = doc.pages[from[i]!]!.id;
      const b = doc.pages[to[i]!]!.id;
      const pair = a < b ? `${a}|${b}` : `${b}|${a}`;
      const weight = similarity(score[i]!);
      if (seen.has(pair) || weight < settings.relatedMin) continue;
      seen.add(pair);
      out.push({ from: a, to: b, kind: "related", weight });
    }
  }
  if (settings.unlinked) {
    const { from, to, count } = content.mentions;
    for (let i = 0; i < from.length; i += 1) out.push({ from: doc.pages[from[i]!]!.id, to: doc.pages[to[i]!]!.id, kind: "unlinked", weight: count[i]! });
  }
  return out;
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

/* ------------------------------------------------------------------ *
 * Copy link and Reveal in sidebar, from a dot's menu
 * ------------------------------------------------------------------ */

/**
 * Puts a link to the page on the system clipboard: HTML for the editor
 * (a page link within the open note), `[[Title]]` as text
 * (`[[Note#Title]]` for a page of another note).
 */
function copyLink(node: SimNode): void {
  const ref = node.ref;
  if (!ref || ref.kind !== "page") return;
  const here = sameNote(ref.note, noteKeyOf(activeNote()));
  const page = here ? pageById(state.doc, ref.pageId) : null;
  const title = (page ? page.title : node.title) || "Untitled page";
  const text = here || !node.noteTitle ? `[[${title}]]` : `[[${node.noteTitle}#${title}]]`;
  const html = page ? `<a href="#${page.id}">${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</a>` : text;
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
  // Refs given but empty: nothing is chosen any more (not the last graph's refs).
  if (options.refs && !options.refs.length) chosenRefs = [];
  if (options.refs?.length) {
    source = "chosen";
    chosenRefs = [...options.refs];
  } else if (options.scope) source = options.scope;
  else if (options.pageIds || options.local) source = "note";
  // Opened afresh (Ctrl G, View › Graph view) with nothing chosen: the open
  // note, not the pages an earlier "Knowledge graph from these" was made from.
  else if (source === "chosen") source = "note";
  if (source === "chosen" && !chosenRefs.length) source = "note";
  if (options.reach !== undefined) reach = clamp(Math.round(options.reach), 0, 3);
  if (options.communities?.length) {
    const of = new Map<string, number>();
    options.communities.forEach((group, at) => group.ids.forEach((id) => of.set(id, at)));
    communities = { of, groups: options.communities.map(({ label, color }) => ({ label, color })) };
  } else communities = null;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const returnFocus = document.activeElement as HTMLElement | null;

  let data: GraphData = { nodes: [], edges: [], centre: null, projects: [], pageCount: 0, tagCount: 0 };
  /** Each node's neighbours, by index. */
  let adjacent: number[][] = [];
  let sim: (Simulation & { free?(): void }) | null = null;
  /** sim index → node index, and back (−1: not in the simulation). */
  let simNodes: number[] = [];
  let simIndexOf = new Int32Array(0);
  let frame = 0;
  let view = { x: 0, y: 0, k: 1 };
  let userMoved = false;
  let lastMode: Mode | null = null;
  /** The graph on screen (`layoutKey`), whose layout `close` remembers. */
  let shownKey: string | null = null;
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
  /** Pages whose text matched the Find words (through the index): node id → the hit, with its snippet. */
  let textHits = new Map<string, TextHit>();
  let textQuery = "";
  let textTimer = 0;
  /** The graph is docked to the left half, with the revealed page beside it. */
  let docked = false;
  /** The fetch of the workspace graph in flight, by its key. */
  let loading: string | null = null;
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
  const SOURCES: { id: Source; label: string; hint: string }[] = [
    { id: "note", label: "This note", hint: "The pages of the open note" },
    { id: "vault", label: "Vault", hint: "Every note in the vault, from the workspace index" },
    { id: "chosen", label: "Chosen", hint: "The notes, folders and pages the graph was made from" },
  ];
  const sourceButtons = SOURCES.map((entry) =>
    h("button.btn.btn--tiny", {
      text: entry.label,
      title: entry.hint,
      onClick: () => {
        if (source === entry.id) return;
        source = entry.id;
        communities = null;
        localCentre = null;
        chosen = null;
        chosenChip.hidden = true;
        selected = null;
        userMoved = false;
        closeMentions();
        rebuild(true);
      },
    }),
  );
  const scopeButtons = (["note", "local"] as const).map((scope) =>
    h("button.btn.btn--tiny", {
      text: scope === "note" ? "All" : "Local",
      title: scope === "note" ? "Every page in scope" : "This page and what is near it",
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
  const reachSlider = slider("Reach", "With Chosen: also the pages this many links away from what was chosen (drawn dimmer)", 0, 3, 1, () => reach, (value) => {
    reach = value;
    rebuild(true);
  });

  const checkbox = (label: string, key: "tree" | "tags" | "links" | "mentions" | "arrows" | "blocks" | "related" | "unlinked", hint: string, relayout = true) => {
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
  const tagsBox = checkbox("Tags as nodes", "tags", "Show tags as squares, tied to the pages that carry them");
  const linksBox = checkbox("Links", "links", "Draw links between pages (solid lines)");
  const mentionsBox = checkbox("Mentions", "mentions", "Draw @-mentions between pages (dashed lines)");
  const unlinkedBox = checkbox("Unlinked mentions", "unlinked", "Draw a dotted line from a page whose text names another page's title without linking it (Links layout)");
  const relatedBox = checkbox("Related by content", "related", "Draw a faint long-dashed line between pages that share distinctive words (Links layout; the strength below sets how alike)");
  const relatedStrength = slider("Related strength", "How alike two pages must be to draw their line: the cosine similarity of their key terms", 0.1, 0.9, 0.05, () => settings.relatedMin, (value) => {
    settings.relatedMin = value;
    persist();
    rebuild(true);
  }, (value) => value.toFixed(2));
  const arrowsBox = checkbox("Arrows", "arrows", "Show which way each link points", false);
  const blocksBox = checkbox("Boards and plans", "blocks", "Show boards, plans, diagrams and drawings as diamonds, tied to their page and to the pages their cards, tasks and shapes link to (Links layout)");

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
  find.addEventListener("input", () => {
    runFind();
    searchText();
  });
  const findKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !findMatches.length) return;
    event.preventDefault();
    findAt = (findAt + (event.shiftKey ? -1 : 1) + findMatches.length) % findMatches.length;
    const node = findMatches[findAt]!;
    centreOn(node);
    focused = node.index;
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
  const undockButton = h("button.btn.btn--tiny", {
    text: "Full width",
    title: "Give the graph the whole document area again",
    hidden: true,
    onClick: () => undock(),
  });
  const closeButton = viewClose("the graph", () => close());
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
      reachSlider.el,
      h("div.graph__panelrow", {}, linksBox, mentionsBox),
      h("div.graph__panelrow", {}, unlinkedBox, relatedBox),
      relatedStrength.el,
      h("div.graph__panelrow", {}, tagsBox, treeBox),
      h("div.graph__panelrow", {}, blocksBox),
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
    h("div.graph__seg", { role: "group", "aria-label": "Scope" }, ...sourceButtons),
    h("div.graph__seg", { role: "group", "aria-label": "Which pages" }, ...scopeButtons),
    chosenChip,
    find,
    findOut,
    h("span.graph__spacer"),
    count,
    undockButton,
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
  const keysHelp = h("p.graph__sr", { id: "graph-keys", text: "Arrow keys go to the nearest page that way, Enter shows it beside the graph with where it is mentioned, Control+Enter opens it and keeps the graph, Shift+F10 opens its menu, Home goes to the open page." });
  const live = h("p.graph__sr", { "aria-live": "polite", role: "status" });
  // The colour key: a strip under the canvas (never over a dot), shown
  // only when colour groups pages, and folded away with its button.
  const legend = h("ul.graph__legend", { id: "graph-key-list", "aria-label": "Key" });
  let keyFolded = false;
  try {
    keyFolded = localStorage.getItem(KEY_FOLDED) === "1";
  } catch {
    // Not kept: it starts open.
  }
  const keyToggle = h("button.graph__keytoggle", {
    type: "button",
    "aria-controls": "graph-key-list",
    title: "Show or hide the colour key",
    onClick: () => foldKey(!keyFolded),
  }) as HTMLButtonElement;
  const keyBox = h("div.graph__key", { role: "group", "aria-label": "Colour key", hidden: true }, keyToggle, legend);
  const foldKey = (folded: boolean) => {
    keyFolded = folded;
    legend.hidden = folded;
    keyToggle.setAttribute("aria-expanded", String(!folded));
    keyToggle.textContent = folded ? "Key \u25b8" : "Key \u25be";
    try {
      localStorage.setItem(KEY_FOLDED, folded ? "1" : "0");
    } catch {
      // Not kept: the graph still works.
    }
  };
  foldKey(keyFolded);
  // What a layout with nothing to show says, and how to fix it: a strip above the drawing, not on it.
  const hint = h("p.graph__hint", { role: "status", hidden: true });
  const tagPanel = h("section.graph__tagpanel", { "aria-label": "Pages with this tag", hidden: true });
  const mentionsPanel = h("section.graph__tagpanel.graph__mentions", { "aria-label": "Where it's mentioned", hidden: true });
  const stage = h("div.graph__stage", {}, canvas, keyBox, tagPanel, mentionsPanel, keysHelp, live);
  const list = h("div.graph__list");
  const empty = h("p.graph__empty");
  // Reads the theme's colours for the canvas (it cannot use CSS variables).
  const probe = h("span.graph__probe", { "aria-hidden": "true" });

  const root = h("div.graph", { role: "region", "aria-labelledby": "graph-title", tabindex: "-1" }, bar, hint, stage, list, empty, probe);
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
    sim = makeForceSim(simNodes.length, links, {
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
    before?.free?.();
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
  const nodeById = (id: string) => data.nodes.find((node) => node.id === id) ?? null;
  const pageButton = (id: string, main = false) =>
    h(main ? "button.graph__pagebtn.graph__pagebtn--main" : "button.graph__pagebtn", {
      text: titleOf(id) || (source === "note" ? pageById(state.doc, id)?.title : "") || "Untitled page",
      onClick: () => {
        const node = nodeById(id);
        if (node) showNode(node);
      },
    });
  /** The refs of some nodes (pages and tags that carry one). */
  const refsOf = (ids: Iterable<string>): ItemRef[] => [...ids].flatMap((id) => {
    const ref = nodeById(id)?.ref;
    return ref ? [ref] : [];
  });
  /** The page ids of the open note among some nodes (what note-only operations take). */
  const openNotePages = (ids: Iterable<string>): string[] => {
    const key = noteKeyOf(activeNote());
    return refsOf(ids).flatMap((ref) => (ref.kind === "page" && sameNote(ref.note, key) && pageById(state.doc, ref.pageId) ? [ref.pageId] : []));
  };
  const isOpenPage = (node: SimNode) => node.id === openPageNodeId();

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
    // The shared Selection follows the graph's picks (docs/PLATFORM.md, service 2).
    const refs = refsOf(picked);
    if (refs.length) select(refs, { from: "graph", mode: "replace" });
    else if (selectionSource() === "graph") clearSelection("graph");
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
    if (node) closeMentions();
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

  /**
   * Find: titles first, then pages whose text matched (from the index, see
   * `searchText`). `keepPlace`: the text hits arrived after Enter had
   * stepped to a match; stay on it rather than start over.
   */
  function runFind(keepPlace = false): void {
    const was = keepPlace && findAt >= 0 ? findMatches[findAt] : undefined;
    const wanted = find.value.trim().toLowerCase();
    const inTitle = wanted ? data.nodes.filter((node) => node.title.toLowerCase().includes(wanted)) : [];
    const titled = new Set(inTitle.map((node) => node.id));
    const inText = wanted && textQuery === wanted ? data.nodes.filter((node) => !titled.has(node.id) && textHits.has(node.id)) : [];
    findMatches = [...inTitle, ...inText];
    findAt = -1;
    findSet = new Set(findMatches.map((node) => node.index));
    findOut.textContent = wanted
      ? findMatches.length
        ? `${findMatches.length} found${inText.length ? ` (${inText.length} in the text)` : ""}`
        : textQuery === wanted
          ? "None found"
          : "Searching…"
      : "";
    if (wanted && !findMatches.length && textQuery !== wanted) findOut.textContent = "";
    const again = was ? findMatches.indexOf(was) : -1;
    if (was && again !== -1) {
      findAt = again;
      findOut.textContent = `${findAt + 1} of ${findMatches.length}: ${was.title}`;
    }
    kick();
  }

  /** Looks the Find words up in the pages' text through the workspace index (debounced). */
  function searchText(): void {
    window.clearTimeout(textTimer);
    const wanted = find.value.trim().toLowerCase();
    if (wanted.length < 2) {
      textHits = new Map();
      textQuery = "";
      return;
    }
    textTimer = window.setTimeout(async () => {
      // "Chosen" with Reach draws pages outside the refs too: search everything, keep what is drawn.
      const refs: ItemRef[] = source === "note" ? [{ kind: "note", note: noteKeyOf(activeNote()) }] : source === "chosen" && reach === 0 ? chosenRefs : [];
      try {
        const { hits } = await workspaceSearch({ query: wanted, refs, limit: 2000 });
        if (find.value.trim().toLowerCase() !== wanted || !overlay) return;
        // In "This note" the nodes are page ids; elsewhere, refKeys.
        textHits = new Map(hits.map((hit) => [source === "note" ? hit.ref.pageId : hit.id, hit]));
        textQuery = wanted;
        runFind(true);
      } catch {
        // No index (a test page, say): titles only.
      }
    }, 220);
  }

  const describe = (node: SimNode) => {
    if (node.kind === "tag") return `Tag ${node.tagName}, ${node.pages.length} page${node.pages.length === 1 ? "" : "s"}`;
    if (node.kind === "block") return `${blockNoun(node)} ${node.title}, ${plural(node.feature?.items ?? 0, itemWord(node))}, links to ${plural(node.degree, "page")}`;
    const parts = [`${node.title || "Untitled page"}, ${node.degree} link${node.degree === 1 ? "" : "s"}`];
    if (node.noteTitle && source !== "note") parts.push(`in ${node.noteTitle}`);
    if (isOpenPage(node)) parts.push("the open page");
    if (node.seed === false) parts.push("outside the chosen scope");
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
  const DASH: Partial<Record<EdgeKind, number[]>> = { mention: [5, 3], tree: [3, 3], also: [1, 4], item: [2, 2], related: [8, 5], unlinked: [1.5, 3] };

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
    // A big graph is drawn by level of detail (see BIG_GRAPH): only what
    // the window shows, dots of one colour in one path, far-out dots as
    // squares, no arrowheads when zoomed out, the biggest labels only.
    const big = data.nodes.length > BIG_GRAPH;
    const pad = 40 / k;
    const wx0 = -view.x / k - pad;
    const wy0 = -view.y / k - pad;
    const wx1 = (width - view.x) / k + pad;
    const wy1 = (height - view.y) / k + pad;
    const inView = (node: SimNode) => node.x + node.r >= wx0 && node.x - node.r <= wx1 && node.y + node.r >= wy0 && node.y - node.r <= wy1;
    const offView = (a: SimNode, b: SimNode) => (a.x < wx0 && b.x < wx0) || (a.x > wx1 && b.x > wx1) || (a.y < wy0 && b.y < wy0) || (a.y > wy1 && b.y > wy1);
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
        if (big && offView(data.nodes[edge.s]!, data.nodes[edge.t]!)) continue;
        if (focusing && hotEdge(edge) !== hot) continue;
        const group = byKind.get(edge.kind);
        if (group) group.push(edge);
        else byKind.set(edge.kind, [edge]);
      }
      for (const [kind, edges] of byKind) {
        const tagLine = kind === "tag" || kind === "tagtree" || kind === "also";
        let alpha = kind === "tree" || kind === "item" || kind === "related" ? 0.25 : kind === "tagtree" ? 0.6 : tagLine ? 0.4 : 0.5;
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
        if (settings.arrows && (kind === "link" || kind === "mention") && !(big && k < 0.6)) {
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
      if (node.seed === false && node.kind === "page") alpha *= 0.45;
      if (finding && !findSet.has(node.index)) alpha *= 0.25;
      if (focusing && !lit!.has(node.index)) alpha *= dimmed;
      return alpha;
    };
    /** Big graphs: plain dots wait here, by colour and alpha, and go in one path each. */
    const batches = new Map<string, SimNode[]>();
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      if (big && !inView(node)) continue;
      if (big && node.kind !== "tag" && node.kind !== "block") {
        const key = `${node.color}|${nodeAlpha(node)}`;
        const batch = batches.get(key);
        if (batch) batch.push(node);
        else batches.set(key, [node]);
        continue;
      }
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
      } else if (node.kind === "block") {
        // A board, plan, diagram or drawing: a diamond in its page's colour.
        const half = node.r * 1.3;
        ctx.fillStyle = node.color;
        ctx.strokeStyle = ink.text;
        ctx.lineWidth = 1.2 / k;
        ctx.beginPath();
        ctx.moveTo(node.x, node.y - half);
        ctx.lineTo(node.x + half, node.y);
        ctx.lineTo(node.x, node.y + half);
        ctx.lineTo(node.x - half, node.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = node.color;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    for (const [key, nodes] of batches) {
      const bar = key.lastIndexOf("|");
      ctx.fillStyle = key.slice(0, bar);
      ctx.globalAlpha = Number(key.slice(bar + 1));
      ctx.beginPath();
      for (const node of nodes) {
        // Under a pixel and a half across, a square looks the same and costs less.
        if (node.r * k < 1.5) ctx.rect(node.x - node.r, node.y - node.r, node.r * 2, node.r * 2);
        else {
          ctx.moveTo(node.x + node.r, node.y);
          ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        }
      }
      ctx.fill();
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
      if (big && !inView(node)) continue;
      if (findSet.has(node.index)) ring(node, ink.accent, 2.5, 2);
      if (node.id === data.centre) ring(node, ink.accent, 2.5, 2.5);
      const open = isOpenPage(node);
      if (open) ring(node, ink.text, 2, 3);
      if (picked.has(node.id)) ring(node, ink.accent, 3.5, open ? 6.5 : 3);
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
    // Big graphs: the labels of the biggest dots in view (and of whatever stands out), at most LABELS_MAX.
    let labelled: Set<number> | null = null;
    if (big && zoomAlpha > 0.03) {
      const candidates = data.nodes.filter((node) => isShown(node.index) && inView(node));
      if (candidates.length > LABELS_MAX) labelled = new Set(candidates.sort((a, b) => b.r - a.r || a.index - b.index).slice(0, LABELS_MAX).map((node) => node.index));
    }
    for (const node of data.nodes) {
      if (!isShown(node.index)) continue;
      if (big && !inView(node)) continue;
      const isLit = focusing && lit!.has(node.index);
      const special = isLit || findSet.has(node.index) || node.index === hovered || node.index === focused || node.id === selected;
      let alpha = special ? 1 : zoomAlpha * nodeAlpha(node);
      if (alpha < 0.03) continue;
      if (labelled && !special && !labelled.has(node.index)) continue;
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
   * double-click shows its local graph), shown beside the graph with
   * where it is mentioned (`showNode`); Ctrl opens it behind the graph.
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
        if (keep) revealNode(node, "keep");
        else showNode(node);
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
      const current = data.nodes.find((node) => node.id === (data.centre ?? openPageNodeId()));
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
      if (focused < 0 || !data.nodes[focused]) focused = data.nodes.find((node) => node.id === (data.centre ?? openPageNodeId()))?.index ?? nearestToMiddle();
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
      else if (event.ctrlKey || event.metaKey) revealNode(node, "keep");
      else showNode(node);
    } else if (event.key === " " && node) {
      event.preventDefault();
      pick([node.id], "toggle");
    } else if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) && node) {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      nodeMenu(focused, box.left + view.x + node.x * view.k, box.top + view.y + node.y * view.k);
    } else if (event.key === "Home") {
      event.preventDefault();
      const current = data.nodes.find((entry) => isOpenPage(entry));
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

  /**
   * A node's menu, in the platform's order (docs/PLATFORM.md, "Menus"):
   * Open, Show beside the graph (the graph's "to the side"), Open linked
   * page, Show local graph (the graph's "Show in graph"), Copy link, the
   * other shared actions, then the graph's own entries.
   */
  function nodeMenuEntries(node: SimNode): MenuEntry[] {
    const ic = (name: string) => iconSvg(name, 14);
    if (picked.size > 1 && picked.has(node.id)) {
      const ids = data.nodes.filter((entry) => picked.has(entry.id)).map((entry) => entry.id);
      const pageIds = ids.filter((id) => nodeById(id)?.kind === "page");
      const here = openNotePages(pageIds);
      return platformMenu(refsOf(ids), "graph", {
        heading: `${plural(ids.length, "node")} selected`,
        exclude: ["core.show-in-graph"],
        own: [
          {
            label: "Create a graph page from them",
            icon: ic("lucide:share-2"),
            hint: here.length < pageIds.length ? "The pages of the open note" : undefined,
            disabled: !here.length,
            run: () => {
              const page = newGraphPage(`Graph of ${plural(here.length, "page")}`, here);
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
              if (source === "note") chosen = new Set(pageIds);
              else {
                source = "chosen";
                chosenRefs = refsOf(pageIds);
                reach = 0;
                reachSlider.sync();
              }
              userMoved = false;
              rebuild(true);
            },
          },
          { separator: true },
          { label: "Hide them", icon: ic("lucide:eye-off"), run: () => hideNodes(ids) },
          { label: "Clear selection", shortcut: "Esc", run: () => pick([], "clear") },
        ],
      });
    }
    const pin: MenuEntry = pinned.has(node.id)
      ? { label: "Unpin position", icon: ic("lucide:lock-open"), run: () => setPinned(node, false) }
      : { label: "Pin position", icon: ic("lucide:lock"), hint: "Stays where it is; drag it to move the pin", disabled: isTree(settings.mode), run: () => setPinned(node, true) };
    const hide: MenuEntry = { label: "Hide this node", icon: ic("lucide:eye-off"), run: () => hideNodes([node.id]) };
    const neighbours: MenuEntry = {
      label: node.kind === "block" ? "Select the pages it links to" : "Select neighbours",
      icon: ic("lucide:check-check"),
      hint: plural(adjacent[node.index]?.length ?? 0, "node"),
      run: () => pick([node.id, ...(adjacent[node.index] ?? []).map((other) => data.nodes[other]!.id)], "replace"),
    };
    const copy: MenuEntry = { label: "Copy link", icon: ic("lucide:link"), run: () => copyLink(node) };
    if (node.kind === "tag") {
      const query = node.id === UNTAGGED_ID ? "" : `tag:${node.tagName}`;
      return platformMenu(node.id === UNTAGGED_ID ? [] : refsOf([node.id]), "graph", {
        heading: node.tagName,
        exclude: ["core.show-in-graph"],
        own: [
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
        ],
      });
    }
    if (node.kind === "block") {
      const at = node.ref ? { ref: node.ref, highlight: "" } : undefined;
      return platformMenu(refsOf([node.id]), "graph", {
        heading: `${blockNoun(node)} · ${node.title}`,
        exclude: ["core.show-in-graph"],
        verbs: {
          open: { label: "Open", icon: ic("lucide:file-text"), hint: "Closes the graph", run: () => revealNode(node, "close", at) },
          side: { label: "Show beside the graph", icon: ic("lucide:columns-3"), shortcut: "Click", run: () => showNode(node) },
          copy,
        },
        own: [neighbours, pin, hide],
      });
    }
    const inOpenNote = openNotePages([node.id]).length > 0;
    return platformMenu(refsOf([node.id]), "graph", {
      exclude: ["core.show-in-graph"],
      verbs: {
        open: { label: "Open", icon: ic("lucide:file-text"), hint: "Closes the graph", run: () => revealNode(node, "close") },
        side: { label: "Show beside the graph", icon: ic("lucide:columns-3"), shortcut: "Click", hint: "With where it is mentioned", run: () => showNode(node) },
        graph: { label: "Show local graph", icon: ic("lucide:share-2"), shortcut: "Double-click", run: () => showLocal(node.id) },
        copy,
      },
      own: [
        { label: "Open, keep the graph", icon: ic("lucide:external-link"), shortcut: "Ctrl+click", run: () => revealNode(node, "keep") },
        { label: "Where it's mentioned", icon: ic("lucide:list"), run: () => void showMentions(node) },
        ...(inOpenNote ? [{ label: "Reveal in sidebar", icon: ic("lucide:list-tree"), run: () => revealInSidebar(openNotePages([node.id])[0]!) }] : []),
        { separator: true },
        neighbours,
        pin,
        hide,
      ],
    });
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
      // What + and − do on the focused graph (the wheel zooms where it points).
      { label: "Zoom in", icon: ic("lucide:zoom-in"), shortcut: "+", run: () => zoomAt(width / 2, height / 2, 1.25) },
      { label: "Zoom out", icon: ic("lucide:zoom-out"), shortcut: "\u2212", run: () => zoomAt(width / 2, height / 2, 1 / 1.25) },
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
      const names = linesOf("unlinked", "out", node.id);
      const namedBy = linesOf("unlinked", "in", node.id);
      // Related is the same either way round.
      const related = [...linesOf("related", "out", node.id), ...linesOf("related", "in", node.id)];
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
        names.length ? h("p.graph__links", {}, h("span", { text: "Names without a link: " }), ...joined(names)) : null,
        namedBy.length ? h("p.graph__links", {}, h("span", { text: "Named without a link by: " }), ...joined(namedBy)) : null,
        related.length ? h("p.graph__links", {}, h("span", { text: "Related by content: " }), ...joined(related)) : null,
      );
    });
    list.replaceChildren(h("ul.graph__items", { "aria-label": "Pages, tags and their links" }, ...items));
  };

  /**
   * The colour key, under the canvas: only when colour tells groups of
   * pages apart (colour groups, projects, notes or communities of two
   * pages or more; `colourKey`), with the marks' meanings beside it.
   */
  function drawLegend(): void {
    const used = applyGroups(data);
    const pageNodes = data.nodes.filter((node) => node.kind === "page");
    const swatches = colourKey(pageNodes, data.projects, used.map((at) => settings.groups[at]!));
    keyBox.hidden = settings.list || !swatches.length;
    if (!swatches.length) {
      legend.replaceChildren();
      return;
    }
    const keys: HTMLElement[] = [];
    if (data.tagCount) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--tag", { "aria-hidden": "true" }), "Tag"));
    if (data.edges.some((edge) => edge.kind === "mention")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--mention", { "aria-hidden": "true" }), "@-mention"));
    if (data.edges.some((edge) => edge.kind === "unlinked")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--unlinked", { "aria-hidden": "true" }), "Unlinked mention"));
    if (data.edges.some((edge) => edge.kind === "related")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--related", { "aria-hidden": "true" }), "Related by content"));
    if (data.nodes.some((node) => node.kind === "block")) keys.push(h("li", {}, h("span", { text: "◆", "aria-hidden": "true" }), " Board, plan or drawing"));
    if (data.edges.some((edge) => edge.kind === "also")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--also", { "aria-hidden": "true" }), "Also tagged"));
    if (data.nodes.some((node) => node.orphan && node.kind === "page")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--orphan", { "aria-hidden": "true" }), "Orphan (no links)"));
    legend.replaceChildren(
      ...swatches.slice(0, 12).map((swatch) => h("li", { title: swatch.title ?? swatch.label }, h("span.graph__swatch", { style: { background: swatch.color }, "aria-hidden": "true" }), swatch.label)),
      ...(swatches.length > 12 ? [h("li", { text: `+ ${swatches.length - 12} more` })] : []),
      ...keys,
    );
  }

  /** Says what an empty layout lacks, and how to fix it (`graphHint`); `code` for the backticked words. */
  function layoutHint(): string | null {
    const narrowed = !!settings.filter.trim() || hiddenIds.size > 0 || !settings.links || !settings.mentions || !!chosen || settings.orphans === "only";
    // Pages in scope, counted before orphans are hidden.
    const pages = source === "note" ? state.doc.pages.length : (indexed?.graph.pageCount ?? data.pageCount);
    return graphHint(
      settings.mode,
      {
        pages,
        tags: data.nodes.filter((node) => node.kind === "tag" && node.id !== UNTAGGED_ID).length,
        links: data.edges.filter((edge) => edge.kind === "link" || edge.kind === "mention").length,
      },
      narrowed,
    );
  }
  const hintNodes = (text: string) => text.split("`").map((part, at) => (at % 2 ? h("code", { text: part }) : part));

  /** Fetches the workspace graph for the scope, caches it, and draws it. */
  async function loadIndexed(query: ReturnType<typeof indexQuery>, relayout: boolean): Promise<void> {
    loading = query.key;
    try {
      const content = settings.mode === "links";
      const graph = await workspaceGraph({
        refs: query.refs,
        depth: query.depth,
        mode: settings.mode,
        tags: true,
        tree: true,
        blocks: settings.blocks,
        related: content && settings.related,
        unlinked: content && settings.unlinked,
      });
      if (!overlay || loading !== query.key) return;
      indexed = { key: query.key, graph };
      loading = null;
      if (graph.truncated) toast(`The graph shows the first ${graph.pageCount} pages (${graph.truncated} more left out)`, "info");
      rebuild(relayout);
      if (find.value.trim()) searchText();
    } catch (error) {
      if (loading !== query.key) return;
      loading = null;
      empty.textContent = `The workspace could not be read: ${error instanceof Error ? error.message : String(error)}`;
      empty.hidden = false;
    }
  }

  function rebuild(relayout: boolean): void {
    if (lapse) {
      lapse = null;
      revealed = null;
      animateButton.textContent = "Animate";
      animateButton.setAttribute("aria-pressed", "false");
    }
    // Vault and Chosen read the workspace index: fetch (once per query), then rebuild.
    if (source !== "note") {
      const query = indexQuery();
      if (indexed?.key !== query.key && loading !== query.key) void loadIndexed(query, relayout);
    }
    const modeChanged = lastMode !== settings.mode;
    if (modeChanged && lastMode !== null && shownKey) rememberLayout(shownKey, lastMode, data.nodes);
    lastMode = settings.mode;
    let previous: ReadonlyMap<string, { x: number; y: number }> = modeChanged ? new Map() : new Map(data.nodes.map((node) => [node.id, node]));
    // Nothing on screen yet: start from where these nodes were last time.
    shownKey = layoutKey();
    const fromCache = !previous.size && !!layoutCache.get(shownKey)?.size;
    if (fromCache) previous = layoutCache.get(shownKey)!;
    const keptFocus = data.nodes[focused]?.id;
    data = gather(previous, chosen);
    // Every node is back in its remembered place: the layout is not made again.
    const remembered = fromCache && data.nodes.length > 0 && data.nodes.every((node) => previous.has(node.id));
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
    sourceButtons.forEach((button, index) => press(button, SOURCES[index]!.id === source));
    sourceButtons[2]!.hidden = !chosenRefs.length;
    reachSlider.el.hidden = source !== "chosen";
    press(listToggle, settings.list);
    depthWrap.hidden = !settings.local;
    tagsBox.hidden = settings.mode !== "links";
    treeBox.hidden = settings.mode !== "links";
    unlinkedBox.hidden = settings.mode !== "links";
    relatedBox.hidden = settings.mode !== "links";
    relatedStrength.el.hidden = settings.mode !== "links" || !settings.related;
    orphanWrap.title =
      settings.mode === "tags" || settings.mode === "tagtree" ? "Orphans here are pages with no tag" : "Orphans are pages no link or mention touches";

    const links = data.edges.filter((edge) => edge.kind === "link").length;
    const mentions = data.edges.filter((edge) => edge.kind === "mention").length;
    const blockCount = data.nodes.filter((node) => node.kind === "block").length;
    const unlinked = data.edges.filter((edge) => edge.kind === "unlinked").length;
    const related = data.edges.filter((edge) => edge.kind === "related").length;
    const noteCount = source === "note" ? 0 : new Set(data.nodes.map((node) => node.project).filter(Boolean)).size;
    count.textContent = [
      ...(noteCount > 1 && !communities ? [plural(noteCount, "note")] : []),
      plural(data.pageCount, "page"),
      ...(data.tagCount ? [plural(data.tagCount, "tag")] : []),
      // Boards, plans, diagrams and drawings, when Display › Boards and plans draws them.
      ...(blockCount ? [blockCount === 1 ? "1 board or drawing" : `${blockCount} boards and drawings`] : []),
      plural(links, "link"),
      ...(mentions ? [plural(mentions, "mention")] : []),
      ...(unlinked ? [plural(unlinked, "unlinked mention")] : []),
      ...(related ? [`${related} related`] : []),
    ].join(" · ");
    canvas.setAttribute("aria-label", `A ${MODES.find((mode) => mode.id === settings.mode)!.label.toLowerCase()} graph of ${count.textContent}. The List button shows it as a list.`);
    const waiting = source !== "note" && indexed?.key !== indexQuery().key;
    if (waiting && !data.nodes.length) count.textContent = "Loading…";
    // A layout with nothing to show says so over the drawing (or instead of it, when it is empty).
    const nothing = waiting ? null : layoutHint();
    hint.replaceChildren(...(nothing && data.nodes.length ? hintNodes(nothing) : []));
    hint.hidden = !hint.firstChild;
    const emptyText = () => {
      if (waiting) return "Reading the workspace…";
      if (nothing) return nothing.replace(/`/g, "");
      if (settings.orphans !== "only") return "No pages match.";
      return settings.mode === "tags" || settings.mode === "tagtree" ? "No orphan pages: every page has a tag." : "No orphan pages: every page has a link.";
    };
    empty.textContent = data.nodes.length ? "" : emptyText();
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
    if (remembered) {
      // Already laid out: drawn at once, still until something moves it.
      buildSim(0);
      kick();
    } else {
      buildSim(previous.size ? 0.5 : 1);
      if (relayout || warm || !previous.size) run(previous.size ? 0.5 : 1);
      else {
        if (sim) sim.alpha = 0;
        kick();
      }
    }
    // The canvas was hidden (the list was showing): it has a size again.
    if (!width) requestAnimationFrame(resize);
  }

  /* ---- opening and closing ---- */
  const onKey = (event: KeyboardEvent) => {
    // A menu open over the graph has the keys.
    if (menuIsOpen()) return;
    // Docked: the page beside the graph is live, and its keys are its own.
    if (docked && !root.contains(event.target as Node)) return;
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
      else if (!mentionsPanel.hidden) closeMentions();
      else if (selected) selectTag(null);
      else if (picked.size) pick([], "clear");
      else if (docked) undock();
      else close();
    } else if (event.key === "Tab" && !docked) {
      // Keep the focus inside the graph (docked, Tab may leave for the page beside).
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
    if (shownKey) rememberLayout(shownKey, settings.mode, data.nodes);
    sim?.free?.();
    sim = null;
    undock();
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
   * Opening a page from the graph: the click, Enter, the menus, the list
   * and "Where it's mentioned" all come here. The one place that
   * navigates, through the shared `reveal()` (docs/PLATFORM.md, service
   * 4), which opens the note when it is only on disk and marks
   * `highlight` on the page.
   *
   *   side   dock the graph to the left half and reveal it in the pane
   *          beside (a click, Enter)
   *   keep   reveal it behind and leave the graph as it is (Ctrl-click)
   *   close  close the graph and reveal it (the menu's Open)
   *
   * The highlight is the Find words when Find is in use, else the node's
   * title (or what `target` says: an occurrence's text).
   */
  function revealNode(node: SimNode, how: "close" | "keep" | "side", target?: { ref: ItemRef; highlight: string }): void {
    const ref = target?.ref ?? node.ref;
    if (!ref) return;
    const highlight = target?.highlight ?? (find.value.trim() || node.title);
    // Docked with the active pane already on the right, beside the graph: reveal there ("side" is relative to the active pane).
    const activeHost = document.getElementById("doc");
    const besideAlready = docked && !!activeHost && activeHost.getBoundingClientRect().left >= root.getBoundingClientRect().right - 4;
    if (how === "close") close();
    else if (how === "side") dock();
    void reveal(ref, { pane: how === "side" && !besideAlready ? "side" : "active", highlight }).then((ok) => {
      if (!overlay || how === "close") return;
      // The split may have just been made: measure the panes again.
      placeDocked();
      // A local graph of the open page follows it.
      if (ok && settings.local && !localCentre) rebuild(true);
      else kick();
      live.textContent = ok ? `Opened ${node.title || "the page"}` : `Could not open ${node.title || "the page"}`;
    });
  }

  /** A click on a page: it opens beside the docked graph, and the places it is mentioned are listed. */
  function showNode(node: SimNode): void {
    // A board or plan opens beside the graph at the block (Reveal flashes it); it has no mentions of its own.
    if (node.kind === "block" && node.ref) return revealNode(node, "side", { ref: node.ref, highlight: "" });
    if (node.kind !== "page") return;
    revealNode(node, "side");
    void showMentions(node);
  }

  /**
   * Docked, the graph covers the left half of the panes area (where the
   * pane the reveal started from is) and the revealed page shows in the
   * pane on the right. Measured from `#panes` (else `#doc`), not from the
   * overlay frame, which follows the active pane.
   */
  const placeDocked = () => {
    if (!docked) return;
    const host = document.getElementById("panes") ?? document.getElementById("doc");
    if (!host) return;
    const box = host.getBoundingClientRect();
    root.style.left = `${Math.round(box.left)}px`;
    root.style.right = `${Math.round(window.innerWidth - (box.left + box.width / 2))}px`;
  };
  const dockWatch = new ResizeObserver(() => placeDocked());

  function dock(): void {
    if (docked) return;
    docked = true;
    root.classList.add("graph--docked");
    undockButton.hidden = false;
    placeDocked();
    const host = document.getElementById("panes") ?? document.getElementById("doc");
    if (host) dockWatch.observe(host);
    window.addEventListener("resize", placeDocked);
  }

  function undock(): void {
    if (!docked) return;
    docked = false;
    root.classList.remove("graph--docked");
    root.style.left = "";
    root.style.right = "";
    dockWatch.disconnect();
    window.removeEventListener("resize", placeDocked);
    undockButton.hidden = true;
    root.focus();
  }

  function closeMentions(): void {
    mentionsPanel.hidden = true;
    mentionsPanel.replaceChildren();
  }

  /** A snippet with its match marked. */
  const snippetEl = (snippet: Snippet) => h("span.graph__snippet", {}, snippet.before, h("mark", { text: snippet.match }), snippet.after);

  let mentionsSeq = 0;
  /**
   * "Where it's mentioned": every link, @-mention, embed and plain-text
   * mention of the page across the scope (`workspaceOccurrences`),
   * grouped by note › page, each with its snippet; a click reveals that
   * block with the text highlighted. With Find in use, the page's own
   * text match comes first.
   */
  async function showMentions(node: SimNode): Promise<void> {
    const ref = node.ref;
    if (!ref || ref.kind !== "page") return;
    if (selected) selectTag(null);
    const seq = ++mentionsSeq;
    const head = h(
      "div.graph__tagpanelhead",
      {},
      h("h3", { text: "Where it's mentioned" }),
      h("button.graph__close", { title: "Close", "aria-label": "Close the list of mentions", html: iconSvg("lucide:x", 14), onClick: () => closeMentions() }),
    );
    const own = h("button.graph__pagebtn.graph__pagebtn--main", { text: node.title || "Untitled page", title: "Show this page beside the graph", onClick: () => revealNode(node, "side") });
    const body = h("div.graph__mentionsbody", { "aria-busy": "true" }, h("p.graph__deg", { text: "Looking…" }));
    const hit = textHits.get(node.id);
    const found =
      hit && find.value.trim()
        ? h(
            "div.graph__mentionhit",
            {},
            h("span.graph__deg", { text: `Contains “${find.value.trim()}”` }),
            h("button.graph__mention", { onClick: () => revealNode(node, "side", { ref: hit.blockId ? { kind: "block", note: hit.ref.note, pageId: hit.ref.pageId, blockId: hit.blockId } : hit.ref, highlight: find.value.trim() }) }, snippetEl(hit.snippet)),
          )
        : null;
    mentionsPanel.replaceChildren(head, h("p.graph__mentionof", {}, own, node.noteTitle ? h("span.graph__deg", { text: ` in ${node.noteTitle}` }) : null), found ?? "", body);
    mentionsPanel.hidden = false;
    let result: { occurrences: WorkspaceOccurrence[]; truncated: boolean };
    try {
      result = await workspaceOccurrences({ note: ref.note, pageId: ref.pageId }, { text: true, limit: 300, ...(source === "chosen" && reach === 0 ? { scope: chosenRefs } : {}) });
    } catch {
      result = { occurrences: [], truncated: false };
    }
    if (seq !== mentionsSeq || !overlay) return;
    body.removeAttribute("aria-busy");
    if (!result.occurrences.length) {
      body.replaceChildren(h("p.graph__deg", { text: "No other page links to it or mentions it." }));
      return;
    }
    // Grouped by note, then page, in reading order.
    const notes = new Map<string, { title: string; pages: Map<string, { title: string; items: WorkspaceOccurrence[] }> }>();
    for (const item of result.occurrences) {
      const noteId = refKey({ kind: "note", note: item.note });
      const group = notes.get(noteId) ?? { title: item.noteTitle, pages: new Map() };
      notes.set(noteId, group);
      const page = group.pages.get(item.pageId) ?? { title: item.pageTitle, items: [] };
      group.pages.set(item.pageId, page);
      page.items.push(item);
    }
    const KIND: Record<WorkspaceOccurrence["kind"], string> = { link: "Link", mention: "@-mention", embed: "Embed", text: "Mentioned" };
    body.replaceChildren(
      h("p.graph__deg", { text: `${plural(result.occurrences.length, "place")}${result.truncated ? " (the first ones)" : ""}` }),
      ...[...notes.values()].map((group) =>
        h(
          "section.graph__mentionnote",
          {},
          h("h4", { text: group.title }),
          ...[...group.pages.values()].map((page) =>
            h(
              "div.graph__mentionpage",
              {},
              h("h5", { text: page.title || "Untitled page" }),
              h(
                "ul.graph__tagpages",
                {},
                ...page.items.map((item) =>
                  h(
                    "li",
                    {},
                    h(
                      "button.graph__mention",
                      {
                        title: `${KIND[item.kind]}: show it beside the graph, highlighted`,
                        onClick: () =>
                          revealNode(node, "side", { ref: { kind: "block", note: item.note, pageId: item.pageId, blockId: item.blockId }, highlight: item.text || node.title }),
                      },
                      h("span.graph__mentionkind", { text: KIND[item.kind] }),
                      item.snippet ? snippetEl(item.snippet) : h("span.graph__snippet", { text: item.text || page.title }),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  document.body.appendChild(root);
  // The colour probe inherits theme variables only once it is in the document.
  readInk();
  rebuild(true);
  resize();
  root.focus();
}
