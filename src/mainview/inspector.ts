import {
  LINK_PRESETS,
  PALETTE,
  dashArray,
  hue,
  isBox,
  legendHeight,
  linkGeometry,
  makeField,
  newId,
  rectOf,
} from "../shared/diagram";
import { ICONS, iconSvg } from "../shared/icons";
import { LAYOUTS } from "../shared/layout";
import { renumberPorts, swapEnds } from "../shared/network";
import {
  ARROWS,
  ARROW_LABEL,
  DASH_LABEL,
  FIELD_KEYS,
  FIELD_KEY_LABEL,
  LINK_DASHES,
  NODE_SHAPES,
  PORTS,
  ROUTERS,
  SHAPE_LABEL,
  ZONE_STYLES,
  type Align,
  type Arrow,
  type Diagram,
  type DiagramElement,
  type DiagramTextElement,
  type EntityElement,
  type FieldKey,
  type LegendElement,
  type LegendEntry,
  type LinkDash,
  type LinkElement,
  type NodeElement,
  type Port,
  type Router,
  type ZoneElement,
  type ZoneStyle,
} from "../shared/types";
import { fitToContent, zoomToFit } from "./canvas";
import { cablePanels, cablesUsedPanel, devicePanels, securityZonePanel } from "./networkpanels";
import { rackPanels } from "./rackpanels";
import {
  change,
  deleteSelected,
  diagram,
  duplicateSelected,
  fitNow,
  groupSelected,
  layout,
  refitEntity,
  reorder,
  selected,
  selectionHasGroup,
  ungroupSelected,
} from "./diagramops";
import { clear, field, h, panel, select } from "./dom";
import { begin, commit, live, paint, state } from "./state";

/**
 * The studio's right panel: everything about what is selected.
 *
 * The sections run in the order you reach for them — what the element
 * says first, then how it is drawn, then where it sits, and the
 * whole-diagram actions last, since they are not about the selection at
 * all. Every section folds away and remembers that it is folded.
 */

let host: HTMLElement;

export function mountInspector(element: HTMLElement): void {
  host = element;
}

