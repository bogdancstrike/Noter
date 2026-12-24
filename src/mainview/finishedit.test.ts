/** Finishing a field and redrawing under a pressed button (finishedit.ts). */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { afterRelease, finishField } from "./finishedit";

let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  document.dispatchEvent(new Event("pointerup", { bubbles: true }));
  root.remove();
});

const fire = (el: EventTarget, type: string, init: object = {}) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), init));
const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
const input = (id: string, about = "") => `<input id="${id}" value="old"${about ? ` data-about="${about}"` : ""}>`;
const el = <T extends HTMLElement = HTMLInputElement>(selector: string) => root.querySelector<T>(selector)!;

test("a repaint asked for between the press and the release waits for the click, once for each key", async () => {
  const log: string[] = [];
  const button = root.appendChild(document.createElement("button"));
  button.addEventListener("click", () => log.push(button.isConnected ? "click" : "lost"));
  const key = {};
  fire(button, "pointerdown");
  afterRelease(key, () => log.push("older"));
  afterRelease(key, () => {
    log.push("newest");
    root.replaceChildren();
  });
  afterRelease({}, () => log.push("other key"));
  await turn();
  expect(log).toEqual([]);
  fire(button, "pointerup");
  fire(button, "click");
  await turn();
  expect(log).toEqual(["click", "newest", "other key"]);
  afterRelease(key, () => log.push("at once"));
  expect(log.at(-1)).toBe("at once");
});

test("a second press before the first one's repaint: it waits for that release too", async () => {
  let painted = 0;
  fire(root, "pointerdown");
  afterRelease(root, () => (painted += 1));
  fire(root, "pointerup");
  fire(root, "pointerdown");
  await turn();
  expect(painted).toBe(0);
  fire(root, "pointerup");
  await turn();
  expect(painted).toBe(1);
});

for (const [how, end] of [
  ["a drag's end", () => fire(root, "dragend")],
  ["the pointer moving with no button down", () => fire(root, "pointermove", { buttons: 0 })],
  ["a key", () => fire(root, "keydown", { key: "a" })],
  ["the window losing the focus", () => window.dispatchEvent(new Event("blur"))],
] as const) {
  test(`a release that is never told ends with ${how}`, async () => {
    let painted = 0;
    fire(root, "pointerdown");
    afterRelease(root, () => (painted += 1));
    fire(root, "keydown", { key: "Shift" });
    fire(root, "pointermove", { buttons: 1 });
    await turn();
    expect(painted).toBe(0);
    end();
    await turn();
    expect(painted).toBe(1);
  });
}

test("the field in use keeps the focus, its caret and what was typed in it, and tells of it when left", () => {
  root.innerHTML = input("fe-a");
  el("#fe-a").focus();
  el("#fe-a").value = "typed";
  el("#fe-a").setSelectionRange(2, 3);
  afterRelease(root, () => void (root.innerHTML = input("fe-a")));
  const now = el("#fe-a");
  expect(document.activeElement).toBe(now);
  expect(now.value).toBe("typed");
  expect([now.selectionStart, now.selectionEnd]).toEqual([2, 3]);
  const taken: string[] = [];
  now.addEventListener("change", () => taken.push(now.value));
  now.blur();
  expect(taken).toEqual(["typed"]);
});

test("what was typed about one thing is never put into another: it is taken where it was typed", () => {
  root.innerHTML = input("fe-b", "task 1");
  const taken: string[] = [];
  const field = el("#fe-b");
  field.addEventListener("change", () => taken.push(field.value));
  field.focus();
  field.value = "typed";
  afterRelease(root, () => void (root.innerHTML = input("fe-b", "task 2")));
  expect(el("#fe-b").value).toBe("old");
  expect(document.activeElement).not.toBe(el("#fe-b"));
  expect(taken).toEqual(["typed"]);
});

test("finishField: change and blur, once each; nothing typed, no change; outside the root, nothing", () => {
  root.innerHTML = `<div>${input("fe-c")}</div><p><button>b</button></p>`;
  const field = el("#fe-c");
  const heard: string[] = [];
  for (const type of ["change", "blur"]) field.addEventListener(type, () => heard.push(`${type} ${field.value}`));
  field.focus();
  expect(finishField(el<HTMLElement>("p"))).toBe(false);
  expect(finishField(root)).toBe(true);
  expect(heard).toEqual(["blur old"]);
  field.focus();
  field.value = "new";
  expect(finishField(root)).toBe(true);
  expect(heard.filter((line) => line === "change new")).toHaveLength(1);
  expect(finishField(root)).toBe(false);
  el<HTMLElement>("button").focus();
  expect(finishField(root)).toBe(false);
});
