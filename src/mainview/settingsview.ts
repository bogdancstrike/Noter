/**
 * Settings (File › Settings, Ctrl ,): one dialog with a section list on
 * the left and the section on the right.
 *
 *   General         drafts (kept between runs), reopening the last
 *                   session's tabs, the name comments are signed with,
 *                   comments in a plain PDF export
 *   Appearance      theme (System, Light, Dark), interface size, page
 *                   width, the page's colour in the dark and
 *                   in the light theme
 *   Personalization accent, colour scheme, highlight, fonts, text size,
 *                   line height, corners, density
 *   Templates       what new notes and pages start from; customise, hide
 *                   or restore the built-ins; your own templates
 *   Files           the folder the explorer shows (the vault)
 *   Export       export presets: theme, page, cover, header and footer,
 *                with a live preview (exportsettings.ts)
 *   Plugins      turn plugins on and off, reload them
 *   Keyboard     every command's key, and rebinding (keyboardsettings.ts)
 *
 * Every control saves as soon as it changes (there is no OK button), via
 * `changeSettings`, and applies at once: the listeners in index.ts
 * (theme, zoom, page width, vault folder), personalize.ts (the look) and
 * drafts.ts (drafts) follow every change. General, Appearance and
 * Templates each end with "Restore the defaults" for their settings.
 *
 * Templates are notes. Customising a built-in writes an editable copy to
 * ~/Noter/templates/builtin-<id>.noter.html and opens it in a tab:
 * editing and saving it (Ctrl S) changes what that template makes from
 * then on, and Reset deletes the copy. A new template is the same, under
 * its own name.
 */
import { emptyDoc, heading, paragraph } from "../shared/document";
import { hint, page as templatePage } from "../shared/templatekit";
import { iconSvg } from "../shared/icons";
import { saveTemplateAs } from "./savetemplate";
import { allTemplates, TEMPLATE_CATEGORIES, templateName, templateSource, type NoteTemplate } from "../shared/notetemplates";
import { tildePath } from "../shared/paths";
import { THEME_PREFERENCES, type AppSettings, type ColorScheme, type ThemePreference, type UserTemplateInfo } from "../shared/types";
import { clear, h, modal, toast, viewClose } from "./dom";
import { openDocs } from "./docsview";
import { describeAdds, installedPlugins, reloadPlugins, setPluginEnabled, type PluginRecord } from "./plugins/host";
import { onSettingsSections, paintSettingsSection, settingsSectionOf, settingsSections } from "./plugins/settingssections";
import { changeSettings, DEFAULT_SETTINGS, onSettingsChange, setInterfaceSize, settings } from "./settings";
import { paintExport } from "./exportsettings";
import { keyboardSettings } from "./keyboardsettings";
import {
  ACCENT_PRESETS,
  DARK_PAGES,
  DEFAULT_LOOK,
  LIGHT_PAGES,
  pageVars,
  FONTS,
  FONT_LABEL,
  HIGHLIGHT_PRESETS,
  SCHEMES,
  type Corners,
  type Density,
  type FontChoice,
  type Look,
} from "../shared/personalize";
import { file, rpc } from "./state";

/** The sections, in the order of the side list (the palette offers each one too). */
export const SECTIONS = ["General", "Appearance", "Personalization", "Templates", "Files", "Export", "Plugins", "Keyboard"] as const;
type BuiltinSection = (typeof SECTIONS)[number];
/** A built-in section, or a plugin's own ("plugin:<id>", plugins/settingssections.ts). */
export type Section = BuiltinSection | `plugin:${string}`;

const SECTION_ICON: Record<BuiltinSection, string> = {
  General: "lucide:sliders-horizontal",
  Appearance: "lucide:palette",
  Personalization: "lucide:paintbrush",
  Templates: "lucide:layout-grid",
  Files: "lucide:folder-open",
  Export: "lucide:download",
  Plugins: "lucide:plug",
  Keyboard: "lucide:keyboard",
};

const THEME_LABEL: Record<ThemePreference, string> = {
  system: "System (follow the desktop)",
  light: "Light",
  dark: "Dark",
};

/** Hooks the shell fills in: things this dialog starts but does not own. */
export interface SettingsHooks {
  shortcuts: () => void;
  saveAsTemplate: () => void;
  /** Settings opened or closed (the menu bar shows which). */
  changed?: () => void;
}

let hooks: SettingsHooks = { shortcuts: () => {}, saveAsTemplate: () => {} };

export function setSettingsHooks(next: SettingsHooks): void {
  hooks = next;
}

/* ------------------------------------------------------------------ *
 * Small controls
 * ------------------------------------------------------------------ */

/** One setting: a label and a hint on the left, its control on the right. */
function row(label: string, hint: string, control: HTMLElement): HTMLElement {
  const id = `set-${label.toLowerCase().replace(/\W+/g, "-")}`;
  control.id ||= id;
  return h(
    "div.set__row",
    {},
    h("div.set__label", {}, h("label", { text: label, for: control.id }), hint ? h("div.set__hint", { text: hint }) : null),
    h("div.set__control", {}, control),
  );
}

