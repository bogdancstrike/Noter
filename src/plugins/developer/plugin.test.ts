import { describe, expect, test } from "bun:test";
import type { ViewContext } from "../../mainview/plugins/api";
import { activateAll, fakeApi } from "../fakeapi";
import plugin from "./index";

describe("developer plugin", () => {
  test("is off by default and has a Developer menu of its own", async () => {
    expect(plugin.enabledByDefault).toBe(false);
    const api = await activateAll(fakeApi(), plugin);
    const menu = api.menus[0]!;
    expect(menu.title).toBe("Developer");
    const items = typeof menu.items === "function" ? menu.items() : menu.items;
    expect(items.filter((item) => !item.separator).map((item) => item.label)).toEqual([
      "Event log",
      "Commands and their ids",
      "Reload plugins",
      "Open the plugins folder",
      "How to write a plugin",
    ]);
    await items[0]!.run!();
    expect(api.openedViews.at(-1)).toEqual({ id: "events" });
  });

  test("the event log records events as they happen (unless paused) and refreshes its view", async () => {
    const api = await activateAll(fakeApi(), plugin);
    api.emit("page-change", { noteId: "n1", pageId: "p2" });
    expect(api.refreshedViews).toEqual(["events"]);
    const draw = (paused: boolean) => {
      const el = document.createElement("div");
      const states: unknown[] = [];
      const ctx: ViewContext<{ paused: boolean }> = { el, state: { paused }, mode: "panel", setState: (next) => states.push(next), close() {} };
      api.viewSpecs.find((spec) => spec.id === "events")!.render(ctx as never);
      return { el, states };
    };
    const { el, states } = draw(false);
    expect(el.querySelector(".devlog td:nth-child(2)")!.textContent).toBe("page-change");
    expect(el.querySelector(".devlog td:nth-child(3)")!.textContent).toBe('{"noteId":"n1","pageId":"p2"}');
    el.querySelector<HTMLButtonElement>(".btn")!.click();
    expect(states).toEqual([{ paused: true }]);
    draw(true);
    api.emit("save", { noteId: "n1", path: "/a" });
    expect(draw(true).el.querySelectorAll(".devlog tr")).toHaveLength(1);
  });

  test("the commands view lists ids and filters them", async () => {
    const api = await activateAll(fakeApi(), plugin);
    api.registerCommand({ id: "shout", title: "Shout", run() {} });
    const el = document.createElement("div");
    api.viewSpecs.find((spec) => spec.id === "commands")!.render({ el, state: { filter: "" }, mode: "panel", setState() {}, close() {} } as never);
    expect(el.querySelector("code")!.textContent).toBe("developer.shout");
    const input = el.querySelector<HTMLInputElement>(".devlog__filter")!;
    input.value = "nothing like it";
    input.dispatchEvent(new Event("input"));
    expect(el.querySelectorAll("tr")).toHaveLength(0);
  });
});
