import { describe, expect, test } from "bun:test";
import { baseBlock } from "../../shared/document";
import type { PluginMenuItem, ViewContext } from "../../mainview/plugins/api";
import { activateAll, fakeApi } from "../fakeapi";
import { addDatabase, asBlock, databasesOf, dropDatabase } from "./databases";
import plugin from "./index";

describe("the databases", () => {
  test("three ready-made, whatever the settings hold; every one is over the vault", () => {
    for (const kept of [{}, null, [], "x", 4]) expect(databasesOf(kept).map((one) => one.id)).toEqual(["pages", "decisions", "status"]);
    const odd = databasesOf({ pages: { source: { scope: "note" }, view: "nonsense" }, mine: null });
    expect(odd.map((one) => [one.id, one.base.view, one.base.source.scope, one.changed, one.readyMade])).toEqual([
      ["pages", "table", "vault", true, true],
      ["decisions", "table", "vault", false, true],
      ["status", "board", "vault", false, true],
      ["mine", "table", "vault", false, false],
    ]);
  });

  test("a new one starts as the one in sight, under a name of its own; dropped, it is gone", () => {
    const from = baseBlock({ title: "Every page", columns: ["title", "owner"] });
    const one = addDatabase({}, from);
    const two = addDatabase(one.kept, from);
    expect(databasesOf(two.kept).slice(3).map((entry) => [entry.base.title, entry.base.columns])).toEqual([["New database", ["title", "owner"]], ["New database 2", ["title", "owner"]]]);
    expect(databasesOf(dropDatabase(two.kept, one.id)).map((entry) => entry.id)).toEqual(["pages", "decisions", "status", two.id]);
    expect(asBlock(from)).toEqual({ ...from, id: expect.not.stringMatching(from.id) });
  });
});

describe("the plugin", () => {
  async function opened() {
    const api = await activateAll(fakeApi({}), plugin);
    let closed = 0;
    const view = () => {
      const el = document.createElement("div");
      const ctx: ViewContext<null> = { el, state: null, mode: "panel", setState: () => {}, close: () => closed++ };
      api.viewSpecs[0]!.render(ctx as never);
      return { el, base: api.shownBases.at(-1)!, tabs: () => [...el.querySelectorAll(".dbs__tab")].map((tab) => tab.textContent + (tab.getAttribute("aria-selected") === "true" ? "*" : "")), buttons: () => [...el.querySelectorAll(".dbs__bar > .btn")].map((one) => one.textContent) };
    };
    const menu = () => (api.menuItems[0]!.item as () => PluginMenuItem[])().map((item) => item.label);
    return { api, view, menu, closed: () => closed };
  }

  test("View › Database opens it; what is changed is kept, and Reset puts it back", async () => {
    const { api, view, menu, closed } = await opened();
    expect(api.menuItems.map((entry) => entry.menu)).toEqual(["view"]);
    expect(menu()).toEqual(["Database"]);
    await api.run("database.open");
    expect(api.openedViews).toEqual([{ id: "database" }]);

    const first = view();
    expect(first.tabs()).toEqual(["Every page*", "Decisions", "By status"]);
    expect(first.buttons()).toEqual(["+ New"]);
    first.base.change({ ...first.base.base, view: "cards" });
    first.base.change({ ...first.base.base, view: "cards", search: "x" });
    expect(first.buttons()).toEqual(["+ New", "Reset"]);
    first.base.leave!();
    expect(closed()).toBe(1);

    const again = view();
    expect([again.base.base.view, again.base.base.search]).toEqual(["cards", "x"]);
    again.el.querySelectorAll<HTMLElement>(".dbs__bar > .btn")[1]!.click();
    expect(view().base.base.view).toBe("table");
  });

  test("another tab is there next time; a new one is named, in the View menu, and can be kept as a page", async () => {
    const { api, view, menu } = await opened();
    view().el.querySelectorAll<HTMLElement>(".dbs__tab")[1]!.click();
    expect(view().tabs()).toEqual(["Every page", "Decisions*", "By status"]);
    await api.run("database.new");
    const made = view();
    expect(made.tabs()).toEqual(["Every page", "Decisions", "By status", "New database*"]);
    expect(made.buttons()).toEqual(["+ New", "Delete"]);
    made.base.change({ ...made.base.base, title: "Risks" });
    expect(made.tabs().at(-1)).toBe("Risks*");
    expect(menu()).toEqual(["Database", "Risks"]);
    const page = api.viewSpecs[0]!.asBlocks!(null);
    expect([page.title, page.blocks[0]!.kind]).toEqual(["Risks", "base"]);
    // Picked in the menu, it is the one shown.
    view().el.querySelectorAll<HTMLElement>(".dbs__tab")[0]!.click();
    (api.menuItems[0]!.item as () => PluginMenuItem[])()[1]!.run!();
    expect(view().tabs().at(-1)).toBe("Risks*");
  });
});
