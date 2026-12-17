/**
 * The inspector's network panels: a device's status, colour and
 * connections; a link's cable, ports, lights and markers; a zone's
 * firewall zone and security level; and the canvas's bill of cables.
 */
import { describe, expect, test } from "bun:test";
import { endpointOn, freeEndpoint, makeEntity, makeLink, makeLinkMark, makeNode, makeZone } from "../shared/diagram";
import { CABLE_ART, ICONS, ICON_LIST } from "../shared/icons";
import { shortPort } from "../shared/network";
import { LINK_GLYPHS, QUICK_TAGS } from "../shared/render";
import { DEVICE_STATUSES, DEVICE_STATUS_LABEL, type LinkElement } from "../shared/types";
import { click } from "../../test/app";
import {
  button,
  choose,
  control,
  inspector,
  openStudio,
  panelTitled,
  pick,
  slide,
  typeInto,
} from "../../test/helpers/studio-panels";
import { paint, state } from "./state";

const ins = inspector;
const byId = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const titles = () => [...ins().querySelectorAll("details.panel > summary")].map((s) => s.textContent);
const segment = (label: string, option: string, root: ParentNode = ins()) => button(option, control<HTMLElement>(label, root));

/* ------------------------------------------------------------------ *
 * Devices
 * ------------------------------------------------------------------ */

describe("a device", () => {
  test("a node without an icon is not a device: no status, colour or connections", async () => {
    const node = makeNode();
    await openStudio([node]);
    pick(node.id);
    expect(titles()).not.toContain("Status");
    expect(titles()[0]).toBe("Text");
  });

  test("a line-drawn device: every status, each shown as a coloured dot, and no colour panel", async () => {
    const node = makeNode({ icon: "net:router-network" });
    await openStudio([node]);
    pick(node.id);
    expect(titles().slice(0, 2)).toEqual(["Status", "Connections"]);
    const states = [...panelTitled("Status").querySelectorAll<HTMLButtonElement>("button.state")];
    expect(states.map((el) => el.title)).toEqual(DEVICE_STATUSES.map((s) => DEVICE_STATUS_LABEL[s]));
    expect(states[0]!.classList.contains("state--on")).toBe(true);
    expect(states[0]!.querySelector(".state__dot")).toBeNull();
    expect(states[1]!.querySelector(".state__dot")).not.toBeNull();
    expect(panelTitled("Status").textContent).toContain("A state recolours the icon");

    click(states.find((el) => el.title === "Critical")!);
    expect(node.status).toBe("critical");
    expect(panelTitled("Status").querySelector(".state--on")!.getAttribute("title")).toBe("Critical");
    expect(panelTitled("Connections").textContent).toContain("Not connected.");
  });

  test("a pictured device: its own drawings of states, the rest recoloured, and its colour swatches", async () => {
    const node = makeNode({ icon: "ciscopng:router" });
    await openStudio([node]);
    pick(node.id);
    expect(titles().slice(0, 3)).toEqual(["Status", "Icon colour", "Connections"]);
    expect(panelTitled("Status").textContent).toContain("States this icon has its own drawing of");
    const states = [...panelTitled("Status").querySelectorAll<HTMLElement>("button.state")];
    // "normal" has no drawing of its own on this icon: it is recoloured, so it carries no dot.
    const normal = states.find((el) => el.title === "Normal")!;
    expect(normal.querySelector(".state__art svg")).not.toBeNull();
    expect(normal.querySelector(".state__dot")).toBeNull();

    const colours = panelTitled("Icon colour");
    const tones = [...colours.querySelectorAll<HTMLButtonElement>("button.swatch")];
    expect(tones[0]!.classList.contains("swatch--on")).toBe(true); // original colours
    click(tones.find((el) => el.title === "#28B14A")!);
    expect(node.iconColor).toBe("#28B14A");
    expect(panelTitled("Icon colour").querySelector(".swatch--on")!.getAttribute("title")).toBe("#28B14A");
    expect(panelTitled("Icon colour").textContent).not.toContain("The status colour is showing");

    node.status = "major";
    paint("inspector");
    expect(panelTitled("Icon colour").textContent).toContain("The status colour is showing");
    click(button("Original colours", panelTitled("Icon colour")));
    expect(node.iconColor).toBeNull();
  });

  test("its connections: port, peer, cable, weight and a down link; clicking one selects it", async () => {
    const me = makeNode({ icon: "net:router-network", label: "R1" });
    const named = makeNode({ label: "Core" });
    const unnamedIcon = makeNode({ label: " ", icon: "net:router-network" });
    const bare = makeNode({ label: "" });
    const entity = makeEntity({ name: "users" });
    const nameless = makeEntity({ name: "" });
    const zone = makeZone();
    const cabled = makeLink(endpointOn(me.id), endpointOn(named.id), {
      cable: "straight",
      fromPort: "GigabitEthernet0/1",
      toPort: "Gi0/2",
      weight: "10",
      status: "down",
    });
    const incoming = makeLink(endpointOn(unnamedIcon.id), endpointOn(me.id), { toPort: "", status: "blocking" });
    const toBare = makeLink(endpointOn(me.id), endpointOn(bare.id));
    const toEntity = makeLink(endpointOn(me.id), endpointOn(entity.id));
    const toNameless = makeLink(endpointOn(me.id), endpointOn(nameless.id));
    const toZone = makeLink(endpointOn(me.id), endpointOn(zone.id));
    const loose = makeLink(endpointOn(me.id), freeEndpoint(500, 500), { status: "up" });
    await openStudio([me, named, unnamedIcon, bare, entity, nameless, zone, cabled, incoming, toBare, toEntity, toNameless, toZone, loose]);
    pick(me.id);

    const panel = panelTitled("Connections (7)");
    const conns = [...panel.querySelectorAll<HTMLButtonElement>("button.conn")];
    const read = conns.map((el) => `${el.querySelector("b")!.textContent} | ${el.querySelector("em")!.textContent}`);
    expect(read[0]).toBe(`${shortPort("GigabitEthernet0/1")} to Core | Gi0/2, Copper straight-through, weight 10, down`);
    expect(read[1]).toBe(`— to ${ICONS["net:router-network"]!.name} | blocking`);
    expect(read.slice(2)).toEqual([
      "— to Node | plain line",
      "— to users | plain line",
      "— to Entity | plain line",
      "— to Element | plain line",
      "— to the page | plain line",
    ]);
    expect(conns[0]!.querySelector("img.conn__art")!.getAttribute("src")).toBe(CABLE_ART.straight!);
    expect(conns[1]!.querySelector("img")).toBeNull();

    click(conns[1]!);
    expect([...state.dia.selection]).toEqual([incoming.id]);
    // The inspector now shows the link.
    expect(titles()).toContain("Cable");
  });
});

