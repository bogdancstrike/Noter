import { describe, expect, test } from "bun:test";
import { emptyDoc, list, newPage, paragraph } from "../../shared/document";
import { activateAll, fakeApi } from "../fakeapi";
import plugin from "./index";

function setup() {
  const doc = emptyDoc("My note");
  doc.pages = [newPage("P", [paragraph("some words here"), list("todo", ["x"])])];
  return activateAll(fakeApi({ doc }), plugin);
}

describe("statistics commands", () => {
  test("note and page reports", async () => {
    const api = await setup();
    await api.run("statistics.note");
    await api.run("statistics.page");
    expect(api.shown.map((entry) => entry.title)).toEqual(["Statistics: My note", "Statistics: P"]);
    api.docState.title = "";
    api.docState.pages[0]!.title = "";
    await api.run("statistics.note");
    await api.run("statistics.page");
    expect(api.shown.slice(2).map((entry) => entry.title)).toEqual(["Statistics: this note", "Statistics: this page"]);
  });

  test("header labels: reading time on by default, to-dos off; both toggle", async () => {
    const api = await setup();
    const page = api.docState.pages[0]!;
    const labels = () => api.badges.map((badge) => badge(page, api.docState));
    expect(labels()).toEqual(["1 min read"]);
    await api.run("statistics.toggle-todo-progress");
    expect(labels()).toEqual(["1 min read", "0/1 done"]);
    await api.run("statistics.toggle-reading-time");
    expect(labels()).toEqual(["0/1 done"]);
    await api.run("statistics.toggle-todo-progress");
    expect(labels()).toEqual([]);
    expect(api.toasts.at(-1)?.message).toBe("The to-do progress is hidden in the page header");
  });
});
