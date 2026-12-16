import { findBlock, pageById } from "../shared/document";
import { directoryTreeItems, pageLinkKinds, tagLabel, tagNodeId, tagTreeItems, UNTAGGED_ID } from "../shared/graphmodel";
import { linkGraph, type GraphNode } from "../shared/links";
import { levelOf } from "../shared/pagetree";
import { tagAncestors, tagIndex } from "../shared/tags";
import { tidyTree, type TreeItem } from "../shared/treelayout";
import { iconSvg } from "../shared/icons";
import { h } from "./dom";
import { goTo } from "./navigate";
import { state } from "./state";
import type { GraphMode } from "../shared/types";

/**
 * The graph view (Obsidian's graph): the note's pages as dots, the
 * links between them as lines, and the tags they carry.
 *
 * It is an overlay over the whole window rather than a pane: it owns no
 * document state, reads the note when it opens and whenever a control
 * changes, and closes on Escape, on its close button, or by going to a
 * page. Everything in it is drawn here; the models are
 * `shared/links.ts`, `shared/tags.ts`, `shared/graphmodel.ts` and
 * `shared/treelayout.ts`.
 *
 * Four modes (the choice is kept in localStorage):
 *
 *   Links              a force layout of pages and links; tags optional
 *   Tags               a force layout of tags and the pages that carry them
 *   Tree by tags       a tidy tree: tags are the branches (`a` above
 *                      `a/b`), pages the leaves
 *   Tree by directories  the same, with the page tree (Project › Module ›
 *                      Page) as the hierarchy
 *
 *   dots     pages, sized by how many links touch them, coloured by the
 *            top-level page (project) they sit under
 *   squares  tags; click one to list its pages and light them up
 *   lines    a link is solid, an @-mention dashed; the page tree's
 *            parent → child is faint; tag lines take the accent colour
 *   local    the current page and what lies within 1–3 steps of it
 *   list     the same pages and links as a plain list, for the keyboard
 *            and for screen readers (the drawing itself is one image)
 *
 * With `prefers-reduced-motion` the layout is settled before it is
 * shown, and dragging a dot moves only that dot.
 */

export interface GraphOptions {
  local?: boolean;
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

type EdgeKind = "link" | "mention" | "tree" | "tag" | "tagtree" | "also";

interface SimNode extends GraphNode {
  kind: "page" | "tag";
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  fixed: boolean;
  color: string;
  project: string;
  /** For a tag: the pages that carry it or a tag nested under it. */
  pages: string[];
  /** For a tag: how it is shown in full, `#area/work` (or "Untagged"). */
  tagName: string;
  /** In a tree: whether the node has children (its label goes on the other side). */
  branch: boolean;
  el?: SVGGElement;
}

interface SimEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  source: SimNode;
  target: SimNode;
  el?: SVGLineElement;
}

type Orphans = "show" | "hide" | "only";

interface Settings {
  mode: Mode;
  local: boolean;
  depth: number;
  tree: boolean;
  tags: boolean;
  links: boolean;
  mentions: boolean;
  orphans: Orphans;
  filter: string;
  list: boolean;
}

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

/** Remembered between openings, like Obsidian's graph settings; the mode is kept across sessions too. */
const settings: Settings = {
  mode: storedMode(),
  local: false,
  depth: 1,
  tree: true,
  tags: false,
  links: true,
  mentions: true,
  orphans: "show",
  filter: "",
  list: false,
};

const isTree = (mode: Mode) => mode === "tagtree" || mode === "dirtree";
const showsTags = () => settings.mode === "tags" || settings.mode === "tagtree" || (settings.mode === "links" && settings.tags);

let overlay: HTMLElement | null = null;

/** The pages the open graph is limited to (`openGraph({ pageIds })`), or null for all. */
let chosen: Set<string> | null = null;

export function graphOpen(): boolean {
  return overlay !== null;
}

