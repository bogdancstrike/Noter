import type { Look } from "./personalize";
import type { ExportPreset } from "./exportpresets";
import type { LibrarySearchResult, SearchOptions } from "./search";
import type { PathMask } from "./glob";
import type { ItemRef, NoteKey } from "./itemref";
import type { LinkOccurrence, WorkspaceGraph, WorkspaceGraphOptions } from "./workspaceindex";
import type { SavedPaneLayout } from "./panes";
import type { PageFact, TextHit } from "./workspacequery";

/* ------------------------------------------------------------------ *
 * A note is a document: pages of blocks.
 *
 * Most blocks hold text — headings, paragraphs, lists, tables. One of
 * them holds a diagram. Everything is plain JSON so the whole document
 * can ride along inside the HTML file it saves to.
 * ------------------------------------------------------------------ */

/** 4: a link's address is escaped once (oldnotes.ts). */
export const DOC_VERSION = 4;

/** Saved documents are HTML files; the double extension marks ours. */
export const FILE_EXT = ".noter.html";
/**
 * The app's own extension: the same self-contained file as `.noter.html`
 * (the whole document, every feature, pictures inline), named so the
 * desktop opens it in Noter rather than a browser.
 */
export const NOTER_EXT = ".noter";

/**
 * Inline text, as a small subset of HTML: b, i, u, s, code, a, br.
 * Anything else is stripped on the way in — see `shared/richtext.ts`.
 */
export type RichText = string;

/* ------------------------------------------------------------------ *
 * Diagrams
 * ------------------------------------------------------------------ */

/**
 * Box outlines a node can be drawn with. `bare` is icon/text only.
 *
 * The last eight are BPMN's own: the three events, the three gateways,
 * a subprocess and a text annotation. Everything else BPMN asks for is
 * already here — a task is `round`, a data object is `note`, a data
 * store is `cylinder`, and a pool or a lane is a zone with a title bar.
 */
export type NodeShape =
  | "rect"
  | "round"
  | "stadium"
  | "ellipse"
  | "circle"
  | "diamond"
  | "hexagon"
  | "parallelogram"
  | "cylinder"
  | "document"
  | "note"
  | "cloud"
  | "event-start"
  | "event-intermediate"
  | "event-end"
  | "gateway-x"
  | "gateway-plus"
  | "gateway-o"
  | "subprocess"
  | "annotation"
  | "bare";

export const NODE_SHAPES: NodeShape[] = [
  "rect",
  "round",
  "stadium",
  "ellipse",
  "circle",
  "diamond",
  "hexagon",
  "parallelogram",
  "cylinder",
  "document",
  "note",
  "cloud",
  "event-start",
  "event-intermediate",
  "event-end",
  "gateway-x",
  "gateway-plus",
  "gateway-o",
  "subprocess",
  "annotation",
  "bare",
];

export const SHAPE_LABEL: Record<NodeShape, string> = {
  rect: "Rectangle",
  round: "Rounded",
  stadium: "Stadium (start/end)",
  ellipse: "Ellipse",
  circle: "Circle",
  diamond: "Decision",
  hexagon: "Preparation",
  parallelogram: "Data",
  cylinder: "Database",
  document: "Document",
  note: "Note",
  cloud: "Cloud",
  "event-start": "Start event",
  "event-intermediate": "Intermediate event",
  "event-end": "End event",
  "gateway-x": "Exclusive gateway",
  "gateway-plus": "Parallel gateway",
  "gateway-o": "Inclusive gateway",
  subprocess: "Subprocess",
  annotation: "Annotation",
  bare: "No outline",
};

/** Where an icon sits inside a node. */
export type IconPlacement = "top" | "left" | "background" | "only";

/**
 * Which side of a node a link attaches to. `auto` picks the nearest.
 * An endpoint carrying an `anchor` overrides this and lands exactly
 * where the anchor says.
 */
export type Port = "auto" | "top" | "right" | "bottom" | "left";

export const PORTS: Port[] = ["auto", "top", "right", "bottom", "left"];

/**
 * How a link's line gets from one end to the other. `zigzag` is the
 * lightning jog a WAN or leased circuit is drawn with.
 */
export type Router = "straight" | "orthogonal" | "curve" | "zigzag";

export const ROUTERS: Router[] = ["straight", "orthogonal", "curve", "zigzag"];

export const ROUTER_LABEL: Record<Router, string> = {
  straight: "Straight",
  orthogonal: "Right-angled",
  curve: "Curved",
  zigzag: "WAN zigzag",
};

/**
 * What a link wears at its ends. The last five are the crow's foot
 * cardinalities an entity relationship diagram is read by: a bar is
 * one, a foot is many, and a circle in front of either makes it
 * optional.
 */
export type Arrow =
  | "none"
  | "arrow"
  | "open"
  | "dot"
  | "diamond"
  | "circle"
  | "cross"
  | "bar"
  | "one-one"
  | "zero-one"
  | "many"
  | "one-many"
  | "zero-many";

export const ARROWS: Arrow[] = [
  "none",
  "arrow",
  "open",
  "dot",
  "circle",
  "diamond",
  "cross",
  "bar",
  "one-one",
  "zero-one",
  "many",
  "one-many",
  "zero-many",
];

export const ARROW_LABEL: Record<Arrow, string> = {
  none: "None",
  arrow: "Arrow",
  open: "Open arrow",
  dot: "Dot",
  circle: "Circle",
  diamond: "Diamond",
  cross: "Cross",
  bar: "Bar",
  "one-one": "One and only one",
  "zero-one": "Zero or one",
  many: "Many",
  "one-many": "One or many",
  "zero-many": "Zero or many",
};

/**
 * How a link's line is drawn. Network diagrams lean on this: a solid
 * line is ethernet, a dashed one a logical or wireless hop, dotted a
 * serial run, and so on. The patterns are in `DASH_ARRAY`.
 */
export type LinkDash = "solid" | "dashed" | "dotted" | "dashdot" | "long";

export const LINK_DASHES: LinkDash[] = ["solid", "dashed", "dotted", "dashdot", "long"];

export const DASH_LABEL: Record<LinkDash, string> = {
  solid: "Solid",
  dashed: "Dashed",
  dotted: "Dotted",
  dashdot: "Dash-dot",
  long: "Long dash",
};

export type Align = "left" | "center" | "right";

interface BoxBase {
  id: string;
  /** Top-left corner in diagram coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Group this element belongs to, if any. Groups move as one. */
  group: string | null;
  /**
   * Pinned in place: the studio will not move, resize, nudge or delete
   * it until it is unlocked. Absent means unlocked.
   */
  locked?: boolean;
}

/**
 * A box in a diagram. It can carry a heading, body text, an icon, or any
 * combination: "node", "node with text" and "icon node" are the same
 * element wearing different clothes.
 */
export interface NodeElement extends BoxBase {
  kind: "node";
  shape: NodeShape;
  label: string;
  text: string;
  /** Icon id from the bundled sets, e.g. `lucide:server` or `aws:lambda`. */
  icon: string | null;
  iconPlacement: IconPlacement;
  iconSize: number;
  /** Icon colour. `null` follows the node's own line colour. */
  iconColor: string | null;
  fill: string;
  stroke: string;
  strokeWidth: number;
  dashed: boolean;
  radius: number;
  textColor: string;
  fontSize: number;
  align: Align;
  opacity: number;
  shadow: boolean;
  /**
   * A network device's state, the way a management console shows it.
   * An icon that has its own drawing for the state wears that; any
   * other picture is recoloured to the state's colour. `default` is the
   * icon as drawn.
   */
  status: DeviceStatus;
}

/** Device states, in Topology Bench's order. */
export type DeviceStatus =
  | "default"
  | "normal"
  | "minor"
  | "major"
  | "critical"
  | "warning"
  | "unknown"
  | "admindown"
  | "unmanaged"
  | "unreachable";

export const DEVICE_STATUSES: DeviceStatus[] = [
  "default",
  "normal",
  "minor",
  "major",
  "critical",
  "warning",
  "unknown",
  "admindown",
  "unmanaged",
  "unreachable",
];

export const DEVICE_STATUS_LABEL: Record<DeviceStatus, string> = {
  default: "Default",
  normal: "Normal",
  minor: "Minor",
  major: "Major",
  critical: "Critical",
  warning: "Warning",
  unknown: "Unknown",
  admindown: "Admin down",
  unmanaged: "Unmanaged",
  unreachable: "Unreachable",
};

/** The colour a state recolours an icon with when it has no drawing of its own. */
export const DEVICE_STATUS_COLOR: Record<Exclude<DeviceStatus, "default">, string> = {
  normal: "#4CAF32",
  minor: "#EFAE2C",
  major: "#EC7A2A",
  critical: "#D5333A",
  warning: "#28C3BF",
  unknown: "#3F7FD0",
  admindown: "#A5653B",
  unmanaged: "#C4AD55",
  unreachable: "#A4AAB0",
};

/** A caption inside a diagram. Prose lives in text blocks, not here. */
export interface DiagramTextElement extends BoxBase {
  kind: "text";
  text: string;
  fontSize: number;
  color: string;
  align: Align;
  bold: boolean;
  italic: boolean;
  lineHeight: number;
}

