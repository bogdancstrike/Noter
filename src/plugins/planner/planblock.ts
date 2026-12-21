/**
 * Plan blocks and plan notes: the planner's stored form. A plan is saved
 * as a top-level block of kind "project" (older than plugins, so the
 * plugin registers its block under that kind: `registerBlock({ kind })`).
 * DOM-free.
 */
import { newId } from "../../shared/diagram";
import { emptyDoc, newPage } from "../../shared/document";
import type { Block, NoterDoc, Project, ProjectBlock } from "../../shared/types";
import { starterProject } from "./project";

/** A project plan. A new one starts from a small worked plan, as a diagram starts blank. */
export function projectBlock(project: Project = starterProject(), caption = ""): ProjectBlock {
  return { kind: "project", id: newId("pj"), caption, project };
}

/**
 * A note made from a plan: what opening a project file gives you. One
 * landscape page, since a Gantt chart is wider than it is tall, named
 * after the plan, with the plan's own facts as the caption's place.
 */
export function projectDoc(project: Project): NoterDoc {
  const doc = emptyDoc(project.name || "Project");
  const page = newPage(project.name || "Plan", [projectBlock(project)]);
  page.orientation = "landscape";
  page.showTitle = false;
  doc.pages = [page];
  return doc;
}

export function isPlan(block: Block | null | undefined): block is ProjectBlock {
  return !!block && block.kind === "project";
}

/** The plans of a note, page by page. */
export function plansOf(doc: NoterDoc): ProjectBlock[] {
  return doc.pages.flatMap((page) => page.blocks.filter(isPlan));
}

/** The plan a project export is about: the one named, else the first. */
export function pickProject(doc: NoterDoc, blockId?: string): ProjectBlock {
  const plans = plansOf(doc);
  const found = plans.find((block) => block.id === blockId) ?? plans[0];
  if (!found) throw new Error("This note has no project plan to write.");
  return found;
}
