/**
 * Architecture decision records in a note: which pages are ADRs, their
 * numbers and statuses, where a new one goes, and an index table. The
 * record itself is the MADR page the templates make (`adrPage`).
 */
import { pageLinkHtml } from "../../shared/links";
import { parentOf } from "../../shared/pagetree";
import { table, tableRow } from "../../shared/document";
import type { DocPage, NoterDoc, PageProperty, TableBlock } from "../../shared/types";

export const STATUSES = ["proposed", "accepted", "rejected", "deprecated", "superseded"] as const;

const NUMBER = /^(ADR-\d+)\b/i;

export interface AdrInfo {
  page: DocPage;
  number: string;
  /** The title without its number. */
  title: string;
  status: string;
  date: string;
}

function property(page: DocPage, key: string): PageProperty | undefined {
  return page.properties?.find((entry) => entry.key.toLowerCase() === key);
}

function text(value: PageProperty["value"] | undefined): string {
  if (value === null || value === undefined) return "";
  return Array.isArray(value) ? value.join(", ") : String(value);
}

/** The ADR number of a page ("ADR-007"), or null when it is not an ADR. */
export function adrNumber(page: DocPage): string | null {
  return NUMBER.exec(page.title.trim())?.[1]?.toUpperCase() ?? null;
}

export function isAdr(page: DocPage): boolean {
  return adrNumber(page) !== null || text(property(page, "type")?.value).toUpperCase() === "ADR";
}

export function adrInfo(page: DocPage): AdrInfo | null {
  if (!isAdr(page)) return null;
  const number = adrNumber(page) ?? "ADR";
  const title = page.title.trim().replace(NUMBER, "").replace(/^\s*[:\-–—]\s*/, "").trim();
  return { page, number, title, status: text(property(page, "status")?.value) || "proposed", date: text(property(page, "date")?.value) };
}

/** Every ADR of the note, in number order. */
export function adrs(doc: NoterDoc): AdrInfo[] {
  const found = doc.pages.map(adrInfo).filter((entry): entry is AdrInfo => entry !== null);
  const value = (entry: AdrInfo) => Number(/\d+/.exec(entry.number)?.[0] ?? Infinity);
  return found.sort((a, b) => value(a) - value(b));
}

/**
 * Where a new ADR goes: beside the one in front, else under a page
 * named like "Decisions" or "Decision log", else beside the page in
 * front (null).
 */
export function homeOf(doc: NoterDoc, current: DocPage): { parentId: string | null; afterId: string | null } {
  if (isAdr(current)) {
    const parent = parentOf(doc.pages, current.id);
    const last = adrs(doc).at(-1)!.page;
    return parent ? { parentId: parent.id, afterId: null } : { parentId: null, afterId: last.id };
  }
  const folder = doc.pages.find((page) => /^(architecture )?decision(s| log| records?)?$/i.test(page.title.trim()));
  return folder ? { parentId: folder.id, afterId: null } : { parentId: null, afterId: null };
}

/** Sets a text property, adding it when the page has none. */
export function setProperty(page: DocPage, key: string, value: string): void {
  page.properties ??= [];
  const entry = property(page, key);
  if (entry) {
    entry.value = value;
    if (entry.type !== "text") entry.type = "text";
  } else page.properties.push({ key, type: "text", value });
}

/** A table of the ADRs: number (linked), title, status, date. */
export function indexTable(doc: NoterDoc): TableBlock | null {
  const list = adrs(doc);
  if (!list.length) return null;
  const block = table(0, 0);
  block.header = true;
  block.rows = [
    tableRow(["ADR", "Decision", "Status", "Date"]),
    ...list.map((entry) => tableRow([pageLinkHtml(entry.page, entry.number), escape(entry.title), escape(entry.status), escape(entry.date)])),
  ];
  return block;
}

function escape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A short line for a pick list: "accepted · 2026-12-01". */
export function hintOf(entry: AdrInfo): string {
  return [entry.status, entry.date].filter(Boolean).join(" · ");
}

