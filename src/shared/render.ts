import { escapeHtml } from "./encode";
import { ICONS, iconMarkup, type IconDrawOptions } from "./icons";
import {
  LINK_PRESETS,
  blockHeight,
  iconSlot,
  laidOutLines,
  lineHeight,
  shapeInset,
  type TextLine,
  alignedX,
  anchorFromAlign,
  centre,
  dashArray,
  furniturePath,
  entityMetrics,
  layered,
  LEGEND_PADDING,
  LEGEND_ROW,
  linkGeometry,
  linkPath,
  pathWalker,
  round,
  textWidth,
  wrapText,
  zigzagPath,
  type LinkGeometry,
  type Point,
  type Rect,
} from "./diagram";
import type {
  Arrow,
  Diagram,
  DiagramTextElement,
  EntityElement,
  LegendElement,
  LinkElement,
  LinkMark,
  NodeElement,
  NodeShape,
  ZoneElement,
} from "./types";
import { DEVICE_STATUS_COLOR } from "./types";
import { recolouredBody } from "./recolour";
import { shortPort } from "./network";
import { renderRackBody } from "./rack";
import { lookup } from "./lookup";

/**
 * Turns a diagram into SVG.
 *
 * The editor and the saved HTML file both call this, so what is on the
 * canvas is literally what lands in the file. `interactive` only adds
 * hooks the editor needs (element ids and fat invisible hit targets);
 * the drawing itself is identical.
 */
export interface RenderOptions {
  interactive?: boolean;
}

// Single quotes inside: this string is dropped into an SVG attribute.
export const FONT_STACK =
  "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Inter, 'Helvetica Neue', Arial, sans-serif";

/* ------------------------------------------------------------------ *
 * Shapes
 * ------------------------------------------------------------------ */

function shapeOutline(node: NodeElement, key: string): string {
  const { x, y, w, h } = node;
  const fill = node.fill === "transparent" ? "none" : escapeHtml(node.fill);
  const stroke = node.strokeWidth > 0 ? escapeHtml(node.stroke) : "none";
  const common =
    `fill="${fill}" stroke="${stroke}" stroke-width="${node.strokeWidth}"` +
    (node.dashed ? ` stroke-dasharray="6 4"` : "") +
    (node.shadow ? ` filter="url(#noter-shadow-${key})"` : "");

  const polygon = (points: Point[]): string =>
    `<polygon points="${points.map((p) => `${round(p.x)},${round(p.y)}`).join(" ")}" ${common} stroke-linejoin="round" />`;

  switch (node.shape) {
    case "bare":
      return "";
    case "rect":
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${common} />`;
    case "round":
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${node.radius}" ${common} />`;
    case "stadium":
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round(h / 2)}" ${common} />`;
    case "ellipse":
      return `<ellipse cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" rx="${round(w / 2)}" ry="${round(h / 2)}" ${common} />`;
    case "circle": {
      const r = Math.min(w, h) / 2;
      return `<circle cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" r="${round(r)}" ${common} />`;
    }
    case "diamond":
      return polygon([
        { x: x + w / 2, y },
        { x: x + w, y: y + h / 2 },
        { x: x + w / 2, y: y + h },
        { x, y: y + h / 2 },
      ]);
    case "hexagon": {
      const inset = Math.min(w * 0.18, 28);
      return polygon([
        { x: x + inset, y },
        { x: x + w - inset, y },
        { x: x + w, y: y + h / 2 },
        { x: x + w - inset, y: y + h },
        { x: x + inset, y: y + h },
        { x, y: y + h / 2 },
      ]);
    }
    case "parallelogram": {
      const skew = Math.min(w * 0.16, 30);
      return polygon([
        { x: x + skew, y },
        { x: x + w, y },
        { x: x + w - skew, y: y + h },
        { x, y: y + h },
      ]);
    }
    case "cylinder": {
      const ry = Math.min(h * 0.16, 18);
      const d =
        `M ${x} ${round(y + ry)} A ${round(w / 2)} ${round(ry)} 0 0 1 ${x + w} ${round(y + ry)}` +
        ` L ${x + w} ${round(y + h - ry)}` +
        ` A ${round(w / 2)} ${round(ry)} 0 0 1 ${x} ${round(y + h - ry)} Z`;
      const lid =
        `M ${x} ${round(y + ry)} A ${round(w / 2)} ${round(ry)} 0 0 0 ${x + w} ${round(y + ry)}`;
      return (
        `<path d="${d}" ${common} />` +
        `<path d="${lid}" fill="none" stroke="${escapeHtml(node.stroke)}" stroke-width="${node.strokeWidth}" />`
      );
    }
    case "document": {
      const wave = Math.min(h * 0.16, 20);
      const d =
        `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${round(y + h - wave)}` +
        ` C ${round(x + w * 0.75)} ${round(y + h - wave * 2.1)}, ${round(x + w * 0.25)} ${round(y + h + wave * 0.4)}, ${x} ${round(y + h - wave)} Z`;
      return `<path d="${d}" ${common} />`;
    }
    case "cloud": {
      // Five overlapping lobes, sized off the box so a wide cloud
      // stretches rather than repeating the same puff.
      const cx = x + w / 2;
      const d =
        `M ${round(x + w * 0.26)} ${round(y + h * 0.92)}` +
        ` A ${round(w * 0.2)} ${round(h * 0.26)} 0 0 1 ${round(x + w * 0.13)} ${round(y + h * 0.52)}` +
        ` A ${round(w * 0.22)} ${round(h * 0.3)} 0 0 1 ${round(x + w * 0.3)} ${round(y + h * 0.24)}` +
        ` A ${round(w * 0.26)} ${round(h * 0.32)} 0 0 1 ${round(cx + w * 0.04)} ${round(y + h * 0.1)}` +
        ` A ${round(w * 0.24)} ${round(h * 0.3)} 0 0 1 ${round(x + w * 0.82)} ${round(y + h * 0.34)}` +
        ` A ${round(w * 0.2)} ${round(h * 0.28)} 0 0 1 ${round(x + w * 0.8)} ${round(y + h * 0.92)}` +
        ` Z`;
      return `<path d="${d}" ${common} stroke-linejoin="round" />`;
    }
    /* BPMN ------------------------------------------------------- */
    /* A start event is a thin ring, an intermediate one a double ring,
       and an end event a thick one: in BPMN the weight of the line is
       the meaning, so it is set here rather than taken from the node. */
    case "event-start":
    case "event-intermediate":
    case "event-end": {
      const r = Math.min(w, h) / 2;
      const cx = round(x + w / 2);
      const cy = round(y + h / 2);
      const weight =
        node.shape === "event-end"
          ? Math.max(node.strokeWidth * 2.6, 3.6)
          : Math.max(node.strokeWidth, 1.4);
      const ring =
        `<circle cx="${cx}" cy="${cy}" r="${round(r)}" fill="${fill}" stroke="${stroke}" ` +
        `stroke-width="${round(weight)}"` +
        (node.dashed ? ` stroke-dasharray="6 4"` : "") +
        (node.shadow ? ` filter="url(#noter-shadow-${key})"` : "") +
        ` />`;
      const inner =
        node.shape === "event-intermediate"
          ? `<circle cx="${cx}" cy="${cy}" r="${round(r - Math.max(3.5, r * 0.13))}" fill="none" ` +
            `stroke="${stroke}" stroke-width="${Math.max(node.strokeWidth, 1.4)}" />`
          : "";
      return ring + inner;
    }
    case "gateway-x":
    case "gateway-plus":
    case "gateway-o": {
      const cx = x + w / 2;
      const cy = y + h / 2;
      const body = polygon([
        { x: cx, y },
        { x: x + w, y: cy },
        { x: cx, y: y + h },
        { x, y: cy },
      ]);
      const m = Math.min(w, h) * 0.17;
      const pen = `fill="none" stroke="${escapeHtml(node.stroke)}" stroke-width="${round(Math.max(2, m * 0.34))}" stroke-linecap="round"`;
      const mark =
        node.shape === "gateway-x"
          ? `<path d="M${round(cx - m)} ${round(cy - m)}l${round(m * 2)} ${round(m * 2)}` +
            `M${round(cx + m)} ${round(cy - m)}l${round(-m * 2)} ${round(m * 2)}" ${pen} />`
          : node.shape === "gateway-plus"
            ? `<path d="M${round(cx - m * 1.15)} ${round(cy)}h${round(m * 2.3)}` +
              `M${round(cx)} ${round(cy - m * 1.15)}v${round(m * 2.3)}" ${pen} />`
            : `<circle cx="${round(cx)}" cy="${round(cy)}" r="${round(m * 1.15)}" ${pen} />`;
      return body + mark;
    }
    case "subprocess": {
      const box = Math.min(w, h) * 0.16;
      const cx = round(x + w / 2);
      const bottom = round(y + h - box - 5);
      const pen = `fill="none" stroke="${escapeHtml(node.stroke)}" stroke-width="1.4"`;
      return (
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${node.radius}" ${common} />` +
        `<rect x="${round(cx - box / 2)}" y="${bottom}" width="${round(box)}" height="${round(box)}" ${pen} />` +
        `<path d="M${round(cx - box * 0.28)} ${round(bottom + box / 2)}h${round(box * 0.56)}` +
        `M${cx} ${round(bottom + box * 0.22)}v${round(box * 0.56)}" ${pen} stroke-linecap="round" />`
      );
    }
    case "annotation": {
      // Only the bracket. An annotation is words with a hook, not a box.
      const arm = Math.min(w * 0.14, 16);
      return (
        `<path d="M${round(x + arm)} ${y} L ${x} ${y} L ${x} ${y + h} L ${round(x + arm)} ${y + h}" ` +
        `fill="none" stroke="${stroke}" stroke-width="${Math.max(node.strokeWidth, 1.2)}" ` +
        `stroke-linejoin="round" />`
      );
    }
    case "note": {
      const fold = Math.min(w * 0.16, h * 0.3, 26);
      const d =
        `M ${x} ${y} L ${round(x + w - fold)} ${y} L ${x + w} ${round(y + fold)}` +
        ` L ${x + w} ${y + h} L ${x} ${y + h} Z`;
      const corner =
        `M ${round(x + w - fold)} ${y} L ${round(x + w - fold)} ${round(y + fold)} L ${x + w} ${round(y + fold)}`;
      return (
        `<path d="${d}" ${common} />` +
        `<path d="${corner}" fill="none" stroke="${escapeHtml(node.stroke)}" stroke-width="${node.strokeWidth}" />`
      );
    }
  }
}

