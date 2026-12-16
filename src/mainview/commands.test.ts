import { expect, test } from "bun:test";
import { addCommandSource, allCommands, commandsFromMenus, matchTier, rankCommands, registerCommand, registerShellCommands, runCommand } from "./commands";

test("menus flatten into commands: separators, headings and disabled entries skipped", () => {
  const ran: string[] = [];
  const commands = commandsFromMenus([
    {
      group: "File",
      entries: [
        { label: "Save", shortcut: "Ctrl S", run: () => ran.push("save") },
        { separator: true },
        { group: "Recent" },
        { label: "notes.html", run: () => ran.push("recent") },
        { label: "Print", disabled: true, run: () => ran.push("print") },
        { label: "Export", children: [{ label: "PDF", run: () => ran.push("pdf") }] } as never,
      ],
    },
  ]);
  expect(commands.map((c) => c.title)).toEqual(["Save", "notes.html", "Export › PDF"]);
  expect(commands[0]!.id).toBe("menu.file.save");
  expect(commands[1]!.keywords).toContain("Recent");
  void commands[2]!.run();
  expect(ran).toEqual(["pdf"]);
});

test("registered commands, sources, when, and disposal", async () => {
  let on = false;
  let count = 0;
  const off = registerCommand({ id: "t.one", title: "One", when: () => on, run: () => void (count += 1) });
  const offSource = registerShellCommands({ View: () => [{ label: "Zoom in", run: () => void (count += 10) }] });
  expect(allCommands().some((c) => c.id === "t.one")).toBe(false);
  on = true;
  expect(allCommands().some((c) => c.id === "t.one")).toBe(true);
  expect(await runCommand("t.one")).toBe(true);
  expect(await runCommand("menu.view.zoom-in")).toBe(true);
  expect(count).toBe(11);
  off();
  offSource();
  expect(await runCommand("t.one")).toBe(false);
  expect(addCommandSource(() => [])).toBeInstanceOf(Function);
});

test("palette ranking: best match first, recent lifted, empty query lists recent first", () => {
  const make = (id: string, title: string, category?: string) => ({ id, title, category, run: () => {} });
  const commands = [make("a", "Sort lines", "Text"), make("b", "Set language → Python", "Code"), make("c", "Save", "File")];
  expect(rankCommands(commands, "py", []).map((r) => r.command.id)).toEqual(["b"]);
  expect(rankCommands(commands, "s", ["b"])[0]!.command.id).toBe("b");
  expect(rankCommands(commands, "", ["c"]).map((r) => r.command.id)).toEqual(["c", "b", "a"]);
});

test("strict palette ranking: recent, then core commands, then the rest, with nothing typed", () => {
  const make = (id: string, title: string, category?: string) => ({ id, title, category, run: () => {} });
  const commands = [
    make("plugin.b64", "Encode: Base64", "Code"),
    make("csv", "Sort CSV rows", "CSV"),
    make("menu.file.new-note", "New note", "File"),
    make("go.page", "Page…", "Go to"),
    make("settings", "Settings"),
    make("menu.file.save", "Save", "File"),
  ];
  const ids = rankCommands(commands, "", ["menu.file.save"], { strict: true }).map((r) => r.command.id);
  expect(ids).toEqual(["menu.file.save", "menu.file.new-note", "go.page", "settings", "plugin.b64", "csv"]);
});

test("strict palette ranking: whole words first, scattered letters dropped", () => {
  const make = (id: string, title: string, category?: string, keywords?: string) => ({ id, title, category, keywords, run: () => {} });
  const commands = [
    make("menu.view.theme-light", "Theme › Light", "View", "theme appearance"),
    make("menu.view.theme-dark", "Theme › Dark", "View", "theme appearance"),
    make("menu.view.theme-system", "Theme › System", "View", "theme appearance"),
    make("print", "Hide the title in print", "Export"),
    make("palette", "Command palette", "View"),
    make("templates", "New note from a template…", "File"),
    make("hm", "The menu", "Help"),
  ];
  const theme = rankCommands(commands, "theme", [], { strict: true });
  expect(theme.map((r) => r.command.id)).toEqual(["menu.view.theme-dark", "menu.view.theme-light", "menu.view.theme-system"]);
  expect(theme[0]!.label).toBe("View: Theme › Dark");
  expect(theme.length).toBeLessThanOrEqual(6);
  // Initials still find a command; words in any order too.
  expect(rankCommands(commands, "cp", [], { strict: true }).map((r) => r.command.id)).toEqual(["palette"]);
  expect(rankCommands(commands, "template new", [], { strict: true })[0]!.command.id).toBe("templates");
  // Inside a word counts below a word start.
  expect(rankCommands(commands, "plate", [], { strict: true }).map((r) => r.command.id)).toEqual(["templates"]);
});

test("matchTier: the reasons a label fits, best first", () => {
  expect(matchTier("theme", "View: Theme › Light")!.positions).toEqual([6, 7, 8, 9, 10]);
  expect(matchTier("tme", "View: Theme › Light")).toBeNull();
  expect(matchTier("look", "Settings", "appearance look")!.tier).toBe(1);
});
