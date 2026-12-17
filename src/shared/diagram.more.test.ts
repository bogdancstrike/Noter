import { describe, expect, test } from "bun:test";
import {
  PALETTE,
  alignSnap,
  alignedX,
  anchorFromAlign,
  anchorPoint,
  anchoredEndpoint,
  blockHeight,
  consoleBulge,
  dashArray,
  entityHeight,
  fieldRowY,
  fitEntity,
  furniturePath,
  growCanvas,
  hue,
  laidOutLines,
  layered,
  lineHeight,
  makeLinkMark,
  snapTo,
  withGroups,
  anchorOnEdge,
  drawnPath,
  emptyDiagram,
  endpointOn,
  fitCanvas,
  fitCaption,
  freeEndpoint,
  groupsIn,
  hits,
  iconSlot,
  isBox,
  isLabelled,
  linkGeometry,
  linkPath,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
  membersOf,
  pathWalker,
  shapeInset,
  wrapText,
  zigzagPath,
} from "./diagram";
import { makeRack } from "./rack";
import type { Diagram, NodeElement, NodeShape } from "./types";

function pair(a: Partial<NodeElement> = {}, b: Partial<NodeElement> = {}): Diagram {
  const diagram = emptyDiagram();
  diagram.elements.push(
    makeNode({ id: "a", x: 0, y: 0, w: 100, h: 60, ...a }),
    makeNode({ id: "b", x: 400, y: 300, w: 100, h: 60, ...b }),
  );
  return diagram;
}

describe("element kinds and groups", () => {
  test("isBox is everything but a link; isLabelled is the four that hold prose", () => {
    const link = makeLink(endpointOn("a"), endpointOn("b"));
    const node = makeNode();
    const caption = makeCaption();
    const zone = makeZone();
    const entity = makeEntity();
    const legend = makeLegend();
    const rack = makeRack();
    expect([node, caption, zone, entity, legend, rack].every(isBox)).toBe(true);
    expect(isBox(link)).toBe(false);
    expect([node, caption, zone, entity].every(isLabelled)).toBe(true);
    expect(isLabelled(legend) || isLabelled(rack) || isLabelled(link)).toBe(false);
  });

  test("membersOf and groupsIn read the group labels", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "a", group: "g1" }), makeNode({ id: "b", group: "g1" }), makeNode({ id: "c", group: "g2" }), makeNode({ id: "d" }));
    expect(membersOf(diagram, "g1").map((element) => element.id)).toEqual(["a", "b"]);
    expect([...groupsIn(diagram, ["a", "c", "d"])].sort()).toEqual(["g1", "g2"]);
    expect(groupsIn(diagram, ["d"]).size).toBe(0);
  });
});

describe("canvas fitting and hit testing", () => {
  test("fitting slides loose link ends and midpoints along with the boxes", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeNode({ id: "a", x: 200, y: 200, w: 100, h: 50 }),
      makeLink(freeEndpoint(500, 260), freeEndpoint(520, 400), { points: [{ x: 510, y: 300 }] }),
    );
    expect(fitCanvas(diagram, 10)).toBe(true);
    const node = diagram.elements[0] as NodeElement;
    expect([node.x, node.y]).toEqual([10, 10]);
    const link = diagram.elements[1]!;
    if (link.kind !== "link") throw new Error("expected a link");
    expect([link.from.x, link.from.y, link.to.x, link.to.y]).toEqual([310, 70, 330, 210]);
    expect(link.points[0]).toEqual({ x: 320, y: 110 });
  });

  test("hits counts the edge as inside", () => {
    const box = { x: 0, y: 0, w: 10, h: 10 };
    expect(hits(box, { x: 10, y: 10 })).toBe(true);
    expect(hits(box, { x: 10.1, y: 5 })).toBe(false);
  });
});

