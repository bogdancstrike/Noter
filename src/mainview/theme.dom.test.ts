import { beforeAll, describe, expect, test } from "bun:test";

/*
 * theme.ts against happy-dom: what lands on <html>, what is cached, and
 * who hears about it. (theme.test.ts covers resolveTheme on its own.)
 */

type Theme = typeof import("./theme");
let theme: Theme;
const html = document.documentElement;

/** Makes localStorage throw while `run` runs. */
function withBrokenStorage(run: () => void): void {
  const proto = Object.getPrototypeOf(localStorage) as Storage;
  const saved = { get: proto.getItem, set: proto.setItem };
  proto.getItem = () => {
    throw new Error("off");
  };
  proto.setItem = () => {
    throw new Error("off");
  };
  try {
    run();
  } finally {
    proto.getItem = saved.get;
    proto.setItem = saved.set;
  }
}

beforeAll(async () => {
  theme = await import("./theme");
});

describe("before the settings arrive", () => {
  test("the cached theme goes on <html> at once", () => {
    localStorage.setItem("noter.theme", "dark");
    theme.applyCachedTheme();
    expect(html.dataset.theme).toBe("dark");
  });

  test("with nothing (or nonsense) cached, the engine's scheme decides", () => {
    localStorage.setItem("noter.theme", "purple");
    theme.applyCachedTheme();
    expect(html.dataset.theme).toBe("light");
    localStorage.removeItem("noter.theme");
    theme.applyCachedTheme();
    expect(html.dataset.theme).toBe("light");
  });

  test("storage that throws reads as nothing cached", () => {
    html.dataset.theme = "dark";
    withBrokenStorage(() => theme.applyCachedTheme());
    expect(html.dataset.theme).toBe("light");
  });
});

describe("following the settings and the desktop", () => {
  test("initTheme applies the preference and caches what it came to", () => {
    const heard: string[] = [];
    const stop = theme.onThemeChange(() => heard.push(theme.currentTheme()));
    theme.initTheme("system", "dark");
    expect(theme.themePreference()).toBe("system");
    expect(theme.currentTheme()).toBe("dark");
    expect(html.dataset.theme).toBe("dark");
    expect(html.style.colorScheme).toBe("dark");
    expect(localStorage.getItem("noter.theme")).toBe("dark");
    expect(heard).toEqual(["dark"]);
    stop();
  });

  test("the desktop switching moves a System window, not a Light one", () => {
    theme.setThemePreference("system");
    theme.setDesktopScheme("light");
    expect(html.dataset.theme).toBe("light");
    theme.setDesktopScheme("dark");
    expect(html.dataset.theme).toBe("dark");
    theme.setThemePreference("light");
    theme.setDesktopScheme("dark");
    expect(html.dataset.theme).toBe("light");
    expect(theme.themePreference()).toBe("light");
  });

  test("a listener that unsubscribes hears no more", () => {
    let calls = 0;
    const stop = theme.onThemeChange(() => (calls += 1));
    theme.setThemePreference("dark");
    stop();
    theme.setThemePreference("light");
    expect(calls).toBe(1);
  });

  test("storage that throws does not stop the theme applying", () => {
    withBrokenStorage(() => theme.setThemePreference("dark"));
    expect(html.dataset.theme).toBe("dark");
    theme.setThemePreference("light");
  });
});
