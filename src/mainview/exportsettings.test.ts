import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, key, settle, type, until } from "../../test/app";
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, LOGO_MAX_CHARS, THEME_DEFAULTS } from "../shared/exportpresets";
import { runCommand } from "./commands";
import {
  currentPresets,
  defaultPresetId,
  ensureExportStyle,
  initialPresetId,
  managePresets,
  presetPicker,
  rememberPreset,
} from "./exportsettings";
import { changeSettings, settings } from "./settings";
import { closeSettings, openSettings, settingsOpen } from "./settingsview";

beforeAll(boot);

// happy-dom does not load iframes; the preview's srcdoc is what is checked.
const consoleError = console.error;
console.error = (...args: unknown[]) => {
  if (String(args[0]).includes("Iframe page loading is disabled")) return;
  consoleError(...args);
};

afterEach(async () => {
  closeSettings();
  for (const el of $$("#modal-root .backdrop")) el.remove();
  backend.reset();
  await settle();
});

const page = () => document.getElementById("settings-page")!;
const toasts = () => $("#toasts").textContent ?? "";
const listNames = () => $$(".xp-list__name", page()).map((el) => el.textContent);
const selectedName = () => $(".xp-list__item.is-on .xp-list__name", page()).textContent;
/** The control of an .xp-field by its label. */
function field<T extends HTMLElement = HTMLInputElement>(label: string): T {
  const wrap = $$(".xp-field", page()).find((el) => el.querySelector("label")?.textContent === label);
  if (!wrap) throw new Error(`no field ${label}`);
  return wrap.querySelector("input, select")! as unknown as T;
}
async function openExport(): Promise<void> {
  openSettings("Export");
  await until(() => document.querySelector("#settings-page .xp-list__item"));
}

describe("shared helpers", () => {
  test("the presets and the default come from the settings; the last used one is selected first", () => {
    expect(currentPresets().map((p) => p.id)).toEqual(BUILTIN_PRESETS.map((p) => p.id));
    expect(defaultPresetId()).toBe(DEFAULT_PRESET_ID);
    localStorage.removeItem("noter.export.lastPreset");
    expect(initialPresetId()).toBe(DEFAULT_PRESET_ID);
    rememberPreset("builtin-academic");
    expect(initialPresetId()).toBe("builtin-academic");
    rememberPreset("no-such-preset");
    expect(initialPresetId()).toBe(DEFAULT_PRESET_ID);
  });

  test("without storage, the default is used and remembering is skipped", () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("no storage");
      },
    });
    try {
      expect(() => rememberPreset("builtin-minimal")).not.toThrow();
      expect(initialPresetId()).toBe(DEFAULT_PRESET_ID);
    } finally {
      Object.defineProperty(globalThis, "localStorage", real);
    }
  });

  test("the Preset picker lists every preset with its theme, marks the default, and reports a change", () => {
    rememberPreset("builtin-technical");
    const chosen: string[] = [];
    let closed = 0;
    const picker = presetPicker((preset) => chosen.push(preset.id), () => closed++);
    document.body.appendChild(picker.element);
    const select = picker.element.querySelector("select")!;
    expect(select.value).toBe("builtin-technical");
    const labels = [...select.options].map((o) => o.textContent);
    expect(labels.find((l) => l!.includes("(default)"))).toContain(THEME_DEFAULTS.clean.name);
    expect(picker.preset().id).toBe("builtin-technical");
    type(select, "builtin-minimal");
    expect(chosen).toEqual(["builtin-minimal"]);
    picker.element.remove();
  });

  test("Manage presets… closes the dialog and opens Settings › Export at that preset", async () => {
    let closed = 0;
    const picker = presetPicker(() => {}, () => closed++);
    document.body.appendChild(picker.element);
    type(picker.element.querySelector("select")!, "builtin-academic");
    click(byText("Manage presets…", "button", picker.element));
    expect(closed).toBe(1);
    await until(() => settingsOpen() && document.querySelector("#settings-page .xp-list__item.is-on"));
    expect(selectedName()).toBe(BUILTIN_PRESETS.find((p) => p.id === "builtin-academic")!.name);
    picker.element.remove();
    // Without a close callback, too.
    closeSettings();
    const bare = presetPicker(() => {});
    document.body.appendChild(bare.element);
    click(byText("Manage presets…", "button", bare.element));
    await until(() => settingsOpen());
    bare.element.remove();
  });

  test("the shared styles are added once", () => {
    ensureExportStyle();
    ensureExportStyle();
    expect(document.querySelectorAll("#export-settings-style").length).toBe(1);
  });
});

