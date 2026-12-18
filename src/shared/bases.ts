/**
 * Bases: a live table of pages, filtered, sorted and grouped by their
 * properties (Obsidian's Bases, over the pages of a note instead of the
 * files of a vault).
 *
 * A `base` block stores the query and nothing else; `runBase` works out
 * the rows from the note as it is, every time the block is drawn — in
 * the editor, in the saved file and in the PDF. It is a pure function,
 * DOM-free, and the whole of the semantics lives here:
 *
 * Fields. A filter, a sort, a group or a column names a *field*: a page
 * property by name (case-insensitively), or one of the built-ins below.
 * A page that does not have the property has an empty value for it.
 *
 * Scope. `note` is every page of the note; `subtree` is the pages under
 * `source.pageId` — or under the base's own page when that is null — not
 * counting that page itself, which is usually the index the base sits on.
 *
 * Filters. Joined by `match` (all / any); a filter with no field is
 * ignored, and no filters passes everything.
 *
 *   is, is-not     equal, ignoring case; a list is "is x" when any item is x;
 *                  numbers and dates compare as numbers and dates
 *   contains       substring, ignoring case; a list when any item contains it
 *   empty          missing, "", null or an empty list; not-empty the opposite
 *   gt, lt         numbers (a text that reads as a number counts)
 *   before, after  dates; the value may be `today`
 *   checked        a checkbox that is ticked; unchecked: anything else
 *
 * Search. Every word must appear somewhere in the page's title, path or
 * property values (ignoring case).
 *
 * Sort. By each key in turn, numbers as numbers, dates as dates, text
 * naturally ("ADR-2" before "ADR-10"). Empty values sort last whichever
 * way. Ties keep the note's outline order.
 *
 * Groups. A page goes into the group of its value; a list property puts
 * it into a group per item. Groups are ordered the way the field sorts
 * (descending when the sort names the same field so), and the "No value"
 * group comes last.
 */
import { baseBlock, blockSummary, newPage, pageById, paragraph } from "./document";
import { ancestors, levelOf, subtree } from "./pagetree";
import { displayValue, propertyKeys, propertyOf } from "./properties";
import type {
  BaseBlock,
  BaseFilter,
  BaseOp,
  BaseScope,
  BaseSort,
  BaseView,
  DocPage,
  NoterDoc,
  PageProperty,
  PropertyType,
} from "./types";

/* ------------------------------------------------------------------ *
 * Vocabulary
 * ------------------------------------------------------------------ */

export const BASE_OPS: BaseOp[] = [
  "is",
  "is-not",
  "contains",
  "empty",
  "not-empty",
  "gt",
  "lt",
  "before",
  "after",
  "checked",
  "unchecked",
];

export const BASE_OP_LABEL: Record<BaseOp, string> = {
  is: "is",
  "is-not": "is not",
  contains: "contains",
  empty: "is empty",
  "not-empty": "is not empty",
  gt: "is greater than",
  lt: "is less than",
  before: "is before",
  after: "is after",
  checked: "is checked",
  unchecked: "is not checked",
};

/** Operators that take no value. */
export const VALUELESS_OPS: BaseOp[] = ["empty", "not-empty", "checked", "unchecked"];

/** Operators that make sense for each type, for the filter editor. */
export const OPS_FOR_TYPE: Record<PropertyType, BaseOp[]> = {
  text: ["is", "is-not", "contains", "empty", "not-empty"],
  list: ["contains", "is", "is-not", "empty", "not-empty"],
  number: ["is", "is-not", "gt", "lt", "empty", "not-empty"],
  date: ["is", "before", "after", "empty", "not-empty"],
  checkbox: ["checked", "unchecked"],
};

export const BASE_VIEWS: BaseView[] = ["table", "cards", "board"];
export const BASE_VIEW_LABEL: Record<BaseView, string> = { table: "Table", cards: "Cards", board: "Board" };
export const BASE_SCOPES: BaseScope[] = ["note", "subtree"];

/** Fields every page has, whatever its properties. */
export const BUILTIN_FIELDS = ["title", "path", "level", "blocks", "words"] as const;
export type BuiltinField = (typeof BUILTIN_FIELDS)[number];

export const BUILTIN_LABEL: Record<BuiltinField, string> = {
  title: "Title",
  path: "Path",
  level: "Level",
  blocks: "Blocks",
  words: "Words",
};

const BUILTIN_TYPE: Record<BuiltinField, PropertyType> = {
  title: "text",
  path: "text",
  level: "number",
  blocks: "number",
  words: "number",
};

export function isBuiltin(key: string): key is BuiltinField {
  return (BUILTIN_FIELDS as readonly string[]).includes(key);
}

/* ------------------------------------------------------------------ *
 * Values
 * ------------------------------------------------------------------ */

