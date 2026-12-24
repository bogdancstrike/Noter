/**
 * The diagram studio's inspector (the right-hand panel): what it shows
 * for nothing selected, for each kind of element, and for several at
 * once, and what each of its controls does to the diagram.
 */
import { describe, expect, test } from "bun:test";
import {
  LINK_PRESETS,
  PALETTE,
  endpointOn,
  freeEndpoint,
  hue,
  legendHeight,
  linkGeometry,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeNode,
  makeZone,
} from "../shared/diagram";
import { makeRack } from "../shared/rack";
import type { LinkElement } from "../shared/types";
import { click } from "../../test/app";
import {
  button,
  choose,
  colour,
  control,
  current,
  inspector,
  openStudio,
  panelTitled,
  pick,
  slide,
  typeInto,
} from "../../test/helpers/studio-panels";
import { paintInspector } from "./inspector";
import { paint, state, studio, undo } from "./state";

const ins = inspector;
const byId = <T extends HTMLElement = HTMLInputElement>(id: string) => {
  const el = document.getElementById(id) as T | null;
  if (!el) throw new Error(`no #${id}`);
  return el;
};
/** A segment of a choice control, by its text. */
const segment = (label: string, option: string, root: ParentNode = ins()) =>
  button(option, control<HTMLElement>(label, root));

/* ------------------------------------------------------------------ *
 * Nothing selected: the canvas
 * ------------------------------------------------------------------ */

