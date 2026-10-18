import { describe, expect, test } from "bun:test";
import { emptyDiagram } from "./diagram";
import { copyBlocks, diagramBlock, emptyDoc } from "./document";
import {
  RACK_PITCH,
  keepRackPitch,
  makeRack,
  makeRackItem,
  rackFits,
  rackFreeUnit,
  rackFreeUnits,
  rackItemRect,
  rackItemsTopDown,
  rackMetrics,
  rackNearestFit,
  rackUnitAt,
  renderRackBody,
  setRackUnits,
} from "./rack";
import { renderDiagram } from "./render";
import { fromHtml, normalizeDiagram, toHtml } from "./serialize";
import type { RackElement } from "./types";

function rack(): RackElement {
  return makeRack({
    units: 12,
    items: [
      makeRackItem({ label: "Patch", kind: "patch", unit: 12, size: 1 }),
      makeRackItem({ label: "Switch", kind: "switch", unit: 11, size: 1 }),
      makeRackItem({ label: "Server", kind: "server", unit: 7, size: 2 }),
      makeRackItem({ label: "UPS", kind: "ups", unit: 1, size: 2 }),
    ],
  });
}

describe("rack geometry", () => {
  test("a new rack is as tall as its units at the default pitch", () => {
    const r = rack();
    // The element's height is a whole number, so a unit is within a hair of it.
    expect(rackMetrics(r).pitch).toBeCloseTo(RACK_PITCH, 1);
  });

  test("unit 1 is at the bottom and the top unit at the top", () => {
    const r = rack();
    const { bay, pitch } = rackMetrics(r);
    const top = rackItemRect(r, r.items[0]!);
    const bottom = rackItemRect(r, r.items[3]!);
    expect(top.y).toBeCloseTo(bay.y + 0.5, 5);
    expect(bottom.y + bottom.h).toBeCloseTo(bay.y + bay.h - 0.5, 5);
    expect(bottom.h).toBeCloseTo(pitch * 2 - 1, 5);
  });

  test("the unit under a point is the one drawn there", () => {
    const r = rack();
    for (const item of r.items) {
      const box = rackItemRect(r, item);
      expect(rackUnitAt(r, box.y + 2)).toBe(item.unit + item.size - 1);
      expect(rackUnitAt(r, box.y + box.h - 2)).toBe(item.unit);
    }
  });

  test("the names' column is left out of the cabinet, on either side", () => {
    const r = rack();
    expect(rackMetrics(r).cabinet.x).toBe(r.x);
    expect(rackMetrics(r).cabinet.w).toBe(r.w - r.labelWidth);
    r.labelSide = "left";
    expect(rackMetrics(r).cabinet.x).toBe(r.x + r.labelWidth);
    r.labelSide = "none";
    expect(rackMetrics(r).cabinet.w).toBe(r.w);
  });

  test("a taller element makes taller units", () => {
    const r = rack();
    const before = rackMetrics(r).pitch;
    r.h += r.units * 10;
    expect(rackMetrics(r).pitch).toBeCloseTo(before + 10, 5);
  });

  test("more units keep the unit height and grow the cabinet", () => {
    const r = rack();
    const pitch = rackMetrics(r).pitch;
    setRackUnits(r, 24);
    expect(r.units).toBe(24);
    expect(rackMetrics(r).pitch).toBeCloseTo(pitch, 1);
  });

  test("fewer units move devices down rather than off the top", () => {
    const r = rack();
    setRackUnits(r, 10);
    for (const item of r.items) expect(item.unit + item.size - 1).toBeLessThanOrEqual(10);
  });

  test("a title keeps the unit height when asked to", () => {
    const r = rack();
    const pitch = rackMetrics(r).pitch;
    keepRackPitch(r, () => (r.title = "Rack A"));
    expect(rackMetrics(r).titleBand).toBeGreaterThan(0);
    expect(rackMetrics(r).pitch).toBeCloseTo(pitch, 0);
  });
});

