/**
 * Daily notes: finding the day pages of a note (pages titled
 * YYYY-MM-DD, as View › Today's daily note makes them), stepping to the
 * previous or next one, and reading a day typed in words.
 * DOM-free, tested in days.test.ts.
 */
import { isoDate } from "../../shared/templatekit";
import { isFolder, levelOf, subtree } from "../../shared/pagetree";
import type { DocPage } from "../../shared/types";

const DAY_TITLE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The date a day page's title names, or null for any other title (2026-02-30 included). */
export function dayOfTitle(title: string): Date | null {
  const match = DAY_TITLE.exec(title.trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

/** The note's day pages, oldest first. */
export function dailyPages(pages: readonly DocPage[]): DocPage[] {
  return pages
    .filter((page) => !isFolder(page) && dayOfTitle(page.title))
    .sort((a, b) => (a.title.trim() < b.title.trim() ? -1 : a.title.trim() > b.title.trim() ? 1 : 0));
}

/**
 * The day page before (`-1`) or after (`1`) a day, skipping days with no
 * page: Obsidian's "previous/next daily note". Null when there is none.
 */
export function adjacentDaily(pages: readonly DocPage[], from: string, direction: -1 | 1): DocPage | null {
  const days = dailyPages(pages);
  if (direction < 0) {
    for (let i = days.length - 1; i >= 0; i--) if (days[i]!.title.trim() < from) return days[i]!;
    return null;
  }
  return days.find((page) => page.title.trim() > from) ?? null;
}

/** A day moved by whole days (calendar days, so daylight saving does not shift it). */
export function shiftDay(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * A day typed in words: "today", "yesterday", "tomorrow", "+3" or "-2"
 * (days from today), "3 days ago", "in 2 days", or YYYY-MM-DD. Null when
 * it is none of those.
 */
export function parseDay(text: string, now: Date): Date | null {
  const value = text.trim().toLowerCase().replace(/^@/, "");
  if (!value || value === "today") return shiftDay(now, 0);
  if (value === "yesterday") return shiftDay(now, -1);
  if (value === "tomorrow") return shiftDay(now, 1);
  const offset = /^([+-])\s*(\d{1,4})$/.exec(value);
  if (offset) return shiftDay(now, (offset[1] === "-" ? -1 : 1) * Number(offset[2]));
  const ago = /^(\d{1,4})\s+days?\s+ago$/.exec(value);
  if (ago) return shiftDay(now, -Number(ago[1]));
  const ahead = /^in\s+(\d{1,4})\s+days?$/.exec(value);
  if (ahead) return shiftDay(now, Number(ahead[1]));
  return dayOfTitle(value);
}

/** Where a day's page is, or where it would go: the top-level "Journal" directory, as View › Today's daily note does. */
export function findDaily(pages: readonly DocPage[], date: Date): { page: DocPage | null; journal: DocPage | null } {
  const title = isoDate(date);
  const journal = pages.find((page) => isFolder(page) && page.title === "Journal" && levelOf(page) === 0) ?? null;
  const within = journal ? subtree([...pages], journal.id) : pages;
  return { page: within.find((page) => page.title === title) ?? null, journal };
}
