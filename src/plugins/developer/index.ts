/**
 * Developer: tools for writing plugins, in a Developer menu of its own
 * (off until turned on in Settings › Plugins). An event log that shows
 * what plugins can listen to as it happens, every command with its id
 * (to put in a menu item or `commands.run`), and the plugin folder's
 * reload.
 *
 * Shows a top-level menu (`registerMenu`), a view with state, events and
 * `enabledByDefault: false`.
 */
import { definePlugin, type PluginAPI, type PluginEventName, type ViewContext } from "../../mainview/plugins/api";

const EVENTS: PluginEventName[] = ["note-open", "note-close", "note-leave", "note-read", "note-switch", "page-change", "change", "save", "selection-change"];
const KEEP = 200;

interface LogLine {
  at: string;
  name: string;
  detail: string;
}

function logView(lines: LogLine[], ctx: ViewContext<{ paused: boolean }>): void {
  const bar = document.createElement("div");
  bar.className = "devlog__bar";
  const pause = document.createElement("button");
  pause.type = "button";
  pause.className = "btn";
  pause.textContent = ctx.state.paused ? "Resume" : "Pause";
  pause.addEventListener("click", () => ctx.setState({ paused: !ctx.state.paused }));
  const clearButton = document.createElement("button");
  clearButton.type = "button";
  clearButton.className = "btn";
  clearButton.textContent = "Clear";
  clearButton.addEventListener("click", () => {
    lines.length = 0;
    ctx.setState({ ...ctx.state });
  });
  const said = document.createElement("span");
  said.className = "devlog__said";
  said.textContent = `${lines.length} event${lines.length === 1 ? "" : "s"}${ctx.state.paused ? " · paused" : ""} · api.events.on(name, listener)`;
  bar.append(pause, clearButton, said);
  const table = document.createElement("table");
  table.className = "devlog";
  for (const line of [...lines].reverse()) {
    const row = table.insertRow();
    for (const value of [line.at, line.name, line.detail]) row.insertCell().textContent = value;
  }
  ctx.el.append(bar, table);
}

function commandsView(api: PluginAPI, ctx: ViewContext<{ filter: string }>): void {
  const search = document.createElement("input");
  search.className = "devlog__filter";
  search.placeholder = "Filter commands by id or title";
  search.setAttribute("aria-label", "Filter commands");
  search.value = ctx.state.filter;
  const table = document.createElement("table");
  table.className = "devlog";
  const fill = () => {
    table.textContent = "";
    const needle = search.value.trim().toLowerCase();
    for (const command of api.commands.list()) {
      if (needle && !`${command.id} ${command.title}`.toLowerCase().includes(needle)) continue;
      const row = table.insertRow();
      const id = row.insertCell();
      const code = document.createElement("code");
      code.textContent = command.id;
      id.append(code);
      row.insertCell().textContent = command.category ? `${command.category}: ${command.title}` : command.title;
    }
  };
  search.addEventListener("input", fill);
  fill();
  ctx.el.append(search, table);
}

export default definePlugin({
  id: "developer",
  name: "Developer",
  version: "1.0.0",
  apiVersion: 2,
  enabledByDefault: false,
  description: "A Developer menu for plugin writers: a live event log, every command's id, reloading plugins.",

  activate(api) {
    const lines: LogLine[] = [];
    let paused = false;
    for (const name of EVENTS) {
      api.events.on(name, (event) => {
        if (paused) return;
        lines.push({ at: new Date().toLocaleTimeString("en-GB"), name, detail: JSON.stringify(event) });
        if (lines.length > KEEP) lines.splice(0, lines.length - KEEP);
        api.views.refresh("events");
      });
    }
    api.registerView<{ paused: boolean }>({
      id: "events",
      title: "Event log",
      icon: "lucide:terminal",
      initialState: () => ({ paused: false }),
      render: (ctx) => {
        paused = ctx.state.paused;
        logView(lines, ctx);
      },
    });
    api.registerView<{ filter: string }>({
      id: "commands",
      title: "Commands",
      icon: "lucide:square-terminal",
      initialState: () => ({ filter: "" }),
      render: (ctx) => commandsView(api, ctx),
    });
    api.registerMenu({
      id: "menu",
      title: "Developer",
      items: [
        { label: "Event log", icon: "lucide:terminal", run: () => api.views.open("events") },
        { label: "Commands and their ids", icon: "lucide:square-terminal", run: () => api.views.open("commands") },
        { separator: true },
        { label: "Reload plugins", command: "plugins.reload" },
        { label: "Open the plugins folder", command: "plugins.open-folder" },
        { label: "How to write a plugin", command: "plugins.how-to" },
      ],
    });
    api.registerStyle(`
.devlog__bar { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
.devlog__said { color: var(--text-dim); font-size: 12px; }
.devlog__filter { width: 100%; max-width: 420px; margin-bottom: 10px; }
.devlog { border-collapse: collapse; font-size: 12px; width: 100%; }
.devlog td { padding: 3px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
.devlog td:last-child { font-family: var(--mono); word-break: break-all; }
`);
  },
});
