import { describe, expect, test } from "bun:test";
import { canvasJson, canvasToDiagram, diagramToCanvas } from "./jsoncanvas";
import { emptyDiagram, endpointOn, freeEndpoint, makeLink, makeNode, makeZone } from "./diagram";
import { normalizeDiagram } from "./serialize";
import type { NodeElement, ZoneElement, LinkElement } from "./types";

const SAMPLE = {
  nodes: [
    { id: "g1", type: "group", x: -400, y: -300, width: 800, height: 500, label: "Backend", color: "4" },
    { id: "a", type: "text", x: -350, y: -250, width: 250, height: 80, text: "# API\nServes requests", color: "1" },
    { id: "b", type: "file", x: 50, y: -250, width: 250, height: 80, file: "Notes/Database.md" },
    { id: "c", type: "link", x: 50, y: 0, width: 250, height: 80, url: "https://example.com/", color: "#3366ff" },
  ],
  edges: [
    { id: "e1", fromNode: "a", fromSide: "right", toNode: "b", toSide: "left", label: "reads" },
    { id: "e2", fromNode: "b", toNode: "c", toEnd: "none", fromEnd: "arrow" },
    { id: "e3", fromNode: "a", toNode: "missing" },
  ],
};

describe("JSON Canvas", () => {
  test("a canvas becomes a drawing", () => {
    const diagram = canvasToDiagram(JSON.stringify(SAMPLE));
    const nodes = diagram.elements.filter((e): e is NodeElement => e.kind === "node");
    const zones = diagram.elements.filter((e): e is ZoneElement => e.kind === "zone");
    const links = diagram.elements.filter((e): e is LinkElement => e.kind === "link");
    expect(zones.map((z) => z.label)).toEqual(["Backend"]);
    expect(nodes.map((n) => [n.label, n.text])).toEqual([
      ["API", "Serves requests"],
      ["Database", "Notes/Database.md"],
      ["example.com", "https://example.com/"],
    ]);
    expect(nodes[1]!.shape).toBe("document");
    expect(nodes[2]!.stroke).toBe("#3366ff");
    expect(links).toHaveLength(2);
    expect(links[0]!.from.port).toBe("right");
    expect(links[0]!.label).toBe("reads");
    expect([links[1]!.arrowStart, links[1]!.arrowEnd]).toEqual(["arrow", "none"]);
    // Shifted to start at the margin, nothing negative.
    expect(Math.min(...nodes.map((n) => n.x), ...zones.map((z) => z.x))).toBeGreaterThanOrEqual(0);
    // And it survives the normaliser unchanged in shape.
    expect(normalizeDiagram(JSON.parse(JSON.stringify(diagram))).elements).toHaveLength(diagram.elements.length);
  });

  test("a drawing becomes a canvas and back", () => {
    const diagram = emptyDiagram();
    const zone = makeZone({ label: "Site", x: 0, y: 0, w: 600, h: 400 });
    const a = makeNode({ label: "Router", text: "edge", x: 40, y: 40 });
    const b = makeNode({ label: "Switch", x: 300, y: 40, stroke: "#16a34a" });
    const link = makeLink(endpointOn(a.id, "right"), endpointOn(b.id), { label: "uplink" });
    const loose = makeLink(endpointOn(a.id), freeEndpoint(10, 10));
    diagram.elements.push(zone, a, b, link, loose);

    const canvas = diagramToCanvas(diagram);
    expect(canvas.nodes.map((n) => n.type)).toEqual(["group", "text", "text"]);
    expect(canvas.nodes[1]!.text).toBe("Router\n\nedge");
    expect(canvas.nodes[2]!.color).toBe("4");
    expect(canvas.edges).toEqual([{ id: link.id, fromNode: a.id, toNode: b.id, fromSide: "right", label: "uplink" }]);

    const back = canvasToDiagram(canvasJson(canvas));
    const labels = back.elements.map((e) => (e.kind === "node" || e.kind === "zone" ? e.label : e.kind));
    expect(labels).toEqual(["Site", "Router", "Switch", "link"]);
    const node = back.elements[1] as NodeElement;
    expect(node.text).toBe("edge");
    expect(canvasToDiagram(canvasJson(diagramToCanvas(back))).elements).toHaveLength(4);
  });

  test("not a canvas", () => {
    expect(() => canvasToDiagram("{\"hello\":1}")).toThrow();
    expect(canvasToDiagram({ nodes: [] }).elements).toEqual([]);
  });
});
