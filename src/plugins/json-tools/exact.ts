/**
 * JSON read and written without a change to what it says: a number as long
 * as `1234567890123456789`, a second key of the same name and a string's
 * escapes stay as they are written, which `JSON.parse` and `stringify` do
 * not keep. For the JSON tools and the JSON ↔ YAML conversion. DOM-free;
 * tested in exact.test.ts.
 */
import { JSON_DEPTH } from "../../shared/limits";

/** A piece of JSON: a string, number, `true`, `false` or `null` as written, a list, or an object's keys (as written) and values. */
export type Node = string | Node[] | { entries: [string, Node][] };

/** A number JavaScript has no exact value for, as it is written. */
export class ExactNumber {
  constructor(readonly text: string) {}
  toString(): string {
    return this.text;
  }
}

export type Json = null | boolean | number | ExactNumber | string | Json[] | { [key: string]: Json };

export const isObject = (value: Json): value is { [key: string]: Json } => typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof ExactNumber);

const TOKEN = /[[\]{},:]|"[^"\\]*(?:\\.[^"\\]*)*"|[^\s[\]{},:"]+/g;

/** Reads JSON; throws what `JSON.parse` says of a text that is not. */
export function readJson(text: string): Node {
  JSON.parse(text);
  const top: Node[] = [];
  const open: Node[] = [];
  let key: string | null = null;
  const put = (node: Node) => {
    const inside = open[open.length - 1];
    if (!inside) top.push(node);
    else if (Array.isArray(inside)) inside.push(node);
    else {
      (inside as { entries: [string, Node][] }).entries.push([key!, node]);
      key = null;
    }
  };
  for (const [token] of text.matchAll(TOKEN)) {
    if (token === "[" || token === "{") {
      const node: Node = token === "[" ? [] : { entries: [] };
      put(node);
      if (open.push(node) > JSON_DEPTH) throw new Error(`This JSON is nested more than ${JSON_DEPTH} deep`);
    } else if (token === "]" || token === "}") open.pop();
    else if (token === "," || token === ":") continue;
    else {
      const inside = open[open.length - 1];
      if (key === null && inside && !Array.isArray(inside)) key = token;
      else put(token);
    }
  }
  return top[0]!;
}

/** Writes JSON as `JSON.stringify` lays it out: on one line without an `indent`. */
export function writeJson(node: Node, indent: number | string = 0): string {
  const step = typeof indent === "string" ? indent : " ".repeat(Math.max(0, Math.min(10, Math.floor(indent))));
  const colon = step ? ": " : ":";
  const write = (value: Node, pad: string): string => {
    if (typeof value === "string") return value;
    const inner = pad + step;
    const list = Array.isArray(value);
    const parts = list ? value.map((item) => write(item, inner)) : value.entries.map(([key, item]) => key + colon + write(item, inner));
    const [open, close] = list ? "[]" : "{}";
    if (!parts.length) return `${open}${close}`;
    return step ? `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${pad}${close}` : `${open}${parts.join(",")}${close}`;
  };
  return write(node, "");
}

/** The value a piece of JSON has. Two keys of one name have no such value: it throws. */
export function valueOf(node: Node): Json {
  if (Array.isArray(node)) return node.map(valueOf);
  if (typeof node === "string") return /^[-\d]/.test(node) ? numberOf(node) : (JSON.parse(node) as Json);
  // No prototype: a key may be called "__proto__".
  const out: { [key: string]: Json } = Object.create(null);
  for (const [written, item] of node.entries) {
    const key = JSON.parse(written) as string;
    if (Object.hasOwn(out, key)) throw new Error(`The key “${key}” is repeated`);
    out[key] = valueOf(item);
  }
  return out;
}

/** The JSON of a value. */
export function nodeOf(value: Json): Node {
  if (Array.isArray(value)) return value.map(nodeOf);
  if (value instanceof ExactNumber) return value.text;
  if (isObject(value)) return { entries: Object.entries(value).map(([key, item]) => [JSON.stringify(key), nodeOf(item)]) };
  return JSON.stringify(value);
}

/** A number written as JSON writes them: a plain one when that is the same number, else as written. */
export function numberOf(text: string): number | ExactNumber {
  const value = Number(text);
  return Number.isFinite(value) && digitsOf(String(value)) === digitsOf(text) ? value : new ExactNumber(text);
}

/** What a written number says, however it is written: its sign, its digits without zeros around them, and their power of ten. */
function digitsOf(text: string): string {
  const [, sign, whole, part = "", power = "0"] = /^(-?)(\d+)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(text)!;
  const digits = whole! + part;
  let from = 0;
  while (digits[from] === "0") from++;
  let to = digits.length;
  while (to > from && digits[to - 1] === "0") to--;
  return from === to ? `${sign}0` : `${sign}${digits.slice(from, to)}e${Number(power) - part.length + digits.length - to}`;
}
