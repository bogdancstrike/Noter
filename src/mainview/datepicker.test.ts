import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { closeDatePicker, dateField, datePickerOpen, focusDatePicker, openDatePicker, workingTimes } from "./datepicker";
import { dayNumber, isoDate } from "../shared/project";
import type { ProjectCalendar } from "../shared/types";

const calendar: ProjectCalendar = {
  name: "Standard",
  workDays: [false, true, true, true, true, true, false],
  holidays: ["2026-10-14"],
  hoursPerDay: 8,
};

let anchor: HTMLInputElement;

beforeEach(() => {
  document.body.innerHTML = '<input id="anchor"><button id="away">away</button>';
  anchor = document.getElementById("anchor") as HTMLInputElement;
});

afterEach(() => closeDatePicker());

function picker(): HTMLElement {
  return document.querySelector<HTMLElement>(".dp")!;
}

function days(): HTMLElement[] {
  return [...picker().querySelectorAll<HTMLElement>(".dp__day")];
}

function day(iso: string): HTMLElement {
  return picker().querySelector<HTMLElement>(`.dp__day[data-day="${dayNumber(iso)}"]`)!;
}

function focused(): string {
  return isoDate(Number(picker().querySelector<HTMLElement>(".dp__day--focus")!.dataset.day));
}