describe("where links meet shapes", () => {
  test("an ellipse is met on its curve, a diamond on its slanted edge", () => {
    for (const shape of ["ellipse", "diamond"] as NodeShape[]) {
      const diagram = pair({ shape, x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 400, w: 100, h: 100 });
      const link = makeLink(endpointOn("a"), endpointOn("b"), { router: "straight" });
      const start = linkGeometry(link, diagram).points[0]!;
      // Heading to the lower right at 45 degrees: on a circle of radius 50
      // that is 35.4 out each way; on a diamond, 25.
      const expected = shape === "ellipse" ? 50 + 50 * Math.SQRT1_2 : 75;
      expect(start.x).toBeCloseTo(expected, 0);
      expect(start.y).toBeCloseTo(expected, 0);
    }
  });

  test("a link aimed at its own node's centre leaves on the right", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "a", x: 0, y: 0, w: 100, h: 60 }));
    const link = makeLink(endpointOn("a"), freeEndpoint(50, 30), { router: "straight" });
    expect(linkGeometry(link, diagram).points[0]).toEqual({ x: 100, y: 30 });
  });

  test("anchorOnEdge puts a spot on the nearest edge, with snapping", () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    expect(anchorOnEdge(box, { x: 95, y: 42 }, 4)).toEqual({ x: 1, y: 0.5 });
    expect(anchorOnEdge(box, { x: 33, y: 99 })).toEqual({ x: 0.33, y: 1 });
    expect(anchorOnEdge(box, { x: 2, y: 50 })).toEqual({ x: 0, y: 0.5 });
    expect(anchorOnEdge(box, { x: 50, y: 1 })).toEqual({ x: 0.5, y: 0 });
  });

  test("a field row link leaves the side the other end is on, or the side asked for", () => {
    const diagram = emptyDiagram();
    const field = makeField({ id: "f1", name: "user_id" });
    diagram.elements.push(
      makeEntity({ id: "e", x: 400, y: 0, w: 200, fields: [field] }),
      makeNode({ id: "n", x: 0, y: 0, w: 100, h: 60 }),
    );
    const toLeft = makeLink({ ...endpointOn("e"), field: "f1" }, endpointOn("n"), { router: "straight" });
    expect(linkGeometry(toLeft, diagram).points[0]!.x).toBe(400);
    const forced = makeLink({ ...toLeft.from, port: "right" }, endpointOn("n"), { router: "straight" });
    expect(linkGeometry(forced, diagram).points[0]!.x).toBe(600);
  });

  test("orthogonal routing between a side and a top port turns once", () => {
    const diagram = pair();
    const link = makeLink(endpointOn("a", "right"), endpointOn("b", "top"));
    const across = linkGeometry(link, diagram).points;
    const turned = makeLink(endpointOn("a", "bottom"), endpointOn("b", "left"));
    const down = linkGeometry(turned, diagram).points;
    expect(across.length).toBe(5);
    expect(down.length).toBe(5);
    // Right then top: the elbow is at the target's x, the source's y.
    expect(across[2]).toEqual({ x: across[3]!.x, y: across[1]!.y });
    expect(down[2]).toEqual({ x: down[1]!.x, y: down[3]!.y });
  });
});

describe("paths", () => {
  test("a curve through midpoints is a spline, both drawn and sampled", () => {
    const diagram = pair();
    const link = makeLink(endpointOn("a"), endpointOn("b"), { router: "curve", points: [{ x: 300, y: 0 }, { x: 300, y: 200 }] });
    const geometry = linkGeometry(link, diagram);
    const path = linkPath(link, geometry);
    expect(path.match(/C /g)?.length).toBe(3);
    const sampled = drawnPath(link, geometry);
    expect(sampled.length).toBe(1 + 3 * 12);
    expect(sampled[sampled.length - 1]).toEqual(geometry.points[geometry.points.length - 1]!);
  });

  test("a zigzag link that is not a cable draws a sawtooth", () => {
    const diagram = pair();
    const link = makeLink(endpointOn("a"), endpointOn("b"), { router: "zigzag" });
    const path = linkPath(link, linkGeometry(link, diagram));
    expect(path.startsWith("M ")).toBe(true);
    expect((path.match(/L /g) ?? []).length).toBeGreaterThan(6);
    expect(path).not.toContain("C ");
  });

  test("a walker over one point stays there", () => {
    const walker = pathWalker([{ x: 5, y: 6 }]);
    expect(walker.length).toBe(0);
    expect(walker.at(10)).toEqual({ x: 5, y: 6, dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 } });
    expect(pathWalker([]).at(0)).toMatchObject({ x: 0, y: 0 });
  });

  test("a zigzag too short for teeth is a straight segment; none at all is empty", () => {
    expect(zigzagPath([{ x: 0, y: 0 }, { x: 5, y: 0 }])).toBe("M 0 0 L 5 0");
    expect(zigzagPath([{ x: 0, y: 0 }])).toBe("");
  });

  test("alignSnap snaps on y and draws a horizontal guide", () => {
    const result = alignSnap({ rect: { x: 200, y: 52, w: 50, h: 20 }, others: [{ x: 0, y: 50, w: 40, h: 40 }], xEdges: [] });
    expect(result.dy).toBe(-2);
    expect(result.dx).toBe(0);
    expect(result.guides).toEqual([{ axis: "y", at: 50, from: 0, to: 250 }]);
  });
});

