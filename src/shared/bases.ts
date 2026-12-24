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
 * `vault` is every page of every note, open or saved, but the base's own;
 * the app says what they are (`setVaultNotes`), and where nothing does (a
 * test, a tool) it is the pages of the note.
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
import { readDate, todayIso } from "./dates";
import { baseBlock, blockSummary, newPage, pageById, paragraph } from "./document";
import { safeId } from "./encode";
import { ancestors, levelOf, subtree } from "./pagetree";
import { displayValue, propertyKeys, propertyOf } from "./properties";
import type { NoteKey } from "./itemref";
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
export const BASE_SCOPES: BaseScope[] = ["note", "subtree", "vault"];

/**
 * Fields every page has, whatever its properties. `note-name` is the note
 * the page is in, told apart in a base over the vault (not called `note`:
 * pages have properties of that name).
 */
export const BUILTIN_FIELDS = ["title", "note-name", "path", "level", "blocks", "words"] as const;
export type BuiltinField = (typeof BUILTIN_FIELDS)[number];

export const BUILTIN_LABEL: Record<BuiltinField, string> = {
  title: "Title",
  "note-name": "Note",
  path: "Path",
  level: "Level",
  blocks: "Blocks",
  words: "Words",
};

const BUILTIN_TYPE: Record<BuiltinField, PropertyType> = {
  title: "text",
  "note-name": "text",
  path: "text",
  level: "number",
  blocks: "number",
  words: "number",
};

export function isBuiltin(key: string): key is BuiltinField {
  return (BUILTIN_FIELDS as readonly string[]).includes(key);
}

/* ------------------------------------------------------------------ *
 * The notes of the vault
 * ------------------------------------------------------------------ */

/** A note a base over the vault looks at. */
export interface VaultNote {
  note: NoteKey;
  title: string;
  /** The note when it is open; of a saved one its pages with their properties, without their blocks. */
  doc: NoterDoc;
  /** Whether it is open in the window: then its properties can be changed from the base. */
  open: boolean;
  /** Of a saved note, per page id: how many blocks it has, and words when they were counted. */
  counts?: Map<string, { blocks: number; words?: number }>;
}

let vaultNotes: () => VaultNote[] | null = () => null;

/** Says where a base over the vault gets its notes from (mainview/vaultrows.ts). */
export function setVaultNotes(source: () => VaultNote[] | null): void {
  vaultNotes = source;
}

/** Whether a base asks for the words of its pages, which are only counted when it does. */
export function usesWords(base: BaseBlock): boolean {
  const keys = [...base.filters.map((filter) => filter.key), ...base.sort.map((entry) => entry.key), ...base.columns, base.groupBy ?? ""];
  return keys.includes("words");
}

/** Whether the document has a base over the vault. */
export function usesVault(doc: NoterDoc): BaseBlock[] {
  return doc.pages.flatMap((page) => page.blocks.filter((block): block is BaseBlock => block.kind === "base" && block.source.scope === "vault"));
}

/** A page a base looks at, and the note it is in (`from` null: the note of the base). */
export interface BaseSite {
  doc: NoterDoc;
  page: DocPage;
  from: VaultNote | null;
}

/* ------------------------------------------------------------------ *
 * Values
 * ------------------------------------------------------------------ */

/** A field's value on one page, with the type it is read as. */
export interface FieldValue {
  type: PropertyType;
  value: PageProperty["value"];
}

