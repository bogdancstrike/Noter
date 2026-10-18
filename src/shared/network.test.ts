import { recolouredBody } from "./recolour";
import { DEVICE_STATUS_COLOR } from "./types";
import { describe, expect, test } from "bun:test";
import {
  drawnPath,
  emptyDiagram,
  endpointOn,
  iconSlot,
  linkGeometry,
  makeLink,
  makeLinkMark,
  makeNode,
  makeZone,
  pathWalker,
} from "./diagram";
import { diagramBlock, emptyDoc } from "./document";
import { CABLE_ART, ICONS, ICON_SETS, iconsIn } from "./icons";
import {
  autoCable,
  baseName,
  cableCounts,
  nextPort,
  portName,
  renumberPorts,
  resolveCable,
  shortPort,
  swapEnds,
  uniqueName,
  wiredLink,
} from "./network";
import { renderDiagram } from "./render";
import { fromHtml, normalizeDiagram, toHtml } from "./serialize";
import type { Diagram, LinkElement, NodeElement } from "./types";

/** A diagram holding the given elements, and the nodes by label. */
function network(...nodes: NodeElement[]): Diagram {
  const diagram = emptyDiagram();
  diagram.elements.push(...nodes);
  return diagram;
}

const device = (icon: string, label: string, x = 0, y = 0) =>
  makeNode({ icon, label, x, y, w: 120, h: 96, shape: "bare", iconPlacement: "top" });

