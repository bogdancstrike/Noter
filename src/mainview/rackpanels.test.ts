/**
 * The inspector's rack panels: the cabinet, the devices in it top down,
 * and how the rack looks.
 */
import { describe, expect, test } from "bun:test";
import { makeRack, makeRackItem, rackHeightFor, rackLabelWidth, rackMetrics } from "../shared/rack";
import type { RackElement, RackItem } from "../shared/types";
import { click } from "../../test/app";
import {
  button,
  choose,
  colour,
  control,
  inspector,
  openStudio,
  panelTitled,
  pick,
  slide,
  typeInto,
} from "../../test/helpers/studio-panels";

const ins = inspector;
const rows = () => [...ins().querySelectorAll<HTMLElement>(".rack__row")];
const rowOf = (item: RackItem) => rows().find((row) => row.querySelector(`#rack-${item.id}-label`))!;
const unitsOf = (rack: RackElement) => rack.items.map((item) => `${item.label}@${item.unit}+${item.size}`).sort();

async function rackWith(items: Partial<RackItem>[], partial: Partial<RackElement> = {}) {
  const rack = makeRack({ units: 12, items: items.map((item) => makeRackItem(item)), ...partial });
  await openStudio([rack]);
  pick(rack.id);
  return rack;
}

describe("the cabinet", () => {
  test("a rack shows the cabinet, its devices and its look, then placement", async () => {
    await rackWith([{ label: "web", unit: 10, size: 2 }]);
    const titles = [...ins().querySelectorAll("details.panel > summary")].map((s) => s.textContent);
    expect(titles).toEqual(["Rack", "Devices (1)", "Look", "Placement", "Arrange the diagram"]);
    expect(panelTitled("Rack").textContent).toContain("1 device · 10U free. Units count up from the bottom.");
  });

  test("the title keeps the unit height as it makes room for itself", async () => {
    const rack = await rackWith([]);
    const pitch = rackMetrics(rack).pitch;
    const h = rack.h;
    typeInto(document.getElementById("rack-title") as HTMLInputElement, "Rack A1");
    expect(rack.title).toBe("Rack A1");
    expect(rack.h).toBeGreaterThan(h);
    expect(rackMetrics(rack).pitch).toBeCloseTo(pitch, 1);
  });

  test("units grow and shrink the cabinet but never below the highest device", async () => {
    const rack = await rackWith([
      { label: "a", unit: 1, size: 1 },
      { label: "b", unit: 8, size: 2 },
    ]);
    expect(panelTitled("Rack").textContent).toContain("2 devices · 9U free.");
    expect(control("Units").getAttribute("min")).toBe("9");
    const pitch = rackMetrics(rack).pitch;
    slide("Units", 20);
    expect(rack.units).toBe(20);
    expect(rackMetrics(rack).pitch).toBeCloseTo(pitch, 1);

    slide("Unit height", 30);
    expect(rack.h).toBe(rackHeightFor(rack, 30));
    expect(Math.round(rackMetrics(rack).pitch)).toBe(30);
  });

  test("unit numbers and leader lines switch on and off", async () => {
    const rack = await rackWith([]);
    click(button("Unit numbers"));
    click(button("Leader lines"));
    expect(rack.numbering).toBe(false);
    expect(rack.leaders).toBe(false);
    expect(button("Unit numbers").classList.contains("toggle--on")).toBe(false);
  });
});

