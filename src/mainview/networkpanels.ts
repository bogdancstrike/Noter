import { makeLinkMark } from "../shared/diagram";
import { CABLE_ART, ICON_LIST, ICONS, iconSvg } from "../shared/icons";
import { recolouredBody } from "../shared/recolour";
import {
  cableArtKey,
  cableCounts,
  cableStyle,
  renumberPorts,
  shortPort,
  swapEnds,
} from "../shared/network";
import { LINK_GLYPHS, QUICK_TAGS } from "../shared/render";
import {
  CABLES,
  CABLE_LABEL,
  DEVICE_STATUSES,
  DEVICE_STATUS_COLOR,
  DEVICE_STATUS_LABEL,
  LINK_MARK_KINDS,
  LINK_MARK_LABEL,
  LINK_STATUSES,
  LINK_STATUS_LABEL,
  type Cable,
  type Diagram,
  type LinkElement,
  type LinkMark,
  type LinkMarkKind,
  type LinkStatus,
  type NodeElement,
  type ZoneElement,
} from "../shared/types";
import { change, diagram, selectOnly } from "./diagramops";
import { field, h, panel, select } from "./dom";
import { buttonRow, choice, liveInput, slider, toggle } from "./inspector";
import { paint, state } from "./state";

/**
 * The inspector's network panels: what Topology Bench shows beside a
 * device, a cable and a zone, in Noter's studio.
 *
 * A device gets its status (with the vendor's own drawing of each state
 * where there is one), a colour for its picture, and the list of what
 * it is plugged into. A link gets its cable, the port at each end, its
 * lights, a cost, and markers. A zone gets the firewall zones as one
 * click, and a security level. None of it is a mode: a plain box or
 * line simply never uses these fields, and they print nothing.
 */

/** Topology Bench's swatches: Cisco blue first, ink last. */
const TONES = [
  "#049FD9",
  "#1F6BFF",
  "#28B14A",
  "#E7A131",
  "#EC7A2A",
  "#D8352B",
  "#E0569B",
  "#7A3FB8",
  "#6B7885",
  "#1B2A3A",
];

function toneSwatches(current: string | null, apply: (color: string | null) => void, noneLabel: string): HTMLElement {
  return h(
    "div.swatches.swatches--tones",
    {},
    h("button.swatch.swatch--none", {
      class: current === null ? "swatch--on" : "",
      title: noneLabel,
      onClick: () => change(() => apply(null)),
    }),
    ...TONES.map((color) =>
      h("button.swatch", {
        class: current?.toLowerCase() === color.toLowerCase() ? "swatch--on" : "",
        title: color,
        style: { background: color, borderColor: color },
        onClick: () => change(() => apply(color)),
      }),
    ),
  );
}

const nodeName = (d: Diagram, id: string | null): string => {
  const found = id ? d.elements.find((element) => element.id === id) : undefined;
  if (!found) return "the page";
  if (found.kind === "node") return found.label.trim() || (found.icon ? (ICONS[found.icon]?.name ?? "Node") : "Node");
  if (found.kind === "entity") return found.name || "Entity";
  return "Element";
};

/* ------------------------------------------------------------------ *
 * Devices
 * ------------------------------------------------------------------ */

