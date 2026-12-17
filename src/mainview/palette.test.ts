/**
 * The diagram studio's palette (the left-hand panel): tools, the cable
 * rail, shapes and the icon library, and what clicking each does.
 */
import { describe, expect, test } from "bun:test";
import { makeNode } from "../shared/diagram";
import { CABLE_ART, ICON_LIST, ICON_SETS, ICONS, iconsIn } from "../shared/icons";
import { NODE_SHAPES, SHAPE_LABEL, type NodeElement } from "../shared/types";
import { click } from "../../test/app";
import { button, openStudio, palette, panelTitled, pick } from "../../test/helpers/studio-panels";
import { paintPalette, shapePreview } from "./palette";
import { paint, state, studio } from "./state";

const pal = palette;
const nodes = (d: { elements: { kind: string }[] }) => d.elements.filter((e): e is NodeElement => e.kind === "node");
const iconButton = (id: string) => {
  const label = `${ICONS[id]!.name} · ${ICONS[id]!.set}`;
  const found = [...pal().querySelectorAll<HTMLElement>("button.icon")].find((el) => el.getAttribute("aria-label") === label);
  if (!found) throw new Error(`no icon button ${id}`);
  return found;
};
const search = () => document.getElementById("icon-search") as HTMLInputElement;

describe("recent icons", () => {
  test("icons reached for come first under Recent, most recent first, at most ten", async () => {
    await openStudio([]);
    expect(pal().textContent).not.toContain("Recent");
    const ids = iconsIn("lucide").slice(0, 12).map((icon) => icon.id);
    state.dia.iconSet = "lucide";
    paint("palette");
    for (const id of ids) iconButton(id).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    // Reaching for one already there moves it to the front.
    iconButton(ids[5]!).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    paint("palette");
    const recent = [...pal().querySelectorAll(".icons__group")].find((el) => el.textContent === "Recent")!;
    const row = [...recent.nextElementSibling!.querySelectorAll("button.icon")].map((el) => el.getAttribute("aria-label"));
    expect(row.length).toBe(10);
    expect(row[0]).toBe(ICONS[ids[5]!]!.name);
    expect(row[1]).toBe(ICONS[ids[11]!]!.name);
    expect(row).not.toContain(ICONS[ids[0]!]!.name);
  });
});

describe("tools", () => {
  test("every tool is listed, the armed one marked, placing ones say they can be dragged", async () => {
    await openStudio([]);
    const tools = [...panelTitled("Tool", pal()).querySelectorAll<HTMLButtonElement>("button.tool")];
    expect(tools.map((el) => el.querySelector(".tool__label")!.textContent)).toEqual([
      "Select",
      "Node",
      "Entity",
      "Rack",
      "Text",
      "Zone",
      "Link",
      "Pan",
    ]);
    expect(tools[0]!.classList.contains("tool--on")).toBe(true);
    expect(tools[0]!.title).toBe("Select (V)");
    expect(tools[1]!.title).toContain("or drag it there");
    expect(tools[7]!.title).toBe("Pan (H)");
    expect(tools[0]!.querySelector(".tool__icon svg")).not.toBeNull();
  });

  test("picking the link tool arms it and explains how to draw a link", async () => {
    await openStudio([]);
    click(button("Link (L)", pal()));
    expect(state.dia.tool).toBe("link");
    const panel = panelTitled("Tool", pal());
    expect(panel.querySelector(".tool--on .tool__label")!.textContent).toBe("Link");
    expect(panel.textContent).toContain("Drag between two nodes");
    click(button("Select (V)", pal()));
    expect(state.dia.tool).toBe("select");
    expect(panelTitled("Tool", pal()).textContent).not.toContain("Drag between two nodes");
  });
});

describe("cables", () => {
  test("the rail has automatic, every cable and both serial ends, pictured where there is art", async () => {
    await openStudio([]);
    const rail = [...panelTitled("Cable", pal()).querySelectorAll<HTMLButtonElement>("button.cable")];
    expect(rail.length).toBe(13);
    expect(rail[0]!.title).toContain("Automatic: Picks the cable");
    const dce = rail.find((el) => el.title.startsWith("Serial DCE"))!;
    expect(dce.title).toContain("supplies the clock");
    for (const el of rail) {
      const img = el.querySelector("img");
      if (img) expect(Object.values(CABLE_ART)).toContain(img.getAttribute("src")!);
      else expect(el.textContent!.length).toBe(2);
    }
    expect(panelTitled("Cable", pal()).textContent).toContain("Pick a cable, then drag between two devices.");
  });

  test("arming a cable switches to the link tool; a second click puts it down", async () => {
    await openStudio([]);
    const straight = () => [...pal().querySelectorAll<HTMLButtonElement>("button.cable")].find((el) => el.title === "Copper straight-through")!;
    click(straight());
    expect(state.dia.cable).toBe("straight");
    expect(state.dia.tool).toBe("link");
    expect(straight().classList.contains("cable--on")).toBe(true);
    expect(panelTitled("Cable", pal()).textContent).toContain("Copper straight-through. Drag from one device to another");
    click(straight());
    expect(state.dia.cable).toBeNull();
    expect(state.dia.tool).toBe("link");
    expect(panelTitled("Cable", pal()).textContent).toContain("Pick a cable");
  });
});

