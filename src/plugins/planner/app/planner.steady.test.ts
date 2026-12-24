/**
 * The planner under someone's hands: clicks and typing survive the redraw
 * a change brings, rows never go deaf, dates no plan can hold are refused
 * where they are typed, and a save shows.
 */
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, click, settle } from "../../../../test/app";
import { backend } from "../../../../test/fakes/backend";
import { hold } from "../../../../test/helpers/hold";
import { cell, clearToasts, id, lastToast, names, openPlan, pickRows, project, row, task } from "../../../../test/helpers/planner";
import { activeNote, allNotes, askBeforeQuitting, canUndo, file, paint, state as app, tabs, undo } from "../../../mainview/state";
import { emitAppEvent, noteRead } from "../../../mainview/appevents";
import { state as ui } from "../bridge";
import { LAST_DATE } from "../limits";
import { startEdit } from "../celledit";
import { showAllColumns, toggleColumn } from "../sheetcolumns";
import { exportPlanPicture } from "../planner";
import { change } from "../plannerops";

const pointer = (type: string, on: EventTarget) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, buttons: type === "pointerdown" ? 1 : 0 }));
const mouse = (type: string, on: EventTarget) => on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 40 }));
const box = () => document.querySelector<HTMLInputElement>(".pl-cell__edit");
const input = (selector: string) => $(selector) as HTMLInputElement;

/** A press and release as a window makes them: the focus moves in between, unless the press was refused it. */
function press(el: HTMLElement | SVGElement, focus: HTMLElement | null = el as HTMLElement): void {
  pointer("pointerdown", el);
  if (mouse("mousedown", el)) focus?.focus();
  pointer("pointerup", el);
  mouse("mouseup", el);
  mouse("click", el);
}

beforeEach(async () => {
  await openPlan(true);
  showAllColumns();
  ui.plan.details = true;
  pickRows("Design");
  clearToasts();
});

describe("the task form", () => {
  test("a name typed, then a button clicked: the name is taken and the click counts, one undo step each", async () => {
    const name = input("#pl-d-name");
    name.focus();
    name.value = "Drawings";
    press($("#pl-critical"));
    await settle(2);
    expect(names()).toContain("Drawings");
    expect(project().view.critical).toBe(true);
    expect(document.activeElement?.id).toBe("pl-critical");
    undo();
    expect(names()).toContain("Drawings");
    undo();
    expect(names()).toContain("Design");
  });

  test("a control with no id of its own keeps the focus; one that went hands it to the form, not to the page", async () => {
    pickRows("Review");
    const lag = $(".pl-linkrow .pl-lag") as HTMLInputElement;
    lag.focus();
    lag.value = "2d";
    lag.dispatchEvent(new Event("change", { bubbles: true }));
    expect(task("Review").links[0]!.lag).toBe(2);
    expect(document.activeElement === $(".pl-linkrow .pl-lag")).toBe(true);
    press($(".pl-linkrow .pl-remove"));
    await settle(2);
    expect(task("Review").links).toEqual([]);
    expect(!!document.activeElement?.closest("#pl-details")).toBe(true);
    // What is typed next names no task.
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    expect(box() === null).toBe(true);
  });

  test("text typed in the form is taken by a press on a bar of the chart", async () => {
    input("#pl-d-notes").focus();
    input("#pl-d-notes").value = "Ask Dan";
    press($(`.ng-hit[data-task="${id("Review")}"]`) as unknown as SVGElement, $("#pl-grid"));
    await settle(2);
    expect(task("Design").notes).toBe("Ask Dan");
    expect(ui.plan.selection).toEqual([id("Review")]);
    expect(input("#pl-d-notes").value).toBe("");
  });

  test("a redraw from elsewhere leaves the half-typed name where it is", () => {
    input("#pl-d-name").focus();
    input("#pl-d-name").value = "Desi";
    paint("modes");
    expect(input("#pl-d-name").value).toBe("Desi");
    expect(document.activeElement === input("#pl-d-name")).toBe(true);
    expect(names()).toContain("Design");
  });
});

describe("a cell being typed into", () => {
  test("a press on the chart takes the text, on a bar or beside it", async () => {
    for (const [name, target] of [["Drawings", () => $(`.ng-hit[data-task="${id("Review")}"]`)], ["Plans", () => $(".pl-chart svg")]] as const) {
      const old = ui.plan.selection[0]!;
      startEdit(old, "name");
      box()!.value = name;
      press(target(), $("#pl-grid"));
      await settle(2);
      expect(project().tasks.find((entry) => entry.id === old)!.name).toBe(name);
      expect(box() === null).toBe(true);
    }
  });

  test("a redraw from elsewhere keeps the box and its text, and Enter still takes it", () => {
    startEdit(id("Design"), "duration");
    box()!.value = "12";
    paint("modes");
    expect(box()!.value).toBe("12");
    box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(task("Design").duration).toBe(12);
    expect(document.activeElement?.id).toBe("pl-grid");
  });

  test("a cell that is not on show is not typed into: the rows go on answering", async () => {
    startEdit(id("Design"), "name");
    ui.plan.filter = "Review";
    paint("modes");
    expect(box() === null).toBe(true);
    pointer("pointerdown", row("Review"));
    pointer("pointerup", window);
    expect(ui.plan.selection).toEqual([id("Review")]);
  });

  test("Add task with a filter on shows the new row, ready to be named", () => {
    ui.plan.filter = "Review";
    paint("modes");
    click($("#pl-add"));
    expect(box()?.value).toBe("New task");
    expect(ui.plan.filter).toBe("");
  });

  test("Tab goes to the next cell on show", () => {
    toggleColumn("duration");
    startEdit(id("Design"), "name");
    box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(box()!.closest<HTMLElement>("[data-field]")!.dataset.field).toBe("start");
    box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }));
    expect(box()!.closest<HTMLElement>("[data-field]")!.dataset.field).toBe("name");
  });
});