/** A field's value on one page, with the type it is read as. */
export interface FieldValue {
  type: PropertyType;
  value: PageProperty["value"];
}

function wordCount(page: DocPage): number {
  let words = 0;
  for (const block of page.blocks) {
    if (block.kind === "embed" || block.kind === "base") continue;
    words += blockSummary(block).split(/\s+/).filter(Boolean).length;
  }
  return words;
}

/** The page's place in the tree, "Project › Module › Page". */
export function pagePath(doc: NoterDoc, page: DocPage): string {
  return [...ancestors(doc.pages, page.id), page].map((entry) => entry.title || "Untitled page").join(" › ");
}

export function fieldValue(doc: NoterDoc, page: DocPage, key: string): FieldValue {
  switch (key) {
    case "title":
      return { type: "text", value: page.title };
    case "path":
      return { type: "text", value: pagePath(doc, page) };
    case "level":
      return { type: "number", value: levelOf(page) };
    case "blocks":
      return { type: "number", value: page.blocks.length };
    case "words":
      return { type: "number", value: wordCount(page) };
  }
  const property = propertyOf(page, key);
  return property ? { type: property.type, value: property.value } : { type: "text", value: null };
}

export function isEmptyValue(value: FieldValue["value"]): boolean {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

/** A value as text, for a cell, a search or a group label. */
export function fieldText(field: FieldValue): string {
  if (isEmptyValue(field.value)) return "";
  return displayValue({ key: "", type: field.type, value: field.value });
}

/** The type a field is read as across some pages: built-ins have theirs, properties the commonest. */
export function fieldType(pages: DocPage[], key: string): PropertyType {
  if (isBuiltin(key)) return BUILTIN_TYPE[key];
  return propertyKeys(pages).find((entry) => entry.key.toLowerCase() === key.toLowerCase())?.type ?? "text";
}

export function fieldLabel(key: string): string {
  return isBuiltin(key) ? BUILTIN_LABEL[key] : key;
}

/* ------------------------------------------------------------------ *
 * Filters
 * ------------------------------------------------------------------ */

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  const text = String(Array.isArray(value) ? value[0] ?? "" : value ?? "").trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

function toDate(value: unknown, today: string): string | null {
  const text = String(Array.isArray(value) ? value[0] ?? "" : value ?? "").trim();
  if (!text) return null;
  if (text.toLowerCase() === "today") return today;
  if (ISO_DATE.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function items(field: FieldValue): string[] {
  if (Array.isArray(field.value)) return field.value.map((item) => item.toLowerCase());
  return isEmptyValue(field.value) ? [] : [fieldText(field).toLowerCase()];
}

function equals(field: FieldValue, wanted: string, today: string): boolean {
  if (isEmptyValue(field.value)) return wanted.trim() === "";
  switch (field.type) {
    case "number": {
      const a = toNumber(field.value);
      const b = toNumber(wanted);
      return a !== null && b !== null && a === b;
    }
    case "date":
      return toDate(field.value, today) === toDate(wanted, today);
    case "checkbox":
      return field.value === /^(true|yes|1|on|x|checked|done)$/i.test(wanted.trim());
    default:
      return items(field).includes(wanted.trim().toLowerCase());
  }
}

/** Whether one page's field passes one filter. */
export function passes(field: FieldValue, filter: BaseFilter, today: string): boolean {
  const wanted = filter.value ?? "";
  switch (filter.op) {
    case "is":
      return equals(field, wanted, today);
    case "is-not":
      return !equals(field, wanted, today);
    case "contains": {
      const needle = wanted.trim().toLowerCase();
      return items(field).some((item) => item.includes(needle));
    }
    case "empty":
      return isEmptyValue(field.value);
    case "not-empty":
      return !isEmptyValue(field.value);
    case "gt":
    case "lt": {
      const a = toNumber(field.value);
      const b = toNumber(wanted);
      if (a === null || b === null) return false;
      return filter.op === "gt" ? a > b : a < b;
    }
    case "before":
    case "after": {
      const a = toDate(field.value, today);
      const b = toDate(wanted, today);
      if (!a || !b) return false;
      return filter.op === "before" ? a < b : a > b;
    }
    case "checked":
      return field.value === true;
    case "unchecked":
      return field.value !== true;
  }
}

/* ------------------------------------------------------------------ *
 * Sorting
 * ------------------------------------------------------------------ */

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Compares two non-empty values of one type, ascending. */
function compareValues(a: FieldValue, b: FieldValue, today: string): number {
  const type = a.type === b.type ? a.type : "text";
  switch (type) {
    case "number":
      return (toNumber(a.value) ?? 0) - (toNumber(b.value) ?? 0);
    case "date":
      return (toDate(a.value, today) ?? "").localeCompare(toDate(b.value, today) ?? "");
    case "checkbox":
      return Number(a.value === true) - Number(b.value === true);
    default:
      return collator.compare(fieldText(a), fieldText(b));
  }
}

/** Ascending or descending, with empty values last either way. */
export function compareFields(a: FieldValue, b: FieldValue, dir: "asc" | "desc", today: string): number {
  const emptyA = isEmptyValue(a.value);
  const emptyB = isEmptyValue(b.value);
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  const order = compareValues(a, b, today);
  return dir === "desc" ? -order : order;
}

/* ------------------------------------------------------------------ *
 * Running a base
 * ------------------------------------------------------------------ */

export interface BaseColumn {
  key: string;
  label: string;
  type: PropertyType;
}

export interface BaseRow {
  pageId: string;
  title: string;
  page: DocPage;
  /** One text per column, in the order of `columns`. */
  cells: string[];
}

export interface BaseGroup {
  /** The group's value in lower case ("" for no value); "" too when there is no grouping. */
  key: string;
  label: string;
  rows: BaseRow[];
}

export interface BaseResult {
  groups: BaseGroup[];
  columns: BaseColumn[];
  /** Pages in scope before filtering and search, and pages shown (each once). */
  inScope: number;
  matched: number;
}

export interface RunOptions {
  /** The page the base sits on, for a `subtree` scope with no page of its own. */
  hostPageId?: string | null;
  /** Today as `YYYY-MM-DD`, for `today` in a date filter; tests pin it. */
  today?: string;
}

/** The page a base gathers under: its own source page, or the page it sits on. */
export function scopeRoot(doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null): DocPage | null {
  if (base.source.scope !== "subtree") return null;
  return pageById(doc, base.source.pageId ?? hostPageId ?? null) ?? null;
}

/** The pages a base looks at, before filters. */
export function scopePages(doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null): DocPage[] {
  if (base.source.scope === "note") return doc.pages;
  const root = scopeRoot(doc, base, hostPageId);
  return root ? subtree(doc.pages, root.id).slice(1) : [];
}

/** The columns a base shows: its own list, or the title and every property in scope. */
export function baseColumns(base: BaseBlock, pages: DocPage[]): BaseColumn[] {
  const keys = base.columns.length ? base.columns : ["title", ...propertyKeys(pages).map((entry) => entry.key)];
  return keys.map((key) => ({ key, label: fieldLabel(key), type: fieldType(pages, key) }));
}

function localToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function matchesSearch(doc: NoterDoc, page: DocPage, words: string[]): boolean {
  if (!words.length) return true;
  const haystack = [
    page.title,
    pagePath(doc, page),
    ...page.properties.flatMap((property) => [property.key, displayValue(property)]),
  ]
    .join("\n")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function runBase(doc: NoterDoc, base: BaseBlock, options: RunOptions = {}): BaseResult {
  const today = options.today ?? localToday();
  const scoped = scopePages(doc, base, options.hostPageId ?? null);
  const columns = baseColumns(base, scoped);

  const filters = base.filters.filter((filter) => filter.key.trim());
  const words = base.search.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = scoped.filter((page) => {
    if (filters.length) {
      const results = filters.map((filter) => passes(fieldValue(doc, page, filter.key), filter, today));
      const ok = base.match === "any" ? results.some(Boolean) : results.every(Boolean);
      if (!ok) return false;
    }
    return matchesSearch(doc, page, words);
  });

  const order = new Map(doc.pages.map((page, index) => [page.id, index]));
  const sorts = base.sort.filter((entry) => entry.key.trim());
  const sorted = [...kept].sort((a, b) => {
    for (const entry of sorts) {
      const result = compareFields(fieldValue(doc, a, entry.key), fieldValue(doc, b, entry.key), entry.dir, today);
      if (result) return result;
    }
    return (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
  });

  const row = (page: DocPage): BaseRow => ({
    pageId: page.id,
    title: page.title || "Untitled page",
    page,
    cells: columns.map((column) => fieldText(fieldValue(doc, page, column.key))),
  });

  const groupBy = base.groupBy?.trim();
  if (!groupBy) {
    return { groups: [{ key: "", label: "", rows: sorted.map(row) }], columns, inScope: scoped.length, matched: sorted.length };
  }

  const groups = new Map<string, { group: BaseGroup; sample: FieldValue }>();
  const add = (key: string, label: string, sample: FieldValue, page: DocPage) => {
    const entry = groups.get(key) ?? { group: { key, label, rows: [] }, sample };
    entry.group.rows.push(row(page));
    groups.set(key, entry);
  };
  for (const page of sorted) {
    const field = fieldValue(doc, page, groupBy);
    if (isEmptyValue(field.value)) {
      add("", "No value", field, page);
    } else if (Array.isArray(field.value)) {
      // A page tagged [a, b] belongs in both groups, once each.
      const seen = new Set<string>();
      for (const item of field.value) {
        const key = item.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        add(key, item, { type: "text", value: item }, page);
      }
    } else {
      const label = fieldText(field);
      add(label.toLowerCase(), label, field, page);
    }
  }
  const dir: "asc" | "desc" =
    sorts.find((entry) => entry.key.toLowerCase() === groupBy.toLowerCase())?.dir ?? "asc";
  const ordered = [...groups.values()]
    .sort((a, b) => compareFields(a.sample, b.sample, dir, today))
    .map((entry) => entry.group);
  return { groups: ordered, columns, inScope: scoped.length, matched: sorted.length };
}

/* ------------------------------------------------------------------ *
 * Reading one from disk
 * ------------------------------------------------------------------ */

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function normalizeBase(raw: Record<string, unknown>, id: string): BaseBlock {
  const source = (raw.source ?? {}) as Record<string, unknown>;
  const filters: BaseFilter[] = (Array.isArray(raw.filters) ? raw.filters : [])
    .map((entry) => (entry ?? {}) as Record<string, unknown>)
    .map((entry) => ({
      key: text(entry.key).trim(),
      op: oneOf(entry.op, BASE_OPS, "is"),
      value: typeof entry.value === "number" || typeof entry.value === "boolean" ? String(entry.value) : text(entry.value),
    }));
  const sort: BaseSort[] = (Array.isArray(raw.sort) ? raw.sort : [])
    .map((entry) => (entry ?? {}) as Record<string, unknown>)
    .map((entry) => ({ key: text(entry.key).trim(), dir: oneOf(entry.dir, ["asc", "desc"] as const, "asc") }))
    .filter((entry) => entry.key);
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .map((entry) => text(entry).trim())
    .filter((entry, index, all) => entry && all.indexOf(entry) === index);
  const groupBy = text(raw.groupBy).trim();
  const pageId = text(source.pageId).trim();
  return {
    kind: "base",
    id,
    title: text(raw.title),
    source: { scope: oneOf(source.scope, BASE_SCOPES, "note"), pageId: pageId || null },
    filters,
    match: oneOf(raw.match, ["all", "any"] as const, "all"),
    sort,
    groupBy: groupBy || null,
    columns,
    view: oneOf(raw.view, BASE_VIEWS, "table"),
    search: text(raw.search),
    boardColumns: (Array.isArray(raw.boardColumns) ? raw.boardColumns : [])
      .map((entry) => text(entry).trim())
      .filter((entry, index, all) => entry && all.findIndex((other) => other.toLowerCase() === entry.toLowerCase()) === index),
  };
}

/** A base as one line of text, for Word and Markdown. */
export function baseText(doc: NoterDoc | null, base: BaseBlock, hostPageId: string | null = null): string {
  const name = base.title || "Base";
  if (!doc) return `${name} (a table of pages)`;
  const result = runBase(doc, base, { hostPageId });
  return `${name}: ${result.matched} page${result.matched === 1 ? "" : "s"}`;
}

/* ------------------------------------------------------------------ *
 * The "Decision log" note template
 * ------------------------------------------------------------------ */

/**
 * An index page with an "ADR index" base over its subtree, grouped by
 * status, and the ADR pages under it, each carrying the properties the
 * base reads. `adrs` are ready-made record pages (the ADR template's);
 * this files them under the index and gives them their properties.
 */
export function decisionLogPages(adrs: DocPage[], today: string): DocPage[] {
  const index = newPage("Decision log", [
    paragraph(
      "Every architecture decision is a page under this one. Give a new record the properties " +
        "<b>status</b>, <b>date</b> and <b>deciders</b> and it appears in the index below, under its status.",
    ),
    baseBlock({
      title: "ADR index",
      source: { scope: "subtree", pageId: null },
      groupBy: "status",
      sort: [{ key: "date", dir: "desc" }],
      columns: ["title", "status", "date", "deciders"],
    }),
  ]);
  const statuses = ["accepted", "proposed"];
  const filed = adrs.map((page, at) => {
    const own: PageProperty[] = [
      { key: "status", type: "text", value: statuses[at % statuses.length]! },
      { key: "date", type: "date", value: today },
      { key: "deciders", type: "list", value: [] },
    ];
    // The record keeps its other properties (an ADR's type, consulted…), in their place.
    const merged = (page.properties ?? []).map((property) => own.find((entry) => entry.key === property.key) ?? property);
    const added = own.filter((entry) => !merged.some((property) => property.key === entry.key));
    return { ...page, level: 1, properties: [...merged, ...added] };
  });
  return [index, ...filed];
}
