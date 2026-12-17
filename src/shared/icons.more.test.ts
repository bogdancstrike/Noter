import { describe, expect, test } from "bun:test";
import { GROUP_LABEL, groupsIn, hasState, iconMarkup, ICONS, iconsIn, iconSvg } from "./icons";

describe("icon sets", () => {
  test("groups of a set are distinct, labelled, and hold the set's icons", () => {
    const groups = groupsIn("net");
    expect(groups.length).toBeGreaterThan(0);
    expect(new Set(groups).size).toBe(groups.length);
    expect(groups).toContain(ICONS["net:router"]!.group);
    for (const group of groups) expect(iconsIn("net").some((icon) => icon.group === group)).toBe(true);
    expect(Object.keys(GROUP_LABEL).length).toBeGreaterThan(0);
    expect(groupsIn("no-such-set")).toEqual([]);
  });
});

describe("drawing an icon", () => {
  test("a stroke icon is painted with a stroke, a fill icon with a fill", () => {
    const stroke = iconMarkup("net:router", 10, 20, 32, "#f00");
    expect(stroke).toContain('x="10" y="20" width="32" height="32"');
    expect(stroke).toContain('stroke="#f00"');
    expect(stroke).not.toContain("opacity=");
    const fill = iconMarkup("brand:snowflake", 0, 0, 16, "#0f0", 0.5);
    expect(fill).toContain('<g fill="#0f0">');
    expect(fill).toContain('opacity="0.5"');
  });

  test("a status variant or a replacement body is drawn instead; unknown icons draw nothing", () => {
    const router = ICONS["ciscopng:router"]!;
    const state = Object.keys(router.states!)[0]!;
    expect(hasState("ciscopng:router", state)).toBe(true);
    expect(hasState("ciscopng:router", "no-such")).toBe(false);
    expect(hasState("nope", state)).toBe(false);
    expect(iconMarkup("ciscopng:router", 0, 0, 10, "red", 1, { state })).toContain(router.states![state]!);
    expect(iconMarkup("ciscopng:router", 0, 0, 10, "red", 1, { body: "<circle/>" })).toContain("<g><circle/></g>");
    expect(iconMarkup("nope", 0, 0, 10)).toBe("");
  });

  test("a standalone SVG for the palette", () => {
    const svg = iconSvg("net:router", 24, "blue");
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"');
    expect(svg).toContain('stroke="blue"');
    expect(iconSvg("brand:snowflake", 24)).toContain('fill="currentColor"');
    const router = ICONS["ciscopng:router"]!;
    const state = Object.keys(router.states!)[0]!;
    const raster = iconSvg("ciscopng:router", 24, "red", state);
    expect(raster).toContain(router.states![state]!);
    expect(raster).not.toContain('fill="red"');
    expect(iconSvg("nope", 24)).toBe("");
  });
});