/* ------------------------------------------------------------------ *
 * Cables
 * ------------------------------------------------------------------ */

describe("a link's cable", () => {
  async function wired(partial: Partial<LinkElement> = {}) {
    const a = makeNode({ icon: "ciscopng:router", label: "R1" });
    const b = makeNode({ icon: "ciscopng:router", label: "R2", x: 400 });
    const link = makeLink(endpointOn(a.id), endpointOn(b.id), partial);
    await openStudio([a, b, link]);
    pick(link.id);
    return { a, b, link };
  }

  test("a plain line: no cable, and the panel says what picking one does", async () => {
    const { link } = await wired();
    const panel = panelTitled("Cable");
    expect(control<HTMLSelectElement>("Cable", panel).value).toBe("");
    expect(panel.textContent).toContain("Pick a cable to draw it the way Packet Tracer does");
    expect(() => button("Renumber ports", panel)).toThrow();
    expect(() => control("Clock (DCE) end")).toThrow();
    expect(link.cable).toBeNull();
  });

  test("picking a cable restyles the line, names both ports and turns the lights on; None takes it off", async () => {
    const { link } = await wired();
    choose(control<HTMLSelectElement>("Cable", panelTitled("Cable")), "cross");
    expect(link.cable).toBe("cross");
    expect(link.dash).toBe("dashed");
    expect(link.status).toBe("up");
    expect(link.fromPort).not.toBe("");
    expect(link.toPort).not.toBe("");
    expect(panelTitled("Cable").textContent).toContain("Port names print beside each end");
    expect(byId("link-from-port").value).toBe(link.fromPort);

    link.status = "down";
    choose(control<HTMLSelectElement>("Cable", panelTitled("Cable")), "straight");
    expect(link.status).toBe("down"); // lights already set stay as they are

    choose(control<HTMLSelectElement>("Cable", panelTitled("Cable")), "");
    expect(link.cable).toBeNull();
  });

  test("ports, lights and weight are typed in; ports are named after their devices", async () => {
    const { link } = await wired({ cable: "straight" });
    const panel = panelTitled("Cable");
    expect(control("R1 port", panel).id).toBe("link-from-port");
    expect(control("R2 port", panel).id).toBe("link-to-port");
    typeInto(byId("link-from-port"), "Fa0/1");
    typeInto(byId("link-to-port"), "Fa0/2");
    expect([link.fromPort, link.toPort]).toEqual(["Fa0/1", "Fa0/2"]);
    typeInto(byId("link-weight"), "x".repeat(40));
    expect(link.weight).toBe("x".repeat(24));

    click(segment("Lights", "Blocking"));
    expect(link.status).toBe("blocking");

    click(button("Renumber ports"));
    expect(link.fromPort).not.toBe("Fa0/1");

    const before = { from: link.from.nodeId, port: link.fromPort };
    click(button("Run the link the other way; ports and the clock stay with their devices"));
    expect(link.to.nodeId).toBe(before.from);
    expect(link.toPort).toBe(before.port);
  });

  test("a serial cable picks its clock end and shows the DCE clock switch", async () => {
    const { link } = await wired({ cable: "serial", dce: "from" });
    const clock = control<HTMLElement>("Clock (DCE) end");
    expect([...clock.querySelectorAll("button")].map((el) => el.textContent)).toEqual(["R1", "R2"]);
    click(button("R2", clock));
    expect(link.dce).toBe("to");
    expect(link.autoMarks).toBe(true);
    click(button("DCE clock"));
    expect(link.autoMarks).toBe(false);
  });

  test("fibre has its SM or MM tag switch", async () => {
    const { link } = await wired({ cable: "fiber_sm" });
    click(button("SM tag"));
    expect(link.autoMarks).toBe(false);
    link.cable = "fiber_mm";
    paint("inspector");
    expect(button("MM tag")).toBeTruthy();
    expect(() => button("DCE clock")).toThrow();
  });
});

