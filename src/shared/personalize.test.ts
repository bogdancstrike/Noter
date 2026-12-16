import { describe, expect, test } from "bun:test";
import {
  ACCENT_PRESETS,
  DEFAULT_LOOK,
  LOOK_VARIABLES,
  SCHEMES,
  contrast,
  inkOn,
  lookVars,
  mix,
  normalizeLook,
  readableAccent,
} from "./personalize";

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

  test("ink on a light accent is dark, on a dark one white", () => {
    expect(inkOn("#ffd43b")).not.toBe("#ffffff");
    expect(inkOn("#1c3d8f")).toBe("#ffffff");
  });

  test("every preset accent is made readable (3:1) against both themes' backgrounds", () => {
    for (const preset of ACCENT_PRESETS) {
      expect(contrast(readableAccent(preset.color, "dark"), "#0f1216")).toBeGreaterThanOrEqual(3);
      expect(contrast(readableAccent(preset.color, "light"), "#f4f5f7")).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("lookVars", () => {
  test("the default look changes nothing", () => {
    expect(lookVars(DEFAULT_LOOK, "dark")).toEqual({});
    expect(lookVars(DEFAULT_LOOK, "light")).toEqual({});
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
    const look = { ...DEFAULT_LOOK, darkPage: "dark" as const };
    expect(lookVars(look, "dark")["--paper"]).toBeDefined();
    expect(lookVars(look, "light")["--paper"]).toBeUndefined();
    const vars = lookVars(look, "dark");
    expect(contrast(vars["--ink"]!, vars["--paper"]!)).toBeGreaterThanOrEqual(7);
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
      { ...DEFAULT_LOOK, accent: "#4c6ef5", scheme: "nord", uiFont: "serif", pageFont: "mono", pageSize: 18, lineHeight: 1.9, corners: "round", density: "spacious", darkPage: "dark", highlight: "#8ce99a" },
      "dark",
    );
    for (const name of Object.keys(everything)) expect(LOOK_VARIABLES as readonly string[]).toContain(name);
  });
});
