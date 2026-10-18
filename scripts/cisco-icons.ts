/**
 * Cisco's own topology artwork, read out of the Visio stencils in
 * `samples/`.
 *
 * `Visio-Cisco-Stencils-Metric-V1.zip` holds a stencil per product
 * area; `Cisco_All-Icons_V-1_m.vssx` holds every one of them. A stencil
 * is an OPC package — a zip of XML — and each master in it is a tree of
 * shapes whose geometry is stored as fractions of the shape's own box,
 * with only three row types in the whole library: `RelMoveTo`,
 * `RelLineTo` and `RelCubBezTo`. Nothing is rotated or flipped. That
 * makes the conversion to SVG a straight walk of the tree.
 *
 * The Visio stencils are the only vector copy in `samples/`, which is
 * what a note that prints wants first. The PowerPoint library beside
 * them covers different kit and is read by `pptx-icons.ts` instead,
 * raster and all; the JPEG set is 294 small CMYK rasters and is used
 * by nothing.
 *
 * Used by `scripts/build-icons.ts`; see the `CISCO_SET` catalogue there
 * for which masters are actually shipped.
 */
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

/* ------------------------------------------------------------------ *
 * Zip
 *
 * The stencils are a zip inside a zip, so rather than shelling out to
 * `unzip` twice this reads the central directory itself. Only the two
 * methods the packages actually use are handled: stored and deflate.
 * ------------------------------------------------------------------ */

export function unzip(archive: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  // End of central directory: scan back for its signature.
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("not a zip file");
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);

  for (let i = 0; i < count; i += 1) {
    if (archive.readUInt32LE(at) !== 0x02014b50) break;
    const method = archive.readUInt16LE(at + 10);
    const compressed = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const offset = archive.readUInt32LE(at + 42);
    const name = archive.toString("utf8", at + 46, at + 46 + nameLength);

    // The local header repeats the name and extra fields, at its own lengths.
    const localName = archive.readUInt16LE(offset + 26);
    const localExtra = archive.readUInt16LE(offset + 28);
    const start = offset + 30 + localName + localExtra;
    const raw = archive.subarray(start, start + compressed);
    if (!name.endsWith("/")) {
      files.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw));
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

/* ------------------------------------------------------------------ *
 * A very small XML reader
 *
 * Visio's XML is machine-written and shallow: elements, attributes, no
 * CDATA and no mixed content that matters here. A tag scanner with a
 * stack is enough, and keeps this script dependency-free.
 * ------------------------------------------------------------------ */

interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}

