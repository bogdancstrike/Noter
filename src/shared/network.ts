import { ICONS } from "./icons";
import { LINK_PRESETS, makeLink } from "./diagram";
import type { Cable, Diagram, Endpoint, LinkElement, NodeElement } from "./types";

/* ------------------------------------------------------------------ *
 * Network conventions
 *
 * What makes a drawing of boxes and lines read as a network: a device
 * called Router0 rather than Node, a cable that is the right one for the
 * two things it joins, and a port at each end named the way the device
 * would name it. The rules are Packet Tracer's, as Topology Bench
 * applies them, and all of them key off an icon's `role`.
 * ------------------------------------------------------------------ */

/** What a device is, from its icon. Icons with no role count as `other`. */
export function roleOf(node: NodeElement | undefined): string {
  if (!node?.icon) return "other";
  return ICONS[node.icon]?.role ?? "other";
}

/** The preset a cable is drawn with. */
export function cableStyle(cable: Cable): Partial<LinkElement> {
  return { ...(LINK_PRESETS.find((preset) => preset.id === `cable-${cable}`)?.apply ?? {}), cable };
}

/**
 * The name a new device is given before the number: "Router", "Switch",
 * "Multilayer Switch" and so on, the way Packet Tracer names what is
 * dropped on its workspace.
 */
export function baseName(iconId: string | null): string {
  const icon = iconId ? ICONS[iconId] : undefined;
  if (!icon) return "Device";
  const n = icon.name.toLowerCase();
  const r = icon.role ?? "other";
  if (r === "router") return /wireless|broadband/.test(n) ? "Wireless Router" : "Router";
  if (r === "l3switch") return "Multilayer Switch";
  if (r === "switch") {
    if (/access ?point|\bap\b|lightweight|mesh/.test(n)) return "Access Point";
    if (/wlan|wireless lan|wism|wlc/.test(n)) return "WLC";
    if (/bridge/.test(n)) return "Bridge";
    return "Switch";
  }
  if (r === "hub") return /repeater/.test(n) ? "Repeater" : "Hub";
  if (r === "firewall") return /asa|firewall|pix|fwsm/.test(n) ? "Firewall" : titleWords(icon.name);
  if (r === "cloud") return "Cloud";
  if (r === "modem") return /cable|ubr/.test(n) ? "Cable Modem" : "Modem";
  if (r === "host") {
    if (/laptop/.test(n)) return "Laptop";
    if (/printer/.test(n)) return "Printer";
    if (/ip phone|^phone|ip communicator|softphone|cellular/.test(n)) return "Phone";
    if (/server|www|mainframe|tower/.test(n)) return "Server";
    if (/^pc|workstation|host|macintosh|terminal/.test(n)) return "PC";
  }
  return titleWords(icon.name);
}

function titleWords(name: string): string {
  return (
    name
      .replace(/\(.*?\)/g, "")
      .replace(/[^A-Za-z0-9+ ]/g, " ")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .filter(Boolean)
      .map((word) => word[0]!.toUpperCase() + word.slice(1))
      .join(" ") || "Device"
  );
}

/** The first free `base0`, `base1` … among the diagram's node labels. */
export function uniqueName(diagram: Diagram, base: string): string {
  const used = new Set(
    diagram.elements.flatMap((element) => (element.kind === "node" ? [element.label] : [])),
  );
  let i = 0;
  while (used.has(`${base}${i}`)) i += 1;
  return `${base}${i}`;
}

/** Which family of port a cable plugs into. */
const PORT_KIND: Record<Cable, string> = {
  straight: "eth",
  cross: "eth",
  fiber_sm: "fib",
  fiber_mm: "fib",
  serial: "ser",
  console: "con",
  phone: "mod",
  coax: "coax",
  octal: "async",
  usb: "usb",
  ioe: "d",
};

/** The n-th port of a kind on a device of a role, as the device names it. */
export function portName(role: string, cable: Cable, n: number): string {
  switch (PORT_KIND[cable]) {
    case "eth":
      if (role === "router") return `GigabitEthernet0/${n}`;
      if (role === "switch") return `FastEthernet0/${n + 1}`;
      if (role === "l3switch") return `GigabitEthernet1/0/${n + 1}`;
      if (role === "hub") return `Port ${n}`;
      if (role === "firewall") return `GigabitEthernet1/${n + 1}`;
      if (role === "cloud") return `Ethernet${n + 6}`;
      if (role === "optical") return `Ethernet${n}`;
      return `FastEthernet${n}`;
    case "fib":
      if (role === "switch") return `GigabitEthernet0/${n + 1}`;
      if (role === "l3switch") return `GigabitEthernet1/1/${n + 1}`;
      if (role === "router") return `GigabitEthernet0/0/${n}`;
      if (role === "optical") return `Port ${n + 1}`;
      return `GigabitEthernet${n}`;
    case "ser":
      return role === "router" || role === "firewall" || role === "optical" ? `Serial0/0/${n}` : `Serial${n}`;
    case "con":
      if (role === "host" || role === "other") return n ? `RS 232-${n}` : "RS 232";
      return n ? `Console${n}` : "Console";
    case "mod":
      return `Modem${n}`;
    case "coax":
      return `Coaxial${n}`;
    case "async":
      return `Async${n}`;
    case "usb":
      return `USB${n}`;
    case "d":
      return `D${n}`;
    default:
      return `Port${n}`;
  }
}

/**
 * The first port of the right kind that no other link on the node is
 * using. `exclude` is the link being named, so renaming a link does not
 * trip over its own old names.
 */
