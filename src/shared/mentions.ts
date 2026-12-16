/**
 * The words behind inline autocomplete: `@` mentions and `[[` wikilinks.
 *
 * Typing `@` (at the start of a line or after a space) or `[[` in a text
 * field opens a short list at the caret (`mainview/autocomplete.ts`
 * draws it). This module decides, from the text before the caret, whether
 * a trigger is being typed and what has been typed after it, and which
 * choices to offer for that query:
 *
 *   - the note's pages, fuzzy matched on their title, with the trail of
 *     pages above each one as a hint;
 *   - for `@` only, the dates Today, Tomorrow and Yesterday, and "Pick a
 *     date…" for the calendar;
 *   - last, "Create page …" for what was typed, unless a page already
 *     has exactly that title.
 *
 * A chosen page becomes an ordinary page link (see `links.ts`), so
 * backlinks and the graph see it like any other: a mention just wears
 * `class="mention"` and an `@` in front of the title.
 *
 * Everything here is DOM-free, so it is tested on its own.
 */
import { fuzzyFilter, fuzzyMatch } from "./fuzzy";
import { pageLinkHtml } from "./links";
import { ancestors } from "./pagetree";
import { todayIso } from "./project";
import { escapeHtml } from "./richtext";
import type { DocPage } from "./types";

export type Trigger = "@" | "[[";

/** A trigger being typed just before the caret. */
export interface TriggerMatch {
  trigger: Trigger;
  /** What was typed after the trigger (without a closing `]`). */
  query: string;
  /** Where the trigger starts in the text given; it runs to the end of that text. */
  start: number;
  /** `[[query]]`: the person closed the link themselves, so the best match is taken. */
  closed: boolean;
}

/** The longest query either trigger keeps listening to. */
const MAX_QUERY = 60;

/** `@` at the start or after white space, then anything but a line break or another `@`. */
const MENTION = new RegExp(`(^|\\s)@((?:[^\\s@][^@\\n]{0,${MAX_QUERY - 1}})?)$`, "u");
/** `[[`, the query, and up to two closing brackets. */
const WIKILINK = new RegExp(`\\[\\[([^\\[\\]\\n]{0,${MAX_QUERY}})(\\]{0,2})$`, "u");

/**
 * The trigger being typed at the end of `before` (the text of the line up
 * to the caret), or null. `[[` wins when both could apply.
 */
export function findTrigger(before: string): TriggerMatch | null {
  const wiki = WIKILINK.exec(before);
  if (wiki) {
    return { trigger: "[[", query: wiki[1]!, start: wiki.index, closed: wiki[2] === "]]" };
  }
  const mention = MENTION.exec(before);
  if (mention) {
    return { trigger: "@", query: mention[2]!, start: mention.index + mention[1]!.length, closed: false };
  }
  return null;
}

/** One line of the list. */
export type Choice =
  | { kind: "page"; id: string; title: string; trail: string; positions: number[] }
  | { kind: "date"; label: string; iso: string }
  | { kind: "pick"; label: string }
  | { kind: "create"; title: string };

/** How many pages the list shows at most. */
export const MAX_PAGES = 8;

function titleOf(page: Pick<DocPage, "title">): string {
  return page.title.trim() || "Untitled page";
}

/**
 * The pages that match `query`, best first, leaving out `excludeId` (the
 * page being written on). An empty query keeps the note's own order.
 */
export function rankPages(pages: DocPage[], query: string, excludeId: string | null, limit = MAX_PAGES): Choice[] {
  const candidates = pages.filter((page) => page.id !== excludeId);
  return fuzzyFilter(candidates, query.trim(), titleOf)
    .slice(0, limit)
    .map(({ item, positions }) => ({
      kind: "page" as const,
      id: item.id,
      title: titleOf(item),
      trail: ancestors(pages, item.id).map(titleOf).join(" / "),
      positions,
    }));
}

/** Today, Tomorrow and Yesterday as ISO dates, by the local calendar. */
export function dateShortcuts(now: Date): { label: string; iso: string }[] {
  const shifted = (days: number) => todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12));
  return [
    { label: "Today", iso: shifted(0) },
    { label: "Tomorrow", iso: shifted(1) },
    { label: "Yesterday", iso: shifted(-1) },
  ];
}

const PICK_LABEL = "Pick a date…";

/**
 * What the list offers for a trigger and its query: matching pages, then
 * (for `@`) the dates, then "Create page" for the typed text, unless a
 * page of the note is already called that (case aside).
 */
export function suggestions(
  trigger: Trigger,
  query: string,
  pages: DocPage[],
  currentPageId: string | null,
  now: Date = new Date(),
): Choice[] {
  const typed = query.trim();
  const choices: Choice[] = rankPages(pages, typed, currentPageId);
  if (trigger === "@") {
    for (const date of dateShortcuts(now)) {
      if (!typed || fuzzyMatch(typed, date.label) || date.iso.startsWith(typed)) choices.push({ kind: "date", ...date });
    }
    if (!typed || fuzzyMatch(typed, "pick a date")) choices.push({ kind: "pick", label: PICK_LABEL });
  }
  const wanted = typed.toLowerCase();
  if (typed && !pages.some((page) => titleOf(page).toLowerCase() === wanted)) choices.push({ kind: "create", title: typed });
  return choices;
}

/** True when something other than "Create page" is on offer. */
export function hasMatch(choices: readonly Choice[]): boolean {
  return choices.some((choice) => choice.kind !== "create");
}

/** The markup of a mention: a page link that reads `@Title` and shows as a chip. */
export function mentionHtml(page: Pick<DocPage, "id" | "title">): string {
  return `<a href="#${escapeHtml(page.id)}" class="mention">@${escapeHtml(titleOf(page))}</a>`;
}

/** The markup a page choice becomes: a mention for `@`, a plain page link for `[[`. */
export function pageChoiceHtml(trigger: Trigger, page: Pick<DocPage, "id" | "title">): string {
  return trigger === "@" ? mentionHtml(page) : pageLinkHtml({ id: page.id, title: titleOf(page) });
}