describe("adding devices", () => {
  test("a device goes in the highest place it fits, named after its kind", async () => {
    const rack = await rackWith([{ label: "top", unit: 12, size: 1 }]);
    const adder = () => panelTitled("Devices (" + rack.items.length + ")").querySelector("select") as HTMLSelectElement;
    expect(adder().options[0]!.textContent).toBe("Add a device…");
    choose(adder(), "");
    expect(rack.items.length).toBe(1);

    choose(adder(), "server");
    const server = rack.items[1]!;
    expect([server.kind, server.label, server.unit, server.size]).toEqual(["server", "Server", 10, 2]);
    choose(adder(), "blank");
    expect(rack.items[2]!.label).toBe("");
    expect(rack.items[2]!.unit).toBe(9);
    expect(panelTitled("Devices (3)")).toBeTruthy();
  });

  test("a device too tall for any gap goes in one unit high; a full rack refuses it", async () => {
    const rack = await rackWith([{ label: "a", unit: 1, size: 3 }], { units: 4 });
    const adder = () => ins().querySelector<HTMLSelectElement>("details.panel:nth-of-type(2) select")!;
    choose(adder(), "monitor"); // 8U, but only 1U is left
    expect(rack.items.length).toBe(2);
    expect([rack.items[1]!.unit, rack.items[1]!.size]).toEqual([4, 1]);

    choose(adder(), "switch");
    expect(rack.items.length).toBe(2);
    expect(document.getElementById("toasts")!.textContent).toContain("The rack is full");
  });
});

describe("one device", () => {
  test("its name, kind, place and height are edited; places it would collide at are not offered", async () => {
    const lower: Partial<RackItem> = { label: "low", unit: 2, size: 2, kind: "server" };
    const rack = await rackWith([{ label: "high", unit: 8, size: 1, kind: "switch" }, lower]);
    const [high, low] = rack.items as [RackItem, RackItem];

    // Rows read top down.
    expect(rows().map((row) => (row.querySelector("input") as HTMLInputElement).value)).toEqual(["high", "low"]);
    expect(rowOf(high).querySelector("label")!.textContent).toBe("Switch");

    typeInto(rowOf(low).querySelector("input")!, "db01");
    expect(low.label).toBe("db01");

    choose(control<HTMLSelectElement>("Kind", rowOf(low)), "storage");
    expect(low.kind).toBe("storage");

    const at = control<HTMLSelectElement>("At", rowOf(low));
    const offered = [...at.options].map((o) => o.textContent);
    expect(offered).toContain("U2–3");
    expect(offered).toContain("U10–11");
    // U8 is the switch's: no two-unit start of 7 or 8 is offered.
    expect(offered).not.toContain("U7–8");
    expect(offered).not.toContain("U8–9");
    choose(at, "5");
    expect(low.unit).toBe(5);

    const height = control<HTMLSelectElement>("Height", rowOf(high));
    expect([...height.options].map((o) => o.value)).toEqual(["1", "2", "3", "4", "5"]);
    expect([...control<HTMLSelectElement>("At", rowOf(high)).options].map((o) => o.textContent)).toContain("U12");
    choose(height, "3");
    expect(high.size).toBe(3);
  });

  test("Up and Down step into free space, swap with a touching neighbour, and stop at the ends", async () => {
    const rack = await rackWith([
      { label: "a", unit: 12, size: 1 },
      { label: "b", unit: 10, size: 2 },
      { label: "c", unit: 5, size: 1 },
      { label: "d", unit: 1, size: 1 },
    ]);
    const [a, b, c, d] = rack.items as RackItem[];
    expect(button("Up", rowOf(a!)).disabled).toBe(true);
    expect(button("Down", rowOf(d!)).disabled).toBe(true);

    // b touches a: they trade places.
    click(button("Up", rowOf(b!)));
    expect(unitsOf(rack)).toEqual(["a@10+1", "b@11+2", "c@5+1", "d@1+1"]);
    // c has room above: it moves up one.
    click(button("Up", rowOf(c!)));
    expect(c!.unit).toBe(6);
    // and down one again.
    click(button("Down", rowOf(c!)));
    expect(c!.unit).toBe(5);
    // a has room below: down one.
    click(button("Down", rowOf(a!)));
    expect(a!.unit).toBe(9);
    // and up one, where it touches b again.
    click(button("Up", rowOf(a!)));
    expect(a!.unit).toBe(10);
    // b sits right on a: Down swaps them back.
    click(button("Down", rowOf(b!)));
    expect(unitsOf(rack)).toEqual(["a@12+1", "b@10+2", "c@5+1", "d@1+1"]);
  });

  test("Down steps into a gap, then swaps with the neighbour it lands on", async () => {
    const rack = await rackWith([{ label: "a", unit: 3, size: 1 }, { label: "b", unit: 1, size: 1 }], { units: 4 });
    const [a, b] = rack.items as RackItem[];
    click(button("Down", rowOf(a!)));
    expect(a!.unit).toBe(2);
    // Now a touches b: down swaps.
    click(button("Down", rowOf(a!)));
    expect([a!.unit, b!.unit]).toEqual([1, 2]);
  });

  test("a tint colours its front until Plain takes it off; Remove takes the device out", async () => {
    const rack = await rackWith([{ label: "a", unit: 3, size: 1 }]);
    const item = rack.items[0]!;
    expect(() => button("Plain", rowOf(item))).toThrow();
    const tint = rowOf(item).querySelector<HTMLInputElement>("input.rack__tint")!;
    expect(tint.value).toBe("#9aa1a9");
    colour(tint, "#ff8800");
    expect(item.color).toBe("#ff8800");
    expect(rowOf(item).querySelector<HTMLInputElement>("input.rack__tint")!.value).toBe("#ff8800");
    click(button("Plain", rowOf(item)));
    expect(item.color).toBeNull();
    click(button("Remove", rowOf(item)));
    expect(rack.items.length).toBe(0);
    expect(rows().length).toBe(0);
  });
});