describe("the Topology Bench icons", () => {
  test("the classic and security sets are there, with roles", () => {
    expect(ICON_SETS.map((set) => set.id)).toContain("classic");
    expect(ICON_SETS.map((set) => set.id)).toContain("secadc");
    expect(iconsIn("classic").length).toBe(294);
    expect(iconsIn("secadc").length).toBe(41);
    expect(ICONS["classic:router"]!.role).toBe("router");
    expect(ICONS["secadc:firewall"]!.role).toBe("firewall");
    for (const icon of iconsIn("classic")) {
      expect(icon.render).toBe("raster");
      // PNG, so a status or a tint can recolour it (see recolour.ts).
      expect(icon.body).toContain("data:image/png;base64,");
    }
  });

  test("the security set is vector, with a drawing for each state", () => {
    const firewall = ICONS["secadc:firewall"]!;
    expect(firewall.render).toBe("color");
    expect(firewall.body).not.toContain("<svg");
    expect(firewall.body).toContain("<polygon");
    expect(Object.keys(firewall.states ?? {})).toContain("critical");
  });

  test("the 2016 states join the icons already in ciscopng, whose ids stay put", () => {
    const router = ICONS["ciscopng:router"]!;
    expect(router.body).toContain("data:image/png;base64,");
    expect(Object.keys(router.states ?? {})).toEqual(
      expect.arrayContaining(["minor", "major", "critical", "unreachable"]),
    );
    expect(router.role).toBe("router");
    // Every picture in the set is still the deck's own PNG.
    expect(iconsIn("ciscopng").every((icon) => icon.body.includes("data:image/png;base64,"))).toBe(true);
  });

  test("the cable rail comes with its pictures", () => {
    for (const key of ["auto", "console", "straight", "cross", "fiber_sm", "serial_dce", "serial_dte", "usb"]) {
      expect(CABLE_ART[key]).toMatch(/^data:image\//);
    }
  });
});

describe("naming devices and ports the Packet Tracer way", () => {
  test("a device is named after what it is", () => {
    expect(baseName("classic:router")).toBe("Router");
    expect(baseName("classic:layer-3-switch")).toBe("Multilayer Switch");
    expect(baseName("classic:workgroup-switch")).toBe("Switch");
    expect(baseName("classic:pc")).toBe("PC");
    expect(baseName("secadc:firewall")).toBe("Firewall");
    expect(baseName(null)).toBe("Device");
  });

  test("names count up from zero", () => {
    const d = network(device("classic:router", "Router0"), device("classic:router", "Router1"));
    expect(uniqueName(d, "Router")).toBe("Router2");
    expect(uniqueName(d, "Switch")).toBe("Switch0");
  });

  test("ports are named by the device's role and the cable's kind", () => {
    expect(portName("router", "straight", 0)).toBe("GigabitEthernet0/0");
    expect(portName("switch", "straight", 0)).toBe("FastEthernet0/1");
    expect(portName("l3switch", "fiber_mm", 1)).toBe("GigabitEthernet1/1/2");
    expect(portName("router", "serial", 1)).toBe("Serial0/0/1");
    expect(portName("host", "console", 0)).toBe("RS 232");
    expect(portName("switch", "console", 0)).toBe("Console");
    expect(shortPort("GigabitEthernet0/1")).toBe("Gig0/1");
    expect(shortPort("FastEthernet0/2")).toBe("Fa0/2");
    expect(shortPort("Serial0/0/0")).toBe("Se0/0/0");
  });

  test("the next port skips the ones in use", () => {
    const router = device("classic:router", "R0");
    const a = device("classic:pc", "PC0");
    const b = device("classic:pc", "PC1");
    const d = network(router, a, b);
    const first = wiredLink(d, endpointOn(router.id), endpointOn(a.id), "straight");
    d.elements.push(first);
    expect(first.fromPort).toBe("GigabitEthernet0/0");
    expect(first.toPort).toBe("FastEthernet0");
    expect(nextPort(d, router.id, "straight")).toBe("GigabitEthernet0/1");
    // A different kind of cable counts its own ports.
    expect(nextPort(d, router.id, "serial")).toBe("Serial0/0/0");
  });

  test("automatic picks cross-over for like devices and straight-through for unlike", () => {
    expect(autoCable("switch", "switch")[0]).toBe("cross");
    expect(autoCable("router", "router")[0]).toBe("cross");
    expect(autoCable("switch", "router")[0]).toBe("straight");
    expect(autoCable("host", "hub")[0]).toBe("straight");
    expect(autoCable("router", "cloud")[0]).toBe("serial");
    expect(autoCable("cloud", "modem", "", "Cable modem")[0]).toBe("coax");
    expect(autoCable("optical", "optical")[0]).toBe("fiber_sm");
  });

  test("serial DTE clocks from the far end", () => {
    expect(resolveCable("serial_dce", undefined, undefined)).toMatchObject({ cable: "serial", dce: "from" });
    expect(resolveCable("serial_dte", undefined, undefined)).toMatchObject({ cable: "serial", dce: "to" });
    const sw = device("classic:workgroup-switch", "S0");
    const r = device("classic:router", "R0");
    expect(resolveCable("auto", sw, r).cable).toBe("straight");
  });

  test("a wired link takes the cable's look and turns its lights on", () => {
    const a = device("classic:router", "R0");
    const b = device("classic:router", "R1");
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "serial_dte");
    expect(link.cable).toBe("serial");
    expect(link.router).toBe("zigzag");
    expect(link.status).toBe("up");
    expect(link.dce).toBe("to");
    expect(link.fromPort).toBe("Serial0/0/0");
    expect(link.toPort).toBe("Serial0/0/0");
  });

  test("swapping ends carries the ports and the clock with their devices", () => {
    const a = device("classic:router", "R0");
    const b = device("classic:router", "R1");
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "serial_dce");
    link.fromPort = "Serial0/0/0";
    link.toPort = "Serial0/0/1";
    link.marks.push(makeLinkMark({ t: 0.2, side: 1 }));
    swapEnds(link);
    expect(link.from.nodeId).toBe(b.id);
    expect(link.fromPort).toBe("Serial0/0/1");
    expect(link.toPort).toBe("Serial0/0/0");
    expect(link.dce).toBe("to");
    expect(link.marks[0]!.t).toBeCloseTo(0.8);
    expect(link.marks[0]!.side).toBe(-1);
  });

  test("renumbering and the bill of materials", () => {
    const a = device("classic:workgroup-switch", "S0");
    const b = device("classic:workgroup-switch", "S1");
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "cross");
    link.fromPort = "junk";
    d.elements.push(link);
    renumberPorts(d, link);
    expect(link.fromPort).toBe("FastEthernet0/1");
    d.elements.push(wiredLink(d, endpointOn(a.id), endpointOn(b.id), "cross"));
    expect(cableCounts(d)).toEqual([["cross", 2]]);
  });
});

