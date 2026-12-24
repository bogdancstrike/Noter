import { describe, expect, test } from "bun:test";
import {
  LINK_PRESETS,
  defaultCanvas,
  endpointOn,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeLinkMark,
  makeNode,
  makeZone,
} from "./diagram";
import { escapeHtml } from "./encode";
import { CABLE_FONT, LINK_GLYPHS, entityWidth, gridFill, iconAt, renderDiagram, sceneBody, sceneDefs, zoneBarHeight } from "./render";
import type { Cable, Diagram, DiagramElement, LinkElement, NodeElement, NodeShape } from "./types";

function scene(elements: DiagramElement[], canvas: Partial<Diagram["canvas"]> = {}): Diagram {
  return { canvas: { ...defaultCanvas(), autoFit: false, ...canvas }, elements };
}

/** Renders the diagram and parses it, so tests can ask the DOM what was drawn. */
function draw(diagram: Diagram, interactive = false): { svg: string; root: Element } {
  const svg = renderDiagram(diagram, { interactive });
  const holder = document.createElement("div");
  holder.innerHTML = svg;
  return { svg, root: holder.firstElementChild! };
}

function nodeSvg(partial: Partial<NodeElement>, interactive = false): string {
  return draw(scene([makeNode({ id: "n1", ...partial })]), interactive).svg;
}

/** Two nodes far apart and a link between them, with the link patched. */
function linked(patch: Partial<LinkElement>, cable?: Cable): { diagram: Diagram; link: LinkElement } {
  const a = makeNode({ id: "a", x: 40, y: 200, w: 80, h: 60 });
  const b = makeNode({ id: "b", x: 640, y: 200, w: 80, h: 60 });
  const preset = cable ? LINK_PRESETS.find((entry) => entry.id === `cable-${cable}`)!.apply : {};
  const link = makeLink(endpointOn("a"), endpointOn("b"), {
    id: "l1",
    router: "straight",
    ...preset,
    ...(cable ? { cable } : {}),
    ...patch,
  });
  return { diagram: scene([a, b, link]), link };
}

