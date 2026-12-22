import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, $$, backend, boot, byText, click, findByText, key, settle, type, until } from "../../test/app";
import { runCommand } from "./commands";
import { closeDocs, docsOpen } from "./docsview";
import { installedPlugins } from "./plugins/host";
import { BUILTIN_PLUGINS } from "../plugins";
import { allCommands } from "./commands";
import { changeSettings, settings } from "./settings";
import { closeSettings, openSettings, settingsOpen } from "./settingsview";
import { state, tabs } from "./state";
import { DEFAULT_LOOK } from "../shared/personalize";

beforeAll(boot);

afterEach(async () => {
  closeSettings();
  for (const el of $$("#modal-root .backdrop")) el.remove();
  backend.reset();
  await settle();
});

const page = () => document.getElementById("settings-page");
const tab = (name: string) => $$(".set__tab", page()!).find((el) => el.textContent?.trim() === name)!;
const toasts = () => $("#toasts").textContent ?? "";
/** The control of a row by its label text. */
function control<T extends HTMLElement = HTMLElement>(label: string): T {
  const row = $$(".set__row", page()!).find((el) => el.querySelector("label")?.textContent === label);
  if (!row) throw new Error(`no row ${label}`);
  return row.querySelector(".set__control")!.firstElementChild as T;
}
function updates(): Record<string, unknown>[] {
  return backend.callsTo("updateSettings");
}

describe("the Settings page", () => {
  test("the settings command opens it at General, as a page with a section list; Close and Escape go back", async () => {
    runCommand("settings.general");
    expect(settingsOpen()).toBe(true);
    expect(document.body.classList.contains("settings-open")).toBe(true);
    expect($$(".set__tab", page()!).map((el) => el.textContent?.trim())).toEqual([
      "General", "Appearance", "Personalization", "Templates", "Files", "Export", "Plugins", "Keyboard",
      // Under "Plugin settings": the sections built-in plugins add (registerSettings), by name.
      "Date format", "JSON", "Linter", "Statistics", "Writing goal",
    ]);
    expect($(".set__navhead", page()!).textContent).toBe("Plugin settings");
    expect(tab("General").getAttribute("aria-selected")).toBe("true");
    expect($(".set__title", page()!).textContent).toBe("General");

    click($(".view__close", page()!));
    expect(settingsOpen()).toBe(false);
    expect(document.body.classList.contains("settings-open")).toBe(false);

    runCommand("settings");
    expect(settingsOpen()).toBe(true);
    // A key other than Escape does nothing.
    key("a", {}, document.body);
    expect(settingsOpen()).toBe(true);
    key("Escape", {}, document.body);
    expect(settingsOpen()).toBe(false);
    // Closing twice is harmless.
    closeSettings();
  });

  test("Escape answers a dialog on top first", async () => {
    openSettings("Templates");
    await until(() => findByText("New page template", "button", page()!));
    click(byText("New page template", "button", page()!));
    expect($("#modal-root .backdrop")).toBeTruthy();
    const nav = $(".set__nav", page()!);
    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(settingsOpen()).toBe(true);
  });

  test("clicking a section shows it; arrow keys walk the sections and wrap", () => {
    openSettings("General");
    click(tab("Appearance"));
    expect($(".set__title", page()!).textContent).toBe("Appearance");
    const nav = $(".set__nav", page()!);
    key("ArrowDown", {}, nav);
    expect($(".set__title", page()!).textContent).toBe("Personalization");
    key("ArrowUp", {}, nav);
    key("ArrowUp", {}, nav);
    expect($(".set__title", page()!).textContent).toBe("General");
    // Up from the first wraps to the last: the plugins' sections come after Noter's own.
    key("ArrowUp", {}, nav);
    expect(tab("Writing goal").getAttribute("aria-selected")).toBe("true");
    key("ArrowDown", {}, nav);
    expect(tab("General").getAttribute("aria-selected")).toBe("true");
    // Other keys are left alone.
    expect(key("x", {}, nav)).toBe(true);
    // Reopening with no section goes back to the last one.
    closeSettings();
    openSettings();
    expect(tab("General").getAttribute("aria-selected")).toBe("true");
  });

  test("the Docs button opens the section's documentation and closes Settings", async () => {
    openSettings("Appearance");
    click($(".set__docs", page()!));
    await settle();
    expect(docsOpen()).toBe(true);
    expect(settingsOpen()).toBe(false);
    expect(document.getElementById("doc-settings-appearance")).toBeTruthy();
    closeDocs();
    expect(docsOpen()).toBe(false);
  });
});

