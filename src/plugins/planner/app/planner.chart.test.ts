import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$ } from "../../../../test/app";
import { clearToasts, dialog, dialogButton, id, lastToast, menuLabels, openPlan, pickRows, project, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { paint, state } from "../../../mainview/state";
import { linkDialog } from "../planner";

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
  closeMenu();
});

function svg(): SVGSVGElement {
  return $(".pl-chart svg") as unknown as SVGSVGElement;
}

function part(name: string, kind: string): Element {
  const found = svg().querySelector(`[data-task="${id(name)}"][data-part="${kind}"]`);
  if (!found) throw new Error(`no ${kind} for ${name}`);
  return found;
}

function box(el: Element): { x: number; y: number; w: number; h: number } {
  const n = (a: string) => parseFloat(el.getAttribute(a) ?? "0");
  if (el.tagName.toLowerCase() === "circle") return { x: n("cx"), y: n("cy"), w: 0, h: 0 };
  return { x: n("x"), y: n("y"), w: n("width"), h: n("height") };
}

function down(target: Element, x: number, y: number, init: MouseEventInit = {}): void {
  target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, ...init }));
}

function moveTo(x: number, y: number, init: MouseEventInit = {}): void {
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, ...init }));
}

function up(x: number, y: number, init: MouseEventInit = {}): void {
  window.dispatchEvent(new MouseEvent("mouseup", { clientX: x, clientY: y, ...init }));
}

/** The middle of a task's row in the chart's own coordinates. */
function rowY(name: string): number {
  const hit = part(name, name === "Plan" || name === "Build" ? "summary" : "bar");
  const b = box(hit);
  return b.y + b.h / 2;
}