/**
 * How a zone wears its label: tucked in a corner, or on a solid band
 * across the top — the way a datacentre or a site is boxed off in a
 * network drawing.
 */
export type ZoneStyle = "corner" | "titlebar";

export const ZONE_STYLES: ZoneStyle[] = ["corner", "titlebar"];

export type ZoneShape = "rect" | "ellipse";

export const ZONE_SHAPES: ZoneShape[] = ["rect", "ellipse"];

/** A semi-transparent region drawn behind everything, with a label. */
export interface ZoneElement extends BoxBase {
  kind: "zone";
  label: string;
  style: ZoneStyle;
  fill: string;
  stroke: string;
  dashed: boolean;
  radius: number;
  /** 0..1, applied to the fill only so the label stays readable. */
  opacity: number;
  labelColor: string;
  fontSize: number;
  /** A rectangle, or an ellipse drawn inside the same box. */
  shape: ZoneShape;
  /**
   * A firewall zone's security level, 0 to 100, printed as a pill
   * beside the label. Blank prints nothing.
   */
  security: string;
}

/** A spot on a box, as a fraction of it. 0,0 is the top-left corner. */
export interface Anchor {
  x: number;
  y: number;
}

export interface Endpoint {
  /**
   * Attached node or entity, or null for an endpoint pinned to the
   * diagram.
   */
  nodeId: string | null;
  port: Port;
  /**
   * Exactly where on the box the line lands, as a fraction of it. Set
   * by dropping the end on a precise spot; it outranks `port`, and is
   * null when the side is enough.
   */
  anchor: Anchor | null;
  /** Field of an entity the line lands on, for an ERD. */
  field: string | null;
  /** Diagram coordinates. Only meaningful when `nodeId` is null. */
  x: number;
  y: number;
}

/** A point a link is dragged through, in diagram coordinates. */
export interface Waypoint {
  x: number;
  y: number;
}

export interface LinkElement {
  kind: "link";
  id: string;
  group: string | null;
  from: Endpoint;
  to: Endpoint;
  /**
   * Midpoints the line is pulled through, in order. Every router
   * honours them: a straight line becomes a polyline, a right-angled
   * one turns at each of them, and a curve is drawn through them.
   */
  points: Waypoint[];
  router: Router;
  arrowStart: Arrow;
  arrowEnd: Arrow;
  label: string;
  stroke: string;
  strokeWidth: number;
  dash: LinkDash;
  fontSize: number;
  /**
   * The Packet Tracer cable this link is, or null for a plain line.
   * The look comes from the cable's preset when it is chosen; the id
   * itself is what names the ports and draws the fibre and clock marks.
   */
  cable: Cable | null;
  /** Port names at each end, e.g. GigabitEthernet0/1. Blank draws none. */
  fromPort: string;
  toPort: string;
  /** Link lights at both ends. `none` draws no lights at all. */
  status: LinkStatus;
  /** A routing cost or other weight, drawn as a pill at the middle. */
  weight: string;
  /** Which end of a serial link supplies the clock. */
  dce: "from" | "to";
  /** Draw the marks the cable implies: the fibre SM/MM tag, the DCE clock. */
  autoMarks: boolean;
  /** Markers placed along the line by hand. */
  marks: LinkMark[];
}

/**
 * Cables, in Packet Tracer's order. Serial is one cable here: which end
 * is DCE is the link's `dce`.
 */
export type Cable =
  | "console"
  | "straight"
  | "cross"
  | "fiber_sm"
  | "fiber_mm"
  | "phone"
  | "coax"
  | "serial"
  | "octal"
  | "ioe"
  | "usb";

export const CABLES: Cable[] = [
  "console",
  "straight",
  "cross",
  "fiber_sm",
  "fiber_mm",
  "phone",
  "coax",
  "serial",
  "octal",
  "ioe",
  "usb",
];

export const CABLE_LABEL: Record<Cable, string> = {
  console: "Console",
  straight: "Copper straight-through",
  cross: "Copper cross-over",
  fiber_sm: "Fibre single-mode",
  fiber_mm: "Fibre multi-mode",
  phone: "Phone",
  coax: "Coaxial",
  serial: "Serial",
  octal: "Octal",
  ioe: "IoE custom cable",
  usb: "USB",
};

export type LinkStatus = "none" | "up" | "down" | "blocking";

export const LINK_STATUSES: LinkStatus[] = ["none", "up", "down", "blocking"];

export const LINK_STATUS_LABEL: Record<LinkStatus, string> = {
  none: "No lights",
  up: "Up",
  down: "Down",
  blocking: "Blocking",
};

/** What a marker on a link is. */
export type LinkMarkKind = "clock" | "tag" | "glyph" | "arrow" | "icon";

export const LINK_MARK_KINDS: LinkMarkKind[] = ["tag", "glyph", "arrow", "clock", "icon"];

export const LINK_MARK_LABEL: Record<LinkMarkKind, string> = {
  tag: "Tag",
  glyph: "Symbol",
  arrow: "Arrow",
  clock: "Clock",
  icon: "Icon",
};

/**
 * Something drawn on a link: a text tag (10G, LACP, PoE), a symbol (a
 * lock, a VPN tunnel), a direction arrow, a clock, or any icon.
 */
export interface LinkMark {
  id: string;
  kind: LinkMarkKind;
  /** Where along the free part of the line, 0 at the start, 1 at the end. */
  t: number;
  /** Beside the line to its left (-1), on it (0), or to its right (1). */
  side: -1 | 0 | 1;
  /** Scale, 0.5 to 2.5. */
  size: number;
  /** Null takes the kind's own colour (an arrow takes the line's). */
  color: string | null;
  /** A tag's words. */
  text: string;
  /** A symbol's name, from `LINK_GLYPHS` in render.ts. */
  glyph: string;
  /** An icon id, for an icon mark. */
  icon: string | null;
  /** An arrow pointing back towards the start. */
  reverse: boolean;
}

/* ------------------------------------------------------------------ *
 * Entities
 *
 * The box an entity relationship diagram is drawn from: a name, and a
 * list of fields under it. Links between them carry crow's foot ends,
 * and either end can land on one field rather than the whole box.
 * ------------------------------------------------------------------ */

/** What a field is to its table. `pfk` is both at once. */
export type FieldKey = "none" | "pk" | "fk" | "pfk";

export const FIELD_KEYS: FieldKey[] = ["none", "pk", "fk", "pfk"];

export const FIELD_KEY_LABEL: Record<FieldKey, string> = {
  none: "Plain",
  pk: "Primary key",
  fk: "Foreign key",
  pfk: "Primary and foreign key",
};

export interface EntityField {
  id: string;
  name: string;
  /** Free text: whatever the schema calls it. Blank prints nothing. */
  type: string;
  key: FieldKey;
  /** Drawn as a NOT NULL marker beside the type. */
  required: boolean;
}

export interface EntityElement extends BoxBase {
  kind: "entity";
  name: string;
  /** A line under the name: the physical table, or a short note. */
  note: string;
  fields: EntityField[];
  fill: string;
  headerFill: string;
  headerText: string;
  stroke: string;
  textColor: string;
  fontSize: number;
  radius: number;
  shadow: boolean;
}

/** One line of a legend: a sample of the line, and what it means. */
export interface LegendEntry {
  id: string;
  label: string;
  stroke: string;
  strokeWidth: number;
  dash: LinkDash;
  router: Router;
}

/**
 * The key to a drawing. In a network diagram the line styles carry as
 * much meaning as the boxes, so the legend is an element in its own
 * right rather than something drawn by hand out of captions.
 */
export interface LegendElement extends BoxBase {
  kind: "legend";
  title: string;
  entries: LegendEntry[];
  fill: string;
  stroke: string;
  textColor: string;
  fontSize: number;
}

/* ------------------------------------------------------------------ *
 * Racks
 *
 * An equipment cabinet seen from the front: a column of rack units,
 * numbered from the bottom as the industry does, with devices mounted
 * in it, each a whole number of units tall, and what each one is
 * written beside it. The drawing is computed from that list (see
 * `shared/rack.ts`), so a device is moved by changing its unit rather
 * than by dragging a box about.
 * ------------------------------------------------------------------ */

export type RackDeviceKind =
  | "server"
  | "storage"
  | "switch"
  | "patch"
  | "router"
  | "firewall"
  | "ups"
  | "pdu"
  | "monitor"
  | "keyboard"
  | "shelf"
  | "cables"
  | "blank";

export const RACK_DEVICE_KINDS: RackDeviceKind[] = [
  "server",
  "storage",
  "switch",
  "patch",
  "router",
  "firewall",
  "ups",
  "pdu",
  "monitor",
  "keyboard",
  "shelf",
  "cables",
  "blank",
];

export const RACK_DEVICE_LABEL: Record<RackDeviceKind, string> = {
  server: "Server",
  storage: "Storage array",
  switch: "Switch",
  patch: "Patch panel",
  router: "Router",
  firewall: "Firewall",
  ups: "UPS",
  pdu: "Power strip (PDU)",
  monitor: "Display",
  keyboard: "Keyboard drawer",
  shelf: "Shelf",
  cables: "Cable manager",
  blank: "Blanking panel",
};

export interface RackItem {
  id: string;
  label: string;
  kind: RackDeviceKind;
  /** The lowest unit it fills, counting from 1 at the bottom. */
  unit: number;
  /** How many units tall it is. */
  size: number;
  /** A tint for its face, or null for the kind's own look. */
  color: string | null;
}