/* ------------------------------------------------------------------ *
 * Markers
 * ------------------------------------------------------------------ */

describe("markers", () => {
  async function line(partial: Partial<LinkElement> = {}) {
    const link = makeLink(freeEndpoint(0, 0), freeEndpoint(400, 0), { router: "straight", ...partial });
    await openStudio([link]);
    pick(link.id);
    return link;
  }
  const marks = () => [...panelTitled(/^Markers/).querySelectorAll<HTMLElement>(".mark")];
  const add = (label: string) => click(button(`+ ${label}`, panelTitled(/^Markers/)));

  test("each kind is added at a free spot along the line, open for editing", async () => {
    const link = await line({ weight: "5" });
    expect(panelTitled("Markers").querySelectorAll(".chip").length).toBe(5);

    add("Tag");
    // 0.5 is taken by the weight.
    expect(link.marks[0]).toMatchObject({ kind: "tag", t: 0.3, side: 1, text: "10G" });
    expect(panelTitled("Markers (1)")).toBeTruthy();
    expect(marks()[0]!.classList.contains("mark--open")).toBe(true);
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe("Tag “10G”");

    add("Clock");
    expect(link.marks[1]).toMatchObject({ kind: "clock", t: 0.15, side: 1 });
    // Only the newest is open.
    expect(marks().filter((el) => el.classList.contains("mark--open")).length).toBe(1);
    expect(marks()[1]!.classList.contains("mark--open")).toBe(true);
    add("Symbol");
    add("Arrow");
    // 0.2 sits too close to the clock at 0.15, so the arrow goes on to 0.8.
    expect(link.marks.map((m) => m.t)).toEqual([0.3, 0.15, 0.7, 0.8]);
    expect(link.marks[3]!.side).toBe(0);
    expect(marks().map((el) => el.querySelector(".mark__name")!.textContent)).toEqual([
      "Tag “10G”",
      "Clock",
      LINK_GLYPHS.lock![0],
      "Arrow towards the end",
    ]);
  });

  test("when every spot is taken a new marker goes in the middle", async () => {
    const taken = [0.5, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6].map((t) => makeLinkMark({ t }));
    const link = await line({ marks: taken });
    add("Tag");
    expect(link.marks.at(-1)!.t).toBe(0.5);
  });

  test("a marker opens and shuts by its name, and × removes it", async () => {
    const mark = makeLinkMark({ kind: "tag", text: "" });
    const link = await line({ marks: [mark] });
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe("Tag “Tag”");
    expect(marks()[0]!.classList.contains("mark--open")).toBe(false);
    click(marks()[0]!.querySelector(".mark__name")!);
    expect(marks()[0]!.classList.contains("mark--open")).toBe(true);
    click(marks()[0]!.querySelector(".mark__name")!);
    expect(marks()[0]!.classList.contains("mark--open")).toBe(false);
    click(button("Remove the marker"));
    expect(link.marks.length).toBe(0);
  });

  test("a tag: where it sits, its text, quick tags, colour and size", async () => {
    const link = await line();
    add("Tag");
    const mark = link.marks[0]!;
    slide("Along the line", 80);
    expect(mark.t).toBe(0.8);
    click(segment("Sits", "Left"));
    expect(mark.side).toBe(-1);
    typeInto(byId(`mark-text-${mark.id}`), "a very long tag text that goes on");
    expect(mark.text).toBe("a very long tag text tha");
    const quick = [...ins().querySelectorAll<HTMLElement>(".mark__body .chips .chip")];
    expect(quick.map((el) => el.textContent)).toEqual(QUICK_TAGS);
    click(quick.find((el) => el.textContent === "LACP")!);
    expect(mark.text).toBe("LACP");
    expect(ins().querySelector(".mark__body .chip--on")!.textContent).toBe("LACP");

    const tones = control<HTMLElement>("Colour", ins().querySelector(".mark__body")!);
    click(tones.querySelectorAll("button")[3]!);
    expect(mark.color).not.toBeNull();
    click(button("The marker's own colour"));
    expect(mark.color).toBeNull();
    slide("Size", 2, ins().querySelector(".mark__body")!);
    expect(mark.size).toBe(2);
  });

  test("a symbol picks its glyph; an unknown glyph is named as a lock", async () => {
    const odd = makeLinkMark({ kind: "glyph", glyph: "nope" });
    const link = await line({ marks: [odd] });
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe(LINK_GLYPHS.lock![0]);
    add("Symbol");
    const mark = link.marks[1]!;
    const glyphs = [...ins().querySelectorAll<HTMLButtonElement>(".mark__body button.glyph")];
    expect(glyphs.length).toBe(Object.keys(LINK_GLYPHS).length);
    expect(glyphs[0]!.innerHTML).toContain("currentColor");
    click(glyphs.find((el) => el.title === LINK_GLYPHS.shield![0])!);
    expect(mark.glyph).toBe("shield");
    expect(ins().querySelector(".glyph--on")!.getAttribute("title")).toBe(LINK_GLYPHS.shield![0]);
  });

  test("an arrow points towards the end or the start", async () => {
    const link = await line();
    add("Arrow");
    const mark = link.marks[0]!;
    click(segment("Points towards", "The start"));
    expect(mark.reverse).toBe(true);
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe("Arrow towards the start");
  });

  test("an icon marker takes the palette's icon or one found by search", async () => {
    state.dia.icon = "lucide:cloud";
    const link = await line();
    add("Icon");
    const mark = link.marks[0]!;
    expect(mark.icon).toBe("lucide:cloud");
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe(ICONS["lucide:cloud"]!.name);
    // Same icon as the palette's: no offer to use it.
    expect(ins().textContent).not.toContain("Use Cloud");
    // A line icon takes a colour.
    expect(control<HTMLElement>("Colour", ins().querySelector(".mark__body")!)).toBeTruthy();

    const search = byId("mark-icon-search");
    search.value = "firewall";
    search.dispatchEvent(new Event("input"));
    const found = [...ins().querySelectorAll<HTMLButtonElement>(".mark__body .icons button.icon")];
    const expected = ICON_LIST.filter((i) => i.name.toLowerCase().includes("firewall") || i.id.includes("firewall"));
    expect(found.length).toBe(Math.min(40, expected.length));
    const at = expected.slice(0, 40).findIndex((i) => i.render === "raster");
    const pictured = expected[at]!;
    click(found[at]!);
    expect(mark.icon).toBe(pictured.id);
    // A pictured icon keeps its own colours: no colour swatches.
    expect(() => control("Colour", ins().querySelector(".mark__body")!)).toThrow();
    expect(ins().querySelector(".mark__body .icon--on")).not.toBeNull();

    click(button(`Use ${ICONS["lucide:cloud"]!.name}`));
    expect(mark.icon).toBe("lucide:cloud");

    byId("mark-icon-search").value = "";
    byId("mark-icon-search").dispatchEvent(new Event("input"));
    expect(ins().querySelectorAll(".mark__body .icons").length).toBe(0);
  });

  test("an icon marker with no icon yet asks for one, and an unknown palette icon is offered by a plain name", async () => {
    state.dia.icon = null;
    const link = await line();
    add("Icon");
    expect(link.marks[0]!.icon).toBeNull();
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe("Icon (pick one)");
    expect(() => control("Colour", ins().querySelector(".mark__body")!)).toThrow();

    state.dia.icon = "gone:icon";
    paint("inspector");
    click(button("Use the palette's icon"));
    expect(link.marks[0]!.icon).toBe("gone:icon");
    expect(marks()[0]!.querySelector(".mark__name")!.textContent).toBe("Icon");
    state.dia.icon = null;
  });
});

