import {
  LINK_PRESETS,
  defaultCanvas,
  endpointOn,
  makeLinkMark,
  fitEntity,
  hue,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
} from "../shared/diagram";
import { entityWidth } from "../shared/render";
import { wiredLink } from "../shared/network";
import { makeRack, makeRackItem } from "../shared/rack";
import {
  ACTOR_COLORS,
  emptySequence,
  makeActor,
  makeDivider,
  makeFragment,
  makeMessage,
  makeNote,
  makeSection,
} from "../shared/sequence";
import type {
  Cable,
  Diagram,
  DiagramElement,
  LinkElement,
  NodeElement,
  EntityElement,
  FieldKey,
  Port,
  RackDeviceKind,
  SequenceDiagram,
} from "../shared/types";

/**
 * Starter diagrams.
 *
 * Each one is a handful of ordinary elements: drop it in, then move,
 * relabel and restyle it like anything else you drew yourself.
 */

export type TemplateKind = "network" | "campus" | "flow" | "cloud" | "erd" | "bpmn" | "rack" | "racks";

/** Keeps templates from landing exactly on top of each other. */
let dropIndex = 0;

export function template(kind: TemplateKind): DiagramElement[] {
  const offset = (dropIndex++ % 4) * 40;
  const elements =
    kind === "network"
      ? networkDiagram()
      : kind === "campus"
        ? campusTopology()
        : kind === "flow"
        ? businessFlow()
        : kind === "erd"
          ? entityDiagram()
          : kind === "bpmn"
            ? bpmnProcess()
            : kind === "rack"
              ? serverRack()
              : kind === "racks"
                ? rackRow()
                : cloudArchitecture();
  for (const element of elements) {
    if (element.kind === "link") continue;
    element.x += offset;
    element.y += offset;
  }
  return elements;
}

/**
 * A campus, drawn the way Packet Tracer and Topology Bench draw one:
 * the classic blue icons and the security appliances, each device named
 * Router0-style with its model underneath, real cables with a port at
 * each end and their lights on, costs on the uplinks, a spanning-tree
 * link blocking, and the firewall zones with their security levels.
 */
