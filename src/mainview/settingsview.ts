/**
 * Settings (File › Settings, Ctrl ,): one dialog with a section list on
 * the left and the section on the right.
 *
 *   General      new notes and pages, drafts (hot exit), reopening the
 *                last session's tabs
 *   Appearance   theme (System, Light, Dark), interface zoom, page width
 *   Templates    customise, hide or restore the built-ins; your own
 *                templates: new, edit, delete
 *   Files        the folder the Files tab shows (the vault)
 *   Plugins      turn plugins on and off, reload them
 *   Keyboard     the shortcut list
 *
 * Every control saves as soon as it changes (there is no OK button), via
 * `changeSettings`; the listeners in index.ts apply theme and zoom.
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
import { allTemplates, TEMPLATE_CATEGORIES, templateSource, type NoteTemplate } from "../shared/notetemplates";
import { THEME_PREFERENCES, type ThemePreference, type UserTemplateInfo } from "../shared/types";
import { clear, h, modal, toast } from "./dom";
import { installedPlugins, reloadPlugins, setPluginEnabled } from "./plugins/host";
import { changeSettings, settings } from "./settings";
import { file, rpc } from "./state";

const SECTIONS = ["General", "Appearance", "Templates", "Files", "Plugins", "Keyboard"] as const;
type Section = (typeof SECTIONS)[number];

const SECTION_ICON: Record<Section, string> = {
  General: "lucide:sliders-horizontal",
  Appearance: "lucide:palette",
  Templates: "lucide:layout-grid",
  Files: "lucide:folder-open",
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
  select.value = value;
  select.addEventListener("change", () => change(select.value as T));
  return select;
}

function toggle(on: boolean, change: (on: boolean) => void, label: string): HTMLElement {
  const box = h("input.switch", { type: "checkbox", role: "switch", "aria-label": label }) as HTMLInputElement;
  box.checked = on;
  box.addEventListener("change", () => change(box.checked));
  return box;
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
      const result = await rpc.saveTemplate({ doc, name: title });
      if (!result.path) {
        toast(result.message || "The template could not be saved", "error");
        return;
      }
      await editTemplate(result.path, title, close);
    };
    name.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Enter") void accept();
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

  const templateOptions: [string, string][] = [
    ...allTemplates().map((template): [string, string] => [template.id, template.name]),
    ...own.map((info): [string, string] => [info.path, `${info.name} (yours)`]),
  ];

  body.append(
    h("h2.set__title", { text: "Templates" }),
    row(
      "New notes start from",
      "What Ctrl N makes without asking. File › New note from template… always asks.",
      selectOf(templateOptions, settings().defaultTemplate, (value) => void changeSettings({ defaultTemplate: value })),
    ),
    row(
      "New pages select",
      "The template picked first when you add a page.",
      selectOf(templateOptions, settings().defaultPageTemplate, (value) => void changeSettings({ defaultPageTemplate: value })),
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
    body.appendChild(h("h3.set__sub", { text: `Built-in · ${category}` }));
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

function paintGeneral(body: HTMLElement): void {
  body.append(
    h("h2.set__title", { text: "General" }),
    row(
      "Keep unsaved work as drafts",
      "Like Sublime's hot exit: changes are kept between runs without saving the file; Ctrl S still writes the file. Takes effect at the next start.",
      toggle(settings().drafts, (on) => void changeSettings({ drafts: on }), "Keep drafts"),
    ),
    row(
      "Reopen last session's tabs",
      "At start, the notes that were open last time come back in their tabs, on the page they were on. Unsaved ones come back from their drafts.",
      toggle(settings().reopenSession, (on) => void changeSettings({ reopenSession: on }), "Reopen last session's tabs"),
    ),
  );
}

function paintAppearance(body: HTMLElement): void {
  const zoom = h("input", { type: "range", min: "70", max: "160", step: "5", value: String(Math.round(settings().uiZoom * 100)) }) as HTMLInputElement;
  const zoomLabel = h("span.set__value", { text: `${zoom.value}%` });
  zoom.addEventListener("input", () => (zoomLabel.textContent = `${zoom.value}%`));
  zoom.addEventListener("change", () => void changeSettings({ uiZoom: Number(zoom.value) / 100 }));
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
  );
}

function paintFiles(body: HTMLElement, repaint: () => void): void {
  const folder = h("code.set__path", { text: settings().vaultFolder || "~/Noter" });
  body.append(
    h("h2.set__title", { text: "Files" }),
    row(
      "Vault folder",
      "The folder the Files tab shows. Point it at an Obsidian vault to work on its Markdown notes.",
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

function paintPlugins(body: HTMLElement, repaint: () => void): void {
  body.append(h("h2.set__title", { text: "Plugins" }));
  const list = h("div.set__list", {});
  for (const record of installedPlugins()) {
    const plugin = record.plugin;
    list.appendChild(
      h(
        "div.set__item",
        { class: record.active ? "" : "is-off" },
        h("span.set__item-icon", { html: iconSvg("lucide:plug", 16), "aria-hidden": "true" }),
        h(
          "div.set__item-text",
          {},
          h("div.set__item-name", {}, plugin?.name ?? record.id, h("span.chip.chip--quiet", { text: record.origin === "builtin" ? "built in" : "yours" })),
          h("div.set__item-desc", { text: record.error ? `Failed: ${record.error}` : plugin?.description ?? "" }),
        ),
        toggle(record.active, (on) => void setPluginEnabled(record.id, on).then(repaint), `Turn ${record.id} on or off`),
      ),
    );
  }
  if (!list.childElementCount) list.appendChild(h("div.set__empty", { text: "No plugins are loaded." }));
  body.append(
    list,
    h(
      "div.set__actions",
      {},
      h("button.btn", { text: "Reload plugins", onClick: () => void reloadPlugins().then(repaint) }),
    ),
    h("p.set__note", { text: "Add your own in ~/Noter/plugins. Start one with:  noter generate plugin my-plugin  (see docs/PLUGINS.md)." }),
  );
}

function paintKeyboard(body: HTMLElement, close: () => void): void {
  body.append(
    h("h2.set__title", { text: "Keyboard" }),
    h("p.set__note", { text: "Every command is in the command palette (Ctrl Shift P), with its shortcut beside it." }),
    h("div.set__actions", {}, h("button.btn", { text: "Show every shortcut", onClick: () => { close(); hooks.shortcuts(); } })),
  );
}

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

let lastSection: Section = "General";
let page: HTMLElement | null = null;

export function settingsOpen(): boolean {
  return page !== null;
}

/** Closes the Settings page, back to the note. */
export function closeSettings(): void {
  if (!page) return;
  page.remove();
  page = null;
  document.removeEventListener("keydown", onKey, true);
  document.body.classList.remove("settings-open");
  hooks.changed?.();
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
  closeSettings();
  const close = closeSettings;
  const nav = h("nav.set__nav", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings sections" });
  const body = h("div.set__body", { role: "tabpanel", tabindex: "-1" });
  const paintSection = () => {
    clear(nav);
    clear(body);
    for (const entry of SECTIONS) {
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
          h("span", { html: iconSvg(SECTION_ICON[entry], 15), "aria-hidden": "true" }),
          entry,
        ),
      );
    }
    const inner = h("div.set__inner", {});
    body.appendChild(inner);
    if (lastSection === "General") paintGeneral(inner);
    else if (lastSection === "Appearance") paintAppearance(inner);
    else if (lastSection === "Templates") void paintTemplates(inner, close, paintSection);
    else if (lastSection === "Files") paintFiles(inner, paintSection);
    else if (lastSection === "Plugins") paintPlugins(inner, paintSection);
    else paintKeyboard(inner, close);
  };
  // Up and down walk the sections, as in any vertical tab list.
  nav.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const at = SECTIONS.indexOf(lastSection);
    lastSection = SECTIONS[(at + (event.key === "ArrowDown" ? 1 : SECTIONS.length - 1)) % SECTIONS.length]!;
    paintSection();
    nav.querySelector<HTMLElement>(".is-on")?.focus();
  });
  paintSection();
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
      h("button.btn", { text: "Close", title: "Back to the note (Esc)", onClick: close }),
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