describe("dates a plan cannot hold", () => {
  const problem = () => document.getElementById("pl-problem")?.textContent ?? "";

  test("a form's date is refused beside the field, with the text left to correct", () => {
    const before = JSON.stringify(project());
    for (const field of ["pl-d-start", "pl-d-finish", "pl-d-deadline"]) {
      const el = input(`#${field}`);
      el.focus();
      el.value = "2101-01-01";
      el.dispatchEvent(new Event("change", { bubbles: true }));
      expect(problem()).toContain("1900-01-01 to 2100-12-31");
      expect([el.value, el.getAttribute("aria-invalid"), el.isConnected]).toEqual(["2101-01-01", "true", true]);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      expect(problem()).toBe("");
    }
    expect(JSON.stringify(project())).toBe(before);
    const deadline = input("#pl-d-deadline");
    deadline.value = LAST_DATE;
    deadline.dispatchEvent(new Event("change", { bubbles: true }));
    expect(task("Design").deadline).toBe(LAST_DATE);
  });

  test("a cell's date keeps the cell open until it is right", () => {
    startEdit(id("Design"), "start");
    box()!.value = "9999-12-31";
    box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(problem()).toContain("9999-12-31 is outside");
    expect(box()!.value).toBe("9999-12-31");
    box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect([box(), problem()]).toEqual([null, ""]);
    expect(canUndo()).toBe(false);
  });

  test("the plan's own dates and days off are refused the same way", () => {
    ui.plan.tab = "project";
    paint("modes");
    for (const field of ["pl-p-start", "pl-p-status", "pl-holiday"]) {
      input(`#${field}`).value = "1899-12-31";
      input(`#${field}`).dispatchEvent(new Event("change", { bubbles: true }));
      expect(problem()).toContain("1899-12-31 is outside");
    }
    ui.plan.tab = "gantt";
  });

  test("a plan whose tasks run past 2100 says so, and leads to the first", () => {
    expect($$(".pl-stopped")).toHaveLength(0);
    change((p) => {
      for (const entry of p.tasks) if (entry.duration > 1) entry.duration = 10_000;
    });
    expect($(".pl-stopped").textContent).toContain("past the dates a plan can hold");
    expect(task("Done").finish).toBe(LAST_DATE);
    ui.plan.selection = [];
    click($("#pl-stopped-go"));
    expect(ui.plan.selection).toHaveLength(1);
    expect(lastToast()).toBe("");
  });
});

test("a save takes the unsaved dot away and closes Discard", async () => {
  change((p) => void (p.name = "Renamed"));
  expect($$(".pl-dirty")).toHaveLength(1);
  activeNote().dirty = false;
  paint("chrome", "sidebar");
  emitAppEvent("save", { noteId: activeNote().id, path: "/n/a.noter" });
  expect(app.dirty).toBe(false);
  expect($$(".pl-dirty")).toHaveLength(0);
  expect(($("#pl-discard") as HTMLButtonElement).disabled).toBe(true);
});

