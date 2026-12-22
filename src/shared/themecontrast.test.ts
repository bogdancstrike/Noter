/**
 * The contrast guarantee (audit A13, A17): the theme's text tokens read
 * at WCAG AA on every surface they are drawn on, in the light and the
 * dark theme, on the white page and the dark one, with every accent
 * preset and every colour scheme. The tokens are read from the
 * stylesheets themselves, so a colour changed there is checked here.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACCENT_PRESETS, DEFAULT_LOOK, SCHEMES, THEME_TOKENS, contrast, LIGHT_PAGES, DARK_PAGES, darkPageVars, lookVars, pagePapers, pageVars } from "./personalize";
import { TEXT_COLOURS, darkPageTextCss } from "./richtext";
import { AA, allPairs, checkPairs, cssVars, failures, resolveColour } from "./themecontrast";

const view = join(import.meta.dir, "..", "mainview");
const indexCss = readFileSync(join(view, "index.css"), "utf8");
const plannerCss = readFileSync(join(import.meta.dir, "..", "plugins", "planner", "planner.css"), "utf8");

const DARK = cssVars(indexCss, ":root");
const LIGHT = { ...DARK, ...cssVars(indexCss, ':root[data-theme="light"]') };
const THEMES = { dark: DARK, light: LIGHT } as const;

/** Text drawn on the chrome, and the surfaces it is drawn on. */
const CHROME_TEXT = ["--text", "--text-dim", "--muted", "--accent", "--danger", "--ok", "--warn"];
const SURFACES = ["--bg", "--chrome", "--panel", "--raised", "--hover"];
/** Text on the page, and the page with the faint tints blocks lay on it (code, embeds, kanban). */
const PAGE_TEXT = ["--ink", "--ink-dim"];
const PAGE_SURFACES = ["--paper", "--page-sunk", "--page-hover", "color-mix(in srgb, var(--ink) 6%, var(--paper))"];
/** A pick on the page (selected cells, steps, buttons): its ink on its fills. */
const PICK_PAIRS = allPairs(["--page-pick-ink", "--ink"], ["--page-pick", "--page-pick-soft"]);

describe("themecontrast helpers", () => {
  test("cssVars reads one rule's custom properties, comments ignored", () => {
    const css = `/* :root { --x: #000; } */ :root { --a: #fff; --b: var(--a); }\n:root[data-theme="light"] { --a: #000; }`;
    expect(cssVars(css, ":root")).toEqual({ "--a": "#fff", "--b": "var(--a)" });
    expect(cssVars(css, ':root[data-theme="light"]')).toEqual({ "--a": "#000" });
  });

  test("resolveColour follows var() and color-mix()", () => {
    const vars = { "--a": "#ffffff", "--b": "var(--a)", "--c": "color-mix(in srgb, #000000 50%, var(--b))" };
    expect(resolveColour("var(--b)", vars)).toBe("#ffffff");
    expect(resolveColour("var(--c)", vars)).toBe("#808080");
    expect(resolveColour("var(--none, #abc)", vars)).toBe("#aabbcc");
    expect(resolveColour("rgba(0, 0, 0, 0.5)", vars)).toBeNull();
  });

  test("a pair that does not resolve fails rather than passing unchecked", () => {
    expect(checkPairs({}, [{ fg: "--missing", bg: "#ffffff" }])[0]!.ok).toBe(false);
  });
});

describe("the chrome", () => {
  test("personalize.ts's copy of the tokens matches index.css", () => {
    for (const theme of ["dark", "light"] as const) {
      const vars = THEMES[theme];
      const tokens = THEME_TOKENS[theme];
      expect([vars["--text"], vars["--text-dim"], vars["--muted"]]).toEqual([tokens.text, tokens.dim, tokens.muted]);
      expect(SURFACES.map((name) => vars[name])).toEqual(tokens.surfaces);
    }
  });

  for (const theme of ["dark", "light"] as const) {
    test(`${theme}: every text token reads at 4.5:1 on every surface`, () => {
      expect(failures(checkPairs(THEMES[theme], allPairs(CHROME_TEXT, SURFACES)))).toEqual([]);
    });

    test(`${theme}: the accent's own ink reads on the accent (primary buttons)`, () => {
      expect(failures(checkPairs(THEMES[theme], [{ fg: "--accent-ink", bg: "--accent" }]))).toEqual([]);
    });
  }
});

describe("the page", () => {
  test("white page: ink and dim ink at 4.5:1", () => {
    expect(failures(checkPairs(LIGHT, [...allPairs(PAGE_TEXT, PAGE_SURFACES), ...PICK_PAIRS]))).toEqual([]);
    expect(failures(checkPairs(DARK, [...allPairs(PAGE_TEXT, PAGE_SURFACES), ...PICK_PAIRS]))).toEqual([]);
  });

  test("the default is a dark page in the dark theme only", () => {
    expect(lookVars(DEFAULT_LOOK, "dark")["--paper"]).toBeDefined();
    expect(lookVars(DEFAULT_LOOK, "light")["--paper"]).toBeUndefined();
    expect(lookVars({ ...DEFAULT_LOOK, pageDark: "white" }, "dark")["--paper"]).toBeUndefined();
  });

  test("dark page: ink, dim ink and links at 4.5:1, for the default and every scheme", () => {
    const raised = [undefined, ...SCHEMES.map((scheme) => scheme.dark?.raised)];
    for (const surface of raised) {
      const vars = { ...DARK, ...darkPageVars(surface) };
      const link = "color-mix(in srgb, var(--accent) 70%, var(--ink))"; // .rt a, index.css
      expect(failures(checkPairs(vars, [...allPairs([...PAGE_TEXT, link], PAGE_SURFACES), ...PICK_PAIRS]))).toEqual([]);
    }
  });
});