function press(key: string, target: EventTarget = document.activeElement ?? picker()): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function buttonText(text: string): HTMLButtonElement {
  return [...picker().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;
}

describe("workingTimes", () => {
  test("every half hour of a working day, from its start or to its end", () => {
    const starts = workingTimes(8, false);
    expect(starts.length).toBe(17);
    expect(starts[0]).toBeLessThan(starts[1]!);
    const ends = workingTimes(8, true);
    expect(new Set(ends).size).toBe(ends.length);
  });
});

describe("the date picker", () => {
  test("shows a month: days off, holidays, today and the picked day", () => {
    const picks: [string, number | null][] = [];
    openDatePicker(anchor, { value: "2026-10-07", today: "2026-10-09", calendar, onPick: (d, m) => picks.push([d, m]) });
    expect(datePickerOpen()).toBe(true);
    expect(picker().getAttribute("role")).toBe("dialog");
    expect(picker().querySelector(".dp__title")!.textContent).toBe("October 2026");
    expect(days().length).toBe(42);
    expect(day("2026-10-07").classList.contains("dp__day--on")).toBe(true);
    expect(day("2026-10-07").getAttribute("aria-pressed")).toBe("true");
    expect(day("2026-10-09").getAttribute("aria-current")).toBe("date");
    expect(day("2026-10-14").getAttribute("aria-label")).toContain("holiday");
    expect(day("2026-10-14").classList.contains("dp__day--holiday")).toBe(true);
    expect(day("2026-10-10").getAttribute("aria-label")).toContain("not worked");
    expect(day("2026-09-28").classList.contains("dp__day--out")).toBe(true);
    expect(focused()).toBe("2026-10-07");
    click(day("2026-10-21"));
    expect(picks).toEqual([["2026-10-21", null]]);
    expect(datePickerOpen()).toBe(false);
  });

  test("without a calendar, weekends are off; with no value it starts on today", () => {
    openDatePicker(anchor, { value: null, onPick: () => {} });
    expect(picker().querySelector(".dp__day--focus")!.classList.contains("dp__day--today")).toBe(true);
    const sunday = days().find((d) => new Date(Number(d.dataset.day) * 86_400_000).getUTCDay() === 0)!;
    expect(sunday.classList.contains("dp__day--off")).toBe(true);
  });

  test("the month arrows keep the day where the month allows", () => {
    openDatePicker(anchor, { value: "2026-01-31", onPick: () => {} });
    click(picker().querySelector<HTMLElement>("[aria-label='Next month']")!);
    expect(focused()).toBe("2026-02-28");
    click(picker().querySelector<HTMLElement>("[aria-label='Previous month']")!);
    expect(focused()).toBe("2026-01-28");
  });

  test("the keys move the focused day, pick it, or close", () => {
    const picks: string[] = [];
    openDatePicker(anchor, { value: "2026-10-07", focus: true, onPick: (d) => picks.push(d) });
    expect(document.activeElement).toBe(day("2026-10-07"));
    press("ArrowRight");
    expect(focused()).toBe("2026-10-08");
    expect(document.activeElement).toBe(day("2026-10-08"));
    press("ArrowDown");
    expect(focused()).toBe("2026-10-15");
    press("ArrowUp");
    press("ArrowLeft");
    expect(focused()).toBe("2026-10-07");
    press("Home");
    expect(focused()).toBe("2026-10-05");
    press("End");
    expect(focused()).toBe("2026-10-11");
    press("PageDown");
    expect(focused()).toBe("2026-11-11");
    press("PageUp");
    expect(focused()).toBe("2026-10-11");
    // Keys the picker does not know go on their way.
    expect(press("x").defaultPrevented).toBe(false);
    press(" ");
    expect(picks).toEqual(["2026-10-11"]);
    openDatePicker(anchor, { value: "2026-10-07", focus: true, onPick: (d) => picks.push(d) });
    press("Enter");
    expect(picks.at(-1)).toBe("2026-10-07");
  });

  test("keys on the picker itself: arrows bring the focus in; Space on it does not pick", () => {
    const picks: string[] = [];
    openDatePicker(anchor, { value: "2026-10-07", onPick: (d) => picks.push(d) });
    anchor.focus();
    press("ArrowRight", picker());
    expect(focused()).toBe("2026-10-08");
    press("PageDown", picker());
    expect(focused()).toBe("2026-11-08");
    expect(press(" ", picker()).defaultPrevented).toBe(false);
    expect(picks).toEqual([]);
  });

  test("Enter on the other buttons presses them; Escape anywhere closes and gives the focus back", () => {
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    const today = buttonText("Today");
    expect(press("ArrowRight", today).defaultPrevented).toBe(false);
    press("Escape", today);
    expect(datePickerOpen()).toBe(false);
    expect(document.activeElement).toBe(anchor);
    // Into the field inside a wrapper.
    const wrap = document.createElement("div");
    const inner = document.createElement("input");
    wrap.append(inner);
    document.body.append(wrap);
    openDatePicker(wrap, { value: null, onPick: () => {} });
    press("Escape", picker());
    expect(document.activeElement).toBe(inner);
    const back = document.getElementById("away")!;
    openDatePicker(wrap, { value: null, returnFocus: back, onPick: () => {} });
    press("Escape", picker());
    expect(document.activeElement).toBe(back);
  });

  test("a time of day, when the field has one", () => {
    const picks: [string, number | null][] = [];
    openDatePicker(anchor, { value: "2026-10-07", minutes: 600, withTime: true, end: true, calendar, onPick: (d, m) => picks.push([d, m]) });
    const time = picker().querySelector<HTMLSelectElement>(".dp__time")!;
    expect(time.options[0]!.textContent).toBe("End of the day");
    expect(time.value).toBe("600");
    // The select's own keys are its own.
    expect(press("ArrowDown", time).defaultPrevented).toBe(false);
    time.value = "";
    time.dispatchEvent(new Event("change"));
    click(day("2026-10-08"));
    expect(picks).toEqual([["2026-10-08", null]]);
    openDatePicker(anchor, { value: "2026-10-07", withTime: true, onPick: (d, m) => picks.push([d, m]) });
    const start = picker().querySelector<HTMLSelectElement>(".dp__time")!;
    expect(start.options[0]!.textContent).toBe("Start of the day");
    start.value = start.options[3]!.value;
    start.dispatchEvent(new Event("change"));
    press("Escape", start);
    expect(datePickerOpen()).toBe(false);
  });

  test("Today, Clear and Close", () => {
    const picks: string[] = [];
    let cleared = 0;
    openDatePicker(anchor, { value: "2026-10-07", today: "2026-10-09", onPick: (d) => picks.push(d), onClear: () => (cleared += 1) });
    click(buttonText("Today"));
    expect(picks).toEqual(["2026-10-09"]);
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {}, onClear: () => (cleared += 1) });
    click(buttonText("Clear"));
    expect(cleared).toBe(1);
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    expect(buttonText("Clear")).toBeUndefined();
    click(buttonText("Close"));
    expect(datePickerOpen()).toBe(false);
  });

  test("a click outside closes it; on the field it stays; a second picker replaces the first", () => {
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    anchor.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(datePickerOpen()).toBe(true);
    day("2026-10-08").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(datePickerOpen()).toBe(true);
    const first = picker();
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    expect(first.isConnected).toBe(false);
    expect(document.querySelectorAll(".dp").length).toBe(1);
    document.getElementById("away")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(datePickerOpen()).toBe(false);
    focusDatePicker();
  });

  test("sits under the field, or above it when there is no room below", () => {
    anchor.getBoundingClientRect = () => ({ left: 40, top: 100, bottom: 120, right: 200, width: 160, height: 20, x: 40, y: 100, toJSON() {} }) as DOMRect;
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    expect(picker().style.top).toBe("124px");
    expect(picker().style.left).toBe("40px");
    anchor.getBoundingClientRect = () => ({ left: 40, top: 5000, bottom: 5020, right: 200, width: 160, height: 20, x: 40, y: 5000, toJSON() {} }) as DOMRect;
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    expect(parseFloat(picker().style.top)).toBeLessThan(5000);
  });

  test("focusDatePicker puts the focus on the focused day", () => {
    openDatePicker(anchor, { value: "2026-10-07", onPick: () => {} });
    expect(document.activeElement).not.toBe(day("2026-10-07"));
    focusDatePicker();
    expect(document.activeElement).toBe(day("2026-10-07"));
  });
});