export function devicePanels(node: NodeElement): HTMLElement[] {
  const d = diagram();
  const icon = node.icon ? ICONS[node.icon] : undefined;
  if (!d || !icon) return [];
  const painted = icon.render === "raster" || icon.render === "color";

  const states = h(
    "div.states",
    {},
    ...DEVICE_STATUSES.map((status) => {
      const drawn = status !== "default" && !!icon.states?.[status];
      const hueOf = status === "default" ? null : DEVICE_STATUS_COLOR[status];
      // Without a drawing of its own the state recolours the picture, and
      // the chip shows it recoloured — the same copy the canvas will draw.
      const tone = hueOf ?? node.iconColor;
      const recoloured = tone && !drawn && painted ? recolouredBody(icon, tone) : null;
      const art = recoloured
        ? `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="${icon.viewBox}" preserveAspectRatio="xMidYMid meet">${recoloured}</svg>`
        : iconSvg(icon.id, 26, hueOf && !painted ? hueOf : (node.iconColor ?? node.stroke), drawn ? status : undefined);
      return h(
        "button.state",
        {
          class: node.status === status ? "state--on" : "",
          title: DEVICE_STATUS_LABEL[status],
          onClick: () => change(() => (node.status = status)),
        },
        h("span.state__art", { html: art }),
        hueOf && !drawn && !recoloured ? h("span.state__dot", { style: { background: hueOf } }) : null,
        h("span.state__label", { text: DEVICE_STATUS_LABEL[status] }),
      );
    }),
  );

  const links = d.elements.filter(
    (element): element is LinkElement =>
      element.kind === "link" && (element.from.nodeId === node.id || element.to.nodeId === node.id),
  );
  const connections = links.length
    ? h(
        "div.conns",
        {},
        ...links.map((link) => {
          const mine = link.from.nodeId === node.id;
          const myPort = mine ? link.fromPort : link.toPort;
          const theirPort = mine ? link.toPort : link.fromPort;
          const peer = nodeName(d, mine ? link.to.nodeId : link.from.nodeId);
          const art = link.cable ? CABLE_ART[cableArtKey(link.cable)] : null;
          const detail = [
            theirPort,
            link.cable ? CABLE_LABEL[link.cable] : "",
            link.weight ? `weight ${link.weight}` : "",
            link.status === "down" || link.status === "blocking" ? LINK_STATUS_LABEL[link.status].toLowerCase() : "",
          ].filter(Boolean);
          return h(
            "button.conn",
            { onClick: () => selectOnly(link.id), title: "Select this link" },
            art ? h("img.conn__art", { src: art, alt: "" }) : h("span.conn__art"),
            h(
              "span.conn__text",
              {},
              h("b", { text: `${myPort ? shortPort(myPort) : "—"} to ${peer}` }),
              h("em", { text: detail.join(", ") || "plain line" }),
            ),
          );
        }),
      )
    : h("p.hint", { text: "Not connected. Arm a cable in the palette and drag from this device to another." });

  return [
    panel(
      "device-status",
      "Status",
      states,
      h("p.hint", {
        text: icon.states
          ? "States this icon has its own drawing of show it; the rest recolour the picture."
          : "A state recolours the icon to the colour a management console would show.",
      }),
    ),
    painted
      ? panel(
          "device-colour",
          "Icon colour",
          toneSwatches(node.iconColor, (color) => (node.iconColor = color), "Original colours"),
          node.status !== "default"
            ? h("p.hint", { text: "The status colour is showing. Set the status back to Default to see this one." })
            : null,
        )
      : null,
    panel("device-connections", `Connections${links.length ? ` (${links.length})` : ""}`, connections),
  ].filter((entry): entry is HTMLElement => entry !== null);
}

/* ------------------------------------------------------------------ *
 * Cables
 * ------------------------------------------------------------------ */

export function cablePanels(link: LinkElement): HTMLElement[] {
  const d = diagram();
  if (!d) return [];
  const fromName = nodeName(d, link.from.nodeId);
  const toName = nodeName(d, link.to.nodeId);

  const setCable = (value: string) =>
    change((current) => {
      if (!value) {
        link.cable = null;
        return;
      }
      const cable = value as Cable;
      Object.assign(link, cableStyle(cable));
      // A new kind of cable plugs into a new kind of port.
      renumberPorts(current, link);
      if (link.status === "none") link.status = "up";
    });

  const cablePanel = panel(
    "link-cable",
    "Cable",
    field(
      "Cable",
      select(
        [{ value: "", label: "None — a plain line" }, ...CABLES.map((cable) => ({ value: cable, label: CABLE_LABEL[cable] }))],
        link.cable ?? "",
        setCable,
      ),
    ),
    h(
      "div.pair",
      {},
      field(
        `${fromName} port`,
        liveInput(`link-from-port`, link.fromPort, (value) => {
          link.fromPort = value;
        }),
      ),
      field(
        `${toName} port`,
        liveInput(`link-to-port`, link.toPort, (value) => {
          link.toPort = value;
        }),
      ),
    ),
    choice<LinkStatus>("Lights", LINK_STATUSES, link.status, (value) => {
      link.status = value;
    }, LINK_STATUS_LABEL),
    field(
      "Weight or cost",
      liveInput("link-weight", link.weight, (value) => {
        link.weight = value.slice(0, 24);
      }),
    ),
    link.cable === "serial"
      ? choice<"from" | "to">("Clock (DCE) end", ["from", "to"], link.dce, (value) => {
          link.dce = value;
        }, { from: fromName, to: toName })
      : null,
    link.cable === "serial" || link.cable === "fiber_sm" || link.cable === "fiber_mm"
      ? buttonRow(
          toggle(link.cable === "serial" ? "DCE clock" : `${link.cable === "fiber_sm" ? "SM" : "MM"} tag`, link.autoMarks, (on) => {
            link.autoMarks = on;
          }),
        )
      : null,
    buttonRow(
      h("button.btn.btn--quiet", {
        text: "Swap ends",
        title: "Run the link the other way; ports and the clock stay with their devices",
        onClick: () => change(() => swapEnds(link)),
      }),
      link.cable
        ? h("button.btn.btn--quiet", {
            text: "Renumber ports",
            title: "Give both ends the next free port of the right kind",
            onClick: () => change((current) => renumberPorts(current, link)),
          })
        : null,
    ),
    h("p.hint", {
      text: link.cable
        ? "Port names print beside each end; the lights show the link up, down or blocking."
        : "Pick a cable to draw it the way Packet Tracer does, with ports named at each end.",
    }),
  );

  return [cablePanel, marksPanel(link)];
}

