import { describe, expect, test } from "bun:test";
import { renderGantt } from "./gantt";
import { emptyProject, makeResource, makeTask, schedule, setBaseline } from "./project";
import type { Project, ProjectTask } from "../../shared/types";

const MON = "2026-10-05";

function plan(...tasks: Partial<ProjectTask>[]): Project {
  const project = emptyProject("Test", MON);
  project.tasks = tasks.map((fields) => makeTask({ start: MON, ...fields }));
  schedule(project);
  return project;
}

function count(svg: string, pattern: RegExp): number {
  return svg.match(pattern)?.length ?? 0;
}

describe("Gantt chart, more", () => {
  test("month scale heads the chart with years and month initials", () => {
    const project = plan({ name: "Long", duration: 120 });
    const { svg } = renderGantt(project, { scale: "month", today: "2020-01-01" });
    expect(svg).toContain(">2026<");
    expect(svg).toContain(">2027<");
    expect(svg).toMatch(/>N<|>Nov</);
    // Today is far away: no marker.
    expect(svg).not.toContain("<title>Today</title>");
  });

  test("chart only drops the table", () => {
    const project = plan({ name: "Alpha", duration: 2 });
    const full = renderGantt(project, { today: MON });
    const chart = renderGantt(project, { today: MON, chartOnly: true });
    expect(full.geometry.x0).toBeGreaterThan(0);
    expect(chart.geometry.x0).toBe(0);
    // The name moves beside its bar.
    expect(chart.svg).toContain(">Alpha<");
  });

  test("a baseline draws a thin grey bar under each task", () => {
    const project = plan({ name: "A", duration: 2 }, { name: "B", duration: 3 });
    setBaseline(project);
    const { svg } = renderGantt(project, { today: MON, baseline: true });
    expect(count(svg, /fill="#9aa5b1"/g)).toBe(2);
    expect(count(renderGantt(project, { today: MON, baseline: false }).svg, /fill="#9aa5b1"/g)).toBe(0);
  });

  test("a manual summary not covering its children shows their span underneath", () => {
    const project = emptyProject("Test", MON);
    project.tasks = [
      makeTask({ name: "S", mode: "manual", start: MON, finish: "2026-10-20" }),
      makeTask({ name: "C", level: 2, start: MON, duration: 2 }),
    ];
    schedule(project);
    const { svg } = renderGantt(project, { today: MON });
    expect(svg).toContain('opacity="0.7"');
    expect(svg).toContain('class="ng-summary"');
  });

  test("progress fills part of the bar", () => {
    const project = plan({ name: "A", duration: 4, percent: 50 });
    const none = plan({ name: "A", duration: 4, percent: 0 });
    const withFill = renderGantt(project, { today: MON }).svg;
    const without = renderGantt(none, { today: MON }).svg;
    expect(count(withFill, /<rect /g)).toBeGreaterThan(count(without, /<rect /g));
  });

  test("a successor starting before its predecessor ends loops back round", () => {
    const project = plan({ name: "A", duration: 5 }, { name: "B", duration: 1 });
    const [a, b] = project.tasks as [ProjectTask, ProjectTask];
    b.links.push({ taskId: a.id, type: "FS", lag: -4 });
    schedule(project);
    const { svg } = renderGantt(project, { today: MON, links: true });
    expect(svg).toMatch(/d="M[\d.]+ [\d.]+h6V[\d.]+H[\d.]+V[\d.]+H[\d.]+"/);
  });

  test("predecessor, resource and percent columns", () => {
    const project = plan({ name: "A", duration: 2 }, { name: "B", duration: 2, percent: 40 });
    const [a, b] = project.tasks as [ProjectTask, ProjectTask];
    b.links.push({ taskId: a.id, type: "FS", lag: 0 });
    const ann = makeResource({ name: "Ann" });
    project.resources = [ann];
    b.assignments = [{ resourceId: ann.id, units: 1 } as never];
    schedule(project);
    const { svg } = renderGantt(project, { today: MON, columns: ["name", "predecessors", "resources", "percent"] });
    expect(svg).toContain(">1<");
    expect(svg).toContain("Ann");
    expect(svg).toContain(">40%<");
  });
});