describe("pointer work on the chart's bars", () => {
  test("a press on the chart off the bars picks the row there; Ctrl adds to the pick", () => {
    const y = rowY("Design");
    down(svg(), 2, y);
    expect(state.plan.selection).toEqual([id("Design")]);
    down(svg(), 2, rowY("Review"), { ctrlKey: true });
    expect(state.plan.selection).toEqual([id("Design"), id("Review")]);
    down(svg(), 2, 100000);
    expect(state.plan.selection).toEqual([]);
    // Only the main button.
    down(svg(), 2, y, { button: 2 });
    expect(state.plan.selection).toEqual([]);
  });

  test("a click on a bar picks its task without moving it", () => {
    const bar = part("Design", "bar");
    const b = box(bar);
    const before = task("Design").start;
    down(bar, b.x + b.w / 2, b.y + 2);
    moveTo(b.x + b.w / 2 + 1, b.y + 2);
    up(b.x + b.w / 2 + 1, b.y + 2, { ctrlKey: true });
    expect(state.plan.selection).toContain(id("Design"));
    expect(task("Design").start).toBe(before);
  });

  test("dragging a bar moves the task, with a tip saying where to", () => {
    const bar = part("Agree the scope", "bar");
    const b = box(bar);
    const before = task("Agree the scope").start;
    down(bar, b.x + b.w / 2, b.y + 2);
    moveTo(b.x + b.w / 2 + 300, b.y + 2);
    expect($(".pl-tip").textContent).toContain("Agree the scope");
    expect($(".pl-tip").hidden).toBe(false);
    up(b.x + b.w / 2 + 300, b.y + 2);
    expect(task("Agree the scope").start > before).toBe(true);
    expect(task("Agree the scope").constraint.type).toBe("snet");
    expect($(".pl-tip").hidden).toBe(true);
  });

  test("dragging a bar's left end moves its start and keeps its finish", () => {
    const bar = part("Do the work", "bar");
    const first = svg().querySelector(`.ng-bar[data-task="${id("Do the work")}"]`)!;
    const b = box(first);
    const finish = task("Do the work").finish;
    // The resize cursor shows over the left end.
    bar.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: b.x + 2, clientY: b.y + 2 }));
    expect($(".pl-chart").classList.contains("pl-chart--begin")).toBe(true);
    down(bar, b.x + 2, b.y + 2);
    moveTo(b.x + 2 + 100, b.y + 2);
    expect($(".pl-tip").textContent).toContain("(kept)");
    up(b.x + 2 + 100, b.y + 2);
    expect(task("Do the work").finish).toBe(finish);
    expect(task("Do the work").duration).toBeLessThan(10);
  });

  test("dragging a bar's right end changes its finish", () => {
    const end = part("Design", "end");
    const b = box(end);
    const finish = task("Design").finish;
    down(end, b.x + 2, b.y + 2);
    moveTo(b.x + 2 + 200, b.y + 2);
    expect($(".pl-tip").textContent).toContain("Start");
    up(b.x + 2 + 200, b.y + 2);
    expect(task("Design").finish > finish).toBe(true);
  });

  test("dragging the progress handle sets the % done", () => {
    const handle = part("Design", "progress");
    const bar = box(svg().querySelector(`.ng-bar[data-task="${id("Design")}"]`)!);
    const b = box(handle);
    down(handle, b.x + 3, b.y + 3);
    moveTo(bar.x + bar.w / 2, b.y + 3);
    expect($(".pl-tip").textContent).toMatch(/% complete$/);
    up(bar.x + bar.w / 2, b.y + 3);
    expect(task("Design").percent).toBeGreaterThan(30);
    expect(task("Design").percent).toBeLessThan(70);
  });

  test("dragging from a bar's link handle onto another task links them", () => {
    const handle = part("Agree the scope", "link");
    const b = box(handle);
    down(handle, b.x, b.y);
    moveTo(b.x + 20, rowY("Agree the scope"));
    expect($(".pl-tip").textContent).toBe("Drop on the task that follows");
    moveTo(b.x + 40, rowY("Review"));
    expect($(".pl-tip").textContent).toBe("Link to: Review");
    expect(svg().querySelector("line[stroke-dasharray]")).toBeTruthy();
    up(b.x + 40, rowY("Review"));
    expect(task("Review").links.map((l) => l.taskId)).toContain(id("Agree the scope"));
    expect(state.plan.link).toBe(`${id("Agree the scope")}>${id("Review")}`);
    // The picked link is drawn thicker.
    const hit = $(`[data-link="${state.plan.link}"]`);
    expect(hit.previousElementSibling!.getAttribute("stroke-width")).toBe("2.6");
  });

  test("dragging a summary's bar does not move it", () => {
    const hit = part("Plan", "summary");
    const b = box(hit);
    const before = task("Plan").start;
    down(hit, b.x + 5, b.y + 2);
    moveTo(b.x + 300, b.y + 2);
    up(b.x + 300, b.y + 2);
    expect(task("Plan").start).toBe(before);
  });

  test("with Split armed, a click on a bar puts a pause there", () => {
    state.plan.splitting = true;
    paint("planner");
    const bar = part("Do the work", "bar");
    const b = box(bar);
    down(bar, b.x + b.w / 2, b.y + 2);
    expect(state.plan.splitting).toBe(false);
    expect(task("Do the work").splits.length).toBe(1);
    // At the day zoom the pause is half a day.
    project().view.scale = "day";
    state.plan.splitting = true;
    paint("planner");
    const again = part("Design", "bar");
    const c = box(again);
    down(again, c.x + c.w / 2, c.y + 2);
    expect(task("Design").splits[0]!.gap).toBe(0.5);
  });

  test("a press on a link picks it", () => {
    const hit = svg().querySelector("[data-link]")!;
    down(hit, 0, 0);
    expect(state.plan.link).toBe(hit.getAttribute("data-link"));
  });
});

