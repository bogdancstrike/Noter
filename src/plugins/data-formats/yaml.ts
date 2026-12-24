/**
 * JSON ↔ YAML for the data-formats plugin.
 *
 * `toYaml` writes any JSON value as block-style YAML, quoting a string
 * only when it would otherwise read as something else (true, 12, null,
 * a key, a comment) and writing multi-line strings as `|` blocks.
 *
 * `parseYaml` reads a documented subset, enough for configuration
 * files: block mappings and sequences, plain, single- and double-quoted
 * scalars, `|` and `>` block scalars, flow `[…]` and `{…}`, comments,
 * one optional `---`. Anchors, aliases, tags, complex keys and several
 * documents are refused with a clear error rather than misread.
 * DOM-free, tested in yaml.test.ts.
 */
import { ExactNumber, isObject, nodeOf, numberOf, readJson, valueOf, writeJson, type Json } from "../json-tools/exact";

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

const RESERVED = /^(?:true|false|yes|no|on|off|y|n|null|~)$/i;
const NUMBERISH = /^[-+]?(?:\d|\.\d|\.(?:inf|nan)$)|^0[box]|^\.(?:inf|nan)$/i;

/** Characters YAML does not print, or takes for a line break. */
const UNPRINTED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]|\p{Surrogate}/u;

/** A string in double quotes, what YAML would not print escaped. */
function quoted(text: string): string {
  return JSON.stringify(text).replace(new RegExp(UNPRINTED, "gu"), (ch) => (ch.length > 1 ? ch : `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`));
}

/** Whether a string can be written without quotes and still read back as that string. */
export function isPlainSafe(text: string): boolean {
  if (text === "" || text !== text.trim()) return false;
  if (RESERVED.test(text) || NUMBERISH.test(text)) return false;
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(text)) return false;
  // "=" and "<<" are YAML's own words, and "..." ends its text.
  if (/: |:$| #|^(?:=|<<|\.\.\.)$|^\.\.\.\s/.test(text) || UNPRINTED.test(text)) return false;
  return true;
}

export function yamlScalar(value: null | boolean | number | ExactNumber | string): string {
  if (value === null) return "null";
  if (value instanceof ExactNumber) return value.text;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("JSON has no Infinity or NaN");
    return String(value);
  }
  if (typeof value === "boolean") return String(value);
  return isPlainSafe(value) ? value : quoted(value);
}

/** A multi-line string that a `|` block can carry exactly. One that starts with a break or a space cannot: a block's indentation is that of its first words. */
function blockable(text: string): boolean {
  return text.includes("\n") && !/^\s/.test(text) && !UNPRINTED.test(text.replace(/[\n\t]/g, "")) && !/\n\n$/.test(text) && !/[^\S\n](?:\n|$)/.test(text);
}

function block(text: string, pad: string): string {
  const head = text.endsWith("\n") ? "|" : "|-";
  const body = text.replace(/\n$/, "").split("\n").map((line) => (line ? pad + line : ""));
  return [head, ...body].join("\n");
}

/** The lines of a value as YAML, at `indent` spaces. */
function lines(value: Json, indent: number): string[] {
  const pad = " ".repeat(indent);
  if (Array.isArray(value)) {
    if (!value.length) return [`${pad}[]`];
    const out: string[] = [];
    for (const item of value) {
      if ((Array.isArray(item) || isObject(item)) && (Array.isArray(item) ? item.length : Object.keys(item).length)) {
        const child = lines(item, indent + 2);
        child[0] = `${pad}- ${child[0]!.slice(indent + 2)}`;
        out.push(...child);
      } else out.push(`${pad}- ${inline(item, indent + 2)}`);
    }
    return out;
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (!keys.length) return [`${pad}{}`];
    const out: string[] = [];
    for (const key of keys) {
      const item = value[key]!;
      const name = isPlainSafe(key) ? key : quoted(key);
      if ((Array.isArray(item) || isObject(item)) && (Array.isArray(item) ? item.length : Object.keys(item).length)) {
        out.push(`${pad}${name}:`, ...lines(item, indent + 2));
      } else out.push(`${pad}${name}: ${inline(item, indent + 2)}`);
    }
    return out;
  }
  // Alone it is quoted: a block needs an indentation, and "---" at a line's start ends the text.
  return [pad + (typeof value === "string" ? yamlScalar(value) : inline(value, indent))];
}