/**
 * Shapes whose label belongs outside them, and on which side.
 *
 * A BPMN event is a ring the size of a coin and a gateway is mostly
 * marker, so the notation puts the words outside — which is also the
 * only way either of them stays readable. An event is labelled beneath
 * it; a gateway above, because its branches leave from below.
 */
function labelsOutside(shape: NodeShape): "above" | "below" | null {
  switch (shape) {
    case "event-start":
    case "event-intermediate":
    case "event-end":
      return "below";
    case "gateway-x":
    case "gateway-plus":
    case "gateway-o":
      return "above";
    default:
      return null;
  }
}


/* ------------------------------------------------------------------ *
 * Icons
 * ------------------------------------------------------------------ */

export function iconAt(
  id: string,
  x: number,
  y: number,
  size: number,
  color: string,
  opacity = 1,
  options: IconDrawOptions = {},
): string {
  return iconMarkup(id, round(x), round(y), round(size), escapeHtml(color), opacity, options);
}

/* ------------------------------------------------------------------ *
 * Status and tint
 *
 * A line icon takes a colour directly. A picture — the Cisco raster
 * sets — or an icon drawn in its own colours cannot, so it is drawn
 * from a recoloured copy of itself (`shared/recolour.ts`): the body
 * takes the colour while its white detail lines and dark shadows stay
 * put, which is what recolouring one by hand gives you. Icons that come
 * with a drawing of a status wear that drawing, which is better still.
 *
 * The copy is real pixels and real fills rather than a filter, so the
 * saved file and the PDF show exactly what the canvas does.
 * ------------------------------------------------------------------ */

interface IconLook {
  color: string;
  options: IconDrawOptions;
}

