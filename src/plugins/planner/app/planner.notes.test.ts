/**
 * Two notes with the planner open in both: what is typed, asked or
 * dragged in one ends in that one, also when the other is its copy and
 * shares every id. And a note whose plan holds dates past the limits
 * says on opening what was changed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, backend, settle } from "../../../../test/app";
import { clearToasts, dialogButton, id, names, openPlan, pickRows, project, row, toasts } from "../../../../test/helpers/planner";
import { fromHtml, toHtml } from "../../../shared/serialize";
import type { ProjectBlock } from "../../../shared/types";
import { activeNote, file, openNoteDoc, paint, state as app, tabs, undo } from "../../../mainview/state";
import { state as ui, stillHere } from "../bridge";
import { newPlan } from "../glue";
import { startEdit } from "../celledit";
import { recurrenceDialog } from "../planner";
import { change } from "../plannerops";

const input = (selector: string) => $(selector) as HTMLInputElement;
const ctrlTab = () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true, cancelable: true }));
const planOf = (noteId: string) => JSON.stringify(tabs.list().find((note) => note.id === noteId)!.doc);

/** Note `a` in front, `b` after it, the planner open on the same picked row of both. */
async function twoNotes(copy: boolean): Promise<{ a: string; b: string }> {
  await openPlan(true);
  const a = activeNote().id;
  const block = ui.plan.blockId!;
  if (copy) {
    openNoteDoc(structuredClone(app.doc));
    ui.plan.blockId = block;
  } else newPlan(true);
  pickRows("Design");
  ui.plan.details = true;
  paint();
  const b = activeNote().id;
  tabs.select(a);
  pickRows("Design");
  ui.plan.details = true;
  paint();
  await settle(2);
  return { a, b };
}

/** From `a` to the other note by Ctrl Tab, however many tabs there are between. */
async function leave(b: string): Promise<void> {
  ctrlTab();
  if (activeNote().id !== b) tabs.select(b);
  await settle(3);
  expect(activeNote().id).toBe(b);
}

for (const copy of [false, true]) {
  describe(copy ? "a note and its copy" : "two notes", () => {
    test("text half typed goes into the note it was typed in, as one undo step", async () => {
      const { a, b } = await twoNotes(copy);
      const other = planOf(b);
      for (const [selector, text] of [["#pl-name", "Typed for A"], ["#pl-d-name", "Drawings"], ["#pl-d-notes", "Ask Dan"]] as const) {
        input(selector).focus();
        input(selector).value = text;
        await leave(b);
        expect(input(selector).value).not.toBe(text);
        (document.activeElement as HTMLElement).blur();
        await settle(2);
        expect(planOf(b)).toBe(other);
        tabs.select(a);
        await settle(2);
        expect(planOf(a)).toContain(text);
      }
    });

    test("a cell half typed is taken in its own plan, and no box opens in the other", async () => {
      const { a, b } = await twoNotes(copy);
      const other = planOf(b);
      startEdit(id("Design"), "name");
      input(".pl-cell__edit").value = "Drawings";
      await leave(b);
      expect($$(".pl-cell__edit")).toHaveLength(0);
      expect(planOf(b)).toBe(other);
      tabs.select(a);
      expect(names()).toContain("Drawings");
    });

    test("a date that is refused is dropped, not carried over", async () => {
      const { a, b } = await twoNotes(copy);
      const before = [planOf(a), planOf(b)];
      input("#pl-d-start").focus();
      input("#pl-d-start").value = "2101-01-01";
      await leave(b);
      input("#pl-d-start").blur();
      expect($$(".pl-problem")).toHaveLength(0);
      expect([planOf(a), planOf(b)]).toEqual(before);
    });

    test("a dialog, a question and a drag end with the note they were begun in", async () => {
      const { a, b } = await twoNotes(copy);
      const before = [planOf(a), planOf(b)];
      recurrenceDialog(project(), null);
      expect(dialogButton("Insert").isConnected).toBe(true);
      const answer = stillHere(settle(2).then(() => "yes"));
      const at = { bubbles: true, button: 0, buttons: 1, clientX: 10 };
      row("Design").dispatchEvent(new PointerEvent("pointerdown", { ...at, clientY: 10 }));
      window.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: 60 }));
      tabs.select(b);
      expect($$("#modal-root .modal")).toHaveLength(0);
      expect($$(".pl-ghost")).toHaveLength(0);
      window.dispatchEvent(new PointerEvent("pointermove", { ...at, clientY: 90 }));
      window.dispatchEvent(new PointerEvent("pointerup", { ...at, clientY: 90 }));
      expect(await answer).toBeNull();
      expect([planOf(a), planOf(b)]).toEqual(before);
    });
  });
}

test("closing the note asks about what was half typed in it", async () => {
  const { a } = await twoNotes(false);
  const note = activeNote();
  note.dirty = false;
  input("#pl-name").focus();
  input("#pl-name").value = "Typed at the end";
  // The question about unsaved work, answered with Cancel.
  backend.on("confirmDiscard", () => ({ choice: "cancel" }));
  const closed = tabs.close(a);
  expect(note.dirty).toBe(true);
  expect(planOf(a)).toContain("Typed at the end");
  expect(await closed).toBe(false);
});

describe("a saved note with dates past the limits", () => {
  let html: string;

  beforeEach(async () => {
    await openPlan(true);
    const doc = structuredClone(app.doc);
    const { project: old } = doc.pages.flatMap((page) => page.blocks).find((block) => block.kind === "project") as ProjectBlock;
    old.tasks.splice(1);
    Object.assign(old.tasks[0]!, { level: 1, mode: "manual", start: "2150-03-01", finish: "2150-06-30", deadline: "9999-12-31" });
    old.calendar.holidays = ["2026-12-25", "2150-12-25", "2151-12-25"];
    html = toHtml(doc);
    clearToasts();
  });

  test("says how many were changed, days off too, and that the file is as it was until saved", async () => {
    openNoteDoc(fromHtml(html)!, "/n/forest.noter.html");
    await settle(3);
    const said = toasts().filter((text) => text.includes("changed in opening"));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("2 dates outside 1900-01-01 to 2100-12-31");
    expect(said[0]).toContain("2 days off");
    expect(said[0]).toContain("1 date that stands for “none”");
    expect(said[0]).toContain("The file keeps the old dates until you save it.");
    expect(app.dirty).toBe(false);
  });

  test("opened from its file, the file is not written; saved, opening it again has nothing to say", async () => {
    const path = join(process.env.HOME!, "forest.noter.html");
    writeFileSync(path, html);
    const said = () => toasts().filter((text) => text.includes("changed in opening")).length;
    await file.open(path);
    await settle(3);
    expect(said()).toBe(1);
    clearToasts();
    // Said once: not on coming back to the note, nor on undoing a change to it.
    const note = activeNote().id;
    newPlan(true);
    tabs.select(note);
    ui.plan.blockId = (app.doc.pages.flatMap((page) => page.blocks).find((block) => block.kind === "project") as ProjectBlock).id;
    change((plan) => void (plan.name = "Renamed"));
    undo();
    await settle(2);
    expect([said(), app.dirty]).toEqual([0, false]);
    // Opened again from the file, which is as it was: said again.
    await file.open(path);
    await settle(3);
    expect([said(), app.dirty, readFileSync(path, "utf8") === html]).toEqual([1, false, true]);
    clearToasts();
    expect(await file.save()).toBe(true);
    expect(readFileSync(path, "utf8")).not.toContain("2150-");
    await file.open(path);
    await settle(3);
    expect(said()).toBe(0);
  });
});
