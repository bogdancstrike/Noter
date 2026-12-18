import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  CORE_COMMANDS,
  addCommandSource,
  allCommands,
  commandKeywords,
  commandLabel,
  commandsFromMenus,
  getCommand,
  matchTier,
  onCommandsChanged,
  rankCommands,
  recentCommandIds,
  registerCommand,
  registerShellCommands,
  runCommand,
  runResolved,
  type Command,
} from "./commands";
import { rebind, resetBinding } from "./keymap";

const disposers: (() => void)[] = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
  localStorage.clear();
  resetBinding();
});

function cmd(id: string, title: string, extra: Partial<Command> = {}): Command {
  return { id, title, run: () => {}, ...extra };
}

describe("the registry", () => {
  test("a command needs an id, a title and run", () => {
    expect(() => registerCommand({ id: "", title: "x", run: () => {} })).toThrow();
    expect(() => registerCommand({ id: "x", title: "", run: () => {} })).toThrow();
    expect(() => registerCommand({ id: "x", title: "X" } as unknown as Command)).toThrow();
  });

  test("registering twice warns and the later wins; disposing the older one is a no-op", () => {
    const changes: number[] = [];
    const stop = onCommandsChanged(() => changes.push(1));
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const offA = registerCommand(cmd("t.dup", "First"));
    const offB = registerCommand(cmd("t.dup", "Second"));
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(getCommand("t.dup")!.title).toBe("Second");
    offA();
    expect(getCommand("t.dup")!.title).toBe("Second");
    offB();
    expect(getCommand("t.dup")).toBeUndefined();
    expect(changes.length).toBe(3);
    stop();
    disposers.push(registerCommand(cmd("t.after", "After")));
    expect(changes.length).toBe(3);
  });

  test("a keymap command shows its key as it is bound now", () => {
    disposers.push(registerCommand(cmd("palette", "Command palette", { shortcut: "stale" })));
    expect(allCommands().find((c) => c.id === "palette")!.shortcut).toBe("Ctrl ⇧ P");
    rebind("palette", "Mod+K");
    expect(allCommands().find((c) => c.id === "palette")!.shortcut).toBe("Ctrl K");
  });

  test("a `when` that throws hides the command; a failing source is logged and skipped", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    disposers.push(registerCommand(cmd("t.hidden", "Hidden", { when: () => { throw new Error("x"); } })));
    disposers.push(addCommandSource(() => { throw new Error("broken source"); }));
    disposers.push(addCommandSource(() => [{ group: "Edit", entries: [{ label: "Copy", run: () => {} }] }]));
    const ids = allCommands().map((c) => c.id);
    expect(ids).not.toContain("t.hidden");
    expect(ids).toContain("menu.edit.copy");
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("menus as commands", () => {
  test("submenus (functions or lists) flatten with their trail; duplicates get unique ids", () => {
    const ran: string[] = [];
    const commands = commandsFromMenus([
      {
        group: "View",
        entries: [
          null as never,
          { label: "Theme", submenu: () => [{ label: "Dark", checked: true, icon: "lucide:moon", run: () => ran.push("dark") }] },
          { label: "Broken", submenu: () => { throw new Error("x"); } } as never,
          { label: "Not a list", submenu: () => "nope" } as never,
          { label: "Odd", entries: 42 } as never,
          { group: "Heading" },
          { label: "Under", run: () => ran.push("under") },
          { label: "Also", entries: [{ label: "Deep", hint: "a hint", keywords: "kw", run: () => ran.push("deep") }] } as never,
          { label: "Same", run: () => ran.push("same1") },
          { label: "Same", run: () => ran.push("same2") },
          { label: "No run" },
        ],
      },
    ]);
    expect(commands.map((c) => [c.id, c.title])).toEqual([
      ["menu.view.theme-dark", "Theme › Dark"],
      ["menu.view.under", "Under"],
      ["menu.view.also-deep", "Also › Deep"],
      ["menu.view.same", "Same"],
      ["menu.view.same_", "Same"],
    ]);
    expect(commands[0]!.checked).toBe(true);
    expect(commands[0]!.keywords).toBe("Theme");
    expect(commands[1]!.keywords).toBe("Heading");
    expect(commands[2]!.keywords).toBe("kw a hint Also");
    void commands[4]!.run();
    void commands[0]!.run();
    expect(ran).toEqual(["same2", "dark"]);
  });

  test("registerShellCommands reads the menus afresh every time", () => {
    let label = "Old";
    disposers.push(registerShellCommands({ File: () => [{ label, run: () => {} }] }));
    expect(allCommands().some((c) => c.title === "Old")).toBe(true);
    label = "New";
    expect(allCommands().some((c) => c.title === "New")).toBe(true);
  });
});

describe("running", () => {
  test("runCommand runs registered and menu commands, remembers them, and says when it cannot", async () => {
    let count = 0;
    let on = true;
    disposers.push(registerCommand(cmd("t.run", "Run", { run: () => void (count += 1), when: () => on })));
    disposers.push(registerShellCommands({ Edit: () => [{ label: "Paste", run: () => void (count += 10) }] }));
    expect(await runCommand("t.run")).toBe(true);
    expect(await runCommand("menu.edit.paste")).toBe(true);
    expect(count).toBe(11);
    expect(recentCommandIds().slice(0, 2)).toEqual(["menu.edit.paste", "t.run"]);
    on = false;
    expect(await runCommand("t.run")).toBe(false);
    expect(await runCommand("nothing.here")).toBe(false);
    // Running again moves it to the front without a duplicate.
    on = true;
    await runCommand("t.run");
    expect(recentCommandIds().filter((id) => id === "t.run").length).toBe(1);
    expect(recentCommandIds()[0]).toBe("t.run");
  });

  test("a failing command is logged and shown as an error toast", async () => {
    document.body.innerHTML = '<div id="toasts"></div>';
    const error = spyOn(console, "error").mockImplementation(() => {});
    await runResolved(cmd("t.fail", "Explode", { run: () => { throw new Error("boom"); } }));
    await runResolved(cmd("t.fail2", "Reject", { run: async () => Promise.reject("plain") }));
    error.mockRestore();
    // The toast comes from a lazily imported dom.ts.
    for (let i = 0; i < 400 && document.querySelectorAll(".toast").length < 2; i++) await new Promise((r) => setTimeout(r, 5));
    const texts = [...document.querySelectorAll(".toast")].map((el) => el.textContent);
    expect(texts).toEqual(["Explode: boom", "Reject: plain"]);
  });

  test("recent ids survive junk in storage, and blocked storage", async () => {
    localStorage.setItem("noter.commands.recent", "{not json");
    expect(recentCommandIds()).toEqual([]);
    localStorage.setItem("noter.commands.recent", JSON.stringify({ a: 1 }));
    expect(recentCommandIds()).toEqual([]);
    localStorage.setItem("noter.commands.recent", JSON.stringify(["a", 2, "b"]));
    expect(recentCommandIds()).toEqual(["a", "b"]);
    // Storage that refuses writes, then no storage at all.
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    try {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => ({ getItem: () => JSON.stringify(["a", "b"]), setItem: () => { throw new Error("full"); } }),
      });
      await runResolved(cmd("t.blocked", "Blocked"));
      expect(recentCommandIds()).toEqual(["a", "b"]);
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => { throw new Error("blocked"); },
      });
      await runResolved(cmd("t.blocked", "Blocked"));
      expect(recentCommandIds()).toEqual([]);
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    }
  });
});

