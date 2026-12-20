/**
 * Settings › Export: the saved export presets (shared/exportpresets.ts)
 * and an editor for one of them, with a live preview of the cover and a
 * content sheet in the preset's theme (shared/exportthemes.ts), drawn in
 * an iframe so the theme's CSS cannot touch the app.
 *
 * Also the small helpers every export entry point shares: the presets as
 * they stand (`currentPresets`), the one to select first (the last used,
 * else the default: `initialPresetId`, `rememberPreset`) and the Preset
 * select with "Manage presets…" (`presetPicker`).
 *
 * Edits apply to a working copy at once (the preview follows) and are
 * saved through `changeSettings` a moment later, like every setting.
 */
import {
  EXPORT_FONTS,
  EXPORT_FONT_LABEL,
  LOGO_MAX_CHARS,
  normalizePresets,
  normalizeDefaultPreset,
  PAGE_BREAK_LABEL,
  PRESET_FORMATS,
  PRESET_FORMAT_LABEL,
  THEME_DEFAULTS,
  THEME_IDS,
  findPreset,
  freshPresetId,
  freshPresetName,
  presetFromTheme,
  type ExportFont,
  type ExportPreset,
  type ExportPresetFormat,
  type PageBreakRule,
  type PresetSlots,
  type ThemeId,
} from "../shared/exportpresets";
import { previewHtml, samplePresetDoc } from "../shared/exportthemes";
import { iconSvg } from "../shared/icons";
import { clear, h, modal, toast } from "./dom";
import { changeSettings, settings } from "./settings";
import { rpc } from "./state";

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

const LAST_KEY = "noter.export.lastPreset";

/** The saved presets, checked (the settings may come from an older build). */
export function currentPresets(): ExportPreset[] {
  return normalizePresets(settings().exportPresets);
}

export function defaultPresetId(): string {
  return normalizeDefaultPreset(settings().defaultPreset, currentPresets());
}

/** The preset an export dialog selects first: the last one used, else the default. */
export function initialPresetId(): string {
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_KEY);
  } catch {
    /* no storage: the default */
  }
  const presets = currentPresets();
  return findPreset(presets, last, defaultPresetId()).id;
}

export function rememberPreset(id: string): void {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    /* not remembered: fine */
  }
}

/** Opens Settings › Export (late import: settingsview imports this module). */
export function managePresets(presetId?: string): void {
  if (presetId) selectedId = presetId;
  void import("./settingsview").then((view) => view.openSettings("Export"));
}

/**
 * The Preset select of an export dialog, with "Manage presets…" beside
 * it. `onChange` gets the chosen preset.
 */
export function presetPicker(onChange: (preset: ExportPreset) => void, close?: () => void): { element: HTMLElement; preset: () => ExportPreset } {
  const presets = currentPresets();
  const fallback = defaultPresetId();
  const select = h(
    "select#export-preset",
    { "aria-label": "Export preset" },
    ...presets.map((preset) =>
      h("option", { value: preset.id, text: `${preset.name}${preset.id === fallback ? " (default)" : ""} · ${THEME_DEFAULTS[preset.theme].name}` }),
    ),
  ) as HTMLSelectElement;
  select.value = initialPresetId();
  const chosen = () => findPreset(presets, select.value, fallback);
  select.addEventListener("change", () => onChange(chosen()));
  const element = h(
    "div.xp-picker",
    {},
    h("label", { for: "export-preset", text: "Preset" }),
    select,
    h("button.btn.btn--small.btn--quiet", {
      type: "button",
      text: "Manage presets…",
      onClick: () => {
        close?.();
        managePresets(select.value);
      },
    }),
  );
  return { element, preset: chosen };
}

/* ------------------------------------------------------------------ *
 * The section
 * ------------------------------------------------------------------ */

/** The preset being edited; survives repaints of the section. */
let selectedId: string | null = null;

function isDark(): boolean {
  return document.documentElement.dataset.theme === "dark";
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function save(presets: ExportPreset[], defaultPreset: string, now = false): Promise<unknown> {
  if (saveTimer) clearTimeout(saveTimer);
  const write = () => changeSettings({ exportPresets: presets, defaultPreset });
  if (now) return write();
  return new Promise((done) => {
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void write().then(done);
    }, 350);
  });
}

/** A labelled field; the label is tied to the control for screen readers. */
function field(label: string, control: HTMLElement, hint = ""): HTMLElement {
  const id = control.id || `xp-${label.toLowerCase().replace(/\W+/g, "-")}`;
  control.id = id;
  return h("div.xp-field", {}, h("label", { for: id, text: label }), control, hint ? h("span.xp-field__hint", { text: hint }) : null);
}

