import { CABLE_ART, GROUP_LABEL, ICON_LIST, ICON_SETS, ICONS, iconSvg, iconsIn } from "../shared/icons";
import { CABLE_LABEL, NODE_SHAPES, SHAPE_LABEL, type Cable, type NodeShape } from "../shared/types";
import { change, diagram, selected, type PaletteItem } from "./diagramops";
import { addAtViewCentre, makeDraggable, selectionIsJustAdded } from "./studiodrag";
import { paint, state, type Tool } from "./state";
import { h, clear, panel } from "./dom";

/**
 * The studio's left panel: what you are about to draw.
 *
 * Top to bottom it goes tool, shape, icon — the order you make a node
 * in. Picking a shape or an icon while nodes are selected changes them;
 * picking one with none selected adds one in the middle of the view
 * (and keeps the shape armed for the node tool).
 *
 * The icon library is large enough that browsing it needs two steps:
 * a set, then a group inside that set. Search cuts across both.
 *
 * Shapes, icons and the placing tools can also be dragged straight onto
 * the canvas (studiodrag.ts), or right-clicked and added (studiomenus.ts).
 */

const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
  { id: "select", label: "Select", key: "V", icon: "lucide:pointer" },
  { id: "node", label: "Node", key: "N", icon: "lucide:square-mouse-pointer" },
  { id: "entity", label: "Entity", key: "E", icon: "lucide:table-2" },
  { id: "rack", label: "Rack", key: "R", icon: "lucide:server" },
  { id: "text", label: "Text", key: "T", icon: "lucide:text-cursor-input" },
  { id: "zone", label: "Zone", key: "Z", icon: "lucide:scan" },
  { id: "link", label: "Link", key: "L", icon: "lucide:waypoints" },
  { id: "pan", label: "Pan", key: "H", icon: "lucide:maximize" },
];

/** The tools that drop one element, so they can be dragged onto the canvas too. */
type PlacingTool = Extract<PaletteItem, { kind: "tool" }>["tool"];
const PLACING = new Set<Tool>(["node", "entity", "rack", "text", "zone"]);

/** Little previews so the shape list reads as shapes, not words. */
export function shapePreview(shape: NodeShape): string {
  const stroke = `fill="none" stroke="currentColor" stroke-width="1.6"`;
  const body = (() => {
    switch (shape) {
      case "rect":
        return `<rect x="3" y="7" width="26" height="16" ${stroke} />`;
      case "round":
        return `<rect x="3" y="7" width="26" height="16" rx="4" ${stroke} />`;
      case "stadium":
        return `<rect x="3" y="7" width="26" height="16" rx="8" ${stroke} />`;
      case "ellipse":
        return `<ellipse cx="16" cy="15" rx="13" ry="8" ${stroke} />`;
      case "circle":
        return `<circle cx="16" cy="15" r="9" ${stroke} />`;
      case "diamond":
        return `<polygon points="16,5 29,15 16,25 3,15" ${stroke} />`;
      case "hexagon":
        return `<polygon points="8,7 24,7 29,15 24,23 8,23 3,15" ${stroke} />`;
      case "parallelogram":
        return `<polygon points="8,7 29,7 24,23 3,23" ${stroke} />`;
      case "cylinder":
        return `<path d="M3 10a13 4 0 0 1 26 0v10a13 4 0 0 1 -26 0z" ${stroke} /><path d="M3 10a13 4 0 0 0 26 0" ${stroke} />`;
      case "document":
        return `<path d="M3 6h26v14c-6 4-20-4-26 0z" ${stroke} />`;
      case "note":
        return `<path d="M3 6h20l6 6v11H3z" ${stroke} /><path d="M23 6v6h6" ${stroke} />`;
      case "cloud":
        return `<path d="M9 23h14a5 5 0 0 0 .8-9.9A7 7 0 0 0 12.6 11 5.5 5.5 0 0 0 7.4 17 4.6 4.6 0 0 0 9 23Z" ${stroke} stroke-linejoin="round" />`;
      case "event-start":
        return `<circle cx="16" cy="15" r="9" ${stroke} />`;
      case "event-intermediate":
        return `<circle cx="16" cy="15" r="9" ${stroke} /><circle cx="16" cy="15" r="6" ${stroke} />`;
      case "event-end":
        return `<circle cx="16" cy="15" r="9" ${stroke} stroke-width="3" />`;
      case "gateway-x":
        return (
          `<polygon points="16,5 27,15 16,25 5,15" ${stroke} />` +
          `<path d="M12 11l8 8M20 11l-8 8" ${stroke} />`
        );
      case "gateway-plus":
        return (
          `<polygon points="16,5 27,15 16,25 5,15" ${stroke} />` +
          `<path d="M11 15h10M16 10v10" ${stroke} />`
        );
      case "gateway-o":
        return (
          `<polygon points="16,5 27,15 16,25 5,15" ${stroke} />` +
          `<circle cx="16" cy="15" r="4.5" ${stroke} />`
        );
      case "subprocess":
        return (
          `<rect x="3" y="7" width="26" height="16" rx="4" ${stroke} />` +
          `<rect x="13" y="16" width="6" height="6" ${stroke} /><path d="M14.6 19h2.8M16 17.6v2.8" ${stroke} />`
        );
      case "annotation":
        return `<path d="M8 7H3v16h5" ${stroke} stroke-linejoin="round" /><path d="M12 12h15M12 18h11" ${stroke} />`;
      case "bare":
        return `<path d="M5 15h22" ${stroke} stroke-dasharray="3 3" />`;
    }
  })();
  return `<svg viewBox="0 0 32 30" width="32" height="30" aria-hidden="true">${body}</svg>`;
}