function selectOf<T extends string>(options: [T, string][], value: T, change: (value: T) => void): HTMLSelectElement {
  const select = h("select", {}, ...options.map(([id, label]) => h("option", { value: id, text: label }))) as HTMLSelectElement;
  // A value no longer offered (a deleted template) shows the first choice, which is what it falls back to.
  select.value = options.some(([id]) => id === value) ? value : (options[0]?.[0] ?? "");
  select.addEventListener("change", () => change(select.value as T));
  return select;
}

function toggle(on: boolean, change: (on: boolean) => void, label: string): HTMLElement {
  const box = h("input.switch", { type: "checkbox", role: "switch", "aria-label": label }) as HTMLInputElement;
  box.checked = on;
  box.addEventListener("change", () => change(box.checked));
  return box;
}

/**
 * "Restore the defaults" for a section's settings, disabled while they
 * already are the defaults. `defaults` is asked at the click and after
 * every change (a part of the look is the look as it is then, with one
 * field put back); the interface size goes through the window
 * (`setInterfaceSize`), which may refuse it.
 */
function restoreDefaults(defaults: () => Partial<AppSettings>, repaint: () => void): HTMLElement {
  const differs = () => {
    const current = settings() as unknown as Record<string, unknown>;
    return Object.entries(defaults()).some(([key, value]) => JSON.stringify(current[key]) !== JSON.stringify(value));
  };
  const button = h("button.btn.set__restore", {
    text: "Restore the defaults",
    title: "Put this section's settings back as they are on a fresh install",
    disabled: !differs(),
    onClick: async () => {
      const { uiZoom, ...rest } = defaults();
      await changeSettings(rest);
      if (uiZoom !== undefined && settings().uiZoom !== uiZoom) await setInterfaceSize(uiZoom);
      repaint();
    },
  }) as HTMLButtonElement;
  // A control in the section changed a setting: the button follows.
  const stop = onSettingsChange(() => {
    if (!button.isConnected) stop();
    else button.disabled = !differs();
  });
  return h("div.set__actions", {}, button);
}

/* ------------------------------------------------------------------ *
 * Templates
 * ------------------------------------------------------------------ */

/** Opens a template (saved file) as a note to edit; closes Settings first. */
async function editTemplate(path: string, name: string, close: () => void): Promise<void> {
  close();
  await file.open(path);
  toast(`Editing the template “${name}”. Save (Ctrl S) to use your changes from then on.`, "ok");
}

/** Writes an editable copy of a built-in, then opens it. */
async function customise(template: NoteTemplate, close: () => void): Promise<void> {
  const doc = templateSource(template, new Date());
  const result = await rpc.saveTemplate({ doc, name: template.name, overrides: template.id });
  if (!result.path) {
    toast(result.message || "The template could not be saved", "error");
    return;
  }
  await editTemplate(result.path, template.name, close);
}

/** A new page template of the person's own: a small starting point to edit. */
function newTemplateDialog(close: () => void): void {
  modal("New page template", (closeInner) => {
    const name = h("input", { type: "text", placeholder: "e.g. Service overview", "aria-label": "Name" }) as HTMLInputElement;
    const accept = async () => {
      const title = name.value.trim();
      if (!title) {
        name.focus();
        return;
      }
      closeInner();
      const doc = emptyDoc(title);
      doc.pages = [
        templatePage(title, [
          hint("Created {{longdate}}. Write the parts every page of this kind needs; leave hints in grey like this one."),
          heading("Context", 2),
          paragraph(""),
          heading("Details", 2),
          paragraph(""),
        ]),
      ];
      const saved = await saveTemplateAs(doc, title);
      if (!saved.path) {
        if (!saved.taken) toast(saved.message || "The template could not be saved", "error");
        return;
      }
      await editTemplate(saved.path, saved.name, close);
    };
    name.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Enter") return;
      // Spent here: the button the focus goes back to must not get it.
      event.preventDefault();
      void accept();
    });
    return [
      h(
        "div.modal__body",
        {},
        h("div.field", {}, h("label", { text: "Name" }), name),
        h("p.modal__note", {
          text: "It opens as a note. Add pages, properties, headings and hints; {{date}}, {{longdate}}, {{time}}, {{weekday}}, {{year}} and {{title}} fill in when it is used.",
        }),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: closeInner }),
        h("button.btn.btn--primary", { text: "Create and edit", onClick: () => void accept() }),
      ),
    ];
  });
}

