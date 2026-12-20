/**
 * Plugins' own sections of Settings (`api.registerSettings`,
 * docs/PLUGINS.md, Settings): a plugin describes its settings as fields
 * (toggles, text, numbers, choices) and Settings draws them, under
 * "Plugins" in its list, with the look and behaviour of Settings' own
 * rows. Each control saves as it changes, into the plugin's settings
 * (`api.settings`), and the plugin hears it (`settings.onChange`).
 */
import { h } from "../dom";
import type { PluginSettingsSpec, SettingField } from "./api";

export interface SettingsSection {
  /** The plugin's id. */
  pluginId: string;
  /** The section's name in Settings' list. */
  title: string;
  spec: PluginSettingsSpec;
  /** The plugin's settings store. */
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

const sections: SettingsSection[] = [];
const listeners = new Set<() => void>();

export function registerSettingsSection(section: SettingsSection): () => void {
  sections.push(section);
  for (const listener of listeners) listener();
  return () => {
    const at = sections.indexOf(section);
    if (at === -1) return;
    sections.splice(at, 1);
    for (const listener of listeners) listener();
  };
}

/** Every plugin's section, by title. */
export function settingsSections(): SettingsSection[] {
  return [...sections].sort((a, b) => a.title.localeCompare(b.title));
}

export function settingsSectionOf(pluginId: string): SettingsSection | undefined {
  return sections.find((section) => section.pluginId === pluginId);
}

/** Called when a section comes or goes (Settings redraws its list). */
export function onSettingsSections(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The default a field gives, for `settings.get` without a stored value. */
export function fieldDefault(spec: PluginSettingsSpec | undefined, key: string): unknown {
  return spec?.fields.find((field) => field.key === key)?.default;
}

/** A stored value as its field's type, or the field's default when it is not one. */
function valueOf(field: SettingField, raw: unknown): unknown {
  switch (field.type) {
    case "toggle":
      return typeof raw === "boolean" ? raw : field.default;
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) ? raw : field.default;
    case "select":
      return typeof raw === "string" && field.options.some((option) => option.value === raw) ? raw : field.default;
    default:
      return typeof raw === "string" ? raw : field.default;
  }
}

function control(section: SettingsSection, field: SettingField, id: string): HTMLElement {
  const value = valueOf(field, section.get(field.key));
  if (field.type === "toggle") {
    const box = h("input.switch", { id, type: "checkbox", role: "switch", "aria-label": field.label }) as HTMLInputElement;
    box.checked = value as boolean;
    box.addEventListener("change", () => section.set(field.key, box.checked));
    return box;
  }
  if (field.type === "select") {
    const select = h("select", { id }, ...field.options.map((option) => h("option", { value: option.value, text: option.label }))) as HTMLSelectElement;
    select.value = value as string;
    select.addEventListener("change", () => section.set(field.key, select.value));
    return select;
  }
  if (field.type === "number") {
    const input = h("input.set__number", { id, type: "number" }) as HTMLInputElement;
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.step !== undefined) input.step = String(field.step);
    input.value = String(value);
    input.addEventListener("change", () => {
      let next = Number(input.value);
      if (!Number.isFinite(next) || input.value.trim() === "") next = field.default;
      if (field.min !== undefined) next = Math.max(field.min, next);
      if (field.max !== undefined) next = Math.min(field.max, next);
      input.value = String(next);
      section.set(field.key, next);
    });
    return input;
  }
  const input = (field.multiline ? h("textarea", { id, rows: "4" }) : h("input", { id, type: "text" })) as HTMLInputElement | HTMLTextAreaElement;
  input.placeholder = field.placeholder ?? "";
  input.value = value as string;
  input.addEventListener("change", () => section.set(field.key, input.value));
  return input;
}

/** The section's rows, as Settings' own: a label and a hint on the left, the control on the right. */
export function paintSettingsSection(body: HTMLElement, section: SettingsSection): void {
  body.append(h("h2.set__title", { text: section.title }));
  if (section.spec.description) body.append(h("p.set__note", { text: section.spec.description }));
  for (const field of section.spec.fields) {
    const id = `set-plugin-${section.pluginId}-${field.key}`.replace(/[^\w-]+/g, "-");
    let made: HTMLElement;
    try {
      made = control(section, field, id);
    } catch (error) {
      made = h("span.set__hint", { text: `This setting could not be shown: ${error instanceof Error ? error.message : String(error)}` });
    }
    body.append(
      h(
        "div.set__row",
        { dataset: { setting: field.key } },
        h("div.set__label", {}, h("label", { text: field.label, for: id }), field.hint ? h("div.set__hint", { text: field.hint }) : null),
        h("div.set__control", {}, made),
      ),
    );
  }
}