export type RackLabelSide = "right" | "left" | "none";

export const RACK_LABEL_SIDES: RackLabelSide[] = ["right", "left", "none"];

export interface RackElement extends BoxBase {
  kind: "rack";
  /** Printed above the cabinet; blank prints nothing. */
  title: string;
  /** How many units tall the cabinet is inside. */
  units: number;
  /** Unit numbers down the rails. */
  numbering: boolean;
  /** Which side the devices' names are written on. */
  labelSide: RackLabelSide;
  /** How much of the element's width the names take. */
  labelWidth: number;
  /** A thin line from each name to its device. */
  leaders: boolean;
  items: RackItem[];
  /** The cabinet's own colour. */
  frame: string;
  textColor: string;
  fontSize: number;
}

export type DiagramElement =
  | NodeElement
  | DiagramTextElement
  | ZoneElement
  | LinkElement
  | LegendElement
  | EntityElement
  | RackElement;

export interface DiagramCanvas {
  width: number;
  height: number;
  background: string;
  /** Grid pitch in diagram units. Also the snap step. */
  grid: number;
  showGrid: boolean;
  snap: boolean;
  /** Keep the canvas just big enough for what is on it. */
  autoFit: boolean;
}

export interface Diagram {
  canvas: DiagramCanvas;
  elements: DiagramElement[];
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

export type BlockKind =
  | "heading"
  | "paragraph"
  | "list"
  | "table"
  | "quote"
  | "code"
  | "divider"
  | "diagram"
  | "image"
  | "sequence"
  | "cover"
  | "contents"
  | "timeline"
  | "project"
  | "embed"
  | "base"
  | "canvas"
  | "graph"
  | "board"
  | "plugin";

export interface HeadingBlock {
  kind: "heading";
  id: string;
  level: 1 | 2 | 3;
  html: RichText;
}

export interface ParagraphBlock {
  kind: "paragraph";
  id: string;
  html: RichText;
}

/** `plain` is a list with no markers: indented lines that still nest. */
export type ListStyle = "bullet" | "ordered" | "todo" | "plain";

export const LIST_STYLES: ListStyle[] = ["bullet", "ordered", "todo", "plain"];

export interface ListItem {
  id: string;
  html: RichText;
  /** Nesting depth, 0 to 3. */
  indent: number;
  done: boolean;
}

export interface ListBlock {
  kind: "list";
  id: string;
  style: ListStyle;
  items: ListItem[];
}

export interface TableCell {
  id: string;
  html: RichText;
}

export interface TableRow {
  id: string;
  cells: TableCell[];
}

/**
 * How a table is dressed. A document that prints is mostly definition
 * lists and record tables, so those get their own looks rather than a
 * grid of boxes.
 */
export type TableStyle = "grid" | "records" | "flat" | "rows";

export const TABLE_STYLES: TableStyle[] = ["grid", "records", "flat", "rows"];

export const TABLE_STYLE_LABEL: Record<TableStyle, string> = {
  grid: "Grid",
  records: "Records",
  flat: "Definitions",
  rows: "Rows",
};

export interface TableBlock {
  kind: "table";
  id: string;
  /** Treat the first row as a header. */
  header: boolean;
  style: TableStyle;
  rows: TableRow[];
}

export interface QuoteBlock {
  kind: "quote";
  id: string;
  html: RichText;
  cite: string;
}

export interface CodeBlock {
  kind: "code";
  id: string;
  text: string;
  language: string;
  /**
   * Diagram languages only (Mermaid, PlantUML, C4/Structurizr; see
   * `diagramLanguage` in mdinput.ts): the last good render, light
   * theme, cached by the editor so the saved file and print show the
   * diagram without running a renderer. Kept only if it is a clean SVG.
   */
  svg?: string;
  /** Diagram languages only: show the diagram without its source. */
  hideSource?: boolean;
}

export interface DividerBlock {
  kind: "divider";
  id: string;
}

export interface DiagramBlock {
  kind: "diagram";
  id: string;
  caption: string;
  diagram: Diagram;
}

/**
 * A picture.
 *
 * `src` is a `data:` URI: the note is one file, so a picture dropped
 * into it has to travel inside it rather than point at somewhere on
 * the machine it was written on. `normalizeBlock` drops any other
 * scheme but `http(s)` and `file`, which are only ever there because
 * an imported document brought them.
 */
export interface ImageBlock {
  kind: "image";
  id: string;
  src: string;
  alt: string;
  caption: string;
  /** Width as a percentage of the text column, 10 to 100. */
  width: number;
  align: Align;
  /** Rounded corners, in pixels. */
  radius: number;
  /** A hairline round the picture, for a screenshot on white. */
  border: boolean;
}

/* ------------------------------------------------------------------ *
 * Sequence diagrams
 *
 * A different kind of drawing from the ones on a canvas: nothing here
 * has a position. Lifelines run left to right in the order they are
 * listed, time runs down, and every measurement is worked out from the
 * content by `shared/sequence.ts`. Editing one is editing a list, not
 * dragging boxes, so it lives in a block of its own rather than in the
 * diagram studio.
 * ------------------------------------------------------------------ */

/** How a lifeline's head is drawn. The last four are UML's stereotypes. */
export type ActorKind = "participant" | "actor" | "boundary" | "control" | "entity" | "database";

export const ACTOR_KINDS: ActorKind[] = [
  "participant",
  "actor",
  "boundary",
  "control",
  "entity",
  "database",
];

export const ACTOR_KIND_LABEL: Record<ActorKind, string> = {
  participant: "Participant",
  actor: "Actor",
  boundary: "Boundary",
  control: "Control",
  entity: "Entity",
  database: "Database",
};

export interface SequenceActor {
  id: string;
  name: string;
  kind: ActorKind;
  /** What the head is filled with. The lifeline follows it. */
  color: string;
}

/**
 * What a message means, and so how its line is drawn: a filled head
 * for a call, an open one for a signal, a dashed line for the answer,
 * and the two that start and end a lifeline.
 */
export type MessageKind = "sync" | "async" | "reply" | "create" | "destroy";

export const MESSAGE_KINDS: MessageKind[] = ["sync", "async", "reply", "create", "destroy"];

export const MESSAGE_KIND_LABEL: Record<MessageKind, string> = {
  sync: "Call",
  async: "Signal",
  reply: "Reply",
  create: "Create",
  destroy: "Destroy",
};

export interface SequenceMessage {
  kind: "message";
  id: string;
  from: string;
  to: string;
  label: string;
  arrow: MessageKind;
  /** Open an activation bar on the receiver where this arrives. */
  activate: boolean;
  /** Close the sender's activation bar where this leaves. */
  deactivate: boolean;
}

/** Where a note sits relative to the lifelines it names. */
export type NoteSide = "left" | "right" | "over";

export const NOTE_SIDES: NoteSide[] = ["left", "right", "over"];

export interface SequenceNote {
  kind: "note";
  id: string;
  text: string;
  /** Lifelines it belongs to. `over` spans from the first to the last. */
  over: string[];
  side: NoteSide;
}

/** A labelled rule across the whole diagram: a phase, or a time jump. */
export interface SequenceDivider {
  kind: "divider";
  id: string;
  label: string;
}

/** The combined fragments UML boxes a run of messages in. */
export type FragmentKind = "alt" | "opt" | "loop" | "par" | "break" | "critical";

export const FRAGMENT_KINDS: FragmentKind[] = ["alt", "opt", "loop", "par", "break", "critical"];

export const FRAGMENT_LABEL: Record<FragmentKind, string> = {
  alt: "Alternative",
  opt: "Optional",
  loop: "Loop",
  par: "Parallel",
  break: "Break",
  critical: "Critical",
};

/**
 * One branch of a fragment: the `else` of an alt, one lane of a par.
 * A fragment that does not branch has exactly one of these.
 */
export interface SequenceSection {
  id: string;
  /** The guard, printed in brackets: "found", "x > 0", "for each row". */
  label: string;
  steps: SequenceStep[];
}

export interface SequenceFragment {
  kind: "fragment";
  id: string;
  frame: FragmentKind;
  label: string;
  sections: SequenceSection[];
}

export type SequenceStep =
  | SequenceMessage
  | SequenceNote
  | SequenceDivider
  | SequenceFragment;

export interface SequenceDiagram {
  actors: SequenceActor[];
  steps: SequenceStep[];
  /** Distance between lifelines, in diagram units. */
  spacing: number;
  /** Draw the activation bars at all. */
  activations: boolean;
  /** Number every message down the left margin. */
  numbered: boolean;
  background: string;
}

export interface SequenceBlock {
  kind: "sequence";
  id: string;
  caption: string;
  sequence: SequenceDiagram;
}

/** A label and a value, as the cover prints them side by side. */
export interface CoverField {
  id: string;
  label: string;
  value: string;
}

/**
 * The front page. It prints full bleed, with no running head and no
 * page number, and never counts towards the numbering.
 */
export interface CoverBlock {
  kind: "cover";
  id: string;
  title: RichText;
  subtitle: string;
  fields: CoverField[];
  /** The band of colour across the top. Empty for no band. */
  stripe: string;
}

export interface ContentsEntry {
  id: string;
  /** Section number as printed, e.g. "8.1.2". Blank for none. */
  number: string;
  text: string;
  /** 0 is a top-level entry; deeper entries are indented. */
  level: number;
  /**
   * The page it is on. Blank asks the printer to work it out, which
   * needs `target` to point at something.
   */
  page: string;
  /** Id of the page or heading block this entry points at. */
  target: string;
}

/** A table of contents, either written out or gathered from the note. */
export interface ContentsBlock {
  kind: "contents";
  id: string;
  title: string;
  /** Rebuild the entries from the note's own pages and headings. */
  auto: boolean;
  /** How deep the gathering goes: 1 pages only, 2 with headings, and so on. */
  depth: number;
  entries: ContentsEntry[];
}

export interface TimelineBar {
  id: string;
  label: string;
  /** Inclusive column indices, 0-based. */
  from: number;
  to: number;
  color: string;
}

export interface TimelineRow {
  id: string;
  label: string;
  bars: TimelineBar[];
}

/** A Gantt chart: named columns across the top, a bar per row. */
export interface TimelineBlock {
  kind: "timeline";
  id: string;
  columns: string[];
  /** Column to shade as "you are here", or null. */
  marker: number | null;
  rows: TimelineRow[];
  /** Width of the row-label column, in pixels. */
  labelWidth: number;
}

/* ------------------------------------------------------------------ *
 * Project plans
 *
 * A schedule the way Microsoft Project keeps one: an outline of tasks
 * with durations, links, constraints and resources, laid on a working
 * calendar. Dates are ISO `YYYY-MM-DD` strings and durations are whole
 * working days; `shared/project.ts` owns the arithmetic and the
 * scheduler, `shared/gantt.ts` draws it, `shared/mspdi.ts` reads and
 * writes MS Project XML. See docs/projects/DESIGN.md.
 * ------------------------------------------------------------------ */

/** How a link ties two tasks: finish-to-start and the other three. */
export type LinkType = "FS" | "SS" | "FF" | "SF";

export const LINK_TYPES: LinkType[] = ["FS", "SS", "FF", "SF"];

export const LINK_TYPE_LABEL: Record<LinkType, string> = {
  FS: "Finish to start",
  SS: "Start to start",
  FF: "Finish to finish",
  SF: "Start to finish",
};

/** MS Project's constraints, under its own names. */
export type ConstraintType = "asap" | "alap" | "mso" | "mfo" | "snet" | "snlt" | "fnet" | "fnlt";

export const CONSTRAINT_TYPES: ConstraintType[] = ["asap", "alap", "mso", "mfo", "snet", "snlt", "fnet", "fnlt"];

export const CONSTRAINT_LABEL: Record<ConstraintType, string> = {
  asap: "As soon as possible",
  alap: "As late as possible",
  mso: "Must start on",
  mfo: "Must finish on",
  snet: "Start no earlier than",
  snlt: "Start no later than",
  fnet: "Finish no earlier than",
  fnlt: "Finish no later than",
};

/** A predecessor: this task waits on `taskId`. */
export interface ProjectLink {
  taskId: string;
  type: LinkType;
  /** Working days; negative is a lead. */
  lag: number;
}

export interface ProjectAssignment {
  resourceId: string;
  /** 1 is one full-time person. */
  units: number;
}

/**
 * `auto` tasks are placed by the scheduler; `manual` ones keep the
 * dates they were given, as manually scheduled tasks do in Project.
 */
export type TaskMode = "auto" | "manual";

export interface ProjectTask {
  id: string;
  /** MS Project's UID, kept so a file written back matches the one read. */
  uid: number;
  name: string;
  /** Outline depth, 1 at the top. A task deeper than the one before it is its child. */
  level: number;
  mode: TaskMode;
  start: string;
  finish: string;
  /**
   * Where in its working day the task starts, as a fraction of that day:
   * 0 is first thing, 0.5 half way through. Whole-day plans leave it 0.
   */
  startOffset: number;
  /**
   * How much of its last day the task works, as a fraction: 1 is the
   * whole day. A milestone's offsets are equal: 1 sits it at the end of
   * its day (after a task that finishes then), 0 at the start.
   */
  finishOffset: number;
  /**
   * Working days of the plan's calendar (so of `calendar.hoursPerDay`
   * hours each); fractions are hours: 0.5 is 4h on an 8-hour day.
   * 0 is a milestone.
   */
  duration: number;
  /** A calendar of the plan's by name, or "" for the plan's own. */
  calendar: string;
  /**
   * Pauses inside the task: after `at` days of its work, it stops for
   * `gap` working days (both in the plan's days, so hours are fractions).
   * The duration is the work alone; the finish moves out by the gaps.
   */
  splits: { at: number; gap: number }[];
  milestone: boolean;
  /** 0 to 100. */
  percent: number;
  constraint: { type: ConstraintType; date: string | null };
  links: ProjectLink[];
  assignments: ProjectAssignment[];
  notes: string;
  /**
   * A date the task should be finished by. It does not move the task;
   * it pulls in how late the task may finish, so a task that misses it
   * has negative slack and turns critical, as in Project.
   */
  deadline: string | null;
  /**
   * Project's Priority, 0 to 1000; 500 is the default. It does not move
   * anything here (there is no levelling); it is kept, shown and written
   * back so a plan round-trips through Project.
   */
  priority: number;
  /** Bar colour; empty takes the colour of the top-level phase. */
  color: string;
  /** On a recurring task's summary: the rule its occurrences come from. */
  recurrence: Recurrence | null;
  baseline: { start: string; finish: string } | null;
}

/**
 * How a recurring task repeats: every `interval` working days, weeks or
 * months, from a date until a date or for a number of times. It lives on
 * the recurring task's summary; the occurrences under it are generated
 * from it, as Project's Recurring Task does.
 */
export interface Recurrence {
  every: "day" | "week" | "month";
  interval: number;
  /** For weekly: the days, Sunday first (0) as in `ProjectCalendar.workDays`. */
  weekdays: number[];
  /** For monthly: the day of the month, 1 to 31; past a short month's end, its last day. */
  monthDay: number;
  from: string;
  /** Stop after this date, or after `count` times; one of the two. */
  until: string | null;
  count: number | null;
  /** Each occurrence's duration, in the plan's days. */
  duration: number;
}

export type ResourceType = "work" | "material" | "cost";

export const RESOURCE_TYPES: ResourceType[] = ["work", "material", "cost"];

export interface ProjectResource {
  id: string;
  uid: number;
  name: string;
  type: ResourceType;
  initials: string;
  group: string;
  /** 1 is one full-time person. */
  maxUnits: number;
}

export interface ProjectCalendar {
  name: string;
  /** Sunday first, the way MS Project numbers days. */
  workDays: boolean[];
  /** Non-working dates on top of the week, ISO. */
  holidays: string[];
  hoursPerDay: number;
}

export type GanttScale = "day" | "week" | "month";

export const GANTT_SCALES: GanttScale[] = ["day", "week", "month"];

/** Columns the table at the left of the chart can show. */
export type GanttColumn = "wbs" | "name" | "duration" | "start" | "finish" | "predecessors" | "resources" | "percent";

export const GANTT_COLUMNS: GanttColumn[] = ["wbs", "name", "duration", "start", "finish", "predecessors", "resources", "percent"];

export const GANTT_COLUMN_LABEL: Record<GanttColumn, string> = {
  wbs: "WBS",
  name: "Task",
  duration: "Duration",
  start: "Start",
  finish: "Finish",
  predecessors: "Predecessors",
  resources: "Resources",
  percent: "% done",
};

/** How the chart is drawn, on the page and on paper. */
export interface ProjectView {
  scale: GanttScale;
  /** Table columns printed at the left of the chart. */
  columns: GanttColumn[];
  critical: boolean;
  links: boolean;
  baseline: boolean;
  /** Summary tasks folded shut, by id. */
  collapsed: string[];
}

/**
 * Which scheduler a plan runs on: working time (hours, per-task
 * calendars, split tasks) or the classic whole-day one.
 */
export type SchedulerKind = "time" | "days";

export interface Project {
  name: string;
  scheduler: SchedulerKind;
  /** Other calendars tasks can work to (a 24-hour shift, a short week); the plan's own is `calendar`. */
  calendars: ProjectCalendar[];
  /** ISO date the schedule starts from. */
  start: string;
  /** The "today" line; null draws the real today. */
  statusDate: string | null;
  calendar: ProjectCalendar;
  /** In outline order; nesting is each task's `level`. */
  tasks: ProjectTask[];
  resources: ProjectResource[];
  view: ProjectView;
  /** Free-form facts from the source file: author, company … */
  properties: { label: string; value: string }[];
}

export interface ProjectBlock {
  kind: "project";
  id: string;
  caption: string;
  project: Project;
}

export type Block =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | TableBlock
  | QuoteBlock
  | CodeBlock
  | DividerBlock
  | DiagramBlock
  | ImageBlock
  | SequenceBlock
  | CoverBlock
  | ContentsBlock
  | TimelineBlock
  | ProjectBlock
  | EmbedBlock
  | BaseBlock
  | CanvasBlock
  | GraphBlock
  | BoardBlock
  | PluginBlock;

/** A JSON value, as `JSON.parse` gives it. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/**
 * A block a plugin provides (docs/PLUGINS.md, Blocks). Noter keeps it
 * whole whether or not the plugin is there: `data` is the plugin's own
 * JSON, never read by Noter, and `text` is the block's words as the
 * plugin last wrote them, which search, the index, word counts and the
 * fallbacks of every export use. Without its plugin (turned off, not
 * installed, a note from someone else's machine) the block shows as a
 * placeholder and is saved exactly as it was read.
 */
export interface PluginBlock {
  kind: "plugin";
  id: string;
  /** "<plugin id>.<block id>", e.g. "callout.callout". */
  type: string;
  data: JsonValue;
  text: string;
  /**
   * Only on the copy the view hands over for saving and export: the
   * block as its plugin prints it, for the back end, which has no
   * plugins. Never read from a file (the reader drops it) nor written
   * into the note's data.
   */
  printed?: string;
}

/** A picture dropped on a canvas, as Excalidraw keeps it (`BinaryFileData`). */
export interface CanvasFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

/**
 * An Excalidraw scene, kept as Excalidraw writes it. `elements` is
 * opaque to Noter: `normalizeCanvasScene` (shared/canvas.ts) checks
 * only that each is an object with an id and a type, and `appState`
 * keeps a short list of view settings, never the editor's whole state.
 */
export interface CanvasScene {
  elements: unknown[];
  appState: Record<string, string | number | boolean | null>;
  files: Record<string, CanvasFile>;
}

/**
 * A free-hand whiteboard (Excalidraw, in its own view: see
 * docs/CANVAS.md). `svg` is the scene drawn light, cached on every
 * change, and is what printing, Word, Markdown and the preview show —
 * none of them can run Excalidraw.
 */
export interface CanvasBlock {
  kind: "canvas";
  id: string;
  caption: string;
  scene: CanvasScene;
  svg: string;
}

/**
 * Another page, or one block of it, shown in place (Obsidian's
 * `![[note]]` / `![[note#^block]]`). It holds a reference and nothing
 * else: what it shows is read from the target every time it is drawn,
 * so it is always current, and it is read-only where it appears.
 * `blockId` null embeds the whole page. See `shared/embeds.ts`.
 */
export interface EmbedBlock {
  kind: "embed";
  id: string;
  pageId: string | null;
  blockId: string | null;
}

/** How a graph block lays out its pages: the graph view's four modes. */
export type GraphMode = "links" | "tags" | "tagtree" | "dirtree";

export const GRAPH_MODES: GraphMode[] = ["links", "tags", "tagtree", "dirtree"];

export const GRAPH_MODE_LABEL: Record<GraphMode, string> = {
  links: "Links",
  tags: "Tags",
  tagtree: "Tree by tags",
  dirtree: "Tree by directories",
};

/**
 * A picture of some pages and how they connect, drawn in place (and
 * printed) as a static SVG by `shared/graphsvg.ts`. It stores only the
 * choice: which pages (`null` for every page of the note, so pages
 * added later join in) and how to lay them out. Links, tags and titles
 * are read from the note every time it is drawn.
 */
export interface GraphBlock {
  kind: "graph";
  id: string;
  pageIds: string[] | null;
  mode: GraphMode;
  caption: string;
}

/* ---- Kanban boards (operations in shared/kanban.ts) ---- */

/** A checklist item on a card; `children` nest without limit. */
export interface Subtask {
  id: string;
  title: string;
  done: boolean;
  children: Subtask[];
}

/** A remark on a card (or a page shown as one): `at` is an ISO timestamp. */
export interface CardComment {
  id: string;
  author?: string;
  text: string;
  at: string;
}

/**
 * Review comments (shared/comments.ts): a thread on a span of a page's
 * text. The span is marked in the block's rich text as
 * `<span class="cmt" data-c="threadId">`; the anchor keeps where it was
 * last seen and the words it covered, so a thread whose span is lost (a
 * Markdown round trip, the words retyped) can find its place again.
 */
export interface CommentAnchor {
  blockId: string;
  /** Which rich-text field of the block (in reading order: the text, a list item, a table cell). */
  field: number;
  /** Offsets into that field's plain text (`<br>` counts as one character). */
  start: number;
  end: number;
  /** The words the span covered when last seen. */
  quote: string;
}

/** One remark in a thread. `text` is plain text with a little Markdown (**b**, *i*, `code`). */
export interface ThreadComment {
  id: string;
  author: string;
  /** ISO timestamp. */
  at: string;
  text: string;
  /** ISO timestamp of the last edit. */
  edited?: string;
}

export interface CommentThread {
  id: string;
  anchor: CommentAnchor;
  comments: ThreadComment[];
  resolved?: { by: string; at: string };
  /** Its text is gone and its words were not found on the page: shown at the top of the margin. */
  orphaned?: boolean;
}

/**
 * A file on a card. `src` is a data URI (the note carries it, as the
 * picture block does) or a path in the vault; `mime` says what it is.
 */
export interface CardAttachment {
  id: string;
  name: string;
  src: string;
  mime: string;
}

export interface KanbanColumn {
  id: string;
  title: string;
}

/** A task on a board block. `column` is a `KanbanColumn` id. */
export interface KanbanCard {
  id: string;
  title: string;
  column: string;
  /** `YYYY-MM-DD`, or null for none. */
  deadline: string | null;
  description: RichText;
  subtasks: Subtask[];
  comments: CardComment[];
  attachments: CardAttachment[];
  labels: string[];
}

/**
 * A kanban board of its own tasks (not pages; a base shows pages as a
 * board instead). Columns are in order; cards are one list, and a
 * column's cards are the ones naming it, in list order.
 */
export interface BoardBlock {
  kind: "board";
  id: string;
  title: string;
  columns: KanbanColumn[];
  cards: KanbanCard[];
}

/** `vault`: every page of every note; an older Noter reads it as `note`. */
export type BaseScope = "note" | "subtree" | "vault";
export type BaseOp =
  | "is"
  | "is-not"
  | "contains"
  | "empty"
  | "not-empty"
  | "gt"
  | "lt"
  | "before"
  | "after"
  | "checked"
  | "unchecked";
export type BaseView = "table" | "cards" | "board";

/** A page of a saved note as a base's row (`workspaceRows`): as in the file, its blocks counted. */
export interface NoteRow {
  id: string;
  title: string;
  level: number;
  properties: unknown;
  blocks: number;
}

export interface BaseFilter {
  /** A property name, or a built-in field: title, path, level, blocks, words. */
  key: string;
  op: BaseOp;
  value: string;
}

export interface BaseSort {
  key: string;
  dir: "asc" | "desc";
}

/**
 * A live table of pages (Obsidian's Bases): the pages of the note, or
 * of one page's subtree, filtered, sorted and grouped by their
 * properties. It stores only the query; `runBase` in `shared/bases.ts`
 * works the rows out whenever it is drawn.
 */
export interface BaseBlock {
  kind: "base";
  id: string;
  title: string;
  /** `subtree` with `pageId` null means the pages under the base's own page. */
  source: { scope: BaseScope; pageId: string | null };
  filters: BaseFilter[];
  match: "all" | "any";
  sort: BaseSort[];
  groupBy: string | null;
  /** Property names and built-ins, in order; empty shows title and every property. */
  columns: string[];
  view: BaseView;
  search: string;
  /**
   * The board layout's own columns: values of `groupBy`, in order. The
   * board shows these, then any other value the pages have. Renaming or
   * adding a column on the board writes here.
   */
  boardColumns: string[];
}

/**
 * What a page is for when the note is printed.
 *
 *   content  an ordinary page: running head, page number, and it counts
 *   front    front matter — version history, contents: head but no
 *            number, and the numbering starts again after it
 *   cover    the front page: no head, no number, no margins
 */
export type PageRole = "content" | "front" | "cover";

export const PAGE_ROLES: PageRole[] = ["content", "front", "cover"];

export const PAGE_ROLE_LABEL: Record<PageRole, string> = {
  content: "Body",
  front: "Front matter",
  cover: "Cover",
};

export type Orientation = "portrait" | "landscape";

export interface DocPage {
  id: string;
  title: string;
  /** Print the title as the page's own heading. */
  showTitle: boolean;
  role: PageRole;
  orientation: Orientation;
  /**
   * Depth in the note's page tree: 0 for a project (a top-level page),
   * 1 for a module inside it, and so on (see `shared/pagetree.ts`).
   * Pages are stored flat, in outline order; this number is the tree.
   */
  level: number;
  /**
   * Empty for an ordinary page. Otherwise the page is a directory in the
   * page tree, and this is what kind of directory the person called it
   * when they made it — "Project", "Module", "Epic", anything. A
   * directory groups the pages under it; it may also carry an overview
   * of its own in its blocks (a "folder note").
   */
  folderKind: string;
  /**
   * Typed fields about the page (Obsidian's "properties"): status,
   * owner, due date, tags. Bases (the `base` block) filter, sort and
   * group pages by them. Empty for most pages.
   */
  properties: PageProperty[];
  /**
   * Remarks on the page, added where a base board shows it as a card.
   * Absent on most pages (and then not written out).
   */
  comments?: CardComment[];
  /**
   * Review comments on the page's text (shared/comments.ts), sorted by
   * position. Absent on most pages (and then not written out).
   */
  threads?: CommentThread[];
  blocks: Block[];
}

/** The kinds of value a page property holds. */
export type PropertyType = "text" | "number" | "date" | "list" | "checkbox";

export const PROPERTY_TYPES: PropertyType[] = ["text", "number", "date", "list", "checkbox"];

export const PROPERTY_TYPE_LABEL: Record<PropertyType, string> = {
  text: "Text",
  number: "Number",
  date: "Date",
  list: "List",
  checkbox: "Checkbox",
};

/**
 * One property. The value's shape follows the type: a string for text
 * and date (ISO `YYYY-MM-DD`), a number or null for number, a string
 * array for list, a boolean for checkbox. `shared/properties.ts` holds
 * the conversions; the normaliser enforces the shape.
 */
export interface PageProperty {
  key: string;
  type: PropertyType;
  value: string | number | boolean | string[] | null;
}

/* ------------------------------------------------------------------ *
 * Print setup
 *
 * A note is written to be printed, so the page itself — its size, its
 * margins, what runs along the top of every sheet — is part of the
 * document rather than something the printer dialog decides later.
 * ------------------------------------------------------------------ */

export type PageSize = "A4" | "A5" | "Letter" | "Legal";

export const PAGE_SIZES: PageSize[] = ["A4", "A5", "Letter", "Legal"];

/** Millimetres, the unit page margins are actually quoted in. */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PrintSetup {
  size: PageSize;
  margin: Margins;
  /** Runs along the top of every page but the cover. Blank for none. */
  headerLeft: string;
  headerRight: string;
  /** Page numbers along the bottom. */
  pageNumbers: boolean;
  /** Body font stack, as a CSS font-family value. */
  fontFamily: string;
  /** Body size in points. Everything else is sized against it. */
  fontSize: number;
  /** Headings, links and other accents. */
  accent: string;
  ink: string;
}

export interface NoterDoc {
  version: number;
  title: string;
  print: PrintSetup;
  pages: DocPage[];
}

/* ------------------------------------------------------------------ *
 * Files
 * ------------------------------------------------------------------ */

export interface FileInfo {
  recent: string[];
  /** True until the welcome note has been shown once. */
  firstRun: boolean;
}

export interface OpenResult {
  cancelled: boolean;
  path: string | null;
  doc: NoterDoc | null;
  message: string;
  /** How a save should write it back; a note when absent. */
  format?: SaveFormat;
  /** The file a document was read from (a Word, CSV, PDF … import, which has no `path`): a file type may save back to it. */
  source?: string;
  /** What the reader found out about the file (a CSV's delimiter), for its file type. */
  meta?: Record<string, JsonValue>;
  /** Names the content the file was read with (native/src/rpc/filewrite.rs `stamp`). */
  stamp?: string;
}

/** What one Open command brought back: the app opens a tab per note. */
export interface OpenManyResult {
  cancelled: boolean;
  opened: { path: string | null; doc: NoterDoc; format?: SaveFormat; source?: string; meta?: Record<string, JsonValue>; stamp?: string }[];
  message: string;
}

/**
 * A file a file type rendered in the view, for the back end to write
 * (shared/exportrender.ts, mainview/filetypes.ts): text, bytes (base64),
 * zip entries (an Office file), a page to print as a PDF, or why not.
 */
export type RenderedFile =
  | { text: string }
  | { base64: string }
  | { entries: { name: string; text?: string; base64?: string }[] }
  | { pdf: string; pdfComments?: string; preset?: boolean }
  | { mspdi: string }
  | { error: string; stage?: "preset" | "render" };

/** Nothing was written: the name is taken. `free` is one that is not (docs/adr/0003-writing-files.md). */
export interface Taken {
  directory: string;
  name: string;
  free: string;
}

export interface SaveResult {
  cancelled: boolean;
  path: string | null;
  message: string;
  /** The file has never been written, so the view must run Save as. */
  needsSaveAs?: boolean;
  /** The file holds something else than `seen`: nothing was written, and this is what it holds now (a stamp). */
  changed?: string;
  /** Something asked for later wrote the file first (native/src/rpc/filewrite/order.rs): nothing was written. */
  overtaken?: boolean;
  /** The name is taken and `overwrite` was not asked for: `message` says so. */
  taken?: Taken;
  /** Names what the file holds after the save: the next one's `seen`. */
  stamp?: string;
}

/**
 * `pdf` goes through WeasyPrint and `docx` is zipped by the Rust back
 * end (native/src/rpc/files.rs, wp3tools.rs).
 */
export type ExportFormat = "html" | "svg" | "json" | "pdf" | "docx" | "mspdi" | "xlsx" | "csv";

/**
 * What a save writes: the note itself, or its plan as MS Project XML.
 * A note opened from a project file remembers which, so Ctrl S writes
 * the file back in the format it came in (as far as that can be done:
 * `.mpp` comes back as XML).
 */
export type SaveFormat = "noter" | "mspdi" | (string & {});

/**
 * A picture chosen from disk, already turned into a data URI: the
 * note has to carry the bytes, not a path to somebody's machine.
 */
export interface PickImageResult {
  cancelled: boolean;
  /** `data:image/...;base64,...`, or empty when nothing was read. */
  src: string;
  name: string;
  message: string;
}

export type DiscardChoice = "save" | "discard" | "cancel";

export interface DirectoryEntry {
  name: string;
  path: string;
  isDirectory: boolean;
}

export interface DirectoryListing {
  path: string;
  parent: string | null;
  entries: DirectoryEntry[];
}

export type WindowAction = "minimize" | "toggleMaximize" | "close";

/** A user plugin's file as read off disk (see native/src/rpc/wp2/plugins.rs); `error` instead of `source` when it could not be read. */
export interface PluginSource {
  /** The folder's name under ~/Noter/plugins. */
  id: string;
  path: string;
  source?: string;
  error?: string;
}

/** A template someone saved (see native/src/rpc/wp2/templates.rs). */
export interface UserTemplateInfo {
  path: string;
  name: string;
  pages: number;
  /**
   * The built-in template this one replaces, when it is a customised
   * copy (saved as `builtin-<id>.noter.html`); empty for one of the
   * person's own.
   */
  overrides: string;
}

/** What the person chose in View › Theme. "system" follows the desktop. */
export type ThemePreference = "system" | "light" | "dark";

export const THEME_PREFERENCES: ThemePreference[] = ["system", "light", "dark"];

/** What a theme resolves to once "system" is answered. */
export type ColorScheme = "light" | "dark";

/** Window-wide settings, kept in ~/Noter/preferences.json. */
export interface AppSettings {
  theme: ThemePreference;
  /** Built-in template id or a saved template's path; "blank" for none. */
  defaultTemplate: string;
  /** The template New page selects first: "blank" unless changed in Settings. */
  defaultPageTemplate: string;
  /** Built-in template ids hidden from the gallery (Settings › Templates). */
  hiddenTemplates: string[];
  /** Keep unsaved changes as drafts between runs (Sublime's hot exit). */
  drafts: boolean;
  /** Reopen the tabs that were open when Noter last closed (see native/src/rpc/wp2/session.rs). */
  reopenSession: boolean;
  /** The whole interface's zoom, 0.7 to 1.6 (View › Zoom, Ctrl + / − / 0). */
  uiZoom: number;
  /** "full": the page fills the document area; "paper": drawn at its printed width. */
  pageWidth: "full" | "paper";
  /**
   * The folder the Files explorer shows (see native/src/rpc/vault.rs): ~/Noter
   * unless the person picks another, an Obsidian vault for instance.
   */
  vaultFolder: string;
  /** Personalization: accent, colour scheme, fonts, sizes (see shared/personalize.ts). */
  look: Look;
  /** The name review comments are signed with (Settings › General); the OS user name by default. Never sent anywhere. */
  authorName: string;
  /** Print and PDF: review comments as numbered notes at the foot of each page (off by default). */
  printComments: boolean;
  /** Saved export profiles (Settings › Export; see shared/exportpresets.ts). Never empty. */
  exportPresets: ExportPreset[];
  /** The preset the export dialog selects first: an id in `exportPresets`. */
  defaultPreset: string;
}

/** One entry of the Files explorer: a folder or a file. */
export interface VaultNode {
  name: string;
  path: string;
  /** `note` is a .noter.html; `markdown` a .md; `canvas` a JSON Canvas; `file` any other file. */
  kind: "folder" | "note" | "markdown" | "canvas" | "file";
  /** Last change, in milliseconds since the epoch. */
  mtime: number;
  children?: VaultNode[];
}

export interface VaultListing {
  root: string;
  exists: boolean;
  tree: VaultNode[];
  /** The walk stopped at its depth or count cap. */
  truncated: boolean;
  /**
   * What the listing holds, in a few characters: asked again with it,
   * the back end answers `unchanged` (and no tree) when nothing
   * changed, so a big vault's listing is not sent again and again.
   */
  stamp?: string;
  /** The listing is the one `stamp` named: keep it (`tree` is empty). */
  unchanged?: boolean;
}

/** What the vault file pickers choose. `note` is a .noter.html, for importing into a note. */
export type VaultPick = "markdown" | "canvas" | "folder" | "note" | "importable";

/** An unsaved note kept on disk between runs (see native/src/rpc/wp2/drafts.rs). */
export interface DraftRecord {
  key: string;
  path: string | null;
  format: SaveFormat;
  savedAt: string;
  doc: NoterDoc;
  /** The content of the file these changes were made to, by its stamp. */
  seen?: string;
}

/**
 * One tab of the last session. A saved note is found again by its path;
 * an unsaved one by its draft (both, for a saved note with unsaved
 * changes: the draft wins while it exists).
 */
export interface SessionTab {
  path: string | null;
  /** The draft key (native/src/rpc/wp2/drafts.rs) of a note left with unsaved changes. */
  draft: string | null;
  format: SaveFormat;
  /** The page the tab was on. */
  pageId: string | null;
}

/** The tabs open when Noter last closed, in tab order (~/Noter/session.json). */
export interface SessionRecord {
  version: 1;
  /** Index into `tabs` of the tab in front. */
  active: number;
  tabs: SessionTab[];
  savedAt: string;
  /**
   * The split view's panes, naming tabs by index (`shared/panes.ts`).
   * Absent when the document area was not split; older files lack it.
   */
  layout?: SavedPaneLayout;
}

/* ------------------------------------------------------------------ *
 * RPC
 * ------------------------------------------------------------------ */

/** `workspaceUpdate`: an open note's live copy for the workspace index. */
export interface WorkspaceUpdateParams {
  /** Its session id (required) and file. */
  note: NoteKey;
  /** Null: the note was closed. */
  doc: NoterDoc | null;
  /** Every open note's session id; copies of notes not listed are let go. */
  open?: string[];
}

/** `workspaceOccurrences`: where a page appears. */
export interface WorkspaceOccurrencesParams {
  target: { note: NoteKey; pageId: string };
  /** Only places inside these (folders, notes, pages, tags); empty: the whole workspace. */
  scope?: ItemRef[];
  /** Also the title in plain words (unlinked mentions). Default false. */
  text?: boolean;
  /** At most this many. Default 500. */
  limit?: number;
}

export interface WorkspaceOccurrence extends LinkOccurrence {
  noteTitle: string;
  pageTitle: string;
  /** The words around the highlighted text in its block (shared/search.ts `Snippet`), for a "where it appears" list. */
  snippet?: { before: string; match: string; after: string };
}

/** `workspaceRelated`: what a page's words tie it to (shared/kbcontent.ts). */
export interface WorkspaceRelatedParams {
  target: { note: NoteKey; pageId: string };
  /** At most this many unlinked mentions. Default 200. */
  limit?: number;
}

/** A page related to another by content. */
export interface RelatedPage {
  note: NoteKey;
  pageId: string;
  title: string;
  noteTitle: string;
  /** Cosine similarity of their key terms, 0–1. */
  score: number;
  /** The key terms they share, heaviest first: the reason. */
  terms: string[];
}

export interface WorkspaceRelated {
  /** Pages related by content, best first. */
  related: RelatedPage[];
  /** Places in other pages whose text names this page's title without a link ("text" occurrences). */
  mentions: WorkspaceOccurrence[];
  truncated: boolean;
}

/** `workspaceSearch`: pages whose text holds every word (the graph's Find). */
export interface WorkspaceSearchParams {
  query: string;
  /** Only pages inside these; empty: the whole workspace. */
  refs?: ItemRef[];
  /** At most this many pages. Default 500. */
  limit?: number;
}

/** A side's requests (`params` in, `response` back) and the messages it takes. */
type RPCSchema<T extends { requests: Record<string, { params: unknown; response: unknown }>; messages: Record<string, unknown> }> = T;

/** What the view asks of the back end (`backend`) and what the back end tells the view (`webview`). */
export type AppRPC = {
  backend: RPCSchema<{
    requests: {
      fileInfo: { params: Record<string, never>; response: FileInfo };
      /** Forgets the recent notes (File › Open recent › Clear the list). */
      clearRecent: { params: Record<string, never>; response: { ok: boolean } };
      /** `extensions`: what plugins' file types read in the view (offered in the panel, sent back as bytes). */
      openFile: { params: { path?: string; extensions?: string[] }; response: OpenResult };
      /** The Open dialog, which takes several files at once. */
      openFiles: { params: { paths?: string[]; extensions?: string[] }; response: OpenManyResult };
      openSample: { params: Record<string, never>; response: OpenResult };
      /** Reads a plain HTML file as a note, rather than one Noter wrote. */
      importFile: { params: { path?: string }; response: OpenResult };
      /**
       * The view owns the open documents, so it says which file this
       * one belongs to; a note with no path comes back needing Save as.
       */
      /** With `rendered` (a plugin's file type: Word, CSV …), that is what is written, at `path` as named. */
      /** With `seen` (the stamp the note was read with), a file that holds something else is not written over: `changed`. */
      saveFile: { params: { doc: NoterDoc; path: string | null; format?: SaveFormat; rendered?: RenderedFile; seen?: string }; response: SaveResult };
      /** Which of these files hold something else than their stamp says; `stamp` null: gone. */
      filesChanged: { params: { files: { path: string; stamp: string }[] }; response: { changed: { path: string; stamp: string | null }[] } };
      /** `free`: under a name no file has yet (`Name 2`). `overwrite`, here and in the exports: over what is there; without it a taken name is refused (`taken`). */
      saveFileAs: {
        params: { doc: NoterDoc; directory?: string; filename?: string; format?: SaveFormat; rendered?: RenderedFile; extension?: string; free?: boolean; overwrite?: true };
        response: SaveResult;
      };
      /**
       * A project file — .mpp and everything else MPXJ reads, MS Project
       * XML, CSV — as a note holding the plan. `bytes` (base64) is for a
       * file dropped on the window, which comes with no path.
       */
      openProject: {
        params: { path?: string; bytes?: string; name?: string };
        response: OpenResult;
      };
      /**
       * A document dropped on the window — .docx, .doc, .rtf, .pdf, .csv,
       * .xlsx — as a new note (or a plan, when a sheet is a task list).
       * `bytes` is the file, base64.
       */
      openDocument: { params: { bytes: string; name: string }; response: OpenResult };
      /** A plugin's file type, rendered by the view: written as `<filename><extension>` in the folder (asked for when not given). */
      exportRendered: {
        params: { rendered: RenderedFile; extension: string; filename: string; directory?: string; overwrite?: true };
        response: SaveResult;
      };
      exportFile: {
        params: {
          doc: NoterDoc;
          format: ExportFormat;
          directory?: string;
          filename?: string;
          /** Which drawing to write, for the SVG export, or which plan for the project formats. */
          diagramId?: string;
          /** PNG data URIs by block id, drawn by the view for the Word export. */
          rasters?: Record<string, string>;
          /** An export preset (PDF, Word, HTML): theme, page, cover, header and footer. */
          preset?: ExportPreset;
          /** The note a branch came from, for a preset's {project} token. */
          project?: string;
          overwrite?: true;
        };
        response: SaveResult;
      };
      /**
       * A picture the view made of a plan: SVG as text, PNG as a data URI
       * (only the view can draw one). Written where the person chooses.
       */
      exportImage: {
        /**
         * `html` is a page written as given (a canvas export: docs/CANVAS.md).
         * `markdown`, when given, is written beside the picture under the same
         * name (`.md`): picked shapes' and elements' labels and links. Either
         * name taken refuses both.
         */
        params: { data: string; format: "svg" | "png" | "html"; directory?: string; filename?: string; markdown?: string; overwrite?: true };
        response: SaveResult;
      };
      /** Files the desktop asked Noter to open before the window was ready. */
      takeOpenRequests: { params: Record<string, never>; response: { paths: string[]; folder?: string } };
      /**
       * A PlantUML code block drawn locally by plantuml.jar under Java
       * (native/src/rpc/wp3tools.rs; the jar is downloaded once, nothing else
       * leaves the machine). `svg` is null with a `message` when it could
       * not be drawn; `pending` means "the jar is still downloading, ask
       * again shortly".
       */
      renderPlantUml: {
        params: { source: string; dark: boolean };
        response: { svg: string | null; message: string; pending?: boolean };
      };
      /** Whether this machine can read .mpp files, and what is missing if not. */
      projectTools: {
        params: Record<string, never>;
        response: { java: boolean; reader: boolean; uv: boolean; folder: string | null };
      };
      /** Native three-way prompt before work would be discarded. */
      confirmDiscard: {
        params: { action: string; detail?: string };
        response: { choice: DiscardChoice };
      };
      /** The picture picker, for an image block. */
      pickImage: { params: { path?: string }; response: PickImageResult };
      pickFolder: { params: Record<string, never>; response: { path: string | null } };
      /** A folder for the in-app file dialogs: its folders, and its notes (or its workspace files). */
      listDirectory: { params: { path?: string; kind?: "notes" | "workspaces" }; response: DirectoryListing };
      homeDirectory: { params: Record<string, never>; response: { path: string } };
      reveal: { params: { path: string }; response: { ok: boolean } };
      /** A web or mail address, in the system's browser or mail app (http, https and mailto only). */
      openUrl: { params: { url: string }; response: { ok: boolean } };
      /** True when the system draws the window's frame (Linux): the view then shows no window buttons of its own. */
      windowFrame: { params: Record<string, never>; response: { native: boolean } };
      setTitle: { params: { title: string }; response: { ok: boolean } };

      windowControl: { params: { action: WindowAction }; response: { maximized: boolean } };

      /* Settings and appearance */
      settings: { params: Record<string, never>; response: { settings: AppSettings; system: ColorScheme; fontStamp?: string } };
      updateSettings: { params: Partial<AppSettings>; response: { settings: AppSettings } };

      /* Templates people saved (built-in ones live in the view) */
      listTemplates: { params: Record<string, never>; response: { templates: UserTemplateInfo[]; folder: string } };
      readTemplate: { params: { path: string }; response: { doc: NoterDoc | null; message: string } };
      saveTemplate: {
        params: { doc: NoterDoc; name: string; overrides?: string; overwrite?: boolean };
        response: { path: string | null; message: string; taken?: Taken };
      };
      deleteTemplate: { params: { path: string }; response: { ok: boolean; message: string } };

      /* Drafts: unsaved changes kept between runs */
      saveDraft: { params: { key: string; path: string | null; format: SaveFormat; doc: NoterDoc; seen?: string }; response: { ok: boolean } };
      discardDraft: { params: { key: string }; response: { ok: boolean } };
      listDrafts: { params: Record<string, never>; response: { drafts: DraftRecord[] } };

      /* Sessions: the tabs to reopen at the next start */
      saveSession: { params: { session: Omit<SessionRecord, "version" | "savedAt"> }; response: { ok: boolean } };
      /** The last session with vanished files left out; `missing` names them. */
      loadSession: { params: Record<string, never>; response: { session: SessionRecord | null; missing: string[] } };
      /** A workspace file: a set of saved notes' tabs, written where the person chose (native/src/rpc/wp2/session.rs). */
      saveWorkspace: {
        params: { directory: string; filename: string; session: Omit<SessionRecord, "version" | "savedAt">; overwrite?: true };
        response: { ok: boolean; path: string | null; message: string; taken?: Taken };
      };
      /** A workspace file read back, vanished notes left out and named in `missing`. */
      openWorkspace: { params: { path: string }; response: { session: SessionRecord | null; missing: string[]; message: string } };

      /* The window's own edges, since it draws its own frame */
      windowResizeStart: {
        params: Record<string, never>;
        response: { x: number; y: number; width: number; height: number; maximized: boolean };
      };
      windowSetFrame: { params: { x: number; y: number; width: number; height: number }; response: { ok: boolean } };
      setPageZoom: { params: { zoom: number }; response: { ok: boolean } };

      /* User plugins: ~/Noter/plugins/<id>/plugin.js (see native/src/rpc/wp2/plugins.rs) */
      listPlugins: { params: Record<string, never>; response: { folder: string; plugins: PluginSource[] } };

      /* Find in Notes over the notes saved on disk */
      searchLibrary: {
        /** `exclude`: open notes' paths, searched by the view. `mask`: the File mask globs. */
        params: { query: string; options: SearchOptions; exclude: string[]; limit?: number; mask?: PathMask; refs?: ItemRef[] };
        response: LibrarySearchResult;
      };

      /* The workspace index (docs/PLATFORM.md service 5; native/src/rpc/library/workspace.rs) */
      /** An open note's live state (doc null: closed); `open` lists every open note's id so closed ones are let go. */
      workspaceUpdate: { params: WorkspaceUpdateParams; response: { ok: boolean } };
      /** The graph across notes for a set of refs (empty: the whole workspace). */
      workspaceGraph: { params: WorkspaceGraphOptions; response: WorkspaceGraph };
      /** Where a page is linked, mentioned or embedded across the workspace, for Reveal. */
      workspaceOccurrences: { params: WorkspaceOccurrencesParams; response: { occurrences: WorkspaceOccurrence[]; truncated: boolean } };
      /** One flat record per page in scope (shared/workspacequery.ts): titles of pages of notes on disk. */
      workspacePages: { params: { refs: ItemRef[] }; response: { pages: PageFact[] } };
      /** Pages whose text holds every word of a query, with a snippet: the graph's Find over page text. */
      workspaceSearch: { params: WorkspaceSearchParams; response: { hits: TextHit[]; truncated: boolean } };
      /** Pages related by content and unlinked mentions of a page, across the workspace. */
      workspaceRelated: { params: WorkspaceRelatedParams; response: WorkspaceRelated };

      /* Markdown vaults and JSON Canvas (see native/src/rpc/vault.rs, wp3vault.rs, docs/VAULT.md).
       * A .md, a .canvas or a folder also opens through openFile. */
      /** A native panel for one kind of vault source; null when cancelled. */
      pickVaultSource: { params: { kind: VaultPick }; response: { path: string | null } };
      /** Reads a note, .md, .canvas or folder without opening it: for importing into the open note. */
      readForImport: { params: { path: string }; response: { doc: NoterDoc | null; message: string; stamp?: string } };
      /** The saved notes that may hold tasks (shared/worklist.ts), those in `known` (path → stamp) without their content; `folder` is where the note "Tasks" is (~/Noter). */
      workspaceTasks: { params: { known: Record<string, string> }; response: { folder: string; notes: { path: string; stamp: string; docText?: string; markdown?: string }[] } };
      /**
       * The pages of every saved note, for a base over the vault (shared/bases.ts), those in `known` (path → stamp) without them.
       * `words`: whole notes, for the window to count their words. A Markdown file only the window reads comes as its text.
       */
      workspaceRows: {
        params: { known: Record<string, string>; words?: boolean };
        response: { notes: { path: string; stamp: string; rows?: { title: string | null; pages: NoteRow[] }; docText?: string; markdown?: string }[] };
      };
      /** Writes a note that is not open, only over the version named (`seen`; null: no file yet). `changed`: what is there instead. */
      writeNoteFile: { params: { path: string; seen: string | null; doc?: NoterDoc; markdown?: string }; response: { stamp?: string; changed?: string | null; error?: string } };
      /** `vault`: a folder of Markdown; `file`: one self-contained .md. No directory asks. */
      exportMarkdown: {
        params: { doc: NoterDoc; mode: "vault" | "file"; directory?: string; filename?: string };
        response: SaveResult;
      };
      /** One drawing (the first when no block is named) as a .canvas file. */
      exportCanvas: {
        params: { doc: NoterDoc; blockId?: string; directory?: string; filename?: string };
        response: SaveResult;
      };
      /** The Files explorer's tree; the vault folder from the settings when no path is given. */
      listVault: { params: { path?: string; stamp?: string }; response: VaultListing };
      /** The system clipboard's text, read natively: a menu's Paste without the engine's permission prompt (native/src/rpc/shell.rs). */
      clipboardText: { params: Record<string, never>; response: { text: string | null } };
      /** Watches these vault folders (the root and the open ones) for files coming and going; [] stops (native/src/rpc/watch.rs). */
      watchVault: { params: { folders: string[] }; response: { watching: number } };
      /** A blank note or a folder inside the vault, under a free name. */
      vaultCreate: {
        params: { folder: string; kind: "note" | "folder"; name: string };
        response: { path: string | null; message: string };
      };
      /** Moves a vault file or folder into another vault folder (never overwrites: a name taken is refused, or with `keepBoth` the moved one becomes "Name 2"). */
      vaultMove: {
        params: { path: string; folder: string; keepBoth?: boolean };
        response: { path: string | null; message: string };
      };
      /** Renames a vault file or folder in place (never overwrites). */
      vaultRename: {
        params: { path: string; name: string };
        response: { path: string | null; message: string };
      };
      /** Moves a vault file or folder to the desktop's Trash (never deletes outright). */
      vaultTrash: {
        params: { path: string };
        response: { ok: boolean; message: string };
      };

      /* Replace across notes and link-safe rename, for notes on disk (native/src/rpc/library/replace.rs) */
      /** The preview's matches in the saved notes in scope (open notes' paths excluded: the view plans those). */
      planReplaceInFiles: { params: import("./replaceplan").PlanReplaceParams; response: import("./replaceplan").PlanReplaceResult };
      /** Writes the chosen edits atomically, a backup of each file first; a file changed since the preview is refused. */
      replaceInFiles: { params: { edits: import("./replaceplan").NoteEdit[]; label?: string }; response: import("./replaceplan").ReplaceFilesResult };
      /** Puts back the files of a replace (the newest when no id), each only if unchanged since. */
      undoReplace: { params: { id?: string | null }; response: import("./replaceplan").UndoReplaceResult };
      /** The newest replace that can still be undone. */
      lastReplace: { params: Record<string, never>; response: { id: string | null } };
      /** The link edits a page rename or a file move needs in the saved notes that are not open. */
      planRenameInFiles: { params: import("./replaceplan").PlanRenameParams; response: { edits: import("./replaceplan").NoteEdit[]; vault?: import("./renameplan").TitleInVault } };
    };
    messages: {
      /** A line for the back end's log (`[view] …`): start-up times, the end-to-end harness's requests. */
      log: { msg: string };
    };
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      /** The back end asking the view to run one of its own commands, e.g. "save". */
      command: { name: string };
      /** Files opened from the desktop while Noter runs: each opens in a tab. */
      openPaths: { paths: string[]; folder?: string };
      /** A file or folder came, went or was renamed in a watched vault folder: list it again. */
      vaultChanged: Record<string, never>;
      /** The desktop switched between light and dark. */
      systemScheme: { scheme: ColorScheme };
    };
  }>;
};
