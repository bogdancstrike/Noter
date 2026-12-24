/** JSON formatting and checking for the json-tools plugin. What is written is what was read, only laid out (exact.ts). Pure, DOM-free. */
import { readJson, writeJson, type Node } from "./exact";

export interface JsonCheck {
  ok: boolean;
  message: string;
  /** 1-based, when the engine says where. */
  line?: number;
  column?: number;
}

/** Where a JSON.parse message says the error is (engines word it differently). Exported for the tests. */
export function errorPlace(text: string, message: string): { line: number; column: number } | null {
  const lineCol = /line (\d+) column (\d+)/i.exec(message);
  if (lineCol) return { line: Number(lineCol[1]), column: Number(lineCol[2]) };
  const position = /position (\d+)/i.exec(message);
  if (!position) return null;
  const at = Math.min(Number(position[1]), text.length);
  const before = text.slice(0, at).split("\n");
  return { line: before.length, column: before[before.length - 1]!.length + 1 };
}

export function checkJson(text: string): JsonCheck {
  if (!text.trim()) return { ok: false, message: "Nothing to check: the text is empty" };
  try {
    JSON.parse(text);
    return { ok: true, message: "Valid JSON" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const place = errorPlace(text, message);
    return place
      ? { ok: false, message: `Invalid JSON at line ${place.line}, column ${place.column}: ${message}`, ...place }
      : { ok: false, message: `Invalid JSON: ${message}` };
  }
}

function parse(text: string): Node {
  const check = checkJson(text);
  if (!check.ok) throw new Error(check.message);
  return readJson(text);
}

const trailing = (text: string) => (text.endsWith("\n") ? "\n" : "");

/** Pretty-prints JSON; throws with a readable message when it is not valid. */
export function formatJson(text: string, indent: number | string = 2): string {
  return writeJson(parse(text), indent) + trailing(text);
}

export function minifyJson(text: string): string {
  return writeJson(parse(text));
}

const nameOf = (key: string) => JSON.parse(key) as string;

/** Sorts every object's keys, recursively, and pretty-prints. */
export function sortJsonKeys(text: string, indent: number | string = 2): string {
  const sort = (node: Node): Node => {
    if (typeof node === "string") return node;
    if (Array.isArray(node)) return node.map(sort);
    const named = node.entries.map(([key, value]) => ({ name: nameOf(key), key, value }));
    named.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { entries: named.map(({ key, value }) => [key, sort(value)]) };
  };
  return writeJson(sort(parse(text)), indent) + trailing(text);
}

/** An array of flat objects as rows (header first), for turning JSON into a table. A key written twice in one object has its last value. */
export function jsonToRows(text: string): string[][] {
  const node = parse(text);
  const items = (Array.isArray(node) ? node : [node]).map((item) => new Map(typeof item === "string" || Array.isArray(item) ? [] : item.entries.map(([key, value]) => [nameOf(key), value])));
  const keys = [...new Set(items.flatMap((item) => [...item.keys()]))];
  if (!keys.length) throw new Error("Expected an object or an array of objects");
  const show = (cell: Node | undefined) => (cell === undefined || cell === "null" ? "" : typeof cell === "string" ? (cell.startsWith('"') ? nameOf(cell) : cell) : writeJson(cell));
  return [keys, ...items.map((item) => keys.map((key) => show(item.get(key))))];
}
