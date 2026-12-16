/**
 * Page properties: typed fields about a page (Obsidian's "properties",
 * its YAML front matter), edited above the page's blocks and queried by
 * Bases.
 *
 * DOM-free: the normaliser, the Markdown front matter writer and the
 * Bases engine all run here. A property's value always has the shape
 * its type says (see `PageProperty` in types.ts), and every conversion
 * between types goes through `coerce`, so changing a property from text
 * to a list keeps what can be kept.
 */
import { PROPERTY_TYPES, type DocPage, type PageProperty, type PropertyType } from "./types";

type Value = PageProperty["value"];

/** The value a fresh property of this type starts with. */
export function emptyValue(type: PropertyType): Value {
  switch (type) {
    case "number":
      return null;
    case "list":
      return [];
    case "checkbox":
      return false;
    default:
      return "";
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Converts any value (another type's, or something read from a file) into this type. */
export function coerce(value: unknown, type: PropertyType): Value {
  switch (type) {
    case "number": {
      if (typeof value === "number") return Number.isFinite(value) ? value : null;
      const parsed = Number(String(Array.isArray(value) ? value[0] ?? "" : value ?? "").trim());
      return String(value ?? "").trim() !== "" && Number.isFinite(parsed) ? parsed : null;
    }
    case "checkbox":
      if (typeof value === "boolean") return value;
      return /^(true|yes|1|on|x|done)$/i.test(String(value ?? "").trim());
    case "list":
      if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
      return String(value ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    case "date": {
      const text = String(value ?? "").trim();
      if (ISO_DATE.test(text)) return text;
      const parsed = text ? new Date(text) : null;
      return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : "";
    }
    default:
      if (Array.isArray(value)) return value.join(", ");
      return value === null || value === undefined ? "" : String(value);
  }
}

/** A property as text, for a table cell, a search or a sort key. */
export function displayValue(property: PageProperty): string {
  const { value, type } = property;
  if (type === "checkbox") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  return value === null || value === undefined ? "" : String(value);
}

/** Guesses a type from a raw value, for properties read from Markdown front matter. */
export function inferType(value: unknown): PropertyType {
  if (typeof value === "boolean") return "checkbox";
  if (typeof value === "number") return "number";
  if (Array.isArray(value)) return "list";
  if (typeof value === "string" && ISO_DATE.test(value.trim())) return "date";
  return "text";
}

/** Reads the properties of a page from disk: drops nameless and duplicate keys, fixes shapes. */
export function normalizeProperties(raw: unknown): PageProperty[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PageProperty[] = [];
  for (const entry of raw) {
    const record = (entry ?? {}) as Record<string, unknown>;
    const key = typeof record.key === "string" ? record.key.trim() : "";
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    const type = PROPERTY_TYPES.includes(record.type as PropertyType) ? (record.type as PropertyType) : inferType(record.value);
    out.push({ key, type, value: coerce(record.value, type) });
  }
  return out;
}

/** A page's property by name, case-insensitively. */
export function propertyOf(page: DocPage, key: string): PageProperty | undefined {
  const wanted = key.trim().toLowerCase();
  return page.properties.find((property) => property.key.toLowerCase() === wanted);
}

/** Every property name used in a set of pages, with the type most pages give it. */
export function propertyKeys(pages: DocPage[]): { key: string; type: PropertyType }[] {
  const found = new Map<string, { key: string; votes: Map<PropertyType, number> }>();
  for (const page of pages) {
    for (const property of page.properties) {
      const id = property.key.toLowerCase();
      const entry = found.get(id) ?? { key: property.key, votes: new Map() };
      entry.votes.set(property.type, (entry.votes.get(property.type) ?? 0) + 1);
      found.set(id, entry);
    }
  }
  return [...found.values()].map(({ key, votes }) => ({
    key,
    type: [...votes.entries()].sort((a, b) => b[1] - a[1])[0]![0],
  }));
}