describe("the new fields in the file", () => {
  test("an older diagram comes back with the network fields at rest", () => {
    const diagram = normalizeDiagram({
      elements: [
        { kind: "node", id: "a", label: "A" },
        { kind: "node", id: "b", label: "B" },
        { kind: "zone", id: "z", label: "Z" },
        { kind: "link", id: "l", from: { nodeId: "a" }, to: { nodeId: "b" } },
      ],
    });
    const [a, , zone, link] = diagram.elements;
    expect(a!.kind === "node" && a!.status).toBe("default");
    expect(zone!.kind === "zone" && zone!.shape).toBe("rect");
    expect(zone!.kind === "zone" && zone!.security).toBe("");
    expect(link).toMatchObject({
      cable: null,
      fromPort: "",
      toPort: "",
      status: "none",
      weight: "",
      dce: "from",
      autoMarks: true,
      marks: [],
    });
  });

  test("everything survives a save and a reopen", () => {
    const a = device("classic:router", "R0");
    a.status = "critical";
    a.iconColor = "#7A3FB8";
    const b = device("secadc:firewall", "FW0", 300);
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "fiber_mm");
    link.weight = "10";
    link.status = "blocking";
    link.autoMarks = false;
    link.marks.push(
      makeLinkMark({ kind: "glyph", glyph: "vpn", t: 0.3, side: -1, color: "#7A3FB8", size: 1.4 }),
      makeLinkMark({ kind: "icon", icon: "classic:cloud", reverse: true, side: 0 }),
    );
    d.elements.push(link, makeZone({ label: "DMZ", security: "50", shape: "ellipse" }));
    const doc = emptyDoc();
    doc.pages[0]!.blocks = [diagramBlock(d)];
    const back = fromHtml(toHtml(doc))!;
    const diagram = (back.pages[0]!.blocks[0] as { diagram: Diagram }).diagram;
    expect(JSON.stringify(diagram.elements)).toBe(JSON.stringify(d.elements));
  });

  test("bad values are cleaned up", () => {
    const diagram = normalizeDiagram({
      elements: [
        { kind: "node", id: "a", status: "on fire" },
        { kind: "zone", id: "z", shape: "hexagon", security: "150" },
        {
          kind: "link",
          id: "l",
          from: { nodeId: "a" },
          to: { x: 1, y: 1 },
          cable: "string and tin cans",
          status: "sideways",
          dce: "neither",
          marks: [{ kind: "sparkle", t: 4, side: 9, size: 90 }, "nonsense"],
        },
      ],
    });
    const [node, zone, link] = diagram.elements as [NodeElement, { shape: string; security: string }, LinkElement];
    expect(node.status).toBe("default");
    expect(zone.shape).toBe("rect");
    expect(zone.security).toBe("100");
    expect(link.cable).toBeNull();
    expect(link.status).toBe("none");
    expect(link.dce).toBe("from");
    expect(link.marks).toHaveLength(1);
    expect(link.marks[0]).toMatchObject({ kind: "tag", t: 1, side: 1, size: 2.5 });
  });
});

