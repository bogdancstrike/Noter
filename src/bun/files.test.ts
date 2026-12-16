import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, ROOT_DIR, normalizeSettings } from "./files";

/*
 * Only the fields named here are checked, so a new setting added to
 * AppSettings does not break these tests; the "unknown input" test
 * compares against DEFAULT_SETTINGS as a whole, so a new field must come
 * out as its default.
 */

describe("normalizeSettings", () => {
  test("nothing, or something that is no object, gives the defaults", () => {
    for (const raw of [undefined, null, {}, "dark", 42, []]) {
      expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  test("the defaults: System theme, Blank templates, 100% zoom, full width, drafts on, ~/Noter as vault", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.defaultTemplate).toBe("blank");
    expect(DEFAULT_SETTINGS.defaultPageTemplate).toBe("blank");
    expect(DEFAULT_SETTINGS.uiZoom).toBe(1);
    expect(DEFAULT_SETTINGS.pageWidth).toBe("full");
    expect(DEFAULT_SETTINGS.drafts).toBe(true);
    expect(DEFAULT_SETTINGS.hiddenTemplates).toEqual([]);
    expect(DEFAULT_SETTINGS.vaultFolder).toBe(ROOT_DIR);
  });

  test("valid values are kept", () => {
    const settings = normalizeSettings({
      theme: "dark",
      defaultTemplate: "adr",
      defaultPageTemplate: "meeting",
      uiZoom: 1.25,
      pageWidth: "paper",
      hiddenTemplates: ["hld", "lld"],
      drafts: false,
      vaultFolder: "/srv/notes",
    });
    expect(settings.theme).toBe("dark");
    expect(settings.defaultTemplate).toBe("adr");
    expect(settings.defaultPageTemplate).toBe("meeting");
    expect(settings.uiZoom).toBe(1.25);
    expect(settings.pageWidth).toBe("paper");
    expect(settings.hiddenTemplates).toEqual(["hld", "lld"]);
    expect(settings.drafts).toBe(false);
    expect(settings.vaultFolder).toBe("/srv/notes");
  });

  test("each theme preference is accepted; anything else falls back to System", () => {
    for (const theme of ["system", "light", "dark"]) expect(normalizeSettings({ theme }).theme).toBe(theme as never);
    expect(normalizeSettings({ theme: "solarized" }).theme).toBe("system");
    expect(normalizeSettings({ theme: 1 }).theme).toBe("system");
  });

  test("zoom is clamped to 70%..160% and rounded to a hundredth; non-numbers are 100%", () => {
    expect(normalizeSettings({ uiZoom: 5 }).uiZoom).toBe(1.6);
    expect(normalizeSettings({ uiZoom: 0.1 }).uiZoom).toBe(0.7);
    expect(normalizeSettings({ uiZoom: 1.234 }).uiZoom).toBe(1.23);
    expect(normalizeSettings({ uiZoom: "1.2" }).uiZoom).toBe(1);
    expect(normalizeSettings({ uiZoom: Number.NaN }).uiZoom).toBe(1);
    expect(normalizeSettings({ uiZoom: Number.POSITIVE_INFINITY }).uiZoom).toBe(1);
  });

  test("templates: empty or non-string ids fall back to Blank", () => {
    expect(normalizeSettings({ defaultTemplate: "" }).defaultTemplate).toBe("blank");
    expect(normalizeSettings({ defaultTemplate: 3 }).defaultTemplate).toBe("blank");
    expect(normalizeSettings({ defaultPageTemplate: null }).defaultPageTemplate).toBe("blank");
    expect(normalizeSettings({ defaultTemplate: "/home/me/Noter/templates/x.noter.html" }).defaultTemplate).toBe(
      "/home/me/Noter/templates/x.noter.html",
    );
  });

  test("hidden templates keep only strings, at most 200", () => {
    expect(normalizeSettings({ hiddenTemplates: ["a", 1, null, "b"] }).hiddenTemplates).toEqual(["a", "b"]);
    expect(normalizeSettings({ hiddenTemplates: "a" }).hiddenTemplates).toEqual([]);
    const many = Array.from({ length: 300 }, (_, i) => `t${i}`);
    expect(normalizeSettings({ hiddenTemplates: many }).hiddenTemplates).toHaveLength(200);
  });

  test("page width is paper only when it says so; drafts are off only when false", () => {
    expect(normalizeSettings({ pageWidth: "wide" }).pageWidth).toBe("full");
    expect(normalizeSettings({ drafts: "no" }).drafts).toBe(true);
    expect(normalizeSettings({ drafts: 0 }).drafts).toBe(true);
    expect(normalizeSettings({ drafts: false }).drafts).toBe(false);
  });

  test("the vault folder must be an absolute path; it is trimmed", () => {
    expect(normalizeSettings({ vaultFolder: "  /srv/notes  " }).vaultFolder).toBe("/srv/notes");
    expect(normalizeSettings({ vaultFolder: "notes" }).vaultFolder).toBe(ROOT_DIR);
    expect(normalizeSettings({ vaultFolder: "" }).vaultFolder).toBe(ROOT_DIR);
    expect(normalizeSettings({ vaultFolder: 7 }).vaultFolder).toBe(ROOT_DIR);
  });

  test("normalising twice changes nothing", () => {
    const once = normalizeSettings({ theme: "light", uiZoom: 9, hiddenTemplates: ["x", 2], vaultFolder: "rel" });
    expect(normalizeSettings(once)).toEqual(once);
  });
});