export function wordCount(page: DocPage): number {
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

export function fieldValue(doc: NoterDoc, page: DocPage, key: string, from: VaultNote | null = null): FieldValue {
  const counts = from?.counts?.get(page.id);
  switch (key) {
    case "note-name":
      return { type: "text", value: from?.title ?? doc.title };
    case "title":
      return { type: "text", value: page.title };
    case "path":
      return { type: "text", value: from ? `${from.title} › ${pagePath(doc, page)}` : pagePath(doc, page) };
    case "level":
      return { type: "number", value: levelOf(page) };
    case "blocks":
      return { type: "number", value: counts?.blocks ?? page.blocks.length };
    case "words":
      return { type: "number", value: counts ? counts.words ?? null : wordCount(page) };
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
  return ISO_DATE.test(text) ? text.slice(0, 10) : readDate(text);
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
    case "date": {
      const date = toDate(field.value, today);
      return date === null ? items(field).includes(wanted.trim().toLowerCase()) : date === toDate(wanted, today);
    }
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
  /** Tells the row apart in this result: the page's id, with its note's when it is another note's. */
  id: string;
  pageId: string;
  /** The note it is from, in a base over the vault. */
  from: VaultNote | null;
  title: string;
  page: DocPage;
  /** One text per column, in the order of `columns`. */
  cells: string[];
}

export interface BaseGroup {
  /** The group's value in lower case ("" for no value); "" too when there is no grouping. */
  key: string;
  label: string;
  /** How many pages it has: more than `rows` when the rows were limited. */
  count: number;
  rows: BaseRow[];
}

export interface BaseResult {
  groups: BaseGroup[];
  columns: BaseColumn[];
  /** Pages in scope before filtering and search, and pages shown (each once). */
  inScope: number;
  matched: number;
  /** Rows left out by `limit`. */
  hidden: number;
}

export interface RunOptions {
  /** The page the base sits on, for a `subtree` scope with no page of its own. */
  hostPageId?: string | null;
  /** Today as `YYYY-MM-DD`, for `today` in a date filter; tests pin it. */
  today?: string;
  /** The most rows to give. A vault has more pages than anyone reads in one table. */
  limit?: number;
}

/** The most rows of a base over the vault that go into a saved or printed note. */
export const PRINTED_ROWS = 1000;

/** What a base is printed with: over the vault, not more rows than a note should carry. */
export function printLimit(base: BaseBlock): { limit?: number } {
  return base.source.scope === "vault" ? { limit: PRINTED_ROWS } : {};
}

/** "… and 12 more pages", for a result with rows left out; "" otherwise. */
export function hiddenText(result: BaseResult): string {
  return result.hidden ? `\u2026 and ${result.hidden} more page${result.hidden === 1 ? "" : "s"}` : "";
}

/** The page a base gathers under: its own source page, or the page it sits on. */
export function scopeRoot(doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null): DocPage | null {
  if (base.source.scope !== "subtree") return null;
  return pageById(doc, base.source.pageId ?? hostPageId ?? null) ?? null;
}

/** The pages a base looks at, before filters, each with its note. */
export function scopeSites(doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null): BaseSite[] {
  if (base.source.scope !== "vault") return scopePages(doc, base, hostPageId).map((page) => ({ doc, page, from: null }));
  const notes = vaultNotes();
  const all = notes ? notes.flatMap((from) => from.doc.pages.map((page) => ({ doc: from.doc, page, from }))) : doc.pages.map((page) => ({ doc, page, from: null }));
  return all.filter((site) => site.page.id !== hostPageId);
}

/** The pages a base looks at, before filters. */
export function scopePages(doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null): DocPage[] {
  if (base.source.scope === "note") return doc.pages;
  if (base.source.scope === "vault") return scopeSites(doc, base, hostPageId).map((site) => site.page);
  const root = scopeRoot(doc, base, hostPageId);
  return root ? subtree(doc.pages, root.id).slice(1) : [];
}

/** The properties most of the vault's pages have: all of them would be a table nobody can read. */
const VAULT_COLUMNS = 6;

function commonKeys(pages: DocPage[]): string[] {
  const count = new Map<string, number>();
  for (const page of pages) for (const property of page.properties) count.set(property.key.toLowerCase(), (count.get(property.key.toLowerCase()) ?? 0) + 1);
  const keys = propertyKeys(pages).map((entry) => entry.key);
  return keys.sort((a, b) => count.get(b.toLowerCase())! - count.get(a.toLowerCase())!).slice(0, VAULT_COLUMNS);
}

/** The columns a base shows: its own list, or the title and every property in scope (of the vault: the note, and the commonest). */
export function baseColumns(base: BaseBlock, pages: DocPage[]): BaseColumn[] {
  const all = propertyKeys(pages);
  const own = base.source.scope === "vault" ? ["title", "note-name", ...commonKeys(pages)] : ["title", ...all.map((entry) => entry.key)];
  const typeOf = (key: string) => (isBuiltin(key) ? BUILTIN_TYPE[key] : all.find((entry) => entry.key.toLowerCase() === key.toLowerCase())?.type ?? "text");
  return (base.columns.length ? base.columns : own).map((key) => ({ key, label: fieldLabel(key), type: typeOf(key) }));
}

function matchesSearch({ doc, page, from }: BaseSite, words: string[]): boolean {
  if (!words.length) return true;
  const haystack = [
    page.title,
    from?.title ?? "",
    pagePath(doc, page),
    ...page.properties.flatMap((property) => [property.key, displayValue(property)]),
  ]
    .join("\n")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function runBase(doc: NoterDoc, base: BaseBlock, options: RunOptions = {}): BaseResult {
  const today = options.today ?? todayIso();
  const scoped = scopeSites(doc, base, options.hostPageId ?? null);
  const columns = baseColumns(base, scoped.map((site) => site.page));
  const valueOf = (site: BaseSite, key: string) => fieldValue(site.doc, site.page, key, site.from);

  const filters = base.filters.filter((filter) => filter.key.trim());
  const words = base.search.toLowerCase().split(/\s+/).filter(Boolean);
  const kept = scoped.filter((site) => {
    if (filters.length) {
      const results = filters.map((filter) => passes(valueOf(site, filter.key), filter, today));
      const ok = base.match === "any" ? results.some(Boolean) : results.every(Boolean);
      if (!ok) return false;
    }
    return matchesSearch(site, words);
  });

  const sorts = base.sort.filter((entry) => entry.key.trim());
  // Pages that tie keep their order: the sort is stable.
  // A page is read once for each key, not at each comparison: its words are all of it.
  const sorted = kept
    .map((site) => ({ site, by: sorts.map((entry) => valueOf(site, entry.key)) }))
    .sort((a, b) => {
      for (const [at, { dir }] of sorts.entries()) {
        const result = compareFields(a.by[at]!, b.by[at]!, dir, today);
        if (result) return result;
      }
      return 0;
    })
    .map((entry) => entry.site);

  const row = (site: BaseSite): BaseRow => ({
    id: site.from ? `${site.from.note.path ?? site.from.note.noteId}#${site.page.id}` : site.page.id,
    pageId: site.page.id,
    from: site.from,
    title: site.page.title || "Untitled page",
    page: site.page,
    cells: columns.map((column) => fieldText(valueOf(site, column.key))),
  });
  /** The first rows, over all the groups, up to the limit. */
  const answer = (groups: { key: string; label: string; sites: BaseSite[] }[]): BaseResult => {
    let left = options.limit ?? Infinity;
    let hidden = 0;
    const shown = groups.map(({ key, label, sites }) => {
      const taken = sites.slice(0, left);
      left -= taken.length;
      hidden += sites.length - taken.length;
      return { key, label, count: sites.length, rows: taken.map(row) };
    });
    return { groups: shown.filter((group) => group.rows.length || !group.count), columns, inScope: scoped.length, matched: sorted.length, hidden };
  };

  const groupBy = base.groupBy?.trim();
  if (!groupBy) {
    return answer([{ key: "", label: "", sites: sorted }]);
  }

  const groups = new Map<string, { group: { key: string; label: string; sites: BaseSite[] }; sample: FieldValue }>();
  const add = (key: string, label: string, sample: FieldValue, site: BaseSite) => {
    const entry = groups.get(key) ?? { group: { key, label, sites: [] }, sample };
    entry.group.sites.push(site);
    groups.set(key, entry);
  };
  for (const site of sorted) {
    const field = valueOf(site, groupBy);
    if (isEmptyValue(field.value)) {
      add("", "No value", field, site);
    } else if (Array.isArray(field.value)) {
      // A page tagged [a, b] belongs in both groups, once each.
      const seen = new Set<string>();
      for (const item of field.value) {
        const key = item.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        add(key, item, { type: "text", value: item }, site);
      }
    } else {
      const label = fieldText(field);
      add(label.toLowerCase(), label, field, site);
    }
  }
  const dir: "asc" | "desc" =
    sorts.find((entry) => entry.key.toLowerCase() === groupBy.toLowerCase())?.dir ?? "asc";
  const ordered = [...groups.values()]
    .sort((a, b) => compareFields(a.sample, b.sample, dir, today))
    .map((entry) => entry.group);
  return answer(ordered);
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
  const pageId = safeId(text(source.pageId).trim());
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
