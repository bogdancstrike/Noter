/**
 * Vault health and the numbers behind the Analytics dashboard
 * (mainview/analyticsview.ts), computed from the flat page facts the
 * workspace index sends (`workspacequery.ts` `pageFacts`).
 *
 *   vaultHealth      orphans, broken links, untagged pages, empty pages,
 *                    stale pages (not updated in N days), duplicate
 *                    titles, and a 0–100 score with its breakdown
 *   kpiSeries        each KPI (notes, pages, words, links, tags, orphans)
 *                    as a running total per week, by the pages' created
 *                    days: the KPI tiles' sparklines
 *   activityStreaks  the current and longest run of active days
 *
 * The score: each check has a weight (they add up to 1); a check costs
 * its weight times the share of pages it flags (duplicates: pages that
 * share a title). 100 means nothing is flagged. Directory pages are not
 * "empty" or "untagged": they group other pages.
 *
 * DOM-free and pure.
 */
import { addDays, cumulative, daysBetween, weekStart } from "./chartgeom";
import type { PageFact } from "./workspacequery";

export type HealthCheck = "orphans" | "broken" | "untagged" | "empty" | "stale" | "duplicates";

export const HEALTH_CHECKS: { id: HealthCheck; label: string; weight: number; hint: string }[] = [
  { id: "orphans", label: "Orphans", weight: 0.25, hint: "Pages no link or mention touches" },
  { id: "broken", label: "Broken links", weight: 0.25, hint: "Links and wikilinks whose page was not found" },
  { id: "untagged", label: "Untagged", weight: 0.15, hint: "Pages without a tag" },
  { id: "empty", label: "Empty", weight: 0.15, hint: "Pages with no words in them" },
  { id: "stale", label: "Stale", weight: 0.1, hint: "Pages not updated for a while" },
  { id: "duplicates", label: "Duplicate titles", weight: 0.1, hint: "Pages sharing a title with another page" },
];

export interface HealthOptions {
  /** `YYYY-MM-DD`. */
  today: string;
  /** Stale after this many days without an update. Default 180. */
  staleDays?: number;
}

export interface VaultHealth {
  pages: number;
  score: number;
  breakdown: { id: HealthCheck; label: string; count: number; weight: number; /** points lost */ cost: number }[];
  orphans: PageFact[];
  /** Pages with broken links, most first. */
  broken: { page: PageFact; links: PageFact["broken"] }[];
  untagged: PageFact[];
  empty: PageFact[];
  /** Oldest first. */
  stale: (PageFact & { idleDays: number })[];
  duplicates: { title: string; pages: PageFact[] }[];
}

export function vaultHealth(facts: readonly PageFact[], options: HealthOptions): VaultHealth {
  const staleDays = Math.max(1, options.staleDays ?? 180);
  const content = facts.filter((fact) => !fact.folder);
  const orphans = facts.filter((fact) => fact.orphan);
  const broken = facts
    .filter((fact) => fact.broken.length)
    .map((page) => ({ page, links: page.broken }))
    .sort((a, b) => b.links.length - a.links.length);
  const untagged = content.filter((fact) => !fact.tags.length);
  const empty = content.filter((fact) => fact.words === 0);
  const stale = facts
    .filter((fact) => fact.updated)
    .map((fact) => ({ ...fact, idleDays: daysBetween(fact.updated!, options.today) }))
    .filter((fact) => fact.idleDays >= staleDays)
    .sort((a, b) => b.idleDays - a.idleDays);
  const byTitle = new Map<string, PageFact[]>();
  for (const fact of content) {
    const key = fact.title.trim().toLowerCase();
    if (!key || key === "untitled page") continue;
    const list = byTitle.get(key) ?? [];
    list.push(fact);
    byTitle.set(key, list);
  }
  const duplicates = [...byTitle.values()]
    .filter((list) => list.length > 1)
    .map((pages) => ({ title: pages[0]!.title, pages }))
    .sort((a, b) => b.pages.length - a.pages.length || a.title.localeCompare(b.title));

  const counts: Record<HealthCheck, number> = {
    orphans: orphans.length,
    broken: broken.length,
    untagged: untagged.length,
    empty: empty.length,
    stale: stale.length,
    duplicates: duplicates.reduce((sum, group) => sum + group.pages.length, 0),
  };
  const total = facts.length;
  const breakdown = HEALTH_CHECKS.map((check) => ({
    id: check.id,
    label: check.label,
    count: check.id === "broken" ? broken.reduce((sum, item) => sum + item.links.length, 0) : counts[check.id],
    weight: check.weight,
    cost: total ? (100 * check.weight * Math.min(total, counts[check.id])) / total : 0,
  }));
  const score = Math.round(100 - breakdown.reduce((sum, item) => sum + item.cost, 0));
  return { pages: total, score: Math.max(0, Math.min(100, score)), breakdown, orphans, broken, untagged, empty, stale, duplicates };
}

