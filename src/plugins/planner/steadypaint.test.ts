/**
 * Redrawing under someone's hands (steadypaint.ts), on a small view of
 * its own: the pointer down holds the redraw, and the focus, the caret
 * and what was typed come back.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { settle } from "../../../test/app";
import { SteadyPaint } from "./steadypaint";

let root: HTMLElement;
let steady: SteadyPaint;
let draws = 0;
let lost: string[][] = [];
let taken: string[] = [];
let on = "note";
let shown = { about: "one", buttons: ["Up", "Down"], name: "old" };

function draw(): void {
  draws += 1;
  root.innerHTML = `<section id="t-form" data-about="${shown.about}"><input id="t-name" value="${shown.name}"><p id="t-row">${shown.buttons.map((label) => `<button>${label}</button>`).join("")}</p></section>`;
  const about = shown.about;
  field().addEventListener("change", (event) => {
    taken.push(`${about}:${(event.target as HTMLInputElement).value}`);
    shown.name = (event.target as HTMLInputElement).value;
    steady.paint();
  });
}

const field = () => root.querySelector("input")!;
const button = (label: string) => [...root.querySelectorAll("button")].find((el) => el.textContent === label)!;
const pointer = (type: string, on: EventTarget, init: PointerEventInit = {}) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }));

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  draws = 0;
  lost = [];
  taken = [];
  on = "note";
  shown = { about: "one", buttons: ["Up", "Down"], name: "old" };
  steady = new SteadyPaint(root, { about: () => on, draw, lost: (within) => lost.push(within) });
  steady.paint();
});

afterEach(() => root.remove());

test("a press that leaves a field meets the button it was on: the text is taken, the click lands, one redraw follows", async () => {
  field().focus();
  field().value = "new";
  const pressed = button("Up");
  let clicked = 0;
  pressed.addEventListener("click", () => (clicked += 1));
  pointer("pointerdown", pressed);
  pressed.focus();
  expect(taken).toEqual(["one:new"]);
  expect(draws).toBe(1);
  pointer("pointerup", pressed);
  button("Up").click();
  expect([clicked, draws]).toEqual([1, 1]);
  await settle(2);
  expect(draws).toBe(2);
  expect(field().value).toBe("new");
  expect(document.activeElement === button("Up")).toBe(true);
});

test("a click that redraws does so at once, and only once", async () => {
  const pressed = button("Down");
  pressed.addEventListener("click", () => steady.paint());
  pointer("pointerdown", pressed);
  steady.paint();
  pointer("pointerup", pressed);
  pressed.click();
  expect(draws).toBe(2);
  // The control pressed has the focus even where a click gives a button none.
  expect(document.activeElement === button("Down")).toBe(true);
  await settle(2);
  expect(draws).toBe(2);
});

test("a redraw from elsewhere keeps what is being typed and the caret, and it is taken once, on leaving", async () => {
  field().focus();
  field().value = "half a na";
  field().setSelectionRange(4, 6);
  steady.paint();
  expect([field().value, field().selectionStart, field().selectionEnd, document.activeElement === field()]).toEqual(["half a na", 4, 6, true]);
  expect(taken).toEqual([]);
  field().blur();
  expect(taken).toEqual(["one:half a na"]);
});

test("a view that turned to something else takes what was typed for what it was typed about", () => {
  field().focus();
  field().value = "for one";
  shown = { ...shown, about: "two", name: "second" };
  steady.paint();
  expect(taken).toEqual(["one:for one"]);
});

test("a control that is gone says where it was", () => {
  button("Down").focus();
  shown.buttons = ["Up"];
  steady.paint();
  expect(lost).toEqual([["t-row", "t-form"]]);
});

test("a press whose release never comes ends with the next sign of life", async () => {
  const ends: [string, EventTarget, Event][] = [
    ["moving with no button down", window, new PointerEvent("pointermove", { buttons: 0 })],
    ["a key", window, new KeyboardEvent("keydown", { key: "a" })],
    ["a cancelled press", window, new PointerEvent("pointercancel")],
  ];
  for (const [, on, event] of ends) {
    const before = draws;
    pointer("pointerdown", button("Up"));
    window.dispatchEvent(new PointerEvent("pointermove", { buttons: 1 }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    steady.paint();
    await settle(1);
    expect(draws).toBe(before);
    on.dispatchEvent(event);
    await settle(2);
    expect(draws).toBe(before + 1);
  }
  // A drag that needs the view redrawn under it can ask.
  pointer("pointerdown", button("Up"));
  const before = draws;
  steady.paint(true);
  expect(draws).toBe(before + 1);
  pointer("pointerup", window);
});

test("what is typed about one thing never goes into another, whatever ids they share", () => {
  field().focus();
  field().value = "for the note";
  // A copy: the same ids all through.
  on = "its copy";
  pointer("pointerdown", button("Up"));
  steady.paint();
  // Drawn at once, press or no press, and the text went nowhere.
  expect(draws).toBe(2);
  expect(field().value).toBe("old");
  field().blur();
  expect(taken).toEqual([]);
  pointer("pointerup", window);
});

test("told before it turns, the view takes the text where it was typed", () => {
  field().focus();
  field().value = "for the note";
  steady.take();
  steady.take();
  on = "its copy";
  steady.paint();
  expect(taken).toEqual(["one:for the note"]);
});

test("Tab out of a changed field moves the focus to what follows, still there, and one redraw keeps it there", async () => {
  field().focus();
  field().value = "new";
  field().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  // What the browser does next, by itself: the change, then the focus on the next control.
  const next = button("Up");
  field().dispatchEvent(new Event("change", { bubbles: true }));
  expect([draws, next.isConnected]).toEqual([1, true]);
  next.focus();
  await settle(2);
  expect([taken, draws]).toEqual([["one:new"], 2]);
  expect(document.activeElement === button("Up")).toBe(true);
});

test("a Tab the view has a use for itself is not held", () => {
  field().addEventListener("keydown", (event) => {
    event.preventDefault();
    steady.paint();
  });
  field().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  expect(draws).toBe(2);
});
