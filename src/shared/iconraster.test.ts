import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  installRasterArt,
  isRasterIcon,
  loadRasterArt,
  mentionsRasterIcon,
  onRasterArt,
  PENDING_ART,
  RASTER_SETS,
  rasterArtFor,
  rasterArtLoaded,
  resetRasterArtForTests,
  setRasterLoader,
  type RasterArt,
} from "./iconraster";
import { RASTER_ART } from "./iconrasterdata";
import { hasState, iconMarkup, ICON_LIST, ICONS, iconSvg } from "./icons";
import { recolouredBody } from "./recolour";
import { renderDiagram } from "./render";
import { emptyDiagram, makeNode } from "./diagram";
import type { Diagram, NoterDoc } from "./types";

const root = join(import.meta.dir, "..", "..");

afterEach(() => {
  // Back to the default: the table read at once.
  resetRasterArtForTests(false);
  setRasterLoader(() => Promise.reject(new Error("no loader in this test")));
});

/** The window's way, with a loader that hands over the table when `release` is called. */
function windowWithLoader() {
  resetRasterArtForTests(true);
  let calls = 0;
  let release: () => void = () => {};
  setRasterLoader(() => {
    calls += 1;
    return new Promise<Record<string, RasterArt>>((resolve) => {
      release = () => resolve(RASTER_ART);
    });
  });
  return { calls: () => calls, release: () => release() };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the raster sets apart", () => {
  test("every raster icon is in a raster set, has its picture in the table, and nothing else is there", () => {
    const raster = ICON_LIST.filter((icon) => icon.render === "raster");
    expect(raster.length).toBe(428);
    for (const icon of ICON_LIST) expect(isRasterIcon(icon.id)).toBe(icon.render === "raster");
    expect(new Set(raster.map((icon) => icon.set))).toEqual(new Set(RASTER_SETS));
    expect(Object.keys(RASTER_ART).sort()).toEqual(raster.map((icon) => icon.id).sort());
    for (const icon of raster) {
      expect(icon.body).toBe(RASTER_ART[icon.id]!.body);
      expect(icon.body).toMatch(/^<image href="data:image\//);
      expect(Object.keys(icon.states ?? {})).toEqual(Object.keys(RASTER_ART[icon.id]!.states ?? {}));
      for (const [name, body] of Object.entries(RASTER_ART[icon.id]!.states ?? {})) expect(icon.states![name]).toBe(body);
    }
  });

  test("icons.ts no longer carries the pictures (the main bundle's 6 MB)", () => {
    const icons = readFileSync(join(root, "src", "shared", "icons.ts"), "utf8");
    expect(icons.length).toBeLessThan(2_000_000);
    expect(icons).not.toContain("ciscopng:router\": { states: { major");
    // The CLI-free main view never imports the table itself.
    const viewImports = new Bun.Glob("src/mainview/**/*.ts").scanSync(root);
    for (const path of viewImports) {
      if (path.endsWith(".test.ts")) continue;
      expect(readFileSync(join(root, path), "utf8")).not.toContain("iconrasterdata");
    }
  });

  test("an icon with a name like a raster set's, and other values", () => {
    expect(isRasterIcon("classic:router")).toBe(true);
    expect(isRasterIcon("ciscopng:router")).toBe(true);
    expect(isRasterIcon("cisco:router")).toBe(false);
    expect(isRasterIcon("classic")).toBe(false);
    expect(isRasterIcon(":classic")).toBe(false);
    expect(mentionsRasterIcon({ pages: [{ blocks: [{ diagram: { elements: [{ icon: "net:router" }] } }] }] })).toBe(false);
    expect(mentionsRasterIcon({ pages: [{ blocks: [{ diagram: { elements: [{ icon: "classic:router" }] } }] }] })).toBe(true);
    expect(mentionsRasterIcon([1, true, null, ["x", ["ciscopng:asa"]]])).toBe(true);
    expect(mentionsRasterIcon("Words about classic:router in a long paragraph that is well over sixty-four characters")).toBe(false);
  });
});