export function paintInspector(): void {
  if (!host) return;
  const focusedId = document.activeElement?.id ?? null;
  const caret =
    document.activeElement instanceof HTMLTextAreaElement ||
    document.activeElement instanceof HTMLInputElement
      ? document.activeElement.selectionStart
      : null;

  clear(host);
  if (!diagram()) return;

  const picked = selected();
  if (picked.length === 0) host.appendChild(canvasSection());
  else if (picked.length === 1) host.appendChild(elementSection(picked[0]!));
  else host.appendChild(multiSection(picked));

  if (focusedId) {
    const again = document.getElementById(focusedId);
    if (again instanceof HTMLTextAreaElement || again instanceof HTMLInputElement) {
      again.focus();
      if (caret !== null) again.setSelectionRange(caret, caret);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Controls
 * ------------------------------------------------------------------ */

export function liveText(
  id: string,
  value: string,
  apply: (value: string) => void,
  rows = 2,
): HTMLTextAreaElement {
  const area = h("textarea", { id, rows: String(rows) }) as HTMLTextAreaElement;
  area.value = value;
  area.addEventListener("focus", () => begin());
  area.addEventListener("input", () => {
    apply(area.value);
    state.dirty = true;
    paint("canvas");
  });
  area.addEventListener("blur", () => commit("chrome", "doc"));
  return area;
}

export function liveInput(
  id: string,
  value: string,
  apply: (value: string) => void,
  type = "text",
): HTMLInputElement {
  const input = h("input", { id, type, value }) as HTMLInputElement;
  input.addEventListener("focus", () => begin());
  input.addEventListener("input", () => {
    apply(input.value);
    state.dirty = true;
    paint("canvas");
  });
  input.addEventListener("blur", () => commit("chrome", "doc"));
  return input;
}

/** A plain number box, for the coordinates a slider would be clumsy at. */
function numberField(
  id: string,
  label: string,
  value: number,
  apply: (value: number) => void,
): HTMLElement {
  const input = h("input", { id, type: "number", value: String(Math.round(value)) }) as HTMLInputElement;
  input.addEventListener("focus", () => begin());
  input.addEventListener("input", () => {
    const parsed = Number(input.value);
    if (!Number.isFinite(parsed)) return;
    apply(parsed);
    state.dirty = true;
    paint("canvas");
  });
  input.addEventListener("blur", () => commit("chrome", "doc"));
  return field(label, input);
}

export function slider(
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  apply: (value: number) => void,
): HTMLElement {
  const input = h("input.slider", {
    type: "range",
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
  }) as HTMLInputElement;
  const readout = h("span.slider__value", { text: String(value) });
  input.addEventListener("pointerdown", () => begin());
  input.addEventListener("input", () => {
    const next = Number(input.value);
    readout.textContent = String(next);
    live(() => apply(next));
  });
  input.addEventListener("change", () => commit("canvas", "chrome", "doc"));
  return h("div.field.field--slider", {}, h("label", { text: label }), input, readout);
}

export function toggle(label: string, on: boolean, apply: (on: boolean) => void): HTMLElement {
  return h("button.toggle", {
    class: on ? "toggle--on" : "",
    text: label,
    onClick: () => change(() => apply(!on)),
  });
}

export function buttonRow(...buttons: (HTMLElement | null)[]): HTMLElement {
  return h("div.row", {}, ...buttons.filter(Boolean).map((button) => button!));
}

export function choice<T extends string>(
  label: string,
  options: T[],
  current: T,
  apply: (value: T) => void,
  labels?: Record<string, string>,
): HTMLElement {
  return field(
    label,
    h(
      "div.segmented",
      {},
      ...options.map((option) =>
        h("button.segment", {
          class: option === current ? "segment--on" : "",
          text: labels?.[option] ?? option,
          onClick: () => change(() => apply(option)),
        }),
      ),
    ),
  );
}

/** The palette as swatches: one click sets a whole colour scheme. */
function swatches(current: string, apply: (hue: (typeof PALETTE)[number]) => void): HTMLElement {
  return h(
    "div.swatches",
    {},
    ...PALETTE.map((entry) =>
      h("button.swatch", {
        class: current === entry.ink || current === entry.wash ? "swatch--on" : "",
        title: entry.label,
        style: {
          background: entry.wash === "transparent" ? "#ffffff" : entry.wash,
          borderColor: entry.ink,
        },
        onClick: () => change(() => apply(entry)),
      }),
    ),
  );
}

export function colorField(label: string, value: string, apply: (value: string) => void): HTMLElement {
  const input = h("input.color", {
    type: "color",
    value: normaliseColor(value),
  }) as HTMLInputElement;
  input.addEventListener("input", () => live(() => apply(input.value)));
  input.addEventListener("change", () => commit("canvas", "doc"));
  return field(label, input);
}

function normaliseColor(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#4f46e5";
}

/* ------------------------------------------------------------------ *
 * Arranging — last in every stack, because it is about the diagram
 * rather than about what is selected.
 * ------------------------------------------------------------------ */

function arrangePanel(): HTMLElement {
  const scope = state.dia.selection.size > 1 ? "the selection" : "the diagram";
  return panel(
    "arrange",
    "Arrange the diagram",
    h(
      "div.layouts",
      {},
      ...LAYOUTS.map((entry) =>
        h("button.btn.btn--tiny", {
          text: entry.label,
          title: `${entry.hint} — applies to ${scope}`,
          onClick: () => layout(entry.id),
        }),
      ),
    ),
    buttonRow(
      h("button.btn.btn--quiet", {
        text: "Fit canvas",
        title: "Shrink the canvas to the drawing",
        onClick: fitNow,
      }),
      h("button.btn.btn--quiet", { text: "Zoom to fit", onClick: zoomToFit }),
    ),
    h("p.hint", { text: `Layout applies to ${scope}.` }),
  );
}

/* ------------------------------------------------------------------ *
 * The canvas itself
 * ------------------------------------------------------------------ */

function canvasSection(): HTMLElement {
  const d = diagram()!;
  const canvas = d.canvas;
  const counts = d.elements.reduce<Record<string, number>>((total, element) => {
    total[element.kind] = (total[element.kind] ?? 0) + 1;
    return total;
  }, {});

  return h(
    "div.inspector__body",
    {},
    panel(
      "canvas-size",
      "Canvas",
      h(
        "div.pair",
        {},
        field(
          "Width",
          liveInput(
            "canvas-w",
            String(canvas.width),
            (value) => {
              canvas.width = Math.max(200, Number(value) || canvas.width);
            },
            "number",
          ),
        ),
        field(
          "Height",
          liveInput(
            "canvas-h",
            String(canvas.height),
            (value) => {
              canvas.height = Math.max(160, Number(value) || canvas.height);
            },
            "number",
          ),
        ),
      ),
      colorField("Background", canvas.background, (value) => {
        canvas.background = value;
      }),
      buttonRow(
        toggle("Auto height", canvas.autoFit, (on) => {
          canvas.autoFit = on;
        }),
      ),
      h("p.hint", {
        text: "Auto height keeps the canvas — and the block in the document — the size of the drawing.",
      }),
    ),
    panel(
      "canvas-grid",
      "Grid and snapping",
      slider("Grid", canvas.grid, 4, 40, 1, (value) => {
        canvas.grid = value;
      }),
      buttonRow(
        toggle("Show grid", canvas.showGrid, (on) => {
          canvas.showGrid = on;
        }),
        toggle("Snap", canvas.snap, (on) => {
          canvas.snap = on;
        }),
      ),
      h("p.hint", {
        text: "Dragging also snaps to the edges and centres of everything else. Hold Alt to ignore both.",
      }),
    ),
    cablesUsedPanel(d),
    arrangePanel(),
    panel(
      "canvas-contents",
      "Contents",
      h(
        "ul.stats",
        {},
        ...["node", "entity", "text", "zone", "link"].map((kind) =>
          h("li", {}, h("span", { text: `${kind}s` }), h("strong", { text: String(counts[kind] ?? 0) })),
        ),
      ),
      h("p.hint", {
        text: "Double-click an element to edit its heading, shift double-click for its body text.",
      }),
    ),
  );
}

/* ------------------------------------------------------------------ *
 * One element
 * ------------------------------------------------------------------ */

function elementSection(element: DiagramElement): HTMLElement {
  const body = h("div.inspector__body", {});
  if (element.kind === "node") {
    devicePanels(element).forEach((p) => body.appendChild(p));
    nodePanels(element).forEach((p) => body.appendChild(p));
  }
  else if (element.kind === "text") textPanels(element).forEach((p) => body.appendChild(p));
  else if (element.kind === "zone") {
    zonePanels(element).forEach((p) => body.appendChild(p));
    body.appendChild(securityZonePanel(element));
  }
  else if (element.kind === "legend") legendPanels(element).forEach((p) => body.appendChild(p));
  else if (element.kind === "entity") entityPanels(element).forEach((p) => body.appendChild(p));
  else if (element.kind === "rack") rackPanels(element).forEach((p) => body.appendChild(p));
  else {
    const [type, ...rest] = linkPanels(element);
    body.appendChild(type!);
    cablePanels(element).forEach((p) => body.appendChild(p));
    rest.forEach((p) => body.appendChild(p));
  }
  body.appendChild(placementPanel(element));
  body.appendChild(arrangePanel());
  return body;
}

function nodePanels(node: NodeElement): HTMLElement[] {
  const iconInk = node.iconColor ?? node.stroke;
  const render = node.icon ? ICONS[node.icon]?.render : undefined;
  // A picture, or an icon in its own colours, is recoloured through a
  // filter; its colour lives in the device panel rather than here.
  const painted = render === "raster" || render === "color";
  return [
    panel(
      "node-text",
      "Text",
      field(
        "Heading",
        liveText("node-label", node.label, (value) => {
          node.label = value;
        }),
      ),
      field(
        "Body",
        liveText(
          "node-text",
          node.text,
          (value) => {
            node.text = value;
          },
          4,
        ),
      ),
      choice<Align>("Align", ["left", "center", "right"], node.align, (value) => {
        node.align = value;
      }),
      slider("Size", node.fontSize, 9, 40, 1, (value) => {
        node.fontSize = value;
      }),
      colorField("Colour", node.textColor, (value) => {
        node.textColor = value;
      }),
    ),
    panel(
      "node-shape",
      "Shape",
      field(
        "Outline",
        select(
          NODE_SHAPES.map((shape) => ({ value: shape, label: SHAPE_LABEL[shape] })),
          node.shape,
          (value) => change(() => (node.shape = value as NodeElement["shape"])),
        ),
      ),
      slider("Corner", node.radius, 0, 40, 1, (value) => {
        node.radius = value;
      }),
      buttonRow(
        h("button.btn.btn--quiet", {
          text: "Fit height to text",
          onClick: () => change(() => fitToContent(node)),
        }),
      ),
    ),
    panel(
      "node-icon",
      "Icon",
      node.icon && ICONS[node.icon]
        ? h(
            "div.icon-current",
            {},
            h("span.icon-current__art", { html: iconSvg(node.icon, 22, iconInk) }),
            h("span", { text: ICONS[node.icon]!.name }),
            h("button.btn.btn--quiet", {
              text: "Remove",
              onClick: () => change(() => (node.icon = null)),
            }),
          )
        : h("p.hint", { text: "Pick one from the icon library on the left." }),
      node.icon
        ? choice<NodeElement["iconPlacement"]>(
            "Placement",
            ["top", "left", "background", "only"],
            node.iconPlacement,
            (value) => {
              node.iconPlacement = value;
            },
          )
        : null,
      node.icon
        ? slider("Size", node.iconSize, 14, 96, 1, (value) => {
            node.iconSize = value;
          })
        : null,
      node.icon && !painted
        ? colorField("Colour", iconInk, (value) => {
            node.iconColor = value;
          })
        : null,
      node.icon && !painted && node.iconColor !== null
        ? buttonRow(
            h("button.btn.btn--quiet", {
              text: "Follow the line colour",
              title: "Let the icon take the node's own colour again",
              onClick: () => change(() => (node.iconColor = null)),
            }),
          )
        : null,
      node.icon && !painted && node.iconColor === null
        ? h("p.hint", { text: "The icon follows the node's line colour until you set one here." })
        : null,
      node.icon && painted
        ? h("p.hint", {
            text:
              ICONS[node.icon]?.render === "raster"
                ? "This icon is a picture. Recolour it under Icon colour, above."
                : "This icon carries its own colours. Recolour it under Icon colour, above.",
          })
        : null,
    ),
    panel(
      "node-style",
      "Style",
      swatches(node.fill, (entry) => {
        node.fill = entry.wash;
        node.stroke = entry.ink;
      }),
      h(
        "div.pair",
        {},
        colorField("Fill", node.fill, (value) => {
          node.fill = value;
        }),
        colorField("Line", node.stroke, (value) => {
          node.stroke = value;
        }),
      ),
      slider("Line width", node.strokeWidth, 0, 6, 0.5, (value) => {
        node.strokeWidth = value;
      }),
      buttonRow(
        toggle("Dashed", node.dashed, (on) => {
          node.dashed = on;
        }),
        toggle("Shadow", node.shadow, (on) => {
          node.shadow = on;
        }),
      ),
    ),
  ];
}

function textPanels(element: DiagramTextElement): HTMLElement[] {
  return [
    panel(
      "text-content",
      "Caption",
      field(
        "Content",
        liveText(
          "text-body",
          element.text,
          (value) => {
            element.text = value;
          },
          6,
        ),
      ),
    ),
    panel(
      "text-style",
      "Type",
      choice<Align>("Align", ["left", "center", "right"], element.align, (value) => {
        element.align = value;
      }),
      slider("Size", element.fontSize, 9, 64, 1, (value) => {
        element.fontSize = value;
      }),
      slider("Line height", element.lineHeight, 1, 2.4, 0.05, (value) => {
        element.lineHeight = value;
      }),
      colorField("Colour", element.color, (value) => {
        element.color = value;
      }),
      buttonRow(
        toggle("Bold", element.bold, (on) => {
          element.bold = on;
        }),
        toggle("Italic", element.italic, (on) => {
          element.italic = on;
        }),
      ),
    ),
  ];
}

function zonePanels(zone: ZoneElement): HTMLElement[] {
  return [
    panel(
      "zone-label",
      "Zone",
      field(
        "Label",
        liveText(
          "zone-label",
          zone.label,
          (value) => {
            zone.label = value;
          },
          1,
        ),
      ),
      slider("Label size", zone.fontSize, 9, 28, 1, (value) => {
        zone.fontSize = value;
      }),
      colorField("Label colour", zone.labelColor, (value) => {
        zone.labelColor = value;
      }),
    ),
    panel(
      "zone-style",
      "Style",
      swatches(zone.fill, (entry) => {
        zone.fill = entry.ink;
        zone.stroke = entry.ink;
        zone.labelColor = entry.ink;
      }),
      h(
        "div.pair",
        {},
        colorField("Wash", zone.fill, (value) => {
          zone.fill = value;
        }),
        colorField("Border", zone.stroke, (value) => {
          zone.stroke = value;
        }),
      ),
      slider("Wash strength", zone.opacity, 0, 0.5, 0.01, (value) => {
        zone.opacity = value;
      }),
      slider("Corner", zone.radius, 0, 40, 1, (value) => {
        zone.radius = value;
      }),
      choice<ZoneStyle>("Label", ZONE_STYLES, zone.style, (value) => {
        zone.style = value;
      }),
      buttonRow(
        toggle("Dashed", zone.dashed, (on) => {
          zone.dashed = on;
        }),
      ),
      h("p.hint", {
        text: "A title bar puts the label on a solid band, so nothing inside has to dodge it.",
      }),
    ),
  ];
}

/* ------------------------------- legend ------------------------------ */

function legendPanels(legend: LegendElement): HTMLElement[] {
  const rows = legend.entries.map((entry, index) =>
    h(
      "div.legend-row",
      {},
      h("span.legend-row__sample", {
        html: sampleSvg(entry.stroke, entry.strokeWidth, entry.dash, entry.router),
      }),
      liveText(
        `legend-${entry.id}`,
        entry.label,
        (value) => {
          entry.label = value;
        },
        1,
      ),
      h("button.btn.btn--tiny", {
        text: "\u00d7",
        title: "Remove",
        onClick: () =>
          change(() => {
            legend.entries.splice(index, 1);
            legend.h = legendHeight(legend.entries.length);
          }),
      }),
    ),
  );

  return [
    panel(
      "legend-lines",
      "Legend",
      field(
        "Title",
        liveText(
          "legend-title",
          legend.title,
          (value) => {
            legend.title = value;
          },
          1,
        ),
      ),
      ...rows,
      buttonRow(
        h("button.btn.btn--quiet", {
          text: "Take the lines from the drawing",
          title: "One entry per link style actually used",
          onClick: () =>
            change(() => {
              const d = diagram();
              if (!d) return;
              legend.entries = linesInUse(d);
              legend.h = legendHeight(legend.entries.length);
            }),
        }),
      ),
      h("p.hint", {
        text: "Each line is drawn exactly as the links it stands for.",
      }),
    ),
    panel(
      "legend-style",
      "Box",
      h(
        "div.pair",
        {},
        colorField("Fill", legend.fill, (value) => {
          legend.fill = value;
        }),
        colorField("Border", legend.stroke, (value) => {
          legend.stroke = value;
        }),
      ),
      colorField("Text", legend.textColor, (value) => {
        legend.textColor = value;
      }),
      slider("Text size", legend.fontSize, 9, 22, 1, (value) => {
        legend.fontSize = value;
        legend.h = legendHeight(legend.entries.length);
      }),
    ),
  ];
}

/** A little drawing of one line, for the legend rows in the panel. */
function sampleSvg(stroke: string, width: number, dash: LinkDash, router: Router): string {
  const pattern = dashArray(dash, width);
  const d =
    router === "zigzag"
      ? "M 2 8 L 12 8 L 16 4 L 24 12 L 28 8 L 38 8"
      : "M 2 8 L 38 8";
  return (
    `<svg width="40" height="16" viewBox="0 0 40 16">` +
    `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" ` +
    `stroke-linecap="round" stroke-linejoin="round"` +
    (pattern ? ` stroke-dasharray="${pattern}"` : "") +
    ` /></svg>`
  );
}

/**
 * The distinct line styles a diagram actually uses, named after the
 * preset they match where there is one.
 */
function linesInUse(diagram: Diagram): LegendEntry[] {
  const seen = new Map<string, LegendEntry>();
  for (const element of diagram.elements) {
    if (element.kind !== "link") continue;
    const key = `${element.stroke}|${element.strokeWidth}|${element.dash}|${element.router}`;
    if (seen.has(key)) continue;
    const preset = presetOf(element);
    seen.set(key, {
      id: newId("le"),
      label: LINK_PRESETS.find((entry) => entry.id === preset)?.label ?? "",
      stroke: element.stroke,
      strokeWidth: element.strokeWidth,
      dash: element.dash,
      router: element.router,
    });
  }
  return [...seen.values()];
}

/** Which preset, if any, the link currently matches. */
function presetOf(link: LinkElement): string | null {
  const found = LINK_PRESETS.find((preset) =>
    Object.entries(preset.apply).every(
      ([key, value]) => link[key as keyof LinkElement] === value,
    ),
  );
  return found?.id ?? null;
}

function linkPanels(link: LinkElement): HTMLElement[] {
  const portOptions = PORTS.map((port) => ({ value: port, label: port }));
  const current = presetOf(link);
  const floating = !link.from.nodeId && !link.to.nodeId;

  /**
   * Where one end lands. An end dropped near an edge carries an exact
   * anchor, which outranks the side; the readout says so, and clearing
   * it hands the choice back to the router.
   */
  const endWhere = (end: "from" | "to"): HTMLElement => {
    const endpoint = end === "from" ? link.from : link.to;
    const d = diagram();
    const target = endpoint.nodeId
      ? d?.elements.find((element) => element.id === endpoint.nodeId)
      : undefined;
    const label = end === "from" ? "From" : "To";

    if (endpoint.field && target?.kind === "entity") {
      const named = target.fields.find((entry) => entry.id === endpoint.field);
      return field(
        `${label} field`,
        select(
          [
            { value: "", label: "The whole box" },
            ...target.fields.map((entry) => ({ value: entry.id, label: entry.name || "field" })),
          ],
          named?.id ?? "",
          (value) => change(() => (endpoint.field = value || null)),
        ),
      );
    }

    if (endpoint.anchor) {
      const anchor = endpoint.anchor;
      return h(
        "div.field",
        {},
        h("label", { text: `${label} spot` }),
        h("p.hint", {
          text: `Pinned at ${Math.round(anchor.x * 100)}%, ${Math.round(anchor.y * 100)}% of the box.`,
        }),
        h("button.btn.btn--quiet", {
          text: "Back to the nearest side",
          onClick: () => change(() => (endpoint.anchor = null)),
        }),
      );
    }

    return field(
      `${label} side`,
      select(portOptions, endpoint.port, (value) =>
        change(() => {
          endpoint.port = value as Port;
          endpoint.anchor = null;
        }),
      ),
    );
  };

  /** Turns an attached end loose where it currently sits. */
  const detach = (end: "from" | "to") => () => {
    const d = diagram();
    if (!d) return;
    const box = rectOf(link, d);
    const at =
      end === "from" ? { x: box.x, y: box.y } : { x: box.x + box.w, y: box.y + box.h };
    change(() => {
      const endpoint = end === "from" ? link.from : link.to;
      endpoint.nodeId = null;
      endpoint.port = "auto";
      endpoint.anchor = null;
      endpoint.field = null;
      endpoint.x = Math.round(at.x);
      endpoint.y = Math.round(at.y);
    });
  };

  return [
    panel(
      "link-type",
      "Link type",
      h(
        "div.presets",
        {},
        // The cables have a panel of their own, which names ports too.
        ...LINK_PRESETS.filter((preset) => !preset.apply.cable).map((preset) =>
          h("button.preset", {
            class: current === preset.id ? "preset--on" : "",
            title: preset.hint,
            text: preset.label,
            onClick: () => change(() => Object.assign(link, { cable: null }, preset.apply)),
          }),
        ),
      ),
      h("p.hint", { text: "A starting point. Everything below stays yours to change." }),
    ),
    panel(
      "link-label",
      "Label",
      field(
        "Text",
        liveText(
          "link-label",
          link.label,
          (value) => {
            link.label = value;
          },
          1,
        ),
      ),
      slider("Size", link.fontSize, 8, 24, 1, (value) => {
        link.fontSize = value;
      }),
    ),
    panel(
      "link-line",
      "Line",
      colorField("Colour", link.stroke, (value) => {
        link.stroke = value;
      }),
      slider("Thickness", link.strokeWidth, 0.5, 8, 0.5, (value) => {
        link.strokeWidth = value;
      }),
      field(
        "Pattern",
        select(
          LINK_DASHES.map((dash) => ({ value: dash, label: DASH_LABEL[dash] })),
          link.dash,
          (value) => change(() => (link.dash = value as LinkDash)),
        ),
      ),
      choice<Router>("Route", ROUTERS, link.router, (value) => {
        link.router = value;
      }),
    ),
    panel(
      "link-ends",
      "Ends",
      h(
        "div.pair",
        {},
        field(
          "Start",
          select(
            ARROWS.map((arrow) => ({ value: arrow, label: ARROW_LABEL[arrow] })),
            link.arrowStart,
            (value) => change(() => (link.arrowStart = value as Arrow)),
          ),
        ),
        field(
          "End",
          select(
            ARROWS.map((arrow) => ({ value: arrow, label: ARROW_LABEL[arrow] })),
            link.arrowEnd,
            (value) => change(() => (link.arrowEnd = value as Arrow)),
          ),
        ),
      ),
      h("div.pair", {}, endWhere("from"), endWhere("to")),
      buttonRow(
        link.from.nodeId
          ? h("button.btn.btn--quiet", {
              text: "Free the start",
              title: "Leave this end pinned to the page instead of a node",
              onClick: detach("from"),
            })
          : null,
        link.to.nodeId
          ? h("button.btn.btn--quiet", {
              text: "Free the end",
              title: "Leave this end pinned to the page instead of a node",
              onClick: detach("to"),
            })
          : null,
        h("button.btn.btn--quiet", {
          text: "Swap ends",
          onClick: () => change(() => swapEnds(link)),
        }),
      ),
      h("p.hint", {
        text: floating
          ? "This line floats free at both ends. Drag it to move it, or drag an end onto a node to tie it down."
          : "Drag an end off its node to pin it to the page instead.",
      }),
    ),
    midpointPanel(link),
  ];
}

/**
 * The points the line is dragged through. They are normally handled on
 * the canvas — drag a hollow dot on a leg to add one, drag a solid one
 * to move it, alt-click to take it out — so this panel is for the times
 * a number is easier than a drag.
 */
function midpointPanel(link: LinkElement): HTMLElement {
  const rows = link.points.map((point, index) =>
    h(
      "div.pair",
      {},
      numberField(`mid-${index}-x`, "X", point.x, (value) => {
        point.x = value;
      }),
      numberField(`mid-${index}-y`, "Y", point.y, (value) => {
        point.y = value;
      }),
      h("button.btn.btn--quiet", {
        text: "Remove",
        onClick: () => change(() => link.points.splice(index, 1)),
      }),
    ),
  );

  return panel(
    "link-midpoints",
    `Midpoints${link.points.length ? ` (${link.points.length})` : ""}`,
    ...rows,
    buttonRow(
      h("button.btn.btn--quiet", {
        text: "Add one in the middle",
        onClick: () =>
          change((d) => {
            const geometry = linkGeometry(link, d);
            link.points.push({
              x: Math.round(geometry.mid.x),
              y: Math.round(geometry.mid.y),
            });
          }),
      }),
      link.points.length
        ? h("button.btn.btn--quiet", {
            text: "Straighten",
            title: "Drop every midpoint",
            onClick: () => change(() => (link.points.length = 0)),
          })
        : null,
    ),
    h("p.hint", {
      text: "On the canvas: drag a hollow dot on the line to add one, drag a solid one to move it, alt-click it to take it out.",
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Entities
 * ------------------------------------------------------------------ */

function entityPanels(entity: EntityElement): HTMLElement[] {
  const rows = entity.fields.map((entry, index) =>
    h(
      "div.erd__row",
      {},
      h(
        "div.pair",
        {},
        field(
          "Field",
          liveInput(`field-${entry.id}-name`, entry.name, (value) => {
            entry.name = value;
          }),
        ),
        field(
          "Type",
          liveInput(`field-${entry.id}-type`, entry.type, (value) => {
            entry.type = value;
          }),
        ),
      ),
      h(
        "div.pair",
        {},
        field(
          "Key",
          select(
            FIELD_KEYS.map((key) => ({ value: key, label: FIELD_KEY_LABEL[key] })),
            entry.key,
            (value) => change(() => (entry.key = value as FieldKey)),
          ),
        ),
        toggle("Required", entry.required, (on) => {
          entry.required = on;
        }),
      ),
      buttonRow(
        h("button.btn.btn--quiet", {
          text: "Up",
          disabled: index === 0,
          onClick: () =>
            change(() => {
              const [moved] = entity.fields.splice(index, 1);
              entity.fields.splice(index - 1, 0, moved!);
            }),
        }),
        h("button.btn.btn--quiet", {
          text: "Down",
          disabled: index === entity.fields.length - 1,
          onClick: () =>
            change(() => {
              const [moved] = entity.fields.splice(index, 1);
              entity.fields.splice(index + 1, 0, moved!);
            }),
        }),
        h("button.btn.btn--danger", {
          text: "Delete",
          disabled: entity.fields.length < 2,
          onClick: () =>
            change((d) => {
              const [gone] = entity.fields.splice(index, 1);
              // Any link that pointed at this row falls back to the box.
              for (const element of d.elements) {
                if (element.kind !== "link") continue;
                for (const end of [element.from, element.to]) {
                  if (end.field === gone!.id) end.field = null;
                }
              }
              refitEntity(entity);
            }),
        }),
      ),
    ),
  );

  return [
    panel(
      "entity-name",
      "Entity",
      field(
        "Name",
        liveInput("entity-name", entity.name, (value) => {
          entity.name = value;
        }),
      ),
      field(
        "Note",
        liveInput("entity-note", entity.note, (value) => {
          entity.note = value;
        }),
      ),
      h("p.hint", { text: "The note prints under the name, for the table it maps to." }),
    ),
    panel("entity-fields", `Fields (${entity.fields.length})`, ...rows,
      buttonRow(
        h("button.btn.btn--primary", {
          text: "Add a field",
          onClick: () =>
            change(() => {
              entity.fields.push(makeField({ name: "field" }));
              refitEntity(entity);
            }),
        }),
        h("button.btn.btn--quiet", {
          text: "Fit the box",
          title: "Resize to the widest row",
          onClick: () => change(() => refitEntity(entity)),
        }),
      ),
      h("p.hint", {
        text: "Drop a link on a row to tie it to that field. PK rows print underlined.",
      }),
    ),
    panel(
      "entity-look",
      "Look",
      colorField("Header", entity.headerFill, (value) => {
        entity.headerFill = value;
        entity.stroke = value;
      }),
      colorField("Header text", entity.headerText, (value) => {
        entity.headerText = value;
      }),
      colorField("Body", entity.fill, (value) => {
        entity.fill = value;
      }),
      colorField("Text", entity.textColor, (value) => {
        entity.textColor = value;
      }),
      slider("Size", entity.fontSize, 9, 24, 1, (value) => {
        entity.fontSize = value;
        refitEntity(entity);
      }),
      slider("Corner", entity.radius, 0, 20, 1, (value) => {
        entity.radius = value;
      }),
      toggle("Shadow", entity.shadow, (on) => {
        entity.shadow = on;
      }),
    ),
  ];
}

function placementPanel(element: DiagramElement): HTMLElement {
  const d = diagram()!;
  const box = rectOf(element, d);
  return panel(
    "placement",
    "Placement",
    isBox(element)
      ? h(
          "div.pair",
          {},
          field(
            "X",
            liveInput(
              "el-x",
              String(Math.round(box.x)),
              (value) => {
                if (isBox(element)) element.x = Number(value) || 0;
              },
              "number",
            ),
          ),
          field(
            "Y",
            liveInput(
              "el-y",
              String(Math.round(box.y)),
              (value) => {
                if (isBox(element)) element.y = Number(value) || 0;
              },
              "number",
            ),
          ),
        )
      : null,
    isBox(element)
      ? h(
          "div.pair",
          {},
          field(
            "Width",
            liveInput(
              "el-w",
              String(Math.round(box.w)),
              (value) => {
                if (isBox(element)) element.w = Math.max(20, Number(value) || 20);
              },
              "number",
            ),
          ),
          field(
            "Height",
            liveInput(
              "el-h",
              String(Math.round(box.h)),
              (value) => {
                if (isBox(element)) element.h = Math.max(20, Number(value) || 20);
              },
              "number",
            ),
          ),
        )
      : null,
    buttonRow(
      h("button.btn.btn--quiet", { text: "Front", onClick: () => reorder("front") }),
      h("button.btn.btn--quiet", { text: "Back", onClick: () => reorder("back") }),
      h("button.btn.btn--quiet", { text: "Duplicate", onClick: () => duplicateSelected() }),
      h("button.btn.btn--danger", { text: "Delete", onClick: () => deleteSelected() }),
    ),
    element.group
      ? buttonRow(
          h("span.tag", { text: "In a group" }),
          h("button.btn.btn--quiet", { text: "Ungroup", onClick: () => ungroupSelected() }),
        )
      : null,
  );
}

/* ------------------------------------------------------------------ *
 * Several elements
 * ------------------------------------------------------------------ */

function multiSection(picked: DiagramElement[]): HTMLElement {
  const d = diagram()!;
  const boxes = picked.filter(isBox);
  const align = (how: "left" | "centre" | "right" | "top" | "middle" | "bottom") => () =>
    change(() => {
      if (boxes.length < 2) return;
      const rects = boxes.map((element) => rectOf(element, d));
      const left = Math.min(...rects.map((rect) => rect.x));
      const right = Math.max(...rects.map((rect) => rect.x + rect.w));
      const top = Math.min(...rects.map((rect) => rect.y));
      const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
      for (const element of boxes) {
        if (how === "left") element.x = left;
        if (how === "right") element.x = right - element.w;
        if (how === "centre") element.x = (left + right) / 2 - element.w / 2;
        if (how === "top") element.y = top;
        if (how === "bottom") element.y = bottom - element.h;
        if (how === "middle") element.y = (top + bottom) / 2 - element.h / 2;
      }
    });

  const spread = (axis: "x" | "y") => () =>
    change(() => {
      if (boxes.length < 3) return;
      const sorted = [...boxes].sort((a, b) => (axis === "x" ? a.x - b.x : a.y - b.y));
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const span = axis === "x" ? last.x + last.w - first.x : last.y + last.h - first.y;
      const used = sorted.reduce(
        (total, element) => total + (axis === "x" ? element.w : element.h),
        0,
      );
      const gap = (span - used) / (sorted.length - 1);
      let cursor = axis === "x" ? first.x : first.y;
      for (const element of sorted) {
        if (axis === "x") {
          element.x = Math.round(cursor);
          cursor += element.w + gap;
        } else {
          element.y = Math.round(cursor);
          cursor += element.h + gap;
        }
      }
    });

  /** Everything takes the size of the widest, or the tallest. */
  const match = (axis: "w" | "h") => () =>
    change(() => {
      if (boxes.length < 2) return;
      const size = Math.max(...boxes.map((element) => element[axis]));
      for (const element of boxes) element[axis] = size;
    });

  return h(
    "div.inspector__body",
    {},
    panel(
      "multi-align",
      `${picked.length} selected`,
      buttonRow(
        h("button.btn.btn--quiet", { text: "⇤", title: "Align left", onClick: align("left") }),
        h("button.btn.btn--quiet", { text: "⇔", title: "Align centres", onClick: align("centre") }),
        h("button.btn.btn--quiet", { text: "⇥", title: "Align right", onClick: align("right") }),
        h("button.btn.btn--quiet", { text: "⤒", title: "Align top", onClick: align("top") }),
        h("button.btn.btn--quiet", { text: "⇕", title: "Align middles", onClick: align("middle") }),
        h("button.btn.btn--quiet", { text: "⤓", title: "Align bottom", onClick: align("bottom") }),
      ),
      buttonRow(
        h("button.btn.btn--quiet", { text: "Spread across", onClick: spread("x") }),
        h("button.btn.btn--quiet", { text: "Spread down", onClick: spread("y") }),
      ),
      buttonRow(
        h("button.btn.btn--quiet", { text: "Match width", onClick: match("w") }),
        h("button.btn.btn--quiet", { text: "Match height", onClick: match("h") }),
      ),
      buttonRow(
        h("button.btn.btn--primary", { text: "Group", onClick: () => groupSelected() }),
        selectionHasGroup()
          ? h("button.btn.btn--quiet", { text: "Ungroup", onClick: () => ungroupSelected() })
          : null,
      ),
    ),
    panel(
      "multi-colour",
      "Colour",
      swatches("", (entry) => {
        for (const element of picked) {
          if (element.kind === "node") {
            element.fill = entry.wash;
            element.stroke = entry.ink;
          } else if (element.kind === "zone") {
            element.fill = entry.ink;
            element.stroke = entry.ink;
            element.labelColor = entry.ink;
          } else if (element.kind === "link") {
            element.stroke = entry.ink;
          } else if (element.kind === "legend") {
            element.stroke = entry.ink;
            element.textColor = entry.ink;
          } else if (element.kind === "entity") {
            element.stroke = entry.ink;
            element.headerFill = entry.ink;
          } else if (element.kind === "rack") {
            element.frame = entry.ink;
          } else {
            element.color = entry.ink;
          }
        }
      }),
      h("p.hint", { text: "Applies to every kind in the selection at once." }),
    ),
    picked.some((element) => element.kind === "link")
      ? panel(
          "multi-link",
          "Link type",
          h(
            "div.presets",
            {},
            ...LINK_PRESETS.map((preset) =>
              h("button.preset", {
                title: preset.hint,
                text: preset.label,
                onClick: () =>
                  change((d) => {
                    for (const element of picked) {
                      if (element.kind !== "link") continue;
                      Object.assign(element, { cable: null }, preset.apply);
                      // A cable names its ports and lights up, as one
                      // wired from the rail would.
                      if (element.cable) {
                        renumberPorts(d, element);
                        if (element.status === "none") element.status = "up";
                      }
                    }
                  }),
              }),
            ),
          ),
        )
      : null,
    picked.some((element) => element.kind === "node")
      ? panel(
          "multi-icon",
          "Icon colour",
          colorField("Colour", hue("indigo").ink, (value) => {
            for (const element of picked) {
              if (element.kind === "node") element.iconColor = value;
            }
          }),
          buttonRow(
            h("button.btn.btn--quiet", {
              text: "Follow the line colour",
              onClick: () =>
                change(() => {
                  for (const element of picked) {
                    if (element.kind === "node") element.iconColor = null;
                  }
                }),
            }),
          ),
        )
      : null,
    panel(
      "multi-order",
      "Order",
      buttonRow(
        h("button.btn.btn--quiet", { text: "Front", onClick: () => reorder("front") }),
        h("button.btn.btn--quiet", { text: "Back", onClick: () => reorder("back") }),
        h("button.btn.btn--quiet", { text: "Duplicate", onClick: () => duplicateSelected() }),
        h("button.btn.btn--danger", { text: "Delete", onClick: () => deleteSelected() }),
      ),
    ),
    arrangePanel(),
  );
}
