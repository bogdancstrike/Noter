import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ColorScheme, ThemePreference } from "../shared/types";

/*
 * theme.ts asks `window.matchMedia` once, on import. There is no DOM in
 * bun test, so a stand-in window is put up for the import and taken down
 * after; only the DOM-free parts are tested here.
 */
type ThemeModule = typeof import("./theme");
let theme: ThemeModule;
const scope = globalThis as { window?: unknown };
const hadWindow = "window" in scope;

beforeAll(async () => {
  if (!hadWindow) scope.window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
  theme = await import("./theme");
});
afterAll(() => {
  if (!hadWindow) delete scope.window;
});

describe("resolveTheme", () => {
  test("Light and Dark are what they say, whatever the desktop", () => {
    for (const desktop of ["light", "dark"] as ColorScheme[]) {
      for (const engineDark of [false, true]) {
        expect(theme.resolveTheme("light", desktop, engineDark)).toBe("light");
        expect(theme.resolveTheme("dark", desktop, engineDark)).toBe("dark");
      }
    }
  });

  test("System is dark when either the desktop or the engine says dark", () => {
    expect(theme.resolveTheme("system", "light", false)).toBe("light");
    expect(theme.resolveTheme("system", "dark", false)).toBe("dark");
    expect(theme.resolveTheme("system", "light", true)).toBe("dark");
    expect(theme.resolveTheme("system", "dark", true)).toBe("dark");
  });

  test("System is the preference before anything is set, and comes to light on a light desktop", () => {
    expect(theme.themePreference()).toBe("system" as ThemePreference);
    expect(theme.currentTheme()).toBe("light");
  });
});