describe("Settings › Export", () => {
  test("the list shows every preset with its theme; the default is marked; a click selects", async () => {
    managePresets("builtin-clean");
    await until(() => document.querySelector("#settings-page .xp-list__item"));
    expect(listNames()).toEqual(BUILTIN_PRESETS.map((p) => p.name));
    const def = $$(".xp-list__item", page()).find((el) => el.querySelector(".chip:not(.chip--quiet)")?.textContent === "default")!;
    expect(def.querySelector(".xp-list__name")!.textContent).toBe(BUILTIN_PRESETS[0]!.name);
    expect(page().querySelector("iframe.xp-preview__frame")!.getAttribute("srcdoc")).toBeTruthy();
    click($$(".xp-list__item", page())[2]!);
    expect(selectedName()).toBe(BUILTIN_PRESETS[2]!.name);
    expect(byText("Editing", ".set__sub", page()).textContent).toBe(`Editing “${BUILTIN_PRESETS[2]!.name}”`);
  });

  test("arrow keys walk the list and wrap", async () => {
    managePresets("builtin-clean");
    await until(() => document.querySelector("#settings-page .xp-list__item.is-on"));
    key("ArrowDown", {}, $(".xp-list__item.is-on", page()));
    expect(selectedName()).toBe(BUILTIN_PRESETS[1]!.name);
    key("ArrowUp", {}, $(".xp-list__item.is-on", page()));
    key("ArrowUp", {}, $(".xp-list__item.is-on", page()));
    expect(selectedName()).toBe(BUILTIN_PRESETS[BUILTIN_PRESETS.length - 1]!.name);
    expect(key("Enter", {}, $(".xp-list__item.is-on", page()))).toBe(true);
    await settle();
    expect(document.activeElement).toBe($(".xp-list__item.is-on", page()));
  });

  test("a new preset from a theme, Duplicate, Rename, Set as default", async () => {
    managePresets("builtin-clean");
    await until(() => document.querySelector("#settings-page .xp-list__item"));
    const menu = $("select.xp-new", page()) as HTMLSelectElement;
    type(menu, ""); // the prompt itself: nothing
    expect(listNames().length).toBe(BUILTIN_PRESETS.length);
    type(menu, "academic");
    const mine = `My ${THEME_DEFAULTS.academic.name}`;
    await until(() => listNames().includes(mine));
    expect(selectedName()).toBe(mine);
    await until(() => settings().exportPresets.some((p) => p.name === mine && p.theme === "academic"));

    click(byText("Duplicate", "button", page()));
    await until(() => listNames().includes(`${mine} copy`));
    expect(selectedName()).toBe(`${mine} copy`);

    click(byText("Rename", "button", page()));
    const name = field("Name");
    expect(document.activeElement).toBe(name);
    type(name, "   "); // blank: ignored
    expect(selectedName()).toBe(`${mine} copy`);
    type(name, "  Board pack  ");
    expect(selectedName()).toBe("Board pack");
    await until(() => settings().exportPresets.some((p) => p.name === "Board pack"));

    const setDefault = byText("Set as default", "button", page()) as HTMLButtonElement;
    expect(setDefault.disabled).toBe(false);
    click(setDefault);
    await until(() => settings().defaultPreset !== DEFAULT_PRESET_ID && (byText("Set as default", "button", page()) as HTMLButtonElement).disabled);
    expect($(".xp-list__item.is-on .chip:not(.chip--quiet)", page()).textContent).toBe("default");
  });

  test("Delete asks first; deleting the default moves the default to the first preset", async () => {
    await openExport();
    const target = selectedName();
    expect(settings().defaultPreset).not.toBe(DEFAULT_PRESET_ID); // set by the last test
    click(byText("Delete…", "button", page()));
    const dialog = $("#modal-root .modal");
    expect(dialog.textContent).toContain(`Delete the preset “${target}”?`);
    click(byText("Cancel", "button", dialog));
    expect(listNames()).toContain(target);

    click(byText("Delete…", "button", page()));
    click(byText("Delete", "button.btn--danger", $("#modal-root")));
    await until(() => !listNames().includes(target));
    expect(settings().defaultPreset).toBe(settings().exportPresets[0]!.id);
    expect(selectedName()).toBe(settings().exportPresets[0]!.name);

    // Deleting a preset that is not the default keeps the default.
    const def = settings().defaultPreset;
    click($$(".xp-list__item", page()).find((el) => el.textContent!.includes(`My ${THEME_DEFAULTS.academic.name}`))!);
    click(byText("Delete…", "button", page()));
    click(byText("Delete", "button.btn--danger", $("#modal-root")));
    await until(() => !listNames().includes(`My ${THEME_DEFAULTS.academic.name}`));
    expect(settings().defaultPreset).toBe(def);
  });

  test("the last preset cannot be deleted", async () => {
    const one = [BUILTIN_PRESETS[0]!];
    await changeSettings({ exportPresets: one, defaultPreset: one[0]!.id });
    await openExport();
    const del = byText("Delete…", "button", page()) as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    expect(del.title).toBe("There must be at least one preset");
    await changeSettings({ exportPresets: BUILTIN_PRESETS, defaultPreset: DEFAULT_PRESET_ID });
  });

  test("the editor's fields change the preset, the preview follows and the change is saved", async () => {
    managePresets("builtin-minimal");
    await until(() => document.querySelector("#settings-page .xp-list__item.is-on"));
    const frame = $("iframe.xp-preview__frame", page()) as HTMLIFrameElement;
    const before = frame.getAttribute("srcdoc");

    type(field<HTMLSelectElement>("Format"), "docx");
    type(field<HTMLSelectElement>("Heading font"), "mono");
    type(field<HTMLSelectElement>("Body font"), "slab");
    type(field("Text size"), "12");
    type(field("Text size"), "99"); // out of range: ignored
    type(field("Text size"), "abc"); // not a number: ignored
    type(field<HTMLSelectElement>("Paper"), "Letter");
    type(field<HTMLSelectElement>("Orientation"), "landscape");
    type(field("Top"), "30");
    type(field<HTMLSelectElement>("Page breaks"), "h1");
    const cover = field("A cover page");
    cover.checked = !cover.checked;
    cover.dispatchEvent(new Event("change"));
    type(field("Title"), "Annual report");
    type(field("Subtitle"), "2026");
    type(field("Author"), "Platform team");
    type(field("Date"), "December");
    type($('input[aria-label="Header, left"]', page()) as HTMLInputElement, "{title}");
    type($('input[aria-label="Footer, right"]', page()) as HTMLInputElement, "{page} / {pages}");
    const toc = field("A contents page after the cover");
    toc.checked = true;
    toc.dispatchEvent(new Event("change"));
    const numbered = field("Numbered headings (1, 1.1, 1.1.1)");
    numbered.checked = true;
    numbered.dispatchEvent(new Event("change"));
    const comments = field("Print page comments under each page");
    comments.checked = true;
    comments.dispatchEvent(new Event("change"));
    type(field("Watermark"), "CONFIDENTIAL DRAFT — DO NOT DISTRIBUTE OUTSIDE THE TEAM");
    const accent = field("Accent colour");
    accent.value = "#112233";
    accent.dispatchEvent(new Event("input"));
    accent.dispatchEvent(new Event("change"));
    expect(($(".xp-list__item.is-on .xp-list__swatch", page()) as HTMLElement).style.background).toBeTruthy();

    await until(() => frame.getAttribute("srcdoc") !== before, 1000, "the preview redrawn");
    const saved = await until(() => {
      const preset = settings().exportPresets.find((p) => p.id === "builtin-minimal")!;
      return preset.cover.title === "Annual report" && preset.watermark ? preset : null;
    });
    expect(saved.format).toBe("docx");
    expect(saved.fonts).toMatchObject({ heading: "mono", body: "slab", size: 12 });
    expect(saved.paper).toBe("Letter");
    expect(saved.orientation).toBe("landscape");
    expect(saved.margins.top).toBe(30);
    expect(saved.pageBreakBefore).toBe("h1");
    expect(saved.cover).toMatchObject({ subtitle: "2026", author: "Platform team", date: "December" });
    expect(saved.header.left).toBe("{title}");
    expect(saved.footer.right).toBe("{page} / {pages}");
    expect(saved.toc).toBe(true);
    expect(saved.numberedHeadings).toBe(true);
    expect(saved.includeComments).toBe(true);
    expect(saved.watermark.length).toBeLessThanOrEqual(40);
    expect(saved.accent).toBe("#112233");
  });

  test("changing the theme changes its description; the theme's look can be taken over", async () => {
    managePresets("builtin-minimal");
    await until(() => document.querySelector("#settings-page .xp-list__item.is-on"));
    type(field<HTMLSelectElement>("Theme"), "corporate");
    expect(page().textContent).toContain(THEME_DEFAULTS.corporate.description);
    expect($(".xp-list__item.is-on .chip--quiet", page()).textContent).toBe(THEME_DEFAULTS.corporate.name);
    click(byText("Use the theme's fonts, colour and header", "button", page()));
    await until(() => {
      const preset = settings().exportPresets.find((p) => p.id === "builtin-minimal")!;
      return preset.theme === "corporate" && preset.accent === THEME_DEFAULTS.corporate.accent;
    });
    const preset = settings().exportPresets.find((p) => p.id === "builtin-minimal")!;
    expect(preset.fonts).toMatchObject(THEME_DEFAULTS.corporate.fonts);
    expect(preset.header).toEqual(THEME_DEFAULTS.corporate.header);
  });

  test("the cover logo: cancelled, refused, too big, added, removed", async () => {
    await openExport();
    const logoButton = () => $(".xp-logo button", page());
    expect(logoButton().textContent).toBe("Add a logo…");

    backend.on("pickImage", () => ({ cancelled: true, src: "", message: "" }));
    click(logoButton());
    await settle();
    expect(page().querySelector(".xp-logo__img")).toBeNull();

    backend.on("pickImage", () => ({ cancelled: true, src: "", message: "Not a picture" }));
    click(logoButton());
    await until(() => toasts().includes("Not a picture"));

    backend.on("pickImage", () => ({ cancelled: false, src: `data:image/png;base64,${"A".repeat(LOGO_MAX_CHARS + 1)}` }));
    click(logoButton());
    await until(() => toasts().includes("too big for a logo"));

    const src = "data:image/png;base64,iVBORw0KGgo=";
    backend.on("pickImage", () => ({ cancelled: false, src }));
    click(logoButton());
    await until(() => page().querySelector(".xp-logo__img"));
    expect(page().querySelector(".xp-logo__img")!.getAttribute("src")).toBe(src);
    expect(logoButton().textContent).toBe("Change logo…");
    await until(() => (settings().exportPresets.find((p) => p.cover.logo === src) ? true : null));

    click(byText("Remove", "button", $(".xp-logo", page())));
    expect(page().querySelector(".xp-logo__img")).toBeNull();
    await until(() => (settings().exportPresets.every((p) => p.cover.logo !== src) ? true : null));
  });

  test("Export a sample PDF renders the sample through the export RPC", async () => {
    await openExport();
    backend.on("exportFile", () => ({ cancelled: false, message: "Saved Sample.pdf" }));
    click(byText("Export a sample PDF…", "button", page()));
    await until(() => toasts().includes("Saved Sample.pdf"));
    const call = backend.callsTo("exportFile")[0];
    expect(call.format).toBe("pdf");
    expect(call.filename).toBe(`Sample - ${selectedName()}`);
    expect(call.preset.name).toBe(selectedName());

    backend.on("exportFile", () => ({ cancelled: true, message: "" }));
    click(byText("Export a sample PDF…", "button", page()));
    await until(() => toasts().includes("Export cancelled"));
  });

  test("the preview is drawn dark in the dark theme", async () => {
    document.documentElement.dataset.theme = "dark";
    try {
      await openExport();
      expect($("iframe.xp-preview__frame", page()).getAttribute("srcdoc")).toBeTruthy();
    } finally {
      delete document.documentElement.dataset.theme;
    }
  });

  test("Export presets is a command", async () => {
    runCommand("settings.export");
    await until(() => settingsOpen() && document.querySelector("#settings-page .xp-list"));
    expect($(".set__tab.is-on", page()).textContent).toContain("Export");
  });
});