describe("General", () => {
  test("switches save at once", async () => {
    openSettings("General");
    const drafts = control<HTMLInputElement>("Keep unsaved work as drafts");
    expect(drafts.checked).toBe(settings().drafts);
    drafts.checked = !drafts.checked;
    drafts.dispatchEvent(new Event("change"));
    await settle();
    expect(updates()).toContainEqual({ drafts: drafts.checked });
    expect(settings().drafts).toBe(drafts.checked);

    const reopen = control<HTMLInputElement>("Reopen last session's tabs");
    reopen.checked = false;
    reopen.dispatchEvent(new Event("change"));
    const comments = control<HTMLInputElement>("Include comments when printing");
    comments.checked = true;
    comments.dispatchEvent(new Event("change"));
    await settle();
    expect(updates()).toContainEqual({ reopenSession: false });
    expect(updates()).toContainEqual({ printComments: true });
    expect(settings().printComments).toBe(true);
  });

  test("Restore the defaults puts the section's switches back, leaves the name alone, and is off when nothing differs", async () => {
    await changeSettings({ drafts: false, reopenSession: false, printComments: true, authorName: "Grace" });
    openSettings("General");
    const restore = ($(".set__restore", page()!) as HTMLButtonElement);
    expect(restore.disabled).toBe(false);
    click(restore);
    await until(() => settings().drafts && settings().reopenSession && !settings().printComments);
    expect(settings().authorName).toBe("Grace");
    // Repainted: the switches show the defaults, and there is nothing left to restore.
    await until(() => control<HTMLInputElement>("Keep unsaved work as drafts").checked && ($(".set__restore", page()!) as HTMLButtonElement).disabled);
  });

  test("the author name is saved trimmed, and never left empty", async () => {
    openSettings("General");
    const name = control<HTMLInputElement>("Your name");
    type(name, "  Ada Lovelace  ");
    await settle();
    expect(settings().authorName).toBe("Ada Lovelace");
    type(name, "   ");
    await settle();
    expect(name.value).toBe("Ada Lovelace");
    expect(updates().filter((u) => "authorName" in u)).toEqual([{ authorName: "Ada Lovelace" }]);
  });
});

describe("Appearance", () => {
  test("theme, interface size, page width and page colour", async () => {
    openSettings("Appearance");
    type(control<HTMLSelectElement>("Theme"), "dark");
    await settle();
    expect(settings().theme).toBe("dark");

    const zoom = page()!.querySelector<HTMLInputElement>('input[type="range"][aria-label="Interface size"]')!;
    zoom.value = "120";
    zoom.dispatchEvent(new Event("input"));
    expect(zoom.parentElement!.querySelector(".set__value")!.textContent).toBe("120%");
    zoom.dispatchEvent(new Event("change"));
    await settle();
    expect(settings().uiZoom).toBe(1.2);

    type(control<HTMLSelectElement>("Page width"), "paper");
    await settle();
    const card = (theme: string, id: string) => page()!.querySelector<HTMLButtonElement>(`[aria-label="Page colour, ${theme} theme"] [data-page="${id}"]`)!;
    expect(card("dark", "mariana").getAttribute("aria-checked")).toBe("true");
    card("dark", "monokai").click();
    await until(() => card("dark", "monokai").getAttribute("aria-checked") === "true");
    card("light", "sepia").click();
    await until(() => settings().look.pageLight === "sepia");
    // Any colour of one's own.
    const own = page()!.querySelector<HTMLInputElement>('[aria-label="Pick any page colour for the light theme"]')!;
    own.value = "#ffeedd";
    own.dispatchEvent(new Event("change"));
    await until(() => settings().look.pageLight === "#ffeedd");
    expect(settings().pageWidth).toBe("paper");
    expect(settings().look.pageDark).toBe("monokai");

    // Restore the defaults: theme, size, width and page colour, the look's other parts kept.
    await changeSettings({ look: { ...settings().look, accent: "#e03131" } });
    click($(".set__restore", page()!));
    await until(() => settings().theme === "system" && settings().uiZoom === 1 && settings().pageWidth === "full" && settings().look.pageDark === "mariana" && settings().look.pageLight === "white");
    expect(settings().look.accent).toBe("#e03131");
    await until(() => ($(".set__restore", page()!) as HTMLButtonElement).disabled);
    await changeSettings({ look: { ...DEFAULT_LOOK } });
  });
});