function textInput(value: string, change: (value: string) => void, placeholder = ""): HTMLInputElement {
  const input = h("input", { type: "text", value, placeholder }) as HTMLInputElement;
  input.addEventListener("input", () => change(input.value));
  return input;
}

function numberInput(value: number, min: number, max: number, step: number, change: (value: number) => void): HTMLInputElement {
  const input = h("input", { type: "number", value: String(value), min: String(min), max: String(max), step: String(step) }) as HTMLInputElement;
  input.addEventListener("input", () => {
    const next = Number(input.value);
    if (Number.isFinite(next) && next >= min && next <= max) change(next);
  });
  return input;
}

function choice<T extends string>(options: [T, string][], value: T, change: (value: T) => void): HTMLSelectElement {
  const select = h("select", {}, ...options.map(([id, label]) => h("option", { value: id, text: label }))) as HTMLSelectElement;
  select.value = value;
  select.addEventListener("change", () => change(select.value as T));
  return select;
}

function check(on: boolean, label: string, change: (on: boolean) => void): HTMLElement {
  const box = h("input.switch", { type: "checkbox", role: "switch" }) as HTMLInputElement;
  box.checked = on;
  box.addEventListener("change", () => change(box.checked));
  return field(label, box);
}

function group(title: string, ...children: HTMLElement[]): HTMLElement {
  return h("fieldset.xp-group", {}, h("legend", { text: title }), ...children);
}