function campusTopology(): DiagramElement[] {
  const d: Diagram = { canvas: defaultCanvas(), elements: [] };

  /** A device centred on (cx, cy): its icon, its name, its model. */
  const device = (cx: number, cy: number, icon: string, label: string, model: string, extra: Partial<NodeElement> = {}) => {
    const node = makeNode({
      x: cx - 60,
      y: cy - 36,
      w: 120,
      h: 96,
      shape: "bare",
      fill: "transparent",
      stroke: "#1B2A3A",
      icon,
      iconSize: 48,
      iconPlacement: "top",
      label,
      text: model,
      fontSize: 12,
      textColor: "#1B2A3A",
      ...extra,
    });
    d.elements.push(node);
    return node;
  };

  const zone = (x: number, y: number, w: number, h: number, label: string, color: string, security: string, dashed: boolean) =>
    makeZone({ x, y, w, h, label, security, fill: color, stroke: color, labelColor: color, opacity: 0.07, dashed, radius: 12 });

  const zones = [
    zone(20, 0, 260, 400, "Outside", "#D8352B", "0", true),
    zone(20, 430, 260, 200, "Management", "#7A3FB8", "90", true),
    zone(470, 0, 690, 300, "DMZ", "#E7A131", "50", false),
    zone(430, 330, 730, 520, "Inside", "#28B14A", "100", false),
  ];

  const isp = device(150, 90, "classic:cloud", "ISP", "");
  const edge = device(150, 290, "classic:router", "Edge-R1", "ISR 4331");
  const laptop = device(150, 530, "classic:laptop", "Admin-Laptop", "");
  const fw = device(390, 290, "secadc:ngfw", "FW1", "Next-gen firewall");
  const waf = device(600, 140, "secadc:waf", "WAF1", "Web app firewall");
  const lb = device(790, 140, "secadc:lb", "LB1", "Load balancer");
  const web1 = device(1060, 70, "classic:www-server", "Web1", "");
  const web2 = device(1060, 210, "classic:www-server", "Web2", "", { status: "minor" });
  const core = device(700, 410, "classic:layer-3-switch", "Core-MLS1", "Catalyst 3650");
  const files = device(1060, 410, "classic:file-server", "Files1", "");
  const acc1 = device(600, 600, "classic:workgroup-switch", "Access-SW1", "Catalyst 2960");
  const acc2 = device(880, 600, "classic:workgroup-switch", "Access-SW2", "Catalyst 2960");
  const pc = device(520, 780, "classic:pc", "PC1", "");
  const phone = device(660, 780, "classic:ip-phone", "Phone1", "IP Phone 7960");
  const ap = device(820, 780, "classic:accesspoint", "AP1", "Aironet 3702i");
  const printer = device(960, 780, "classic:printer", "Printer1", "", { status: "critical" });

  const wire = (a: NodeElement, b: NodeElement, cable: string, extra: Partial<LinkElement> = {}) => {
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), cable);
    Object.assign(link, extra);
    d.elements.push(link);
    return link;
  };
  const cross: Cable = "cross";

  wire(isp, edge, "serial_dce", {
    label: "203.0.113.0/30",
    marks: [makeLinkMark({ kind: "glyph", glyph: "vpn", t: 0.5, side: -1, color: "#7A3FB8" })],
  });
  wire(edge, fw, cross, { weight: "1" });
  wire(laptop, edge, "console");
  wire(fw, waf, "straight", { marks: [makeLinkMark({ kind: "arrow", t: 0.5, side: 0 })] });
  wire(waf, lb, "straight", {
    marks: [makeLinkMark({ kind: "glyph", glyph: "lock", t: 0.5, side: 1, color: "#28B14A" })],
  });
  wire(lb, web1, "straight", { marks: [makeLinkMark({ kind: "arrow", t: 0.55, side: 0 })] });
  wire(lb, web2, "straight", { marks: [makeLinkMark({ kind: "arrow", t: 0.55, side: 0 })] });
  wire(fw, core, "straight", { strokeWidth: 3 });
  wire(core, files, "straight");
  wire(core, acc1, "fiber_mm", { weight: "10" });
  wire(core, acc2, "fiber_mm", { weight: "10" });
  wire(acc1, acc2, cross, {
    status: "blocking",
    weight: "19",
    marks: [makeLinkMark({ kind: "tag", text: "STP alt", t: 0.5, side: 1, color: "#8A5A0E" })],
  });
  wire(acc1, pc, "straight");
  wire(acc1, phone, "straight", { marks: [makeLinkMark({ kind: "tag", text: "PoE", t: 0.5, side: 1, color: "#1F6BFF" })] });
  wire(acc2, ap, "straight", {
    marks: [makeLinkMark({ kind: "glyph", glyph: "wifi", t: 0.5, side: -1, color: "#049FD9" })],
  });
  wire(acc2, printer, "straight", { status: "down" });

  const note = makeCaption({
    x: 40,
    y: 660,
    w: 230,
    h: 60,
    text: "Link weights are OSPF costs.\nClock rate 64000 on the ISP side.",
    fontSize: 12,
    color: "#475569",
  });

  return [...zones, ...d.elements, note];
}

/**
 * A datacentre, drawn the way network documentation draws one: the
 * hardware in perspective, zones boxed off with a title bar, the links
 * carrying their meaning in colour and weight, and a legend that says
 * which is which.
 */