/* ------------------------------------------------------------------ *
 * Markers
 * ------------------------------------------------------------------ */

/** The marker whose settings are open. Only one at a time, to keep the panel short. */
let openMark: string | null = null;

function markName(mark: LinkMark): string {
  switch (mark.kind) {
    case "tag":
      return `Tag “${mark.text || "Tag"}”`;
    case "glyph":
      return (LINK_GLYPHS[mark.glyph] ?? LINK_GLYPHS.lock!)[0];
    case "arrow":
      return mark.reverse ? "Arrow towards the start" : "Arrow towards the end";
    case "icon":
      return mark.icon ? (ICONS[mark.icon]?.name ?? "Icon") : "Icon (pick one)";
    default:
      return LINK_MARK_LABEL[mark.kind];
  }
}

/** Where a new marker goes: the first spot along the line nothing sits on yet. */
function freeSpot(link: LinkElement, kind: LinkMarkKind): number {
  const taken = link.marks.map((mark) => mark.t).concat(link.weight ? [0.5] : []);
  const candidates = kind === "clock" ? [0.15, 0.85, 0.3, 0.7] : [0.5, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6];
  return candidates.find((t) => taken.every((other) => Math.abs(other - t) > 0.07)) ?? 0.5;
}

function marksPanel(link: LinkElement): HTMLElement {
  const rows = link.marks.map((mark) => {
    const open = openMark === mark.id;
    const head = h(
      "div.mark__head",
      {},
      h("button.mark__name", {
        text: markName(mark),
        onClick: () => {
          openMark = open ? null : mark.id;
          paint("inspector");
        },
      }),
      h("button.btn.btn--tiny", {
        text: "×",
        title: "Remove the marker",
        onClick: () =>
          change(() => {
            link.marks = link.marks.filter((entry) => entry.id !== mark.id);
          }),
      }),
    );
    return h("div.mark", { class: open ? "mark--open" : "" }, head, open ? markEditor(mark) : null);
  });

  return panel(
    "link-marks",
    `Markers${link.marks.length ? ` (${link.marks.length})` : ""}`,
    ...rows,
    h(
      "div.chips",
      {},
      ...LINK_MARK_KINDS.map((kind) =>
        h("button.chip.chip--small", {
          text: `+ ${LINK_MARK_LABEL[kind]}`,
          onClick: () => {
            const mark = makeLinkMark({
              kind,
              t: freeSpot(link, kind),
              side: kind === "tag" || kind === "clock" ? 1 : 0,
              text: kind === "tag" ? "10G" : "",
              icon: kind === "icon" ? state.dia.icon : null,
            });
            openMark = mark.id;
            change(() => link.marks.push(mark));
          },
        }),
      ),
    ),
    h("p.hint", { text: "Tags, symbols and arrows sit along the line and follow it round corners." }),
  );
}

function markEditor(mark: LinkMark): HTMLElement {
  const parts: (HTMLElement | null)[] = [
    slider("Along the line", Math.round(mark.t * 100), 0, 100, 1, (value) => {
      mark.t = value / 100;
    }),
    mark.kind === "arrow"
      ? choice<"end" | "start">("Points towards", ["end", "start"], mark.reverse ? "start" : "end", (value) => {
          mark.reverse = value === "start";
        }, { end: "The end", start: "The start" })
      : choice<"-1" | "0" | "1">("Sits", ["-1", "0", "1"], String(mark.side) as "-1" | "0" | "1", (value) => {
          mark.side = Number(value) as -1 | 0 | 1;
        }, { "-1": "Left", "0": "On the line", "1": "Right" }),
  ];

  if (mark.kind === "tag") {
    parts.push(
      field(
        "Text",
        liveInput(`mark-text-${mark.id}`, mark.text, (value) => {
          mark.text = value.slice(0, 24);
        }),
      ),
      h(
        "div.chips",
        {},
        ...QUICK_TAGS.map((tag) =>
          h("button.chip.chip--small", {
            class: mark.text === tag ? "chip--on" : "",
            text: tag,
            onClick: () => change(() => (mark.text = tag)),
          }),
        ),
      ),
    );
  }
  if (mark.kind === "glyph") {
    parts.push(
      h(
        "div.glyphs",
        {},
        ...Object.entries(LINK_GLYPHS).map(([id, [label, body]]) =>
          h("button.glyph", {
            class: mark.glyph === id ? "glyph--on" : "",
            title: label,
            html: `<svg viewBox="0 0 16 16" width="18" height="18">${body.replace(/"C"/g, '"currentColor"')}</svg>`,
            onClick: () => change(() => (mark.glyph = id)),
          }),
        ),
      ),
    );
  }
  if (mark.kind === "icon") parts.push(iconPicker(mark));
  if (mark.kind !== "icon" || (mark.icon && ICONS[mark.icon]?.render !== "raster" && ICONS[mark.icon]?.render !== "color")) {
    parts.push(field("Colour", toneSwatches(mark.color, (color) => (mark.color = color), "The marker's own colour")));
  }
  parts.push(
    slider("Size", mark.size, 0.6, 2.5, 0.1, (value) => {
      mark.size = value;
    }),
  );
  return h("div.mark__body", {}, ...parts);
}