describe("a date field", () => {
  test("commits what is typed, trimmed", () => {
    const got: string[] = [];
    const field = dateField("when", "2026-10-07", (text) => got.push(text));
    document.body.append(field);
    const input = field.querySelector("input")!;
    expect(input.id).toBe("when");
    expect(input.placeholder).toBe("2026-10-19");
    input.value = " 2026-10-09 ";
    input.dispatchEvent(new Event("change"));
    expect(got).toEqual(["2026-10-09"]);
  });

  test("its button opens the picker on the date typed, and a pick writes it back", () => {
    const got: string[] = [];
    const field = dateField("when", "2026-10-07 13:30", (text) => got.push(text), { withTime: true, placeholder: "Pick" });
    document.body.append(field);
    const input = field.querySelector("input")!;
    expect(input.placeholder).toBe("Pick");
    click(field.querySelector("button")!);
    expect(picker()).toBeTruthy();
    expect(document.activeElement).toBe(day("2026-10-07"));
    expect(picker().querySelector<HTMLSelectElement>(".dp__time")!.value).toBe("810");
    click(day("2026-10-08"));
    expect(input.value).toBe("2026-10-08 13:30");
    expect(got).toEqual(["2026-10-08 13:30"]);
    expect(document.activeElement).toBe(input);
  });

  test("with nothing sensible typed, it opens on today, with the time it was given", () => {
    const got: string[] = [];
    const field = dateField("when", "soon", (text) => got.push(text), { minutes: 540 });
    document.body.append(field);
    click(field.querySelector("button")!);
    expect(picker().querySelector(".dp__day--on")).toBeNull();
    click(picker().querySelector<HTMLElement>(".dp__day--today")!);
    expect(got[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Escape goes back to the button.
    click(field.querySelector("button")!);
    press("Escape", picker());
    expect(document.activeElement).toBe(field.querySelector("button"));
  });

  test("can be off", () => {
    const field = dateField("when", "", () => {}, { disabled: true });
    expect(field.querySelector("input")!.disabled).toBe(true);
    expect(field.querySelector("button")!.disabled).toBe(true);
  });
});

function click(el: HTMLElement): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}