function networkDiagram(): DiagramElement[] {
  const preset = (id: string) => LINK_PRESETS.find((entry) => entry.id === id)!.apply;

  /** A device: its artwork, its name underneath, nothing else. */
  const device = (x: number, y: number, icon: string, label: string, w = 130) =>
    makeNode({
      x,
      y,
      w,
      h: 112,
      shape: "bare",
      fill: "transparent",
      icon,
      iconSize: 62,
      iconPlacement: "top",
      label,
      fontSize: 13,
      textColor: "#1f2937",
      align: "center",
    });

  const box = (x: number, y: number, w: number, h: number, label: string, text = "") =>
    makeNode({
      x,
      y,
      w,
      h,
      shape: "round",
      radius: 12,
      label,
      text,
      fill: "#dbe6fb",
      stroke: "#4b6bbf",
      textColor: "#1f2937",
      fontSize: 15,
      align: "center",
    });

  const cloud = (x: number, y: number, w: number, label: string) =>
    makeNode({
      x,
      y,
      w,
      h: 150,
      shape: "cloud",
      label,
      fill: "#bfe3f6",
      stroke: "#4aa3d4",
      textColor: "#0f3d5c",
      fontSize: 15,
    });

  const endUser = box(60, 30, 230, 92, "End user");
  const external = box(370, 30, 250, 92, "External systems", "enrollment sites");
  const internet = cloud(70, 190, 250, "Internet");
  const mpls = cloud(360, 190, 260, "MPLS");

  const site = makeZone({
    x: 30,
    y: 400,
    w: 800,
    h: 1140,
    label: "Datacenter",
    style: "titlebar",
    fill: "#e8f2fb",
    stroke: "#1f7bc1",
    labelColor: "#ffffff",
    dashed: false,
    radius: 6,
    opacity: 0.5,
    fontSize: 17,
  });

  const uplink = makeNode({
    x: 190,
    y: 500,
    w: 380,
    h: 66,
    shape: "round",
    radius: 14,
    label: "DTC uplink network",
    fill: "#12558f",
    stroke: "#0d3f6d",
    textColor: "#ffffff",
    fontSize: 16,
  });

  const fw1 = device(180, 650, "iso:firewall", "Firewall");
  const fw2 = device(420, 650, "iso:firewall", "Firewall");
  const waf1 = device(610, 640, "iso:waf", "eWAF", 110);
  const waf2 = device(720, 640, "iso:waf", "eWAF", 110);

  const core1 = device(180, 900, "iso:switch-core", "Core switch");
  const core2 = device(420, 900, "iso:switch-core", "Core switch");
  const testDev = device(50, 930, "iso:switch", "Test/dev switch", 120);
  const mgmt1 = device(610, 910, "iso:switch", "Management", 110);
  const mgmt2 = device(720, 910, "iso:switch", "Management", 110);

  const host1 = makeNode({
    x: 150,
    y: 1180,
    w: 230,
    h: 290,
    shape: "round",
    radius: 12,
    label: "Hypervisor",
    text: "1x host (VMware)\nUAT server (DTC)",
    icon: "iso:hypervisor",
    iconPlacement: "top",
    iconSize: 92,
    fill: "#ffffff",
    stroke: "#4b6bbf",
    fontSize: 15,
  });
  const host2 = makeNode({
    x: 420,
    y: 1180,
    w: 250,
    h: 290,
    shape: "round",
    radius: 12,
    label: "Hypervisor",
    text: "2x host (VMware)\nDTC\nMySQL database",
    icon: "iso:server-pair",
    iconPlacement: "top",
    iconSize: 100,
    fill: "#ffffff",
    stroke: "#4b6bbf",
    fontSize: 15,
  });

  const legend = makeLegend({ x: 880, y: 420, w: 300 });

  const wan = preset("wan");
  const sfp = preset("sfp10g");
  const ten = preset("copper10g");
  const one = preset("copper1g");
  const mgmtLink = preset("mgmt");

  return [
    site,
    endUser,
    external,
    internet,
    mpls,
    uplink,
    fw1,
    fw2,
    waf1,
    waf2,
    core1,
    core2,
    testDev,
    mgmt1,
    mgmt2,
    host1,
    host2,
    legend,
    makeLink(endpointOn(endUser.id, "bottom"), endpointOn(internet.id, "top"), wan),
    makeLink(endpointOn(external.id, "bottom"), endpointOn(mpls.id, "top"), wan),
    makeLink(endpointOn(internet.id, "bottom"), endpointOn(uplink.id, "top"), wan),
    makeLink(endpointOn(mpls.id, "bottom"), endpointOn(uplink.id, "top"), wan),
    makeLink(endpointOn(uplink.id, "bottom"), endpointOn(fw1.id, "top"), { ...sfp, label: "SFP+" }),
    makeLink(endpointOn(uplink.id, "bottom"), endpointOn(fw2.id, "top"), { ...sfp, label: "SFP+" }),
    makeLink(endpointOn(fw1.id, "right"), endpointOn(fw2.id, "left"), {
      ...one,
      router: "straight",
      label: "HA",
    }),
    // Each firewall reaches both cores, which is the whole point of
    // having two of each.
    makeLink(endpointOn(fw1.id, "bottom"), endpointOn(core1.id, "top"), { ...sfp, router: "straight" }),
    makeLink(endpointOn(fw1.id, "bottom"), endpointOn(core2.id, "top"), { ...sfp, router: "straight" }),
    makeLink(endpointOn(fw2.id, "bottom"), endpointOn(core1.id, "top"), { ...sfp, router: "straight" }),
    makeLink(endpointOn(fw2.id, "bottom"), endpointOn(core2.id, "top"), { ...sfp, router: "straight" }),
    makeLink(endpointOn(core1.id, "right"), endpointOn(core2.id, "left"), {
      ...one,
      router: "straight",
      label: "HA",
    }),
    makeLink(endpointOn(waf1.id, "bottom"), endpointOn(core1.id, "right"), { ...ten, router: "straight" }),
    makeLink(endpointOn(waf2.id, "bottom"), endpointOn(core2.id, "right"), { ...ten, router: "straight" }),
    makeLink(endpointOn(mgmt1.id, "left"), endpointOn(core2.id, "right"), {
      ...mgmtLink,
      router: "straight",
    }),
    makeLink(endpointOn(mgmt2.id, "left"), endpointOn(mgmt1.id, "right"), {
      ...mgmtLink,
      router: "straight",
      label: "1GbE",
    }),
    makeLink(endpointOn(testDev.id, "bottom"), endpointOn(host1.id, "left"), {
      ...one,
      label: "1GbE",
    }),
    makeLink(endpointOn(core1.id, "bottom"), endpointOn(host1.id, "top"), {
      ...ten,
      label: "10GbE",
    }),
    makeLink(endpointOn(core2.id, "bottom"), endpointOn(host2.id, "top"), {
      ...ten,
      label: "10GbE",
    }),
    makeLink(endpointOn(mgmt1.id, "bottom"), endpointOn(host2.id, "right"), mgmtLink),
    makeCaption({
      x: 880,
      y: 620,
      w: 300,
      h: 40,
      text: "Two of everything: either half carries the site on its own.",
      fontSize: 13,
      color: "#64748b",
      italic: true,
    }),
  ];
}

