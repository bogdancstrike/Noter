import { describe, expect, test } from "bun:test";
import { ACCENT_PRESETS, contrast, DEFAULT_LOOK, ensureContrast, inkOn, LOOK_VARIABLES, lookVars, mix, normalizeLook, pageVars, readableAccent, SCHEMES, THEME_TOKENS } from "./personalize";

describe("normalizeLook", () => {
  test("anything that is not a look gives the default", () => {
    expect(normalizeLook(undefined)).toEqual(DEFAULT_LOOK);
    expect(normalizeLook("blue")).toEqual(DEFAULT_LOOK);
  });

  test("keeps good values, clamps numbers, drops bad ones", () => {
    const look = normalizeLook({ accent: "#ABCDEF", scheme: "nord", pageSize: 40, lineHeight: 1, corners: "round", uiFont: "comic", highlight: "red" });
    expect(look.accent).toBe("#abcdef");
    expect(look.scheme).toBe("nord");
    expect(look.pageSize).toBe(22);
    expect(look.lineHeight).toBe(1.3);
    expect(look.corners).toBe("round");
    expect(look.uiFont).toBe("system");
    expect(look.highlight).toBe("");
  });

  test("an unknown scheme falls back to the default", () => {
    expect(normalizeLook({ scheme: "neon" }).scheme).toBe("default");
  });
});

describe("colours", () => {
  test("mix goes from one colour to the other", () => {
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
    expect(mix("#000000", "#ffffff", 1)).toBe("#ffffff");
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  });

  test("contrast is 21 for black on white and 1 for a colour on itself", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrast("#4c6ef5", "#4c6ef5")).toBeCloseTo(1, 5);
  });

  test("white or black ink reads at 4.5:1 on any colour", () => {
    for (let value = 0; value < 0xffffff; value += 0x0f0b07) {
      const hex = `#${value.toString(16).padStart(6, "0")}`;
      expect(contrast(inkOn(hex, "#000000"), hex)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("ink on a light accent is dark, on a dark one white", () => {
    expect(inkOn("#ffd43b")).not.toBe("#ffffff");
    expect(inkOn("#1c3d8f")).toBe("#ffffff");
  });

  test("every preset accent is made readable as text (AA, 4.5:1) on every surface of both themes", () => {
    for (const preset of ACCENT_PRESETS) {
      for (const theme of ["dark", "light"] as const) {
        const accent = readableAccent(preset.color, theme);
        for (const surface of THEME_TOKENS[theme].surfaces) expect(contrast(accent, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("ensureContrast leaves a passing colour alone and nudges a failing one", () => {
    expect(ensureContrast("#000000", ["#ffffff"], 4.5, "#000000")).toBe("#000000");
    const nudged = ensureContrast("#999999", ["#ffffff"], 4.5, "#000000");
    expect(contrast(nudged, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("lookVars", () => {
  test("the default look changes nothing but the page, dark in the dark theme", () => {
    expect(lookVars(DEFAULT_LOOK, "light")).toEqual({});
    expect(Object.keys(lookVars(DEFAULT_LOOK, "dark")).sort()).toEqual(["--ink", "--ink-dim", "--ink-line", "--paper", "--sheet-shadow"]);
    expect(lookVars({ ...DEFAULT_LOOK, pageDark: "white" }, "dark")).toEqual({});
  });

  test("an accent sets the accent family, with readable ink", () => {
    const vars = lookVars({ ...DEFAULT_LOOK, accent: "#e03131" }, "light");
    expect(vars["--accent"]).toBeDefined();
    expect(vars["--accent-soft"]).toMatch(/^rgba\(/);
    expect(contrast(vars["--accent"]!, vars["--accent-ink"]!)).toBeGreaterThanOrEqual(3);
  });

  test("a scheme sets the surfaces and its own accent for each theme", () => {
    for (const scheme of SCHEMES.filter((entry) => entry.id !== "default")) {
      for (const theme of ["dark", "light"] as const) {
        const vars = lookVars({ ...DEFAULT_LOOK, scheme: scheme.id }, theme);
        expect(vars["--bg"]).toBe(scheme[theme]!.bg);
        expect(vars["--accent"]).toBeDefined();
        // Body text stays readable on the scheme's panels.
        const text = theme === "dark" ? "#e6e9ee" : "#1d232b";
        expect(contrast(text, vars["--panel"]!)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  test("the dark page only applies in the dark theme", () => {
    const look = { ...DEFAULT_LOOK, pageDark: "scheme" };
    expect(lookVars(look, "dark")["--paper"]).toBeDefined();
    expect(lookVars(look, "light")["--paper"]).toBeUndefined();
    const vars = lookVars(look, "dark");
    expect(contrast(vars["--ink"]!, vars["--paper"]!)).toBeGreaterThanOrEqual(7);
  });

  test("the page's colours: Sublime's Mariana by default, a preset, or one's own kept readable", () => {
    expect(lookVars(DEFAULT_LOOK, "dark")["--paper"]).toBe("#303841");
    expect(lookVars({ ...DEFAULT_LOOK, pageDark: "monokai" }, "dark")).toMatchObject({ "--paper": "#272822", "--ink": "#f8f8f2" });
    expect(lookVars({ ...DEFAULT_LOOK, pageLight: "sepia" }, "light")["--paper"]).toBe("#f4ead5");
    // One theme's page does not touch the other's.
    expect(lookVars({ ...DEFAULT_LOOK, pageDark: "monokai" }, "light")).toEqual({});
    expect(pageVars("#101820", "dark")["--paper"]).toBe("#101820");
    for (const hex of ["#ffffff", "#ffd43b", "#777777", "#000000", "#e03131"]) {
      const dark = pageVars(hex, "dark");
      expect(contrast(dark["--ink"] ?? "#1f2937", dark["--paper"] ?? "#ffffff")).toBeGreaterThanOrEqual(7);
      const light = pageVars(hex, "light");
      expect(contrast("#1f2937", light["--paper"] ?? "#ffffff")).toBeGreaterThanOrEqual(7);
    }
  });

  test("the old darkPage is not carried over: older versions saved white as the default", () => {
    expect(normalizeLook({ darkPage: "paper" }).pageDark).toBe("mariana");
    expect(normalizeLook({ pageDark: "#ABCDEF", pageLight: "monokai" })).toMatchObject({ pageDark: "#abcdef", pageLight: "white" });
  });

  test("fonts, size, corners and density", () => {
    const vars = lookVars({ ...DEFAULT_LOOK, pageFont: "serif", pageSize: 18, lineHeight: 1.8, corners: "sharp", density: "compact" }, "dark");
    expect(vars["--page-font"]).toContain("serif");
    expect(vars["--page-size"]).toBe("18px");
    expect(vars["--page-leading"]).toBe("1.8");
    expect(vars["--radius"]).toBe("2px");
    expect(vars["--control-h"]).toBe("24px");
  });

  test("every variable it can set is listed, so a change of look can clear it", () => {
    const everything = lookVars(
      { ...DEFAULT_LOOK, accent: "#4c6ef5", scheme: "nord", uiFont: "serif", pageFont: "mono", pageSize: 18, lineHeight: 1.9, corners: "round", density: "spacious", pageDark: "scheme", highlight: "#8ce99a" },
      "dark",
    );
    for (const name of Object.keys(everything)) expect(LOOK_VARIABLES as readonly string[]).toContain(name);
  });
});
