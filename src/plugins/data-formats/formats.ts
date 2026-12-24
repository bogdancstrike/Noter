/**
 * Small conversions for the data-formats plugin: JSON → TypeScript
 * interfaces, query strings ↔ JSON, and text ↔ a JSON string literal.
 * DOM-free, tested in formats.test.ts.
 */
import { ExactNumber, isObject, readJson, valueOf, type Json } from "../json-tools/exact";

function parseJson(text: string): Json {
  try {
    return valueOf(readJson(text));
  } catch (error) {
    throw new Error(`Invalid JSON: ${(error as Error).message}`);
  }
}

/* ------------------------------------------------------------------ *
 * JSON → TypeScript
 * ------------------------------------------------------------------ */

/** "first_name" → "FirstName"; "" or a leading digit get a safe name. */
export function pascalName(text: string): string {
  const name = text
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  if (!name) return "Item";
  return /^\d/.test(name) ? `T${name}` : name;
}

/** "categories" → "category", "items" → "item"; for an array's element type. */
export function singular(word: string): string {
  if (/ies$/i.test(word)) return word.slice(0, -3) + "y";
  if (/(ss|us|is)$/i.test(word)) return word;
  if (/s$/i.test(word) && word.length > 1) return word.slice(0, -1);
  return `${word}Item`;
}

class TypeWriter {
  interfaces = new Map<string, string>();

  name(hint: string): string {
    const base = pascalName(hint);
    let name = base;
    for (let n = 2; this.interfaces.has(name); n++) name = `${base}${n}`;
    this.interfaces.set(name, "");
    return name;
  }

  /** The type of a value seen several times (an array's elements, a key across objects). */
  infer(samples: Json[], hint: string): string {
    const types: string[] = [];
    const add = (type: string) => {
      if (!types.includes(type)) types.push(type);
    };
    const objects = samples.filter(isObject);
    const arrays = samples.filter(Array.isArray);
    for (const sample of samples) {
      if (sample === null) add("null");
      else if (typeof sample === "string") add("string");
      else if (typeof sample === "number" || sample instanceof ExactNumber) add("number");
      else if (typeof sample === "boolean") add("boolean");
    }
    if (objects.length) add(this.object(objects, hint));
    if (arrays.length) {
      const items = arrays.flat();
      const inner = items.length ? this.infer(items, singular(hint)) : "unknown";
      add(inner.includes(" | ") ? `(${inner})[]` : `${inner}[]`);
    }
    return types.length ? types.join(" | ") : "unknown";
  }

  object(samples: { [key: string]: Json }[], hint: string): string {
    const name = this.name(hint);
    const keys: string[] = [];
    for (const sample of samples) for (const key of Object.keys(sample)) if (!keys.includes(key)) keys.push(key);
    const fields = keys.map((key) => {
      const present = samples.filter((sample) => Object.prototype.hasOwnProperty.call(sample, key));
      const optional = present.length < samples.length ? "?" : "";
      const label = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
      return `  ${label}${optional}: ${this.infer(present.map((sample) => sample[key]!), key)};`;
    });
    this.interfaces.set(name, `export interface ${name} {\n${fields.join("\n")}${fields.length ? "\n" : ""}}`);
    return name;
  }
}

/** TypeScript interfaces for a JSON value, the outermost named `root`. */
export function jsonToTypescript(json: string, root = "Root"): string {
  const value = parseJson(json);
  const writer = new TypeWriter();
  if (isObject(value)) {
    writer.object([value], root);
    return `${[...writer.interfaces.values()].join("\n\n")}\n`;
  }
  let type: string;
  if (Array.isArray(value)) {
    const inner = value.length ? writer.infer(value, `${root}Item`) : "unknown";
    type = inner.includes(" | ") ? `(${inner})[]` : `${inner}[]`;
  } else type = writer.infer([value], root);
  return [`export type ${root} = ${type};`, ...writer.interfaces.values()].join("\n\n") + "\n";
}

/* ------------------------------------------------------------------ *
 * Query strings
 * ------------------------------------------------------------------ */

function decode(part: string): string {
  try {
    return decodeURIComponent(part.replace(/\+/g, " "));
  } catch {
    throw new Error(`Cannot decode “${part}”`);
  }
}

/**
 * "a=1&b=x+y&a=2" (or a whole URL) → {"a": ["1", "2"], "b": "x y"}.
 * A key seen twice becomes a list; a key with no "=" is "".
 */
export function queryToJson(text: string): string {
  let query = text.trim();
  const mark = query.indexOf("?");
  if (mark !== -1) query = query.slice(mark + 1);
  query = query.replace(/#.*$/, "");
  // No prototype: a parameter may be called "constructor".
  const out: Record<string, string | string[]> = Object.create(null);
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const at = pair.indexOf("=");
    const key = decode(at === -1 ? pair : pair.slice(0, at));
    const value = at === -1 ? "" : decode(pair.slice(at + 1));
    const seen = out[key];
    if (seen === undefined) out[key] = value;
    else if (Array.isArray(seen)) seen.push(value);
    else out[key] = [seen, value];
  }
  if (!Object.keys(out).length) throw new Error("No query parameters found");
  return JSON.stringify(out, null, 2);
}

/** {"a": [1, 2], "b": {"c": "x y"}} → "a=1&a=2&b[c]=x%20y". */
export function jsonToQuery(text: string): string {
  const value = parseJson(text);
  if (!isObject(value)) throw new Error("A query string needs a JSON object");
  const parts: string[] = [];
  const add = (key: string, item: Json) => {
    if (Array.isArray(item)) for (const entry of item) add(key, entry);
    else if (isObject(item)) for (const [inner, entry] of Object.entries(item)) add(`${key}[${inner}]`, entry);
    else parts.push(`${encodeURIComponent(key).replace(/%5B/g, "[").replace(/%5D/g, "]")}=${encodeURIComponent(item === null ? "" : String(item))}`);
  };
  for (const [key, item] of Object.entries(value)) add(key, item);
  return parts.join("&");
}

/* ------------------------------------------------------------------ *
 * JSON string literals
 * ------------------------------------------------------------------ */

/** Text → a JSON string literal, quotes included. */
export function toJsonString(text: string): string {
  return JSON.stringify(text);
}

/** A JSON string literal (with or without its quotes) → the text it holds. */
export function fromJsonString(text: string): string {
  const trimmed = text.trim();
  const quoted = trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed : `"${text}"`;
  try {
    const value = JSON.parse(quoted) as unknown;
    if (typeof value !== "string") throw new Error("not a string");
    return value;
  } catch {
    throw new Error("Not a valid JSON string");
  }
}