function businessFlow(): DiagramElement[] {
  const green = hue("green");
  const amber = hue("amber");
  const indigo = hue("indigo");

  const start = makeNode({
    x: 140,
    y: 120,
    w: 150,
    h: 64,
    shape: "stadium",
    label: "Order received",
    icon: "lucide:inbox",
    iconPlacement: "left",
    iconSize: 20,
    fill: green.wash,
    stroke: green.ink,
    align: "left",
  });
  const check = makeNode({
    x: 130,
    y: 240,
    w: 170,
    h: 110,
    shape: "diamond",
    label: "In stock?",
    fill: amber.wash,
    stroke: amber.ink,
  });
  const pick = makeNode({
    x: 380,
    y: 250,
    w: 170,
    h: 92,
    shape: "rect",
    label: "Pick and pack",
    text: "warehouse",
    fill: indigo.wash,
    stroke: indigo.ink,
  });
  const order = makeNode({
    x: 130,
    y: 420,
    w: 170,
    h: 92,
    shape: "rect",
    label: "Raise purchase order",
    fill: indigo.wash,
    stroke: indigo.ink,
  });
  const invoice = makeNode({
    x: 640,
    y: 250,
    w: 170,
    h: 92,
    shape: "parallelogram",
    label: "Invoice",
    icon: "lucide:receipt",
    iconPlacement: "left",
    iconSize: 20,
    fill: indigo.wash,
    stroke: indigo.ink,
  });
  const ship = makeNode({
    x: 640,
    y: 400,
    w: 170,
    h: 92,
    shape: "rect",
    label: "Ship",
    icon: "lucide:truck",
    iconPlacement: "left",
    iconSize: 20,
    fill: indigo.wash,
    stroke: indigo.ink,
  });
  const done = makeNode({
    x: 660,
    y: 550,
    w: 130,
    h: 64,
    shape: "stadium",
    label: "Closed",
    fill: green.wash,
    stroke: green.ink,
  });

  return [
    start,
    check,
    pick,
    order,
    invoice,
    ship,
    done,
    makeLink(endpointOn(start.id), endpointOn(check.id)),
    makeLink(endpointOn(check.id), endpointOn(pick.id), { label: "yes" }),
    makeLink(endpointOn(check.id), endpointOn(order.id), { label: "no" }),
    makeLink(endpointOn(order.id), endpointOn(pick.id), { router: "curve", dash: "dashed", label: "on arrival" }),
    makeLink(endpointOn(pick.id), endpointOn(invoice.id)),
    makeLink(endpointOn(invoice.id), endpointOn(ship.id)),
    makeLink(endpointOn(ship.id), endpointOn(done.id)),
  ];
}

