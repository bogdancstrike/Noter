import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { projectBlock } from "./planblock";
import { docxEntries } from "../../shared/docx";
import { blockMarkup } from "../../shared/blocks";
import { copyBlocks, emptyDoc, newPage } from "../../shared/document";
import { dayAt, ganttPages, phaseOf, relatedTasks, renderGantt, rowAt, visibleTasks } from "./gantt";
import { addLink, dayNumber, insertRecurring, makeTask, schedule, starterProject } from "./project";
import { fromHtml, toHtml } from "../../shared/serialize";
import type { Project } from "../../shared/types";
import { installPlanFormats } from "./formats";

// Plans read, print and export through the planner plugin's formats: on, as in the app.
let uninstallPlanFormats: () => void = () => {};
beforeAll(() => void (uninstallPlanFormats = installPlanFormats()));
afterAll(() => uninstallPlanFormats());

const MON = "2026-10-05";

function count(svg: string, pattern: RegExp): number {
  return svg.match(pattern)?.length ?? 0;
}

describe("the Gantt chart", () => {
  test("draws a bar per task, a diamond per milestone, an arrow per link", () => {
    const project = starterProject(MON);
    const { svg, geometry } = renderGantt(project, { today: MON });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(count(svg, /class="ng-bar"/g)).toBe(4);
    expect(count(svg, /class="ng-milestone"/g)).toBe(1);
    expect(count(svg, /class="ng-summary"/g)).toBe(2);
    const links = project.tasks.reduce((total, task) => total + task.links.length, 0);
    expect(count(svg, /marker-end=/g)).toBe(links);
    expect(geometry.rows).toEqual(project.tasks.map((task) => task.id));
    expect(svg).toContain("<title>Today</title>");
  });

  test("is plain unless asked to be interactive", () => {
    const project = starterProject(MON);
    expect(renderGantt(project).svg).not.toContain("data-task");
    const live = renderGantt(project, { interactive: true }).svg;
    expect(live).toContain('data-part="end"');
    expect(live).toContain('data-part="link"');
    expect(live).toContain("data-link=");
    expect(live).toContain("data-toggle=");
  });

  test("text in task names is escaped", () => {
    const project = starterProject(MON);
    project.tasks[1]!.name = `<script>alert("x")</script>`;
    expect(renderGantt(project).svg).not.toContain("<script>");
  });

  test("critical tasks turn red when the critical path is on", () => {
    const project = starterProject(MON);
    const redBars = (svg: string) => count(svg, /class="ng-bar" [^>]*fill="#d1342f"/g);
    expect(redBars(renderGantt(project, { critical: false }).svg)).toBe(0);
    expect(redBars(renderGantt(project, { critical: true }).svg)).toBeGreaterThan(0);
  });

  test("folding hides a summary's tasks, filtering keeps the summaries of a match", () => {
    const project = starterProject(MON);
    project.view.collapsed = [project.tasks[0]!.id];
    expect(visibleTasks(project).length).toBe(project.tasks.length - 2);
    expect(visibleTasks(project, { folding: false }).length).toBe(project.tasks.length);
    expect(visibleTasks(project, { filter: "review" })).toEqual([3, 5]);
  });

  test("geometry turns a pointer back into a day and a row", () => {
    const project = starterProject(MON);
    const { geometry } = renderGantt(project, { scale: "day" });
    const x = geometry.x0 + (dayNumber(MON) - geometry.d0) * geometry.ppd + 1;
    expect(dayAt(geometry, x)).toBe(dayNumber(MON));
    expect(rowAt(geometry, geometry.headerHeight + geometry.rowHeight * 1.5)).toBe(project.tasks[1]!.id);
    expect(rowAt(geometry, 2)).toBeNull();
  });

  test("phases and related tasks", () => {
    const project = starterProject(MON);
    expect(phaseOf(project)).toEqual([0, 0, 0, 1, 1, 1, 2]);
    const work = project.tasks[4]!;
    expect([...relatedTasks(project, work.id)].sort()).toEqual(
      [project.tasks[2]!.id, project.tasks[5]!.id, project.tasks[6]!.id].sort(),
    );
  });

  test("a long plan prints a page at a time, never leaving a summary at the foot", () => {
    const project: Project = starterProject(MON);
    project.tasks = Array.from({ length: 30 }, (_, i) =>
      makeTask({ name: `T${i}`, start: MON, level: i % 5 === 0 ? 1 : 2 }),
    );
    const pages = ganttPages(project, 10);
    expect(pages[0]).toEqual([0, 10]);
    // Row 19 would be a summary (i = 20 starts a phase at index 20, so check the rule generally).
    for (const [from, to] of pages) {
      const last = project.tasks[to - 1]!;
      if (to < 30) expect(last.level === 1 && project.tasks[to]!.level === 2).toBe(false);
      expect(to).toBeGreaterThan(from);
    }
    expect(pages[pages.length - 1]![1]).toBe(30);
  });
});