describe("text and icons", () => {
  test("wrapText keeps blank lines as empty lines", () => {
    expect(wrapText("one\n\ntwo", 500, 12)).toEqual(["one", "", "two"]);
  });

  test("shapeInset pads shapes that pinch in", () => {
    const want: [NodeShape, number][] = [
      ["diamond", 26], ["gateway-x", 26], ["gateway-plus", 26], ["gateway-o", 26],
      ["ellipse", 16], ["circle", 16], ["event-start", 16], ["event-intermediate", 16], ["event-end", 16],
      ["annotation", 10], ["hexagon", 14], ["parallelogram", 14], ["cloud", 22], ["rect", 0],
    ];
    for (const [shape, inset] of want) expect(shapeInset(shape)).toBe(inset);
  });

  test("an icon on the left or in the background has no icon slot", () => {
    expect(iconSlot(makeNode({ icon: "iso:router", iconPlacement: "left" }))).toBeNull();
    expect(iconSlot(makeNode({ icon: "iso:router", iconPlacement: "background" }))).toBeNull();
    expect(iconSlot(makeNode({ icon: "iso:router", iconPlacement: "only" }))).not.toBeNull();
  });

  test("fitCaption grows a caption to its lines, and ignores other boxes", () => {
    const caption = makeCaption({ text: "one\ntwo\nthree", w: 400, fontSize: 10, lineHeight: 1.5 });
    fitCaption(caption);
    expect(caption.h).toBe(45);
    const node = makeNode({ h: 33 });
    fitCaption(node);
    expect(node.h).toBe(33);
  });
});

describe("cables between devices", () => {
  test("icon-only devices and plain boxes are cabled centre to centre", () => {
    const diagram = pair({ icon: "iso:router", iconPlacement: "only", label: "" }, { icon: null });
    const link = makeLink(endpointOn("a"), endpointOn("b"), { cable: "straight", router: "straight" });
    const geometry = linkGeometry(link, diagram);
    expect(geometry.plain).toBe(true);
    expect(geometry.points.length).toBe(2);
  });

  test("two cables between a pair, either way round, fan out into parallel lanes", () => {
    const diagram = pair();
    const there = makeLink(endpointOn("a"), endpointOn("b"), { cable: "straight", router: "straight" });
    const back = makeLink(endpointOn("b"), endpointOn("a"), { cable: "straight", router: "straight" });
    diagram.elements.push(there, back);
    const p = linkGeometry(there, diagram).points;
    const q = linkGeometry(back, diagram).points;
    // Same direction, sixteen apart across it.
    const dir = { x: p[1]!.x - p[0]!.x, y: p[1]!.y - p[0]!.y };
    const length = Math.hypot(dir.x, dir.y);
    const across = Math.abs(((q[0]!.x - p[0]!.x) * -dir.y + (q[0]!.y - p[0]!.y) * dir.x) / length);
    expect(across).toBeCloseTo(16, 0);
  });

  test("a cable from a device to itself, or to a missing one, routes as a plain link", () => {
    const diagram = pair();
    const self = makeLink(endpointOn("a"), endpointOn("a"), { cable: "straight" });
    expect(linkGeometry(self, diagram).plain).toBeFalsy();
    const dangling = makeLink(endpointOn("a"), endpointOn("zz"), { cable: "straight" });
    expect(linkGeometry(dangling, diagram).plain).toBeFalsy();
  });

  test("devices so close the cable would vanish keep a short stub", () => {
    const diagram = pair({ x: 0, y: 0, w: 100, h: 100, icon: "iso:router", iconPlacement: "only" }, { x: 20, y: 0, w: 100, h: 100, icon: "iso:router", iconPlacement: "only" });
    const link = makeLink(endpointOn("a"), endpointOn("b"), { cable: "straight" });
    const points = linkGeometry(link, diagram).points;
    expect(points).toHaveLength(2);
    expect(Math.hypot(points[1]!.x - points[0]!.x, points[1]!.y - points[0]!.y)).toBeCloseTo(2, 5);
  });
});