describe("Personalization", () => {
  test("accent, scheme, highlight, fonts, sizes and shape change the look, and Reset brings the default back", async () => {
    openSettings("Personalization");
    expect($(".lookprev", page()!)).toBeTruthy();
    const reset = () => byText("Reset to the default look", "button", page()!) as HTMLButtonElement;
    await settle();
    expect(reset().disabled).toBe(JSON.stringify(settings().look) === JSON.stringify(DEFAULT_LOOK));

    // An accent preset.
    const accentGroup = control("Accent colour");
    const preset = accentGroup.querySelectorAll<HTMLElement>(".swatch")[1]!;
    click(preset);
    await settle();
    expect(settings().look.accent).not.toBe("");
    const chosen = settings().look.accent;
    // Repainted: that swatch is checked now.
    expect(control("Accent colour").querySelector('[aria-checked="true"]')!.getAttribute("aria-label")).toBe(preset.getAttribute("aria-label"));

    // A custom accent: the picker shows as on.
    const pick = control("Accent colour").querySelector<HTMLInputElement>(".swatch__pick")!;
    pick.value = "#AB1234";
    pick.dispatchEvent(new Event("change"));
    await settle();
    expect(settings().look.accent).toBe("#ab1234");
    expect(control("Accent colour").querySelector(".swatch__pick")!.classList.contains("is-on")).toBe(true);
    expect(chosen).not.toBe("#ab1234");

    // The scheme's own accent ("none").
    click(control("Accent colour").querySelector<HTMLElement>(".swatch--none")!);
    await settle();
    expect(settings().look.accent).toBe("");

    // A colour scheme card.
    const cards = $$(".scheme", page()!);
    expect(cards.length).toBeGreaterThan(1);
    const second = cards[1]!;
    const schemeName = second.querySelector(".scheme__name")!.textContent;
    click(second);
    await settle();
    expect($$(".scheme", page()!).find((el) => el.getAttribute("aria-checked") === "true")!.querySelector(".scheme__name")!.textContent).toBe(schemeName);

    // Highlight.
    click(control("Highlight colour").querySelectorAll<HTMLElement>(".swatch")[1]!);
    await settle();
    expect(settings().look.highlight).not.toBe("");

    // Fonts.
    const ui = control<HTMLSelectElement>("Interface font");
    const other = [...ui.options].map((o) => o.value).find((v) => v !== ui.value)!;
    type(ui, other);
    await settle();
    expect(settings().look.uiFont as string).toBe(other);
    const pageFont = control<HTMLSelectElement>("Page font");
    type(pageFont, other);
    await settle();
    expect(settings().look.pageFont as string).toBe(other);

    // Sliders show the value while dragging, save when let go.
    const size = page()!.querySelector<HTMLInputElement>('input[aria-label="Page text size"]')!;
    size.value = "18";
    size.dispatchEvent(new Event("input"));
    expect(size.parentElement!.querySelector(".set__value")!.textContent).toBe("18px");
    size.dispatchEvent(new Event("change"));
    const line = page()!.querySelector<HTMLInputElement>('input[aria-label="Line height"]')!;
    line.value = "1.8";
    line.dispatchEvent(new Event("input"));
    expect(line.parentElement!.querySelector(".set__value")!.textContent).toBe("1.80");
    line.dispatchEvent(new Event("change"));
    await settle();
    expect(settings().look.pageSize).toBe(18);
    expect(settings().look.lineHeight).toBe(1.8);

    // Shape.
    click(byText("Sharp", ".seg__btn", page()!));
    await settle();
    click(byText("Spacious", ".seg__btn", page()!));
    await settle();
    expect(settings().look.corners).toBe("sharp");
    expect(settings().look.density).toBe("spacious");
    expect(byText("Sharp", ".seg__btn", page()!).getAttribute("aria-checked")).toBe("true");

    expect(reset().disabled).toBe(false);
    click(reset());
    await settle();
    expect(settings().look).toEqual({ ...DEFAULT_LOOK });
    expect(reset().disabled).toBe(true);
  });
});