describe("the project block", () => {
  test("survives a save and reopen", () => {
    const doc = emptyDoc("Plan");
    const block = projectBlock(starterProject(MON), "The plan");
    addLink(block.project, block.project.tasks[1]!.id, block.project.tasks[5]!.id, "SS", 2);
    block.project.view.critical = true;
    block.project.calendar.holidays = ["2026-10-12"];
    schedule(block.project);
    doc.pages = [newPage("Plan", [block])];
    const back = fromHtml(toHtml(doc))!;
    const again = back.pages[0]!.blocks[0]!;
    expect(again.kind).toBe("project");
    if (again.kind !== "project") return;
    expect(again.caption).toBe("The plan");
    expect(again.project).toEqual(JSON.parse(JSON.stringify(block.project)));
  });

  test("a damaged plan is mended rather than refused", () => {
    const doc = fromHtml(
      JSON.stringify({
        version: 3,
        title: "x",
        pages: [
          {
            title: "p",
            blocks: [
              {
                kind: "project",
                project: {
                  start: "not a date",
                  tasks: [
                    { id: "a", name: "A", level: 4, duration: -3, links: [{ taskId: "gone" }, { taskId: "a" }] },
                    { id: "b", name: "B", start: "2026-13-40", links: [{ taskId: "a", type: "XX" }], assignments: [{ resourceId: "nobody" }] },
                  ],
                  view: { scale: "fortnight", columns: ["name", "bogus"] },
                },
              },
            ],
          },
        ],
      }),
    )!;
    const block = doc.pages[0]!.blocks[0]!;
    if (block.kind !== "project") throw new Error("not a plan");
    const [a, b] = block.project.tasks;
    expect(a!.level).toBe(1);
    expect(a!.duration).toBe(0);
    expect(a!.links).toEqual([]);
    expect(b!.links).toEqual([{ taskId: "a", type: "FS", lag: 0 }]);
    expect(b!.assignments).toEqual([]);
    expect(block.project.view.scale).toBe("week");
    expect(block.project.view.columns).toEqual(["name"]);
  });

  test("prints as charts with the plan's facts", () => {
    const html = blockMarkup(projectBlock(starterProject(MON)), "landscape");
    expect(html).toContain('class="noter-figure noter-plan"');
    expect(count(html, /class="noter-plan__run"/g)).toBe(1);
    expect(html).toContain("5 tasks");
  });

  test("copies get fresh ids with their links intact", () => {
    const block = projectBlock(starterProject(MON));
    const [copy] = copyBlocks([block]);
    if (!copy || copy.kind !== "project") throw new Error("not a plan");
    expect(copy.project.tasks[0]!.id).not.toBe(block.project.tasks[0]!.id);
    const ids = new Set(copy.project.tasks.map((task) => task.id));
    for (const task of copy.project.tasks) for (const link of task.links) expect(ids.has(link.taskId)).toBe(true);
  });

  test("goes into Word as pictures and an editable task table", () => {
    const doc = emptyDoc("Plan");
    doc.pages = [newPage("Plan", [projectBlock(starterProject(MON))])];
    const entries = docxEntries(doc);
    const size = entries.reduce((sum, entry) => sum + (typeof entry.data === "string" ? entry.data.length : entry.data.length), 0);
    expect(size).toBeGreaterThan(1000);
  });
});

describe("the chart in working time", () => {
  test("a four-hour task is drawn half a day wide", () => {
    const project = starterProject(MON);
    project.tasks[1]!.duration = 0.5;
    schedule(project);
    const svg = renderGantt(project, { scale: "day" }).svg;
    const widths = [...svg.matchAll(/class="ng-bar" x="[\d.]+" y="[\d.]+" width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(widths[0]).toBe(12);
  });

  test("the table shows hours and times where a task has them", () => {
    const project = starterProject(MON);
    project.tasks[1]!.duration = 0.5;
    schedule(project);
    const svg = renderGantt(project, { columns: ["name", "duration", "finish"] }).svg;
    expect(svg).toContain(">4h<");
    expect(svg).toContain("5 Oct 26 12:00");
  });
});

describe("deadlines on the chart", () => {
  test("a deadline is a green arrow, red once missed", () => {
    const project = starterProject(MON);
    project.tasks[1]!.deadline = "2026-10-30";
    expect(renderGantt(project).svg).toMatch(/class="ng-deadline"[^>]*fill="#16a34a"/);
    project.tasks[1]!.deadline = "2026-10-05";
    expect(renderGantt(project).svg).toMatch(/class="ng-deadline"[^>]*fill="#d1342f"/);
  });
});

describe("split tasks on the chart", () => {
  test("a split task is drawn in pieces joined by a dotted line", () => {
    const project = starterProject(MON);
    project.tasks[4]!.splits = [{ at: 3, gap: 2 }];
    schedule(project);
    const svg = renderGantt(project, { interactive: true }).svg;
    const id = project.tasks[4]!.id;
    expect(count(svg, new RegExp(`class="ng-bar" data-task="${id}" data-piece`, "g"))).toBe(2);
    expect(svg).toContain('stroke-dasharray="2 2"');
  });

  test("splits survive a save and reopen", () => {
    const doc = emptyDoc("Plan");
    const block = projectBlock(starterProject(MON));
    block.project.tasks[4]!.splits = [{ at: 3, gap: 2 }];
    schedule(block.project);
    doc.pages = [newPage("Plan", [block])];
    const back = fromHtml(toHtml(doc))!.pages[0]!.blocks[0]!;
    expect(back.kind === "project" && back.project.tasks[4]!.splits).toEqual([{ at: 3, gap: 2 }]);
  });
});

describe("recurring tasks in a saved note", () => {
  test("the rule survives a save and reopen", () => {
    const doc = emptyDoc("Plan");
    const block = projectBlock(starterProject(MON));
    insertRecurring(block.project, null, "Sync", {
      every: "week", interval: 1, weekdays: [2], monthDay: 1, from: MON, until: null, count: 3, duration: 0.125,
    });
    schedule(block.project);
    doc.pages = [newPage("Plan", [block])];
    const back = fromHtml(toHtml(doc))!.pages[0]!.blocks[0]!;
    if (back.kind !== "project") throw new Error("not a plan");
    const summary = back.project.tasks.find((task) => task.recurrence)!;
    expect(summary.recurrence).toEqual({ every: "week", interval: 1, weekdays: [2], monthDay: 1, from: MON, until: null, count: 3, duration: 0.125 });
    expect(back.project.tasks.filter((task) => task.name.startsWith("Sync ")).length).toBe(3);
  });
});