/** The search an icon marker picks its icon with. */
let markQuery = "";

function iconPicker(mark: LinkMark): HTMLElement {
  const search = h("input", {
    id: `mark-icon-search`,
    type: "search",
    placeholder: "Search icons",
    value: markQuery,
  }) as HTMLInputElement;
  search.addEventListener("input", () => {
    markQuery = search.value;
    paint("inspector");
  });
  const query = markQuery.trim().toLowerCase();
  const found = query
    ? ICON_LIST.filter((icon) => icon.name.toLowerCase().includes(query) || icon.id.includes(query)).slice(0, 40)
    : [];
  return h(
    "div.field",
    {},
    h("label", { text: "Icon" }),
    state.dia.icon && state.dia.icon !== mark.icon
      ? h("button.btn.btn--quiet", {
          text: `Use ${ICONS[state.dia.icon]?.name ?? "the palette's icon"}`,
          onClick: () => change(() => (mark.icon = state.dia.icon)),
        })
      : null,
    search,
    found.length
      ? h(
          "div.icons",
          {},
          ...found.map((icon) =>
            h("button.icon", {
              class: mark.icon === icon.id ? "icon--on" : "",
              title: icon.name,
              html: iconSvg(icon.id, 20),
              onClick: () => change(() => (mark.icon = icon.id)),
            }),
          ),
        )
      : null,
  );
}

/* ------------------------------------------------------------------ *
 * Zones
 * ------------------------------------------------------------------ */

/** The firewall zones of an ASA or a Firepower, and where each sits on the scale. */
const ZONE_KINDS: { label: string; color: string; security: string }[] = [
  { label: "Outside", color: "#D8352B", security: "0" },
  { label: "DMZ", color: "#E7A131", security: "50" },
  { label: "Inside", color: "#28B14A", security: "100" },
  { label: "Management", color: "#7A3FB8", security: "90" },
  { label: "Guest", color: "#6B7885", security: "10" },
  { label: "Cloud VPC", color: "#049FD9", security: "60" },
];

export function securityZonePanel(zone: ZoneElement): HTMLElement {
  return panel(
    "zone-security",
    "Security zone",
    h(
      "div.chips",
      {},
      ...ZONE_KINDS.map((kind) =>
        h("button.chip.chip--small", {
          class: zone.label === kind.label && zone.security === kind.security ? "chip--on" : "",
          title: `${kind.label}, security level ${kind.security}`,
          style: { borderColor: kind.color },
          text: kind.label,
          onClick: () =>
            change(() => {
              zone.label = kind.label;
              zone.security = kind.security;
              zone.fill = kind.color;
              zone.stroke = kind.color;
              zone.labelColor = kind.color;
            }),
        }),
      ),
    ),
    field(
      "Security level",
      liveInput("zone-security-level", zone.security, (value) => {
        const level = Number(value);
        zone.security = value.trim() === "" || !Number.isFinite(level) ? "" : String(Math.max(0, Math.min(100, Math.round(level))));
      }),
    ),
    choice<ZoneElement["shape"]>("Shape", ["rect", "ellipse"], zone.shape, (value) => {
      zone.shape = value;
    }, { rect: "Rectangle", ellipse: "Ellipse" }),
    h("p.hint", { text: "0 is untrusted, 100 fully trusted. Blank prints no level." }),
  );
}

/* ------------------------------------------------------------------ *
 * The whole drawing
 * ------------------------------------------------------------------ */

/** The bill of materials: how many of each cable the drawing uses. */
export function cablesUsedPanel(d: Diagram): HTMLElement | null {
  const counts = cableCounts(d);
  if (!counts.length) return null;
  return panel(
    "canvas-cables",
    "Cables used",
    h(
      "div.bom",
      {},
      ...counts.map(([cable, count]) =>
        h(
          "div.bom__row",
          {},
          CABLE_ART[cableArtKey(cable)] ? h("img", { src: CABLE_ART[cableArtKey(cable)]!, alt: "" }) : h("span"),
          h("span", { text: CABLE_LABEL[cable] }),
          h("strong", { text: String(count) }),
        ),
      ),
    ),
  );
}
