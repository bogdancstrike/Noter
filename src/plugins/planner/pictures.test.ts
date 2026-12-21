import { describe, expect, test } from "bun:test";
import { PLAN_VIEWS, planPicture } from "./pictures";
import { parseResources, schedule, starterProject } from "./project";
import { parseXml } from "../../shared/xml";

const MON = "2026-10-05";

describe("pictures of every view", () => {
  const project = starterProject(MON);
  parseResources(project, project.tasks[4]!, "Ana, Dan");
  schedule(project);

  for (const view of PLAN_VIEWS) {
    test(`${view} is a whole SVG drawing with a size`, () => {
      const svg = planPicture(project, view);
      const root = parseXml(svg);
      expect(root.name).toBe("svg");
      expect(Number(root.attrs.width)).toBeGreaterThan(100);
      expect(Number(root.attrs.height)).toBeGreaterThan(40);
      expect(svg).not.toContain("data-task");
    });
  }

  test("the timeline names its phases and milestones", () => {
    const svg = planPicture(project, "timeline");
    expect(svg).toContain(">Plan<");
    expect(svg).toContain("Done ·");
  });

  test("the usage picture has each resource and its hours", () => {
    const svg = planPicture(project, "usage");
    expect(svg).toContain("Ana (100%)");
    expect(svg).toContain("80h");
  });

  test("the Gantt picture follows a filter", () => {
    expect(planPicture(project, "gantt", { filter: "review" })).not.toContain(">Design<");
  });
});