describe("Templates", () => {
  test("the default template selects list the built-ins, and save", async () => {
    openSettings("Templates");
    await until(() => page()!.querySelector(".set__title"));
    const notes = control<HTMLSelectElement>("New notes start from");
    const pages = control<HTMLSelectElement>("New pages start from");
    expect([...notes.options].some((o) => o.value === "blank")).toBe(true);
    const other = [...notes.options].map((o) => o.value).find((v) => v !== "blank")!;
    type(notes, other);
    type(pages, other);
    await settle();
    expect(settings().defaultTemplate).toBe(other);
    expect(settings().defaultPageTemplate).toBe(other);
    type(notes, "blank");
    type(pages, "blank");
    await settle();
    expect(settings().defaultTemplate).toBe("blank");
    expect($(".set__empty", page()!).textContent).toContain("None yet");
  });

  test("Customise a built-in: an editable copy opens in a tab; then Edit and Reset", async () => {
    openSettings("Templates");
    const customise = await until(() => $$(".set__item button", page()!).find((b) => b.textContent === "Customise"));
    const item = customise.closest(".set__item")!;
    const name = item.querySelector(".set__item-name")!.textContent!;
    const before = tabs.list().length;
    click(customise);
    await until(() => !settingsOpen() && toasts().includes(`Editing the template “${name}”`));
    expect(backend.callsTo("saveTemplate")[0].overrides).toBeTruthy();
    expect(tabs.list().length).toBe(before + 1);
    expect(state.path).toContain("templates");

    // The copy shows as customised, with Edit and Reset.
    openSettings("Templates");
    const chip = await until(() => $$(".set__item .chip", page()!).find((el) => el.textContent === "customised"));
    const row = chip.closest(".set__item")!;
    expect(row.querySelector(".set__item-name")!.textContent).toContain(name);
    click(byText("Edit", "button", row));
    await until(() => !settingsOpen());

    openSettings("Templates");
    const again = await until(() => $$(".set__item .chip", page()!).find((el) => el.textContent === "customised"));
    click(byText("Reset", "button", again.closest(".set__item")!));
    await until(() => backend.callsTo("deleteTemplate").length === 1 && !$$(".set__item .chip", page()!).some((el) => el.textContent === "customised"));
    expect(toasts()).toContain(`${name} is back to the built-in`);
  });

  test("a default template that no longer exists shows the first choice, which is what it falls back to", async () => {
    await changeSettings({ defaultTemplate: "/gone/My template.noter.html" });
    openSettings("Templates");
    await until(() => page()!.querySelector(".set__title"));
    const notes = control<HTMLSelectElement>("New notes start from");
    expect(notes.value).toBe(notes.options[0]!.value);
    await changeSettings({ defaultTemplate: "blank" });
  });

  test("Restore the defaults: both selects back to blank and every built-in shown again", async () => {
    openSettings("Templates");
    await until(() => page()!.querySelector(".set__restore"));
    expect(($(".set__restore", page()!) as HTMLButtonElement).disabled).toBe(true);
    await changeSettings({ defaultTemplate: "meeting", defaultPageTemplate: "meeting", hiddenTemplates: ["meeting", "adr"] });
    openSettings("Templates");
    const restore = await until(() => page()!.querySelector<HTMLButtonElement>(".set__restore:not([disabled])"));
    click(restore);
    await until(() => settings().defaultTemplate === "blank" && settings().defaultPageTemplate === "blank" && settings().hiddenTemplates.length === 0);
  });

  test("a failed save says why", async () => {
    backend.on("saveTemplate", () => ({ path: "", message: "Disk full" }));
    openSettings("Templates");
    const customise = await until(() => $$(".set__item button", page()!).find((b) => b.textContent === "Customise"));
    click(customise);
    await until(() => toasts().includes("Disk full"));
    expect(settingsOpen()).toBe(true);
    backend.on("saveTemplate", () => ({ path: "", message: "" }));
    click(customise);
    await until(() => toasts().includes("The template could not be saved"));
  });

  test("hiding a built-in from the gallery, and showing it again", async () => {
    openSettings("Templates");
    const box = await until(() => page()!.querySelector<HTMLInputElement>(".set__item input.switch"));
    const label = box.getAttribute("aria-label")!;
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await until(() => settings().hiddenTemplates.length === 1);
    await until(() => page()!.querySelector(`.set__item input[aria-label="${label}"]`)?.closest(".set__item")!.classList.contains("is-off"));
    const fresh = page()!.querySelector<HTMLInputElement>(`.set__item input[aria-label="${label}"]`)!;
    fresh.checked = true;
    fresh.dispatchEvent(new Event("change"));
    await until(() => settings().hiddenTemplates.length === 0);
  });

  test("a new page template: a name is required; Enter creates it and opens it; then Edit and Delete it", async () => {
    openSettings("Templates");
    click(await until(() => findByText("New page template", "button", page()!)));
    const input = $('#modal-root input[aria-label="Name"]') as HTMLInputElement;
    click(byText("Create and edit", "button", $("#modal-root")));
    expect($("#modal-root .backdrop")).toBeTruthy();
    expect(backend.callsTo("saveTemplate").length).toBe(0);
    input.value = "Service overview";
    key("a", {}, input); // not Enter: nothing
    expect(backend.callsTo("saveTemplate").length).toBe(0);
    // Enter is spent on the dialog: it must not press the New page template button the focus goes back to.
    expect(key("Enter", {}, input)).toBe(false);
    await until(() => !settingsOpen() && toasts().includes("Editing the template “Service overview”"));
    const saved = backend.callsTo("saveTemplate")[0];
    expect(saved.name).toBe("Service overview");
    expect(saved.overrides).toBeUndefined();
    expect(saved.doc.pages[0].title).toBe("Service overview");

    openSettings("Templates");
    const row = await until(() => $$(".set__item", page()!).find((el) => el.querySelector(".set__item-name")?.textContent === "Service overview"));
    expect(row.querySelector(".set__item-desc")!.textContent).toMatch(/^1 page · /);
    click(byText("Edit", "button", row));
    await until(() => !settingsOpen());

    openSettings("Templates");
    const again = await until(() => $$(".set__item", page()!).find((el) => el.querySelector(".set__item-name")?.textContent === "Service overview"));
    click(byText("Delete", "button", again));
    await until(() => backend.callsTo("deleteTemplate").length === 1 && page()!.querySelector(".set__empty")?.textContent!.includes("None yet"));
  });

  test("a new page template that cannot be saved, Cancel, and the Create button", async () => {
    openSettings("Templates");
    click(await until(() => findByText("New page template", "button", page()!)));
    click(byText("Cancel", "button", $("#modal-root")));
    expect(document.querySelector("#modal-root .backdrop")).toBeNull();

    backend.on("saveTemplate", () => ({ path: "", message: "" }));
    click(byText("New page template", "button", page()!));
    ($('#modal-root input[aria-label="Name"]') as HTMLInputElement).value = "Broken";
    click(byText("Create and edit", "button", $("#modal-root")));
    await until(() => toasts().includes("The template could not be saved"));
    expect(settingsOpen()).toBe(true);
  });

  test("Save the open note as a template asks for a name", async () => {
    openSettings("Templates");
    click(await until(() => findByText("Save the open note as a template", "button", page()!)));
    expect(settingsOpen()).toBe(false);
    await until(() => findByText("Save as a template", "*", $("#modal-root")));
  });
});