/** Paints Settings › Export into `body`. `repaint` repaints the whole section. */
export function paintExport(body: HTMLElement, repaint: () => void): void {
  injectStyle();
  let presets = currentPresets();
  let defaultPreset = defaultPresetId();
  let current = findPreset(presets, selectedId, defaultPreset);
  selectedId = current.id;
  body.classList.add("set__inner--wide");

  const frame = h("iframe.xp-preview__frame", { title: "Preview of the first sheets in this preset", sandbox: "" }) as HTMLIFrameElement;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  const drawPreview = () => {
    frame.srcdoc = previewHtml(current, samplePresetDoc(), { dark: isDark(), scale: 0.36 });
  };
  const schedulePreview = () => {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(drawPreview, 120);
  };

  /** Changes the edited preset: the preview follows, the save comes a moment later. */
  const update = (change: (preset: ExportPreset) => void, relist = false) => {
    change(current);
    presets = presets.map((preset) => (preset.id === current.id ? current : preset));
    schedulePreview();
    void save(presets, defaultPreset);
    if (relist) paintList();
  };

  /* -- the list -- */
  const list = h("ul.xp-list", { role: "listbox", "aria-label": "Export presets" });
  const paintList = () => {
    clear(list);
    for (const preset of presets) {
      const on = preset.id === current.id;
      const item = h(
        "li.xp-list__item",
        { role: "option", "aria-selected": on ? "true" : "false", tabindex: on ? "0" : "-1", class: on ? "is-on" : "" },
        h("span.xp-list__swatch", { style: { background: preset.accent }, "aria-hidden": "true" }),
        h("span.xp-list__name", { text: preset.name }),
        h("span.chip.chip--quiet", { text: THEME_DEFAULTS[preset.theme].name }),
        preset.id === defaultPreset ? h("span.chip", { text: "default" }) : null,
      );
      item.addEventListener("click", () => {
        selectedId = preset.id;
        repaint();
      });
      item.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== "ArrowDown" && key !== "ArrowUp") return;
        event.preventDefault();
        const at = presets.findIndex((entry) => entry.id === current.id);
        const next = presets[(at + (key === "ArrowDown" ? 1 : presets.length - 1)) % presets.length]!;
        selectedId = next.id;
        repaint();
        requestAnimationFrame(() => document.querySelector<HTMLElement>(".xp-list__item.is-on")?.focus());
      });
      list.appendChild(item);
    }
  };
  paintList();

  const add = (preset: ExportPreset) => {
    presets = [...presets, preset];
    selectedId = preset.id;
    void save(presets, defaultPreset, true).then(repaint);
  };
  const newMenu = h("select.xp-new", { "aria-label": "New preset from a theme" },
    h("option", { value: "", text: "New preset…" }),
    ...THEME_IDS.map((theme) => h("option", { value: theme, text: `From ${THEME_DEFAULTS[theme].name}` })),
  ) as HTMLSelectElement;
  newMenu.addEventListener("change", () => {
    const theme = newMenu.value as ThemeId;
    if (!theme) return;
    add(presetFromTheme(theme, freshPresetId(presets), freshPresetName(presets, `My ${THEME_DEFAULTS[theme].name}`)));
  });
  const nameInput = textInput(current.name, (value) => {
    if (value.trim()) update((preset) => (preset.name = value.trim().slice(0, 80)), true);
  });
  const listActions = h(
    "div.xp-list__actions",
    {},
    newMenu,
    h("button.btn.btn--small", {
      type: "button",
      text: "Duplicate",
      onClick: () => add({ ...structuredClone(current), id: freshPresetId(presets), name: freshPresetName(presets, `${current.name} copy`) }),
    }),
    h("button.btn.btn--small", { type: "button", text: "Rename", onClick: () => { nameInput.focus(); nameInput.select(); } }),
    h("button.btn.btn--small", {
      type: "button",
      text: "Set as default",
      disabled: current.id === defaultPreset,
      onClick: () => {
        defaultPreset = current.id;
        void save(presets, defaultPreset, true).then(repaint);
      },
    }),
    h("button.btn.btn--small.btn--danger", {
      type: "button",
      text: "Delete…",
      disabled: presets.length < 2,
      title: presets.length < 2 ? "There must be at least one preset" : "",
      onClick: () => confirmDelete(current.name, () => {
        presets = presets.filter((preset) => preset.id !== current.id);
        if (defaultPreset === current.id) defaultPreset = presets[0]!.id;
        selectedId = defaultPreset;
        void save(presets, defaultPreset, true).then(repaint);
      }),
    }),
  );

  /* -- the editor -- */
  const slotRow = (which: "header" | "footer") => {
    const slots = current[which];
    const input = (slot: keyof PresetSlots, label: string) => {
      const control = textInput(slots[slot], (value) => update((preset) => (preset[which][slot] = value)));
      control.setAttribute("aria-label", `${which === "header" ? "Header" : "Footer"}, ${label}`);
      return control;
    };
    return h(
      "div.xp-slots",
      {},
      h("span.xp-slots__label", { text: which === "header" ? "Header" : "Footer" }),
      input("left", "left"),
      input("centre", "centre"),
      input("right", "right"),
    );
  };

  const logoBox = h("div.xp-logo", {});
  const paintLogo = () => {
    clear(logoBox);
    if (current.cover.logo) logoBox.appendChild(h("img.xp-logo__img", { src: current.cover.logo, alt: "Cover logo" }));
    logoBox.append(
      h("button.btn.btn--small", {
        type: "button",
        text: current.cover.logo ? "Change logo…" : "Add a logo…",
        onClick: async () => {
          const picked = await rpc.pickImage({});
          if (picked.cancelled || !picked.src) {
            if (picked.message) toast(picked.message, "error");
            return;
          }
          if (picked.src.length > LOGO_MAX_CHARS) {
            toast(`That picture is too big for a logo (keep it under ${Math.round(LOGO_MAX_CHARS / 1366)} KB)`, "error");
            return;
          }
          update((preset) => (preset.cover.logo = picked.src));
          paintLogo();
        },
      }),
      current.cover.logo
        ? h("button.btn.btn--small.btn--quiet", { type: "button", text: "Remove", onClick: () => { update((preset) => (preset.cover.logo = "")); paintLogo(); } })
        : "",
    );
  };
  paintLogo();

  const fontOptions = EXPORT_FONTS.map((font): [ExportFont, string] => [font, EXPORT_FONT_LABEL[font]]);
  const margin = (side: "top" | "right" | "bottom" | "left") =>
    field(side[0]!.toUpperCase() + side.slice(1), numberInput(current.margins[side], 5, 60, 1, (value) => update((preset) => (preset.margins[side] = value))), "mm");

  let themeHint!: HTMLElement;
  const editor = h(
    "div.xp-editor",
    {},
    group(
      "Format & theme",
      field("Name", nameInput),
      field("Format", choice(PRESET_FORMATS.map((format): [ExportPresetFormat, string] => [format, PRESET_FORMAT_LABEL[format]]), current.format, (value) => update((preset) => (preset.format = value)))
        , "What the export dialog suggests first"),
      field(
        "Theme",
        choice(THEME_IDS.map((theme): [ThemeId, string] => [theme, THEME_DEFAULTS[theme].name]), current.theme, (value) => {
          update((preset) => (preset.theme = value), true);
          themeHint.textContent = THEME_DEFAULTS[value].description;
        }),
      ),
      h("p.xp-hint", {}, (themeHint = h("span", { text: THEME_DEFAULTS[current.theme].description }))),
      h("button.btn.btn--small.btn--quiet", {
        type: "button",
        text: "Use the theme's fonts, colour and header",
        onClick: () => {
          const t = THEME_DEFAULTS[current.theme];
          update((preset) => {
            preset.fonts = { ...t.fonts };
            preset.accent = t.accent;
            preset.header = { ...t.header };
            preset.footer = { ...t.footer };
            preset.numberedHeadings = t.numberedHeadings;
          }, true);
          repaint();
        },
      }),
      field("Accent colour", (() => {
        const input = h("input", { type: "color", value: current.accent }) as HTMLInputElement;
        input.addEventListener("input", () => update((preset) => (preset.accent = input.value.toLowerCase())));
        input.addEventListener("change", () => paintList());
        return input;
      })()),
      field("Heading font", choice(fontOptions, current.fonts.heading, (value) => update((preset) => (preset.fonts.heading = value)))),
      field("Body font", choice(fontOptions, current.fonts.body, (value) => update((preset) => (preset.fonts.body = value)))),
      field("Text size", numberInput(current.fonts.size, 7, 16, 0.5, (value) => update((preset) => (preset.fonts.size = value))), "pt"),
    ),
    group(
      "Page",
      field("Paper", choice<"A4" | "Letter">([["A4", "A4"], ["Letter", "US Letter"]], current.paper, (value) => update((preset) => (preset.paper = value)))),
      field("Orientation", choice<"portrait" | "landscape">([["portrait", "Portrait"], ["landscape", "Landscape"]], current.orientation, (value) => update((preset) => (preset.orientation = value)))),
      h("div.xp-margins", { role: "group", "aria-label": "Margins in millimetres" }, margin("top"), margin("right"), margin("bottom"), margin("left")),
      field("Page breaks", choice((["page", "h1", "none"] as PageBreakRule[]).map((rule): [PageBreakRule, string] => [rule, PAGE_BREAK_LABEL[rule]]), current.pageBreakBefore, (value) => update((preset) => (preset.pageBreakBefore = value)))),
    ),
    group(
      "Cover",
      check(current.cover.enabled, "A cover page", (on) => update((preset) => (preset.cover.enabled = on))),
      field("Title", textInput(current.cover.title, (value) => update((preset) => (preset.cover.title = value)), "The note's title")),
      field("Subtitle", textInput(current.cover.subtitle, (value) => update((preset) => (preset.cover.subtitle = value)))),
      field("Author", textInput(current.cover.author, (value) => update((preset) => (preset.cover.author = value)), "e.g. Platform team")),
      field("Date", textInput(current.cover.date, (value) => update((preset) => (preset.cover.date = value)), "Today")),
      field("Logo", logoBox),
    ),
    group(
      "Header & footer",
      h("p.xp-hint", { text: "Left, centre, right. Tokens: {title} {page} {pages} {date} {author} {project}. The cover has neither." }),
      slotRow("header"),
      slotRow("footer"),
    ),
    group(
      "Contents",
      check(current.toc, "A contents page after the cover", (on) => update((preset) => (preset.toc = on))),
      check(current.numberedHeadings, "Numbered headings (1, 1.1, 1.1.1)", (on) => update((preset) => (preset.numberedHeadings = on))),
      check(current.includeComments, "Print page comments under each page", (on) => update((preset) => (preset.includeComments = on))),
      field("Watermark", textInput(current.watermark, (value) => update((preset) => (preset.watermark = value.slice(0, 40))), "e.g. DRAFT")),
    ),
    h("p.xp-hint", { text: "Word gets the page, fonts, colour, cover text, contents and the header and footer; the logo, watermark and the theme's decorations are PDF and HTML only. Markdown ignores the theme." }),
  );
  const preview = h(
    "div.xp-preview",
    {},
    h("div.xp-preview__head", {}, h("span", { text: "Preview" }), h("span.xp-hint", { text: "Cover and a content sheet" })),
    frame,
    h(
      "button.btn.btn--small",
      {
        type: "button",
        onClick: async () => {
          toast("Rendering the sample PDF…", "info");
          const result = await rpc.exportFile({ doc: samplePresetDoc(), format: "pdf", filename: `Sample - ${current.name}`, preset: current, project: "Architecture handbook" });
          toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
        },
      },
      h("span", { html: iconSvg("lucide:download", 14), "aria-hidden": "true" }),
      "Export a sample PDF…",
    ),
  );

  body.append(
    h("h2.set__title", { text: "Export" }),
    h("p.set__note", { text: "Saved export profiles: a theme, the page, a cover, the header and footer. Every export dialog offers them; the default is selected first, then the one you used last." }),
    h(
      "div.xp",
      {},
      h("div.xp__main", {}, h("h3.set__sub", { text: "Presets" }), list, listActions, h("h3.set__sub", { text: `Editing “${current.name}”` }), editor),
      preview,
    ),
  );
  drawPreview();
}