describe("rack placement", () => {
  test("a device fits only in free units inside the cabinet", () => {
    const r = rack();
    expect(rackFits(r, 9, 2)).toBe(true);
    expect(rackFits(r, 8, 2)).toBe(false); // overlaps the server at 7–8
    expect(rackFits(r, 12, 1)).toBe(false);
    expect(rackFits(r, 0, 1)).toBe(false);
    expect(rackFits(r, 12, 2)).toBe(false);
    // A device never collides with itself.
    expect(rackFits(r, 8, 2, r.items[2]!.id)).toBe(true);
  });

  test("new devices go in the highest free place", () => {
    const r = rack();
    expect(rackFreeUnit(r, 1)).toBe(10);
    expect(rackFreeUnit(r, 3)).toBe(8 - 4); // 3..6 is the first run of three from the top
    expect(rackFreeUnit(r, 7)).toBeNull();
    expect(rackFreeUnits(r)).toBe(12 - 6);
  });

  test("a device dragged onto another lands in the nearest free place", () => {
    const r = rack();
    const server = r.items[2]!;
    expect(rackNearestFit(r, server, 11)).toBe(9);
    expect(rackNearestFit(r, server, 2)).toBe(3);
  });

  test("devices read from the top down", () => {
    expect(rackItemsTopDown(rack()).map((item) => item.label)).toEqual(["Patch", "Switch", "Server", "UPS"]);
  });
});

describe("rack drawing", () => {
  test("draws every device, its name and its own gradients", () => {
    const r = rack();
    const svg = renderRackBody(r, false);
    for (const label of ["Patch", "Switch", "Server", "UPS"]) expect(svg).toContain(`>${label}<`);
    expect(svg).toContain(`id="noter-rack-${r.id}-shine-`);
    expect(svg).toContain(`gradientUnits="userSpaceOnUse"`);
    expect(svg).not.toContain("data-rack-item");
  });

  test("the canvas copy tags each device", () => {
    const r = rack();
    const svg = renderRackBody(r, true);
    for (const item of r.items) expect(svg).toContain(`data-rack-item="${item.id}"`);
  });

  test("a rack lands in the scene between the zones and the links", () => {
    const d = emptyDiagram();
    d.elements.push(rack());
    const svg = renderDiagram(d);
    expect(svg.indexOf("layer--zones")).toBeLessThan(svg.indexOf("layer--racks"));
    expect(svg.indexOf("layer--racks")).toBeLessThan(svg.indexOf("layer--links"));
    expect(svg).toContain("el--rack");
  });

  test("names are escaped", () => {
    const r = makeRack({ items: [makeRackItem({ label: "<b>&", unit: 1 })] });
    expect(renderRackBody(r, false)).toContain("&lt;b&gt;&amp;");
  });
});

describe("racks on disk", () => {
  test("a rack survives a save and reopen", () => {
    const doc = emptyDoc();
    const block = diagramBlock();
    const r = rack();
    r.title = "Rack A";
    r.labelSide = "left";
    r.leaders = false;
    r.numbering = false;
    r.items[1]!.color = "#123456";
    block.diagram.elements.push(r);
    doc.pages[0]!.blocks.push(block);
    const back = fromHtml(toHtml(doc))!;
    const again = back.pages[0]!.blocks.find((entry) => entry.id === block.id);
    expect(again?.kind).toBe("diagram");
    if (again?.kind !== "diagram") return;
    const read = again.diagram.elements[0] as RackElement;
    expect(read.kind).toBe("rack");
    expect(read.title).toBe("Rack A");
    expect(read.labelSide).toBe("left");
    expect(read.leaders).toBe(false);
    expect(read.numbering).toBe(false);
    expect(read.units).toBe(12);
    expect(read.h).toBe(r.h);
    expect(read.items).toEqual(r.items);
  });

  test("a device overlapping another, or off the cabinet, is mended on the way in", () => {
    const d = normalizeDiagram({
      elements: [
        {
          kind: "rack",
          id: "r1",
          units: 8,
          items: [
            { id: "a", kind: "server", unit: 5, size: 2 },
            { id: "b", kind: "switch", unit: 6, size: 1 },
            { id: "c", kind: "nonsense", unit: 40, size: 2 },
            { id: "a", kind: "ups", unit: 1, size: 1 },
          ],
        },
      ],
    });
    const read = d.elements[0] as RackElement;
    // b overlaps a and is dropped; c is brought down into the cabinet
    // and becomes a server; the second "a" is given an id of its own.
    expect(read.items.map((item) => item.kind)).toEqual(["server", "server", "ups"]);
    expect(read.items[1]!.unit).toBe(7);
    expect(new Set(read.items.map((item) => item.id)).size).toBe(3);
  });

  test("a copied block gives its rack devices ids of their own", () => {
    const block = diagramBlock();
    const r = rack();
    block.diagram.elements.push(r);
    const [copy] = copyBlocks([block]);
    if (copy?.kind !== "diagram") throw new Error("not a diagram");
    const copied = copy.diagram.elements[0] as RackElement;
    expect(copied.items.map((item) => item.id)).not.toEqual(r.items.map((item) => item.id));
    expect(copied.items.map((item) => item.label)).toEqual(r.items.map((item) => item.label));
  });
});