/* ------------------------------------------------------------------ *
 * Zones
 * ------------------------------------------------------------------ */

describe("a zone's security", () => {
  test("a firewall zone is one click: name, level and colour", async () => {
    const zone = makeZone();
    await openStudio([zone]);
    pick(zone.id);
    const panel = panelTitled("Security zone");
    const chips = [...panel.querySelectorAll<HTMLButtonElement>(".chip")];
    expect(chips.map((el) => el.textContent)).toEqual(["Outside", "DMZ", "Inside", "Management", "Guest", "Cloud VPC"]);
    click(chips[1]!);
    expect([zone.label, zone.security, zone.fill, zone.stroke, zone.labelColor]).toEqual([
      "DMZ",
      "50",
      "#E7A131",
      "#E7A131",
      "#E7A131",
    ]);
    expect(panelTitled("Security zone").querySelector(".chip--on")!.textContent).toBe("DMZ");
  });

  test("the level is clamped to 0–100 and rounded; blank or not a number prints none", async () => {
    const zone = makeZone();
    await openStudio([zone]);
    pick(zone.id);
    const level = () => byId("zone-security-level");
    for (const [typed, kept] of [
      ["150", "100"],
      ["-5", "0"],
      ["42.6", "43"],
      ["  ", ""],
      ["high", ""],
    ] as const) {
      typeInto(level(), typed);
      expect(zone.security).toBe(kept);
    }
  });

  test("its outline is a rectangle or an ellipse", async () => {
    const zone = makeZone();
    await openStudio([zone]);
    pick(zone.id);
    click(segment("Shape", "Ellipse", panelTitled("Security zone")));
    expect(zone.shape).toBe("ellipse");
  });
});

/* ------------------------------------------------------------------ *
 * The canvas
 * ------------------------------------------------------------------ */

test("with nothing selected the canvas lists the cables used, most first", async () => {
  const a = makeNode();
  const b = makeNode();
  const cable = (kind: LinkElement["cable"]) => makeLink(endpointOn(a.id), endpointOn(b.id), { cable: kind });
  await openStudio([a, b, cable("serial"), cable("straight"), cable("straight"), makeLink(endpointOn(a.id), endpointOn(b.id))]);
  const panel = panelTitled("Cables used");
  const rows = [...panel.querySelectorAll(".bom__row")].map((row) => [
    row.querySelector("span:not(:first-child)")?.textContent ?? row.children[1]!.textContent,
    row.querySelector("strong")!.textContent,
  ]);
  expect(rows).toEqual([
    ["Copper straight-through", "2"],
    ["Serial", "1"],
  ]);
  // Serial is pictured with its DCE end.
  expect(panel.querySelectorAll("img")[1]!.getAttribute("src")).toBe(CABLE_ART.serial_dce!);
});

test("without cables there is no bill of materials", async () => {
  await openStudio([makeNode()]);
  expect(titles()).not.toContain("Cables used");
});