describe("drawing the network", () => {
  test("a plain drawing gets no lights, ports, pills or filters", () => {
    const a = makeNode({ label: "A" });
    const b = makeNode({ label: "B", x: 400 });
    const d = network(a, b);
    d.elements.push(makeLink(endpointOn(a.id), endpointOn(b.id)));
    const svg = renderDiagram(d);
    expect(svg).not.toContain("#28B14A");
    expect(svg).not.toContain("noter-tone");
    expect(svg).not.toContain("Security level");
  });

  test("lights, ports, the weight and the fibre tag are drawn", () => {
    const a = device("classic:layer-3-switch", "Core", 0, 0);
    const b = device("classic:workgroup-switch", "Access", 400, 0);
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "fiber_mm");
    link.weight = "10";
    d.elements.push(link);
    const svg = renderDiagram(d);
    expect(svg).toContain("#28B14A"); // the up light
    expect(svg).toContain("Gig1/1/1"); // the core's port, shortened
    expect(svg).toContain(">10</text>"); // the weight pill
    expect(svg).toContain(">MM</text>");
    link.status = "down";
    expect(renderDiagram(d)).toContain("#D8352B");
    link.status = "blocking";
    expect(renderDiagram(d)).toContain("#E7A131");
  });

  test("a serial link draws its clock at the DCE end", () => {
    const a = device("classic:router", "R0", 0, 0);
    const b = device("classic:router", "R1", 400, 0);
    const d = network(a, b);
    d.elements.push(wiredLink(d, endpointOn(a.id), endpointOn(b.id), "serial_dce"));
    expect(renderDiagram(d)).toContain('d="M7 3.8V7l2.2 1.4"');
  });

  test("a state with its own drawing uses it; one without is drawn from a recoloured copy", () => {
    const drawn = device("secadc:firewall", "FW");
    drawn.status = "critical";
    const d = network(drawn);
    let svg = renderDiagram(d);
    expect(svg).toContain(ICONS["secadc:firewall"]!.states!.critical!.slice(0, 80));

    const classic = device("classic:router", "R", 200);
    classic.status = "minor";
    d.elements.push(classic);
    svg = renderDiagram(d);
    const original = /data:image\/png;base64,[A-Za-z0-9+/=]+/.exec(ICONS["classic:router"]!.body)![0];
    // Real pixels, not a filter: WeasyPrint draws no filters.
    expect(svg).not.toContain("<filter");
    expect(svg).not.toContain(original);
    expect(svg).toContain(recolouredBody(ICONS["classic:router"]!, DEVICE_STATUS_COLOR.minor)!.slice(0, 200));
  });

  test("a tint recolours a picture, and a line icon takes a state's colour directly", () => {
    const picture = device("classic:router", "R");
    picture.iconColor = "#7A3FB8";
    const line = makeNode({ icon: "lucide:server", status: "critical", x: 300 });
    const svg = renderDiagram(network(picture, line));
    expect(svg).toContain(recolouredBody(ICONS["classic:router"]!, "#7A3FB8")!.slice(0, 200));
    expect(svg).not.toContain("<filter");
    expect(svg).toContain('stroke="#D5333A"');
  });

  test("a tinted vector icon has its fills moved onto the colour", () => {
    const vector = device("secadc:firewall", "FW");
    vector.iconColor = "#28B14A";
    const svg = renderDiagram(network(vector));
    expect(svg).toContain(recolouredBody(ICONS["secadc:firewall"]!, "#28B14A")!);
    expect(svg).not.toContain(ICONS["secadc:firewall"]!.body);
  });

  test("zones print their security level, and can be ellipses", () => {
    const d = network();
    d.elements.push(makeZone({ label: "DMZ", security: "50", shape: "ellipse" }));
    const svg = renderDiagram(d);
    expect(svg).toContain("Security level 50");
    expect(svg).toContain("<ellipse");
  });

  test("markers follow the drawn line, curves included", () => {
    const a = makeNode({ x: 0, y: 0 });
    const b = makeNode({ x: 400, y: 300 });
    const d = network(a, b);
    const link = makeLink(endpointOn(a.id), endpointOn(b.id), { router: "curve" });
    const path = drawnPath(link, linkGeometry(link, d));
    expect(path.length).toBeGreaterThan(10);
    const walker = pathWalker(path);
    const start = walker.at(0);
    const end = walker.at(walker.length);
    expect(start.x).toBeCloseTo(path[0]!.x);
    expect(end.y).toBeCloseTo(path[path.length - 1]!.y);
    // The normal is a unit vector square to the tangent.
    const mid = walker.at(walker.length / 2);
    expect(Math.hypot(mid.normal.x, mid.normal.y)).toBeCloseTo(1);
    expect(mid.normal.x * mid.dir.x + mid.normal.y * mid.dir.y).toBeCloseTo(0);

    link.marks.push(makeLinkMark({ kind: "tag", text: "LACP" }), makeLinkMark({ kind: "glyph", glyph: "lock" }));
    d.elements.push(link);
    const svg = renderDiagram(d);
    expect(svg).toContain(">LACP</text>");
    expect(svg).toContain('<rect x="3.5" y="7" width="9"');
  });
});