async function paintTemplates(body: HTMLElement, close: () => void, repaint: () => void): Promise<void> {
  const saved = (await rpc.listTemplates({})).templates;
  const hidden = new Set(settings().hiddenTemplates);
  const overrideOf = (id: string) => saved.find((info) => info.overrides === id);
  const own = saved.filter((info) => !info.overrides);

  // The same choices for both, named for what they make ("Blank note", "Blank page").
  const templateOptions = (mode: "note" | "page"): [string, string][] => [
    ...allTemplates().map((template): [string, string] => [template.id, templateName(template, mode)]),
    ...own.map((info): [string, string] => [info.path, `${info.name} (yours)`]),
  ];

  body.append(
    h("h2.set__title", { text: "Templates" }),
    row(
      "New notes start from",
      "What Ctrl N makes without asking. File › New note from template… always asks.",
      selectOf(templateOptions("note"), settings().defaultTemplate, (value) => void changeSettings({ defaultTemplate: value })),
    ),
    row(
      "New pages start from",
      "The template picked first when you add a page.",
      selectOf(templateOptions("page"), settings().defaultPageTemplate, (value) => void changeSettings({ defaultPageTemplate: value })),
    ),
    h("h3.set__sub", { text: "Your templates" }),
  );

  const ownList = h("div.set__list", {});
  for (const info of own) ownList.appendChild(savedRow(info, close, repaint));
  if (!own.length) ownList.appendChild(h("div.set__empty", { text: "None yet. Make one, or save any open note as a template." }));
  body.append(
    ownList,
    h(
      "div.set__actions",
      {},
      h("button.btn", { onClick: () => newTemplateDialog(close) }, h("span", { html: iconSvg("lucide:plus", 14) }), "New page template"),
      h("button.btn.btn--quiet", { text: "Save the open note as a template…", onClick: () => { close(); hooks.saveAsTemplate(); } }),
    ),
  );

  for (const category of TEMPLATE_CATEGORIES) {
    const inCategory = allTemplates().filter((template) => template.category === category && template.id !== "blank");
    if (!inCategory.length) continue;
    // A header over the list's right edge names the switches' column.
    body.appendChild(
      h("div.set__listhead", {}, h("h3.set__sub", { text: `Built-in · ${category}` }), h("span.set__colhead", { text: "In gallery", "aria-hidden": "true" })),
    );
    const list = h("div.set__list", {});
    for (const template of inCategory) {
      const custom = overrideOf(template.id);
      const shown = !hidden.has(template.id);
      list.appendChild(
        h(
          "div.set__item",
          { class: shown ? "" : "is-off" },
          h("span.set__item-icon", { html: iconSvg(template.icon, 16), "aria-hidden": "true" }),
          h(
            "div.set__item-text",
            {},
            h("div.set__item-name", {}, template.name, custom ? h("span.chip", { text: "customised" }) : null),
            h("div.set__item-desc", { text: template.description }),
          ),
          h("button.btn.btn--small", {
            text: custom ? "Edit" : "Customise",
            title: custom ? "Open your copy to edit it" : "Make an editable copy of this template",
            onClick: () => void (custom ? editTemplate(custom.path, template.name, close) : customise(template, close)),
          }),
          custom
            ? h("button.btn.btn--small.btn--quiet", {
                text: "Reset",
                title: "Delete your copy and use the built-in again",
                onClick: async () => {
                  await rpc.deleteTemplate({ path: custom.path });
                  toast(`${template.name} is back to the built-in`, "ok");
                  repaint();
                },
              })
            : null,
          toggle(shown, (on) => {
            const next = new Set(settings().hiddenTemplates);
            if (on) next.delete(template.id);
            else next.add(template.id);
            void changeSettings({ hiddenTemplates: [...next] }).then(repaint);
          }, `Show ${template.name} in the gallery`),
        ),
      );
    }
    body.appendChild(list);
  }
  body.appendChild(
    restoreDefaults(
      () => ({ defaultTemplate: DEFAULT_SETTINGS.defaultTemplate, defaultPageTemplate: DEFAULT_SETTINGS.defaultPageTemplate, hiddenTemplates: [] }),
      repaint,
    ),
  );
}

function savedRow(info: UserTemplateInfo, close: () => void, repaint: () => void): HTMLElement {
  return h(
    "div.set__item",
    {},
    h("span.set__item-icon", { html: iconSvg("lucide:bookmark", 16), "aria-hidden": "true" }),
    h(
      "div.set__item-text",
      {},
      h("div.set__item-name", { text: info.name }),
      h("div.set__item-desc", { text: `${info.pages} page${info.pages === 1 ? "" : "s"} · ${info.path}` }),
    ),
    h("button.btn.btn--small", { text: "Edit", onClick: () => void editTemplate(info.path, info.name, close) }),
    h("button.btn.btn--small.btn--quiet", {
      text: "Delete",
      onClick: async () => {
        const result = await rpc.deleteTemplate({ path: info.path });
        toast(result.message, result.ok ? "ok" : "error");
        repaint();
      },
    }),
  );
}

/* ------------------------------------------------------------------ *
 * The other sections
 * ------------------------------------------------------------------ */

