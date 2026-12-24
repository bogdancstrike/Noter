/**
 * The Tasks view in the app, over the Rust back end and real files: a
 * task dated by the mouse is the one Delete deletes, the next one has the
 * focus after it, Ctrl+Z puts it back, and lines typed faster than they
 * are saved are all kept. How often it draws is counted.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { $, $$, boot, click, key, settle, type, until } from "../../../test/app";
import { seedVault } from "../../../test/helpers/explorer";
import { framesAfter } from "../../../test/helpers/work";
import { startPlugins } from "../../mainview/plugins/host";
import { closeViewPanel, openViewPanel, refreshView } from "../../mainview/plugins/views";
import { vaultApi } from "../../mainview/vaulttasks";
import { noteRead } from "../../mainview/appevents";
import { activeNote, file } from "../../mainview/state";

const cards = () => $$(".view-panel .tasks__card").map((card) => $(".tasks__text", card).textContent);
const card = (text: string) => $$(".view-panel .tasks__card").find((one) => $(".tasks__text", one).textContent === text)!;
const focused = () => document.activeElement?.closest(".tasks__card")?.querySelector(".tasks__text")?.textContent;
const field = () => $('.view-panel [data-add="todo"]') as HTMLInputElement;
const saved = () => vaultApi.tasks().map((task) => task.text);

beforeAll(async () => {
  seedVault({});
  await boot();
  await startPlugins();
});

beforeEach(async () => {
  closeViewPanel();
  for (const task of vaultApi.tasks()) await vaultApi.removeTask(task);
  for (const text of ["one", "two", "three"]) await vaultApi.addTask(text);
  openViewPanel("tasks.tasks", { layout: "board", filter: "open", scope: "all" });
  await until(() => cards().length === 3);
  await settle();
});

test("dated by the mouse, a task is the one Delete deletes; the next has the focus, and Ctrl+Z puts it back", async () => {
  card("one").focus();
  const date = $(".tasks__date.tasks__act", card("two"));
  date.focus();
  click(date);
  click($(".dp__day"));
  await until(() => card("two").querySelector("span.tasks__date"));
  await until(() => focused() === "two");
  const version = activeNote().doc;
  // The dated come first.
  expect(cards()).toEqual(["two", "one", "three"]);
  key("Delete");
  await until(() => !saved().includes("two") && cards().length === 2);
  expect(cards()).not.toContain("two");
  expect(focused()).toBe("one");
  key("z", { ctrl: true });
  // Pressed again before it is back: once is enough.
  key("z", { ctrl: true });
  await until(() => cards().length === 3 && focused() === "two");
  expect(saved().filter((text) => text === "two")).toHaveLength(1);
  expect($$(".tasks__deleted")).toHaveLength(0);
  expect(activeNote().doc).toBe(version);
});

test("Ctrl+Z in a field of the view is the field's own", async () => {
  card("three").focus();
  key("Delete");
  await until(() => $$(".tasks__deleted").length);
  field().focus();
  key("z", { ctrl: true });
  await settle();
  expect(cards()).toEqual(["one", "two"]);
});

test("words half typed are kept when another note comes to the front, and when the note is saved", async () => {
  const change = (from: string, to: string) => {
    click($("button.tasks__edit", card(from)));
    type($(".view-panel input.tasks__edit") as HTMLInputElement, to);
  };
  change("one", "one, longer");
  await file.new();
  await until(() => saved().includes("one, longer"));
  openViewPanel("tasks.tasks", { layout: "board", filter: "open", scope: "all" });
  await until(() => cards().length === 3);
  change("two", "two, longer");
  noteRead();
  await until(() => saved().includes("two, longer") && cards().includes("two, longer"));
  expect($$(".view-panel input.tasks__edit")).toHaveLength(0);
});

test("ten lines typed without a pause are ten tasks", async () => {
  const words = Array.from({ length: 10 }, (_, i) => `fast ${i}`);
  field().focus();
  for (const text of words) {
    type(field(), text);
    field().form!.requestSubmit();
    expect(field().value).toBe("");
  }
  await until(() => cards().length === 13);
  expect(saved().slice(-10)).toEqual(words);
  expect(document.activeElement).toBe(field());
});

test("a drawing asked for while the mouse is down waits for its release", async () => {
  const before = card("one");
  before.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  refreshView("tasks.tasks");
  await settle();
  expect(before.isConnected).toBe(true);
  before.dispatchEvent(new Event("pointerup", { bubbles: true }));
  await until(() => !before.isConnected);
});

test("at rest it asks for no frame; a drawing for none either", async () => {
  expect(await framesAfter(() => settle(5))).toBe(0);
  expect(await framesAfter(() => refreshView("tasks.tasks"))).toBe(0);
});