describe("in the window: loaded on first use", () => {
  test("nothing loads until a picture is asked for; meanwhile it draws as an empty group", async () => {
    const loader = windowWithLoader();
    expect(rasterArtLoaded()).toBe(false);
    // Names, groups, view boxes and status names are there at once.
    const router = ICONS["classic:router"]!;
    expect(router.name).toBeTruthy();
    expect(loader.calls()).toBe(0);
    const statusName = Object.keys(RASTER_ART).find((id) => RASTER_ART[id]!.states)!;
    const state = Object.keys(RASTER_ART[statusName]!.states!)[0]!;
    expect(hasState(statusName, state)).toBe(true);
    expect(hasState(statusName, "no-such-state")).toBe(false);

    const before = iconSvg("classic:router", 24);
    expect(before).toContain(PENDING_ART);
    expect(iconMarkup("ciscopng:router", 0, 0, 10)).toContain(PENDING_ART);
    expect(loader.calls()).toBe(1);

    let told = 0;
    const off = onRasterArt(() => (told += 1));
    loader.release();
    await loadRasterArt();
    off();
    expect(told).toBe(1);
    expect(loader.calls()).toBe(1);
    expect(rasterArtLoaded()).toBe(true);
    expect(iconSvg("classic:router", 24)).toContain(RASTER_ART["classic:router"]!.body);
    expect(ICONS[statusName]!.states![state]).toBe(RASTER_ART[statusName]!.states![state]!);
  });

  test("line and glyph icons never wait for the raster sets", () => {
    const loader = windowWithLoader();
    expect(iconSvg("lucide:file-text", 14)).not.toContain(PENDING_ART);
    expect(iconSvg("net:router", 14)).toContain("<");
    expect(loader.calls()).toBe(0);
  });

  test("a recoloured copy is not made, nor kept, from the placeholder", async () => {
    const loader = windowWithLoader();
    const icon = ICONS["classic:router"]!;
    expect(recolouredBody(icon, "#dc2626")).toBeNull();
    loader.release();
    await loadRasterArt();
    const after = recolouredBody(icon, "#dc2626");
    expect(after).toMatch(/^<image href="data:image\/png;base64,/);
    expect(after).not.toBe(icon.body);
  });

  test("rasterArtFor waits only for what names a raster icon, and resolves with the pictures in", async () => {
    const loader = windowWithLoader();
    await rasterArtFor({ title: "plain", pages: [] });
    expect(loader.calls()).toBe(0);
    const diagram: Diagram = { ...emptyDiagram(), elements: [makeNode({ label: "R", icon: "classic:router" })] };
    const waiting = rasterArtFor({ pages: [{ blocks: [{ kind: "diagram", diagram }] }] } as unknown as NoterDoc);
    let done = false;
    void waiting.then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    expect(loader.calls()).toBe(1);
    loader.release();
    await waiting;
    expect(done).toBe(true);
    const drawn = renderDiagram(diagram);
    expect(drawn).not.toContain(PENDING_ART);
    expect(drawn).toContain(RASTER_ART["classic:router"]!.body.slice(0, 200));
  });

  test("a failed load is tried again next time", async () => {
    resetRasterArtForTests(true);
    let calls = 0;
    setRasterLoader(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(RASTER_ART);
    });
    const error = console.error;
    console.error = () => {};
    try {
      await loadRasterArt();
    } finally {
      console.error = error;
    }
    expect(rasterArtLoaded()).toBe(false);
    await loadRasterArt();
    expect(calls).toBe(2);
    expect(rasterArtLoaded()).toBe(true);
  });

  test("installRasterArt keeps the first table", () => {
    resetRasterArtForTests(true);
    installRasterArt(RASTER_ART);
    installRasterArt({});
    expect(ICONS["classic:router"]!.body).toBe(RASTER_ART["classic:router"]!.body);
  });
});
