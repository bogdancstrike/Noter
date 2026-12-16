import { describe, expect, test } from "bun:test";
import { defaultCanvas } from "./diagram";
import {
  alignRects,
  arrowDelta,
  clientToDiagram,
  defaultNodeSize,
  diagramToClient,
  distributeRects,
  dropRect,
  dropTopLeft,
  nearestBox,
  nudgeStep,
} from "./studiogeom";

const snapping = { ...defaultCanvas(), grid: 10, snap: true };
const loose = { ...defaultCanvas(), snap: false };

describe("pointer to drawing", () => {
  test("takes the SVG's client offset and the zoom off", () => {
    expect(clientToDiagram(300, 200, { left: 100, top: 50, zoom: 2 })).toEqual({ x: 100, y: 75 });
    expect(clientToDiagram(100, 50, { left: 100, top: 50, zoom: 0.5 })).toEqual({ x: 0, y: 0 });
  });

  test("a scrolled canvas has its SVG further up and left, so the point is further in", () => {
    // Scrolled 400 px right: the SVG's left edge is at -300 on screen.
    expect(clientToDiagram(100, 0, { left: -300, top: 0, zoom: 1 }).x).toBe(400);
  });

  test("round-trips through diagramToClient", () => {
    const view = { left: 37, top: -12, zoom: 1.25 };
    const back = clientToDiagram(...(Object.values(diagramToClient({ x: 80, y: 44 }, view)) as [number, number]), view);
    expect(back.x).toBeCloseTo(80);
    expect(back.y).toBeCloseTo(44);
  });

  test("a zero zoom does not divide by zero", () => {
    expect(clientToDiagram(10, 10, { left: 0, top: 0, zoom: 0 })).toEqual({ x: 10, y: 10 });
  });
});

describe("dropping a shape", () => {
  test("centres the box on the point and snaps its corner to the grid", () => {
    expect(dropTopLeft({ x: 203, y: 148 }, { w: 180, h: 90 }, snapping)).toEqual({ x: 110, y: 100 });
  });

  test("without snapping, only rounds", () => {
    expect(dropTopLeft({ x: 203, y: 148 }, { w: 180, h: 90 }, loose)).toEqual({ x: 113, y: 103 });
  });

  test("never goes off the top or the left", () => {
    expect(dropTopLeft({ x: 5, y: 5 }, { w: 180, h: 90 }, snapping)).toEqual({ x: 0, y: 0 });
  });

  test("the preview is the box the drop fills", () => {
    expect(dropRect({ x: 300, y: 300 }, defaultNodeSize("circle"), snapping)).toEqual({ x: 240, y: 240, w: 120, h: 120 });
  });
});

describe("nudging", () => {
  test("a grid step with snapping on, five with Shift, 1 px with Alt", () => {
    expect(nudgeStep({ shift: false, alt: false }, snapping)).toBe(10);
    expect(nudgeStep({ shift: true, alt: false }, snapping)).toBe(50);
    expect(nudgeStep({ shift: true, alt: true }, snapping)).toBe(1);
  });

  test("1 px, or 10 px with Shift, when nothing snaps", () => {
    expect(nudgeStep({ shift: false, alt: false }, loose)).toBe(1);
    expect(nudgeStep({ shift: true, alt: false }, loose)).toBe(10);
  });

  test("arrow keys map to a direction; others to nothing", () => {
    expect(arrowDelta("ArrowLeft", 5)).toEqual({ x: -5, y: 0 });
    expect(arrowDelta("ArrowDown", 5)).toEqual({ x: 0, y: 5 });
    expect(arrowDelta("Enter", 5)).toBeNull();
  });
});

describe("align and distribute", () => {
  const rects = [
    { x: 10, y: 0, w: 40, h: 20 },
    { x: 100, y: 50, w: 20, h: 40 },
    { x: 60, y: 30, w: 60, h: 10 },
  ];

  test("aligns to the edges of the box around them all", () => {
    expect(alignRects(rects, "left").map((p) => p.x)).toEqual([10, 10, 10]);
    expect(alignRects(rects, "right").map((p) => p.x)).toEqual([80, 100, 60]);
    expect(alignRects(rects, "bottom").map((p) => p.y)).toEqual([70, 50, 80]);
    // The other axis is untouched.
    expect(alignRects(rects, "left").map((p) => p.y)).toEqual([0, 50, 30]);
  });

  test("centres and middles", () => {
    expect(alignRects(rects, "centre").map((p) => p.x)).toEqual([45, 55, 35]);
    expect(alignRects(rects, "middle").map((p) => p.y)).toEqual([35, 25, 40]);
  });

  test("one box has nothing to line up with", () => {
    expect(alignRects([rects[0]!], "right")).toEqual([{ x: 10, y: 0 }]);
  });

  test("distributes with equal gaps, the ends staying put, in the input's order", () => {
    // Span 10..120 = 110, used 120: gap = -5. Order by x: 0, 2, 1.
    const spread = distributeRects(
      [
        { x: 0, y: 0, w: 20, h: 10 },
        { x: 200, y: 0, w: 20, h: 10 },
        { x: 30, y: 0, w: 20, h: 10 },
      ],
      "x",
    );
    expect(spread.map((p) => p.x)).toEqual([0, 200, 100]);
  });

  test("fewer than three boxes are left alone", () => {
    expect(distributeRects(rects.slice(0, 2), "y")).toEqual([
      { x: 10, y: 0 },
      { x: 100, y: 50 },
    ]);
  });
});

describe("the box near the pointer", () => {
  const boxes = [
    { id: "a", x: 0, y: 0, w: 100, h: 100 },
    { id: "b", x: 50, y: 50, w: 100, h: 100 },
  ];

  test("the topmost one wins where they overlap", () => {
    expect(nearestBox(boxes, { x: 75, y: 75 }, 0)?.id).toBe("b");
  });

  test("reaches just outside the edge, where the handles sit", () => {
    expect(nearestBox(boxes, { x: -10, y: 20 }, 16)?.id).toBe("a");
    expect(nearestBox(boxes, { x: -30, y: 20 }, 16)).toBeNull();
  });
});

describe("locking", () => {
  test("a locked box stays locked through a save; an unlocked one carries no flag", async () => {
    const { normalizeDiagram } = await import("./serialize");
    const { makeNode, emptyDiagram, makeLink, endpointOn } = await import("./diagram");
    const d = emptyDiagram();
    const pinned = makeNode({ x: 0, y: 0 });
    pinned.locked = true;
    const free = makeNode({ x: 200, y: 0 });
    d.elements.push(pinned, free, makeLink(endpointOn(pinned.id), endpointOn(free.id)));
    const back = normalizeDiagram(JSON.parse(JSON.stringify(d)));
    const [a, b, link] = back.elements;
    expect(a && a.kind !== "link" && a.locked).toBe(true);
    expect(b && "locked" in b).toBe(false);
    expect(link?.kind).toBe("link");
  });
});
