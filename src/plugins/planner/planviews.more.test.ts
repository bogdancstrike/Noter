import { describe, expect, test } from "bun:test";
import { calendarMonth, monthTitle, renderCalendar, renderNetwork, renderTimeline, shiftMonth } from "./planviews";
import { emptyProject, makeTask, schedule, starterProject } from "./project";
import { renderGantt } from "./gantt";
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

describe("network diagram", () => {
  test("one box per task (summaries left out), arrows from summary links reach every leaf", () => {
    const project = plan(
      { name: "Phase" },
      { name: "A", level: 2, duration: 2 },
      { name: "B", level: 2, duration: 1 },
      { name: "After", duration: 1 },
    );
    const [phase, , , after] = project.tasks as ProjectTask[];
    after!.links.push({ taskId: phase!.id, type: "FS", lag: 0 });
    const { svg, width } = renderNetwork(project, { interactive: true, selected: after!.id });
    expect(count(svg, /class="nd-box"/g)).toBe(3);
    expect(count(svg, /marker-end=/g)).toBe(2);
    expect(svg).toContain(`data-task="${after!.id}"`);
    expect(svg).toContain('stroke="#0b6e8a"');
    expect(svg).not.toContain(">Phase<");
    // Two columns: the phase's tasks, then the one after.
    expect(width).toBe(20 * 2 + 2 * (176 + 56) - 56);
  });

  test("critical colouring can be turned off; milestones are rounded and named so", () => {
    const project = plan({ name: "A", duration: 2 }, { name: "Done", duration: 0 });
    project.tasks[1]!.links.push({ taskId: project.tasks[0]!.id, type: "FS", lag: 0 });
    const plain = renderNetwork(project, { critical: false }).svg;
    expect(plain).toContain(">Milestone<");
    expect(plain).toContain('rx="18"');
    expect(plain).not.toContain("url(#nd-crit)");
    expect(renderNetwork(project).svg).toContain("url(#nd-crit)");
  });
});

describe("calendar view", () => {
  test("shiftMonth crosses year ends both ways", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-05", 0)).toBe("2026-05");
  });

  test("monthTitle spells the month out", () => {
    expect(monthTitle("2026-10")).toBe("October 2026");
    expect(monthTitle("2027-01")).toBe("January 2027");
  });

  test("opens on today's month when the plan runs through it, else on its first", () => {
    const project = starterProject(MON);
    expect(calendarMonth(project, "2026-10-20")).toBe("2026-10");
    expect(calendarMonth(project, "2030-01-01")).toBe("2026-10");
  });

  test("a week with more bars than lanes says how many more", () => {
    const tasks = Array.from({ length: 4 }, (_, i) => ({ name: `T${i}`, duration: 3 }));
    const project = plan(...tasks);
    const { svg } = renderCalendar(project, "2026-10", { lanes: 2, interactive: true, selected: project.tasks[0]!.id, today: MON });
    expect(svg).toContain("+ 2 more");
    expect(count(svg, /class="cv-bar"/g)).toBe(2);
    expect(svg).toContain('stroke-width="2"');
    expect(svg).toContain('rx="7" fill="#0b6e8a"');
  });
});

describe("timeline view", () => {
  test("marks today when it falls inside the plan, from the options or the status date", () => {
    const project = plan({ name: "A", duration: 10 });
    expect(renderTimeline(project, { today: "2026-10-08" }).svg).toContain(">Today<");
    expect(renderTimeline(project, { today: "2027-06-01" }).svg).not.toContain(">Today<");
    project.statusDate = "2026-10-07";
    expect(renderTimeline(project).svg).toContain(">Today<");
  });
});

describe("timeline milestones", () => {
  test("milestones are labelled diamonds above the bars, staggered when close", () => {
    const project = plan({ name: "Work", duration: 20 }, { name: "Kickoff", duration: 0 }, { name: "Review", duration: 0 });
    const { svg } = renderTimeline(project, { today: "2030-01-01" });
    expect(svg).toContain("Kickoff · ");
    expect(svg).toContain("Review · ");
    expect(count(svg, /l6 6l-6 6l-6 -6z/g)).toBe(2);
    // Both on the same day: the second label drops to the next row.
    expect(svg).toMatch(/<text x="[\d.]+" y="26" font-size="10.5"[^>]*>Kickoff/);
    expect(svg).toMatch(/<text x="[\d.]+" y="42" font-size="10.5"[^>]*>Review/);
  });
});

test("a plan that is one loop still has a network drawn, and ids are written as text", () => {
  const project = emptyProject("Loop", "2026-10-05");
  project.tasks = [makeTask({ id: `a"><img src=x>`, name: "A", start: MON }), makeTask({ id: "b", name: "B", start: MON })];
  project.tasks[0]!.links = [{ taskId: "b", type: "FS", lag: 0 }];
  project.tasks[1]!.links = [{ taskId: `a"><img src=x>`, type: "FS", lag: 0 }];
  const network = renderNetwork(project, { interactive: true });
  expect(Number.isFinite(network.width) && Number.isFinite(network.height)).toBe(true);
  expect(network.svg).not.toContain("NaN");
  for (const svg of [network.svg, renderGantt(project, { interactive: true }).svg, renderCalendar(project, "2026-10", { interactive: true }).svg]) {
    expect(svg).not.toContain("<img");
    expect(svg).toContain("a&quot;&gt;");
  }
});