function parseXml(source: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [] };
  const stack: Node[] = [root];
  const tags = /<([?!/]?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>/g;
  let match: RegExpExecArray | null;
  while ((match = tags.exec(source))) {
    const [, prefix, tag, attrText, selfClosing] = match;
    if (prefix === "?" || prefix === "!") continue;
    if (prefix === "/") {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    const pairs = /([A-Za-z_][\w.:-]*)\s*=\s*"([^"]*)"/g;
    let pair: RegExpExecArray | null;
    while ((pair = pairs.exec(attrText ?? ""))) attrs[pair[1]!] = pair[2]!;
    const node: Node = { tag: tag!, attrs, children: [] };
    stack[stack.length - 1]!.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

function child(node: Node, tag: string): Node | undefined {
  return node.children.find((entry) => entry.tag === tag);
}

function childrenOf(node: Node, tag: string): Node[] {
  return node.children.filter((entry) => entry.tag === tag);
}

/** Every `<Cell N="…" V="…">` directly inside a shape, by name. */
function cells(shape: Node): Record<string, string> {
  const found: Record<string, string> = {};
  for (const entry of shape.children) {
    if (entry.tag === "Cell" && entry.attrs.N) found[entry.attrs.N] = entry.attrs.V ?? "";
  }
  return found;
}

function numberOf(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/* ------------------------------------------------------------------ *
 * Shapes to paths
 * ------------------------------------------------------------------ */

interface Piece {
  d: string;
  fill: string;
  stroke: string;
  strokeWidth: number;
}

/** Visio measures in inches with y running up; SVG wants neither. */
interface Frame {
  /** Origin of the shape's own coordinates, in master coordinates. */
  x: number;
  y: number;
}

function geometryPath(
  section: Node,
  origin: Frame,
  width: number,
  height: number,
  place: (x: number, y: number) => string,
): string {
  const parts: string[] = [];
  const at = (relX: number, relY: number): string =>
    place(origin.x + relX * width, origin.y + relY * height);

  for (const row of childrenOf(section, "Row")) {
    const value = cells(row);
    const x = numberOf(value.X, 0);
    const y = numberOf(value.Y, 0);
    switch (row.attrs.T) {
      case "RelMoveTo":
        parts.push(`M ${at(x, y)}`);
        break;
      case "RelLineTo":
        parts.push(`L ${at(x, y)}`);
        break;
      case "RelCubBezTo":
        parts.push(
          `C ${at(numberOf(value.A, 0), numberOf(value.B, 0))} ` +
            `${at(numberOf(value.C, 0), numberOf(value.D, 0))} ${at(x, y)}`,
        );
        break;
      default:
        break;
    }
  }
  return parts.join(" ");
}

function walk(shape: Node, parent: Frame, place: (x: number, y: number) => string, out: Piece[]): void {
  const value = cells(shape);
  const width = numberOf(value.Width, 0);
  const height = numberOf(value.Height, 0);
  const origin: Frame = {
    x: parent.x + numberOf(value.PinX, 0) - numberOf(value.LocPinX, 0),
    y: parent.y + numberOf(value.PinY, 0) - numberOf(value.LocPinY, 0),
  };

  const subpaths: string[] = [];
  for (const section of shape.children) {
    if (section.tag !== "Section" || section.attrs.N !== "Geometry") continue;
    const flags = cells(section);
    if (flags.NoShow === "1") continue;
    const d = geometryPath(section, origin, width, height, place);
    if (d) subpaths.push(d);
    // A geometry section carries its own fill and line switches; the
    // library only ever varies them per shape, so the first wins.
    if (subpaths.length === 1) {
      const noFill = flags.NoFill === "1";
      const noLine = flags.NoLine === "1" || value.LinePattern === "0";
      out.push({
        d: "",
        fill: noFill ? "none" : (value.FillForegnd ?? "none"),
        stroke: noLine ? "none" : (value.LineColor ?? "none"),
        strokeWidth: numberOf(value.LineWeight, 0),
      });
    }
  }
  if (subpaths.length) out[out.length - 1]!.d = subpaths.join(" ");

  const nested = child(shape, "Shapes");
  if (nested) for (const inner of childrenOf(nested, "Shape")) walk(inner, origin, place, out);
}

export interface CiscoArt {
  name: string;
  viewBox: string;
  body: string;
}

/** How wide, in user units, a converted icon's viewBox comes out. */
const SPAN = 100;

function convert(master: string): CiscoArt | null {
  const root = parseXml(master);
  const contents = child(root, "MasterContents");
  const top = contents && child(contents, "Shapes");
  const shape = top && childrenOf(top, "Shape")[0];
  if (!shape) return null;

  const value = cells(shape);
  const width = numberOf(value.Width, 0);
  const height = numberOf(value.Height, 0);
  if (!width || !height) return null;
  const scale = SPAN / Math.max(width, height);

  // The master's own box is the frame: everything inside is measured
  // from its lower-left corner, and y is turned over for SVG.
  const origin = {
    x: numberOf(value.PinX, 0) - numberOf(value.LocPinX, 0),
    y: numberOf(value.PinY, 0) - numberOf(value.LocPinY, 0),
  };
  // One decimal on a 100-unit grid: a tenth of a percent of the icon,
  // and a fifth off the size of the generated file.
  const trim = (n: number): string => String(Math.round(n * 10) / 10);
  const place = (x: number, y: number): string =>
    `${trim((x - origin.x) * scale)} ${trim((height - (y - origin.y)) * scale)}`;

  const pieces: Piece[] = [];
  walk(shape, { x: 0, y: 0 }, place, pieces);

  const body = pieces
    .filter((piece) => piece.d && (piece.fill !== "none" || piece.stroke !== "none"))
    .map((piece) => {
      const stroke =
        piece.stroke === "none"
          ? ""
          : ` stroke="${piece.stroke}" stroke-width="${trim(piece.strokeWidth * scale)}"` +
            ` stroke-linejoin="round"`;
      return `<path d="${piece.d}" fill="${piece.fill}"${stroke} />`;
    })
    .join("");
  if (!body) return null;

  return {
    name: value.Name ?? "",
    viewBox: `0 0 ${trim(width * scale)} ${trim(height * scale)}`,
    body,
  };
}

/* ------------------------------------------------------------------ *
 * The stencil
 * ------------------------------------------------------------------ */

const STENCIL_ZIP = "Visio-Cisco-Stencils-Metric-V1.zip";
const ALL_ICONS = "Stencil-Metric/Cisco_All-Icons_V-1_m.vssx";

/**
 * Every master in the all-icons stencil, keyed by the name Visio shows
 * in its shape browser ("Layer 3 Switch", "Firewall v2", …).
 */
export function readCiscoStencil(samplesDir: string): Map<string, CiscoArt> {
  const outer = unzip(readFileSync(`${samplesDir}/${STENCIL_ZIP}`));
  const stencil = outer.get(ALL_ICONS);
  if (!stencil) throw new Error(`${ALL_ICONS} is missing from ${STENCIL_ZIP}`);
  const files = unzip(stencil);

  const mastersXml = files.get("visio/masters/masters.xml");
  const relsXml = files.get("visio/masters/_rels/masters.xml.rels");
  if (!mastersXml || !relsXml) throw new Error("the stencil carries no masters");

  const targets = new Map<string, string>();
  for (const rel of childrenOf(child(parseXml(relsXml.toString("utf8")), "Relationships")!, "Relationship")) {
    if (rel.attrs.Id && rel.attrs.Target) targets.set(rel.attrs.Id, rel.attrs.Target);
  }

  const art = new Map<string, CiscoArt>();
  const masters = child(parseXml(mastersXml.toString("utf8")), "Masters");
  for (const master of childrenOf(masters!, "Master")) {
    const name = master.attrs.NameU;
    const rel = child(master, "Rel")?.attrs["r:id"];
    const target = rel ? targets.get(rel) : undefined;
    const file = target ? files.get(`visio/masters/${target}`) : undefined;
    if (!name || !file || art.has(name)) continue;
    const converted = convert(file.toString("utf8"));
    if (converted) art.set(name, { ...converted, name });
  }
  return art;
}