describe("the whole rack", () => {
  test("Pack to the top closes the gaps in order; Fill gaps with blanks fills the rest", async () => {
    const rack = await rackWith([
      { label: "a", unit: 9, size: 2 },
      { label: "b", unit: 4, size: 1 },
    ]);
    click(button("Pack to the top"));
    expect(unitsOf(rack)).toEqual(["a@11+2", "b@10+1"]);
    click(button("Fill gaps with blanks"));
    expect(rack.items.length).toBe(2 + 9);
    expect(rack.items.filter((item) => item.kind === "blank").every((item) => item.size === 1)).toBe(true);
    expect(panelTitled("Rack").textContent).toContain("0U free");
  });

  test("the names column moves side or goes, the cabinet keeping its width", async () => {
    const rack = await rackWith([{ label: "a very long device name indeed", unit: 1, size: 1 }]);
    const w = rack.w;
    const room = rack.labelWidth;
    choose(control<HTMLSelectElement>("Names"), "none");
    expect(rack.labelSide).toBe("none");
    expect(rack.w).toBe(w - room);
    expect(() => control("Name column")).toThrow();
    // Fitting names with none shown changes nothing.
    click(button("Fit the names"));
    expect(rack.w).toBe(w - room);

    choose(control<HTMLSelectElement>("Names"), "left");
    expect(rack.labelSide).toBe("left");
    expect(rack.w).toBe(w);

    slide("Name column", 250);
    expect(rack.labelWidth).toBe(250);
    expect(rack.w).toBe(w - room + 250);

    choose(control<HTMLSelectElement>("Names"), "right");
    expect(rack.w).toBe(w - room + 250);

    click(button("Fit the names"));
    expect(rack.labelWidth).toBe(rackLabelWidth(rack));
    expect(rack.w).toBe(w - room + rack.labelWidth);
  });

  test("a rack whose names were never sized gets a column fitted to them", async () => {
    const rack = await rackWith([{ label: "x", unit: 1, size: 1 }], { labelSide: "none", labelWidth: 0, w: 200 });
    choose(control<HTMLSelectElement>("Names"), "right");
    expect(rack.labelWidth).toBe(rackLabelWidth(rack));
    expect(rack.w).toBe(200 + rack.labelWidth);
  });

  test("cabinet and text colours, and the text size", async () => {
    const rack = await rackWith([]);
    const look = panelTitled("Look");
    colour(control("Cabinet", look), "#222222");
    colour(control("Text", look), "#333333");
    const pitch = rackMetrics(rack).pitch;
    slide("Text size", 18, panelTitled("Look"));
    expect([rack.frame, rack.textColor, rack.fontSize]).toEqual(["#222222", "#333333", 18]);
    expect(rackMetrics(rack).pitch).toBeCloseTo(pitch, 1);
  });
});