/** A scalar, an empty collection, or a `|` block, for after "key: " or "- ". */
function inline(value: Json, indent: number): string {
  if (Array.isArray(value)) return "[]";
  if (isObject(value)) return "{}";
  if (typeof value === "string" && blockable(value)) return block(value, " ".repeat(indent));
  return yamlScalar(value);
}

export function toYaml(value: Json): string {
  return `${lines(value, 0).join("\n")}\n`;
}

/** JSON text → YAML text. */
export function jsonToYaml(json: string): string {
  let value: Json;
  try {
    value = valueOf(readJson(json));
  } catch (error) {
    throw new Error(`Invalid JSON: ${(error as Error).message}`);
  }
  return toYaml(value);
}

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

interface Line {
  /** 1-based, for errors. */
  number: number;
  indent: number;
  /** Without the indentation, comment or trailing spaces. */
  text: string;
  /** As written (for block scalars). */
  raw: string;
}

function fail(line: Line | number, message: string): never {
  throw new Error(`YAML line ${typeof line === "number" ? line : line.number}: ${message}`);
}

/** Cuts a `#` comment off a line, minding quotes. */
export function stripComment(text: string): string {
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === "'" && quote === "'" && text[i + 1] === "'") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      if (i === 0 || /[\s:[{,-]/.test(text[i - 1]!)) quote = ch;
    } else if (ch === "#" && (i === 0 || /[ \t]/.test(text[i - 1]!))) return text.slice(0, i).trimEnd();
  }
  return text.trimEnd();
}

function readLines(source: string): Line[] {
  const out: Line[] = [];
  let started = false;
  source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((raw, index) => {
      const number = index + 1;
      const indentation = /^[ \t]*/.exec(raw)![0];
      if (indentation.includes("\t") && raw.trim()) fail(number, "tabs cannot indent YAML");
      const text = stripComment(raw.slice(indentation.length));
      // Marks of the whole text only at a line's start: indented they are words of a value.
      if (!indentation && /^(?:---|\.\.\.)(?:\s|$)/.test(text)) {
        if (started || text.startsWith("...")) fail(number, "only one document is supported");
        started = true;
        if (text.slice(3).trim()) fail(number, "content after --- is not supported");
        return;
      }
      if (!indentation && /^%/.test(text)) fail(number, "directives are not supported");
      if (text) started = true;
      out.push({ number, indent: indentation.length, text, raw });
    });
  return out;
}

class Reader {
  i = 0;
  constructor(readonly lines: Line[]) {}

  /** The next line with content, skipping blank ones. */
  peek(): Line | undefined {
    while (this.i < this.lines.length && !this.lines[this.i]!.text) this.i++;
    return this.lines[this.i];
  }

  value(indent: number): Json {
    const line = this.peek();
    if (!line) return null;
    if (line.indent < indent) return null;
    if (isSequenceItem(line.text)) return this.sequence(line.indent);
    if (keyOf(line) !== null) return this.mapping(line.indent);
    this.i++;
    const value = scalar(line.text, line);
    const extra = this.peek();
    if (extra && extra.indent >= indent) fail(extra, "unexpected content after a value");
    return value;
  }

  sequence(indent: number): Json[] {
    const out: Json[] = [];
    for (let line = this.peek(); line && line.indent === indent && isSequenceItem(line.text); line = this.peek()) {
      const rest = line.text.slice(1).trimStart();
      if (!rest) {
        this.i++;
        const next = this.peek();
        out.push(next && next.indent > indent ? this.value(indent + 1) : null);
        continue;
      }
      const offset = line.text.length - rest.length;
      if (isSequenceItem(rest) || keyOf({ ...line, text: rest }) !== null) {
        // "- key: value" or "- - x": the rest starts a collection at its own column.
        this.lines[this.i] = { ...line, indent: indent + offset, text: rest };
        out.push(this.value(indent + offset));
        continue;
      }
      this.i++;
      out.push(this.afterIndicator(rest, line, indent));
    }
    const stray = this.peek();
    if (stray && stray.indent > indent) fail(stray, "bad indentation");
    return out;
  }

