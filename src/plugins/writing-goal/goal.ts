/** The writing goal's arithmetic. DOM-free. */
import { docWordCount } from "../../shared/document";
import type { NoterDoc } from "../../shared/types";

export type GoalScope = "note" | "page";

/** Words written towards the goal, and how far along it is (0–100, capped). */
export function progress(words: number, goal: number): { words: number; goal: number; percent: number; reached: boolean } {
  const target = Math.max(1, Math.round(goal));
  return { words, goal: target, percent: Math.min(100, Math.floor((words / target) * 100)), reached: words >= target };
}

export function wordsIn(doc: NoterDoc, scope: GoalScope, pageId: string): number {
  if (scope === "note") return docWordCount(doc);
  const page = doc.pages.find((entry) => entry.id === pageId);
  return page ? docWordCount({ ...doc, pages: [page] }) : 0;
}

export function statusText(words: number, goal: number): string {
  const now = progress(words, goal);
  return now.reached ? `\u2713 ${now.words.toLocaleString("en")} / ${now.goal.toLocaleString("en")} words` : `${now.percent}% of ${now.goal.toLocaleString("en")} words`;
}
