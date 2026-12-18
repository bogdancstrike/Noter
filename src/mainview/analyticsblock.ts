import { BLOCK_KPIS, overviewTotals } from "../shared/analyticsblock";
import { compactNumber, formatDay } from "../shared/chartgeom";
import { findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import type { ItemRef } from "../shared/itemref";
import {
  ANALYTICS_SCOPE_LABEL,
  ANALYTICS_SCOPES,
  ANALYTICS_SECTION_LABEL,
  ANALYTICS_SECTIONS,
  type AnalyticsBlock,
  type AnalyticsScope,
  type AnalyticsSection,
} from "../shared/types";
import { activityStreaks, kpiSeries, vaultHealth } from "../shared/vaulthealth";
import { activityHeatmap, activityRange, healthGauge, installTips, kpiTile, openAnalytics, scopeActivity, scopeFacts } from "./analyticsview";
import { h } from "./dom";
import { activeNoteKey } from "./platform";
import { edit, state } from "./state";

/**
 * The analytics block in the editor: one part of the Analytics dashboard
 * (analyticsview.ts) in a page, small.
 *
 *   Overview  KPI tiles (pages, words, links, tags, orphans) with their
 *             26-week sparklines
 *   Activity  the 12-month calendar heatmap, cells shrunk
 *   Health    the 0–100 score and how many pages each check flags
 *
 * over this note's pages or the whole vault. The bar switches both (one
 * undo step each, stored on the block) and "Open Analytics" opens the
 * full view on the same scope and tab. Numbers, tiles, heatmap and gauge
 * are the view's own (its exported helpers and its 30 s cache), so the
 * two always agree; styles are analytics.css's, with the sheet's
 * colours (analytics.css, "The analytics block").
 */

/** What a scope reads: the note in front, or (no refs) every note. */
export function scopeRefs(scope: AnalyticsScope): ItemRef[] {
  return scope === "note" ? [{ kind: "note", note: activeNoteKey() }] : [];
}

/** Values of promises that have settled, so a repaint within the cache draws at once instead of flashing "Counting…". */
const settled = new WeakMap<Promise<unknown>, unknown>();

function whenReady<T>(promise: Promise<T>, draw: (value: T) => void, fail: (error: unknown) => void): void {
  if (settled.has(promise)) {
    draw(settled.get(promise) as T);
    return;
  }
  promise.then(
    (value) => {
      settled.set(promise, value);
      draw(value);
    },
    fail,
  );
}

/** The block as it is in the document now (undo swaps the objects under a view). */
function change(id: string, mutate: (block: AnalyticsBlock) => void): void {
  edit(() => {
    const site = findBlock(state.doc, id);
    if (site && site.block.kind === "analytics") mutate(site.block);
  }, "doc");
}

function segment<T extends string>(label: string, values: T[], names: Record<T, string>, on: T, pick: (value: T) => void): HTMLElement {
  return h(
    "div.gblock__seg",
    { role: "group", "aria-label": label },
    ...values.map((value) =>
      h("button.btn.btn--tiny", {
        text: names[value],
        class: on === value ? "btn--on" : "",
        "aria-pressed": String(on === value),
        onClick: () => on !== value && pick(value),
      }),
    ),
  );
}

export function analyticsBlockView(block: AnalyticsBlock): HTMLElement {
  const refs = scopeRefs(block.scope);
  const bar = h(
    "div.gblock__bar.ablock__bar",
    {},
    h("span.gblock__ico", { html: iconSvg("lucide:chart-column", 13), "aria-hidden": "true" }),
    segment("Scope", ANALYTICS_SCOPES, ANALYTICS_SCOPE_LABEL, block.scope, (scope) => change(block.id, (entry) => (entry.scope = scope))),
    segment("Section", ANALYTICS_SECTIONS, ANALYTICS_SECTION_LABEL, block.section, (section) => change(block.id, (entry) => (entry.section = section))),
    h("span.gblock__spacer"),
    h("button.btn.btn--tiny", {
      text: "Open Analytics",
      title: "Open the full Analytics dashboard on the same pages",
      onClick: () => openAnalytics({ refs, tab: block.section }),
    }),
  );

  const body = h("div.ablock__body", { "aria-live": "polite" }, h("p.ablock__wait", { text: "Counting…" }));
  installTips(body);
  paintSection(body, block.section, refs);

  const caption = h("input.gblock__caption", {
    value: block.caption,
    placeholder: "Caption",
    "aria-label": "Analytics caption",
  }) as HTMLInputElement;
  caption.addEventListener("change", () => change(block.id, (entry) => (entry.caption = caption.value)));

  return h("figure.gblock.ablock", { "data-section": block.section, "data-scope": block.scope }, bar, body, caption);
}

/** Fills `body` (keeping its tooltip) once the numbers are in. */
function paintSection(body: HTMLElement, section: AnalyticsSection, refs: ItemRef[]): void {
  const put = (...nodes: HTMLElement[]) => {
    for (const child of [...body.children]) if (!child.classList.contains("an__tip")) child.remove();
    body.prepend(...nodes);
  };
  const fail = (error: unknown) => put(h("p.ablock__wait", { text: `The workspace could not be read: ${error instanceof Error ? error.message : String(error)}` }));
  const today = formatDay(new Date());
  const facts = scopeFacts(refs);

  if (section === "overview") {
    whenReady(
      facts,
      (list) => {
        if (!list.length) return put(h("p.ablock__wait", { text: "No pages here yet." }));
        const totals = overviewTotals(list);
        const series = kpiSeries(list, today, 26);
        const health = () => openAnalytics({ refs, tab: "health" });
        put(h("div.an__tiles.ablock__tiles", {}, ...BLOCK_KPIS.map(({ key, label }) => kpiTile(label, totals[key], series[key], key === "orphans" ? health : undefined))));
      },
      fail,
    );
    return;
  }

  if (section === "activity") {
    const { from, to } = activityRange();
    const activity = scopeActivity(refs);
    whenReady(
      activity,
      (days) => {
        const streaks = activityStreaks(days.days, to);
        const total = days.days.reduce((sum, day) => sum + day.total, 0);
        const day = h("p.ablock__day", { text: "Pick a day for its changes." });
        const byDay = new Map(days.days.map((entry) => [entry.day, entry]));
        const heat = activityHeatmap(days, from, to, (picked) => {
          const entry = byDay.get(picked);
          day.textContent = `${picked}: ${entry?.created ?? 0} created, ${entry?.updated ?? 0} updated`;
        });
        put(
          h(
            "p.ablock__sum",
            {},
            h("b", { text: compactNumber(total) }),
            ` changes on ${streaks.activeDays} day${streaks.activeDays === 1 ? "" : "s"} in 12 months · streak ${streaks.current}, longest ${streaks.longest}`,
          ),
          heat,
          day,
        );
      },
      fail,
    );
    return;
  }

  whenReady(
    facts,
    (list) => {
      if (!list.length) return put(h("p.ablock__wait", { text: "No pages here yet." }));
      const health = vaultHealth(list, { today });
      put(
        h(
          "div.ablock__health",
          { role: "group", "aria-label": `Health score ${health.score} out of 100` },
          healthGauge(health.score),
          h(
            "ul.ablock__checks",
            {},
            ...health.breakdown.map((item) =>
              h("li", { class: item.count ? "is-flagged" : "" }, h("span", { text: item.label }), h("b", { text: String(item.count) })),
            ),
          ),
        ),
      );
    },
    fail,
  );
}