  mapping(indent: number): { [key: string]: Json } {
    const out: { [key: string]: Json } = Object.create(null);
    for (let line = this.peek(); line && line.indent === indent; line = this.peek()) {
      const found = keyOf(line);
      if (found === null) fail(line, isSequenceItem(line.text) ? "a list item where a key was expected" : "expected “key: value”");
      const { key, rest } = found;
      if (Object.hasOwn(out, key)) fail(line, `the key “${key}” is repeated`);
      this.i++;
      if (rest) {
        out[key] = this.afterIndicator(rest, line, indent);
        continue;
      }
      const next = this.peek();
      if (next && next.indent > indent) out[key] = this.value(next.indent);
      else if (next && next.indent === indent && isSequenceItem(next.text)) out[key] = this.sequence(indent);
      else out[key] = null;
    }
    const stray = this.peek();
    if (stray && stray.indent > indent) fail(stray, "bad indentation");
    return out;
  }

  /** What follows "key:" or "- " on the same line: a block scalar or a scalar. */
  afterIndicator(rest: string, line: Line, indent: number): Json {
    const header = /^([|>])([+-]?)$/.exec(rest);
    if (header) return this.blockScalar(header[1] === ">", header[2] ?? "", indent);
    return scalar(rest, line);
  }

  blockScalar(folded: boolean, chomp: string, indent: number): string {
    const body: string[] = [];
    while (this.i < this.lines.length) {
      const line = this.lines[this.i]!;
      if (line.raw.trim() && line.indent <= indent) break;
      body.push(line.raw);
      this.i++;
    }
    const used = body.filter((raw) => raw.trim());
    const cut = used.length ? Math.min(...used.map((raw) => /^ */.exec(raw)![0].length)) : 0;
    const texts = body.map((raw) => raw.slice(cut));
    let trailing = 0;
    while (trailing < texts.length && !texts[texts.length - 1 - trailing]!.trim()) trailing++;
    const content = texts.slice(0, texts.length - trailing);
    let text = folded ? fold(content) : content.join("\n");
    if (!content.length) return "";
    if (chomp === "+") text += "\n".repeat(trailing + 1);
    else if (chomp !== "-") text += "\n";
    return text;
  }
}

/** Folded (`>`) lines: joined with spaces; blank lines and more-indented lines keep their breaks. */
function fold(lines: string[]): string {
  let out = "";
  lines.forEach((line, i) => {
    if (i === 0) out = line;
    else if (!line.trim()) out += "\n";
    else if (out.endsWith("\n")) out += line;
    else if (/^\s/.test(line) || /^\s/.test(lines[i - 1]!)) out += `\n${line}`;
    else out += ` ${line}`;
  });
  return out;
}

function isSequenceItem(text: string): boolean {
  return text === "-" || text.startsWith("- ");
}