function iconLook(node: NodeElement): IconLook {
  const ink = node.iconColor ?? node.stroke;
  const icon = node.icon ? ICONS[node.icon] : undefined;
  if (!icon) return { color: ink, options: {} };
  const painted = icon.render === "raster" || icon.render === "color";
  const status = node.status ?? "default";
  if (status !== "default") {
    if (icon.states?.[status]) return { color: ink, options: { state: status } };
    const hueOf = DEVICE_STATUS_COLOR[status];
    if (!painted) return { color: hueOf, options: {} };
    const body = recolouredBody(icon, hueOf);
    return { color: ink, options: body ? { body } : {} };
  }
  if (painted && node.iconColor) {
    const body = recolouredBody(icon, node.iconColor);
    return { color: ink, options: body ? { body } : {} };
  }
  return { color: ink, options: {} };
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

/**
 * Lines of words, one under the other. With a `halo` each line gets a
 * copy of itself underneath, stroked in that colour, so a line passing
 * behind the words is masked — drawn as a copy rather than with
 * paint-order, which WeasyPrint does not know.
 */
function drawLines(lines: TextLine[], x: number, top: number, anchor: string, halo?: string): string {
  let y = top;
  const out: string[] = [];
  for (const line of lines) {
    y += lineHeight(line.size);
    if (line.text && halo) {
      out.push(
        `<text x="${round(x)}" y="${round(y - line.size * 0.32)}" text-anchor="${anchor}" ` +
          `font-size="${line.size}" font-weight="${line.bold ? 600 : 400}" fill="${escapeHtml(halo)}" ` +
          `stroke="${escapeHtml(halo)}" stroke-width="3.5" stroke-linejoin="round">${escapeHtml(line.text)}</text>`,
      );
    }
    if (line.text) {
      out.push(
        `<text x="${round(x)}" y="${round(y - line.size * 0.32)}" text-anchor="${anchor}" ` +
          `font-size="${line.size}" font-weight="${line.bold ? 600 : 400}" fill="${escapeHtml(line.color)}"` +
          // fill-opacity rather than opacity: WeasyPrint clips an opacity
          // group on centred text to the wrong box and loses half the line.
          (line.opacity ? ` fill-opacity="${line.opacity}"` : "") +
          `>${escapeHtml(line.text)}</text>`,
      );
    }
  }
  return out.join("");
}


/* ------------------------------------------------------------------ *
 * Elements
 * ------------------------------------------------------------------ */

function renderNode(node: NodeElement, interactive: boolean, key: string, background: string): string {
  // A node with no fill has nothing to catch a click in its middle, so
  // the editor gets an invisible one. The saved file does not need it.
  const hit =
    interactive && (node.fill === "transparent" || node.shape === "bare")
      ? `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" fill="transparent" />`
      : "";
  const parts: string[] = [hit, shapeOutline(node, key)];
  const padding = 12 + shapeInset(node.shape);
  const iconId = node.icon;
  const box: Rect = { x: node.x, y: node.y, w: node.w, h: node.h };
  const mid = centre(box);

  const look = iconLook(node);
  const inkForIcon = look.color;

  if (iconId && node.iconPlacement === "background") {
    const size = Math.min(node.w, node.h) * 0.62;
    parts.push(iconAt(iconId, mid.x - size / 2, mid.y - size / 2, size, inkForIcon, 0.14, look.options));
  }

  let textRect: Rect = {
    x: node.x + padding,
    y: node.y + padding,
    w: Math.max(20, node.w - padding * 2),
    h: Math.max(10, node.h - padding * 2),
  };

  const placed = iconSlot(node);

  if (iconId && node.iconPlacement === "only" && placed) {
    const { slot } = placed;
    parts.push(iconAt(iconId, slot.x, slot.y, slot.w, inkForIcon, 1, look.options));
    return wrap(node.id, "node", parts.join(""), interactive);
  }

  // Events and gateways wear their words outside, on a line as wide as
  // they need rather than as wide as the shape.
  const outsideSide = iconId ? null : labelsOutside(node.shape);
  if (outsideSide) {
    const width = Math.max(node.w * 1.9, 130);
    const outside: Rect = { x: mid.x - width / 2, y: node.y, w: width, h: node.h };
    const away = laidOutLines(node, outside.w);
    const align = node.align === "left" ? "center" : node.align;
    const top =
      outsideSide === "below" ? node.y + node.h + 6 : node.y - blockHeight(away) - 4;
    parts.push(drawLines(away, alignedX(outside, align, 0), top, anchorFromAlign(align)));
    return wrap(node.id, "node", parts.join(""), interactive);
  }

  const lines = laidOutLines(node, textRect.w);
  const height = blockHeight(lines);

  if (iconId && node.iconPlacement === "left") {
    const size = node.iconSize;
    parts.push(iconAt(iconId, node.x + padding, mid.y - size / 2, size, inkForIcon, 1, look.options));
    textRect = {
      x: textRect.x + size + 10,
      y: textRect.y,
      w: Math.max(20, textRect.w - size - 10),
      h: textRect.h,
    };
    const relaid = laidOutLines(node, textRect.w);
    const top = mid.y - blockHeight(relaid) / 2;
    parts.push(
      drawLines(relaid, alignedX(textRect, node.align, 0), top, anchorFromAlign(node.align)),
    );
    return wrap(node.id, "node", parts.join(""), interactive);
  }

  if (iconId && node.iconPlacement === "top" && placed) {
    const { slot } = placed;
    parts.push(iconAt(iconId, slot.x, slot.y, slot.w, inkForIcon, 1, look.options));
    // A device — a bare icon over its name — has cables running in
    // under its words, so they wear a halo as Topology Bench's do.
    const halo = node.shape === "bare" ? background : undefined;
    parts.push(
      drawLines(lines, alignedX(textRect, node.align, 0), placed.captionTop, anchorFromAlign(node.align), halo),
    );
    return wrap(node.id, "node", parts.join(""), interactive);
  }

  parts.push(
    drawLines(lines, alignedX(textRect, node.align, 0), mid.y - height / 2, anchorFromAlign(node.align)),
  );
  return wrap(node.id, "node", parts.join(""), interactive);
}

function renderText(element: DiagramTextElement, interactive: boolean): string {
  const lines = wrapText(element.text, element.w, element.fontSize, element.bold);
  const step = element.fontSize * element.lineHeight;
  const anchor = anchorFromAlign(element.align);
  const x =
    element.align === "left"
      ? element.x
      : element.align === "right"
        ? element.x + element.w
        : element.x + element.w / 2;
  const body = lines
    .map((line, index) =>
      line
        ? `<text x="${round(x)}" y="${round(element.y + element.fontSize * 0.95 + index * step)}" ` +
          `text-anchor="${anchor}" font-size="${element.fontSize}" ` +
          `font-weight="${element.bold ? 600 : 400}"` +
          (element.italic ? ` font-style="italic"` : "") +
          ` fill="${escapeHtml(element.color)}">${escapeHtml(line)}</text>`
        : "",
    )
    .join("");
  const hit = interactive
    ? `<rect x="${element.x}" y="${element.y}" width="${element.w}" height="${element.h}" fill="transparent" />`
    : "";
  return wrap(element.id, "text", hit + body, interactive);
}

/** The height of the band a title-bar zone wears. */
export function zoneBarHeight(zone: ZoneElement): number {
  return Math.round(zone.fontSize * 2.4);
}

/**
 * The "Security level 50" pill a firewall zone wears beside its name,
 * as markup, and how wide it came out.
 */
function securityPill(zone: ZoneElement, x: number, y: number, onBand: boolean): string {
  const text = `Security level ${zone.security}`;
  const size = Math.max(9, zone.fontSize * 0.78);
  const w = textWidth(text, size) + 14;
  const h = round(size * 1.6);
  const fill = onBand ? "#ffffff" : escapeHtml(zone.stroke);
  return (
    `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${h}" rx="${round(h / 2)}" ` +
    `fill="${fill}" fill-opacity="${onBand ? 0.25 : 0.16}" stroke="${fill}" stroke-opacity="0.5" />` +
    `<text x="${round(x + w / 2)}" y="${round(y + h / 2 + size * 0.35)}" text-anchor="middle" ` +
    `font-size="${round(size)}" font-weight="600" fill="${onBand ? "#ffffff" : escapeHtml(zone.labelColor)}">${escapeHtml(text)}</text>`
  );
}

function renderZone(zone: ZoneElement, interactive: boolean): string {
  const dash = zone.dashed ? ` stroke-dasharray="10 6"` : "";
  const paint =
    `fill="${escapeHtml(zone.fill)}" fill-opacity="${zone.opacity}" stroke="${escapeHtml(zone.stroke)}" ` +
    `stroke-width="1.5"${dash}`;

  if (zone.shape === "ellipse") {
    // An ellipse has no corner to tuck a label into, so the name sits
    // centred under the top of the curve, with the security pill below.
    const frame =
      `<ellipse cx="${round(zone.x + zone.w / 2)}" cy="${round(zone.y + zone.h / 2)}" ` +
      `rx="${round(zone.w / 2)}" ry="${round(zone.h / 2)}" ${paint} />`;
    // The ellipse leaves the corners of its box empty, and the editor
    // selects a zone by clicking its box, so the box gets a hit target.
    const hit = interactive
      ? `<rect x="${zone.x}" y="${zone.y}" width="${zone.w}" height="${zone.h}" fill="transparent" />`
      : "";
    const top = zone.y + Math.max(zone.fontSize + 10, zone.h * 0.08);
    const label = zone.label
      ? `<text x="${round(zone.x + zone.w / 2)}" y="${round(top + zone.fontSize * 0.4)}" text-anchor="middle" ` +
        `font-size="${zone.fontSize}" font-weight="600" fill="${escapeHtml(zone.labelColor)}" letter-spacing="0.4">${escapeHtml(zone.label)}</text>`
      : "";
    let pill = "";
    if (zone.security.trim()) {
      const size = Math.max(9, zone.fontSize * 0.78);
      const w = textWidth(`Security level ${zone.security}`, size) + 14;
      pill = securityPill(zone, zone.x + zone.w / 2 - w / 2, top + (zone.label ? zone.fontSize * 0.8 : -size), false);
    }
    return wrap(zone.id, "zone", hit + frame + label + pill, interactive);
  }

  const frame =
    `<rect x="${zone.x}" y="${zone.y}" width="${zone.w}" height="${zone.h}" rx="${zone.radius}" ${paint} />`;

  if (zone.style === "titlebar") {
    // A solid band across the top, the way a site or a datacentre is
    // boxed off: the label sits in the band rather than over the
    // drawing, so nothing inside the zone has to dodge it.
    const bar = zoneBarHeight(zone);
    const r = Math.min(zone.radius, bar / 2);
    const band =
      `<path d="M ${zone.x} ${round(zone.y + bar)} L ${zone.x} ${round(zone.y + r)}` +
      ` A ${r} ${r} 0 0 1 ${round(zone.x + r)} ${zone.y}` +
      ` L ${round(zone.x + zone.w - r)} ${zone.y}` +
      ` A ${r} ${r} 0 0 1 ${round(zone.x + zone.w)} ${round(zone.y + r)}` +
      ` L ${round(zone.x + zone.w)} ${round(zone.y + bar)} Z" fill="${escapeHtml(zone.stroke)}" />`;
    const label = zone.label
      ? `<text x="${zone.x + 14}" y="${round(zone.y + bar / 2 + zone.fontSize * 0.36)}" ` +
        `font-size="${zone.fontSize}" font-weight="600" fill="#ffffff">${escapeHtml(zone.label)}</text>`
      : "";
    const pill = zone.security.trim()
      ? securityPill(
          zone,
          zone.x + 14 + (zone.label ? textWidth(zone.label, zone.fontSize, true) + 10 : 0),
          zone.y + bar / 2 - Math.max(9, zone.fontSize * 0.78) * 0.8,
          true,
        )
      : "";
    return wrap(zone.id, "zone", frame + band + label + pill, interactive);
  }

  const label = zone.label
    ? `<text x="${zone.x + 14}" y="${round(zone.y + zone.fontSize + 10)}" font-size="${zone.fontSize}" ` +
      `font-weight="600" fill="${escapeHtml(zone.labelColor)}" letter-spacing="0.4">${escapeHtml(zone.label)}</text>`
    : "";
  const pill = zone.security.trim()
    ? securityPill(
        zone,
        zone.x + 14 + (zone.label ? textWidth(zone.label, zone.fontSize, true) + zone.label.length * 0.4 + 10 : 0),
        zone.y + 10 + zone.fontSize * 0.1 - 2,
        false,
      )
    : "";
  return wrap(zone.id, "zone", frame + label + pill, interactive);
}

/* ------------------------------------------------------------------ *
 * Entities
 *
 * A name across the top and one row per field, laid out to the numbers
 * in `entityMetrics` so that a link tied to a field lands on the row it
 * names.
 * ------------------------------------------------------------------ */

/** The key marker in front of a field name: PK, FK, or both. */
function keyMark(key: string, x: number, y: number, size: number, color: string): string {
  if (key === "none") return "";
  const label = key === "pk" ? "PK" : key === "fk" ? "FK" : "PF";
  return (
    `<text x="${round(x)}" y="${round(y)}" font-size="${round(size * 0.78)}" font-weight="700" ` +
    `letter-spacing="0.3" fill="${escapeHtml(color)}" opacity="${key === "pk" || key === "pfk" ? 1 : 0.6}">` +
    `${label}</text>`
  );
}

function renderEntity(entity: EntityElement, interactive: boolean, key: string): string {
  const { header, row, pad } = entityMetrics(entity);
  const size = entity.fontSize;
  const radius = Math.min(entity.radius, header / 2);
  const parts: string[] = [
    `<rect x="${entity.x}" y="${entity.y}" width="${entity.w}" height="${entity.h}" ` +
      `rx="${entity.radius}" fill="${escapeHtml(entity.fill)}" stroke="${escapeHtml(entity.stroke)}" ` +
      `stroke-width="1.4"` +
      (entity.shadow ? ` filter="url(#noter-shadow-${key})"` : "") +
      ` />`,
    `<path d="M ${entity.x} ${round(entity.y + header)} L ${entity.x} ${round(entity.y + radius)}` +
      ` A ${radius} ${radius} 0 0 1 ${round(entity.x + radius)} ${entity.y}` +
      ` L ${round(entity.x + entity.w - radius)} ${entity.y}` +
      ` A ${radius} ${radius} 0 0 1 ${round(entity.x + entity.w)} ${round(entity.y + radius)}` +
      ` L ${round(entity.x + entity.w)} ${round(entity.y + header)} Z" fill="${escapeHtml(entity.headerFill)}" />`,
  ];

  const note = entity.note.trim();
  const nameY = note ? entity.y + size * 1.5 : entity.y + header / 2 + size * 0.36;
  parts.push(
    `<text x="${round(entity.x + entity.w / 2)}" y="${round(nameY)}" text-anchor="middle" ` +
      `font-size="${round(size * 1.08)}" font-weight="700" fill="${escapeHtml(entity.headerText)}">` +
      `${escapeHtml(entity.name)}</text>`,
  );
  if (note) {
    parts.push(
      `<text x="${round(entity.x + entity.w / 2)}" y="${round(entity.y + size * 2.8)}" ` +
        `text-anchor="middle" font-size="${round(size * 0.82)}" opacity="0.78" ` +
        `fill="${escapeHtml(entity.headerText)}">${escapeHtml(note)}</text>`,
    );
  }

  // Field rows. The key marker sits in a fixed gutter so the names line
  // up whether or not a row is keyed.
  const gutter = 24;
  entity.fields.forEach((field, index) => {
    const top = entity.y + header + index * row;
    const baseline = top + row / 2 + size * 0.34;
    if (index > 0) {
      parts.push(
        `<line x1="${round(entity.x + 1)}" y1="${round(top)}" x2="${round(entity.x + entity.w - 1)}" ` +
          `y2="${round(top)}" stroke="${escapeHtml(entity.stroke)}" stroke-width="0.6" opacity="0.3" />`,
      );
    }
    parts.push(keyMark(field.key, entity.x + pad, baseline, size, entity.stroke));
    const underline = field.key === "pk" || field.key === "pfk";
    parts.push(
      `<text x="${round(entity.x + pad + gutter)}" y="${round(baseline)}" font-size="${size}" ` +
        `font-weight="${underline ? 600 : 400}" fill="${escapeHtml(entity.textColor)}"` +
        (underline ? ` text-decoration="underline"` : "") +
        `>${escapeHtml(field.name)}</text>`,
    );
    const trailing = [field.type, field.required ? "NOT NULL" : ""].filter(Boolean).join("  ");
    if (trailing) {
      parts.push(
        `<text x="${round(entity.x + entity.w - pad)}" y="${round(baseline)}" text-anchor="end" ` +
          `font-size="${round(size * 0.86)}" opacity="0.6" fill="${escapeHtml(entity.textColor)}">` +
          `${escapeHtml(trailing)}</text>`,
      );
    }
  });

  return wrap(entity.id, "entity", parts.join(""), interactive);
}

/**
 * How wide an entity has to be for its widest row. Used when one is
 * dropped and whenever its fields change.
 */
export function entityWidth(entity: EntityElement): number {
  const size = entity.fontSize;
  let widest = textWidth(entity.name, size * 1.08, true) + 24;
  widest = Math.max(widest, textWidth(entity.note, size * 0.82) + 24);
  for (const field of entity.fields) {
    const trailing = [field.type, field.required ? "NOT NULL" : ""].filter(Boolean).join("  ");
    widest = Math.max(
      widest,
      34 + textWidth(field.name, size) + (trailing ? 14 + textWidth(trailing, size * 0.86) : 0) + 20,
    );
  }
  return Math.max(160, Math.ceil(widest / 10) * 10);
}

/* ------------------------------------------------------------------ *
 * Legend
 * ------------------------------------------------------------------ */

function renderLegend(legend: LegendElement, interactive: boolean): string {
  const pad = LEGEND_PADDING;
  const rowH = LEGEND_ROW;
  const sampleW = 44;
  const parts: string[] = [
    `<rect x="${legend.x}" y="${legend.y}" width="${legend.w}" height="${legend.h}" rx="4" ` +
      `fill="${escapeHtml(legend.fill)}" stroke="${escapeHtml(legend.stroke)}" stroke-width="1.2" />`,
  ];
  if (legend.title) {
    parts.push(
      `<text x="${round(legend.x + pad)}" y="${round(legend.y + pad + legend.fontSize * 1.1)}" ` +
        `font-size="${round(legend.fontSize * 1.15)}" font-weight="700" ` +
        `fill="${escapeHtml(legend.textColor)}">${escapeHtml(legend.title)}</text>`,
    );
  }
  let y = legend.y + pad + 24;
  for (const entry of legend.entries) {
    const midY = round(y + rowH / 2);
    const x0 = legend.x + pad;
    const x1 = x0 + sampleW;
    const pattern = dashArray(entry.dash, entry.strokeWidth);
    const d =
      entry.router === "zigzag"
        ? zigzagPath([
            { x: x0, y: midY },
            { x: x1, y: midY },
          ])
        : `M ${round(x0)} ${midY} L ${round(x1)} ${midY}`;
    parts.push(
      `<path d="${d}" fill="none" stroke="${escapeHtml(entry.stroke)}" stroke-width="${entry.strokeWidth}" ` +
        `stroke-linecap="round" stroke-linejoin="round"` +
        (pattern ? ` stroke-dasharray="${pattern}"` : "") +
        ` />`,
      `<text x="${round(x1 + 10)}" y="${round(midY + legend.fontSize * 0.35)}" ` +
        `font-size="${legend.fontSize}" fill="${escapeHtml(legend.textColor)}">${escapeHtml(entry.label)}</text>`,
    );
    y += rowH;
  }
  return wrap(legend.id, "legend", parts.join(""), interactive);
}

function arrowhead(kind: Arrow, point: Point, dir: Point, color: string, width: number): string {
  if (kind === "none") return "";
  const size = 7 + width * 1.6;
  const back = { x: point.x - dir.x * size, y: point.y - dir.y * size };
  const side = { x: -dir.y, y: dir.x };
  const half = size * 0.42;
  switch (kind) {
    case "arrow": {
      const a = { x: back.x + side.x * half, y: back.y + side.y * half };
      const b = { x: back.x - side.x * half, y: back.y - side.y * half };
      return `<polygon points="${round(point.x)},${round(point.y)} ${round(a.x)},${round(a.y)} ${round(b.x)},${round(b.y)}" fill="${escapeHtml(color)}" />`;
    }
    case "open": {
      const a = { x: back.x + side.x * half * 1.4, y: back.y + side.y * half * 1.4 };
      const b = { x: back.x - side.x * half * 1.4, y: back.y - side.y * half * 1.4 };
      return (
        `<path d="M ${round(a.x)} ${round(a.y)} L ${round(point.x)} ${round(point.y)} L ${round(b.x)} ${round(b.y)}" ` +
        `fill="none" stroke="${escapeHtml(color)}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" />`
      );
    }
    case "dot":
      return `<circle cx="${round(point.x)}" cy="${round(point.y)}" r="${round(size * 0.35)}" fill="${escapeHtml(color)}" />`;
    case "circle": {
      const r = size * 0.32;
      const at = { x: point.x - dir.x * r, y: point.y - dir.y * r };
      return (
        `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${round(r)}" fill="#ffffff" ` +
        `stroke="${escapeHtml(color)}" stroke-width="${width}" />`
      );
    }
    case "cross": {
      // The "no route this way" tick network drawings put on a leg.
      const at = { x: point.x - dir.x * size * 0.7, y: point.y - dir.y * size * 0.7 };
      const arm = size * 0.45;
      const a = { x: at.x + side.x * arm, y: at.y + side.y * arm };
      const b = { x: at.x - side.x * arm, y: at.y - side.y * arm };
      return (
        `<path d="M ${round(a.x)} ${round(a.y)} L ${round(b.x)} ${round(b.y)}" ` +
        `stroke="${escapeHtml(color)}" stroke-width="${round(width * 1.4)}" stroke-linecap="round" />`
      );
    }
    case "bar": {
      const arm = size * 0.5;
      const a = { x: point.x + side.x * arm, y: point.y + side.y * arm };
      const b = { x: point.x - side.x * arm, y: point.y - side.y * arm };
      return (
        `<path d="M ${round(a.x)} ${round(a.y)} L ${round(b.x)} ${round(b.y)}" ` +
        `stroke="${escapeHtml(color)}" stroke-width="${round(width * 1.4)}" stroke-linecap="round" />`
      );
    }
    case "diamond": {
      const tipBack = { x: point.x - dir.x * size * 1.3, y: point.y - dir.y * size * 1.3 };
      const midPoint = { x: point.x - dir.x * size * 0.65, y: point.y - dir.y * size * 0.65 };
      const a = { x: midPoint.x + side.x * half, y: midPoint.y + side.y * half };
      const b = { x: midPoint.x - side.x * half, y: midPoint.y - side.y * half };
      return `<polygon points="${round(point.x)},${round(point.y)} ${round(a.x)},${round(a.y)} ${round(tipBack.x)},${round(tipBack.y)} ${round(b.x)},${round(b.y)}" fill="${escapeHtml(color)}" />`;
    }
    case "one-one":
    case "zero-one":
    case "many":
    case "one-many":
    case "zero-many":
      return crowsFoot(kind, point, dir, side, color, width);
  }
}

/* ------------------------------------------------------------------ *
 * Crow's foot
 *
 * Read from the entity outwards: the mark nearest the box is the least
 * the relationship allows — a circle for none, a bar for one — and the
 * three-toed foot further out is the many.
 * ------------------------------------------------------------------ */

function crowsFoot(
  kind: Arrow,
  point: Point,
  dir: Point,
  side: Point,
  color: string,
  width: number,
): string {
  const line = Math.max(1.2, width);
  const reach = 12 + width;
  const arm = 5 + width * 0.7;
  const stroke = `stroke="${escapeHtml(color)}" stroke-width="${round(line)}" stroke-linecap="round" fill="none"`;
  const along = (distance: number): Point => ({
    x: point.x - dir.x * distance,
    y: point.y - dir.y * distance,
  });
  const tick = (at: Point): string => {
    const a = { x: at.x + side.x * arm, y: at.y + side.y * arm };
    const b = { x: at.x - side.x * arm, y: at.y - side.y * arm };
    return `<path d="M ${round(a.x)} ${round(a.y)} L ${round(b.x)} ${round(b.y)}" ${stroke} />`;
  };
  const ring = (at: Point): string =>
    `<circle cx="${round(at.x)}" cy="${round(at.y)}" r="${round(arm * 0.62)}" fill="#ffffff" ` +
    `stroke="${escapeHtml(color)}" stroke-width="${round(line)}" />`;
  // The foot opens onto the box: its three toes land on the entity and
  // the single vertex sits back along the line.
  const foot = (depth: number): string => {
    const vertex = along(depth);
    const a = { x: point.x + side.x * arm, y: point.y + side.y * arm };
    const b = { x: point.x - side.x * arm, y: point.y - side.y * arm };
    return (
      `<path d="M ${round(vertex.x)} ${round(vertex.y)} L ${round(a.x)} ${round(a.y)}` +
      ` M ${round(vertex.x)} ${round(vertex.y)} L ${round(b.x)} ${round(b.y)}` +
      ` M ${round(vertex.x)} ${round(vertex.y)} L ${round(point.x)} ${round(point.y)}" ${stroke} />`
    );
  };

  switch (kind) {
    case "one-one":
      return tick(along(reach * 0.3)) + tick(along(reach * 0.66));
    case "zero-one":
      return tick(along(reach * 0.32)) + ring(along(reach * 0.75));
    case "many":
      return foot(reach * 0.8);
    case "one-many":
      return foot(reach * 0.8) + tick(along(reach * 1.15));
    case "zero-many":
      return foot(reach * 0.8) + ring(along(reach * 1.3));
    default:
      return "";
  }
}

/* ------------------------------------------------------------------ *
 * Link furniture
 *
 * What a network drawing hangs on its cables, as Packet Tracer and
 * Topology Bench draw it: a light at each end (a green triangle up, a
 * red one down, an amber dot while spanning tree blocks), the port name
 * beside it, a clock at the DCE end of a serial line, SM or MM on fibre,
 * a cost in a pill at the middle, and whatever markers were put on by
 * hand. Everything is placed by walking the line as drawn, so it
 * follows elbows and curves.
 * ------------------------------------------------------------------ */

/**
 * Symbols a marker can carry, drawn on a 16 × 16 grid; `C` is replaced
 * by the marker's colour. Topology Bench's set.
 */
export const LINK_GLYPHS: Record<string, [string, string]> = lookup({
  lock: ["Lock", '<rect x="3.5" y="7" width="9" height="6.8" rx="1.3" fill="C"/><path d="M5.4 7V5.1a2.6 2.6 0 0 1 5.2 0V7" fill="none" stroke="C" stroke-width="1.7"/>'],
  shield: ["Shield", '<path d="M8 1.6 13.3 3.5v4.1c0 3.3-2.3 5.6-5.3 6.8-3-1.2-5.3-3.5-5.3-6.8V3.5z" fill="C"/>'],
  vpn: ["VPN tunnel", '<path d="M1.8 12.5V8a6.2 6.2 0 0 1 12.4 0v4.5M4.9 12.5V8.3a3.1 3.1 0 0 1 6.2 0v4.2" fill="none" stroke="C" stroke-width="1.7" stroke-linecap="round"/>'],
  bolt: ["Lightning", '<path d="M9.3 1.3 3.6 9.1h3.7l-1 5.6 6.1-8H8.7z" fill="C"/>'],
  warn: ["Warning", '<path d="M8 1.8 14.8 13.8H1.2z" fill="C"/><path d="M8 6v4" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.9" r=".95" fill="#fff"/>'],
  check: ["Check", '<path d="M2.8 8.6 6.3 12 13.2 4.4" fill="none" stroke="C" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>'],
  cross: ["Blocked", '<path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" stroke="C" stroke-width="2.3" stroke-linecap="round"/>'],
  key: ["Key", '<circle cx="4.8" cy="8" r="3" fill="none" stroke="C" stroke-width="1.7"/><path d="M7.8 8h6.4M12 8v2.6M14.2 8v2" stroke="C" stroke-width="1.7" stroke-linecap="round"/>'],
  eye: ["Monitored", '<path d="M1 8Q8 1.2 15 8 8 14.8 1 8z" fill="none" stroke="C" stroke-width="1.6"/><circle cx="8" cy="8" r="2.4" fill="C"/>'],
  cloud: ["Cloud", '<path d="M4.3 12.8a3 3 0 0 1-.4-6 4.4 4.4 0 0 1 8.4-1.2 3.6 3.6 0 0 1 .3 7.2z" fill="C"/>'],
  wifi: ["Wireless", '<path d="M1.5 6.2a9.3 9.3 0 0 1 13 0M3.8 8.6a6 6 0 0 1 8.4 0M6.1 11a2.8 2.8 0 0 1 3.8 0" fill="none" stroke="C" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="13.2" r="1.1" fill="C"/>'],
  qos: ["QoS", '<path d="M2 12a6 6 0 0 1 12 0" fill="none" stroke="C" stroke-width="1.7" stroke-linecap="round"/><path d="M8 12 11 6.5" stroke="C" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="12" r="1.4" fill="C"/>'],
  chain: ["Bundle / LACP", '<rect x="1.3" y="5.3" width="7.6" height="5.4" rx="2.7" fill="none" stroke="C" stroke-width="1.6"/><rect x="7.1" y="5.3" width="7.6" height="5.4" rx="2.7" fill="none" stroke="C" stroke-width="1.6"/>'],
  star: ["Star", '<path d="m8 1.5 1.9 4.2 4.6.5-3.4 3.1 1 4.5L8 11.5l-4.1 2.3 1-4.5L1.5 6.2l4.6-.5z" fill="C"/>'],
  flag: ["Flag", '<path d="M3.5 14.5V2" stroke="C" stroke-width="1.7" stroke-linecap="round"/><path d="M3.5 2.4h9l-2 3.1 2 3.1h-9z" fill="C"/>'],
});

/** Tags a marker is most often given, offered as one-click chips. */
export const QUICK_TAGS = ["MM", "SM", "10G", "40G", "1G", "LACP", "PoE", "Trunk", "VPN", "HSRP"];

const TAG_INK = "#1B2A3A";

function clockMark(x: number, y: number, size: number, color: string): string {
  const k = round((size / 14) * 100) / 100;
  return (
    `<g transform="translate(${round(x - size / 2)} ${round(y - size / 2)}) scale(${k})">` +
    `<circle cx="7" cy="7" r="5.6" fill="#ffffff" stroke="${escapeHtml(color)}" stroke-width="1.3" />` +
    `<path d="M7 3.8V7l2.2 1.4" fill="none" stroke="${escapeHtml(color)}" stroke-width="1.3" stroke-linecap="round" /></g>`
  );
}

/** One marker, centred on (x, y); `angle` is the line's direction there. */
function markSvg(mark: LinkMark, x: number, y: number, angle: number, lineColor: string): string {
  const s = mark.size || 1;
  switch (mark.kind) {
    case "clock":
      return clockMark(x, y, 14 * s, mark.color ?? TAG_INK);
    case "tag": {
      const text = mark.text || "Tag";
      const size = 10.5 * s;
      const w = Math.max(18 * s, textWidth(text, size, true) + 10 * s);
      const h = 15 * s;
      const color = mark.color ?? "#A5600A";
      return (
        `<rect x="${round(x - w / 2)}" y="${round(y - h / 2)}" width="${round(w)}" height="${round(h)}" rx="${round(3 * s)}" ` +
        `fill="#ffffff" stroke="${escapeHtml(color)}" stroke-width="1.1" />` +
        `<text x="${round(x)}" y="${round(y + size * 0.36)}" text-anchor="middle" font-size="${round(size)}" ` +
        `font-weight="600" fill="${escapeHtml(color)}">${escapeHtml(text)}</text>`
      );
    }
    case "glyph": {
      const r = 9.5 * s;
      const color = mark.color ?? "#049FD9";
      const glyph = (LINK_GLYPHS[mark.glyph] ?? LINK_GLYPHS.lock!)[1].replace(/"C"/g, `"${escapeHtml(color)}"`);
      return (
        `<circle cx="${round(x)}" cy="${round(y)}" r="${round(r)}" fill="#ffffff" stroke="${escapeHtml(color)}" stroke-width="1.2" />` +
        `<g transform="translate(${round(x - 6.4 * s)} ${round(y - 6.4 * s)}) scale(${round(0.8 * s * 100) / 100})">${glyph}</g>`
      );
    }
    case "arrow": {
      const a = angle + (mark.reverse ? Math.PI : 0);
      const length = 8 * s;
      const half = 5.5 * s;
      const cx = Math.cos(a);
      const sy = Math.sin(a);
      const color = mark.color ?? lineColor;
      const p = [
        [x + cx * length, y + sy * length],
        [x - cx * length * 0.6 - sy * half, y - sy * length * 0.6 + cx * half],
        [x - cx * length * 0.6 + sy * half, y - sy * length * 0.6 - cx * half],
      ];
      return (
        `<path d="M${p.map((q) => `${round(q[0]!)} ${round(q[1]!)}`).join("L")}Z" fill="${escapeHtml(color)}" ` +
        `stroke="#ffffff" stroke-width="1" stroke-linejoin="round" />`
      );
    }
    case "icon": {
      const size = 26 * s;
      if (!mark.icon || !ICONS[mark.icon]) {
        return `<circle cx="${round(x)}" cy="${round(y)}" r="${round(6 * s)}" fill="#ffffff" stroke="#9AA6B0" stroke-dasharray="2 2" />`;
      }
      return iconMarkup(mark.icon, round(x - size / 2), round(y - size / 2), round(size), escapeHtml(mark.color ?? lineColor));
    }
  }
}

function linkFurniture(link: LinkElement, geometry: LinkGeometry, background: string): string {
  const hasAny =
    link.status !== "none" ||
    link.fromPort ||
    link.toPort ||
    link.weight ||
    link.marks.length ||
    (link.autoMarks && (link.cable === "serial" || link.cable === "fiber_sm" || link.cable === "fiber_mm"));
  if (!hasAny) return "";

  const path = pathWalker(furniturePath(link, geometry));
  const room = path.length;
  const centre = geometry.centreAt ?? room / 2;
  const out: string[] = [];
  // Distance d in from one end, facing into the line.
  const fromEnd = (end: 0 | 1, d: number) => path.at(end === 0 ? d : room - d);
  // A halo in the page colour behind each port name, so it reads over
  // the line it sits on. Drawn as a second copy underneath rather than
  // with paint-order, which WeasyPrint does not know.
  const haloed = (x: number, y: number, text: string) => {
    const at = `x="${round(x)}" y="${round(y)}" text-anchor="middle" font-size="11" font-weight="500"`;
    return (
      `<text ${at} fill="${escapeHtml(background)}" stroke="${escapeHtml(background)}" stroke-width="3.2" stroke-linejoin="round">${escapeHtml(text)}</text>` +
      `<text ${at} fill="#3B4955">${escapeHtml(text)}</text>`
    );
  };

  ([0, 1] as const).forEach((end) => {
    if (link.status !== "none" && room > 26) {
      const { x, y } = fromEnd(end, 7);
      if (link.cable === "console") {
        out.push(`<circle cx="${round(x)}" cy="${round(y)}" r="3.6" fill="#1B2A3A" />`);
      } else if (link.status === "blocking") {
        out.push(`<circle cx="${round(x)}" cy="${round(y)}" r="4" fill="#E7A131" stroke="#8A5A0E" stroke-width="0.6" />`);
      } else if (link.status === "down") {
        out.push(
          `<path d="M${round(x - 4.6)} ${round(y - 3.4)}h9.2l-4.6 7.4z" fill="#D8352B" stroke="#7C1610" stroke-width="0.6" />`,
        );
      } else {
        out.push(
          `<path d="M${round(x - 4.6)} ${round(y + 3.4)}h9.2l-4.6-7.4z" fill="#28B14A" stroke="#136326" stroke-width="0.6" />`,
        );
      }
    }
    const dceEnd = link.dce === "from" ? 0 : 1;
    if (link.autoMarks && link.cable === "serial" && end === dceEnd && room > 40) {
      const p = fromEnd(end, 20);
      // To the right of the line as it runs from the start.
      out.push(clockMark(p.x - p.normal.x * 9, p.y - p.normal.y * 9, 13, TAG_INK));
    }
    const port = end === 0 ? link.fromPort : link.toPort;
    if (port && room > 70) {
      const p = fromEnd(end, link.status !== "none" ? 26 : 16);
      out.push(haloed(p.x, p.y + 3.5, shortPort(port)));
    }
  });

  const weight = link.weight.trim();
  const tag = link.cable === "fiber_sm" ? "SM" : link.cable === "fiber_mm" ? "MM" : "";
  if (link.autoMarks && tag && room > 60) {
    const shift = weight ? Math.min(centre - 12, textWidth(weight, 11.5, true) / 2 + 24) : 0;
    const p = path.at(centre - shift);
    const x = p.x - p.normal.x * 13;
    const y = p.y - p.normal.y * 13;
    out.push(
      `<rect x="${round(x - 10)}" y="${round(y - 7)}" width="20" height="14" rx="3" fill="#ffffff" stroke="#F3981C" stroke-width="1" />` +
        `<text x="${round(x)}" y="${round(y + 3.5)}" text-anchor="middle" font-size="10" font-weight="600" fill="#B8650A">${tag}</text>`,
    );
  }
  if (weight && room > 30) {
    const mid = path.at(centre);
    const w = Math.max(20, textWidth(weight, 11.5, true) + 12);
    out.push(
      `<rect x="${round(mid.x - w / 2)}" y="${round(mid.y - 9)}" width="${round(w)}" height="18" rx="9" fill="#1B2A3A" stroke="#ffffff" stroke-width="1.5" />` +
        `<text x="${round(mid.x)}" y="${round(mid.y + 4.2)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#ffffff">${escapeHtml(weight)}</text>`,
    );
  }
  for (const mark of link.marks) {
    const p = path.at(room * Math.max(0, Math.min(1, mark.t)));
    const s = mark.size || 1;
    const off = mark.side * (mark.kind === "tag" ? 11 * s + 3 : 10 * s + 5);
    out.push(
      markSvg(mark, p.x - p.normal.x * off, p.y - p.normal.y * off, Math.atan2(p.dir.y, p.dir.x), link.stroke),
    );
  }
  return out.join("");
}

/**
 * The type the words along a cable are set in: Topology Bench's Barlow
 * Semi Condensed when the machine has it, and the nearest narrow face
 * otherwise. A saved note fetches no fonts, so this is a preference
 * list rather than a promise.
 */
export const CABLE_FONT =
  "'Barlow Semi Condensed', 'Roboto Condensed', 'Arial Narrow', 'DejaVu Sans Condensed', 'Liberation Sans Narrow', sans-serif";

/**
 * How a cable's line is stroked when its pattern is still the one its
 * preset gave it: Topology Bench's own dashes and butt ends, rather
 * than the rounded patterns an ordinary link is drawn with. A phone
 * line is the exception — its dots are round caps on almost-nothing
 * dashes.
 */
function cableStroke(link: LinkElement): { dash: string; cap: string } | null {
  if (!link.cable) return null;
  const preset = LINK_PRESETS.find((entry) => entry.id === `cable-${link.cable}`)?.apply;
  if (!preset || preset.dash !== link.dash) return null;
  // The pattern grows with the line, as it does in Topology Bench.
  const scale = link.strokeWidth / (preset.strokeWidth ?? link.strokeWidth);
  if (link.cable === "cross") {
    const k = Math.max(1, scale * 0.8);
    return { dash: `${round(8 * k)} ${round(5 * k)}`, cap: "butt" };
  }
  if (link.cable === "phone") {
    const k = Math.max(1, scale * 0.9);
    return { dash: `0.1 ${round(5.5 * k)}`, cap: "round" };
  }
  return { dash: "", cap: "butt" };
}

/**
 * A cable's label, the way Topology Bench sets it: dark words with a
 * halo, beside the line rather than boxed on it — on the outside of a
 * curve — so the weight pill can keep the middle.
 */
function cableLabel(link: LinkElement, geometry: LinkGeometry, background: string): string {
  const path = pathWalker(furniturePath(link, geometry));
  const mid = path.at(geometry.centreAt ?? path.length / 2);
  // On a curve the words go on the outside of the bow; on anything else,
  // to the same side of the line Topology Bench puts them.
  let away = mid.normal;
  if (link.router === "curve") {
    const first = geometry.points[0]!;
    const last = geometry.points[geometry.points.length - 1]!;
    const bow = { x: mid.x - (first.x + last.x) / 2, y: mid.y - (first.y + last.y) / 2 };
    const length = Math.hypot(bow.x, bow.y);
    if (length > 1) away = { x: bow.x / length, y: bow.y / length };
  }
  const x = mid.x + away.x * 13;
  const y = mid.y + away.y * 13 + 4;
  const at = `x="${round(x)}" y="${round(y)}" text-anchor="middle" font-size="12" font-weight="600"`;
  return (
    `<text ${at} fill="${escapeHtml(background)}" stroke="${escapeHtml(background)}" stroke-width="3.5" stroke-linejoin="round">${escapeHtml(link.label)}</text>` +
    `<text ${at} fill="#1B2A3A">${escapeHtml(link.label)}</text>`
  );
}

function renderLink(link: LinkElement, diagram: Diagram, interactive: boolean): string {
  const geometry = linkGeometry(link, diagram);
  const d = linkPath(link, geometry);
  // Round caps turn a near-zero dash into a dot, which is what the
  // dotted and dash-dot patterns rely on.
  const cable = cableStroke(link);
  const pattern = cable ? cable.dash : dashArray(link.dash, link.strokeWidth);
  const dash = pattern ? ` stroke-dasharray="${pattern}"` : "";
  const parts = [
    interactive
      ? `<path d="${d}" fill="none" stroke="transparent" stroke-width="14" stroke-linecap="round" />`
      : "",
    `<path d="${d}" fill="none" stroke="${escapeHtml(link.stroke)}" stroke-width="${link.strokeWidth}" ` +
      `stroke-linecap="${cable ? cable.cap : "round"}" stroke-linejoin="round"${dash} />`,
    arrowhead(link.arrowEnd, geometry.points[geometry.points.length - 1]!, geometry.endDir, link.stroke, link.strokeWidth),
    arrowhead(link.arrowStart, geometry.points[0]!, geometry.startDir, link.stroke, link.strokeWidth),
  ];

  const furniture = linkFurniture(link, geometry, diagram.canvas.background);
  const label = link.cable && link.label ? cableLabel(link, geometry, diagram.canvas.background) : "";
  if (furniture || label) parts.push(`<g font-family="${CABLE_FONT}">${furniture}${label}</g>`);

  if (link.label && !link.cable) {
    const width = textWidth(link.label, link.fontSize) + 10;
    // A weight takes the middle of the line, so the words step aside.
    const lift = link.weight.trim() ? link.fontSize + 8 : 0;
    const mx = geometry.mid.x;
    const my = geometry.mid.y - lift;
    parts.push(
      `<rect x="${round(mx - width / 2)}" y="${round(my - link.fontSize * 0.85)}" ` +
        `width="${round(width)}" height="${round(link.fontSize * 1.7)}" rx="4" ` +
        `fill="${escapeHtml(diagram.canvas.background)}" opacity="0.92" />`,
      `<text x="${round(mx)}" y="${round(my + link.fontSize * 0.35)}" ` +
        `text-anchor="middle" font-size="${link.fontSize}" fill="${escapeHtml(link.stroke)}">${escapeHtml(link.label)}</text>`,
    );
  }
  return wrap(link.id, "link", parts.join(""), interactive);
}

function wrap(id: string, kind: string, body: string, interactive: boolean): string {
  return interactive
    ? `<g data-id="${id}" data-kind="${kind}" class="el el--${kind}">${body}</g>`
    : `<g class="el el--${kind}">${body}</g>`;
}

/* ------------------------------------------------------------------ *
 * Scene
 * ------------------------------------------------------------------ */

/**
 * A suffix that keeps one drawing's defs from clashing with another's.
 *
 * Several diagrams land in the same saved page, and an id defined twice
 * means the second drawing quietly uses the first one's filter. Element
 * ids are already unique across the document, so the first one names
 * the drawing — and does so the same way every time, which keeps saving
 * an unchanged note a no-op.
 */
function scope(diagram: Diagram): string {
  return diagram.elements[0]?.id ?? "0";
}

/** The paint a canvas fills its grid with, matching what sceneDefs emits. */
export function gridFill(diagram: Diagram): string {
  return `url(#noter-grid-${scope(diagram)})`;
}

export function sceneDefs(diagram: Diagram): string {
  const key = scope(diagram);
  const grid = diagram.canvas.showGrid
    ? `<pattern id="noter-grid-${key}" width="${diagram.canvas.grid * 5}" height="${diagram.canvas.grid * 5}" patternUnits="userSpaceOnUse">` +
      `<path d="M ${diagram.canvas.grid * 5} 0 L 0 0 0 ${diagram.canvas.grid * 5}" fill="none" stroke="#e2e8f0" stroke-width="1" />` +
      `</pattern>`
    : "";
  const shadow = diagram.elements.some(
    (element) => (element.kind === "node" || element.kind === "entity") && element.shadow,
  )
    ? `<filter id="noter-shadow-${key}" x="-30%" y="-30%" width="160%" height="160%">` +
      `<feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#0f172a" flood-opacity="0.16" />` +
      `</filter>`
    : "";
  return grid || shadow ? `<defs>${grid}${shadow}</defs>` : "";
}

export function sceneBody(diagram: Diagram, options: RenderOptions = {}): string {
  const interactive = options.interactive ?? false;
  const { zones, racks, links, fronts, legends } = layered(diagram);
  return (
    `<g class="layer layer--zones">${zones.map((zone) => renderZone(zone, interactive)).join("")}</g>` +
    `<g class="layer layer--racks">${racks
      .map((rack) => wrap(rack.id, "rack", renderRackBody(rack, interactive), interactive))
      .join("")}</g>` +
    `<g class="layer layer--links">${links.map((link) => renderLink(link, diagram, interactive)).join("")}</g>` +
    `<g class="layer layer--nodes">${fronts
      .map((element) =>
        element.kind === "node"
          ? renderNode(element, interactive, scope(diagram), diagram.canvas.background)
          : element.kind === "entity"
            ? renderEntity(element, interactive, scope(diagram))
            : renderText(element, interactive),
      )
      .join("")}</g>` +
    `<g class="layer layer--legends">${legends
      .map((legend) => renderLegend(legend, interactive))
      .join("")}</g>`
  );
}

export function renderDiagram(diagram: Diagram, options: RenderOptions = {}): string {
  const { width, height, background, showGrid } = diagram.canvas;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-scene" viewBox="0 0 ${width} ${height}" ` +
    `width="${width}" height="${height}" font-family="${FONT_STACK}">` +
    sceneDefs(diagram) +
    `<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeHtml(background)}" />` +
    (showGrid
      ? `<rect x="0" y="0" width="${width}" height="${height}" fill="url(#noter-grid-${scope(diagram)})" />`
      : "") +
    sceneBody(diagram, options) +
    `</svg>`
  );
}
