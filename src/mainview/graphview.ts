import { findBlock, pageById } from "../shared/document";
import { linkGraph, type GraphEdge, type GraphNode } from "../shared/links";
import { levelOf } from "../shared/pagetree";
import { iconSvg } from "../shared/icons";
import { h } from "./dom";
import { goTo } from "./navigate";
import { state } from "./state";

/**
 * The graph view (Obsidian's graph): the note's pages as dots, the
 * links between them as lines, laid out by a small force simulation.
 *
 * It is an overlay over the whole window rather than a pane: it owns no
 * document state, reads `linkGraph()` when it opens and whenever a
 * control changes, and closes on Escape, on its close button, or by
 * going to a page. Everything in it is drawn here; the model is
 * `shared/links.ts`.
 *
 *   dots     sized by how many links touch them, coloured by the
 *            top-level page (project) they sit under
 *   lines    a link is solid; the page tree's parent → child is faint,
 *            and can be switched off
 *   local    the current page and what lies within 1–3 steps of it
 *   list     the same pages and links as a plain list, for the keyboard
 *            and for screen readers (the drawing itself is one image)
 *
 * With `prefers-reduced-motion` the layout is settled before it is
 * shown, and dragging a dot moves only that dot.
 */

export interface GraphOptions {
  local?: boolean;
}

/** Categorical colours for the projects; mid-tone so they read on light and dark alike. */
const PALETTE = ["#5b8def", "#e5813e", "#3fb37f", "#d65db1", "#c9a227", "#8a6be0", "#2bb3c0", "#e05d5d", "#7d9a3a", "#b07d56"];

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  fixed: boolean;
  color: string;
  project: string;
  el?: SVGGElement;
}

interface SimEdge extends GraphEdge {
  source: SimNode;
  target: SimNode;
  el?: SVGLineElement;
}

interface Settings {
  local: boolean;
  depth: number;
  tree: boolean;
  orphans: boolean;
  filter: string;
  list: boolean;
}

/** Remembered between openings, like Obsidian's graph settings. */
const settings: Settings = { local: false, depth: 1, tree: true, orphans: false, filter: "", list: false };

let overlay: HTMLElement | null = null;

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
}

