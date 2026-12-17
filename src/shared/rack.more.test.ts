import { describe, expect, test } from "bun:test";
import {
  RACK_DEVICE_SIZE,
  makeRack,
  makeRackItem,
  rackLabelWidth,
  rackNearestFit,
  rackSummary,
  renderRackBody,
} from "./rack";
import type { RackDeviceKind } from "./types";

const KINDS = Object.keys(RACK_DEVICE_SIZE) as RackDeviceKind[];

describe("rack drawing of every device kind", () => {
  for (const kind of KINDS) {
    test(`${kind} draws its face and its label`, () => {
      const item = makeRackItem({ kind, label: `My ${kind}`, unit: 2 });
      const rack = makeRack({ units: 12, items: [item] });
      const svg = renderRackBody(rack, false);
      expect(svg).toContain(`My ${kind}`);
      expect(svg.match(/<rect/g)?.length ?? 0).toBeGreaterThan(3);
    });
  }

  test("a big UPS gets two cabinet doors, a small one vents and lights", () => {
    const big = renderRackBody(makeRack({ units: 12, items: [makeRackItem({ kind: "ups", size: 4 })] }), false);
    const small = renderRackBody(makeRack({ units: 12, items: [makeRackItem({ kind: "ups", size: 1 })] }), false);
    expect(big).not.toBe(small);
    // The small one has a green status light; the cabinet has none.
    expect(small).toContain("#4ade80");
    expect(big).not.toContain("#4ade80");
  });

  test("storage at a large pitch draws two rows of bays per unit", () => {
    const item = makeRackItem({ kind: "storage", size: 2 });
    const tall = renderRackBody(makeRack({ units: 4, h: 600, items: [item] }), false);
    const short = renderRackBody(makeRack({ units: 40, h: 300, items: [{ ...item }] }), false);
    const lights = (svg: string) => (svg.match(/#22c55e|#f59e0b/g) ?? []).length;
    // Tall units: 3 columns x (2 units x 2 rows); short units: 12 columns x 2 rows.
    expect(lights(tall)).toBe(12);
    expect(lights(short)).toBe(24);
  });

  test("a shelf draws only a tray, so the back of the cabinet shows", () => {
    const svg = renderRackBody(makeRack({ units: 6, items: [makeRackItem({ kind: "shelf", label: "Tray" })] }), false);
    expect(svg).toContain("Tray");
  });
});

describe("rack reading", () => {
  test("label width grows with the longest line, with a floor of 60", () => {
    expect(rackLabelWidth(makeRack({ items: [] }))).toBe(60);
    const wide = makeRack({ items: [makeRackItem({ label: "short\nA much much longer device name here" })] });
    expect(rackLabelWidth(wide)).toBeGreaterThan(150);
  });

  test("summary lists devices top-down under the title or the size", () => {
    const rack = makeRack({
      units: 10,
      items: [makeRackItem({ label: "Low", unit: 1 }), makeRackItem({ label: "High", unit: 8 }), makeRackItem({ label: "  ", unit: 5 })],
    });
    expect(rackSummary(rack)).toBe("10U rack: High, Low");
    expect(rackSummary({ ...rack, title: "Core" , items: [] })).toBe("Core");
  });

  test("nearest fit is null when the rack has no room", () => {
    const filler = makeRackItem({ unit: 1, size: 4 });
    const moving = makeRackItem({ unit: 1, size: 2 });
    const rack = makeRack({ units: 4, items: [filler, moving] });
    expect(rackNearestFit(rack, moving, 2)).toBeNull();
  });
});