function cloudArchitecture(): DiagramElement[] {
  const sky = hue("sky");
  const violet = hue("violet");
  const teal = hue("teal");

  const users = makeNode({
    x: 110,
    y: 300,
    w: 140,
    h: 96,
    shape: "round",
    icon: "lucide:users",
    label: "Customers",
    fill: hue("slate").wash,
    stroke: hue("slate").ink,
  });
  const cdn = makeNode({
    x: 320,
    y: 180,
    w: 160,
    h: 96,
    shape: "round",
    icon: "lucide:globe",
    label: "CDN",
    fill: sky.wash,
    stroke: sky.ink,
  });
  const gateway = makeNode({
    x: 320,
    y: 400,
    w: 160,
    h: 96,
    shape: "round",
    icon: "lucide:cloud-cog",
    label: "API gateway",
    fill: sky.wash,
    stroke: sky.ink,
  });
  const service = makeNode({
    x: 560,
    y: 300,
    w: 170,
    h: 100,
    shape: "round",
    icon: "lucide:container",
    label: "Order service",
    text: "3 replicas",
    fill: violet.wash,
    stroke: violet.ink,
  });
  const queue = makeNode({
    x: 560,
    y: 470,
    w: 170,
    h: 96,
    shape: "round",
    icon: "lucide:layers",
    label: "Event queue",
    fill: violet.wash,
    stroke: violet.ink,
  });
  const database = makeNode({
    x: 810,
    y: 290,
    w: 160,
    h: 110,
    shape: "cylinder",
    icon: null,
    label: "Postgres",
    text: "primary",
    fill: teal.wash,
    stroke: teal.ink,
  });
  const store = makeNode({
    x: 810,
    y: 460,
    w: 160,
    h: 96,
    shape: "round",
    icon: "lucide:database-backup",
    label: "Object store",
    fill: teal.wash,
    stroke: teal.ink,
  });

  const zone = makeZone({
    x: 290,
    y: 130,
    w: 720,
    h: 480,
    label: "CLOUD REGION",
    fill: sky.ink,
    stroke: sky.ink,
    labelColor: sky.ink,
    opacity: 0.06,
  });
  const privateZone = makeZone({
    x: 530,
    y: 250,
    w: 460,
    h: 340,
    label: "PRIVATE SUBNET",
    fill: violet.ink,
    stroke: violet.ink,
    labelColor: violet.ink,
    opacity: 0.07,
  });
  const caption = makeCaption({
    x: 110,
    y: 430,
    w: 180,
    h: 60,
    text: "Traffic enters through the CDN; only the gateway may reach the private subnet.",
    fontSize: 12,
  });

  return [
    zone,
    privateZone,
    users,
    cdn,
    gateway,
    service,
    queue,
    database,
    store,
    caption,
    makeLink(endpointOn(users.id), endpointOn(cdn.id), { label: "https" }),
    makeLink(endpointOn(users.id), endpointOn(gateway.id)),
    makeLink(endpointOn(cdn.id), endpointOn(service.id), { dash: "dashed" }),
    makeLink(endpointOn(gateway.id), endpointOn(service.id)),
    makeLink(endpointOn(service.id), endpointOn(database.id), { label: "sql" }),
    makeLink(endpointOn(service.id), endpointOn(queue.id), { arrowEnd: "open" }),
    makeLink(endpointOn(queue.id), endpointOn(store.id), { dash: "dashed" }),
  ];
}


/* ------------------------------------------------------------------ *
 * Entity relationships
 * ------------------------------------------------------------------ */

/**
 * A small schema, drawn the way an ERD is read: the key at the top of
 * each table, the foreign key on the row the line leaves from, and
 * crow's feet saying how many of one belong to the other.
 */