function paintGeneral(body: HTMLElement, repaint: () => void): void {
  body.append(
    h("h2.set__title", { text: "General" }),
    row(
      "Keep unsaved work as drafts",
      "Your changes are kept when Noter closes, even if you have not saved, and are there again when it starts. Ctrl S still writes the file. Off: closing asks about every unsaved note.",
      toggle(settings().drafts, (on) => void changeSettings({ drafts: on }), "Keep drafts"),
    ),
    row(
      "Reopen last session's tabs",
      "At start, the notes that were open last time come back in their tabs, on the page they were on. Unsaved ones come back from their drafts.",
      toggle(settings().reopenSession, (on) => void changeSettings({ reopenSession: on }), "Reopen last session's tabs"),
    ),
    row("Your name", "Review comments are signed with it. It stays in your notes; Noter never sends it anywhere.", authorField()),
    row(
      "Include comments when printing",
      "File › Export › PDF: each open comment numbered beside its words, its text at the foot of the page. An export preset has its own switch for this (Settings › Export).",
      toggle(settings().printComments, (on) => void changeSettings({ printComments: on }), "Include comments when printing"),
    ),
    restoreDefaults(
      () => ({ drafts: DEFAULT_SETTINGS.drafts, reopenSession: DEFAULT_SETTINGS.reopenSession, printComments: DEFAULT_SETTINGS.printComments }),
      repaint,
    ),
  );
}

/** The author name for comments: saved when it changes, never left empty. */
function authorField(): HTMLElement {
  const input = h("input", { type: "text", value: settings().authorName, maxlength: "80", placeholder: "Your name", spellcheck: "false" }) as HTMLInputElement;
  input.addEventListener("change", () => {
    const name = input.value.trim();
    if (name) void changeSettings({ authorName: name });
    else input.value = settings().authorName;
  });
  return input;
}

/** The page colours of one theme as cards, each a sample of the page, and any colour of one's own. */
function pageColours(theme: ColorScheme, repaint: () => void): HTMLElement {
  const look = settings().look;
  const key = theme === "dark" ? "pageDark" : "pageLight";
  const value = look[key];
  const pages = theme === "dark" ? DARK_PAGES : LIGHT_PAGES;
  const raised = SCHEMES.find((scheme) => scheme.id === look.scheme)?.[theme]?.raised;
  const choose = (choice: string) => void changeLook({ [key]: choice }).then(repaint);
  const sample = (choice: string) => {
    const vars = pageVars(choice, theme, raised);
    return h("span.pagecolour", { "aria-hidden": "true", text: "Aa", style: { background: vars["--paper"] ?? "#ffffff", color: vars["--ink"] ?? "#1f2937" } });
  };
  const own = value.startsWith("#");
  const input = h("input.swatch__pick", {
    type: "color",
    value: own ? value : pageVars(value, theme, raised)["--paper"] ?? "#ffffff",
    title: "Any colour…",
    "aria-label": `Pick any page colour for the ${theme} theme`,
    class: own ? "is-on" : "",
  }) as HTMLInputElement;
  input.addEventListener("change", () => choose(input.value.toLowerCase()));
  return h(
    "div.schemes",
    { role: "radiogroup", "aria-label": `Page colour, ${theme} theme` },
    ...pages.map((page) =>
      h(
        "button.scheme",
        { role: "radio", "aria-checked": value === page.id ? "true" : "false", dataset: { page: page.id }, onClick: () => choose(page.id) },
        sample(page.id),
        h("span.scheme__name", { text: page.name }),
      ),
    ),
    h("label.scheme.scheme--own", {}, own ? sample(value) : null, input, h("span.scheme__name", { text: "Your own" })),
  );
}

