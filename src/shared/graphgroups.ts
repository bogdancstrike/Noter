/**
 * Colour groups for the graph view, like Obsidian's: rows of
 * query → colour. A page takes the colour of the first group whose
 * query it matches; a page no group matches keeps the default colour
 * (its top-level page's).
 *
 * A query is one or more terms separated by spaces, and a page must
 * match all of them:
 *
 *   tag:#area/work   the page carries the tag, or one nested under it
 *   path:Pay/Api     the page's path (its directories' titles and its
 *                    own, joined by "/") starts with this
 *   title:retro      the title contains this
 *   retro            the title contains this (plain text)
 *   -tag:#draft      a leading "-" turns any term around
 *   "two words"      quotes keep spaces in a term: title:"two words"
 *
 * Matching ignores case. An empty query matches nothing (a new, blank
 * row colours no page). DOM-free: the graph view and the tests share it.
 */
import { tagKey } from "./tags";

export interface GraphGroup {
  query: string;
  /** A CSS colour, `#rrggbb` from the colour input. */
  color: string;
}

/** What a page offers a query. */
export interface GroupSubject {
  title: string;
  /** Its directories' titles then its own: `["Payments", "API", "Errors"]`. */
  path: string[];
  /** Its tags as written (no `#`), e.g. `["area/work", "draft"]`. */
  tags: string[];
}

type Field = "tag" | "path" | "title" | "text";

export interface GroupTerm {
  field: Field;
  value: string;
  negate: boolean;
}

/** Splits a query into terms. Unknown `field:` prefixes are read as plain text. */
export function parseGroupQuery(query: string): GroupTerm[] {
  const terms: GroupTerm[] = [];
  const pattern = /(-?)(?:(tag|path|title|file|name):)?(?:"([^"]*)"?|(\S+))/gi;
  for (const match of query.matchAll(pattern)) {
    const negate = match[1] === "-";
    const prefix = (match[2] ?? "").toLowerCase();
    const raw = (match[3] ?? match[4] ?? "").trim();
    const field: Field = prefix === "tag" ? "tag" : prefix === "path" ? "path" : prefix ? "title" : "text";
    const value = field === "tag" ? tagKey(raw) : raw.toLowerCase();
    if (!value) continue;
    terms.push({ field, value, negate });
  }
  return terms;
}

function termMatches(term: GroupTerm, subject: GroupSubject): boolean {
  switch (term.field) {
    case "tag":
      return subject.tags.some((tag) => {
        const key = tagKey(tag);
        return key === term.value || key.startsWith(`${term.value}/`);
      });
    case "path": {
      const path = subject.path.map((part) => part.trim().toLowerCase()).join("/");
      const wanted = term.value.replace(/^\/+|\/+$/g, "");
      return !!wanted && path.startsWith(wanted);
    }
    case "title":
    case "text":
      return subject.title.toLowerCase().includes(term.value);
  }
}

/** Whether a page matches a query: every term, and at least one term. */
export function matchesQuery(query: string | GroupTerm[], subject: GroupSubject): boolean {
  const terms = typeof query === "string" ? parseGroupQuery(query) : query;
  if (!terms.length) return false;
  return terms.every((term) => termMatches(term, subject) !== term.negate);
}

/** The colour of the first group the page matches, or null. */
export function groupColour(groups: readonly GraphGroup[], subject: GroupSubject): string | null {
  for (const group of groups) if (matchesQuery(group.query, subject)) return group.color;
  return null;
}

/**
 * A matcher for many pages: each query is parsed once. Returns the index
 * of the first group a page matches, or -1.
 */
export function groupMatcher(groups: readonly GraphGroup[]): (subject: GroupSubject) => number {
  const parsed = groups.map((group) => parseGroupQuery(group.query));
  return (subject) => parsed.findIndex((terms) => matchesQuery(terms, subject));
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Cleans stored groups: drops what is not a group, keeps a valid colour. */
export function normalizeGroups(raw: unknown): GraphGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
    .map((entry) => ({
      query: typeof entry.query === "string" ? entry.query : "",
      color: typeof entry.color === "string" && HEX.test(entry.color) ? entry.color.toLowerCase() : "#5b8def",
    }))
    .slice(0, 50);
}