function entityDiagram(): DiagramElement[] {
  /** `name:type` with a trailing `!` for required and a leading key. */
  const table = (
    x: number,
    y: number,
    name: string,
    note: string,
    columns: [string, string, FieldKey, boolean][],
  ): EntityElement => {
    const entity = makeEntity({
      x,
      y,
      name,
      note,
      headerFill: hue("indigo").ink,
      stroke: hue("indigo").ink,
      fields: columns.map(([field, type, key, required]) =>
        makeField({ name: field, type, key, required }),
      ),
    });
    entity.w = entityWidth(entity);
    fitEntity(entity);
    return entity;
  };

  const customers = table(60, 60, "customers", "public.customers", [
    ["id", "uuid", "pk", true],
    ["name", "text", "none", true],
    ["email", "citext", "none", true],
    ["created_at", "timestamptz", "none", true],
  ]);
  const orders = table(430, 60, "orders", "public.orders", [
    ["id", "uuid", "pk", true],
    ["customer_id", "uuid", "fk", true],
    ["placed_at", "timestamptz", "none", true],
    ["total_cents", "integer", "none", true],
    ["status", "order_status", "none", true],
  ]);
  const lines = table(430, 340, "order_lines", "public.order_lines", [
    ["order_id", "uuid", "pfk", true],
    ["product_id", "uuid", "pfk", true],
    ["quantity", "integer", "none", true],
    ["unit_cents", "integer", "none", true],
  ]);
  const products = table(60, 340, "products", "public.products", [
    ["id", "uuid", "pk", true],
    ["sku", "text", "none", true],
    ["name", "text", "none", true],
  ]);

  /** A relationship: from the key it points at, to the key it holds. */
  const relate = (
    one: EntityElement,
    oneField: number,
    many: EntityElement,
    manyField: number,
    label: string,
  ) =>
    makeLink(
      { nodeId: one.id, port: "auto", anchor: null, field: one.fields[oneField]!.id, x: 0, y: 0 },
      { nodeId: many.id, port: "auto", anchor: null, field: many.fields[manyField]!.id, x: 0, y: 0 },
      {
        router: "orthogonal",
        arrowStart: "one-one",
        arrowEnd: "zero-many",
        stroke: hue("slate").ink,
        strokeWidth: 1.4,
        label,
        fontSize: 11,
      },
    );

  const caption = makeCaption({
    x: 60,
    y: 560,
    w: 740,
    h: 40,
    text: "Read a line from the bar to the foot: one customer, none or many orders.",
    fontSize: 12,
  });

  return [
    customers,
    orders,
    products,
    lines,
    caption,
    relate(customers, 0, orders, 1, "places"),
    relate(orders, 0, lines, 0, "contains"),
    relate(products, 0, lines, 1, "appears in"),
  ];
}

/**
 * A BPMN process, drawn with the notation's own vocabulary: two pools
 * as zones, a thin start ring, tasks, an exclusive gateway, a thick end
 * ring, and the two kinds of line — a solid sequence flow inside a
 * pool, a dashed message flow between them.
 */
function bpmnProcess(): DiagramElement[] {
  const preset = (id: string) => LINK_PRESETS.find((entry) => entry.id === id)!.apply;
  const ink = "#334155";
  const paper = "#ffffff";

  const lane = (x: number, y: number, w: number, h: number, label: string, tint: string) =>
    makeZone({
      x,
      y,
      w,
      h,
      label,
      style: "titlebar",
      fill: tint,
      stroke: "#cbd5e1",
      opacity: 0.35,
      labelColor: "#0f172a",
    });

  const task = (x: number, y: number, label: string, shape: "round" | "subprocess" = "round") =>
    makeNode({
      x,
      y,
      w: 150,
      h: 68,
      shape,
      label,
      fill: paper,
      stroke: ink,
      strokeWidth: 1.5,
      radius: 10,
      fontSize: 13,
    });

  const event = (x: number, y: number, shape: "event-start" | "event-end", label: string) =>
    makeNode({
      x,
      y,
      w: 44,
      h: 44,
      shape,
      label,
      text: "",
      fill: paper,
      stroke: ink,
      strokeWidth: 1.4,
      fontSize: 11,
    });

  const customer = lane(40, 40, 900, 150, "Customer", "#e0f2fe");
  const back = lane(40, 210, 900, 268, "Order desk", "#eef2ff");

  const raise = task(150, 90, "Place the order");
  const receive = task(700, 90, "Receive the goods");

  const start = event(80, 274, "event-start", "");
  const check = makeNode({
    x: 300,
    y: 262,
    w: 108,
    h: 84,
    shape: "gateway-x",
    label: "In stock?",
    fill: paper,
    stroke: ink,
    strokeWidth: 1.5,
    fontSize: 12,
  });
  const take = task(150, 270, "Read the order");
  const pack = task(470, 256, "Pick and pack");
  const order = task(279, 396, "Order from the supplier", "subprocess");
  const ship = task(700, 270, "Ship");
  const done = event(880, 284, "event-end", "");

  const note = makeNode({
    x: 470,
    y: 160,
    w: 200,
    h: 54,
    shape: "annotation",
    label: "",
    text: "Same day if it is on the shelf",
    fill: "transparent",
    stroke: "#94a3b8",
    strokeWidth: 1.2,
    align: "left",
    fontSize: 11,
    textColor: "#475569",
  });

  const flow = (
    from: DiagramElement,
    to: DiagramElement,
    label = "",
    fromPort: Port = "auto",
    toPort: Port = "auto",
  ) =>
    makeLink(endpointOn(from.id, fromPort), endpointOn(to.id, toPort), {
      ...preset("sequence-flow"),
      router: "orthogonal",
      label,
    });

  return [
    customer,
    back,
    note,
    raise,
    receive,
    start,
    take,
    check,
    pack,
    order,
    ship,
    done,
    flow(start, take, "", "right", "left"),
    flow(take, check, "", "right", "left"),
    flow(check, pack, "yes", "right", "left"),
    flow(check, order, "no", "bottom", "top"),
    flow(pack, ship, "", "right", "left"),
    flow(order, pack, "", "right", "bottom"),
    flow(ship, done, "", "right", "left"),
    makeLink(endpointOn(raise.id), endpointOn(take.id), {
      ...preset("message-flow"),
      router: "orthogonal",
      label: "order",
    }),
    makeLink(endpointOn(ship.id), endpointOn(receive.id), {
      ...preset("message-flow"),
      router: "orthogonal",
      label: "shipment",
    }),
    makeLink(endpointOn(note.id), endpointOn(pack.id), {
      ...preset("association"),
      router: "straight",
    }),
  ];
}