describe("Files", () => {
  test("the vault folder is shown with ~ and changed through the folder picker", async () => {
    openSettings("Files");
    const shown = $(".set__path", page()!);
    expect(shown.textContent).toMatch(/\/Noter$/);
    expect(shown.title).toBe(settings().vaultFolder || "~/Noter");
    backend.on("pickFolder", () => ({ path: null }));
    click(byText("Change…", "button", page()!));
    await settle();
    expect(updates().some((u) => "vaultFolder" in u)).toBe(false);

    const dir = join((globalThis as { __testHome?: string }).__testHome!, "Vault2");
    mkdirSync(dir, { recursive: true });
    backend.on("pickFolder", () => ({ path: dir }));
    click(byText("Change…", "button", page()!));
    writeFileSync(join(dir, "Only here.md"), "# Only here\n");
    const listings = backend.callsTo("listVault").length;
    click(byText("Change…", "button", page()!));
    await until(() => settings().vaultFolder === dir);
    await until(() => page()!.querySelector(".set__path")?.textContent?.endsWith("/Vault2"));
    // The explorer lists the new folder at once, without waiting for its next refresh.
    await until(() => backend.callsTo("listVault").length > listings);
    await until(() => document.querySelector("#sidebar")?.textContent?.includes("Only here"));
  });
});

