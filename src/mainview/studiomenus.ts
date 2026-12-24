import { PALETTE, isBox, isLinkable, linkGeometry, type Hue } from "../shared/diagram";
import { diagramElementName } from "../shared/blockitems";
import { findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { rasterArtFor } from "../shared/iconraster";
import { LAYOUTS } from "../shared/layout";
import { renderDiagram } from "../shared/render";
import { ALIGN_LABEL, type AlignHow } from "../shared/studiogeom";
import {
  ARROW_LABEL,
  DASH_LABEL,
  LINK_DASHES,
  SHAPE_LABEL,
  type Arrow,
  type DiagramElement,
  type LinkElement,
  type NodeShape,
  type Router,
} from "../shared/types";
import {
  canvasPointAt,
  clientPointOf,
  elementOfEvent,
  pasteAnchor,
  setZoom,
  startEditing,
  viewCentre,
  zoomBy,
  zoomToFit,
} from "./canvas";
import {
  addPaletteItem,
  alignSelected,
  change,
  boundsOfSelection,
  clipboardHasContent,
  colourSelected,
  connect,
  copySelection,
  cutSelection,
  deleteSelected,
  diagram,
  distributeSelected,
  duplicateSelected,
  groupSelected,
  isLocked,
  layout,
  pasteClipboard,
  reorder,
  restyleLinks,
  reverseLinks,
  selectAll,
  selectOnly,
  selected,
  selectionHasGroup,
  setShapeSelected,
  toggleLockSelected,
  ungroupSelected,
  fitNow,
  type PaletteItem,
} from "./diagramops";
import { h, menuAt, modal, toast, type MenuEntry } from "./dom";
import { shapePreview } from "./palette";
import { svgToPng } from "./raster";
import { paint, rpc, state, studioOpen } from "./state";
import { addAtViewCentre, itemLabel, paletteItemAt } from "./studiodrag";
import { platformMenu } from "./itemactions";
import { shapeRefs } from "./studioitems";
import { writeNew } from "./writenew";

/**
 * The studio's right-click menus: on a shape, on a connector, on the
 * empty canvas and on the palette. The ContextMenu key and Shift F10
 * open the one for the selection.
 *
 * Each menu is put together from small entry builders below, so the
 * same "Colour ›" or "Align ›" reads the same wherever it appears.
 * Rarer choices go in submenus to keep the first level short. Every
 * action is an operation from `diagramops.ts`, so it lands on the
 * document's undo stack like any other change.
 */

const mod = navigator.platform.toLowerCase().includes("mac") ? "⌘" : "Ctrl";

/* ------------------------------------------------------------------ *
 * Small pictures for the entries
 * ------------------------------------------------------------------ */

const CHECK = iconSvg("lucide:check", 15);

function ticked(on: boolean): string | undefined {
  return on ? CHECK : undefined;
}

function shapeIcon(shape: NodeShape): string {
  return shapePreview(shape).replace('width="32" height="30"', 'width="18" height="17"');
}

function swatch(hue: Hue): string {
  return (
    `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">` +
    `<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="${hue.wash === "transparent" ? "none" : hue.wash}" ` +
    `stroke="${hue.ink}" stroke-width="2" /></svg>`
  );
}

/* ------------------------------------------------------------------ *
 * Shape groups: the palette's shapes, sorted for a menu
 * ------------------------------------------------------------------ */

const SHAPE_GROUPS: { label: string; shapes: NodeShape[] }[] = [
  { label: "Basic", shapes: ["rect", "round", "stadium", "ellipse", "circle", "diamond", "hexagon", "parallelogram"] },
  { label: "Flowchart and data", shapes: ["cylinder", "document", "note", "cloud", "annotation", "bare"] },
  {
    label: "BPMN",
    shapes: ["event-start", "event-intermediate", "event-end", "gateway-x", "gateway-plus", "gateway-o", "subprocess"],
  },
];

/** Every shape, grouped, each running `pick`. */
function shapeChoices(pick: (shape: NodeShape) => void, current?: NodeShape): MenuEntry[] {
  return SHAPE_GROUPS.map((group) => ({
    label: group.label,
    submenu: () =>
      group.shapes.map((shape) => ({
        label: SHAPE_LABEL[shape],
        icon: shape === current ? CHECK : shapeIcon(shape),
        run: () => pick(shape),
      })),
  }));
}

/* ------------------------------------------------------------------ *
 * Entry builders
 * ------------------------------------------------------------------ */

function clipboardEntries(at: { x: number; y: number } | null): MenuEntry[] {
  const picked = state.dia.selection.size > 0;
  return [
    { label: "Cut", shortcut: `${mod} X`, disabled: !picked, run: () => cutSelection() },
    { label: "Copy", shortcut: `${mod} C`, disabled: !picked, run: () => copySelection() },
    {
      label: "Paste",
      shortcut: `${mod} V`,
      disabled: !clipboardHasContent(),
      run: () => pasteClipboard(at ?? undefined),
    },
  ];
}

function colourEntry(): MenuEntry {
  return {
    label: "Colour",
    icon: iconSvg("lucide:palette", 15),
    submenu: () => PALETTE.map((hue) => ({ label: hue.label, icon: swatch(hue), run: () => colourSelected(hue) })),
  };
}

function arrangeEntries(): MenuEntry[] {
  const free = selected().filter((element) => isBox(element) && !isLocked(element)).length;
  const entries: MenuEntry[] = [];
  if (free >= 2) {
    entries.push({
      label: "Align",
      icon: iconSvg("lucide:align-left", 15),
      submenu: () =>
        (Object.keys(ALIGN_LABEL) as AlignHow[]).map((how) => ({ label: ALIGN_LABEL[how], run: () => alignSelected(how) })),
    });
  }
  if (free >= 3) {
    entries.push({
      label: "Distribute",
      icon: iconSvg("lucide:align-justify", 15),
      submenu: () => [
        { label: "Horizontally", run: () => distributeSelected("x") },
        { label: "Vertically", run: () => distributeSelected("y") },
      ],
    });
  }
  return entries;
}

function orderEntries(): MenuEntry[] {
  return [
    { label: "Bring to front", shortcut: "]", run: () => reorder("front") },
    { label: "Send to back", shortcut: "[", run: () => reorder("back") },
  ];
}

/** "Connect to…": every other shape a link can end on. */
function connectEntry(from: DiagramElement): MenuEntry | null {
  const d = diagram();
  if (!d || !isLinkable(from)) return null;
  const targets = d.elements.filter((element) => element.id !== from.id && isLinkable(element));
  return {
    label: "Connect to",
    icon: iconSvg("lucide:waypoints", 15),
    disabled: !targets.length,
    submenu: () => {
      // Same-named shapes are told apart by a running number.
      const seen = new Map<string, number>();
      return targets.map((target) => {
        const name = elementName(target) || `Unnamed ${target.kind}`;
        const nth = (seen.get(name) ?? 0) + 1;
        seen.set(name, nth);
        return { label: nth > 1 ? `${name} (${nth})` : name, run: () => connect(from.id, target.id) };
      });
    },
  };
}

/** What a shape is called on screen, for "Connect to" (shared with the platform's item labels). */
const elementName = diagramElementName;

function deleteEntry(): MenuEntry {
  return { label: "Delete", shortcut: "Del", className: "danger", run: () => deleteSelected() };
}

/* ------------------------------------------------------------------ *
 * The four menus
 * ------------------------------------------------------------------ */

/** On one or more shapes (boxes of any kind). */
function shapeMenu(at: { x: number; y: number } | null): MenuEntry[] {
  const picked = selected();
  const only = picked.length === 1 ? picked[0]! : null;
  const nodes = picked.filter((element) => element.kind === "node");
  const boxes = picked.filter(isBox);
  const allLocked = boxes.length > 0 && boxes.every(isLocked);
  const connectTo = only ? connectEntry(only) : null;
  // The platform's order (docs/PLATFORM.md, "Menus"): the shared verbs for the picked shapes (Open to the side,
  // Open linked page, Show linked pages in the graph, Copy link to the shape…), the studio's own entries, Delete.
  return platformMenu(shapeRefs(picked.map((element) => element.id)), "studio", { exclude: ["core.open"], danger: [deleteEntry()], own: [
    ...(only && only.kind !== "link" && only.kind !== "legend"
      ? [{ label: "Edit text", shortcut: "Enter", icon: iconSvg("lucide:type", 15), run: () => startEditing(only.id) }]
      : []),
    { label: "Duplicate", shortcut: `${mod} D`, icon: iconSvg("lucide:copy", 15), run: () => duplicateSelected() },
    { separator: true },
    ...clipboardEntries(at),
    { separator: true },
    ...(nodes.length
      ? [
          {
            label: "Change shape",
            icon: iconSvg("lucide:shapes", 15),
            submenu: () => shapeChoices(setShapeSelected, nodes.length === 1 && nodes[0]!.kind === "node" ? nodes[0]!.shape : undefined),
          },
        ]
      : []),
    colourEntry(),
    ...(connectTo ? [connectTo] : []),
    {
      label: "Order",
      icon: iconSvg("lucide:layers", 15),
      submenu: orderEntries,
    },
    ...arrangeEntries(),
    ...(picked.length > 1 && !selectionHasGroup() ? [{ label: "Group", shortcut: `${mod} G`, run: () => groupSelected() }] : []),
    ...(selectionHasGroup() ? [{ label: "Ungroup", shortcut: `${mod} ⇧ G`, run: () => ungroupSelected() }] : []),
    ...(boxes.length
      ? [
          {
            label: allLocked ? "Unlock" : "Lock",
            icon: iconSvg(allLocked ? "lucide:lock-open" : "lucide:lock", 15),
            hint: allLocked ? undefined : "Keeps it from being moved, resized or deleted",
            run: () => toggleLockSelected(),
          },
        ]
      : []),
  ] });
}

const ROUTES: { router: Router; label: string }[] = [
  { router: "straight", label: "Straight" },
  { router: "orthogonal", label: "Elbow" },
  { router: "curve", label: "Curved" },
  { router: "zigzag", label: "Zigzag (WAN)" },
];

/** The arrowheads people reach for first; every other end style is one level down. */
const COMMON_ARROWS: Arrow[] = ["none", "arrow", "open", "dot", "diamond"];

function arrowStyles(end: "arrowStart" | "arrowEnd", current: Arrow): MenuEntry[] {
  const all = Object.keys(ARROW_LABEL) as Arrow[];
  const rest = all.filter((arrow) => !COMMON_ARROWS.includes(arrow));
  return [
    ...COMMON_ARROWS.map((arrow) => ({
      label: ARROW_LABEL[arrow],
      icon: ticked(arrow === current),
      run: () => restyleLinks({ [end]: arrow }),
    })),
    {
      label: "Crow's foot",
      submenu: () =>
        rest.map((arrow) => ({ label: ARROW_LABEL[arrow], icon: ticked(arrow === current), run: () => restyleLinks({ [end]: arrow }) })),
    },
  ];
}

/** On one or more connectors. */
function linkMenu(link: LinkElement): MenuEntry[] {
  const several = selected().filter((element) => element.kind === "link").length > 1;
  return platformMenu(shapeRefs(selected().map((element) => element.id)), "studio", { exclude: ["core.open"], danger: [deleteEntry()], own: [
    {
      label: "Edit label…",
      icon: iconSvg("lucide:type", 15),
      disabled: several,
      run: () => editLinkLabel(link),
    },
    {
      label: "Route",
      icon: iconSvg("lucide:spline", 15),
      submenu: () =>
        ROUTES.map((entry) => ({
          label: entry.label,
          icon: ticked(link.router === entry.router),
          run: () => restyleLinks({ router: entry.router }),
        })),
    },
    {
      label: "Arrowheads",
      icon: iconSvg("lucide:arrow-right", 15),
      submenu: () => [
        { label: "At the end", icon: ticked(link.arrowEnd !== "none" && link.arrowStart === "none"), run: () => restyleLinks({ arrowStart: "none", arrowEnd: "arrow" }) },
        { label: "At the start", icon: ticked(link.arrowStart !== "none" && link.arrowEnd === "none"), run: () => restyleLinks({ arrowStart: "arrow", arrowEnd: "none" }) },
        { label: "Both ends", icon: ticked(link.arrowStart !== "none" && link.arrowEnd !== "none"), run: () => restyleLinks({ arrowStart: "arrow", arrowEnd: "arrow" }) },
        { label: "None", icon: ticked(link.arrowStart === "none" && link.arrowEnd === "none"), run: () => restyleLinks({ arrowStart: "none", arrowEnd: "none" }) },
        { separator: true },
        { label: "End style", submenu: () => arrowStyles("arrowEnd", link.arrowEnd) },
        { label: "Start style", submenu: () => arrowStyles("arrowStart", link.arrowStart) },
      ],
    },
    {
      label: "Style",
      icon: iconSvg("lucide:paintbrush", 15),
      submenu: () => [
        { group: "Line" },
        ...LINK_DASHES.map((dash) => ({ label: DASH_LABEL[dash], icon: ticked(link.dash === dash), run: () => restyleLinks({ dash }) })),
        { group: "Weight" },
        ...[
          { label: "Thin", width: 1 },
          { label: "Regular", width: 1.5 },
          { label: "Bold", width: 2.5 },
          { label: "Heavy", width: 4 },
        ].map((entry) => ({
          label: entry.label,
          icon: ticked(link.strokeWidth === entry.width),
          run: () => restyleLinks({ strokeWidth: entry.width }),
        })),
      ],
    },
    colourEntry(),
    { label: "Reverse direction", icon: iconSvg("lucide:arrow-left-right", 15), run: () => reverseLinks() },
    { separator: true },
    { label: "Cut", shortcut: `${mod} X`, run: () => cutSelection() },
    { label: "Copy", shortcut: `${mod} C`, run: () => copySelection() },
  ] });
}

/** On the empty canvas, at drawing point `at`. */
function canvasMenu(at: { x: number; y: number }): MenuEntry[] {
  const d = diagram();
  if (!d) return [];
  // What is added is named on the spot, like the placing tools do;
  // a rack and a legend are filled in from the inspector instead.
  const place = (item: PaletteItem) => () => {
    const id = addPaletteItem(item, at);
    const named = item.kind !== "tool" || (item.tool !== "rack" && item.tool !== "legend");
    if (id && named) startEditing(id);
  };
  return [
    { label: "Paste here", shortcut: `${mod} V`, icon: iconSvg("lucide:clipboard", 15), disabled: !clipboardHasContent(), run: () => pasteClipboard(at) },
    {
      label: "Add shape",
      icon: iconSvg("lucide:circle-plus", 15),
      submenu: () => [
        ...shapeChoices((shape) => place({ kind: "shape", shape })()),
        { separator: true },
        { label: "Text", icon: iconSvg("lucide:text-cursor-input", 15), run: place({ kind: "tool", tool: "text" }) },
        { label: "Zone", icon: iconSvg("lucide:scan", 15), run: place({ kind: "tool", tool: "zone" }) },
        { label: "Entity (table)", icon: iconSvg("lucide:table-2", 15), run: place({ kind: "tool", tool: "entity" }) },
        { label: "Rack", icon: iconSvg("lucide:server", 15), run: place({ kind: "tool", tool: "rack" }) },
        { label: "Legend", icon: iconSvg("lucide:list", 15), run: place({ kind: "tool", tool: "legend" }) },
      ],
    },
    { label: "Select all", shortcut: `${mod} A`, disabled: !d.elements.length, run: () => selectAll() },
    { separator: true },
    { label: "Fit to screen", shortcut: `${mod} 1`, icon: iconSvg("lucide:maximize", 15), run: zoomToFit },
    {
      label: "Zoom",
      icon: iconSvg("lucide:zoom-in", 15),
      submenu: () => [
        { label: "Zoom in", shortcut: `${mod} +`, run: () => zoomBy(1.1) },
        { label: "Zoom out", shortcut: `${mod} −`, run: () => zoomBy(1 / 1.1) },
        { label: "Actual size", shortcut: `${mod} 0`, run: () => setZoom(1) },
        { label: "Fit to screen", shortcut: `${mod} 1`, run: zoomToFit },
      ],
    },
    {
      label: "Show grid",
      shortcut: "G",
      icon: ticked(d.canvas.showGrid),
      run: () => change((drawing) => (drawing.canvas.showGrid = !drawing.canvas.showGrid)),
    },
    {
      label: "Snap to grid",
      icon: ticked(d.canvas.snap),
      run: () => change((drawing) => (drawing.canvas.snap = !drawing.canvas.snap)),
    },
    {
      label: "Auto layout",
      icon: iconSvg("lucide:network", 15),
      submenu: () => [
        ...LAYOUTS.map((entry) => ({ label: entry.label, hint: entry.hint, run: () => layout(entry.id) })),
        { separator: true },
        { label: "Shrink canvas to the drawing", run: fitNow },
      ],
    },
    {
      label: "Export",
      icon: iconSvg("lucide:download", 15),
      submenu: () => [
        { label: "Save as SVG…", run: () => void exportPicture("svg") },
        { label: "Save as PNG…", run: () => void exportPicture("png") },
        { label: "Copy SVG markup", run: () => void copySvg() },
      ],
    },
  ];
}

/** On a palette item. */
function paletteMenu(item: PaletteItem): MenuEntry[] {
  const nodes = selected().filter((element) => element.kind === "node");
  return [
    { label: `Add ${itemLabel(item).toLowerCase()} to canvas`, icon: iconSvg("lucide:circle-plus", 15), run: () => addAtViewCentre(item) },
    ...(item.kind === "shape" && nodes.length
      ? [{ label: `Make the selection ${SHAPE_LABEL[item.shape].toLowerCase()}`, run: () => setShapeSelected(item.shape) }]
      : []),
  ];
}

/* ------------------------------------------------------------------ *
 * Opening them
 * ------------------------------------------------------------------ */

/** The menu for whatever is selected now, at a window point. */
function selectionMenu(x: number, y: number, at: { x: number; y: number } | null): void {
  const picked = selected();
  if (!picked.length) {
    menuAt(x, y, canvasMenu(at ?? viewCentre()));
    return;
  }
  const link = picked.length && picked.every((element) => element.kind === "link") ? (picked[0] as LinkElement) : null;
  menuAt(x, y, link ? linkMenu(link) : shapeMenu(at));
}

function onCanvasMenu(event: MouseEvent): void {
  if (!diagram()) return;
  event.preventDefault();
  const at = canvasPointAt(event.clientX, event.clientY);
  const hit = elementOfEvent(event);
  if (!hit) {
    if (state.dia.selection.size) {
      state.dia.selection.clear();
      paint("canvas", "inspector");
    }
  } else if (!state.dia.selection.has(hit.id)) {
    selectOnly(hit.id);
  }
  selectionMenu(event.clientX, event.clientY, at);
}

function onPaletteMenu(event: MouseEvent): void {
  const item = paletteItemAt(event.target as Element);
  if (!item) return;
  event.preventDefault();
  menuAt(event.clientX, event.clientY, paletteMenu(item));
}

/**
 * The ContextMenu key and Shift F10: the selection's menu, opened at
 * the middle of the selection (or of the view, with nothing selected).
 */
function onKey(event: KeyboardEvent): void {
  if (!studioOpen() || !diagram()) return;
  const wanted = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
  if (!wanted) return;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
  if (document.querySelector("#modal-root .backdrop")) return;
  event.preventDefault();
  event.stopPropagation();
  const d = diagram()!;
  const picked = selected();
  let middle = viewCentre();
  if (picked.length === 1 && picked[0]!.kind === "link") {
    const points = linkGeometry(picked[0]!, d).points;
    middle = points[Math.floor(points.length / 2)] ?? middle;
  } else {
    const box = boundsOfSelection();
    if (box) middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
  const spot = clientPointOf(middle);
  selectionMenu(spot.x, spot.y, pasteAnchor() ?? middle);
}

/** Call once with the studio's root (`#studio`). */
export function mountStudioMenus(root: HTMLElement): void {
  root.querySelector("#canvas")?.addEventListener("contextmenu", (event) => onCanvasMenu(event as MouseEvent));
  root.querySelector("#palette")?.addEventListener("contextmenu", (event) => onPaletteMenu(event as MouseEvent));
  window.addEventListener("keydown", onKey, true);
}

/* ------------------------------------------------------------------ *
 * What the entries open
 * ------------------------------------------------------------------ */

/** A small dialog for a connector's label: links have no in-place editor. */
function editLinkLabel(link: LinkElement): void {
  const input = h("input", { type: "text", value: link.label, "aria-label": "Label", placeholder: "No label" }) as HTMLInputElement;
  modal("Connector label", (close) => {
    const save = () => {
      close();
      if (input.value !== link.label) restyleLinks({ label: input.value });
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        save();
      }
    });
    requestAnimationFrame(() => input.select());
    return [
      h("div.modal__body", {}, input),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: "Save", onClick: save }),
      ),
    ];
  });
}

/** The drawing as a standalone SVG, as the file would have it (raster icons loaded first). */
async function drawingSvg(): Promise<string | null> {
  const d = diagram();
  if (!d) return null;
  await rasterArtFor(d);
  return renderDiagram(d);
}

function drawingName(): string {
  const site = state.dia.blockId ? findBlock(state.doc, state.dia.blockId) : null;
  const caption = site?.block.kind === "diagram" ? site.block.caption : "";
  return (caption || "diagram").replace(/[\\/:*?"<>|]+/g, "-").trim() || "diagram";
}

async function exportPicture(format: "svg" | "png"): Promise<void> {
  const svg = await drawingSvg();
  if (!svg) return;
  const data = format === "svg" ? svg : await svgToPng(svg, 2);
  if (!data) {
    toast("The picture could not be drawn.", "error");
    return;
  }
  const result = await writeNew((how) => rpc.exportImage({ data, format, filename: `${drawingName()}.${format}`, ...how }));
  toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
}

async function copySvg(): Promise<void> {
  const svg = await drawingSvg();
  if (!svg) return;
  try {
    await navigator.clipboard.writeText(svg);
    toast("SVG copied", "ok");
  } catch {
    toast("The clipboard is not available here; use Save as SVG instead.", "error");
  }
}