/**
 * Starter conversations, the same idea as the diagrams above: three
 * shapes a sequence diagram is nearly always one of.
 */
/**
 * A typical server rack, top to bottom: file servers and a domain
 * controller, messaging and storage, the firewall, a UPS, the console
 * (a display over a keyboard drawer), and the big battery cabinet on
 * the floor where its weight belongs.
 */
function serverRack(): DiagramElement[] {
  const item = (label: string, kind: RackDeviceKind, unit: number, size: number) =>
    makeRackItem({ label, kind, unit, size });
  return [
    makeRack({
      x: 80,
      y: 40,
      w: 460,
      units: 30,
      labelWidth: 190,
      leaders: false,
      numbering: false,
      fontSize: 14,
      items: [
        item("File / Print server", "storage", 29, 2),
        item("File / Print server", "storage", 27, 2),
        item("File / Print server", "storage", 25, 2),
        item("Domain controller", "storage", 23, 2),
        item("Messaging server", "server", 22, 1),
        item("Storage server", "server", 21, 1),
        item("", "blank", 20, 1),
        item("Firewall / VPN / Cache", "firewall", 18, 2),
        item("UPS", "ups", 16, 2),
        item("", "blank", 15, 1),
        item("", "monitor", 6, 9),
        item("Keyboard and display", "keyboard", 5, 1),
        item("", "cables", 4, 1),
        item("UPS", "ups", 1, 3),
      ],
    }),
  ];
}

/**
 * Two racks side by side with a cable run between their top-of-rack
 * switches: the usual way a room is drawn, and a start for a larger one.
 */
function rackRow(): DiagramElement[] {
  const item = (label: string, kind: RackDeviceKind, unit: number, size: number) =>
    makeRackItem({ label, kind, unit, size });
  const left = makeRack({
    x: 60,
    y: 40,
    w: 260,
    units: 24,
    title: "Rack A",
    labelSide: "none",
    items: [
      item("Patch panel", "patch", 24, 1),
      item("Core switch", "switch", 23, 1),
      item("", "cables", 22, 1),
      item("Router", "router", 21, 1),
      item("Firewall", "firewall", 20, 1),
      item("App server 1", "server", 17, 2),
      item("App server 2", "server", 15, 2),
      item("Storage", "storage", 11, 3),
      item("", "blank", 10, 1),
      item("PDU", "pdu", 3, 1),
      item("UPS", "ups", 1, 2),
    ],
  });
  const right = makeRack({
    x: 340,
    y: 40,
    w: 460,
    units: 24,
    title: "Rack B",
    labelWidth: 200,
    items: [
      item("Patch panel", "patch", 24, 1),
      item("Access switch", "switch", 23, 1),
      item("", "cables", 22, 1),
      item("Database primary", "server", 19, 2),
      item("Database replica", "server", 17, 2),
      item("Backup shelf", "shelf", 14, 2),
      item("Console", "keyboard", 12, 1),
      item("", "blank", 11, 1),
      item("PDU", "pdu", 3, 1),
      item("UPS", "ups", 1, 2),
    ],
  });
  right.h = left.h;
  return [left, right];
}