describe("Plugins", () => {
  test("the list filters by words, plugins turn off and on, reload and the guide", async () => {
    openSettings("Plugins");
    const records = installedPlugins();
    expect(records.length).toBeGreaterThan(0);
    const items = () => $$(".set__item", page()!);
    expect(items().length).toBe(records.length);
    const filter = $(".set__filter", page()!) as HTMLInputElement;
    expect(filter.placeholder).toBe(`Filter ${records.length} plugins…`);

    const first = records.find((r) => r.active && r.plugin)!;
    type(filter, first.plugin!.name);
    const shown = items().filter((el) => !el.hidden);
    expect(shown.length).toBeGreaterThanOrEqual(1);
    expect(shown.some((el) => el.textContent!.includes(first.plugin!.name))).toBe(true);
    type(filter, "zzzz-no-such-plugin");
    const empty = $$(".set__empty", page()!).find((el) => el.textContent === "No plugin matches.")!;
    expect(empty.hidden).toBe(false);
    type(filter, first.plugin!.name);
    expect(empty.hidden).toBe(true);

    // Turning it off: the row shows off after the repaint; the filter is kept.
    const box = items().find((el) => !el.hidden && el.textContent!.includes(first.plugin!.name))!.querySelector<HTMLInputElement>("input.switch")!;
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    await until(() => installedPlugins().find((r) => r.id === first.id)!.active === false);
    await until(() => items().find((el) => el.textContent!.includes(first.plugin!.name))?.classList.contains("is-off"));
    expect(($(".set__filter", page()!) as HTMLInputElement).value).toBe(first.plugin!.name);
    const again = items().find((el) => el.textContent!.includes(first.plugin!.name))!.querySelector<HTMLInputElement>("input.switch")!;
    again.checked = true;
    again.dispatchEvent(new Event("change"));
    await until(() => installedPlugins().find((r) => r.id === first.id)!.active === true);
    type($(".set__filter", page()!) as HTMLInputElement, "");

    click(byText("Reload plugins", "button", page()!));
    await until(() => toasts().includes("Plugins reloaded"));

    click(byText("Read the plugin guide", "button", page()!));
    expect(docsOpen()).toBe(true);
    expect(settingsOpen()).toBe(false);
    closeDocs();
  });
});