/* ------------------------------------------------------------------ *
 * KPI sparklines
 * ------------------------------------------------------------------ */

export interface KpiSeries {
  /** Week starts (Mondays), oldest first. */
  weeks: string[];
  notes: number[];
  pages: number[];
  words: number[];
  links: number[];
  tags: number[];
  orphans: number[];
}

/**
 * Running totals per week over the last `weeks` weeks up to `today`, by
 * each page's created day (pages created before the window count in its
 * first week). A note counts from its first page; a tag from the first
 * page that carries it; links from the page they leave.
 */
export function kpiSeries(facts: readonly PageFact[], today: string, weeks = 26): KpiSeries {
  const last = weekStart(today);
  const first = addDays(last, -7 * (weeks - 1));
  const starts = Array.from({ length: weeks }, (_, i) => addDays(first, 7 * i));
  const slot = (day: string | undefined) => {
    if (!day || day < first) return 0;
    return Math.min(weeks - 1, Math.floor(daysBetween(first, day) / 7));
  };
  const add = () => new Array<number>(weeks).fill(0);
  const per = { notes: add(), pages: add(), words: add(), links: add(), tags: add(), orphans: add() };
  const notes = new Map<string, number>();
  const tags = new Map<string, number>();
  for (const fact of facts) {
    const at = slot(fact.created);
    per.pages[at]! += 1;
    per.words[at]! += fact.words;
    per.links[at]! += fact.linksOut;
    if (fact.orphan) per.orphans[at]! += 1;
    const note = fact.path ?? fact.ref.note.noteId;
    notes.set(note, Math.min(notes.get(note) ?? at, at));
    for (const tag of fact.tags) {
      const key = tag.toLowerCase();
      tags.set(key, Math.min(tags.get(key) ?? at, at));
    }
  }
  for (const at of notes.values()) per.notes[at]! += 1;
  for (const at of tags.values()) per.tags[at]! += 1;
  return {
    weeks: starts,
    notes: cumulative(per.notes),
    pages: cumulative(per.pages),
    words: cumulative(per.words),
    links: cumulative(per.links),
    tags: cumulative(per.tags),
    orphans: cumulative(per.orphans),
  };
}

/* ------------------------------------------------------------------ *
 * Streaks
 * ------------------------------------------------------------------ */

/**
 * The longest run of consecutive active days (total > 0), and the
 * current one: the run ending today, or yesterday when today has
 * nothing yet.
 */
export function activityStreaks(days: readonly { day: string; total: number }[], today: string): { current: number; longest: number; activeDays: number } {
  const active = new Set(days.filter((entry) => entry.total > 0).map((entry) => entry.day));
  let longest = 0;
  for (const day of active) {
    if (active.has(addDays(day, -1))) continue; // not the start of a run
    let length = 1;
    while (active.has(addDays(day, length))) length += 1;
    longest = Math.max(longest, length);
  }
  let current = 0;
  let day = active.has(today) ? today : addDays(today, -1);
  while (active.has(day)) {
    current += 1;
    day = addDays(day, -1);
  }
  return { current, longest, activeDays: active.size };
}