export function closeGraph(): void {
  overlay?.dispatchEvent(new CustomEvent("graph-close"));
}

const SVG = "http://www.w3.org/2000/svg";
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

/* ------------------------------------------------------------------ *
 * What to show
 * ------------------------------------------------------------------ */

interface GraphData {
  nodes: SimNode[];
  edges: SimEdge[];
  centre: string | null;
  projects: { title: string; color: string }[];
  pageCount: number;
  tagCount: number;
}

function gather(previous: Map<string, SimNode>): GraphData {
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

  // Every page's top-level page, for its colour.
  const projectOf = new Map<string, string>();
  const projects: { id: string; title: string; color: string }[] = [];
  let current = "";
  for (const page of doc.pages) {
    if (levelOf(page) === 0) {
      current = page.id;
      projects.push({ id: page.id, title: page.title || "Untitled page", color: PALETTE[projects.length % PALETTE.length]! });
    }
    projectOf.set(page.id, current);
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
    if (chosen && !chosen.has(node.id)) return false;
    if (settings.orphans === "only" && !isOrphan(node.id)) return false;
    if (settings.orphans === "hide" && isOrphan(node.id)) return false;
    return true;
  });
  const centreId = settings.local ? state.pageId : null;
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
      if (reaches || (words.length && settings.orphans !== "only" && matches(tag.name))) tagKeep.add(tag.key);
    }
    // A tag kept for its name keeps its parents too, so the tree holds together.
    for (const key of [...tagKeep]) for (const ancestor of tagAncestors(key)) tagKeep.add(ancestor);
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
  const blank = { x: 0, y: 0, vx: 0, vy: 0, fixed: false, branch: false, tagName: "" };
  for (const node of graph.nodes) {
    if (!pageKeep.has(node.id)) continue;
    const d = degree.get(node.id) ?? 0;
    all.set(node.id, {
      ...node,
      ...blank,
      degree: d,
      kind: "page",
      r: 4 + Math.sqrt(d) * 2.6,
      project: projectOf.get(node.id) ?? "",
      color: colorOf.get(projectOf.get(node.id) ?? "") ?? PALETTE[0]!,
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
        r: 5 + Math.sqrt(pagesUnder.length) * 2,
        project: "",
        color: "",
        pages: pagesUnder,
        tagName: `#${tag.name}`,
      });
    }
    if (untagged) {
      const pagesUnder = doc.pages.filter((page) => pageKeep.has(page.id) && !tagged(page.id)).map((page) => page.id);
      all.set(UNTAGGED_ID, { ...blank, id: UNTAGGED_ID, title: "Untagged", level: 0, degree: pagesUnder.length, kind: "tag", r: 5, project: "", color: "", pages: pagesUnder, tagName: "Untagged" });
    }
  }

  // Local: what lies within `depth` steps of the current page, over the edges drawn.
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
  let index = 0;
  for (const node of all.values()) {
    if (!keep.has(node.id)) continue;
    const before = isTree(mode) ? undefined : previous.get(node.id);
    // A phyllotaxis spiral: an even, repeatable start with no randomness.
    const radius = 14 * Math.sqrt(0.5 + index);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    node.x = before?.x ?? radius * Math.cos(angle);
    node.y = before?.y ?? radius * Math.sin(angle);
    nodes.push(node);
    index += 1;
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const drawn = edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to));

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

  return {
    nodes,
    edges: drawn.map((edge) => ({ ...edge, source: byId.get(edge.from)!, target: byId.get(edge.to)! })),
    centre,
    projects: projects.filter((project) => nodes.some((node) => node.project === project.id)),
    pageCount: nodes.filter((node) => node.kind === "page").length,
    tagCount: nodes.filter((node) => node.kind === "tag").length,
  };
}