describe("node shapes", () => {
  const shapes: [NodeShape, string][] = [
    ["rect", "<rect"],
    ["round", 'rx="10"'],
    ["stadium", 'rx="45"'],
    ["ellipse", "<ellipse"],
    ["circle", "<circle"],
    ["diamond", "<polygon"],
    ["hexagon", "<polygon"],
    ["parallelogram", "<polygon"],
    ["cylinder", " A "],
    ["document", " C "],
    ["cloud", " A "],
    ["note", "<path"],
    ["subprocess", "<rect"],
  ];
  for (const [shape, mark] of shapes) {
    test(`${shape} draws its outline`, () => {
      const svg = nodeSvg({ shape, label: `A ${shape}` });
      expect(svg).toContain(mark);
      expect(svg).toContain(`A ${shape}</text>`);
    });
  }

  test("a bare node draws no outline, and the editor gets a hit target", () => {
    const plain = draw(scene([makeNode({ id: "n1", shape: "bare" })])).root;
    expect(plain.querySelector(".el--node rect")).toBeNull();
    const live = draw(scene([makeNode({ id: "n1", shape: "bare" })]), true).root;
    const group = live.querySelector('[data-id="n1"]')!;
    expect(group.getAttribute("data-kind")).toBe("node");
    expect(group.querySelector('rect[fill="transparent"]')).not.toBeNull();
  });

  test("transparent fill, no stroke, dashes and a shadow", () => {
    const svg = nodeSvg({ shape: "rect", fill: "transparent", strokeWidth: 0, dashed: true, shadow: true });
    expect(svg).toContain('fill="none" stroke="none"');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('filter="url(#noter-shadow-n1)"');
    expect(svg).toContain('<filter id="noter-shadow-n1"');
  });

  test("BPMN events are rings of different weights, labelled below", () => {
    const start = nodeSvg({ shape: "event-start", w: 40, h: 40, label: "Go", dashed: true, shadow: true });
    expect(start.match(/<circle/g)!.length).toBe(1);
    expect(start).toContain('stroke-dasharray="6 4"');
    expect(nodeSvg({ shape: "event-intermediate", w: 40, h: 40 }).match(/<circle/g)!.length).toBe(2);
    const end = nodeSvg({ shape: "event-end", w: 40, h: 40, strokeWidth: 1, label: "Stop", align: "left" });
    expect(end).toContain('stroke-width="3.6"');
    // Below the ring: the words sit lower than the shape's bottom.
    const y = Number(/<text x="[^"]+" y="([^"]+)"/.exec(end)![1]);
    expect(y).toBeGreaterThan(80 + 40);
    expect(end).toContain('text-anchor="middle"');
  });

  test("gateways wear their mark and a label above", () => {
    const x = nodeSvg({ shape: "gateway-x", w: 50, h: 50, label: "Which?" });
    expect(x).toContain("<polygon");
    expect(x).toMatch(/<path d="M[\d.]+ [\d.]+l/);
    const y = Number(/<text x="[^"]+" y="([^"]+)"/.exec(x)![1]);
    expect(y).toBeLessThan(80);
    expect(nodeSvg({ shape: "gateway-plus", w: 50, h: 50 })).toMatch(/h[\d.]+M[\d.]+ [\d.]+v/);
    expect(nodeSvg({ shape: "gateway-o", w: 50, h: 50 })).toContain("<circle");
  });

  test("an annotation is only a bracket", () => {
    const svg = nodeSvg({ shape: "annotation", strokeWidth: 0.5 });
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke-width="1.2"');
  });
});

describe("node icons", () => {
  test("a background icon is faint and behind the words", () => {
    const svg = nodeSvg({ icon: "lucide:server", iconPlacement: "background", label: "DB" });
    expect(svg).toContain('opacity="0.14"');
    expect(svg).toContain("DB</text>");
  });

  test("an icon-only node has no words", () => {
    const svg = nodeSvg({ icon: "lucide:server", iconPlacement: "only", label: "Hidden" });
    expect(svg).toContain("<svg x=");
    expect(svg).not.toContain("Hidden");
  });

  test("an icon on the left pushes the words right", () => {
    const svg = nodeSvg({ icon: "lucide:server", iconPlacement: "left", label: "Server", align: "left" });
    const iconX = Number(/<svg x="([^"]+)"/.exec(svg.slice(svg.indexOf("layer--nodes")))![1]);
    const textX = Number(/<text x="([^"]+)"/.exec(svg)![1]);
    expect(textX).toBeGreaterThan(iconX + 28);
  });

  test("a bare device's caption wears a halo in the page colour", () => {
    const svg = draw(scene([makeNode({ id: "n1", shape: "bare", icon: "lucide:server", iconPlacement: "top", label: "Box" })], { background: "#fafafa" })).svg;
    expect(svg).toContain('stroke="#fafafa" stroke-width="3.5"');
    const boxed = nodeSvg({ icon: "lucide:server", iconPlacement: "top", label: "Box" });
    expect(boxed).not.toContain('stroke-width="3.5"');
  });

  test("an icon events and gateways carry keeps the label inside", () => {
    const svg = nodeSvg({ shape: "event-start", icon: "lucide:server", iconPlacement: "left", label: "In" });
    expect(svg).toContain("In</text>");
  });

  test("status: a line icon takes the status colour", () => {
    const svg = nodeSvg({ icon: "lucide:server", status: "critical" });
    expect(svg).toContain('stroke="#D5333A"');
  });

  test("status: an icon with its own drawing for it wears that drawing", () => {
    const plain = nodeSvg({ icon: "ciscopng:router" });
    const major = nodeSvg({ icon: "ciscopng:router", status: "major" });
    expect(major).not.toBe(plain);
  });

  test("status and tint: a painted icon is drawn from a recoloured copy", () => {
    const plain = nodeSvg({ icon: "iso:server" });
    const status = nodeSvg({ icon: "iso:server", status: "warning" });
    const tinted = nodeSvg({ icon: "iso:server", iconColor: "#ff0000" });
    expect(status).not.toBe(plain);
    expect(tinted).not.toBe(plain);
    expect(tinted).not.toBe(status);
  });

  test("an unknown icon falls back to the plain ink", () => {
    const svg = nodeSvg({ icon: "nope:none", iconPlacement: "top", label: "X" });
    expect(svg).toContain("X</text>");
  });

  test("iconAt rounds and escapes", () => {
    expect(iconAt("lucide:server", 1.234, 2.345, 10.01, '"red"')).toContain('stroke="&quot;red&quot;"');
    expect(iconAt("nope", 0, 0, 1, "red")).toBe("");
  });
});

describe("text, zones and legends", () => {
  test("free text aligns, italicises and skips blank lines", () => {
    for (const align of ["left", "center", "right"] as const) {
      const svg = draw(scene([makeCaption({ id: "t1", text: "One\n\nTwo", align, italic: true })]), true).svg;
      expect(svg).toContain('font-style="italic"');
      expect(svg.match(/<text/g)!.length).toBe(2);
      expect(svg).toContain('data-kind="text"');
      expect(svg).toContain(`text-anchor="${align === "left" ? "start" : align === "right" ? "end" : "middle"}"`);
    }
  });

  test("an ellipse zone centres its name and security pill, with a hit box", () => {
    const svg = draw(scene([makeZone({ id: "z1", shape: "ellipse", label: "DMZ", security: "50" })]), true).svg;
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("DMZ</text>");
    expect(svg).toContain("Security level 50</text>");
    expect(svg).toContain('fill="transparent"');
    const bare = draw(scene([makeZone({ id: "z1", shape: "ellipse", label: "", security: "10", dashed: false })])).svg;
    expect(bare).toContain("Security level 10");
    expect(bare).not.toContain("stroke-dasharray");
  });

  test("a title-bar zone puts its name in a band", () => {
    const zone = makeZone({ id: "z1", style: "titlebar", label: "Site", security: "100" });
    const svg = draw(scene([zone])).svg;
    expect(svg).toContain('fill="#ffffff">Site</text>');
    expect(svg).toContain('fill-opacity="0.25"');
    expect(zoneBarHeight(zone)).toBe(Math.round(13 * 2.4));
    const unnamed = draw(scene([makeZone({ id: "z1", style: "titlebar", label: "", security: "" })])).svg;
    expect(unnamed).not.toContain("</text>");
    expect(draw(scene([makeZone({ id: "z1", style: "titlebar", label: "", security: "5" })])).svg).toContain("Security level 5");
  });

  test("saved text and a plain zone carry no editor hooks or pill", () => {
    const text = draw(scene([makeCaption({ id: "t1", text: "Saved" })])).svg;
    expect(text).not.toContain("data-id");
    expect(text).not.toContain('fill="transparent"');
    const zone = draw(scene([makeZone({ id: "z1", label: "Plain", security: "  " })])).svg;
    expect(zone).toContain("Plain</text>");
    expect(zone).not.toContain("Security level");
  });

  test("a corner zone puts a pill beside its name", () => {
    const svg = draw(scene([makeZone({ id: "z1", label: "Inside", security: "100" })])).svg;
    expect(svg).toContain("Inside</text>");
    expect(svg).toContain('fill-opacity="0.16"');
    expect(draw(scene([makeZone({ id: "z1", label: "", security: "1" })])).svg).toContain("Security level 1");
  });

  test("a legend shows a sample of each line, zigzag and dashes included", () => {
    const legend = makeLegend({
      id: "lg",
      title: "",
      entries: [
        { id: "e1", label: "WAN", stroke: "#f00", strokeWidth: 2, dash: "solid", router: "zigzag" },
        { id: "e2", label: "Backup", stroke: "#0f0", strokeWidth: 2, dash: "dashed", router: "straight" },
      ],
    });
    const svg = draw(scene([legend])).svg;
    expect(svg).toContain("WAN</text>");
    expect(svg).toContain("stroke-dasharray");
    expect(svg).not.toContain('font-weight="700"');
    expect(draw(scene([makeLegend({ id: "lg2" })])).svg).toContain("Legend</text>");
  });
});

describe("entities", () => {
  test("header, note, keyed fields and NOT NULL", () => {
    const entity = makeEntity({
      id: "en1",
      name: "Order",
      note: "one per sale",
      shadow: true,
      fields: [
        makeField({ name: "id", type: "int", key: "pk", required: true }),
        makeField({ name: "customer", type: "int", key: "fk" }),
        makeField({ name: "both", key: "pfk" }),
        makeField({ name: "memo" }),
      ],
    });
    const svg = draw(scene([entity]), true).svg;
    expect(svg).toContain("Order</text>");
    expect(svg).toContain("one per sale</text>");
    for (const mark of ["PK", "FK", "PF"]) expect(svg).toContain(`>${mark}</text>`);
    expect(svg).toContain("int  NOT NULL</text>");
    expect(svg.match(/text-decoration="underline"/g)!.length).toBe(2);
    expect(svg).toContain('filter="url(#noter-shadow-en1)"');
    expect(svg.match(/<line /g)!.length).toBe(3);
  });

  test("entityWidth grows with the widest row and never drops under 160", () => {
    const small = makeEntity({ name: "A", fields: [] });
    expect(entityWidth(small)).toBe(160);
    const wide = makeEntity({
      name: "A",
      note: "x",
      fields: [makeField({ name: "a_really_long_field_name_for_testing", type: "varchar(255)", required: true })],
    });
    expect(entityWidth(wide)).toBeGreaterThan(300);
    expect(entityWidth(wide) % 10).toBe(0);
  });
});

describe("arrowheads", () => {
  const kinds = ["arrow", "open", "dot", "circle", "cross", "bar", "diamond", "one-one", "zero-one", "many", "one-many", "zero-many"] as const;
  for (const kind of kinds) {
    test(`${kind} at the end and start`, () => {
      const { diagram } = linked({ arrowEnd: kind, arrowStart: kind });
      const { svg, root } = draw(diagram);
      const group = root.querySelector(".el--link")!;
      // The line itself plus a mark at each end.
      expect(group.children.length).toBeGreaterThan(2);
      expect(svg).toContain('stroke="#64748b"');
    });
  }

  test("no arrowheads draws just the line", () => {
    const { diagram } = linked({ arrowEnd: "none", arrowStart: "none" });
    expect(draw(diagram).root.querySelector(".el--link")!.children.length).toBe(1);
  });
});

describe("link furniture", () => {
  test("link lights: up, down, blocking, and a console cable's dots", () => {
    const up = draw(linked({ status: "up" }).diagram).svg;
    expect(up.match(/fill="#28B14A"/g)!.length).toBe(2);
    expect(draw(linked({ status: "down" }).diagram).svg.match(/fill="#D8352B"/g)!.length).toBe(2);
    expect(draw(linked({ status: "blocking" }).diagram).svg).toContain('fill="#E7A131"');
    expect(draw(linked({ status: "up" }, "console").diagram).svg).toContain('r="3.6" fill="#1B2A3A"');
    expect(up).toContain(`font-family="${CABLE_FONT}"`);
  });

  test("port names sit at each end with a halo", () => {
    const svg = draw(linked({ fromPort: "GigabitEthernet0/1", toPort: "Fa0/2", status: "up" }).diagram).svg;
    expect(svg).toContain("Gig0/1</text>");
    expect(svg).toContain("Fa0/2</text>");
    expect(svg).toContain('stroke-width="3.2"');
  });

  test("a serial cable gets a clock at its DCE end", () => {
    const from = draw(linked({ dce: "from" }, "serial").diagram).svg;
    const to = draw(linked({ dce: "to" }, "serial").diagram).svg;
    expect(from).toContain("scale(");
    expect(from).not.toBe(to);
    expect(draw(linked({ autoMarks: false, toPort: "x" }, "serial").diagram).svg).not.toContain("scale(");
  });

  test("fibre is tagged SM or MM, stepping aside from a weight pill", () => {
    expect(draw(linked({}, "fiber_sm").diagram).svg).toContain(">SM</text>");
    const mm = draw(linked({ weight: "10" }, "fiber_mm").diagram).svg;
    expect(mm).toContain(">MM</text>");
    expect(mm).toContain('rx="9" fill="#1B2A3A"');
    expect(mm).toContain(">10</text>");
  });

  test("markers of every kind", () => {
    const marks = [
      makeLinkMark({ kind: "tag", text: "LACP", t: 0.2 }),
      makeLinkMark({ kind: "tag", text: "", t: 0.3, size: 0, side: -1 }),
      makeLinkMark({ kind: "glyph", glyph: "shield", t: 0.4, color: "#123456" }),
      makeLinkMark({ kind: "glyph", glyph: "no-such", t: 0.45 }),
      makeLinkMark({ kind: "arrow", t: 0.5, reverse: true }),
      makeLinkMark({ kind: "arrow", t: 0.55 }),
      makeLinkMark({ kind: "clock", t: 0.6, side: 0 }),
      makeLinkMark({ kind: "clock", t: 0.62, color: "#f00" }),
      makeLinkMark({ kind: "icon", icon: "lucide:server", t: 0.7 }),
      makeLinkMark({ kind: "icon", icon: null, t: 1.5 }),
    ];
    const svg = draw(linked({ marks }).diagram).svg;
    expect(svg).toContain("LACP</text>");
    expect(svg).toContain(">Tag</text>");
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain(LINK_GLYPHS.lock![1].replace(/"C"/g, '"#049FD9"'));
    expect(svg).toContain('stroke-dasharray="2 2"');
    expect(svg).toContain('stroke="#ffffff" stroke-width="1" stroke-linejoin="round"');
    expect(svg).toContain('<svg x="');
  });

  test("a short link has no room for lights or ports", () => {
    const a = makeNode({ id: "a", x: 40, y: 40, w: 40, h: 40 });
    const b = makeNode({ id: "b", x: 90, y: 40, w: 40, h: 40 });
    const link = makeLink(endpointOn("a"), endpointOn("b"), { router: "straight", status: "up", fromPort: "Gi0/1", weight: "5" });
    const svg = draw(scene([a, b, link])).svg;
    expect(svg).not.toContain("#28B14A");
    expect(svg).not.toContain("Gi0/1");
  });
});

describe("cable strokes and labels", () => {
  test("a cross-over cable keeps Topology Bench's dashes with butt ends", () => {
    const svg = draw(linked({}, "cross").diagram).svg;
    expect(svg).toContain('stroke-linecap="butt"');
    expect(svg).toMatch(/stroke-dasharray="\d+ \d+"/);
  });

  test("a phone cable is round dots", () => {
    const svg = draw(linked({}, "phone").diagram).svg;
    expect(svg).toMatch(/stroke-dasharray="0.1 [\d.]+"/);
  });

  test("a straight cable is solid with butt ends; a changed dash is the ordinary pattern", () => {
    const straight = draw(linked({}, "straight").diagram).svg;
    expect(straight).toContain('stroke-linecap="butt"');
    const changed = draw(linked({ dash: "dotted" }, "straight").diagram).svg;
    expect(changed).not.toContain('stroke-linecap="butt"');
    expect(changed).toContain("stroke-dasharray");
  });

  test("a cable's label sits beside the line, outside a curve's bow", () => {
    const straight = draw(linked({ label: "uplink" }, "straight").diagram).svg;
    expect(straight).toContain("uplink</text>");
    const { diagram } = linked({ label: "bowed", router: "curve", points: [{ x: 380, y: 60 }] }, "straight");
    const curved = draw(diagram).svg;
    const y = Number(/<text x="[^"]+" y="([^"]+)"[^>]*fill="#1B2A3A">bowed/.exec(curved)![1]);
    expect(y).toBeLessThan(230);
  });

  test("a plain link's label lifts over a weight", () => {
    const flat = draw(linked({ label: "data" }).diagram).svg;
    const lifted = draw(linked({ label: "data", weight: "7" }).diagram).svg;
    const yOf = (svg: string) => Number(/<text x="[^"]+" y="([^"]+)"[^>]*>data<\/text>/.exec(svg)![1]);
    expect(yOf(lifted)).toBeLessThan(yOf(flat));
  });

  test("an interactive link has a fat invisible hit line", () => {
    const svg = draw(linked({}).diagram, true).svg;
    expect(svg).toContain('stroke="transparent" stroke-width="14"');
    expect(svg).toContain('data-kind="link"');
  });
});

describe("the scene", () => {
  test("a grid pattern named after the first element", () => {
    const diagram = scene([makeNode({ id: "first" })], { showGrid: true, grid: 8 });
    expect(sceneDefs(diagram)).toContain('<pattern id="noter-grid-first" width="40"');
    expect(gridFill(diagram)).toBe("url(#noter-grid-first)");
    expect(renderDiagram(diagram)).toContain('fill="url(#noter-grid-first)"');
  });

  test("an empty diagram has no defs and a fallback scope", () => {
    const empty = scene([]);
    expect(sceneDefs(empty)).toBe("");
    expect(gridFill(empty)).toBe("url(#noter-grid-0)");
    expect(sceneBody(empty)).toContain('class="layer layer--zones"');
  });

  test("esc escapes markup", () => {
    expect(escapeHtml(`<a href="x">&</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  });
});