describe("with nothing selected", () => {
  test("it shows the canvas, its grid, the arrange actions and a count of what is drawn", async () => {
    const a = makeNode({ x: 0, y: 0 });
    const b = makeNode({ x: 300, y: 0 });
    await openStudio([a, b, makeZone(), makeCaption(), makeLink(endpointOn(a.id), endpointOn(b.id))]);

    const titles = [...ins().querySelectorAll("details.panel > summary")].map((s) => s.textContent);
    expect(titles).toEqual(["Canvas", "Grid and snapping", "Arrange the diagram", "Contents"]);

    const stats = [...panelTitled("Contents").querySelectorAll("li")].map((li) => li.textContent);
    expect(stats).toEqual(["nodes2", "entities0", "texts1", "zones1", "links1"]);
    expect(panelTitled("Arrange the diagram").textContent).toContain("Layout applies to the diagram.");
  });

  test("the canvas size, background, grid and snapping are edited in place", async () => {
    const d = await openStudio([makeNode()]);
    const canvas = d.canvas;

    typeInto(byId("canvas-w"), "1200");
    expect(canvas.width).toBe(1200);
    typeInto(byId("canvas-w"), "50");
    expect(canvas.width).toBe(200); // never narrower than 200
    typeInto(byId("canvas-h"), "640");
    expect(canvas.height).toBe(640);
    typeInto(byId("canvas-h"), "10");
    expect(canvas.height).toBe(160);
    typeInto(byId("canvas-h"), "");
    expect(canvas.height).toBe(160); // a cleared box keeps the old size
    expect(state.dirty).toBe(true);

    colour(control("Background"), "#112233");
    expect(canvas.background).toBe("#112233");

    expect(canvas.autoFit).toBe(false);
    click(button("Auto height"));
    expect(canvas.autoFit).toBe(true);
    expect(button("Auto height").classList.contains("toggle--on")).toBe(true);

    slide("Grid", 20);
    expect(canvas.grid).toBe(20);
    expect(control("Grid").parentElement!.querySelector(".slider__value")!.textContent).toBe("20");

    click(button("Show grid"));
    expect(canvas.showGrid).toBe(true);
    click(button("Snap"));
    expect(canvas.snap).toBe(false);
  });

  test("a background that is not a six-digit hex shows the default colour", async () => {
    const d = await openStudio([]);
    d.canvas.background = "white";
    paint("inspector");
    expect(control("Background").value).toBe("#4f46e5");
  });

  test("Arrange lays the drawing out, fits the canvas and zooms", async () => {
    const a = makeNode({ x: 0, y: 0 });
    const b = makeNode({ x: 0, y: 0 });
    const c = makeNode({ x: 0, y: 0 });
    const d = await openStudio([a, b, c, makeLink(endpointOn(a.id), endpointOn(b.id)), makeLink(endpointOn(a.id), endpointOn(c.id))]);

    click(button("Flow ↓"));
    // a ranks above b and c, which no longer sit on one spot
    expect(b.y).toBeGreaterThan(a.y);
    expect(b.x).not.toBe(c.x);

    d.canvas.width = 4000;
    d.canvas.height = 4000;
    click(button("Fit canvas"));
    expect(d.canvas.width).toBeLessThan(4000);
    expect(d.canvas.height).toBeLessThan(4000);

    expect(() => click(button("Zoom to fit"))).not.toThrow();
  });

  test("with the studio shut the inspector is empty", async () => {
    await openStudio([makeNode()]);
    expect(ins().children.length).toBeGreaterThan(0);
    studio.close();
    paintInspector();
    expect(ins().children.length).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * Focus survives a repaint
 * ------------------------------------------------------------------ */

test("the field being typed in keeps the focus and the caret across a repaint", async () => {
  const node = makeNode({ label: "Gateway" });
  await openStudio([node]);
  pick(node.id);
  const area = byId<HTMLTextAreaElement>("node-label");
  area.focus();
  area.setSelectionRange(3, 3);
  paint("inspector");
  const again = byId<HTMLTextAreaElement>("node-label");
  expect(again).not.toBe(area);
  expect(document.activeElement).toBe(again);
  expect(again.selectionStart).toBe(3);
});

/* ------------------------------------------------------------------ *
 * A node
 * ------------------------------------------------------------------ */

describe("a node", () => {
  test("its text: heading, body, alignment, size and colour", async () => {
    const node = makeNode({ label: "Old", text: "" });
    await openStudio([node]);
    pick(node.id);
    expect([...ins().querySelectorAll("details.panel > summary")].map((s) => s.textContent)).toEqual([
      "Text",
      "Shape",
      "Icon",
      "Style",
      "Placement",
      "Arrange the diagram",
    ]);

    typeInto(byId<HTMLTextAreaElement>("node-label"), "Web server");
    expect(node.label).toBe("Web server");
    typeInto(byId<HTMLTextAreaElement>("node-text"), "nginx\n443");
    expect(node.text).toBe("nginx\n443");

    const text = panelTitled("Text");
    click(segment("Align", "right", text));
    expect(node.align).toBe("right");
    expect(segment("Align", "right", panelTitled("Text")).classList.contains("segment--on")).toBe(true);

    slide("Size", 22, panelTitled("Text"));
    expect(node.fontSize).toBe(22);
    colour(control("Colour", panelTitled("Text")), "#ff0000");
    expect(node.textColor).toBe("#ff0000");
  });

  test("its shape, corner and fitting the height to the text", async () => {
    const node = makeNode({ label: "A", h: 200 });
    await openStudio([node]);
    pick(node.id);

    choose(control<HTMLSelectElement>("Outline"), "ellipse");
    expect(node.shape).toBe("ellipse");
    slide("Corner", 3, panelTitled("Shape"));
    expect(node.radius).toBe(3);
    click(button("Fit height to text"));
    expect(node.h).toBe(48);
  });

  test("with no icon it points at the library", async () => {
    const node = makeNode();
    await openStudio([node]);
    pick(node.id);
    const icon = panelTitled("Icon");
    expect(icon.textContent).toContain("Pick one from the icon library on the left.");
    expect(icon.querySelector(".segmented")).toBeNull();
  });

  test("a line icon: placement, size, its own colour and back to the line colour, removal", async () => {
    const node = makeNode({ icon: "lucide:cloud" });
    await openStudio([node]);
    pick(node.id);

    let icon = panelTitled("Icon");
    expect(icon.querySelector(".icon-current")!.textContent).toContain("Cloud");
    expect(icon.querySelector(".icon-current__art svg")).not.toBeNull();
    expect(icon.textContent).toContain("The icon follows the node's line colour");

    click(segment("Placement", "left", icon));
    expect(node.iconPlacement).toBe("left");
    slide("Size", 40, panelTitled("Icon"));
    expect(node.iconSize).toBe(40);

    colour(control("Colour", panelTitled("Icon")), "#00ff00");
    expect(node.iconColor).toBe("#00ff00");
    paint("inspector");
    icon = panelTitled("Icon");
    expect(icon.textContent).not.toContain("The icon follows");
    click(button("Follow the line colour", icon));
    expect(node.iconColor).toBeNull();

    click(button("Remove", panelTitled("Icon")));
    expect(node.icon).toBeNull();
    expect(panelTitled("Icon").textContent).toContain("Pick one from the icon library");
  });

  test("a picture icon or a full-colour one is recoloured elsewhere, so the icon panel says so", async () => {
    const picture = makeNode({ icon: "ciscopng:router" });
    const coloured = makeNode({ icon: "iso:switch" });
    await openStudio([picture, coloured]);

    pick(picture.id);
    let icon = panelTitled("Icon");
    expect(icon.textContent).toContain("This icon is a picture.");
    expect(() => control("Colour", icon)).toThrow();

    pick(coloured.id);
    icon = panelTitled("Icon");
    expect(icon.textContent).toContain("This icon carries its own colours.");
  });

  test("its style: a swatch sets fill and line, then the colours, width, dashes and shadow", async () => {
    const node = makeNode();
    await openStudio([node]);
    pick(node.id);

    const entry = PALETTE[3]!;
    const swatch = [...panelTitled("Style").querySelectorAll<HTMLButtonElement>(".swatch")].find(
      (el) => el.title === entry.label,
    )!;
    click(swatch);
    expect(node.fill).toBe(entry.wash);
    expect(node.stroke).toBe(entry.ink);
    const on = panelTitled("Style").querySelector(".swatch--on") as HTMLElement;
    expect(on.title).toBe(entry.label);

    colour(control("Fill"), "#aaaaaa");
    expect(node.fill).toBe("#aaaaaa");
    colour(control("Line"), "#bbbbbb");
    expect(node.stroke).toBe("#bbbbbb");
    slide("Line width", 3, panelTitled("Style"));
    expect(node.strokeWidth).toBe(3);

    click(button("Dashed", panelTitled("Style")));
    expect(node.dashed).toBe(true);
    click(button("Shadow", panelTitled("Style")));
    expect(node.shadow).toBe(true);
  });

  test("a transparent palette entry shows on a white swatch", async () => {
    const node = makeNode();
    await openStudio([node]);
    pick(node.id);
    const clear = PALETTE.find((entry) => entry.wash === "transparent");
    if (!clear) return;
    const swatch = [...ins().querySelectorAll<HTMLElement>(".swatch")].find((el) => el.title === clear.label)!;
    expect(swatch.getAttribute("style")).toMatch(/background: (#ffffff|rgb\(255, 255, 255\))/);
  });
});

/* ------------------------------------------------------------------ *
 * A caption
 * ------------------------------------------------------------------ */

test("a caption: its words, alignment, size, line height, colour, bold and italic", async () => {
  const caption = makeCaption({ text: "Hello" });
  await openStudio([caption]);
  pick(caption.id);
  expect(panelTitled("Caption")).toBeTruthy();

  typeInto(byId<HTMLTextAreaElement>("text-body"), "Release notes");
  expect(caption.text).toBe("Release notes");
  click(segment("Align", "center"));
  expect(caption.align).toBe("center");
  slide("Size", 30, panelTitled("Type"));
  expect(caption.fontSize).toBe(30);
  slide("Line height", 2, panelTitled("Type"));
  expect(caption.lineHeight).toBe(2);
  colour(control("Colour"), "#123456");
  expect(caption.color).toBe("#123456");
  click(button("Bold"));
  click(button("Italic"));
  expect(caption.bold).toBe(true);
  expect(caption.italic).toBe(true);
  expect(button("Bold").classList.contains("toggle--on")).toBe(true);
});

/* ------------------------------------------------------------------ *
 * A zone
 * ------------------------------------------------------------------ */

test("a zone: label, its size and colour, a swatch, wash, border, corner, label style and dashes", async () => {
  const zone = makeZone({ dashed: true });
  await openStudio([zone]);
  pick(zone.id);
  expect(panelTitled("Security zone")).toBeTruthy();

  typeInto(byId<HTMLTextAreaElement>("zone-label"), "Office LAN");
  expect(zone.label).toBe("Office LAN");
  slide("Label size", 18);
  expect(zone.fontSize).toBe(18);
  colour(control("Label colour"), "#010203");
  expect(zone.labelColor).toBe("#010203");

  const entry = PALETTE[2]!;
  click([...panelTitled("Style").querySelectorAll<HTMLElement>(".swatch")].find((el) => el.title === entry.label)!);
  expect(zone.fill).toBe(entry.ink);
  expect(zone.stroke).toBe(entry.ink);
  expect(zone.labelColor).toBe(entry.ink);

  colour(control("Wash"), "#0000ff");
  expect(zone.fill).toBe("#0000ff");
  colour(control("Border"), "#00ff00");
  expect(zone.stroke).toBe("#00ff00");
  slide("Wash strength", 0.25);
  expect(zone.opacity).toBe(0.25);
  slide("Corner", 0, panelTitled("Style"));
  expect(zone.radius).toBe(0);
  click(segment("Label", "titlebar", panelTitled("Style")));
  expect(zone.style).toBe("titlebar");
  click(button("Dashed", panelTitled("Style")));
  expect(zone.dashed).toBe(false);
});

/* ------------------------------------------------------------------ *
 * A legend
 * ------------------------------------------------------------------ */

describe("a legend", () => {
  test("one row per line, each drawn as its links are; rows are renamed and removed", async () => {
    const legend = makeLegend();
    await openStudio([legend]);
    pick(legend.id);
    const rows = ins().querySelectorAll(".legend-row");
    expect(rows.length).toBe(legend.entries.length);

    // The WAN link zig-zags; the others are straight.
    const wan = legend.entries.findIndex((entry) => entry.router === "zigzag");
    expect(rows[wan]!.querySelector("path")!.getAttribute("d")).toContain("L 16 4");
    expect(rows[0]!.querySelector("path")!.getAttribute("d")).toBe(
      wan === 0 ? "M 2 8 L 12 8 L 16 4 L 24 12 L 28 8 L 38 8" : "M 2 8 L 38 8",
    );

    typeInto(byId<HTMLTextAreaElement>("legend-title"), "Key");
    expect(legend.title).toBe("Key");
    const first = legend.entries[0]!;
    typeInto(byId<HTMLTextAreaElement>(`legend-${first.id}`), "Uplink");
    expect(first.label).toBe("Uplink");

    const before = legend.entries.length;
    click(rows[0]!.querySelector("button")!);
    expect(legend.entries.length).toBe(before - 1);
    expect(legend.h).toBe(legendHeight(before - 1));
    expect(ins().querySelectorAll(".legend-row").length).toBe(before - 1);
  });

  test("Take the lines from the drawing makes one entry per line style, named after its preset", async () => {
    const a = makeNode();
    const b = makeNode();
    const legend = makeLegend({ entries: [] });
    const flow1 = makeLink(endpointOn(a.id), endpointOn(b.id)); // the Flow preset, as made
    const flow2 = makeLink(endpointOn(b.id), endpointOn(a.id));
    const logical = makeLink(endpointOn(a.id), endpointOn(b.id), {
      ...LINK_PRESETS.find((p) => p.id === "logical")!.apply,
    });
    const odd = makeLink(endpointOn(a.id), endpointOn(b.id), { stroke: "#123456" });
    await openStudio([a, b, flow1, flow2, logical, odd, legend]);
    pick(legend.id);

    click(button("Take the lines from the drawing"));
    expect(legend.entries.map((entry) => entry.label)).toEqual(["Flow", "Logical", ""]);
    expect(legend.h).toBe(legendHeight(3));
    const samples = [...ins().querySelectorAll(".legend-row path")];
    expect(samples[0]!.getAttribute("stroke-dasharray")).toBeNull();
    expect(samples[1]!.getAttribute("stroke-dasharray")).not.toBeNull();
  });

  test("its box: fill, border, text colour and size", async () => {
    const legend = makeLegend();
    await openStudio([legend]);
    pick(legend.id);
    const box = panelTitled("Box");
    colour(control("Fill", box), "#fefefe");
    colour(control("Border", box), "#0a0a0a");
    colour(control("Text", box), "#0b0b0b");
    slide("Text size", 16, box);
    expect([legend.fill, legend.stroke, legend.textColor, legend.fontSize]).toEqual([
      "#fefefe",
      "#0a0a0a",
      "#0b0b0b",
      16,
    ]);
    expect(legend.h).toBe(legendHeight(legend.entries.length));
  });
});

/* ------------------------------------------------------------------ *
 * A link
 * ------------------------------------------------------------------ */

describe("a link", () => {
  async function wired(partial: Partial<LinkElement> = {}) {
    const a = makeNode({ x: 0, y: 0, label: "Alpha" });
    const b = makeNode({ x: 400, y: 200, label: "Beta" });
    const link = makeLink(endpointOn(a.id), endpointOn(b.id), partial);
    await openStudio([a, b, link]);
    pick(link.id);
    return { a, b, link };
  }

  test("the panels run type, cable, label, line, ends, midpoints, markers, placement", async () => {
    await wired();
    const titles = [...ins().querySelectorAll("details.panel > summary")].map((s) => s.textContent);
    expect(titles).toEqual([
      "Link type",
      "Cable",
      "Markers",
      "Label",
      "Line",
      "Ends",
      "Midpoints",
      "Placement",
      "Arrange the diagram",
    ]);
    // A link has no box to type numbers into.
    expect(document.getElementById("el-x")).toBeNull();
  });

  test("a preset restyles it and shows as chosen; cable presets are left to the cable panel", async () => {
    const { link } = await wired({ cable: "straight" });
    const presets = [...panelTitled("Link type").querySelectorAll<HTMLButtonElement>("button.preset")];
    expect(presets.some((el) => el.textContent === "Straight-through")).toBe(false);
    click(presets.find((el) => el.textContent === "Trunk")!);
    expect(link.stroke).toBe("#4f46e5");
    expect(link.strokeWidth).toBe(3.5);
    expect(link.cable).toBeNull();
    expect(panelTitled("Link type").querySelector(".preset--on")!.textContent).toBe("Trunk");
  });

  test("label, line colour, thickness, pattern and route", async () => {
    const { link } = await wired();
    typeInto(byId<HTMLTextAreaElement>("link-label"), "uplink");
    expect(link.label).toBe("uplink");
    slide("Size", 16, panelTitled("Label"));
    expect(link.fontSize).toBe(16);
    colour(control("Colour", panelTitled("Line")), "#330000");
    expect(link.stroke).toBe("#330000");
    slide("Thickness", 4);
    expect(link.strokeWidth).toBe(4);
    choose(control<HTMLSelectElement>("Pattern"), "dotted");
    expect(link.dash).toBe("dotted");
    click(segment("Route", "curve"));
    expect(link.router).toBe("curve");
  });

  test("its ends: arrowheads, the side each end leaves from, swapping and freeing them", async () => {
    const { a, b, link } = await wired();
    choose(control<HTMLSelectElement>("Start"), "circle");
    choose(control<HTMLSelectElement>("End"), "none");
    expect(link.arrowStart).toBe("circle");
    expect(link.arrowEnd).toBe("none");

    choose(control<HTMLSelectElement>("From side"), "right");
    expect(link.from.port).toBe("right");
    expect(link.from.anchor).toBeNull();
    choose(control<HTMLSelectElement>("To side"), "top");
    expect(link.to.port).toBe("top");

    expect(panelTitled("Ends").textContent).toContain("Drag an end off its node");
    click(button("Swap ends"));
    expect(link.from.nodeId).toBe(b.id);
    expect(link.to.nodeId).toBe(a.id);

    click(button("Free the start"));
    expect(link.from.nodeId).toBeNull();
    expect(link.from.port).toBe("auto");
    expect(Number.isFinite(link.from.x)).toBe(true);
    expect(() => button("Free the start")).toThrow();

    click(button("Free the end"));
    expect(link.to.nodeId).toBeNull();
    expect(panelTitled("Ends").textContent).toContain("This line floats free at both ends.");
  });

  test("an end pinned to a spot on the box says where, and goes back to the nearest side", async () => {
    const { link } = await wired();
    link.to.anchor = { side: "bottom", x: 0.25, y: 1 } as never;
    paint("inspector");
    const spot = [...ins().querySelectorAll(".field")].find((el) => el.querySelector("label")?.textContent === "To spot")!;
    expect(spot.textContent).toContain("Pinned at 25%, 100% of the box.");
    click(button("Back to the nearest side", spot));
    expect(link.to.anchor).toBeNull();
    expect(control<HTMLSelectElement>("To side")).toBeTruthy();
  });

  test("an end is freed where it is, on a line that runs right to left too", async () => {
    const right = makeNode({ x: 600, y: 300, w: 100, h: 60 });
    const left = makeNode({ x: 50, y: 50, w: 100, h: 60 });
    const link = makeLink(endpointOn(right.id), endpointOn(left.id));
    await openStudio([right, left, link]);
    pick(link.id);
    const before = linkGeometry(link, current()).points;
    click(button("Free the start"));
    expect(link.from).toMatchObject({ nodeId: null, x: Math.round(before[0]!.x), y: Math.round(before[0]!.y) });
    click(button("Free the end"));
    expect(link.to).toMatchObject({ nodeId: null, x: Math.round(before.at(-1)!.x), y: Math.round(before.at(-1)!.y) });
  });

  test("an end tied to an entity's field picks the field, or the whole box", async () => {
    const node = makeNode();
    const entity = makeEntity({ fields: [makeField({ name: "id" }), makeField({ name: "" })] });
    const link = makeLink(endpointOn(node.id), { ...endpointOn(entity.id), field: entity.fields[0]!.id });
    await openStudio([node, entity, link]);
    pick(link.id);
    const select = control<HTMLSelectElement>("To field");
    expect([...select.options].map((o) => o.textContent)).toEqual(["The whole box", "id", "field"]);
    expect(select.value).toBe(entity.fields[0]!.id);
    choose(select, entity.fields[1]!.id);
    expect(link.to.field).toBe(entity.fields[1]!.id);
    choose(control<HTMLSelectElement>("To field"), "");
    expect(link.to.field).toBeNull();
    expect(control<HTMLSelectElement>("To side")).toBeTruthy();
  });

  test("midpoints are added in the middle, typed, removed and straightened", async () => {
    const { link } = await wired({ router: "straight" });
    expect(panelTitled("Midpoints").textContent).not.toContain("Straighten");
    click(button("Add one in the middle"));
    expect(link.points.length).toBe(1);
    expect(panelTitled("Midpoints (1)")).toBeTruthy();

    typeInto(byId("mid-0-x"), "123");
    typeInto(byId("mid-0-y"), "45");
    expect(link.points[0]).toEqual({ x: 123, y: 45 });
    // Something that is not a number leaves the point where it is.
    const x = byId("mid-0-x");
    Object.defineProperty(x, "value", { value: "1e999", configurable: true });
    x.dispatchEvent(new Event("input"));
    expect(link.points[0]!.x).toBe(123);

    click(button("Add one in the middle"));
    expect(link.points.length).toBe(2);
    click(button("Remove", panelTitled(/^Midpoints/)));
    expect(link.points.length).toBe(1);
    click(button("Straighten"));
    expect(link.points.length).toBe(0);
    expect(panelTitled("Midpoints")).toBeTruthy();
  });

  test("a loose line with no ends on nodes is detached from nothing", async () => {
    const link = makeLink(freeEndpoint(10, 10), freeEndpoint(200, 80));
    await openStudio([link]);
    pick(link.id);
    expect(() => button("Free the start")).toThrow();
    expect(() => button("Free the end")).toThrow();
    expect(panelTitled("Ends").textContent).toContain("floats free at both ends");
  });
});

/* ------------------------------------------------------------------ *
 * An entity
 * ------------------------------------------------------------------ */

describe("an entity", () => {
  test("its name, note and each field's name, type, key and required flag", async () => {
    const entity = makeEntity({ name: "users", fields: [makeField({ name: "id" }), makeField({ name: "email" })] });
    await openStudio([entity]);
    pick(entity.id);
    expect(panelTitled("Fields (2)")).toBeTruthy();

    typeInto(byId("entity-name"), "accounts");
    typeInto(byId("entity-note"), "public.accounts");
    expect(entity.name).toBe("accounts");
    expect(entity.note).toBe("public.accounts");

    const [id, email] = entity.fields;
    typeInto(byId(`field-${email!.id}-name`), "mail");
    typeInto(byId(`field-${email!.id}-type`), "text");
    expect(email!.name).toBe("mail");
    expect(email!.type).toBe("text");

    const rows = ins().querySelectorAll(".erd__row");
    choose(control<HTMLSelectElement>("Key", rows[0]!), "pk");
    expect(id!.key).toBe("pk");
    click(button("Required", ins().querySelectorAll(".erd__row")[1]!));
    expect(email!.required).toBe(true);
  });

  test("fields move up and down, and the first cannot go up nor the last down", async () => {
    const entity = makeEntity({ fields: [makeField({ name: "a" }), makeField({ name: "b" }), makeField({ name: "c" })] });
    await openStudio([entity]);
    pick(entity.id);
    const row = (i: number) => ins().querySelectorAll(".erd__row")[i]!;
    expect(button("Up", row(0)).disabled).toBe(true);
    expect(button("Down", row(2)).disabled).toBe(true);

    click(button("Down", row(0)));
    expect(entity.fields.map((f) => f.name)).toEqual(["b", "a", "c"]);
    click(button("Up", row(2)));
    expect(entity.fields.map((f) => f.name)).toEqual(["b", "c", "a"]);
  });

  test("deleting a field lets go of links tied to it; the last field cannot go", async () => {
    const node = makeNode();
    const entity = makeEntity({ fields: [makeField({ name: "id" }), makeField({ name: "owner" })] });
    const owner = entity.fields[1]!;
    const link = makeLink(endpointOn(node.id), { ...endpointOn(entity.id), field: owner.id });
    const other = makeLink({ ...endpointOn(entity.id), field: entity.fields[0]!.id }, endpointOn(node.id));
    await openStudio([node, entity, link, other]);
    pick(entity.id);

    click(button("Delete", ins().querySelectorAll(".erd__row")[1]!));
    expect(entity.fields.map((f) => f.name)).toEqual(["id"]);
    expect(link.to.field).toBeNull();
    expect(other.from.field).toBe(entity.fields[0]!.id);
    expect(button("Delete", ins().querySelectorAll(".erd__row")[0]!).disabled).toBe(true);
  });

  test("adding a field and fitting the box", async () => {
    const entity = makeEntity();
    await openStudio([entity]);
    pick(entity.id);
    const h = entity.h;
    click(button("Add a field"));
    expect(entity.fields.length).toBe(2);
    expect(entity.h).toBeGreaterThan(h);
    // Squashed by hand, the box grows back to its rows.
    entity.w = 10;
    entity.h = 500;
    click(button("Fit the box"));
    expect(entity.w).toBeGreaterThan(10);
    expect(entity.h).toBeLessThan(500);
  });

  test("its look: header, header text, body, text colours, size, corner and shadow", async () => {
    const entity = makeEntity();
    await openStudio([entity]);
    pick(entity.id);
    const look = panelTitled("Look");
    colour(control("Header", look), "#aa0000");
    expect(entity.headerFill).toBe("#aa0000");
    expect(entity.stroke).toBe("#aa0000");
    colour(control("Header text", look), "#00aa00");
    colour(control("Body", look), "#0000aa");
    colour(control("Text", look), "#111111");
    expect([entity.headerText, entity.fill, entity.textColor]).toEqual(["#00aa00", "#0000aa", "#111111"]);
    const h = entity.h;
    slide("Size", 20, look);
    expect(entity.fontSize).toBe(20);
    expect(entity.h).toBeGreaterThan(h);
    slide("Corner", 2, panelTitled("Look"));
    expect(entity.radius).toBe(2);
    click(button("Shadow", panelTitled("Look")));
    expect(entity.shadow).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Placement
 * ------------------------------------------------------------------ */

describe("placement", () => {
  test("x, y, width and height are typed, with a floor on the size", async () => {
    const node = makeNode({ x: 10, y: 20, w: 100, h: 60 });
    await openStudio([node]);
    pick(node.id);
    expect(byId("el-x").value).toBe("10");
    typeInto(byId("el-x"), "150");
    typeInto(byId("el-y"), "75");
    typeInto(byId("el-w"), "300");
    typeInto(byId("el-h"), "5");
    expect([node.x, node.y, node.w, node.h]).toEqual([150, 75, 300, 20]);
    typeInto(byId("el-x"), "");
    typeInto(byId("el-y"), "");
    typeInto(byId("el-w"), "");
    typeInto(byId("el-h"), "");
    expect([node.x, node.y, node.w, node.h]).toEqual([0, 0, 20, 20]);
  });

  test("front, back, duplicate and delete act on the selection", async () => {
    const a = makeNode();
    const b = makeNode();
    const d = await openStudio([a, b]);
    pick(a.id);
    click(button("Front"));
    expect(current().elements.map((e) => e.id)).toEqual([b.id, a.id]);
    click(button("Back"));
    expect(current().elements.map((e) => e.id)).toEqual([a.id, b.id]);
    click(button("Duplicate"));
    expect(d.elements.length).toBe(3);
    expect(state.dia.selection.has(a.id)).toBe(false);
    click(button("Delete"));
    expect(d.elements.length).toBe(2);
  });

  test("an element in a group says so and can leave it", async () => {
    const a = makeNode({ group: "g1" });
    const b = makeNode({ group: "g1" });
    await openStudio([a, b]);
    pick(a.id);
    // One member picked alone still shows the single-element panels.
    expect(panelTitled("Placement").textContent).toContain("In a group");
    click(button("Ungroup", panelTitled("Placement")));
    expect(a.group).toBeNull();
    expect(panelTitled("Placement").textContent).not.toContain("In a group");
  });
});

/* ------------------------------------------------------------------ *
 * Several at once
 * ------------------------------------------------------------------ */

describe("several elements", () => {
  test("align, spread and match sizes", async () => {
    const a = makeNode({ x: 0, y: 0, w: 100, h: 50 });
    const b = makeNode({ x: 300, y: 40, w: 160, h: 90 });
    const c = makeNode({ x: 100, y: 400, w: 120, h: 70 });
    await openStudio([a, b, c]);
    pick(a.id, b.id, c.id);
    expect(panelTitled("3 selected")).toBeTruthy();
    expect(panelTitled("Arrange the diagram").textContent).toContain("applies to the selection");

    click(button("Align left"));
    expect([a.x, b.x, c.x]).toEqual([0, 0, 0]);
    click(button("Align top"));
    expect([a.y, b.y, c.y]).toEqual([0, 0, 0]);
    for (const how of ["Align centres", "Align right", "Align middles", "Align bottom"]) click(button(how));
    expect(a.y + a.h).toBe(b.y + b.h);

    a.x = 0;
    b.x = 50;
    c.x = 700;
    click(button("Spread across"));
    // The middle one sits midway in the gaps.
    const gap1 = b.x - (a.x + a.w);
    const gap2 = c.x - (b.x + b.w);
    expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1);
    click(button("Spread down"));

    click(button("Match width"));
    expect([a.w, b.w, c.w]).toEqual([160, 160, 160]);
    click(button("Match height"));
    expect([a.h, b.h, c.h]).toEqual([90, 90, 90]);
  });

  test("matching sizes needs two boxes", async () => {
    const a = makeNode({ w: 100 });
    const b = makeNode();
    const link = makeLink(endpointOn(a.id), endpointOn(b.id));
    await openStudio([a, b, link]);
    pick(a.id, link.id);
    click(button("Match width"));
    expect(a.w).toBe(100);
  });

  test("group, then ungroup", async () => {
    const a = makeNode();
    const b = makeNode();
    await openStudio([a, b]);
    pick(a.id, b.id);
    expect(() => button("Ungroup")).toThrow();
    click(button("Group"));
    expect(a.group).not.toBeNull();
    expect(a.group).toBe(b.group);
    click(button("Ungroup"));
    expect(a.group).toBeNull();
    expect(b.group).toBeNull();
  });

  test("one swatch colours every kind in the selection the way each is coloured", async () => {
    const node = makeNode();
    const zone = makeZone();
    const link = makeLink(freeEndpoint(0, 0), freeEndpoint(100, 100));
    const legend = makeLegend();
    const entity = makeEntity();
    const rack = makeRack();
    const caption = makeCaption();
    await openStudio([node, zone, link, legend, entity, rack, caption]);
    pick(node.id, zone.id, link.id, legend.id, entity.id, rack.id, caption.id);

    const entry = PALETTE[4]!;
    const swatches = panelTitled("Colour").querySelectorAll<HTMLElement>(".swatch");
    expect(swatches.length).toBe(PALETTE.length);
    expect(panelTitled("Colour").querySelector(".swatch--on")).toBeNull();
    click([...swatches].find((el) => el.title === entry.label)!);

    expect([node.fill, node.stroke]).toEqual([entry.wash, entry.ink]);
    expect([zone.fill, zone.stroke, zone.labelColor]).toEqual([entry.ink, entry.ink, entry.ink]);
    expect(link.stroke).toBe(entry.ink);
    expect([legend.stroke, legend.textColor]).toEqual([entry.ink, entry.ink]);
    expect([entity.stroke, entity.headerFill]).toEqual([entry.ink, entry.ink]);
    expect(rack.frame).toBe(entry.ink);
    expect(caption.color).toBe(entry.ink);
  });

  test("links in the selection take a preset, cables included, which name their ports and light up", async () => {
    const a = makeNode({ icon: "ciscopng:router", label: "R1" });
    const b = makeNode({ icon: "ciscopng:router", label: "R2", x: 400 });
    const one = makeLink(endpointOn(a.id), endpointOn(b.id));
    const two = makeLink(endpointOn(b.id), endpointOn(a.id), { status: "down" });
    await openStudio([a, b, one, two]);
    pick(a.id, one.id, two.id);

    const presets = panelTitled("Link type").querySelectorAll<HTMLButtonElement>("button.preset");
    expect(presets.length).toBe(LINK_PRESETS.length);
    click([...presets].find((el) => el.textContent === "Cross-over")!);
    expect(one.cable).toBe("cross");
    expect(one.dash).toBe("dashed");
    expect(one.status).toBe("up");
    expect(two.status).toBe("down");
    expect(one.fromPort).not.toBe("");
    expect(one.toPort).not.toBe("");
    // The node in the selection is left alone.
    expect(a.stroke).toBe(makeNode().stroke);

    click([...panelTitled("Link type").querySelectorAll<HTMLButtonElement>("button.preset")].find((el) => el.textContent === "Trunk")!);
    expect(one.cable).toBeNull();
    expect(one.strokeWidth).toBe(3.5);
  });

  test("nodes in the selection share an icon colour, or follow their lines again", async () => {
    const a = makeNode({ icon: "lucide:cloud" });
    const b = makeNode({ icon: "lucide:cloud" });
    const zone = makeZone();
    await openStudio([a, b, zone]);
    pick(a.id, b.id, zone.id);
    const panel = panelTitled("Icon colour");
    expect(control("Colour", panel).value).toBe(hue("indigo").ink);
    colour(control("Colour", panel), "#ff00ff");
    expect([a.iconColor, b.iconColor]).toEqual(["#ff00ff", "#ff00ff"]);
    click(button("Follow the line colour", panelTitled("Icon colour")));
    expect([a.iconColor, b.iconColor]).toEqual([null, null]);
  });

  test("no link or icon panels without links or nodes; the order buttons act on all", async () => {
    const z1 = makeZone();
    const z2 = makeZone();
    const t = makeCaption();
    const d = await openStudio([t, z1, z2]);
    pick(z1.id, z2.id);
    expect(() => panelTitled("Link type")).toThrow();
    expect(() => panelTitled("Icon colour")).toThrow();
    const order = panelTitled("Order");
    click(button("Back", order));
    expect(current().elements.map((e) => e.id)).toEqual([z1.id, z2.id, t.id]);
    click(button("Front", panelTitled("Order")));
    expect(current().elements.map((e) => e.id)).toEqual([t.id, z1.id, z2.id]);
    click(button("Duplicate", panelTitled("Order")));
    expect(d.elements.length).toBe(5);
    click(button("Delete", panelTitled("Order")));
    expect(d.elements.length).toBe(3);
  });
});

/* ------------------------------------------------------------------ *
 * Undo
 * ------------------------------------------------------------------ */

test("a slider drag is one undo step, taken when the pointer goes down", async () => {
  const node = makeNode({ radius: 10 });
  await openStudio([node]);
  pick(node.id);
  slide("Corner", 30, panelTitled("Shape"));
  expect(node.radius).toBe(30);
  undo();
  const again = current().elements.find((e) => e.id === node.id)!;
  expect(again.kind === "node" && again.radius).toBe(10);
});