/* ------------------------------------------------------------------ *
 * The simulation
 *
 * The usual three forces, d3-force style: every pair of dots pushes
 * apart, every line pulls its ends to a rest length, and a weak pull
 * keeps the whole thing near the middle. `alpha` cools from 1 towards
 * 0; the layout stops when it is cold.
 * ------------------------------------------------------------------ */

const REST: Record<EdgeKind, [number, number]> = {
  link: [80, 0.6],
  mention: [80, 0.6],
  tree: [60, 0.25],
  tag: [70, 0.4],
  tagtree: [60, 0.5],
  also: [70, 0.2],
};

function tick(data: GraphData, alpha: number): void {
  const { nodes, edges } = data;
  for (let i = 0; i < nodes.length; i += 1) {
    const a = nodes[i]!;
    for (let j = i + 1; j < nodes.length; j += 1) {
      const b = nodes[j]!;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d2 = dx * dx + dy * dy;
      if (d2 > 360000) continue;
      if (d2 < 1) {
        dx = (i - j) * 0.5 || 0.5;
        dy = 0.5;
        d2 = dx * dx + dy * dy;
      }
      const force = (-220 * alpha) / d2;
      a.vx += dx * force;
      a.vy += dy * force;
      b.vx -= dx * force;
      b.vy -= dy * force;
    }
  }
  for (const edge of edges) {
    const { source, target } = edge;
    const dx = target.x + target.vx - source.x - source.vx || 0.01;
    const dy = target.y + target.vy - source.y - source.vy || 0.01;
    const d = Math.sqrt(dx * dx + dy * dy);
    const [rest, strength] = REST[edge.kind];
    const pull = ((d - rest) / d) * alpha * strength;
    source.vx += dx * pull * 0.5;
    source.vy += dy * pull * 0.5;
    target.vx -= dx * pull * 0.5;
    target.vy -= dy * pull * 0.5;
  }
  for (const node of nodes) {
    node.vx -= node.x * 0.04 * alpha;
    node.vy -= node.y * 0.04 * alpha;
    if (node.fixed) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    node.vx *= 0.6;
    node.vy *= 0.6;
    node.x += node.vx;
    node.y += node.vy;
  }
}

/* ------------------------------------------------------------------ *
 * The overlay
 * ------------------------------------------------------------------ */