describe("small helpers", () => {
  test("hue falls back to the second palette entry for an unknown id", () => {
    expect(hue(PALETTE[0]!.id)).toBe(PALETTE[0]!);
    expect(hue("no-such-hue")).toBe(PALETTE[1]!);
  });

  test("a link mark defaults to a tag half way along", () => {
    expect(makeLinkMark({ text: "x" })).toMatchObject({ kind: "tag", t: 0.5, side: 1, text: "x", reverse: false });
  });

  test("entities size themselves to their fields and find each row", () => {
    const entity = makeEntity({ fontSize: 10, note: "", fields: [makeField({ id: "f1" }), makeField({ id: "f2" })] });
    // Header 24, rows 19 each, 6 spare.
    expect(entityHeight(entity)).toBe(24 + 2 * 19 + 6);
    entity.fields.push(makeField({ id: "f3" }));
    fitEntity(entity);
    expect(entity.h).toBe(24 + 3 * 19 + 6);
    expect(fieldRowY(entity, "f2")).toBe(entity.y + 24 + 19 + 9.5);
    expect(fieldRowY(entity, "zz")).toBeNull();
    entity.note = "with a note";
    expect(entityHeight(entity)).toBe(34 + 3 * 19 + 6);
  });

  test("layered sorts elements into drawing layers", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "n" }), makeZone({ id: "z" }), makeLink(endpointOn("n"), endpointOn("n"), { id: "l" }), makeLegend({ id: "g" }), makeRack({ id: "r" }), makeCaption({ id: "t" }));
    const layers = layered(diagram);
    expect(layers.zones.map((e) => e.id)).toEqual(["z"]);
    expect(layers.racks.map((e) => e.id)).toEqual(["r"]);
    expect(layers.links.map((e) => e.id)).toEqual(["l"]);
    expect(layers.legends.map((e) => e.id)).toEqual(["g"]);
    expect(layers.fronts.map((e) => e.id)).toEqual(["n", "t"]);
  });

  test("withGroups widens a selection to whole groups", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeNode({ id: "a", group: "g" }), makeNode({ id: "b", group: "g" }), makeNode({ id: "c" }));
    expect([...withGroups(diagram, ["a"])].sort()).toEqual(["a", "b"]);
    expect([...withGroups(diagram, ["c"])]).toEqual(["c"]);
  });

  test("an empty diagram fits to the default sheet; growCanvas only ever widens", () => {
    const diagram = emptyDiagram();
    diagram.canvas.width = 10;
    expect(fitCanvas(diagram)).toBe(true);
    expect([diagram.canvas.width, diagram.canvas.height]).toEqual([900, 320]);
    expect(fitCanvas(diagram)).toBe(false);
    expect(growCanvas(diagram)).toBe(false);
    diagram.elements.push(makeNode({ x: 1000, y: 10, w: 100, h: 50 }));
    expect(growCanvas(diagram, 10)).toBe(true);
    expect([diagram.canvas.width, diagram.canvas.height]).toEqual([1110, 320]);
    expect(growCanvas(diagram, 10)).toBe(false);
  });

  test("snapTo rounds to the grid only while snapping", () => {
    const canvas = { ...emptyDiagram().canvas, grid: 10, snap: true };
    expect(snapTo(24, canvas)).toBe(20);
    expect(snapTo(24.4, { ...canvas, snap: false })).toBe(24);
  });

  test("dash arrays scale with the stroke, solid draws none", () => {
    expect(dashArray("solid", 2)).toBe("");
    expect(dashArray("dashed", 2)).toBe("9 6");
    expect(dashArray("dashed", 0.1)).toBe("2.7 1.8");
  });

  test("alignment of words in a box", () => {
    const box = { x: 10, y: 0, w: 100, h: 20 };
    expect([anchorFromAlign("left"), anchorFromAlign("center"), anchorFromAlign("right")]).toEqual(["start", "middle", "end"]);
    expect([alignedX(box, "left", 5), alignedX(box, "center", 5), alignedX(box, "right", 5)]).toEqual([15, 60, 105]);
  });

  test("a node's words: a bold label, then a smaller body", () => {
    const lines = laidOutLines(makeNode({ label: "Title", text: "body text", fontSize: 14 }), 300);
    expect(lines.map((line) => [line.text, line.size, line.bold])).toEqual([["Title", 14, true], ["body text", 13, false]]);
    expect(blockHeight(lines)).toBeCloseTo(lineHeight(14) + lineHeight(13), 6);
    expect(laidOutLines(makeNode({ label: " ", text: "" }), 300)).toEqual([]);
  });

  test("anchorPoint places a fraction of the box", () => {
    expect(anchorPoint({ x: 10, y: 20, w: 100, h: 50 }, { x: 0.5, y: 1 })).toEqual({ x: 60, y: 70 });
  });

  test("a console cable bows by its length, within limits", () => {
    expect(consoleBulge(10)).toBe(30);
    expect(consoleBulge(200)).toBe(80);
    expect(consoleBulge(1000)).toBe(160);
  });
});