/** Icons reached for lately, so the last few are always one click away. */
const recent: string[] = [];

function remember(id: string): void {
  const at = recent.indexOf(id);
  if (at !== -1) recent.splice(at, 1);
  recent.unshift(id);
  recent.length = Math.min(recent.length, 10);
}

let host: HTMLElement;

export function mountPalette(element: HTMLElement): void {
  host = element;
}

export function paintPalette(): void {
  if (!host) return;
  const searchFocused = document.activeElement?.id === "icon-search";
  clear(host);
  if (!diagram()) return;

  host.appendChild(toolsPanel());
  host.appendChild(cablePanel());
  host.appendChild(shapePanel());
  host.appendChild(iconPanel());

  if (searchFocused) {
    const field = document.getElementById("icon-search") as HTMLInputElement | null;
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }
}

/* ------------------------------------------------------------------ *
 * Tools and shapes
 * ------------------------------------------------------------------ */

function toolsPanel(): HTMLElement {
  return panel(
    "palette-tools",
    "Tool",
    h(
      "div.tools",
      {},
      ...TOOLS.map((tool) => {
        const button = h(
          "button.tool",
          {
            class: state.dia.tool === tool.id ? "tool--on" : "",
            title: PLACING.has(tool.id) ? `${tool.label} (${tool.key}) — click, then click the canvas; or drag it there` : `${tool.label} (${tool.key})`,
            onClick: () => {
              state.dia.tool = tool.id;
              paint("palette", "canvas");
            },
          },
          h("span.tool__icon", { html: iconSvg(tool.icon, 17) }),
          h("span.tool__label", { text: tool.label }),
        );
        if (PLACING.has(tool.id)) makeDraggable(button, { kind: "tool", tool: tool.id as PlacingTool });
        return button;
      }),
    ),
    state.dia.tool === "link"
      ? h("p.hint", {
          text: "Drag between two nodes, or across empty page for a line that floats free.",
        })
      : null,
  );
}

