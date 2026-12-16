import { describe, expect, test } from "bun:test";
import {
  applyPreset,
  BUILTIN_PRESETS,
  expandTokens,
  findPreset,
  freshPresetId,
  freshPresetName,
  LOGO_MAX_CHARS,
  normalizeDefaultPreset,
  normalizePreset,
  normalizePresets,
  presetFromTheme,
  slotParts,
  THEME_IDS,
  tokenContext,
} from "./exportpresets";
import { headingNumbers, presetHtml, previewHtml, samplePresetDoc, slotContent, themeCss } from "./exportthemes";
import { heading, newPage, paragraph } from "./document";

const ctx = { title: "Handbook", project: "Payments", author: "Platform team", date: "16 December 2026" };

describe("normalising presets", () => {
  test("missing or empty: the built-in set, one per theme", () => {
    expect(normalizePresets(undefined).map((preset) => preset.theme)).toEqual(THEME_IDS);
    expect(normalizePresets([]).length).toBe(5);
  });

  test("bad fields fall back; good ones are kept", () => {
    const preset = normalizePreset({
      id: "acme",
      name: "  Acme  ",
      theme: "corporate",
      format: "exe",
      paper: "Letter",
      margins: { top: 500, left: "x" },
      fonts: { heading: "comic", body: "serif", size: 3 },
      accent: "#ABCDEF",
      header: { left: "{title}", centre: 4 },
      pageBreakBefore: "h1",
      watermark: "DRAFT",
    });
    expect(preset.id).toBe("acme");
    expect(preset.name).toBe("Acme");
    expect(preset.format).toBe("pdf");
    expect(preset.paper).toBe("Letter");
    expect(preset.margins.top).toBe(60);
    expect(preset.margins.left).toBe(20);
    expect(preset.fonts).toEqual({ heading: "sans", body: "serif", size: 7 });
    expect(preset.accent).toBe("#abcdef");
    expect(preset.header.left).toBe("{title}");
    expect(preset.header.centre).toBe("");
    expect(preset.pageBreakBefore).toBe("h1");
    expect(preset.watermark).toBe("DRAFT");
  });

  test("a logo must be an image data URL under the cap", () => {
    expect(normalizePreset({ cover: { logo: "data:image/png;base64,AAAA" } }).cover.logo).toBe("data:image/png;base64,AAAA");
    expect(normalizePreset({ cover: { logo: "https://example.com/x.png" } }).cover.logo).toBe("");
    expect(normalizePreset({ cover: { logo: `data:image/png;base64,${"A".repeat(LOGO_MAX_CHARS)}` } }).cover.logo).toBe("");
  });

  test("duplicate ids are made unique; the default must exist", () => {
    const list = normalizePresets([{ id: "a" }, { id: "a" }, { id: "../x" }]);
    expect(list.map((preset) => preset.id)).toEqual(["a", "a-2", "preset-3"]);
    expect(normalizeDefaultPreset("a-2", list)).toBe("a-2");
    expect(normalizeDefaultPreset("gone", list)).toBe("a");
  });

  test("find, fresh ids and names", () => {
    expect(findPreset(BUILTIN_PRESETS, "nope", "builtin-academic").theme).toBe("academic");
    expect(freshPresetId(BUILTIN_PRESETS)).toBe("preset-6");
    expect(freshPresetName(BUILTIN_PRESETS, "Corporate")).toBe("Corporate 2");
    expect(freshPresetName(BUILTIN_PRESETS, "Acme")).toBe("Acme");
  });
});

describe("tokens", () => {
  test("static tokens fill in; page counters stay counters", () => {
    expect(slotParts("Page {page} of {pages} · {title}", ctx)).toEqual([
      { text: "Page " },
      { counter: "page" },
      { text: " of " },
      { counter: "pages" },
      { text: " · Handbook" },
    ]);
    expect(expandTokens("{project} — {author}, {date}", ctx)).toBe("Payments — Platform team, 16 December 2026");
    expect(expandTokens("{page}/{pages}", ctx, 3, 9)).toBe("3/9");
  });

  test("as CSS content", () => {
    expect(slotContent("Page {page} of {pages}", ctx)).toBe(`"Page " counter(page) " of " counter(pages)`);
    expect(slotContent("", ctx)).toBe("none");
    expect(slotContent('Say "hi"', ctx)).toBe(`"Say \\"hi\\""`);
  });

  test("context: the cover's title and date win, else the note's and today", () => {
    const preset = presetFromTheme("clean", "p");
    const doc = samplePresetDoc();
    expect(tokenContext(preset, doc, "Notes", new Date(2026, 0, 2)).date).toBe("2 January 2026");
    preset.cover.title = "Override";
    expect(tokenContext(preset, doc).title).toBe("Override");
  });
});