describe("link routes and their drawing", () => {
  test("an end pinned to an exact anchor leaves along that edge", () => {
    const diagram = pair();
    const link = makeLink(anchoredEndpoint("a", { x: 0.25, y: 1 }), endpointOn("b", "left"), { router: "straight" });
    const geometry = linkGeometry(link, diagram);
    expect(geometry.points[0]).toEqual({ x: 25, y: 60 });
    expect(geometry.from.normal).toEqual({ x: 0, y: 1 });
    expect(geometry.points[geometry.points.length - 1]).toEqual({ x: 400, y: 330 });
  });

  test("straight links draw as lines, orthogonal ones round their corners", () => {
    const diagram = pair();
    const straight = makeLink(endpointOn("a"), endpointOn("b"), { router: "straight", points: [{ x: 300, y: 30 }] });
    expect(linkPath(straight, linkGeometry(straight, diagram))).toMatch(/^M [\d.]+ [\d.]+ L 300 30 L /);
    const elbow = makeLink(endpointOn("a", "right"), endpointOn("b", "left"));
    const path = linkPath(elbow, linkGeometry(elbow, diagram));
    expect(path).toContain("Q ");
    const via = makeLink(endpointOn("a"), endpointOn("b"), { points: [{ x: 250, y: 30 }] });
    expect(linkGeometry(via, diagram).points.length).toBeGreaterThan(3);
  });

  test("a plain curve is one cubic; its sampled line follows it end to end", () => {
    const diagram = pair();
    const link = makeLink(endpointOn("a", "right"), endpointOn("b", "left"), { router: "curve" });
    const geometry = linkGeometry(link, diagram);
    expect((linkPath(link, geometry).match(/C /g) ?? []).length).toBe(1);
    const line = furniturePath(link, geometry);
    expect(line.length).toBe(25);
    expect(line[0]).toEqual(geometry.points[0]!);
    expect(line[24]!.x).toBeCloseTo(geometry.points[1]!.x, 6);
  });

  test("a walker reports position and direction along a line", () => {
    const walker = pathWalker([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
    expect(walker.length).toBe(20);
    const at = walker.at(15);
    expect([at.x, at.y]).toEqual([10, 5]);
    expect(at.dir).toEqual({ x: 0, y: 1 });
  });

  test("alignSnap on x draws a vertical guide over everything on the line", () => {
    const result = alignSnap({ rect: { x: 3, y: 200, w: 50, h: 20 }, others: [{ x: 0, y: 0, w: 40, h: 40 }], yEdges: [] });
    expect(result.dx).toBe(-3);
    expect(result.guides).toEqual([{ axis: "x", at: 0, from: 0, to: 220 }]);
    expect(alignSnap({ rect: { x: 0, y: 0, w: 1, h: 1 }, others: [] })).toEqual({ dx: 0, dy: 0, guides: [] });
  });
});

describe("cables: shapes of the line", () => {
  const devices = () =>
    pair(
      { x: 0, y: 0, w: 120, h: 100, icon: "iso:router", iconPlacement: "top", label: "Router0" },
      { x: 400, y: 300, w: 120, h: 100, icon: "iso:switch", iconPlacement: "top", label: "Switch0" },
    );

  test("a console cable bows into a sampled curve", () => {
    const link = makeLink(endpointOn("a"), endpointOn("b"), { cable: "console", router: "curve" });
    const geometry = linkGeometry(link, devices());
    expect(geometry.plain).toBe(true);
    expect(geometry.points.length).toBeGreaterThan(10);
  });

  test("a serial cable takes one Z in the middle and keeps a straight guide", () => {
    const link = makeLink(endpointOn("a"), endpointOn("b"), { cable: "serial", router: "zigzag" });
    const geometry = linkGeometry(link, devices());
    expect(geometry.points).toHaveLength(4);
    expect(geometry.guide).toHaveLength(2);
  });

  test("a cable leaving downwards clears the words under the picture", () => {
    const diagram = pair(
      { x: 0, y: 0, w: 120, h: 100, icon: "iso:router", iconPlacement: "top", label: "A long router caption" },
      { x: 0, y: 400, w: 120, h: 100, icon: "iso:router", iconPlacement: "top", label: "" },
    );
    const link = makeLink(endpointOn("a"), endpointOn("b"), { cable: "straight", router: "straight" });
    const top = linkGeometry(link, diagram).points[0]!;
    const slot = iconSlot(diagram.elements[0] as NodeElement)!;
    expect(top.y).toBeGreaterThan(slot.captionBottom);
  });
});