describe("cables drawn the way Topology Bench draws them", () => {
  /** Two routers side by side, and a cable between them. */
  const pair = (cable = "straight", dy = 0) => {
    const a = device("classic:router", "R0", 0, 0);
    const b = device("classic:router", "R1", 400, dy);
    const d = network(a, b);
    const link = wiredLink(d, endpointOn(a.id), endpointOn(b.id), cable);
    d.elements.push(link);
    return { a, b, d, link };
  };

  test("a cable runs between the pictures, cut back just outside each", () => {
    const { a, b, d, link } = pair();
    const g = linkGeometry(link, d);
    const artA = iconSlot(a)!.art;
    const artB = iconSlot(b)!.art;
    expect(g.plain).toBe(true);
    expect(g.points).toHaveLength(2);
    // Level with the middle of the pictures, not the middle of the boxes.
    expect(g.points[0]!.y).toBeCloseTo(artA.y + artA.h / 2, 5);
    // Two units clear of the artwork at each end.
    expect(g.points[0]!.x).toBeCloseTo(artA.x + artA.w + 2, 5);
    expect(g.points[1]!.x).toBeCloseTo(artB.x - 2, 5);
  });

  test("leaving downwards, it clears the words under the picture too", () => {
    const top = device("classic:router", "Core-MLS1", 0, 0);
    top.text = "Catalyst 3650";
    const bottom = device("classic:router", "SW", 0, 400);
    const d = network(top, bottom);
    const link = wiredLink(d, endpointOn(top.id), endpointOn(bottom.id), "straight");
    d.elements.push(link);
    const g = linkGeometry(link, d);
    expect(g.points[0]!.y).toBeGreaterThan(iconSlot(top)!.captionBottom);
  });

  test("several cables between one pair fan out 16 apart", () => {
    const { a, b, d, link } = pair();
    const second = wiredLink(d, endpointOn(a.id), endpointOn(b.id), "straight");
    d.elements.push(second);
    const first = linkGeometry(link, d);
    const other = linkGeometry(second, d);
    expect(Math.abs(first.points[0]!.y - other.points[0]!.y)).toBeCloseTo(16, 5);
  });

  test("serial takes one Z in the middle, and its furniture follows the straight run", () => {
    const { d, link } = pair("serial");
    const g = linkGeometry(link, d);
    expect(g.points).toHaveLength(4);
    expect(g.guide).toHaveLength(2);
    // The path is drawn as it is: no sawtooth added.
    expect(renderDiagram(d)).toContain(`d="M ${g.points.map((p) => `${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}`).join(" L ")}"`);
  });

  test("console bows out to one side", () => {
    const { d, link } = pair("console");
    const g = linkGeometry(link, d);
    const lowest = Math.max(...g.points.map((p) => Math.abs(p.y - g.points[0]!.y)));
    expect(lowest).toBeGreaterThan(40);
  });

  test("a midpoint or a pinned end hands the link back to ordinary routing", () => {
    const { d, link } = pair();
    link.points = [{ x: 200, y: 200 }];
    expect(linkGeometry(link, d).plain).toBeUndefined();
    link.points = [];
    link.from.port = "top";
    expect(linkGeometry(link, d).plain).toBeUndefined();
  });

  test("the weight sits half way between the devices, not half way along what shows", () => {
    const top = device("classic:router", "A", 0, 0);
    top.text = "A long model line";
    const bottom = device("classic:router", "B", 0, 300);
    const d = network(top, bottom);
    const link = wiredLink(d, endpointOn(top.id), endpointOn(bottom.id), "straight");
    link.weight = "10";
    d.elements.push(link);
    const g = linkGeometry(link, d);
    const artTop = iconSlot(top)!.art;
    const artBottom = iconSlot(bottom)!.art;
    expect(g.mid.y).toBeCloseTo((artTop.y + artTop.h / 2 + artBottom.y + artBottom.h / 2) / 2, 5);
  });

  test("a cross-over is dashed 8 5 with square ends, a straight-through solid", () => {
    const cross = pair("cross");
    expect(renderDiagram(cross.d)).toContain('stroke-linecap="butt" stroke-linejoin="round" stroke-dasharray="8 5"');
    const straight = pair("straight");
    const svg = renderDiagram(straight.d);
    expect(svg).toContain('stroke-linecap="butt"');
    expect(svg).not.toContain("stroke-dasharray");
  });

  test("a cable's label is dark and set beside the line, not boxed on it", () => {
    const { d, link } = pair();
    link.label = "10.0.0.0/30";
    const svg = renderDiagram(d);
    expect(svg).toContain('fill="#1B2A3A">10.0.0.0/30</text>');
    expect(svg).not.toContain('opacity="0.92"');
  });
});