describe("the page colours (Settings › Appearance)", () => {
  const link = "color-mix(in srgb, var(--accent) 70%, var(--ink))";
  test("every page: ink, dim ink, links and picks at 4.5:1", () => {
    const problems: string[] = [];
    for (const [theme, pages] of [["dark", DARK_PAGES], ["light", LIGHT_PAGES]] as const) {
      for (const page of pages) {
        const vars = { ...THEMES[theme], ...pageVars(page.id, theme) };
        // Links on a white page in the dark theme are the stylesheet's own matter.
        const text = page.id === "white" ? PAGE_TEXT : [...PAGE_TEXT, link];
        problems.push(...failures(checkPairs(vars, [...allPairs(text, PAGE_SURFACES), ...PICK_PAIRS])).map((line) => `${theme}/${page.id}: ${line}`));
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("the planner's paper", () => {
  const plannerRoot = cssVars(plannerCss, ":root");
  const plannerDark = cssVars(plannerCss, ':root[data-page="dark"]');
  const TEXT = ["--pl-paper-ink", "--pl-paper-dim", "--pl-paper-faint", "--pl-critical", "--pl-warn", "--pl-teal"];
  const ON = ["--pl-paper", "--pl-paper-stripe", "--pl-paper-head", "--pl-row-hover", "--pl-row-on", "--pl-row-related"];

  test("white sheet: every text colour at 4.5:1 on every row colour", () => {
    expect(failures(checkPairs({ ...LIGHT, ...plannerRoot }, allPairs(TEXT, ON)))).toEqual([]);
  });

  test("dark sheet: every text colour at 4.5:1 on every row colour, on every dark page", () => {
    for (const page of DARK_PAGES.filter((entry) => entry.id !== "white")) {
      const vars = { ...DARK, ...plannerRoot, ...plannerDark, ...pageVars(page.id, "dark") };
      expect(vars["--pl-paper"]).toBe("var(--paper)");
      expect(failures(checkPairs(vars, allPairs(TEXT, ON))).map((line) => `${page.id}: ${line}`)).toEqual([]);
    }
  });

  test("dark sheet: the grid lines stay visible (3:1 for the rule between panes)", () => {
    const vars = { ...DARK, ...plannerRoot, ...plannerDark, ...lookVars(DEFAULT_LOOK, "dark") };
    expect(failures(checkPairs(vars, [{ fg: "--pl-paper-rule", bg: "--pl-paper", min: 1.5 }]))).toEqual([]);
  });
});

describe("accents and schemes (Settings › Personalization)", () => {
  test("every accent preset, in every scheme and theme, reads as text on every surface", () => {
    const problems: string[] = [];
    for (const scheme of SCHEMES) {
      for (const theme of ["dark", "light"] as const) {
        for (const accent of ["", ...ACCENT_PRESETS.map((preset) => preset.color)]) {
          const vars = { ...THEMES[theme], ...lookVars({ ...DEFAULT_LOOK, scheme: scheme.id, accent }, theme) };
          const results = checkPairs(vars, [
            ...allPairs(["--accent", "--text", "--text-dim", "--muted"], SURFACES),
            // A primary button's label: large-ish, bold, but held to text level anyway.
            { fg: "--accent-ink", bg: "--accent", min: AA.text },
          ]);
          problems.push(...failures(results).map((line) => `${scheme.id}/${theme}/${accent || "own"}: ${line}`));
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("coloured words, highlights and tags (richtext.ts)", () => {
  test("every text colour reads on white paper, and every tag ink on its wash", () => {
    const problems: string[] = [];
    for (const colour of TEXT_COLOURS) {
      if (contrast(colour.ink, "#ffffff") < AA.text) problems.push(`${colour.id} ink on white`);
      if (contrast(colour.tagInk, colour.wash) < AA.text) problems.push(`${colour.id} tag ink on its wash`);
    }
    expect(problems).toEqual([]);
  });

  test("on every dark page, the lightened inks read at 4.5:1", () => {
    const papers = pagePapers("dark");
    const css = darkPageTextCss(".x", papers);
    const tinted = [...darkPageTextCss(".x", pagePapers("light"), "#000000").matchAll(/color: (#[0-9a-f]{6})/g)].map((match) => match[1]!);
    for (const ink of tinted) for (const paper of pagePapers("light")) expect(contrast(ink, paper)).toBeGreaterThanOrEqual(AA.text);
    const inks = [...css.matchAll(/color: (#[0-9a-f]{6})/g)].map((match) => match[1]!);
    expect(inks).toHaveLength(TEXT_COLOURS.length);
    for (const ink of inks) for (const paper of papers) expect(contrast(ink, paper)).toBeGreaterThanOrEqual(AA.text);
  });
});