describe("applying a preset (Word, the note format)", () => {
  test("print setup, a cover and a contents page in front", () => {
    const preset = presetFromTheme("corporate", "p");
    const doc = samplePresetDoc();
    const out = applyPreset(doc, preset, ctx);
    expect(out.pages[0]!.role).toBe("cover");
    expect(out.pages[0]!.blocks[0]!.kind).toBe("cover");
    expect(out.pages[1]!.blocks[0]!.kind).toBe("contents");
    const toc = out.pages[1]!.blocks[0] as { entries: { text: string }[] };
    expect(toc.entries.map((entry) => entry.text)).toContain("Introduction");
    expect(out.print.size).toBe("A4");
    expect(out.print.accent).toBe(preset.accent);
    expect(out.print.headerLeft).toBe("Payments");
    expect(out.print.pageNumbers).toBe(true);
    expect(doc.pages.length).toBe(2); // unchanged
  });

  test("no cover, no contents, landscape", () => {
    const preset = { ...presetFromTheme("minimal", "p"), orientation: "landscape" as const, toc: false };
    const out = applyPreset(samplePresetDoc(), preset, ctx);
    expect(out.pages.length).toBe(2);
    expect(out.pages.every((page) => page.orientation === "landscape")).toBe(true);
  });
});

describe("themes (PDF)", () => {
  test("every theme: page size, six margin boxes, a cover page with none", () => {
    for (const theme of THEME_IDS) {
      const css = themeCss(presetFromTheme(theme, "p"), ctx);
      expect(css).toContain("size: 210mm 297mm");
      for (const box of ["top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right"]) expect(css).toContain(`@${box}`);
      expect(css).toContain("@page cover");
    }
    expect(themeCss(presetFromTheme("corporate", "p"), ctx)).toContain("counter(pages)");
    expect(themeCss({ ...presetFromTheme("clean", "p"), paper: "Letter", orientation: "landscape" }, ctx)).toContain("size: 279.4mm 215.9mm");
  });

  test("the document: cover with logo, contents, levels, numbers, watermark, comments", () => {
    const preset = {
      ...presetFromTheme("academic", "p"),
      watermark: "DRAFT",
      includeComments: true,
      cover: { enabled: true, title: "", subtitle: "Sub", author: "Me", date: "", logo: "data:image/png;base64,AAAA" },
    };
    const doc = samplePresetDoc();
    doc.pages[1]!.level = 1;
    doc.pages[0]!.comments = [{ id: "c1", author: "Ann", text: "Check this", at: "2026-12-01T10:00:00Z" }];
    const html = presetHtml(doc, preset, { project: "Handbook" });
    expect(html).toContain(`class="noter-sheet noter-sheet--cover xp-cover"`);
    expect(html).toContain(`src="data:image/png;base64,AAAA"`);
    expect(html).toContain("xp-toc");
    expect(html).toContain("xp-lvl-0");
    expect(html).toContain("xp-lvl-1");
    expect(html).toContain(`<span class="xp-num">1</span>`);
    expect(html).toContain(`<span class="xp-num">1.1</span>`);
    expect(html).toContain("xp-watermark");
    expect(html).toContain("Check this");
    expect(html).not.toContain("noter-document"); // not embedded unless asked
    expect(presetHtml(doc, preset, { embedDoc: true })).toContain(`id="noter-document"`);
  });

  test("heading numbers follow the page tree and continue inside a page", () => {
    const a = newPage("A", [heading("One", 1), heading("Deeper", 2), heading("Two", 1)]);
    const b = newPage("B", [], "content", 1);
    const c = newPage("C", [paragraph("x")]);
    const numbers = headingNumbers([a, b, c]);
    expect(numbers.get(a.id)).toBe("1");
    expect(numbers.get(a.blocks[0]!.id)).toBe("1.1");
    expect(numbers.get(a.blocks[1]!.id)).toBe("1.1.1");
    expect(numbers.get(a.blocks[2]!.id)).toBe("1.2");
    expect(numbers.get(b.id)).toBe("1.3");
    expect(numbers.get(c.id)).toBe("2");
  });

  test("the preview draws header and footer text with sample page numbers", () => {
    const preset = presetFromTheme("corporate", "p");
    const html = previewHtml(preset, samplePresetDoc(), { scale: 0.5 });
    expect(html).toContain("zoom: 0.5");
    expect(html).toContain("Page 2 of 4");
    expect(html).toContain("xpv-sheet--cover");
  });
});