describe("shapes", () => {
  test("each shape has a little drawing of itself", () => {
    const seen = new Set<string>();
    for (const shape of NODE_SHAPES) {
      const svg = shapePreview(shape);
      expect(svg).toStartWith('<svg viewBox="0 0 32 30"');
      expect(svg).toMatch(/<(rect|ellipse|circle|polygon|path) /);
      seen.add(svg);
    }
    // event-start and circle share a drawing; the rest are all different.
    expect(seen.size).toBeGreaterThanOrEqual(NODE_SHAPES.length - 1);
  });

  test("the shape list shows every shape, the armed one marked", async () => {
    await openStudio([]);
    const shapes = [...panelTitled("Shape", pal()).querySelectorAll<HTMLButtonElement>("button.shape")];
    expect(shapes.map((el) => el.getAttribute("aria-label"))).toEqual(NODE_SHAPES.map((s) => SHAPE_LABEL[s]));
    expect(pal().querySelector(".shape--on")!.getAttribute("aria-label")).toBe(SHAPE_LABEL[state.dia.shape]);
  });

  test("with nothing selected a shape adds a node in the middle of the view; a second click adds another", async () => {
    const d = await openStudio([]);
    const shape = () => [...pal().querySelectorAll<HTMLElement>("button.shape")].find((el) => el.getAttribute("aria-label") === SHAPE_LABEL.diamond)!;
    click(shape());
    expect(state.dia.shape).toBe("diamond");
    expect(nodes(d).length).toBe(1);
    expect(nodes(d)[0]!.shape).toBe("diamond");
    expect(state.dia.selection.has(nodes(d)[0]!.id)).toBe(true);
    // The fresh node is selected, but the next click adds one rather than restyling it.
    click(shape());
    expect(nodes(d).length).toBe(2);
    expect(pal().querySelector(".shape--on")!.getAttribute("aria-label")).toBe(SHAPE_LABEL.diamond);
  });

  test("with nodes selected a shape reshapes them", async () => {
    const a = makeNode({ shape: "rect" });
    const b = makeNode({ shape: "rect" });
    const d = await openStudio([a, b]);
    pick(a.id, b.id);
    click([...pal().querySelectorAll<HTMLElement>("button.shape")].find((el) => el.getAttribute("aria-label") === SHAPE_LABEL.hexagon)!);
    expect(a.shape).toBe("hexagon");
    expect(b.shape).toBe("hexagon");
    expect(d.elements.length).toBe(2);
  });
});