function paintAppearance(body: HTMLElement, repaint: () => void): void {
  const zoom = h("input", { type: "range", min: "70", max: "160", step: "5", value: String(Math.round(settings().uiZoom * 100)), "aria-label": "Interface size" }) as HTMLInputElement;
  const zoomLabel = h("span.set__value", { text: `${zoom.value}%` });
  zoom.addEventListener("input", () => (zoomLabel.textContent = `${zoom.value}%`));
  zoom.addEventListener("change", () => {
    void setInterfaceSize(Number(zoom.value) / 100).then((took) => {
      if (took) return;
      zoom.value = String(Math.round(settings().uiZoom * 100));
      zoomLabel.textContent = `${zoom.value}%`;
    });
  });
  body.append(
    h("h2.set__title", { text: "Appearance" }),
    row(
      "Theme",
      "System follows your desktop's light or dark setting as it changes.",
      selectOf(THEME_PREFERENCES.map((pref): [ThemePreference, string] => [pref, THEME_LABEL[pref]]), settings().theme, (value) =>
        void changeSettings({ theme: value }),
      ),
    ),
    row("Interface size", "Ctrl + and Ctrl − change it too; Ctrl 0 resets.", h("div.set__inline", {}, zoom, zoomLabel)),
    row(
      "Page width",
      "Full uses the whole document area; Paper shows the page at its printed width.",
      selectOf<"full" | "paper">([["full", "Full width"], ["paper", "Paper"]], settings().pageWidth, (value) => void changeSettings({ pageWidth: value })),
    ),
    row(
      "Page colour, dark theme",
      "The page you write on, with its diagrams, drawings and the planner's sheet. Your own colour is darkened if light text would not read on it. Printing, PDF and the saved file are always white.",
      pageColours("dark", repaint),
    ),
    row("Page colour, light theme", "The same for the light theme.", pageColours("light", repaint)),
    restoreDefaults(
      () => ({
        theme: DEFAULT_SETTINGS.theme,
        uiZoom: DEFAULT_SETTINGS.uiZoom,
        pageWidth: DEFAULT_SETTINGS.pageWidth,
        look: { ...settings().look, pageDark: DEFAULT_SETTINGS.look.pageDark, pageLight: DEFAULT_SETTINGS.look.pageLight },
      }),
      repaint,
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Personalization: colours, fonts, shape
 * ------------------------------------------------------------------ */

/** Changes part of the look; the window follows at once (see personalize.ts). */
function changeLook(change: Partial<Look>): Promise<unknown> {
  return changeSettings({ look: { ...settings().look, ...change } });
}

/** A row of colour swatches, plus "Theme" (none) and a custom colour picker. */
function swatches(
  presets: { name: string; color: string }[],
  value: string,
  noneLabel: string,
  change: (color: string) => void,
): HTMLElement {
  const group = h("div.swatches", { role: "radiogroup" });
  const swatch = (color: string, name: string) =>
    h("button.swatch", {
      role: "radio",
      "aria-checked": value === color ? "true" : "false",
      "aria-label": name,
      title: name,
      class: color ? "" : "swatch--none",
      style: color ? { "--swatch": color } : {},
      onClick: () => change(color),
    });
  group.append(swatch("", noneLabel), ...presets.map((preset) => swatch(preset.color, preset.name)));
  const custom = h("input.swatch__pick", {
    type: "color",
    value: value || presets[0]!.color,
    title: "Any colour…",
    "aria-label": "Pick any colour",
  }) as HTMLInputElement;
  const isCustom = !!value && !presets.some((preset) => preset.color === value);
  if (isCustom) custom.classList.add("is-on");
  custom.addEventListener("change", () => change(custom.value.toLowerCase()));
  group.append(custom);
  return group;
}

/** A row of mutually exclusive buttons. */
function segmented<T extends string>(options: [T, string][], value: T, change: (value: T) => void, label: string): HTMLElement {
  return h(
    "div.seg",
    { role: "radiogroup", "aria-label": label },
    ...options.map(([id, text]) =>
      h("button.seg__btn", { role: "radio", "aria-checked": id === value ? "true" : "false", text, onClick: () => change(id) }),
    ),
  );
}

/** A slider with its value beside it, named `label` for a screen reader; saved when let go. */
function slider(label: string, min: number, max: number, step: number, value: number, format: (value: number) => string, change: (value: number) => void): HTMLElement {
  const input = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(value), "aria-label": label }) as HTMLInputElement;
  const shown = h("span.set__value", { text: format(value) });
  input.addEventListener("input", () => (shown.textContent = format(Number(input.value))));
  input.addEventListener("change", () => change(Number(input.value)));
  return h("div.set__inline", {}, input, shown);
}

/** A small picture of the window in the current look, so changes show at once. */
function lookPreview(): HTMLElement {
  return h(
    "div.lookprev",
    { "aria-hidden": "true" },
    h("div.lookprev__bar", {}, h("span.lookprev__dot"), h("span.lookprev__menu"), h("span.lookprev__menu"), h("span.lookprev__menu")),
    h(
      "div.lookprev__body",
      {},
      h(
        "div.lookprev__side",
        {},
        h("span.lookprev__row"),
        h("span.lookprev__row.is-on"),
        h("span.lookprev__row"),
        h("span.lookprev__row"),
      ),
      h(
        "div.lookprev__desk",
        {},
        h(
          "div.lookprev__page",
          {},
          h("div.lookprev__h", { text: "Architecture decision" }),
          h("p.lookprev__p", {}, "We will use ", h("mark", { text: "event sourcing" }), " for the ledger, so every change is kept."),
          h("div.lookprev__actions", {}, h("span.lookprev__btn", { text: "Accept" }), h("span.lookprev__chip", { text: "proposed" })),
        ),
      ),
    ),
  );
}

function paintPersonalization(body: HTMLElement, repaint: () => void): void {
  const look = settings().look;
  const set = (change: Partial<Look>) => void changeLook(change).then(repaint);
  const fontOptions = FONTS.map((font): [FontChoice, string] => [font, FONT_LABEL[font]]);
  const schemeCards = h(
    "div.schemes",
    { role: "radiogroup", "aria-label": "Colour scheme" },
    ...SCHEMES.map((scheme) => {
      const dark = scheme.dark;
      const light = scheme.light;
      const chips = [dark?.bg ?? "#0f1216", dark?.panel ?? "#171b21", scheme.accent?.dark ?? "#7b96ff", light?.panel ?? "#f7f8fa", scheme.accent?.light ?? "#3b5bdb"];
      return h(
        "button.scheme",
        { role: "radio", "aria-checked": look.scheme === scheme.id ? "true" : "false", onClick: () => set({ scheme: scheme.id }) },
        h("span.scheme__chips", {}, ...chips.map((color) => h("span.scheme__chip", { style: { background: color } }))),
        h("span.scheme__name", { text: scheme.name }),
      );
    }),
  );
  body.append(
    h("h2.set__title", { text: "Personalization" }),
    h("p.set__note", { text: "Make Noter yours. Every change shows at once, here and in the whole window; the light and dark themes each get a matching shade." }),
    lookPreview(),
    h("h3.set__sub", { text: "Colours" }),
    row("Accent colour", "Buttons, selection, links and focus rings. Too light or too dark a colour is nudged so it stays readable.", swatches(ACCENT_PRESETS, look.accent, "The scheme's own", (accent) => set({ accent }))),
    row("Colour scheme", "The background, panels and lines of the window.", schemeCards),
    row("Highlight colour", "What highlighted text (==like this==) and search matches are marked with.", swatches(HIGHLIGHT_PRESETS, look.highlight, "Default yellow", (highlight) => set({ highlight }))),
    h("h3.set__sub", { text: "Text" }),
    row("Interface font", "Menus, sidebar, dialogs.", selectOf(fontOptions, look.uiFont, (uiFont) => set({ uiFont }))),
    row("Page font", "What you write in. Code always uses a monospace font.", selectOf(fontOptions, look.pageFont, (pageFont) => set({ pageFont }))),
    row("Page text size", "Only the page; Interface size (Appearance) scales everything.", slider("Page text size", 13, 22, 0.5, look.pageSize, (value) => `${value}px`, (pageSize) => set({ pageSize }))),
    row("Line height", "Space between lines on the page.", slider("Line height", 1.3, 2, 0.05, look.lineHeight, (value) => value.toFixed(2), (lineHeight) => set({ lineHeight }))),
    h("h3.set__sub", { text: "Shape" }),
    row("Corners", "How round buttons, menus and the page are.", segmented<Corners>([["sharp", "Sharp"], ["soft", "Soft"], ["round", "Round"]], look.corners, (corners) => set({ corners }), "Corners")),
    row("Density", "How tall buttons and fields are.", segmented<Density>([["compact", "Compact"], ["comfortable", "Comfortable"], ["spacious", "Spacious"]], look.density, (density) => set({ density }), "Density")),
    h(
      "div.set__actions",
      {},
      h("button.btn", {
        text: "Reset to the default look",
        disabled: JSON.stringify(look) === JSON.stringify(DEFAULT_LOOK),
        onClick: () => void changeSettings({ look: { ...DEFAULT_LOOK } }).then(repaint),
      }),
    ),
  );
}

function paintFiles(body: HTMLElement, repaint: () => void): void {
  // Paths are shown one way throughout: ~ for the home folder.
  const folder = h("code.set__path", { text: tildePath(settings().vaultFolder || "~/Noter"), title: settings().vaultFolder || "~/Noter" });
  body.append(
    h("h2.set__title", { text: "Files" }),
    row(
      "Vault folder",
      "The folder the explorer shows. Point it at any folder of Markdown notes to work on them.",
      h(
        "div.set__inline",
        {},
        folder,
        h("button.btn.btn--small", {
          text: "Change…",
          onClick: async () => {
            const picked = await rpc.pickFolder({});
            if (!picked.path) return;
            await changeSettings({ vaultFolder: picked.path });
            repaint();
          },
        }),
      ),
    ),
    row(
      "Templates folder",
      "Your templates and customised copies are notes kept here.",
      h("div.set__inline", {}, h("code.set__path", { text: "~/Noter/templates" })),
    ),
  );
}

/** What the Plugins section's filter holds, kept across repaints (a toggle repaints the section). */
let pluginFilter = "";
/** What the last switch did, said above the list until the next one ("… is off: its 12 commands … are gone"). */
let pluginNews = "";
/** What each plugin added when last seen on, so an off one can still say what turning it on brings back. */
const lastAdds = new Map<string, string[]>();

/** What turning a plugin off took away, or what turning it on brought back. */
function switchNews(record: PluginRecord, on: boolean, before: string[]): string {
  const name = record.plugin?.name ?? record.id;
  if (record.error) return `${name} could not start: ${record.error}`;
  if (on) {
    const now = describeAdds(record.adds);
    return now.length ? `${name} is on: ${now.join(", ")}.` : `${name} is on.`;
  }
  const blocks = (record.adds.blocks ?? 0) > 0 || before.some((part) => /\bblocks?\b/.test(part));
  return [
    `${name} is off.`,
    before.length ? `Gone until you turn it back on: ${before.join(", ")}.` : "",
    blocks ? "Its blocks stay in your notes as placeholders and are saved exactly as they are." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function paintPlugins(body: HTMLElement, repaint: () => void): void {
  body.append(h("h2.set__title", { text: "Plugins" }));
  const records = installedPlugins();
  const filter = h("input.set__filter", {
    type: "search",
    placeholder: `Filter ${records.length} plugins…`,
    "aria-label": "Filter plugins by name or description",
    value: pluginFilter,
  }) as HTMLInputElement;
  const list = h("div.set__list", {});
  const empty = h("div.set__empty", { text: "No plugin matches." });
  const rows: { el: HTMLElement; words: string }[] = [];
  for (const record of records) {
    const plugin = record.plugin;
    const adds = record.active ? describeAdds(record.adds) : lastAdds.get(record.id) ?? [];
    if (record.active) lastAdds.set(record.id, adds);
    const label = plugin?.name ?? record.id;
    const el = h(
      "div.set__item",
      { class: record.active ? "" : "is-off" },
      h("span.set__item-icon", { html: iconSvg("lucide:plug", 16), "aria-hidden": "true" }),
      h(
        "div.set__item-text",
        {},
        h(
          "div.set__item-name",
          {},
          plugin?.name ?? record.id,
          h("span.chip.chip--quiet", { text: record.origin === "builtin" ? "built in" : "yours" }),
          plugin?.core ? h("span.chip", { text: "core feature", title: "One of Noter's own features, built as a plugin. You can still turn it off." }) : null,
        ),
        h("div.set__item-desc", { text: record.error ? `Failed: ${record.error}` : plugin?.description || "No description." }),
        // What it adds (on), or what turning it on brings back (off, when it was seen on).
        adds.length ? h("div.set__item-adds", { text: `${record.active ? "Adds" : "Would add"}: ${adds.join(", ")}` }) : null,
        // What went wrong while it ran (a block that would not draw, a key already taken), newest first.
        record.problems.length
          ? h(
              "details.set__problems",
              {},
              h("summary", { text: `${record.problems.length} problem${record.problems.length === 1 ? "" : "s"}` }),
              h("ul", {}, ...record.problems.slice().reverse().map((problem) => h("li", { text: problem }))),
            )
          : null,
      ),
      record.active && settingsSectionOf(record.id)
        ? h("button.btn.btn--small.btn--quiet", { text: "Settings", "aria-label": `Settings of ${plugin?.name ?? record.id}`, onClick: () => openSettings(`plugin:${record.id}`) })
        : null,
      // No question asked: it says what went (or came back) above the list.
      toggle(
        record.active,
        (on) => {
          const before = describeAdds(record.adds);
          void setPluginEnabled(record.id, on).then(() => {
            pluginNews = switchNews(record, on, before);
            repaint();
          });
        },
        `Turn ${label} on or off`,
      ),
    );
    el.dataset.plugin = record.id;
    rows.push({ el, words: `${plugin?.name ?? ""} ${record.id} ${plugin?.description ?? ""} ${plugin?.core ? "core" : ""} ${adds.join(" ")}`.toLowerCase() });
    list.appendChild(el);
  }
  const applyFilter = () => {
    pluginFilter = filter.value;
    const words = pluginFilter.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const row of rows) {
      row.el.hidden = !words.every((word) => row.words.includes(word));
      if (!row.el.hidden) shown += 1;
    }
    empty.hidden = shown > 0 || !rows.length;
  };
  filter.addEventListener("input", applyFilter);
  list.appendChild(empty);
  if (!rows.length) list.appendChild(h("div.set__empty", { text: "No plugins are loaded." }));
  applyFilter();
  body.append(
    h("p.set__note", { text: "Plugins add commands to the command palette (Ctrl Shift P), each listed under its plugin's name. Turn off the ones you do not use to keep the palette short." }),
    h("p.set__news", { role: "status", "aria-live": "polite", text: pluginNews, hidden: !pluginNews }),
    filter,
    list,
    h(
      "div.set__actions",
      {},
      h("button.btn", { text: "Reload plugins", onClick: () => void reloadPlugins().then(repaint) }),
    ),
    h(
      "p.set__note",
      {},
      "Add your own in ~/Noter/plugins. Start one with ",
      h("code", { text: "noter generate plugin my-plugin" }),
      ". ",
      h("button.linklike", { type: "button", text: "Read the plugin guide", onClick: () => openDocs("plugins") }),
    ),
  );
}

/** Every command with its key, and rebinding (keyboardsettings.ts). */
function paintKeyboard(body: HTMLElement, close: () => void): void {
  body.append(keyboardSettings({ showSheet: () => { close(); hooks.shortcuts(); } }));
}

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

let lastSection: Section = "General";
let stopWatching: (() => void) | null = null;
let page: HTMLElement | null = null;

export function settingsOpen(): boolean {
  return page !== null;
}

/** Closes the Settings page, back to the note. */
/** Where the caret was when Settings opened, to give it back on closing. */
let returnTo: { el: HTMLElement; range: Range | null } | null = null;

export function closeSettings(): void {
  if (!page) return;
  page.remove();
  page = null;
  stopWatching?.();
  stopWatching = null;
  document.removeEventListener("keydown", onKey, true);
  document.body.classList.remove("settings-open");
  hooks.changed?.();
  // The focus was in the page just taken away: back to the line it came from.
  const back = returnTo;
  returnTo = null;
  const active = document.activeElement;
  if (back?.el.isConnected && (!active || active === document.body)) {
    back.el.focus({ preventScroll: true });
    if (back.range && back.el.contains(back.range.startContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(back.range);
    }
  }
}

function onKey(event: KeyboardEvent): void {
  // A dialog or menu on top (a template name, a property type) answers first.
  if (event.key !== "Escape" || document.querySelector("#modal-root .backdrop, .pop")) return;
  event.preventDefault();
  event.stopPropagation();
  closeSettings();
}

/**
 * Settings, as a page of its own over the document area (the title bar,
 * tabs and sidebar stay; Escape or Close goes back to the note). Opened
 * from the Settings item in the menu bar, or Ctrl ,.
 */
export function openSettings(section: Section = lastSection): void {
  lastSection = section;
  if (!page) {
    const active = document.activeElement as HTMLElement | null;
    const selection = window.getSelection();
    returnTo =
      active && active !== document.body && (active.isContentEditable || active.matches("input, textarea"))
        ? { el: active, range: selection?.rangeCount && active.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null }
        : null;
  }
  // Reopening (another section) is no closing: the caret stays with Settings.
  const keep = returnTo;
  returnTo = null;
  closeSettings();
  returnTo = keep;
  const close = closeSettings;
  const nav = h("nav.set__nav", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings sections" });
  const body = h("div.set__body", { role: "tabpanel", tabindex: "-1" });
  let painted: Section | null = null;
  const paintSection = () => {
    // A repaint of the same section (a swatch, a switch) keeps its scroll
    // position; emptying the body would otherwise send it back to the top.
    const keepScroll = painted === lastSection ? body.scrollTop : 0;
    painted = lastSection;
    clear(nav);
    clear(body);
    // A plugin's section that went away (the plugin turned off): back to Plugins.
    if (lastSection.startsWith("plugin:") && !settingsSectionOf(lastSection.slice(7))) lastSection = "Plugins";
    const plugged = settingsSections();
    const all: { id: Section; label: string; icon: string }[] = [
      ...SECTIONS.map((entry) => ({ id: entry as Section, label: entry as string, icon: SECTION_ICON[entry] })),
      ...plugged.map((section) => ({ id: `plugin:${section.pluginId}` as Section, label: section.title, icon: "lucide:plug" })),
    ];
    for (const [index, { id: entry, label, icon }] of all.entries()) {
      if (index === SECTIONS.length) nav.appendChild(h("div.set__navhead", { text: "Plugin settings" }));
      const on = entry === lastSection;
      nav.appendChild(
        h(
          "button.set__tab",
          {
            role: "tab",
            "aria-selected": on ? "true" : "false",
            class: on ? "is-on" : "",
            tabindex: on ? "0" : "-1",
            onClick: () => {
              lastSection = entry;
              paintSection();
            },
          },
          h("span", { html: iconSvg(icon, 15), "aria-hidden": "true" }),
          label,
        ),
      );
    }
    const inner = h("div.set__inner", {});
    body.appendChild(inner);
    const own = lastSection.startsWith("plugin:") ? settingsSectionOf(lastSection.slice(7)) : undefined;
    if (own) {
      paintSettingsSection(inner, own);
      return;
    }
    inner.appendChild(h("button.btn.btn--small.btn--quiet.set__docs", { text: "Docs", title: `How ${lastSection} works, in the documentation`, onClick: () => openDocs(`settings/${lastSection.toLowerCase()}`) }));
    if (lastSection === "General") paintGeneral(inner, paintSection);
    else if (lastSection === "Appearance") paintAppearance(inner, paintSection);
    else if (lastSection === "Personalization") paintPersonalization(inner, paintSection);
    else if (lastSection === "Templates") void paintTemplates(inner, close, paintSection).then(() => (body.scrollTop = keepScroll));
    else if (lastSection === "Files") paintFiles(inner, paintSection);
    else if (lastSection === "Export") paintExport(inner, paintSection);
    else if (lastSection === "Plugins") paintPlugins(inner, paintSection);
    else paintKeyboard(inner, close);
    body.scrollTop = keepScroll;
  };
  // Up and down walk the sections, as in any vertical tab list.
  nav.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const ids: Section[] = [...SECTIONS, ...settingsSections().map((section) => `plugin:${section.pluginId}` as Section)];
    const at = ids.indexOf(lastSection);
    lastSection = ids[(at + (event.key === "ArrowDown" ? 1 : ids.length - 1)) % ids.length]!;
    paintSection();
    nav.querySelector<HTMLElement>(".is-on")?.focus();
  });
  paintSection();
  // A plugin turned on or off while Settings is open: its section comes or goes from the list.
  stopWatching?.();
  stopWatching = onSettingsSections(() => {
    if (page) paintSection();
  });
  page = h(
    "section#settings-page",
    { role: "region", "aria-label": "Settings" },
    h(
      "header.setp__bar",
      {},
      h("span.setp__icon", { html: iconSvg("lucide:sliders-horizontal", 16), "aria-hidden": "true" }),
      h("h1.setp__title", { text: "Settings" }),
      h("span.set__saved", { text: "Changes are saved as you make them." }),
      h("span.spacer"),
      viewClose("Settings", close),
    ),
    h("div.set", {}, nav, body),
  );
  // In the layout grid, in the document's place: the title bar, the tabs
  // and the sidebar stay exactly where they are.
  (document.getElementById("body") ?? document.body).appendChild(page);
  document.body.classList.add("settings-open");
  document.addEventListener("keydown", onKey, true);
  hooks.changed?.();
  requestAnimationFrame(() => nav.querySelector<HTMLElement>(".is-on")?.focus());
}
