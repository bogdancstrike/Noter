/**
 * The planner turned off and on again, with a plan open: off, the plan
 * stays in the note as a placeholder and is saved exactly as it was read;
 * nothing of the planner is offered; on again, it is a plan again.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { $, $$, settle, until } from "../../../../test/app";
import { openPlan } from "../../../../test/helpers/planner";
import { blockChoiceGroups } from "../../../mainview/blockregistry";
import { allCommands } from "../../../mainview/commands";
import { modeOpen } from "../../../mainview/modes";
import { installedPlugins, setPluginEnabled } from "../../../mainview/plugins/host";
import { paint, state } from "../../../mainview/state";
import { fromHtml, toHtml } from "../../../shared/serialize";
import type { Block, NoterDoc } from "../../../shared/types";
import { planner, state as ui } from "../bridge";

afterAll(async () => {
  if (!installedPlugins().find((record) => record.id === "planner")?.active) await setPluginEnabled("planner", true);
});

/** The note's saved document (the JSON in the file). */
function savedDoc(html: string): NoterDoc {
  const json = /<script type="application\/json" id="noter-document">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!json) throw new Error("no noter-document in the file");
  return JSON.parse(json) as NoterDoc;
}

function planIn(doc: NoterDoc): Block {
  const found = doc.pages.flatMap((page) => page.blocks).find((block) => block.kind === "project");
  if (!found) throw new Error("no plan in the note");
  return found;
}

const pickerTitles = () => blockChoiceGroups().flatMap((group) => group.choices.map((choice) => choice.label));
const plannerCommands = () => allCommands().filter((command) => command.id.startsWith("planner."));

describe("the planner off and on, with a plan open", () => {
  test("off: a placeholder, kept byte for byte; on: a plan again", async () => {
    await openPlan(true);
    expect(modeOpen()).toBe(true);
    const blockId = ui.plan.blockId!;
    const before = toHtml(state.doc);
    const stored = JSON.stringify(planIn(savedDoc(before)));
    expect(plannerCommands().length).toBeGreaterThan(2);
    expect(pickerTitles()).toContain("Project plan");

    await setPluginEnabled("planner", false);
    await settle(2);
    // The planner shut; nothing of it is offered.
    expect(modeOpen()).toBe(false);
    expect(document.querySelector('section.mode-root[data-mode="planner.planner"], section.mode-root[data-mode="planner"]')).toBeNull();
    expect(plannerCommands()).toEqual([]);
    expect(pickerTitles()).not.toContain("Project plan");
    expect(document.querySelector("style[data-plugin=planner]")).toBeNull();
    // The plan is a placeholder that names its plugin.
    paint("doc");
    const placeholder = await until(() => document.querySelector<HTMLElement>('.pblock--missing[data-type="project"]'), 2000, "the placeholder");
    expect(placeholder.textContent).toContain("Project plan — its plugin (Project planner) is off or not installed");
    // Saved now, and read and saved again while off: the plan's data is the same, byte for byte.
    const off = toHtml(state.doc);
    expect(JSON.stringify(planIn(savedDoc(off)))).toBe(stored);
    const reread = fromHtml(before)!;
    expect(JSON.stringify(planIn(savedDoc(toHtml(reread))))).toBe(stored);
    expect(planIn(state.doc).id).toBe(blockId);
    // The status bar no longer counts plans.
    expect($("#statusbar .status__hint").textContent ?? "").not.toMatch(/plan/);

    await setPluginEnabled("planner", true);
    await settle(2);
    paint("doc");
    // On again: the same plan, drawn as a plan; the planner opens on it.
    expect(document.querySelector('.pblock--missing[data-type="project"]')).toBeNull();
    expect(plannerCommands().length).toBeGreaterThan(2);
    expect(pickerTitles()).toContain("Project plan");
    expect(JSON.stringify(planIn(savedDoc(toHtml(state.doc))))).toBe(stored);
    expect($$(".plan__chart").length).toBeGreaterThan(0);
    // The block's Open (what double-clicking it does).
    planner.open(blockId);
    expect(modeOpen()).toBe(true);
    expect(ui.plan.blockId).toBe(blockId);
  });
});