describe("icons", () => {
  test("a set's icons come in groups with headings, and a group can be shown alone", async () => {
    await openStudio([]);
    state.dia.iconSet = "lucide";
    state.dia.iconGroup = "all";
    paint("palette");
    const inSet = iconsIn("lucide");
    const groups = [...new Set(inSet.map((icon) => icon.group))];
    const icons = panelTitled("Icons", pal());
    expect(icons.querySelectorAll(":scope > .icons > button.icon").length).toBe(inSet.length);
    expect([...icons.querySelectorAll(":scope > .icons > .icons__group")].length).toBe(groups.length);
    const all = button(`All ${inSet.length}`, pal());
    expect(all.classList.contains("chip--on")).toBe(true);

    const second = [...pal().querySelectorAll<HTMLElement>(".chips--sub .chip")][3]!;
    click(second);
    expect(state.dia.iconGroup).toBe(groups[1]!);
    const shown = panelTitled("Icons", pal()).querySelectorAll(":scope > .icons > button.icon").length;
    expect(shown).toBe(inSet.filter((icon) => icon.group === groups[1]).length);
    expect(panelTitled("Icons", pal()).querySelector(":scope > .icons > .icons__group")).toBeNull();

    click(button(`All ${inSet.length}`, pal()));
    expect(state.dia.iconGroup).toBe("all");
  });

  test("picking a set shows its icons and clears the search and the group", async () => {
    await openStudio([]);
    state.dia.iconQuery = "router";
    state.dia.iconGroup = "something";
    paint("palette");
    const chips = [...pal().querySelectorAll<HTMLButtonElement>(".chips:not(.chips--sub) .chip")];
    expect(chips.map((el) => el.textContent)).toEqual(ICON_SETS.map((set) => set.label));
    // During a search no set is marked.
    expect(pal().querySelector(".chips:not(.chips--sub) .chip--on")).toBeNull();
    const aws = ICON_SETS.find((set) => set.id === "aws")!;
    click(chips.find((el) => el.textContent === aws.label)!);
    expect(state.dia.iconSet).toBe("aws");
    expect(state.dia.iconGroup).toBe("all");
    expect(state.dia.iconQuery).toBe("");
    // A set with a single group needs no group chips: just "No icon".
    expect([...pal().querySelectorAll(".chips--sub .chip")].map((el) => el.textContent)).toEqual(["No icon"]);
    expect(panelTitled("Icons", pal()).querySelectorAll(":scope > .icons > button.icon").length).toBe(iconsIn("aws").length);
  });

  test("search cuts across every set, keeps its focus as it repaints, and says when nothing matches", async () => {
    await openStudio([]);
    const field = search();
    expect(field.placeholder).toBe(`Search ${ICON_LIST.length} icons`);
    field.focus();
    field.value = "firewall";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(state.dia.iconQuery).toBe("firewall");
    expect(document.activeElement).toBe(search());
    expect(search()).not.toBe(field);
    expect(search().selectionStart).toBe("firewall".length);
    const found = panelTitled("Icons", pal()).querySelectorAll(":scope > .icons > button.icon");
    const expected = ICON_LIST.filter((i) => i.id.toLowerCase().includes("firewall") || i.name.toLowerCase().includes("firewall"));
    expect(found.length).toBe(Math.min(200, expected.length));
    expect(panelTitled("Icons", pal()).querySelector(":scope > .icons > .icons__group")).toBeNull();
    // No group chips during a search.
    expect([...pal().querySelectorAll(".chips--sub .chip")].map((el) => el.textContent)).toEqual(["No icon"]);

    search().value = "  zzqqxx ";
    search().dispatchEvent(new Event("input", { bubbles: true }));
    expect(panelTitled("Icons", pal()).textContent).toContain("Nothing matches “zzqqxx”.");
    search().blur();
    state.dia.iconQuery = "";
    paint("palette");
  });

  test("with nothing selected an icon adds a node carrying it; a network icon adds a device", async () => {
    const d = await openStudio([]);
    state.dia.iconSet = "lucide";
    paint("palette");
    click(iconButton("lucide:cloud"));
    expect(state.dia.icon).toBe("lucide:cloud");
    expect(nodes(d).length).toBe(1);
    expect(nodes(d)[0]!.icon).toBe("lucide:cloud");
    expect(iconButton("lucide:cloud").classList.contains("icon--on")).toBe(true);
    expect(button("No icon", pal()).classList.contains("chip--on")).toBe(false);

    state.dia.iconSet = "ciscopng";
    paint("palette");
    click(iconButton("ciscopng:router"));
    expect(nodes(d).length).toBe(2);
    const device = nodes(d)[1]!;
    expect(device.icon).toBe("ciscopng:router");
    expect(device.label).not.toBe("");
  });

  test("with nodes selected an icon goes onto them, and No icon takes it off", async () => {
    const a = makeNode();
    const b = makeNode();
    const d = await openStudio([a, b]);
    state.dia.iconSet = "lucide";
    pick(a.id, b.id);
    click(iconButton("lucide:cloud"));
    expect([a.icon, b.icon]).toEqual(["lucide:cloud", "lucide:cloud"]);
    expect(d.elements.length).toBe(2);

    click(button("No icon", pal()));
    expect(state.dia.icon).toBeNull();
    expect([a.icon, b.icon]).toEqual([null, null]);
    expect(button("No icon", pal()).classList.contains("chip--on")).toBe(true);
  });

  test("No icon with nothing selected only disarms the icon", async () => {
    const d = await openStudio([]);
    state.dia.icon = "lucide:cloud";
    paint("palette");
    click(button("No icon", pal()));
    expect(state.dia.icon).toBeNull();
    expect(d.elements.length).toBe(0);
  });
});

test("with the studio shut the palette is empty", async () => {
  await openStudio([]);
  expect(pal().children.length).toBe(4);
  studio.close();
  paintPalette();
  expect(pal().children.length).toBe(0);
});