/** "key: rest" → the key and the rest; null when the line is not a mapping entry. */
function keyOf(line: Line): { key: string; rest: string } | null {
  const text = line.text;
  if (text.startsWith("? ")) fail(line, "complex keys are not supported");
  let key: string;
  let after: string;
  if (text.startsWith('"') || text.startsWith("'")) {
    const end = quotedEnd(text);
    if (end === -1) return null;
    after = text.slice(end);
    if (!/^\s*:(?:\s|$)/.test(after)) return null;
    key = scalar(text.slice(0, end), line) as string;
    after = after.replace(/^\s*:/, "");
  } else {
    const match = /^([^\s#][^]*?)\s*:(?:\s+|$)/.exec(text);
    if (!match || /^[[{]/.test(text)) return null;
    key = match[1]!;
    after = text.slice(match[0].length);
  }
  return { key, rest: after.trim() };
}

/** The index just after a quoted string that starts `text`, or -1. */
function quotedEnd(text: string): number {
  const quote = text[0]!;
  for (let i = 1; i < text.length; i++) {
    if (quote === '"' && text[i] === "\\") i++;
    else if (text[i] === quote) {
      if (quote === "'" && text[i + 1] === "'") i++;
      else return i + 1;
    }
  }
  return -1;
}

function scalar(text: string, line: Line): Json {
  if (/^[&*!]/.test(text)) fail(line, "anchors, aliases and tags are not supported");
  if (text.startsWith("[") || text.startsWith("{")) {
    const flow = new Flow(text, line);
    const value = flow.value();
    flow.end();
    return value;
  }
  if (text.startsWith('"') || text.startsWith("'")) {
    const end = quotedEnd(text);
    if (end !== text.length) fail(line, "a quoted string must end the value");
    return unquote(text, line);
  }
  return plain(text);
}

const ESCAPES: Record<string, string> = {
  "0": "\0",
  a: String.fromCharCode(7),
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: String.fromCharCode(27),
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: String.fromCharCode(0x85),
  _: String.fromCharCode(0xa0),
  L: String.fromCharCode(0x2028),
  P: String.fromCharCode(0x2029),
};

function unquote(text: string, line: Line): string {
  if (text.startsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  return text.slice(1, -1).replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[\s\S])/g, (whole, body: string) => {
    if (body.length > 1) return String.fromCodePoint(Number.parseInt(body.slice(1), 16));
    const known = ESCAPES[body];
    if (known === undefined) fail(line, `unknown escape ${whole}`);
    return known;
  });
}

/** A plain scalar: null, a boolean, a number, or the text itself. */
export function plain(text: string): Json {
  const value = text.trim();
  if (value === "" || value === "~" || /^null$/i.test(value)) return null;
  if (/^true$/i.test(value)) return true;
  if (/^false$/i.test(value)) return false;
  if (/^[-+]?(?:0|[1-9][\d_]*)$/.test(value)) return decimal(value);
  if (/^0(?:x[0-9a-f]+|o[0-7]+)$/i.test(value)) return numberOf(String(BigInt(value.toLowerCase())));
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value)) return decimal(value);
  return value;
}

/** A number as YAML may write it (+5, 1_000, .5, 5., 007), as JSON writes it. */
function decimal(text: string): number | ExactNumber {
  const clean = text.replace(/_|^\+/g, "").replace(/^(-?)0+(?=\d)/, "$1").replace(/^(-?)\./, "$10.").replace(/\.(?=e|$)/i, "");
  return numberOf(clean);
}

/** Flow collections: [a, b] and {k: v}, nested. */
class Flow {
  at = 0;
  constructor(
    readonly text: string,
    readonly line: Line,
  ) {}

  space(): void {
    while (/\s/.test(this.text[this.at] ?? "")) this.at++;
  }

  end(): void {
    this.space();
    if (this.at < this.text.length) fail(this.line, `unexpected “${this.text.slice(this.at)}”`);
  }

  value(): Json {
    this.space();
    const ch = this.text[this.at];
    if (ch === "[") return this.list();
    if (ch === "{") return this.map();
    if (ch === '"' || ch === "'") {
      const end = quotedEnd(this.text.slice(this.at));
      if (end === -1) fail(this.line, "an unclosed quote");
      const quoted = this.text.slice(this.at, this.at + end);
      this.at += end;
      return unquote(quoted, this.line);
    }
    const start = this.at;
    while (this.at < this.text.length && !/[,\]}]/.test(this.text[this.at]!) && !(this.text[this.at] === ":" && /\s/.test(this.text[this.at + 1] ?? " "))) this.at++;
    const raw = this.text.slice(start, this.at).trim();
    if (/^[&*!]/.test(raw)) fail(this.line, "anchors, aliases and tags are not supported");
    return plain(raw);
  }

  list(): Json[] {
    this.at++;
    const out: Json[] = [];
    for (;;) {
      this.space();
      if (this.text[this.at] === "]") {
        this.at++;
        return out;
      }
      out.push(this.value());
      this.space();
      const ch = this.text[this.at];
      if (ch === ",") this.at++;
      else if (ch !== "]") fail(this.line, "expected “,” or “]”");
    }
  }

  map(): { [key: string]: Json } {
    this.at++;
    const out: { [key: string]: Json } = Object.create(null);
    for (;;) {
      this.space();
      if (this.text[this.at] === "}") {
        this.at++;
        return out;
      }
      const key = this.value();
      this.space();
      if (this.text[this.at] !== ":") fail(this.line, "expected “:” in a flow mapping");
      this.at++;
      if (Object.hasOwn(out, String(key))) fail(this.line, `the key “${String(key)}” is repeated`);
      out[String(key)] = this.value();
      this.space();
      const ch = this.text[this.at];
      if (ch === ",") this.at++;
      else if (ch !== "}") fail(this.line, "expected “,” or “}”");
    }
  }
}

/** Reads YAML (the subset above) into a JSON value. */
export function parseYaml(source: string): Json {
  const reader = new Reader(readLines(source));
  const first = reader.peek();
  if (!first) return null;
  const value = reader.value(first.indent);
  const rest = reader.peek();
  if (rest) fail(rest, "bad indentation");
  return value;
}

/** YAML text → JSON text (two-space indented). */
export function yamlToJson(source: string): string {
  return writeJson(nodeOf(parseYaml(source)), 2);
}