describe("Plugins: every one has a switch", () => {
  const row = (id: string) => $$(".set__item", page()!).find((el) => el.dataset.plugin === id);
  const swatch = (id: string) => row(id)!.querySelector<HTMLInputElement>("input.switch")!;
  const record = (id: string) => installedPlugins().find((r) => r.id === id)!;

  test("every built-in plugin is listed, named and described, with a switch that turns it off and on", async () => {
    openSettings("Plugins");
    const builtins = BUILTIN_PLUGINS.map((plugin) => plugin.id);
    expect(builtins).toContain("planner");
    for (const id of builtins) {
      const el = row(id);
      expect(el, id).toBeTruthy();
      const plugin = BUILTIN_PLUGINS.find((p) => p.id === id)!;
      expect(el!.textContent).toContain(plugin.name);
      expect(plugin.description?.length ?? 0, `${id} has a description`).toBeGreaterThan(10);
      expect(swatch(id).getAttribute("aria-label")).toBe(`Turn ${plugin.name} on or off`);
    }
    // Each switch works: off, then on again (as it was).
    for (const id of builtins) {
      const was = record(id).active;
      const box = swatch(id);
      box.checked = !was;
      box.dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => record(id).active === !was, 2000, `${id} switched`);
      await until(() => row(id)?.classList.contains("is-off") === was, 2000, `${id} row`);
      const back = swatch(id);
      back.checked = was;
      back.dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => record(id).active === was, 2000, `${id} back`);
    }
  });

  test("the planner: a core feature that says what it adds; off says what went, asks nothing; on brings it back", async () => {
    openSettings("Plugins");
    const el = row("planner")!;
    expect(el.textContent).toContain("Project planner");
    expect(el.textContent).toContain("core feature");
    const adds = el.querySelector(".set__item-adds")!.textContent!;
    expect(adds).toMatch(/^Adds: \d+ commands, 1 block, 1 menu, \d+ menu items, .*1 mode, 1 file type/);
    // The filter knows core features.
    type($(".set__filter", page()!) as HTMLInputElement, "core planner");
    expect(row("planner")!.hidden).toBe(false);
    type($(".set__filter", page()!) as HTMLInputElement, "");
    const box = swatch("planner");
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => !record("planner").active);
    expect(document.querySelector("#modal-root .modal")).toBeNull();
    const news = await until(() => (page()?.querySelector(".set__news")?.textContent ?? "").includes("Project planner is off.") && page()!.querySelector(".set__news")!.textContent);
    expect(news).toContain("Project planner is off.");
    expect(news).toMatch(/Gone until you turn it back on: \d+ commands, 1 block/);
    expect(news).toContain("Its blocks stay in your notes as placeholders");
    expect(allCommands().some((command) => command.id.startsWith("planner."))).toBe(false);
    // Off, it still says what turning it on brings back.
    expect(row("planner")!.querySelector(".set__item-adds")!.textContent).toMatch(/^Would add: /);
    const again = swatch("planner");
    again.checked = true;
    again.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => record("planner").active);
    await until(() => $(".set__news", page()!)?.textContent?.startsWith("Project planner is on:"));
    expect(allCommands().some((command) => command.id === "planner.new")).toBe(true);
  });
});

describe("Keyboard", () => {
  test("shows the key list; Show every shortcut closes Settings and opens the sheet", async () => {
    runCommand("settings.keyboard");
    expect(tab("Keyboard").getAttribute("aria-selected")).toBe("true");
    click(byText("Show every shortcut", "button", page()!));
    expect(settingsOpen()).toBe(false);
    await settle();
  });
});

describe("Export", () => {
  test("the Export section paints the preset editor", async () => {
    runCommand("settings.export");
    await until(() => settingsOpen());
    expect(tab("Export").getAttribute("aria-selected")).toBe("true");
    expect($(".xp-list", page()!)).toBeTruthy();
  });
});

test("closing Settings gives the caret back to the line it was in", async () => {
  closeSettings();
  const field = document.createElement("div");
  field.contentEditable = "true";
  field.textContent = "home line";
  document.getElementById("doc")!.appendChild(field);
  field.focus();
  const range = document.createRange();
  range.setStart(field.firstChild!, 4);
  range.collapse(true);
  getSelection()!.removeAllRanges();
  getSelection()!.addRange(range);
  openSettings();
  await settle(2);
  ($(".set__tab") as HTMLElement).focus();
  closeSettings();
  expect(document.activeElement).toBe(field);
  expect(getSelection()!.anchorOffset).toBe(4);
  field.remove();
});

test("a change that repaints the section keeps its scroll position; another section starts at the top", async () => {
  openSettings("Personalization");
  const body = $(".set__body", page()!);
  body.scrollTop = 300;
  // happy-dom has no layout: scrollTop is kept as set, which is all this needs.
  click($$('.seg[aria-label="Corners"] .seg__btn', page()!)[2]!);
  await until(() => settings().look.corners === "round" && $(".set__body", page()!).querySelector('.seg[aria-label="Corners"] [aria-checked="true"]')?.textContent === "Round");
  expect($(".set__body", page()!).scrollTop).toBe(300);
  click(tab("Appearance"));
  expect($(".set__body", page()!).scrollTop).toBe(0);
  await changeSettings({ look: { ...DEFAULT_LOOK } });
});
