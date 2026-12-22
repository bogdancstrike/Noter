import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { backend } from "../../test/fakes/backend";
import { LOOK_VARIABLES, lookVars } from "../shared/personalize";

/*
 * The window's look on <html>: the variables for the settings' look and
 * the theme, the cache that puts them back before the first paint, and
 * keeping in step with later changes.
 */

type Personalize = typeof import("./personalize");
type Settings = typeof import("./settings");
type Theme = typeof import("./theme");
let look: Personalize;
let settings: Settings;
let theme: Theme;
const html = document.documentElement;

beforeAll(async () => {
  look = await import("./personalize");
  settings = await import("./settings");
  theme = await import("./theme");
});

afterEach(() => backend.reset());

describe("the look", () => {
  test("applyLook sets the variables for the look and the theme, and caches them", () => {
    theme.setThemePreference("light");
    const want = lookVars({ ...settings.settings().look, accent: "#e8590c" }, "light");
    look.applyLook({ ...settings.settings().look, accent: "#e8590c" });
    for (const name of LOOK_VARIABLES) expect(html.style.getPropertyValue(name)).toBe(want[name] ?? "");
    expect(JSON.parse(localStorage.getItem("noter.look")!)).toEqual(want);
    expect(html.dataset.page).toBe("white");
  });

  test("the dark theme with a dark page marks the page dark", () => {
    theme.setThemePreference("dark");
    look.applyLook({ ...settings.settings().look, pageDark: "monokai" });
    expect(html.dataset.page).toBe("dark");
    expect(html.dataset.paper).toBe("#272822");
    look.applyLook({ ...settings.settings().look, pageDark: "white" });
    expect(html.dataset.page).toBe("white");
    theme.setThemePreference("light");
    look.applyLook({ ...settings.settings().look, pageLight: "sepia" });
    expect(html.dataset.page).toBe("tint");
    look.applyLook();
  });

  test("applyCachedLook puts the last variables back; nonsense in the cache is ignored", () => {
    localStorage.setItem("noter.look", JSON.stringify({ "--accent": "#123456" }));
    html.style.removeProperty("--accent");
    look.applyCachedLook();
    expect(html.style.getPropertyValue("--accent")).toBe("#123456");
    localStorage.setItem("noter.look", "{not json");
    look.applyCachedLook();
    expect(html.style.getPropertyValue("--accent")).toBe("#123456");
    localStorage.setItem("noter.look", "null");
    look.applyCachedLook();
    expect(html.style.getPropertyValue("--accent")).toBe("#123456");
  });

  test("storage that throws does not stop the look applying", () => {
    const proto = Object.getPrototypeOf(localStorage) as Storage;
    const set = proto.setItem;
    proto.setItem = () => {
      throw new Error("off");
    };
    try {
      look.applyLook({ ...settings.settings().look, accent: "#37b24d" });
    } finally {
      proto.setItem = set;
    }
    expect(html.style.getPropertyValue("--accent")).not.toBe("");
  });

  test("initLook follows the settings' look and the theme from then on", async () => {
    look.initLook();
    const accent = () => html.style.getPropertyValue("--accent");
    await settings.changeSettings({ look: { ...settings.settings().look, accent: "#1c7ed6" } });
    expect(accent()).toBe(lookVars({ ...settings.settings().look }, theme.currentTheme())["--accent"] ?? "");
    const lightAccent = accent();
    // Another setting: the look is left alone.
    html.style.setProperty("--accent", "#000000");
    await settings.changeSettings({ authorName: "Someone" });
    expect(accent()).toBe("#000000");
    // The theme flips: the look is worked out again for it.
    theme.setThemePreference("dark");
    expect(accent()).toBe(lookVars(settings.settings().look, "dark")["--accent"] ?? "");
    theme.setThemePreference("light");
    expect(accent()).toBe(lightAccent);
  });
});
