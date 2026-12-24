import { escapeAttr } from "./controls";
import { phaseColour, phaseOf, type GanttGeometry } from "./gantt";
import { planSchedule } from "./plancache";
import { formatDate, isoDate } from "./project";
import { scrollToDay, statusDay } from "./reveal";
import { h } from "./bridge";
import { inkOn } from "../../shared/personalize";
import type { Project } from "../../shared/types";

/**
 * Project's Timeline: the whole plan in one thin strip, its phases as
 * blocks, the milestones as diamonds, today, and a frame round the
 * stretch the chart below is showing. Click to go there. It stays a
 * strip whatever the plan: phases that find no room are counted.
 */

/** Phases that overlap go in lanes, one above the other, as Project stacks them; this many at most. */
export const LANES = 3;
const LANE_HEIGHT = 17;
/** The least a phase is wide, and milestones are apart, in percent of the strip: closer than that they are one mark. */
const LEAST = 0.4;

export function timelineStrip(project: Project): HTMLElement {
  const { info, start, finish } = planSchedule(project);
  const total = Math.max(1, finish - start + 1);
  const pct = (day: number) => ((day - start) / total) * 100;
  const phases = phaseOf(project);
  const parts: string[] = [];
  /** Where each lane is free from, in percent. */
  const free: number[] = [];
  let over = 0;
  let last = -LEAST;
  project.tasks.forEach((task, i) => {
    const entry = info[i]!;
    const milestone = !entry.summary && (task.milestone || task.duration === 0);
    if (milestone) {
      const at = pct(entry.start + 0.5);
      if (Math.abs(at - last) < LEAST) return;
      last = at;
      parts.push(`<div class="pl-timeline__milestone" style="left:${at}%" title="${escapeAttr(task.name)} · ${formatDate(isoDate(entry.start))}"></div>`);
      return;
    }
    if (task.level !== 1) return;
    const left = pct(entry.start);
    const width = Math.max(LEAST, pct(entry.finish + 1) - left);
    let lane = free.findIndex((from) => from <= left + 1e-9);
    if (lane < 0) lane = free.length;
    if (lane >= LANES) return void (over += 1);
    free[lane] = left + width;
    // The label in whichever of white or near-black reads on the phase's colour.
    const fill = task.color || phaseColour(phases[i]!);
    parts.push(
      `<div class="pl-timeline__phase" style="left:${left}%;width:${width}%;top:${3 + lane * LANE_HEIGHT}px;background:${fill};color:${inkOn(fill, "#000000")}" title="${escapeAttr(task.name)} \u00b7 ${formatDate(isoDate(entry.start))} \u2192 ${formatDate(isoDate(entry.finish))}"><span>${escapeAttr(task.name)}</span></div>`,
    );
  });
  const today = statusDay(project);
  if (today >= start && today <= finish) parts.push(`<div class="pl-timeline__today" style="left:${pct(today + 0.5)}%"></div>`);
  const strip = h("div.pl-timeline", {
    title: "The whole plan: click to scroll the chart there",
    dataset: { start: String(start), total: String(total) },
    html:
      `<span class="pl-timeline__date">${formatDate(isoDate(start))}</span>` +
      `<div class="pl-timeline__track" style="height:${Math.max(1, free.length) * LANE_HEIGHT + 6}px">${parts.join("")}<div class="pl-timeline__window"></div></div>` +
      (over ? `<span class="pl-timeline__more" title="${over} more overlap these: the chart below shows them all">+${over} more</span>` : "") +
      `<span class="pl-timeline__date">${formatDate(isoDate(finish))}</span>`,
  });
  strip.addEventListener("click", (event) => {
    const box = strip.querySelector<HTMLElement>(".pl-timeline__track")!.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    if (ratio < 0 || ratio > 1) return;
    scrollToDay(start + Math.round(ratio * total));
  });
  return strip;
}

/** Moves the frame on the strip to what the chart shows. */
export function moveFrame(strip: HTMLElement, geometry: GanttGeometry, cbody: HTMLElement): void {
  const frame = strip.querySelector<HTMLElement>(".pl-timeline__window")!;
  const start = Number(strip.dataset.start);
  const total = Number(strip.dataset.total);
  const first = geometry.d0 + cbody.scrollLeft / geometry.ppd;
  const last = first + cbody.clientWidth / geometry.ppd;
  const left = Math.max(0, ((first - start) / total) * 100);
  const right = Math.min(100, ((last - start) / total) * 100);
  frame.style.left = `${left}%`;
  frame.style.width = `${Math.max(0, right - left)}%`;
}