describe("ranking", () => {
  test("labels and keywords", () => {
    expect(commandLabel(cmd("a", "Save", { category: "File" }))).toBe("File: Save");
    expect(commandLabel(cmd("a", "Save"))).toBe("Save");
    expect(commandKeywords(cmd("a", "x", { keywords: ["one", "two"] }))).toBe("one two");
    expect(commandKeywords(cmd("a", "x", { keywords: "w" }))).toBe("w");
    expect(commandKeywords(cmd("a", "x"))).toBe("");
  });

  test("matchTier: word start, words, inside, initials, keywords, nothing", () => {
    expect(matchTier("", "Anything")).toEqual({ tier: 0, positions: [] });
    expect(matchTier("theme", "View: Theme › Light")!.tier).toBe(5);
    expect(matchTier("new tem", "New note from a template")!.tier).toBe(4);
    expect(matchTier("new tem", "New note from a template")!.positions).toEqual([0, 1, 2, 16, 17, 18]);
    expect(matchTier("plate", "New note from a template")!.tier).toBe(3);
    expect(matchTier("cp", "Command palette")!.tier).toBe(2);
    // Initials the best fuzzy alignment misses: the t of "template", not of "note".
    expect(matchTier("nnt", "File: New note from a template…")).toEqual({ tier: 2, positions: [6, 10, 22] });
    expect(matchTier("nnoft", "New note from a template")!.tier).toBe(2);
    expect(matchTier("nonft", "New note from a template")).toBeNull();
    expect(matchTier("sync", "Upload", "cloud sync")!.tier).toBe(1);
    expect(matchTier("theme", "The menu")).toBeNull();
    expect(matchTier("zz", "Save")).toBeNull();
    expect(matchTier("pl", "Apple")).toBeNull();
  });

  test("nothing typed: recent first, then the core commands (strict), then by name", () => {
    const commands = [
      cmd("z.last", "Zebra"),
      cmd("a.first", "Apple"),
      cmd(CORE_COMMANDS[1]!, "Go to page"),
      cmd(CORE_COMMANDS[0]!, "New note"),
      cmd("r.recent", "Recent one"),
    ];
    const strict = rankCommands(commands, "  ", ["r.recent"], { strict: true });
    expect(strict.map((row) => row.command.id)).toEqual(["r.recent", CORE_COMMANDS[0]!, CORE_COMMANDS[1]!, "a.first", "z.last"]);
    expect(strict[0]!.recent).toBe(true);
    const loose = rankCommands(commands, "", ["r.recent"]);
    expect(loose.map((row) => row.command.id)).toEqual(["r.recent", "a.first", CORE_COMMANDS[1]!, CORE_COMMANDS[0]!, "z.last"]);
  });

  test("strict: by tier, recent lifted, misses dropped", () => {
    const commands = [
      cmd("t1", "Insert table", { category: "Insert" }),
      cmd("t2", "Table of contents"),
      cmd("t3", "Stable sort", { hint: "keeps order" }),
      cmd("t4", "Nothing alike"),
      cmd("t5", "Sync", { keywords: ["tabular", "export"] }),
    ];
    const rows = rankCommands(commands, "tab", ["t3"], { strict: true });
    expect(rows.map((row) => row.command.id)).toEqual(["t2", "t1", "t3", "t5"]);
    expect(rows.find((row) => row.command.id === "t3")!.recent).toBe(true);
    expect(rows[0]!.positions).toEqual([0, 1, 2]);
  });

  test("loose: any fuzzy match, keywords a little behind, recent lifted", () => {
    const commands = [
      cmd("p1", "Projects", { category: "Page" }),
      cmd("p2", "Readme", { keywords: "project notes" }),
      cmd("p3", "Unrelated"),
      cmd("p4", "Pr", { keywords: "" }),
    ];
    const rows = rankCommands(commands, "proj", ["p2"]);
    expect(rows.map((row) => row.command.id)).toEqual(["p1", "p2"]);
    expect(rows[1]!.recent).toBe(true);
    expect(rows[1]!.positions.every((at) => at < "Readme".length)).toBe(true);
  });
});
