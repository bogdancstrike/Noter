/**
 * The analytics block away from the app: the numbers the saved file,
 * the preview in the block picker, Markdown and Word print for it.
 *
 * In the app the block reads the workspace index live
 * (mainview/analyticsblock.ts). A file has no index, so it prints a
 * snapshot worked out from the note alone (`indexNote`, `pageFacts`,
 * `vaultHealth`: the same code the index uses), dated, for a block that
 * counts the note's own pages. A block over the whole vault cannot be
 * worked out from one note: it prints a line naming itself instead.
 *
 * DOM-free: imported by both sides and by the tests.
 */
import { addDays } from "./chartgeom";
import { escapeHtml } from "./richtext";
import { ANALYTICS_SCOPE_LABEL, ANALYTICS_SECTION_LABEL, type AnalyticsBlock, type NoterDoc } from "./types";
import { vaultHealth } from "./vaulthealth";
import { buildWorkspace, dayOf, indexNote } from "./workspaceindex";
import { pageFacts, type PageFact } from "./workspacequery";

/** The KPI totals the Overview shows (analyticsview.ts and this block). */
export interface OverviewTotals {
  notes: number;
  pages: number;
  words: number;
  links: number;
  tags: number;
  orphans: number;
}

export function overviewTotals(facts: readonly PageFact[]): OverviewTotals {
  const tags = new Set<string>();
  for (const fact of facts) for (const tag of fact.tags) tags.add(tag.toLowerCase());
  return {
    notes: new Set(facts.map((fact) => fact.path ?? fact.ref.note.noteId)).size,
    pages: facts.length,
    words: facts.reduce((sum, fact) => sum + fact.words, 0),
    links: facts.reduce((sum, fact) => sum + fact.linksOut, 0),
    tags: tags.size,
    orphans: facts.filter((fact) => fact.orphan).length,
  };
}

/** The tiles an analytics block shows on Overview, in order. */
export const BLOCK_KPIS: { key: keyof OverviewTotals; label: string }[] = [
  { key: "pages", label: "Pages" },
  { key: "words", label: "Words" },
  { key: "links", label: "Links" },
  { key: "tags", label: "Tags" },
  { key: "orphans", label: "Orphans" },
];

/** Every page of one note as page facts, worked out from the note alone. */
export function docFacts(doc: NoterDoc): PageFact[] {
  return pageFacts(buildWorkspace([indexNote(doc, { path: null, noteId: "snapshot" })]), []);
}

export interface AnalyticsSnapshot {
  /** "Analytics: Overview of this note". */
  title: string;
  /** Label and value, in order. */
  rows: [string, string][];
  /** The health score (Health only). */
  score: number | null;
  /** `YYYY-MM-DD` the numbers are from. */
  day: string;
}

const count = (n: number) => n.toLocaleString("en-US");

/** What a block shows, in words: "Analytics: Overview of this note". */
export function analyticsTitle(block: AnalyticsBlock): string {
  return `Analytics: ${ANALYTICS_SECTION_LABEL[block.section]} of ${block.scope === "note" ? "this note" : "the whole vault"}`;
}

/**
 * The block's numbers worked out from `doc`, or null for a block over the
 * whole vault (a note cannot know the vault).
 */
export function analyticsSnapshot(block: AnalyticsBlock, doc: NoterDoc, today = dayOf(Date.now())): AnalyticsSnapshot | null {
  if (block.scope !== "note") return null;
  const facts = docFacts(doc);
  const title = analyticsTitle(block);
  if (block.section === "overview") {
    const totals = overviewTotals(facts);
    return { title, rows: BLOCK_KPIS.map(({ key, label }) => [label, count(totals[key])]), score: null, day: today };
  }
  if (block.section === "activity") {
    const from = addDays(today, -364);
    const within = (day: string | undefined): day is string => !!day && day >= from && day <= today;
    const days = new Set<string>();
    let created = 0;
    let updated = 0;
    for (const fact of facts) {
      if (within(fact.created)) {
        created += 1;
        days.add(fact.created);
      }
      if (within(fact.updated)) {
        updated += 1;
        days.add(fact.updated);
      }
    }
    return {
      title,
      rows: [
        ["Pages created, last 12 months", count(created)],
        ["Pages updated, last 12 months", count(updated)],
        ["Active days", count(days.size)],
      ],
      score: null,
      day: today,
    };
  }
  const health = vaultHealth(facts, { today });
  return {
    title,
    rows: [["Health score", `${health.score} / 100`], ...health.breakdown.map((item): [string, string] => [item.label, count(item.count)])],
    score: health.score,
    day: today,
  };
}

/** The line a block over the whole vault prints in place of numbers. */
export function analyticsPlaceholder(block: AnalyticsBlock): string {
  return `${analyticsTitle(block)}: live in Noter (${ANALYTICS_SCOPE_LABEL[block.scope]}, ${ANALYTICS_SECTION_LABEL[block.section]}).`;
}

/**
 * The block in the saved file: a small table of the note's numbers, or,
 * without the note (a block marked up on its own) or over the whole
 * vault, a line naming it.
 */
export function analyticsMarkup(block: AnalyticsBlock, doc?: NoterDoc): string {
  const snapshot = doc ? analyticsSnapshot(block, doc) : null;
  const caption = block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "";
  const body = snapshot
    ? `<table class="noter-analytics__table"><thead><tr><th colspan="2">${escapeHtml(snapshot.title)}</th></tr></thead><tbody>` +
      snapshot.rows.map(([label, value]) => `<tr><th scope="row">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join("") +
      `</tbody></table><p class="noter-analytics__note">Snapshot of ${escapeHtml(snapshot.day)}; live in Noter.</p>`
    : `<p class="noter-analytics__note">${escapeHtml(analyticsPlaceholder(block))}</p>`;
  return `<figure class="noter-figure noter-analytics" id="${escapeHtml(block.id)}" data-scope="${block.scope}" data-section="${block.section}">${body}${caption}</figure>`;
}