function confirmDelete(name: string, yes: () => void): void {
  modal(`Delete the preset “${name}”?`, (close) => [
    h("div.modal__body", {}, h("p", { text: "Exports already made are not affected. This cannot be undone." })),
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
      h("button.btn.btn--danger", { text: "Delete", onClick: () => { close(); yes(); } }),
    ),
  ]);
}

/* ------------------------------------------------------------------ *
 * Styles (scoped to this section and the export dialogs)
 * ------------------------------------------------------------------ */

let styled = false;

function injectStyle(): void {
  if (styled) return;
  styled = true;
  document.head.appendChild(h("style", { id: "export-settings-style", text: EXPORT_CSS }));
}

export const EXPORT_CSS = `
.set__inner.set__inner--wide { max-width: 1180px; }
.xp { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 24px; align-items: start; }
.xp-list { list-style: none; margin: 0 0 8px; padding: 4px; border: 1px solid var(--line); border-radius: 8px; max-height: 210px; overflow: auto; }
.xp-list__item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
.xp-list__item:hover { background: var(--hover); }
.xp-list__item.is-on { background: var(--accent-soft); }
.xp-list__swatch { width: 12px; height: 12px; border-radius: 3px; flex: none; }
.xp-list__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.xp-list__actions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.xp-editor { display: flex; flex-direction: column; gap: 12px; }
.xp-group { border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px 12px; margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; }
.xp-group legend { font-weight: 600; padding: 0 6px; color: var(--text); }
.xp-group > .xp-hint, .xp-group > .xp-slots, .xp-group > .xp-margins, .xp-group > button { grid-column: 1 / -1; justify-self: start; }
.xp-field { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: var(--text-dim); min-width: 0; }
.xp-field input[type="text"], .xp-field input[type="number"], .xp-field select { width: 100%; }
.xp-field input[type="color"] { width: 54px; height: 28px; padding: 0; border: 1px solid var(--line); border-radius: 6px; background: none; }
.xp-field__hint, .xp-hint { font-size: 12px; color: var(--muted); margin: 0; }
.xp-margins { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; width: 100%; }
.xp-slots { display: grid; grid-template-columns: 56px repeat(3, minmax(0, 1fr)); gap: 6px; align-items: center; width: 100%; }
.xp-slots__label { font-size: 13px; color: var(--text-dim); }
.xp-logo { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.xp-logo__img { max-height: 34px; max-width: 110px; background: #fff; border-radius: 4px; padding: 2px; }
.xp-preview { position: sticky; top: 0; display: flex; flex-direction: column; gap: 8px; }
.xp-preview__head { display: flex; justify-content: space-between; align-items: baseline; font-weight: 600; }
.xp-preview__frame { width: 330px; height: 640px; border: 1px solid var(--line); border-radius: 8px; background: var(--desk); }
.xp-picker { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-3); flex-wrap: wrap; }
.xp-picker select { flex: 1; min-width: 160px; }
.vault-dialog__choice.is-preset-format { outline: 2px solid var(--accent); outline-offset: -2px; }
.xp-publish { display: grid; gap: var(--modal-gap); }
.xp-publish > :empty { display: none; }
.xp-publish > .field, .xp-publish > p { margin: 0; }
.xp-publish .field--inline { display: flex; flex-direction: row; align-items: center; gap: 10px; }
.xp-publish__folder { display: flex; gap: 8px; align-items: center; }
.xp-publish__folder code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box; min-height: var(--btn-h); line-height: calc(var(--btn-h) - 2px); padding: 0 var(--space-2); border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--field-bg); }
.xp-progress { height: 6px; border-radius: 3px; background: var(--line); overflow: hidden; }
.xp-progress span { display: block; height: 100%; width: 0; background: var(--accent); transition: width .2s; }
@media (max-width: 1000px) { .xp { grid-template-columns: 1fr; } .xp-preview { position: static; } }
`;

/** For the export dialogs: the shared styles, without opening Settings. */
export function ensureExportStyle(): void {
  injectStyle();
}