describe("the chart's right-click, double-click and hover", () => {
  test("right-click: a link's menu, a bar's menu with its links, a row's, the empty chart's", () => {
    const link = svg().querySelector("[data-link]")!;
    link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuLabels()).toContain("Remove dependency");
    closeMenu();
    const bar = part("Design", "bar");
    bar.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuLabels()).toContain("Remove dependency");
    expect(menuLabels()).toContain("Rename");
    closeMenu();
    svg().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 2, clientY: rowY("Review") }));
    expect(menuLabels()).toContain("Rename");
    expect(menuLabels()).not.toContain("Remove dependency");
    closeMenu();
    svg().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 2, clientY: 100000 }));
    expect(menuLabels()).toContain("New task");
    closeMenu();
  });

  test("double-click a bar for its form, a link for its dialog", () => {
    state.plan.details = false;
    const bar = part("Review", "bar");
    bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(state.plan.details).toBe(true);
    expect(state.plan.selection).toEqual([id("Review")]);
    expect(document.activeElement!.id).toBe("pl-d-name");
    svg().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 2, clientY: 100000 }));
    expect(state.plan.selection).toEqual([id("Review")]);
    svg().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 2, clientY: rowY("Design") }));
    expect(state.plan.selection).toEqual([id("Design")]);
    const link = svg().querySelector(`[data-link="${id("Design")}>${id("Do the work")}"]`)!;
    link.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(dialog().textContent).toContain("Task dependency");
    click(dialogButton("Cancel"));
  });

  test("hovering a bar or a link shows what it is; leaving hides it", () => {
    const tipText = () => $(".pl-tip").textContent ?? "";
    task("Review").mode = "manual";
    task("Review").deadline = project().start;
    paint("planner");
    part("Review", "bar").dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 10 }));
    expect(tipText()).toContain("Review");
    expect(tipText()).toContain("manual");
    expect(tipText()).toContain("— missed");
    expect(tipText()).toContain("Ana");
    part("Done", "bar").dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 10 }));
    expect(tipText()).toContain("milestone");
    const link = svg().querySelector(`[data-link="${id("Do the work")}>${id("Review")}"]`)!;
    link.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 10 }));
    expect(tipText()).toContain("lag 5d");
    expect(tipText()).toContain("Click to pick");
    svg().dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 10 }));
    expect($(".pl-tip").hidden).toBe(true);
    // A held button is a drag, not a hover.
    part("Review", "bar").dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1 }));
    expect($(".pl-tip").hidden).toBe(true);
    part("Review", "bar").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    $(".pl-chart").dispatchEvent(new MouseEvent("mouseleave"));
    expect($(".pl-tip").hidden).toBe(true);
  });
});

describe("the link dialog", () => {
  const key = () => `${id("Design")}>${id("Do the work")}`;

  test("sets the type and a lag or lead", () => {
    linkDialog(key());
    const [type] = $$("select", dialog()) as HTMLSelectElement[];
    type!.value = "SS";
    type!.dispatchEvent(new Event("change"));
    const lag = $("input", dialog()) as HTMLInputElement;
    expect(lag.value).toBe("0");
    lag.value = "-2d";
    click(dialogButton("OK"));
    const found = task("Do the work").links[0]!;
    expect(found.type).toBe("SS");
    expect(found.lag).toBe(-2);
    linkDialog(key());
    expect(($("input", dialog()) as HTMLInputElement).value).toBe("-2d");
    ($("input", dialog()) as HTMLInputElement).value = "soon";
    click(dialogButton("OK"));
    expect(lastToast()).toBe('"soon" is not a lag. Try 2d, 4h or -1d.');
  });

  test("Delete takes the link away; a link that is not there opens nothing", () => {
    linkDialog(key());
    click(dialogButton("Delete"));
    expect(task("Do the work").links).toEqual([]);
    linkDialog(key());
    expect($$("#modal-root .modal").length).toBe(0);
    linkDialog("nope>nada");
    expect($$("#modal-root .modal").length).toBe(0);
  });
});

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

describe("the bar's rows and the tooltip", () => {
  test("picking a link and pressing Delete removes it", () => {
    pickRows();
    state.plan.link = `${id("Design")}>${id("Do the work")}`;
    paint("planner");
    document.body.focus();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true }));
    expect(task("Do the work").links).toEqual([]);
    expect(state.plan.link).toBeNull();
  });
});