describe("a field in use when the note is read", () => {
  const typed = () => {
    input("#pl-d-notes").focus();
    input("#pl-d-notes").value = "Ask Dan";
  };

  test("a save, an export and closing Noter take what is half typed", async () => {
    typed();
    app.path = join(tmpdir(), `noter-read-${process.pid}.noter.html`);
    expect(await file.save()).toBe(true);
    expect(task("Design").notes).toBe("Ask Dan");
    expect(readFileSync(app.path, "utf8")).toContain("Ask Dan");
    expect(app.dirty).toBe(false);

    startEdit(id("Design"), "name");
    box()!.value = "Drawings";
    exportPlanPicture(ui.plan.blockId!);
    expect(names()).toContain("Drawings");
    document.getElementById("modal-root")!.innerHTML = "";

    startEdit(id("Review"), "duration");
    box()!.value = "9d";
    noteRead();
    expect(task("Review").duration).toBe(9);
  });

  describe("goes on being typed in where it was", () => {
    const steps = () => activeNote().past.length;
    /** Typed into the field in use, the caret at the end. */
    const type = (field: HTMLInputElement, text: string) => {
      field.value += text;
      field.setSelectionRange(field.value.length, field.value.length);
    };
    const inUse = () => {
      const field = document.activeElement as HTMLInputElement;
      return { id: field.id, value: field.value, caret: field.selectionStart };
    };

    test("a cell: the text is taken once, the space at its end and the caret stay", async () => {
      const task = id("Design");
      for (const read of [noteRead, () => file.save(), () => (exportPlanPicture(ui.plan.blockId!), (document.getElementById("modal-root")!.innerHTML = ""))]) {
        app.path = join(tmpdir(), `noter-cell-${process.pid}.noter.html`);
        startEdit(task, "name");
        await settle(2);
        box()!.value = "";
        type(box()!, "Drawing up the ");
        const before = steps();
        await read();
        await settle(3);
        expect(inUse()).toEqual({ id: `pl-edit-${task}-name`, value: "Drawing up the ", caret: 15 });
        expect(project().tasks.find((entry) => entry.id === task)!.name).toBe("Drawing up the");
        expect(steps()).toBe(before + 1);
        await read();
        expect(steps()).toBe(before + 1);
        type(box()!, "plan");
        box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        expect(project().tasks.find((entry) => entry.id === task)!.name).toBe("Drawing up the plan");
        expect(box() === null).toBe(true);
      }
    });

    test("left as it was taken, a cell makes no second step; Escape leaves what was taken", async () => {
      for (const key of ["Enter", "Escape"]) {
        startEdit(id("Design"), "duration");
        await settle(2);
        box()!.value = key === "Enter" ? "6" : "8";
        noteRead();
        const before = steps();
        box()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        expect(steps()).toBe(before);
        expect(task("Design").duration).toBe(key === "Enter" ? 6 : 8);
      }
    });

    test("what is not a value yet stays in its cell or field, to be finished", async () => {
      startEdit(id("Design"), "start");
      await settle(2);
      const start = task("Design").start;
      box()!.value = "2030-0";
      noteRead();
      await settle(2);
      expect(inUse()).toMatchObject({ id: `pl-edit-${id("Design")}-start`, value: "2030-0" });
      expect(task("Design").start).toBe(start);
      box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));

      for (const [field, typed] of [["pl-d-start", "2030-0"], ["pl-d-duration", "x"], ["pl-d-name", "Drawing up the "]] as const) {
        input(`#${field}`).focus();
        input(`#${field}`).value = typed;
        const said = input(`#${field}`);
        said.setSelectionRange(1, 1);
        noteRead();
        await settle(2);
        expect(inUse()).toEqual({ id: field, value: typed, caret: 1 });
      }
      expect(task("Drawing up the").start).toBe(start);
      input("#pl-d-start").focus();
      input("#pl-d-start").value = "2030-0";
      noteRead();
      input("#pl-d-start").value = "2030-03-04";
      input("#pl-d-start").blur();
      await settle(2);
      expect(task("Drawing up the").start).toContain("2030-03-04");
    });
  });
});

test("Ctrl S in a cell reaches the app, the cell's own keys do not", () => {
  startEdit(id("Design"), "name");
  const seen: string[] = [];
  const listen = (event: KeyboardEvent) => seen.push(event.key);
  document.addEventListener("keydown", listen);
  for (const init of [{ key: "s", ctrlKey: true }, { key: "s" }, { key: "Tab", ctrlKey: true }]) box()!.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }));
  document.removeEventListener("keydown", listen);
  expect(seen).toEqual(["s", "Tab"]);
});

describe("a key that lands on the page, with nothing focused", () => {
  const onPage = (key: string) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

  test("names a task when the sheet was in use, never when a field was", () => {
    input("#pl-d-notes").focus();
    (document.activeElement as HTMLElement).blur();
    for (const key of ["2", "Enter", "F2"]) onPage(key);
    expect(box() === null).toBe(true);
    $("#pl-grid").focus();
    (document.activeElement as HTMLElement).blur();
    onPage("2");
    expect(box()!.value).toBe("2");
  });
});

for (const how of ["closing the tab", "quitting"]) {
  test(`letters typed in a cell while the save of ${how} runs keep the note open`, async () => {
    const note = activeNote();
    app.path = join(tmpdir(), `noter-guard-${process.pid}.noter.html`);
    note.seen = null;
    for (const other of allNotes()) if (other !== note) other.dirty = false;
    change((plan) => void (plan.name = "Renamed"));
    backend.on("confirmDiscard", () => ({ choice: "save" }));
    const held = hold("saveFile");
    const task = id("Design");
    startEdit(task, "name");
    const going = how === "quitting" ? askBeforeQuitting() : tabs.close(note.id);
    await settle(5);
    if (!box()) startEdit(task, "name");
    await settle(2);
    box()!.value = "Drawing up the precious plan";
    held.release();
    expect(await going).toBe(false);
    backend.reset();
    expect([allNotes().includes(note), note.dirty]).toEqual([true, true]);
    expect(names()).toContain("Drawing up the precious plan");
  });
}
