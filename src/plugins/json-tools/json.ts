/** JSON formatting and checking for the json-tools plugin. Pure, DOM-free. */

export interface JsonCheck {
  ok: boolean;
  message: string;
  /** 1-based, when the engine says where. */
  line?: number;
  column?: number;
}

/** Where a parse error is, from the engine's message (V8: "at position 12"; JSC says less). */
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

function parse(text: string): unknown {
  const check = checkJson(text);
  if (!check.ok) throw new Error(check.message);
  return JSON.parse(text);
}

/** Pretty-prints JSON; throws with a readable message when it is not valid. */
export function formatJson(text: string, indent: number | string = 2): string {
  const trailing = text.endsWith("\n") ? "\n" : "";
  return JSON.stringify(parse(text), null, indent) + trailing;
}

export function minifyJson(text: string): string {
  return JSON.stringify(parse(text));
}

/** Sorts every object's keys, recursively, and pretty-prints. */
export function sortJsonKeys(text: string, indent: number | string = 2): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.keys(value as Record<string, unknown>)
          .sort()
          .map((key) => [key, sort((value as Record<string, unknown>)[key])]),
      );
    }
    return value;
  };
  const trailing = text.endsWith("\n") ? "\n" : "";
  return JSON.stringify(sort(parse(text)), null, indent) + trailing;
}

/** An array of flat objects as rows (header first), for turning JSON into a table. */
export function jsonToRows(text: string): string[][] {
  const value = parse(text);
  const items = Array.isArray(value) ? value : [value];
  const keys: string[] = [];
  for (const item of items) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const key of Object.keys(item)) if (!keys.includes(key)) keys.push(key);
    }
  }
  if (!keys.length) throw new Error("Expected an object or an array of objects");
  const show = (cell: unknown) => (cell === null || cell === undefined ? "" : typeof cell === "object" ? JSON.stringify(cell) : String(cell));
  return [keys, ...items.map((item) => keys.map((key) => show((item as Record<string, unknown>)?.[key])))];
}