export function nextPort(diagram: Diagram, nodeId: string, cable: Cable, exclude?: string): string {
  const node = diagram.elements.find((element) => element.id === nodeId);
  const role = node && node.kind === "node" ? roleOf(node) : "other";
  const used = new Set<string>();
  for (const element of diagram.elements) {
    if (element.kind !== "link" || element.id === exclude) continue;
    if (element.from.nodeId === nodeId) used.add(element.fromPort);
    if (element.to.nodeId === nodeId) used.add(element.toPort);
  }
  let n = 0;
  while (used.has(portName(role, cable, n))) n += 1;
  return portName(role, cable, n);
}

/**
 * The cable Packet Tracer's "automatically choose connection type"
 * would pick between two devices, and why.
 */
export function autoCable(a: string, b: string, aName = "", bName = ""): [Cable, string] {
  if (a === "cloud" || b === "cloud") {
    const other = a === "cloud" ? b : a;
    const name = a === "cloud" ? bName : aName;
    if (other === "modem") return /cable|ubr|rf/i.test(name) ? ["coax", "cable modem to cloud"] : ["phone", "modem to cloud"];
    if (other === "router" || other === "firewall") return ["serial", "WAN link to a cloud"];
    return ["straight", "device to cloud"];
  }
  if (a === "optical" && b === "optical") return ["fiber_sm", "optical transport"];
  if (a === "optical" || b === "optical") return ["fiber_mm", "optical port"];
  if (a === "modem" || b === "modem") return ["straight", "modem Ethernet"];
  const mdix = (role: string) => role === "switch" || role === "l3switch" || role === "hub";
  return mdix(a) === mdix(b) ? ["cross", "like devices"] : ["straight", "unlike devices"];
}

/** Port names as they fit beside a line: Gig0/1, Fa0/2, Se0/0/0. */
export function shortPort(port: string): string {
  return port
    .replace(/^GigabitEthernet/, "Gig")
    .replace(/^FastEthernet/, "Fa")
    .replace(/^Ethernet/, "Eth")
    .replace(/^Serial/, "Se");
}

/**
 * The cable a rail choice means for two nodes: the choice itself, or
 * the automatic pick. `serial_dce` and `serial_dte` are both serial,
 * differing only in which end supplies the clock.
 */
export function resolveCable(
  choice: string,
  from: NodeElement | undefined,
  to: NodeElement | undefined,
): { cable: Cable; dce: "from" | "to"; why: string } {
  if (choice === "auto") {
    const [cable, why] = autoCable(
      roleOf(from),
      roleOf(to),
      from?.icon ? (ICONS[from.icon]?.name ?? "") : "",
      to?.icon ? (ICONS[to.icon]?.name ?? "") : "",
    );
    return { cable, dce: "from", why };
  }
  if (choice === "serial_dce") return { cable: "serial", dce: "from", why: "" };
  if (choice === "serial_dte") return { cable: "serial", dce: "to", why: "" };
  return { cable: choice as Cable, dce: "from", why: "" };
}

/**
 * A link wired the way the cable rail wires one: the cable's look, a
 * port at each end, and its lights on.
 */
export function wiredLink(
  diagram: Diagram,
  from: Endpoint,
  to: Endpoint,
  choice: string,
): LinkElement {
  const nodeAt = (endpoint: Endpoint) => {
    const found = diagram.elements.find((element) => element.id === endpoint.nodeId);
    return found && found.kind === "node" ? found : undefined;
  };
  const { cable, dce } = resolveCable(choice, nodeAt(from), nodeAt(to));
  const link = makeLink(from, to, { ...cableStyle(cable), status: "up", dce });
  if (from.nodeId) link.fromPort = nextPort(diagram, from.nodeId, cable, link.id);
  if (to.nodeId) {
    // The far end must not reuse the near end's name on a loop back to
    // the same node, so the near end counts as taken.
    const taken = { ...link };
    diagram.elements.push(taken);
    link.toPort = nextPort(diagram, to.nodeId, cable, undefined);
    diagram.elements.pop();
  }
  return link;
}

/** Renames both ends of a link to the next free ports. */
export function renumberPorts(diagram: Diagram, link: LinkElement): void {
  if (!link.cable) return;
  link.fromPort = "";
  link.toPort = "";
  if (link.from.nodeId) link.fromPort = nextPort(diagram, link.from.nodeId, link.cable, link.id);
  if (link.to.nodeId) link.toPort = nextPort(diagram, link.to.nodeId, link.cable, undefined);
}

/**
 * Turns a link round, so it runs the other way. Everything that belongs
 * to a device goes with the device — its port name, the clock at the
 * DCE end — and every marker stays where it was on the page; what
 * changes is the direction, so the arrowheads and arrow marks now
 * point the other way.
 */
export function swapEnds(link: LinkElement): void {
  [link.from, link.to] = [link.to, link.from];
  [link.fromPort, link.toPort] = [link.toPort, link.fromPort];
  link.points.reverse();
  link.dce = link.dce === "from" ? "to" : "from";
  for (const mark of link.marks) {
    mark.t = 1 - mark.t;
    mark.side = -mark.side as -1 | 0 | 1;
  }
}

/** How many of each cable a diagram uses, most first. */
export function cableCounts(diagram: Diagram): [Cable, number][] {
  const counts = new Map<Cable, number>();
  for (const element of diagram.elements) {
    if (element.kind === "link" && element.cable) {
      counts.set(element.cable, (counts.get(element.cable) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/** The rail's cable art key for a cable. */
export function cableArtKey(cable: Cable): string {
  return cable === "serial" ? "serial_dce" : cable;
}