export function openGraph(options: GraphOptions = {}): void {
  if (overlay) {
    closeGraph();
  }
  if (options.local !== undefined) settings.local = options.local;
  if (options.mode && MODES.some((mode) => mode.id === options.mode)) settings.mode = options.mode;
  chosen = options.pageIds ? new Set(options.pageIds.filter((id) => pageById(state.doc, id))) : null;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const returnFocus = document.activeElement as HTMLElement | null;

  let data: GraphData = { nodes: [], edges: [], centre: null, projects: [], pageCount: 0, tagCount: 0 };
  let alpha = 0;
  let frame = 0;
  let view = { x: 0, y: 0, k: 1 };
  let userMoved = false;
  let lastMode: Mode | null = null;
  /** The tag whose pages are pinned lit (clicked), if any. */
  let selected: string | null = null;
  let findMatches: SimNode[] = [];
  let findAt = -1;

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
        rebuild(true);
      },
    }),
  );
  const depth = h("input.graph__depth", { type: "range", min: "1", max: "3", step: "1", value: String(settings.depth), "aria-label": "Depth" }) as HTMLInputElement;
  const depthOut = h("output.graph__depthout", { text: String(settings.depth) });
  depth.addEventListener("input", () => {
    settings.depth = Number(depth.value);
    depthOut.textContent = depth.value;
    rebuild(true);
  });
  const depthWrap = h("label.graph__field", { title: "How many links away from this page" }, "Depth", depth, depthOut);

  const checkbox = (label: string, key: "tree" | "tags" | "links" | "mentions", hint: string) => {
    const input = h("input", { type: "checkbox" }) as HTMLInputElement;
    input.checked = settings[key];
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      rebuild(true);
    });
    return h("label.graph__field", { title: hint }, input, label);
  };
  const treeBox = checkbox("Tree edges", "tree", "Draw each page's line to its parent page, faintly");
  const tagsBox = checkbox("Tags", "tags", "Show tags as squares, tied to the pages that carry them");
  const linksBox = checkbox("Links", "links", "Draw links between pages (solid lines)");
  const mentionsBox = checkbox("Mentions", "mentions", "Draw @-mentions between pages (dashed lines)");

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
  find.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || !findMatches.length) return;
    event.preventDefault();
    findAt = (findAt + (event.shiftKey ? -1 : 1) + findMatches.length) % findMatches.length;
    const node = findMatches[findAt]!;
    centreOn(node);
    findOut.textContent = `${findAt + 1} of ${findMatches.length}: ${node.title}`;
  });

  const listToggle = h("button.btn.btn--tiny", {
    text: "List",
    title: "Show the pages and their links as a list",
    "aria-pressed": String(settings.list),
    onClick: () => {
      settings.list = !settings.list;
      rebuild(false);
    },
  });
  const fitButton = h("button.btn.btn--tiny", { text: "Fit", title: "Fit the graph to the window", onClick: () => fit() });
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

  // What is drawn, and which pages: in a panel under "Display", so the
  // bar keeps to the few things used all the time.
  const displayPanel = h(
    "div.graph__panel",
    { id: "graph-display", role: "group", "aria-label": "Display options", hidden: true },
    filter,
    depthWrap,
    h("div.graph__panelrow", {}, linksBox, mentionsBox),
    h("div.graph__panelrow", {}, tagsBox, treeBox),
    orphanWrap,
  );
  const displayButton = h("button.btn.btn--tiny", {
    text: "Display",
    title: "What to draw: links, mentions, tags, orphans; filter pages",
    "aria-expanded": "false",
    "aria-controls": "graph-display",
    onClick: () => {
      displayPanel.hidden = !displayPanel.hidden;
      displayButton.setAttribute("aria-expanded", String(!displayPanel.hidden));
      if (!displayPanel.hidden) filter.focus();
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
  const svgEl = svg("svg", { class: "graph__svg", role: "img", "aria-labelledby": "graph-title graph-desc" });
  const desc = svg("desc", { id: "graph-desc" });
  const world = svg("g");
  const edgeLayer = svg("g", { class: "graph__edges" });
  const nodeLayer = svg("g", { class: "graph__nodes" });
  world.append(edgeLayer, nodeLayer);
  svgEl.append(desc, world);

  const legend = h("ul.graph__legend", { "aria-label": "Key" });
  const tagPanel = h("section.graph__tagpanel", { "aria-label": "Pages with this tag", hidden: true });
  const stage = h("div.graph__stage", {}, svgEl, legend, tagPanel);
  const list = h("div.graph__list");
  const empty = h("p.graph__empty");

  const root = h(
    "div.graph",
    { role: "region", "aria-labelledby": "graph-title", tabindex: "-1" },
    bar,
    stage,
    list,
    empty,
  );
  overlay = root;

  const applyView = () => {
    world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
    svgEl.classList.toggle("graph__svg--far", view.k < 0.55);
  };

  const place = () => {
    for (const edge of data.edges) {
      edge.el?.setAttribute("x1", edge.source.x.toFixed(1));
      edge.el?.setAttribute("y1", edge.source.y.toFixed(1));
      edge.el?.setAttribute("x2", edge.target.x.toFixed(1));
      edge.el?.setAttribute("y2", edge.target.y.toFixed(1));
    }
    for (const node of data.nodes) node.el?.setAttribute("transform", `translate(${node.x.toFixed(1)} ${node.y.toFixed(1)})`);
  };

  function fit(): void {
    if (!data.nodes.length) return;
    const box = svgEl.getBoundingClientRect();
    const xs = data.nodes.map((node) => node.x);
    const ys = data.nodes.map((node) => node.y);
    // A tree's labels run sideways, so leave room for them.
    const side = isTree(settings.mode) ? 130 : 40;
    const minX = Math.min(...xs) - side;
    const maxX = Math.max(...xs) + side;
    const minY = Math.min(...ys) - 40;
    const maxY = Math.max(...ys) + 40;
    const k = Math.min(2, Math.max(0.15, Math.min(box.width / (maxX - minX || 1), box.height / (maxY - minY || 1))));
    view = { k, x: box.width / 2 - ((minX + maxX) / 2) * k, y: box.height / 2 - ((minY + maxY) / 2) * k };
    applyView();
  }

  function centreOn(node: SimNode): void {
    const box = svgEl.getBoundingClientRect();
    const k = Math.max(view.k, 0.9);
    view = { k, x: box.width / 2 - node.x * k, y: box.height / 2 - node.y * k };
    userMoved = true;
    applyView();
  }

  const run = () => {
    cancelAnimationFrame(frame);
    if (isTree(settings.mode)) {
      // Laid out from the data already: just show it.
      alpha = 0;
      place();
      if (!userMoved) fit();
      return;
    }
    if (reduced) {
      // Settle out of sight and show the result once.
      while (alpha > 0.005) {
        tick(data, alpha);
        alpha += (0 - alpha) * 0.0228;
      }
      place();
      if (!userMoved) fit();
      return;
    }
    const step = () => {
      for (let i = 0; i < 2 && alpha > 0.005; i += 1) {
        tick(data, alpha);
        alpha += (0 - alpha) * 0.0228;
      }
      place();
      // Keep it framed while it settles, until someone pans or zooms.
      if (!userMoved) fit();
      if (alpha > 0.005) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  /* ---- hover and selection: a dot and its neighbours stand out ---- */
  const neighbours = (id: string) => {
    const near = new Set([id]);
    for (const edge of data.edges) {
      if (edge.from === id) near.add(edge.to);
      if (edge.to === id) near.add(edge.from);
    }
    return near;
  };
  /** The set a clicked tag lights up: the tag, its pages and the tags between. */
  const selectedSet = (): Set<string> | null => {
    if (!selected) return null;
    const node = data.nodes.find((entry) => entry.id === selected);
    if (!node) return null;
    const lit = new Set([node.id, ...node.pages]);
    if (node.id !== UNTAGGED_ID) {
      const prefix = `${node.id}/`;
      for (const other of data.nodes) if (other.id.startsWith(prefix)) lit.add(other.id);
    }
    return lit;
  };
  const highlight = (id: string | null) => {
    const near = id ? neighbours(id) : selectedSet();
    svgEl.classList.toggle("graph__svg--focus", !!near);
    for (const node of data.nodes) {
      node.el?.classList.toggle("graph__node--hot", !!near?.has(node.id));
      node.el?.classList.toggle("graph__node--selected", node.id === selected);
    }
    for (const edge of data.edges) {
      const hot = id ? edge.from === id || edge.to === id : !!near && near.has(edge.from) && near.has(edge.to);
      edge.el?.classList.toggle("graph__edge--hot", hot);
    }
  };

  const titleOf = (id: string) => data.nodes.find((node) => node.id === id)?.title ?? "";
  const pageButton = (id: string, main = false) =>
    h(main ? "button.graph__pagebtn.graph__pagebtn--main" : "button.graph__pagebtn", { text: titleOf(id) || pageById(state.doc, id)?.title || "Untitled page", onClick: () => go(id) });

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
    highlight(null);
  }

  function runFind(): void {
    const wanted = find.value.trim().toLowerCase();
    findMatches = wanted ? data.nodes.filter((node) => node.title.toLowerCase().includes(wanted)) : [];
    findAt = -1;
    const hits = new Set(findMatches.map((node) => node.id));
    for (const node of data.nodes) node.el?.classList.toggle("graph__node--match", hits.has(node.id));
    svgEl.classList.toggle("graph__svg--finding", !!wanted);
    findOut.textContent = wanted ? (findMatches.length ? `${findMatches.length} found` : "None found") : "";
  }

  /* ---- pointer: drag a dot, pan the background, click to go ---- */
  const toWorld = (event: PointerEvent | WheelEvent) => {
    const box = svgEl.getBoundingClientRect();
    return { x: (event.clientX - box.left - view.x) / view.k, y: (event.clientY - box.top - view.y) / view.k };
  };

  const drawNodes = () => {
    edgeLayer.replaceChildren();
    nodeLayer.replaceChildren();
    const tree = isTree(settings.mode);
    for (const edge of data.edges) {
      edge.el = svg("line", { class: `graph__edge graph__edge--${edge.kind}` });
      edgeLayer.appendChild(edge.el);
    }
    for (const node of data.nodes) {
      const classes = ["graph__node", `graph__node--${node.kind}`];
      if (node.id === UNTAGGED_ID) classes.push("graph__node--untagged");
      if (node.id === data.centre) classes.push("graph__node--centre");
      if (node.id === state.pageId) classes.push("graph__node--current");
      const g = svg("g", { class: classes.join(" ") });
      let shape: SVGElement;
      if (node.kind === "tag") {
        const side = node.r * 1.7;
        shape = svg("rect", { x: (-side / 2).toFixed(1), y: (-side / 2).toFixed(1), width: side.toFixed(1), height: side.toFixed(1), rx: 2.5 });
      } else {
        shape = svg("circle", { r: node.r.toFixed(1) });
        shape.style.fill = node.color;
      }
      const label = tree
        ? svg("text", { x: ((node.branch ? -1 : 1) * (node.r + 5)).toFixed(1), y: 4, "text-anchor": node.branch ? "end" : "start" })
        : svg("text", { y: (node.r + 11).toFixed(1), "text-anchor": "middle" });
      label.textContent = node.title;
      const tip = svg("title");
      tip.textContent =
        node.kind === "tag"
          ? `${node.tagName} — ${node.pages.length} page${node.pages.length === 1 ? "" : "s"}. Click to list them.`
          : `${node.title} — ${node.degree} link${node.degree === 1 ? "" : "s"}`;
      g.append(tip, shape, label);
      g.addEventListener("pointerenter", () => highlight(node.id));
      g.addEventListener("pointerleave", () => highlight(null));
      g.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        event.preventDefault();
        g.setPointerCapture(event.pointerId);
        const start = { x: event.clientX, y: event.clientY };
        let moved = false;
        const wasFixed = node.fixed;
        node.fixed = true;
        const move = (moveEvent: PointerEvent) => {
          if (!moved && Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) < 3) return;
          moved = true;
          const at = toWorld(moveEvent);
          node.x = at.x;
          node.y = at.y;
          if (reduced || isTree(settings.mode)) place();
          else if (alpha < 0.1) {
            alpha = 0.3;
            run();
          }
        };
        const up = () => {
          g.removeEventListener("pointermove", move);
          g.removeEventListener("pointerup", up);
          g.removeEventListener("pointercancel", up);
          if (!moved) {
            node.fixed = wasFixed;
            if (node.kind === "tag") selectTag(selected === node.id ? null : node);
            else go(node.id);
          }
        };
        g.addEventListener("pointermove", move);
        g.addEventListener("pointerup", up);
        g.addEventListener("pointercancel", up);
      });
      node.el = g;
      nodeLayer.appendChild(g);
    }
    place();
  };

  svgEl.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    svgEl.setPointerCapture(event.pointerId);
    const start = { x: event.clientX - view.x, y: event.clientY - view.y };
    const origin = { x: event.clientX, y: event.clientY };
    let moved = false;
    svgEl.classList.add("graph__svg--panning");
    const move = (moveEvent: PointerEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) < 3) return;
      moved = true;
      userMoved = true;
      view.x = moveEvent.clientX - start.x;
      view.y = moveEvent.clientY - start.y;
      applyView();
    };
    const up = () => {
      svgEl.classList.remove("graph__svg--panning");
      svgEl.removeEventListener("pointermove", move);
      svgEl.removeEventListener("pointerup", up);
      // A click on the background lets go of a selected tag.
      if (!moved && selected) selectTag(null);
    };
    svgEl.addEventListener("pointermove", move);
    svgEl.addEventListener("pointerup", up);
  });

  svgEl.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      userMoved = true;
      const box = svgEl.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const k = Math.min(4, Math.max(0.1, view.k * Math.exp(-event.deltaY * 0.0015)));
      view = { k, x: px - ((px - view.x) / view.k) * k, y: py - ((py - view.y) / view.k) * k };
      applyView();
    },
    { passive: false },
  );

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

  const drawLegend = () => {
    const keys: HTMLElement[] = [];
    if (data.tagCount) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--tag", { "aria-hidden": "true" }), "Tag"));
    if (data.edges.some((edge) => edge.kind === "mention")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--mention", { "aria-hidden": "true" }), "@-mention"));
    if (data.edges.some((edge) => edge.kind === "also")) keys.push(h("li", {}, h("span.graph__swatch.graph__swatch--also", { "aria-hidden": "true" }), "Also tagged"));
    legend.replaceChildren(
      ...keys,
      ...data.projects.slice(0, 10).map((project) =>
        h("li", {}, h("span.graph__swatch", { style: { background: project.color }, "aria-hidden": "true" }), project.title),
      ),
      ...(data.projects.length > 10 ? [h("li", { text: `+ ${data.projects.length - 10} more` })] : []),
    );
  };

  function rebuild(relayout: boolean): void {
    const modeChanged = lastMode !== settings.mode;
    lastMode = settings.mode;
    const previous = modeChanged ? new Map<string, SimNode>() : new Map(data.nodes.map((node) => [node.id, node]));
    data = gather(previous);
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
    desc.textContent = `A ${MODES.find((mode) => mode.id === settings.mode)!.label.toLowerCase()} graph of ${count.textContent}. Use the List button for a readable list.`;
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
    if (settings.list) {
      drawList();
      return;
    }
    drawLegend();
    drawNodes();
    runFind();
    highlight(null);
    if (selected) selectTag(data.nodes.find((node) => node.id === selected) ?? null);
    if (modeChanged) userMoved = false;
    if (relayout || alpha <= 0.005) {
      alpha = previous.size ? 0.5 : 1;
      run();
    }
  }

  /* ---- opening and closing ---- */
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (document.activeElement === filter && filter.value) {
        filter.value = "";
        settings.filter = "";
        rebuild(true);
      } else if (document.activeElement === find && find.value) {
        find.value = "";
        runFind();
      } else if (selected) selectTag(null);
      else close();
    } else if (event.key === "Tab") {
      // Keep the focus inside the dialog.
      const focusable = [...root.querySelectorAll<HTMLElement>("button, input, select")].filter((el) => !el.closest("[hidden]") && !el.hasAttribute("disabled"));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    // Nothing typed here is meant for the note behind.
    event.stopPropagation();
  };
  // Captured at the document, so the keys reach the dialog first wherever the focus is.
  document.addEventListener("keydown", onKey, true);

  function close(): void {
    cancelAnimationFrame(frame);
    document.removeEventListener("keydown", onKey, true);
    root.remove();
    if (overlay === root) overlay = null;
    returnFocus?.focus?.();
  }
  root.addEventListener("graph-close", () => close());

  function go(id: string): void {
    close();
    goTo(id);
  }

  document.body.appendChild(root);
  rebuild(true);
  (settings.list ? root : filter).focus();
}
