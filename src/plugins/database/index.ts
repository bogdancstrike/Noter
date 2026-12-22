/**
 * Database (Obsidian's Bases, over the whole vault): the pages of every
 * note as a table, cards or a board, opened from View › Database over the
 * document like Tasks. Ready-made ones to start from and the person's
 * own (each in the View menu too) are kept as they were left; "Keep as a
 * page" puts the one in sight in the note as a base block.
 *
 * What a base is and shows: shared/bases.ts; it is drawn by
 * `api.vault.showBase`. Which databases there are: databases.ts.
 */
import { definePlugin, type PluginAPI, type ViewContext } from "../../mainview/plugins/api";
import { addDatabase, asBlock, databasesOf, dropDatabase, type Database, type Kept } from "./databases";

const kept = (api: PluginAPI): Kept => api.settings.get<Kept>("databases", {});
const current = (api: PluginAPI): Database => {
  const all = databasesOf(kept(api));
  return all.find((one) => one.id === api.settings.get("current", "pages")) ?? all[0]!;
};

function button(label: string, title: string, run: () => void): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "btn btn--tiny btn--quiet";
  el.textContent = label;
  el.title = title;
  el.addEventListener("click", run);
  return el;
}

function draw(api: PluginAPI, ctx: ViewContext<null>): void {
  const now = current(api);
  const open = (id: string) => {
    api.settings.set("current", id);
    api.views.refresh("database");
  };
  const root = document.createElement("div");
  root.className = "dbs";
  const bar = document.createElement("div");
  bar.className = "dbs__bar";
  const tabs = document.createElement("div");
  tabs.className = "dbs__tabs";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Databases");
  for (const one of databasesOf(kept(api))) {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "dbs__tab";
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(one.id === now.id));
    tab.textContent = one.base.title || "Untitled database";
    tab.dataset.database = one.id;
    tab.addEventListener("click", () => open(one.id));
    tabs.append(tab);
  }
  bar.append(tabs, button("+ New", "A new database, starting as this one is. It is in the View menu too.", () => create(api)));
  if (now.changed) bar.append(button("Reset", "Put this one back as it came", () => forget(api, now)));
  if (!now.readyMade) {
    bar.append(
      button("Delete", "Delete this database; the pages it shows stay as they are", async () => {
        const sure = await api.ui.pick(`Delete the database \u201c${now.base.title}\u201d? The pages it shows stay as they are.`, [
          { value: "delete", label: "Delete it" },
          { value: "keep", label: "Keep it" },
        ]);
        if (sure === "delete") forget(api, now);
      }),
    );
  }
  const body = document.createElement("div");
  root.append(bar, body);
  ctx.el.append(root);
  api.vault.showBase(body, now.base, {
    change(base) {
      const first = !now.changed && now.readyMade;
      const renamed = base.title !== now.base.title;
      now.base = base;
      api.settings.set("databases", { ...kept(api), [now.id]: base });
      const tab = tabs.querySelector<HTMLElement>(`[data-database="${now.id}"]`);
      if (renamed && tab) tab.textContent = base.title || "Untitled database";
      if (first) {
        now.changed = true;
        bar.append(button("Reset", "Put this one back as it came", () => forget(api, now)));
      }
    },
    leave: () => ctx.close(),
  });
}

function create(api: PluginAPI): void {
  const made = addDatabase(kept(api), current(api).base);
  api.settings.set("databases", made.kept);
  api.settings.set("current", made.id);
  if (api.views.isOpen("database")) api.views.refresh("database");
  else api.views.open("database");
  // Its name comes first.
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.view-panel[data-view="database.database"] .base__name')?.select());
}

function forget(api: PluginAPI, one: Database): void {
  api.settings.set("databases", dropDatabase(kept(api), one.id));
  api.views.refresh("database");
}

export default definePlugin({
  id: "database",
  name: "Database",
  version: "1.0.0",
  apiVersion: 5,
  description: "The pages of every note as one table, cards or board, from the View menu: filter, sort and group them by their properties, and keep as many such views as you like.",

  activate(api) {
    const show = (id?: string) => {
      if (id) api.settings.set("current", id);
      api.views.open("database");
    };
    api.registerView<null>({
      id: "database",
      title: "Database",
      icon: "lucide:database",
      initialState: () => null,
      render: (ctx) => draw(api, ctx),
      asBlocks: () => {
        const { base } = current(api);
        return { title: base.title || "Database", blocks: [asBlock(base)] };
      },
    });
    api.registerMenuItem("view", () => [
      { label: "Database", icon: "lucide:database", command: "database.open" },
      ...databasesOf(kept(api))
        .filter((one) => !one.readyMade)
        .map((one) => ({ label: one.base.title || "Untitled database", icon: "lucide:database", hint: "Database", run: () => show(one.id) })),
    ]);
    api.registerCommand({
      id: "open",
      title: "Open the database of every page",
      keywords: "base table board view properties query filter vault all notes pages decisions status",
      icon: "lucide:database",
      run: () => show(),
    });
    api.registerCommand({
      id: "new",
      title: "New database of every page",
      keywords: "base table board view create add vault",
      icon: "lucide:database",
      run: () => create(api),
    });
    api.registerStyle(`
.dbs__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 12px; }
.dbs__tabs { display: flex; flex-wrap: wrap; gap: 2px; background: var(--bg); border: 1px solid var(--line); border-radius: var(--radius); padding: 2px; }
.dbs__tab { border: 0; background: none; font: inherit; font-size: 12px; color: var(--text-dim); padding: 3px 10px; border-radius: var(--radius); cursor: pointer; }
.dbs__tab[aria-selected="true"] { background: var(--accent-dim); color: var(--text); }
`);
  },
});
