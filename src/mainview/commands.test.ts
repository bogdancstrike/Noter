import { expect, test } from "bun:test";
import { addCommandSource, allCommands, commandsFromMenus, rankCommands, registerCommand, registerShellCommands, runCommand } from "./commands";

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