export type SequenceTemplateKind = "auth" | "order" | "retry";

export const SEQUENCE_TEMPLATES: { id: SequenceTemplateKind; label: string; hint: string }[] = [
  { id: "auth", label: "Sign-in", hint: "A browser, an application and an identity provider" },
  { id: "order", label: "Write path", hint: "A call that stores something and hands the rest to a worker" },
  { id: "retry", label: "Retry loop", hint: "A call that backs off and tries again" },
];

export function sequenceTemplate(kind: SequenceTemplateKind): SequenceDiagram {
  const sequence = emptySequence();
  sequence.actors = [];
  sequence.steps = [];
  const cast = (names: string[]) =>
    names.map((name, at) =>
      makeActor({ name, color: ACTOR_COLORS[at % ACTOR_COLORS.length] }),
    );

  if (kind === "auth") {
    const [user, app, idp] = cast(["User", "Application", "Identity provider"]);
    sequence.actors = [user!, app!, idp!];
    sequence.steps = [
      makeMessage({ from: user!.id, to: app!.id, label: "open the page", activate: true }),
      makeMessage({ from: app!.id, to: idp!.id, label: "redirect to sign in", activate: true }),
      makeMessage({ from: idp!.id, to: user!.id, label: "ask for credentials" }),
      makeMessage({ from: user!.id, to: idp!.id, label: "credentials" }),
      makeFragment({
        frame: "alt",
        label: "credentials",
        sections: [
          makeSection({
            label: "accepted",
            steps: [
              makeMessage({ from: idp!.id, to: app!.id, label: "code", arrow: "reply" }),
              makeMessage({ from: app!.id, to: idp!.id, label: "exchange for a token" }),
              makeMessage({ from: idp!.id, to: app!.id, label: "access token", arrow: "reply", deactivate: true }),
            ],
          }),
          makeSection({
            label: "rejected",
            steps: [makeMessage({ from: idp!.id, to: user!.id, label: "try again", arrow: "reply" })],
          }),
        ],
      }),
      makeMessage({ from: app!.id, to: user!.id, label: "the page", arrow: "reply", deactivate: true }),
    ];
    return sequence;
  }

  if (kind === "order") {
    const [client, api, store, queue] = cast(["Client", "API", "Database", "Worker"]);
    sequence.actors = [client!, api!, store!, queue!];
    sequence.actors[2]!.kind = "database";
    sequence.steps = [
      makeMessage({ from: client!.id, to: api!.id, label: "POST /orders", activate: true }),
      makeMessage({ from: api!.id, to: store!.id, label: "insert the order", activate: true }),
      makeMessage({ from: store!.id, to: api!.id, label: "id", arrow: "reply", deactivate: true }),
      makeMessage({ from: api!.id, to: queue!.id, label: "order placed", arrow: "async" }),
      makeMessage({ from: api!.id, to: client!.id, label: "201 Created", arrow: "reply", deactivate: true }),
      makeNote({ over: [queue!.id], side: "right", text: "The worker picks it up\nwhenever it gets there." }),
    ];
    return sequence;
  }

  const [caller, service] = cast(["Caller", "Service"]);
  sequence.actors = [caller!, service!];
  sequence.steps = [
    makeFragment({
      frame: "loop",
      label: "three attempts",
      sections: [
        makeSection({
          label: "",
          steps: [
            makeMessage({ from: caller!.id, to: service!.id, label: "request", activate: true }),
            makeFragment({
              frame: "alt",
              label: "",
              sections: [
                makeSection({
                  label: "healthy",
                  steps: [
                    makeMessage({
                      from: service!.id,
                      to: caller!.id,
                      label: "200 OK",
                      arrow: "reply",
                      deactivate: true,
                    }),
                  ],
                }),
                makeSection({
                  label: "failing",
                  steps: [
                    makeMessage({
                      from: service!.id,
                      to: caller!.id,
                      label: "503",
                      arrow: "reply",
                      deactivate: true,
                    }),
                    makeDivider("back off, then try again"),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];
  return sequence;
}