describe("an edit just made", () => {
  const presetOf = (id: string) => settings().exportPresets.find((entry) => entry.id === id)!;

  test("the theme's look taken over it is what is shown, and stays with the next edit", async () => {
    await openExport();
    const id = currentPresets().find((entry) => entry.name === selectedName())!.id;
    const themed = THEME_DEFAULTS[findPresetTheme(id)].accent;
    type(field("Accent colour"), "#ff0000");
    await until(() => presetOf(id).accent === "#ff0000", 2000, "saved");
    click(byText("Use the theme's fonts, colour and header", "button", page()));
    expect(field("Accent colour").value).toBe(themed);
    type(field("Text size"), "13");
    expect(presetOf(id).accent).toBe(themed);
    await until(() => presetOf(id).fonts.size === 13, 2000, "saved");
    expect(presetOf(id).accent).toBe(themed);
  });

  test("another preset chosen at once keeps it", async () => {
    await openExport();
    const id = $$(".xp-list__item", page()).findIndex((el) => el.classList.contains("is-on"));
    const edited = currentPresets()[id]!.id;
    type(field("Text size"), "14");
    click($$(".xp-list__item", page())[id ? 0 : 1]!);
    type(field("Text size"), "9");
    await until(() => presetOf(currentPresets()[id ? 0 : 1]!.id).fonts.size === 9, 2000, "saved");
    expect(presetOf(edited).fonts.size).toBe(14);
  });
});

function findPresetTheme(id: string): keyof typeof THEME_DEFAULTS {
  return currentPresets().find((entry) => entry.id === id)!.theme;
}