function shapePanel(): HTMLElement {
  return panel(
    "palette-shape",
    "Shape",
    h(
      "div.shapes",
      {},
      ...NODE_SHAPES.map((shape) => {
        const button = h("button.shape", {
          class: state.dia.shape === shape ? "shape--on" : "",
          title: `${SHAPE_LABEL[shape]} — drag onto the canvas, or click to use it`,
          "aria-label": SHAPE_LABEL[shape],
          html: shapePreview(shape),
          onClick: () => applyShape(shape),
        });
        makeDraggable(button, { kind: "shape", shape });
        return button;
      }),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Icons
 * ------------------------------------------------------------------ */

function iconPanel(): HTMLElement {
  const query = state.dia.iconQuery.trim().toLowerCase();

  const search = h("input", {
    id: "icon-search",
    type: "search",
    placeholder: `Search ${ICON_LIST.length} icons`,
    value: state.dia.iconQuery,
  }) as HTMLInputElement;
  search.addEventListener("input", () => {
    state.dia.iconQuery = search.value;
    paint("palette");
  });

  const sets = h(
    "div.chips",
    {},
    ...ICON_SETS.map((set) =>
      h("button.chip", {
        class: state.dia.iconSet === set.id && !query ? "chip--on" : "",
        text: set.label,
        title: `${set.note} · ${iconsIn(set.id).length} icons`,
        onClick: () => {
          state.dia.iconSet = set.id;
          state.dia.iconGroup = "all";
          state.dia.iconQuery = "";
          paint("palette");
        },
      }),
    ),
  );

  // Groups only mean anything within one set, so they hide during a search.
  const inSet = iconsIn(state.dia.iconSet);
  const groups = [...new Set(inSet.map((icon) => icon.group))];
  // "No icon" rides with the filters rather than sitting alone at the
  // top of the grid, where it read as a stray swatch.
  const none = h("button.chip.chip--small", {
    class: state.dia.icon === null ? "chip--on" : "",
    text: "No icon",
    title: "Draw nodes without an icon",
    onClick: () => applyIcon(null),
  });

  const groupChips =
    query || groups.length < 2
      ? h("div.chips.chips--sub", {}, none)
      : h(
          "div.chips.chips--sub",
          {},
          none,
          h("button.chip.chip--small", {
            class: state.dia.iconGroup === "all" ? "chip--on" : "",
            text: `All ${inSet.length}`,
            onClick: () => {
              state.dia.iconGroup = "all";
              paint("palette");
            },
          }),
          ...groups.map((group) =>
            h("button.chip.chip--small", {
              class: state.dia.iconGroup === group ? "chip--on" : "",
              text: GROUP_LABEL[group] ?? group,
              onClick: () => {
                state.dia.iconGroup = group;
                paint("palette");
              },
            }),
          ),
        );

  const matches = query
    ? ICON_LIST.filter(
        (icon) => icon.id.toLowerCase().includes(query) || icon.name.toLowerCase().includes(query),
      ).slice(0, 200)
    : state.dia.iconGroup === "all"
      ? inSet
      : inSet.filter((icon) => icon.group === state.dia.iconGroup);

  const grid = h("div.icons", {});
  // Headings separate the groups when the whole set is on show; a search
  // or a single group is already one list, so it gets none.
  const heading = !query && state.dia.iconGroup === "all" && groups.length > 1;
  let lastGroup = "";
  for (const icon of matches) {
    if (heading && icon.group !== lastGroup) {
      lastGroup = icon.group;
      grid.appendChild(h("div.icons__group", { text: GROUP_LABEL[icon.group] ?? icon.group }));
    }
    grid.appendChild(iconButton(icon.id, `${icon.name} · ${icon.set}`));
  }

  if (!matches.length) {
    grid.appendChild(h("p.hint", { text: `Nothing matches “${state.dia.iconQuery.trim()}”.` }));
  }

  return panel(
    "palette-icons",
    "Icons",
    search,
    sets,
    groupChips,
    recent.length
      ? h(
          "div",
          {},
          h("div.icons__group", { text: "Recent" }),
          h("div.icons", {}, ...recent.map((id) => iconButton(id, ICONS[id]?.name ?? id))),
        )
      : null,
    grid,
  );
}

function iconButton(id: string, title: string): HTMLElement {
  const button = h("button.icon", {
    class: state.dia.icon === id ? "icon--on" : "",
    title,
    "aria-label": title,
    html: iconSvg(id, 20),
    onClick: () => applyIcon(id),
  });
  // Dragging an icon onto the canvas drops it there (a device, for a
  // network icon), without arming the node tool first.
  makeDraggable(button, { kind: "icon", icon: id });
  button.addEventListener("pointerdown", () => remember(id));
  return button;
}

/* ------------------------------------------------------------------ *
 * Cables
 *
 * Packet Tracer's cable rail, with its own pictures. Arming a cable
 * turns on the link tool; a link drawn between two devices then comes
 * out as that cable, with a port named at each end and its lights on.
 * "Automatic" picks the cable from what the two devices are, the way
 * Packet Tracer's lightning bolt does.
 * ------------------------------------------------------------------ */

const RAIL: { id: string; label: string; hint: string }[] = [
  { id: "auto", label: "Automatic", hint: "Picks the cable from the two devices, the way Packet Tracer does" },
  ...(["console", "straight", "cross", "fiber_sm", "fiber_mm", "phone", "coax"] as Cable[]).map((cable) => ({
    id: cable as string,
    label: CABLE_LABEL[cable],
    hint: "",
  })),
  { id: "serial_dce", label: "Serial DCE", hint: "The first device clicked is the DCE and supplies the clock" },
  { id: "serial_dte", label: "Serial DTE", hint: "The first device clicked is the DTE; the second supplies the clock" },
  ...(["octal", "ioe", "usb"] as Cable[]).map((cable) => ({ id: cable as string, label: CABLE_LABEL[cable], hint: "" })),
];

function cablePanel(): HTMLElement {
  const armed = RAIL.find((entry) => entry.id === state.dia.cable);
  return panel(
    "palette-cables",
    "Cable",
    h(
      "div.cables",
      {},
      ...RAIL.map((entry) =>
        h("button.cable", {
          class: state.dia.cable === entry.id ? "cable--on" : "",
          title: entry.hint ? `${entry.label}: ${entry.hint}` : entry.label,
          html: CABLE_ART[entry.id] ? `<img src="${CABLE_ART[entry.id]}" alt="" />` : entry.label.slice(0, 2),
          onClick: () => {
            // A second click puts the cable down again.
            state.dia.cable = state.dia.cable === entry.id ? null : entry.id;
            if (state.dia.cable) state.dia.tool = "link";
            paint("palette", "canvas");
          },
        }),
      ),
    ),
    h("p.hint", {
      text: armed
        ? `${armed.label}. Drag from one device to another to wire them.`
        : "Pick a cable, then drag between two devices. With none picked, links are plain lines.",
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Applying
 * ------------------------------------------------------------------ */

/** Applies to the selection when there is one, otherwise arms the tool. */
function applyShape(shape: NodeShape): void {
  state.dia.shape = shape;
  const nodes = selectionIsJustAdded() ? [] : selected().filter((element) => element.kind === "node");
  if (nodes.length) {
    change(() => {
      for (const node of nodes) if (node.kind === "node") node.shape = shape;
    });
  } else {
    // Nothing to change: the click adds one, in the middle of the view.
    addAtViewCentre({ kind: "shape", shape });
  }
  paint("palette", "canvas", "inspector");
}

function applyIcon(icon: string | null): void {
  state.dia.icon = icon;
  if (icon) remember(icon);
  const nodes = icon && selectionIsJustAdded() ? [] : selected().filter((element) => element.kind === "node");
  if (nodes.length) {
    change(() => {
      for (const node of nodes) if (node.kind === "node") node.icon = icon;
    });
  } else if (icon) {
    addAtViewCentre({ kind: "icon", icon });
  }
  paint("palette", "canvas", "inspector");
}
