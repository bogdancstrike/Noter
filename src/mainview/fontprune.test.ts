import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FONT_STACK } from "../shared/personalize";
import {
  DEFAULT_MONO,
  DEFAULT_SANS,
  applyCachedFontPruning,
  familiesOf,
  familyKey,
  missingFamilies,
  onMissingFamiliesChange,
  probe,
  probedFamilies,
  prunedStack,
  refreshFontPruning,
  windowStack,
} from "./fontprune";

/*
 * Font stacks without the families the engine skips (fontprune.ts): the
 * stacks are read and rebuilt faithfully, only skipped families go, the
 * engine is asked through one layout read, and the answer is cached and
 * applied before the first paint.
 */

const CACHE_KEY = "noter.fontsMissing";

afterEach(() => {
  localStorage.removeItem(CACHE_KEY);
  document.getElementById("noter-font-prune")?.remove();
});

describe("reading a stack", () => {
  test("families come back as written, quotes and keywords kept", () => {
    expect(familiesOf(DEFAULT_SANS)).toEqual([
      "ui-sans-serif",
      "system-ui",
      "-apple-system",
      '"Segoe UI"',
      "Roboto",
      "Inter",
      '"Helvetica Neue"',
      "Arial",
      "sans-serif",
    ]);
    expect(familiesOf(`'A, B', "C" , D E,,monospace`)).toEqual(["'A, B'", '"C"', "D E", "monospace"]);
    expect(familiesOf("")).toEqual([]);
  });

  test("a family's key ignores quotes' kind, spacing and case, but not whether it was quoted", () => {
    expect(familyKey('"Segoe UI"')).toBe(familyKey("'segoe  ui'"));
    expect(familyKey("Segoe UI")).toBe("segoe ui");
    expect(familyKey("system-ui")).not.toBe(familyKey('"system-ui"'));
  });

  test("the defaults are index.css's --sans and --mono", () => {
    const css = readFileSync(join(import.meta.dir, "index.css"), "utf8");
    const value = (name: string) => new RegExp(`${name}:\\s*([^;]+);`).exec(css)![1]!.replace(/\s+/g, " ").trim();
    expect(value("--sans")).toBe(DEFAULT_SANS);
    expect(value("--mono")).toBe(DEFAULT_MONO);
  });
});

describe("pruning", () => {
  test("only the missing families go, in order", () => {
    const missing = new Set(["ui-sans-serif", "system-ui", "-apple-system", "segoe ui", "q:segoe ui", "roboto", "inter", "q:helvetica neue"]);
    expect(prunedStack(DEFAULT_SANS, missing)).toBe("Arial, sans-serif");
    expect(prunedStack(DEFAULT_MONO, new Set(["q:sf mono", "q:cascadia mono"]))).toBe('"Roboto Mono", Consolas, monospace');
  });

  test("nothing missing, or everything: the stack stays as it is", () => {
    expect(prunedStack(DEFAULT_SANS, new Set())).toBe(DEFAULT_SANS);
    expect(prunedStack('"A", "B"', new Set(["q:a", "q:b"]))).toBe('"A", "B"');
  });

  test("a quoted name is not the keyword of the same spelling", () => {
    expect(prunedStack('system-ui, "system-ui", serif', new Set(["system-ui"]))).toBe('"system-ui", serif');
  });

  test("the probe asks about every family the window's stacks name, generics left out", () => {
    const families = probedFamilies().map(familyKey);
    for (const stack of [DEFAULT_SANS, DEFAULT_MONO, ...Object.values(FONT_STACK)]) {
      for (const family of familiesOf(stack)) {
        if (["sans-serif", "serif", "monospace"].includes(family)) expect(families).not.toContain(familyKey(family));
        else expect(families).toContain(familyKey(family));
      }
    }
    expect(new Set(families).size).toBe(families.length);
  });
});

describe("asking the engine", () => {
  /** A fake engine: `installed` draws in its own width; anything else falls through to the fallback. */
  const engine = (installed: Record<string, number>) => (stacks: string[]) =>
    stacks.map((stack) => {
      for (const family of familiesOf(stack)) {
        const key = familyKey(family).replace(/^q:/, "");
        if (key === "monospace") return 100;
        if (key === "serif") return 120;
        if (key in installed) return installed[key]!;
      }
      return 0;
    });

  test("a family is skipped only when both fallbacks draw alone", () => {
    const measure = engine({ arial: 110, "dejavu sans mono": 100, "noto serif": 120 });
    expect(probe(['"Segoe UI"', "Arial", '"DejaVu Sans Mono"', '"Noto Serif"', "Inter"], measure)).toEqual(['"Segoe UI"', "Inter"]);
  });

  test("the answer is kept, used before the next first paint, and the look is told", () => {
    const told: number[] = [];
    onMissingFamiliesChange(() => told.push(1));
    // The real layout read: happy-dom has no fonts, every stack measures alike, so every family counts as skipped.
    const tasks: (() => void)[] = [];
    refreshFontPruning("stamp-1", (task) => tasks.push(task));
    while (tasks.length) tasks.shift()!();
    expect(told.length).toBe(1);
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY)!);
    expect(cached.stamp).toBe("stamp-1");
    expect(cached.missing.length).toBe(probedFamilies().length);
    expect(windowStack(DEFAULT_SANS)).toBe("sans-serif");
    expect(document.getElementById("noter-font-prune")!.textContent).toBe(":root { --sans: sans-serif; --mono: monospace; }");

    // Same stamp: not asked again.
    refreshFontPruning("stamp-1", (task) => tasks.push(task));
    expect(tasks.length).toBe(0);
    // Another stamp: asked again.
    refreshFontPruning("stamp-2", (task) => tasks.push(task));
    expect(tasks.length).toBe(1);
    tasks.length = 0;

    // Next start: the cache is applied at once.
    document.getElementById("noter-font-prune")?.remove();
    applyCachedFontPruning();
    expect(missingFamilies().size).toBe(probedFamilies().length);
    expect(document.getElementById("noter-font-prune")).not.toBeNull();
  });

  test("a cache from another engine, or a broken one, is not used", () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ missing: ["Arial"], stamp: "x", engine: "some other browser" }));
    document.getElementById("noter-font-prune")?.remove();
    applyCachedFontPruning();
    expect(document.getElementById("noter-font-prune")).toBeNull();
    localStorage.setItem(CACHE_KEY, "{not json");
    applyCachedFontPruning();
    expect(document.getElementById("noter-font-prune")).toBeNull();
  });
});