function gather(previous: Map<string, SimNode>): GraphData {
  const doc = state.doc;
  const graph = linkGraph(doc, true);
  // An embed is a link too, as in Obsidian: add page → embedded page,
  // then recount the degrees.
  const seen = new Set(graph.edges.filter((edge) => edge.kind === "link").map((edge) => `${edge.from}>${edge.to}`));
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "embed") continue;
      const to = (block.blockId ? findBlock(doc, block.blockId)?.page.id : null) ?? block.pageId;
      if (!to || to === page.id || !pageById(doc, to) || seen.has(`${page.id}>${to}`)) continue;
      seen.add(`${page.id}>${to}`);
      graph.edges.push({ from: page.id, to, kind: "link" });
    }
  }
  const degree = new Map<string, number>();
  for (const edge of graph.edges) for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) ?? 0) + 1);
  for (const node of graph.nodes) node.degree = degree.get(node.id) ?? 0;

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

  let edges = graph.edges.filter((edge) => settings.tree || edge.kind === "link");
  let keep = new Set(graph.nodes.map((node) => node.id));

  if (settings.orphans) {
    const linked = new Set(graph.edges.filter((edge) => edge.kind === "link").flatMap((edge) => [edge.from, edge.to]));
    keep = new Set([...keep].filter((id) => !linked.has(id)));
  }

  const centre = settings.local ? state.pageId : null;
  if (centre) {
    const reach = new Set([centre]);
    let frontier = [centre];
    for (let step = 0; step < settings.depth; step += 1) {
      const next: string[] = [];
      for (const edge of edges) {
        for (const [a, b] of [
          [edge.from, edge.to],
          [edge.to, edge.from],
        ] as const) {
          if (frontier.includes(a) && !reach.has(b)) {
            reach.add(b);
            next.push(b);
          }
        }
      }
      frontier = next;
    }
    keep = new Set([...keep].filter((id) => reach.has(id)));
    keep.add(centre);
  }

  const words = settings.filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) {
    const titles = new Map(graph.nodes.map((node) => [node.id, node.title.toLowerCase()]));
    keep = new Set([...keep].filter((id) => id === centre || words.every((word) => titles.get(id)!.includes(word))));
  }

  const nodes: SimNode[] = graph.nodes
    .filter((node) => keep.has(node.id))
    .map((node, index) => {
      const before = previous.get(node.id);
      // A phyllotaxis spiral: an even, repeatable start with no randomness.
      const radius = 14 * Math.sqrt(0.5 + index);
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      return {
        ...node,
        x: before?.x ?? radius * Math.cos(angle),
        y: before?.y ?? radius * Math.sin(angle),
        vx: 0,
        vy: 0,
        r: 4 + Math.sqrt(node.degree) * 2.6,
        fixed: false,
        project: projectOf.get(node.id) ?? "",
        color: colorOf.get(projectOf.get(node.id) ?? "") ?? PALETTE[0]!,
      };
    });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  edges = edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to));
  return {
    nodes,
    edges: edges.map((edge) => ({ ...edge, source: byId.get(edge.from)!, target: byId.get(edge.to)! })),
    centre,
    projects: projects.filter((project) => nodes.some((node) => node.project === project.id)),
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
    const rest = edge.kind === "tree" ? 60 : 80;
    const strength = edge.kind === "tree" ? 0.25 : 0.6;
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
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const returnFocus = document.activeElement as HTMLElement | null;

  let data: GraphData = { nodes: [], edges: [], centre: null, projects: [] };
  let alpha = 0;
  let frame = 0;
  let view = { x: 0, y: 0, k: 1 };
  let userMoved = false;

  /* ---- controls ---- */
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

  const checkbox = (label: string, key: "tree" | "orphans", hint: string) => {
    const input = h("input", { type: "checkbox" }) as HTMLInputElement;
    input.checked = settings[key];
    input.addEventListener("change", () => {
      settings[key] = input.checked;
      rebuild(true);
    });
    return h("label.graph__field", { title: hint }, input, label);
  };

  const filter = h("input.graph__filter", { type: "search", placeholder: "Filter pages…", value: settings.filter, "aria-label": "Filter pages by title" }) as HTMLInputElement;
  filter.addEventListener("input", () => {
    settings.filter = filter.value;
    rebuild(true);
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

  const bar = h(
    "div.graph__bar",
    {},
    h("h2.graph__title", { id: "graph-title" }, h("span", { html: iconSvg("lucide:share-2", 15), "aria-hidden": "true" }), "Graph"),
    h("div.graph__seg", { role: "group", "aria-label": "Which pages" }, ...scopeButtons),
    depthWrap,
    checkbox("Tree edges", "tree", "Draw each page's line to its parent page, faintly"),
    checkbox("Orphans only", "orphans", "Only pages no link touches"),
    filter,
    h("span.graph__spacer"),
    count,
    fitButton,
    listToggle,
    closeButton,
  );

  /* ---- the drawing ---- */
  const svgEl = svg("svg", { class: "graph__svg", role: "img", "aria-labelledby": "graph-title graph-desc" });
  const desc = svg("desc", { id: "graph-desc" });
  const world = svg("g");
  const edgeLayer = svg("g", { class: "graph__edges" });
  const nodeLayer = svg("g", { class: "graph__nodes" });
  world.append(edgeLayer, nodeLayer);
  svgEl.append(desc, world);

  const legend = h("ul.graph__legend", { "aria-label": "Colours: top-level pages" });
  const stage = h("div.graph__stage", {}, svgEl, legend);
  const list = h("div.graph__list");
  const empty = h("p.graph__empty");

  const root = h(
    "div.graph",
    { role: "dialog", "aria-modal": "true", "aria-labelledby": "graph-title", tabindex: "-1" },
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
    const minX = Math.min(...xs) - 40;
    const maxX = Math.max(...xs) + 40;
    const minY = Math.min(...ys) - 40;
    const maxY = Math.max(...ys) + 40;
    const k = Math.min(2, Math.max(0.15, Math.min(box.width / (maxX - minX || 1), box.height / (maxY - minY || 1))));
    view = { k, x: box.width / 2 - ((minX + maxX) / 2) * k, y: box.height / 2 - ((minY + maxY) / 2) * k };
    applyView();
  }

  const run = () => {
    cancelAnimationFrame(frame);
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
      if (alpha > 0.005) frame = requestAnimationFrame(step);
      else if (!userMoved) fit();
    };
    frame = requestAnimationFrame(step);
  };

  /* ---- hover: a dot and its neighbours stand out ---- */
  const neighbours = (id: string) => {
    const near = new Set([id]);
    for (const edge of data.edges) {
      if (edge.from === id) near.add(edge.to);
      if (edge.to === id) near.add(edge.from);
    }
    return near;
  };
  const highlight = (id: string | null) => {
    svgEl.classList.toggle("graph__svg--focus", !!id);
    const near = id ? neighbours(id) : new Set<string>();
    for (const node of data.nodes) node.el?.classList.toggle("graph__node--hot", near.has(node.id));
    for (const edge of data.edges) edge.el?.classList.toggle("graph__edge--hot", !!id && (edge.from === id || edge.to === id));
  };

  /* ---- pointer: drag a dot, pan the background, click to go ---- */
  const toWorld = (event: PointerEvent | WheelEvent) => {
    const box = svgEl.getBoundingClientRect();
    return { x: (event.clientX - box.left - view.x) / view.k, y: (event.clientY - box.top - view.y) / view.k };
  };

  const drawNodes = () => {
    edgeLayer.replaceChildren();
    nodeLayer.replaceChildren();
    for (const edge of data.edges) {
      edge.el = svg("line", { class: `graph__edge graph__edge--${edge.kind}` });
      edgeLayer.appendChild(edge.el);
    }
    for (const node of data.nodes) {
      const g = svg("g", { class: `graph__node${node.id === data.centre ? " graph__node--centre" : ""}${node.id === state.pageId ? " graph__node--current" : ""}` });
      const circle = svg("circle", { r: node.r.toFixed(1) });
      circle.style.fill = node.color;
      const label = svg("text", { y: (node.r + 11).toFixed(1), "text-anchor": "middle" });
      label.textContent = node.title;
      const tip = svg("title");
      tip.textContent = `${node.title} — ${node.degree} link${node.degree === 1 ? "" : "s"}`;
      g.append(tip, circle, label);
      g.addEventListener("pointerenter", () => highlight(node.id));
      g.addEventListener("pointerleave", () => highlight(null));
      g.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        event.preventDefault();
        g.setPointerCapture(event.pointerId);
        const start = { x: event.clientX, y: event.clientY };
        let moved = false;
        node.fixed = true;
        const move = (moveEvent: PointerEvent) => {
          if (!moved && Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) < 3) return;
          moved = true;
          const at = toWorld(moveEvent);
          node.x = at.x;
          node.y = at.y;
          if (reduced) place();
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
            node.fixed = false;
            go(node.id);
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
    svgEl.classList.add("graph__svg--panning");
    const move = (moveEvent: PointerEvent) => {
      userMoved = true;
      view.x = moveEvent.clientX - start.x;
      view.y = moveEvent.clientY - start.y;
      applyView();
    };
    const up = () => {
      svgEl.classList.remove("graph__svg--panning");
      svgEl.removeEventListener("pointermove", move);
      svgEl.removeEventListener("pointerup", up);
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
    const titles = new Map(data.nodes.map((node) => [node.id, node.title]));
    const pageButton = (id: string) =>
      h("button.graph__pagebtn", { text: titles.get(id) ?? "", onClick: () => go(id) });
    const items = data.nodes.map((node) => {
      const out = data.edges.filter((edge) => edge.kind === "link" && edge.from === node.id).map((edge) => edge.to);
      const into = data.edges.filter((edge) => edge.kind === "link" && edge.to === node.id).map((edge) => edge.from);
      const joined = (ids: string[]) => ids.flatMap((id, index) => (index ? [", ", pageButton(id)] : [pageButton(id)]));
      return h(
        "li.graph__item",
        {},
        h(
          "div.graph__itemhead",
          {},
          h("span.graph__swatch", { style: { background: node.color }, "aria-hidden": "true" }),
          h("button.graph__pagebtn.graph__pagebtn--main", { text: node.title, onClick: () => go(node.id) }),
          h("span.graph__deg", { text: `${node.degree} link${node.degree === 1 ? "" : "s"}` }),
        ),
        out.length ? h("p.graph__links", {}, h("span", { text: "Links to: " }), ...joined(out)) : null,
        into.length ? h("p.graph__links", {}, h("span", { text: "Linked from: " }), ...joined(into)) : null,
      );
    });
    list.replaceChildren(h("ul.graph__items", { "aria-label": "Pages and their links" }, ...items));
  };

  const drawLegend = () => {
    legend.replaceChildren(
      ...data.projects.slice(0, 10).map((project) =>
        h("li", {}, h("span.graph__swatch", { style: { background: project.color }, "aria-hidden": "true" }), project.title),
      ),
      ...(data.projects.length > 10 ? [h("li", { text: `+ ${data.projects.length - 10} more` })] : []),
    );
  };

  function rebuild(relayout: boolean): void {
    const previous = new Map(data.nodes.map((node) => [node.id, node]));
    data = gather(previous);
    scopeButtons.forEach((button, index) => {
      const on = (index === 1) === settings.local;
      button.classList.toggle("btn--on", on);
      button.setAttribute("aria-pressed", String(on));
    });
    depthWrap.hidden = !settings.local;
    listToggle.classList.toggle("btn--on", settings.list);
    listToggle.setAttribute("aria-pressed", String(settings.list));
    const links = data.edges.filter((edge) => edge.kind === "link").length;
    count.textContent = `${data.nodes.length} page${data.nodes.length === 1 ? "" : "s"} · ${links} link${links === 1 ? "" : "s"}`;
    desc.textContent = `A graph of ${data.nodes.length} pages and ${links} links. Use the List button for a readable list.`;
    empty.textContent = data.nodes.length ? "" : settings.orphans ? "No orphan pages: every page has a link." : "No pages match.";
    empty.hidden = data.nodes.length > 0;
    stage.hidden = settings.list || !data.nodes.length;
    list.hidden = !settings.list || !data.nodes.length;
    fitButton.hidden = settings.list;
    if (settings.list) {
      drawList();
      return;
    }
    drawLegend();
    drawNodes();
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
      } else close();
    } else if (event.key === "Tab") {
      // Keep the focus inside the dialog.
      const focusable = [...root.querySelectorAll<HTMLElement>("button, input")].filter((el) => !el.closest("[hidden]") && !el.hasAttribute("disabled"));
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
