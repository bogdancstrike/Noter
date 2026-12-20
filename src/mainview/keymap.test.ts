import { afterEach, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  KEY_COMMANDS,
  binding,
  commandForEvent,
  conflictsWith,
  desktopTakes,
  eventMatches,
  findConflicts,
  formatShortcut,
  keyLabel,
  normalizeAccelerator,
  parseAccelerator,
  rebind,
  resetBinding,
  usableEverywhere,
  withKey,
} from "./keymap";
import { SURFACE_KEYS } from "./surfacekeys";

afterEach(() => resetBinding());

/** A key event as the browser would send it. */
function press(key: string, code: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) {
  return { key, code, ctrlKey: !!mods.ctrl, metaKey: false, altKey: !!mods.alt, shiftKey: !!mods.shift };
}

test("one notation: accelerators and the older styles all read the same", () => {
  expect(formatShortcut("Mod+Shift+P", false)).toBe("Ctrl ⇧ P");
  expect(formatShortcut("Mod+Shift+P", true)).toBe("Cmd ⇧ P");
  expect(formatShortcut("Ctrl+⇧+G", false)).toBe("Ctrl ⇧ G");
  expect(formatShortcut("Ctrl+G", false)).toBe("Ctrl G");
  expect(formatShortcut("Ctrl+B", false)).toBe("Ctrl B");
  expect(formatShortcut("Alt+C", false)).toBe("Alt C");
  expect(formatShortcut("Shift+Enter", false)).toBe("⇧ Enter");
  expect(formatShortcut("Ctrl+Alt+Enter", false)).toBe("Ctrl Alt Enter");
  expect(formatShortcut("Ctrl ⇧ P", false)).toBe("Ctrl ⇧ P");
  expect(formatShortcut("Ctrl+click", false)).toBe("Ctrl click");
  expect(formatShortcut("F1 in the planner", false)).toBe("F1 in the planner");
  expect(formatShortcut("Mod+Alt+ArrowDown", false)).toBe("Ctrl Alt ↓");
  expect(formatShortcut("Mod+-", false)).toBe("Ctrl −");
  expect(formatShortcut("Escape", false)).toBe("Esc");
  expect(formatShortcut("Del", false)).toBe("Del");
  expect(formatShortcut("?", false)).toBe("?");
  expect(formatShortcut("Mod+Shift+Tab", false)).toBe("Ctrl ⇧ Tab");
  expect(formatShortcut("", false)).toBe("");
  expect(formatShortcut("Ctrl + / Ctrl −", false)).toBe("Ctrl + / Ctrl −");
  expect(formatShortcut("Mod+=", false)).toBe("Ctrl +");
  // Chained modifiers inside words.
  expect(formatShortcut("Mod+Alt+↑ / Mod+Alt+↓", false)).toBe("Ctrl Alt ↑ / Ctrl Alt ↓");
  expect(formatShortcut("Alt+Shift+← → (page tree)", false)).toBe("Alt ⇧ ← → (page tree)");
});

test("accelerators parse whatever way they were written", () => {
  expect(normalizeAccelerator("ctrl+shift+p")).toBe("Mod+Shift+P");
  expect(normalizeAccelerator("Ctrl ⇧ P")).toBe("Mod+Shift+P");
  expect(normalizeAccelerator("Shift+Mod+P")).toBe("Mod+Shift+P");
  expect(normalizeAccelerator("Mod++")).toBe("Mod+Plus");
  expect(normalizeAccelerator("Ctrl+click")).toBe("");
  expect(parseAccelerator("F1")).toEqual({ mod: false, alt: false, shift: false, key: "F1" });
});

test("key events match their accelerator, by the physical key", () => {
  expect(eventMatches(press("P", "KeyP", { ctrl: true, shift: true }), "Mod+Shift+P", false)).toBe(true);
  expect(eventMatches(press("p", "KeyP", { ctrl: true }), "Mod+Shift+P", false)).toBe(false);
  expect(eventMatches(press("ç", "KeyC", { alt: true }), "Alt+C", false)).toBe(true);
  expect(eventMatches(press("F1", "F1"), "F1", false)).toBe(true);
  expect(eventMatches(press("F1", "F1", { shift: true }), "F1", false)).toBe(false);
  expect(eventMatches(press("?", "Slash", { shift: true }), "?", false)).toBe(true);
  expect(eventMatches(press("+", "Equal", { ctrl: true, shift: true }), "Mod+=", false)).toBe(true);
  expect(eventMatches(press(",", "Comma", { ctrl: true }), "Mod+,", false)).toBe(true);
});

test("the default keymap gives every key to one command only", () => {
  expect(findConflicts(KEY_COMMANDS)).toEqual([]);
  const ids = KEY_COMMANDS.map((command) => command.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const command of KEY_COMMANDS) {
    if (command.keys) expect(normalizeAccelerator(command.keys)).toBe(command.keys);
  }
});

test("a clash is found within a scope and against app-wide keys, not across surfaces", () => {
  const clash = findConflicts([
    { id: "a", keys: "Mod+O" },
    { id: "b", keys: "Ctrl+O" },
    { id: "c", keys: "Alt+C", scope: "findbar" },
    { id: "d", keys: "Alt+W", scope: "findbar" },
  ]);
  expect(clash).toEqual([{ keys: "Mod+O", ids: ["a", "b"] }]);
  expect(findConflicts([{ id: "x", keys: "Alt+C", scope: "findbar" }, { id: "y", keys: "Alt+C" }])).toHaveLength(1);
});

test("the defaults stay clear of keys the desktop takes", () => {
  expect(desktopTakes("Mod+Alt+T")).toBe(true);
  for (const command of KEY_COMMANDS) expect(desktopTakes(command.keys)).toBe(false);
  expect(binding("note.template")).toBe("Mod+Shift+T");
  expect(binding("shortcuts")).toBe("F1");
  expect(binding("replace")).toBe("Mod+H");
});

test("rebinding changes the key everywhere it is read, and reset brings it back", () => {
  expect(keyLabel("find")).toBe("Ctrl F");
  rebind("find", "Mod+Shift+K");
  expect(binding("find")).toBe("Mod+Shift+K");
  expect(keyLabel("find")).toBe("Ctrl ⇧ K");
  expect(withKey("Find", "find")).toBe("Find (Ctrl ⇧ K)");
  expect(commandForEvent(press("K", "KeyK", { ctrl: true, shift: true }))).toBe("find");
  expect(commandForEvent(press("f", "KeyF", { ctrl: true }))).toBeNull();
  expect(conflictsWith("graph", "Mod+Shift+K").map((c) => c.id)).toEqual(["find"]);
  rebind("find", "");
  expect(keyLabel("find")).toBeUndefined();
  resetBinding("find");
  expect(binding("find")).toBe("Mod+F");
  // Fixed keys belong to code of their own and do not move.
  rebind("undo", "Mod+K");
  expect(binding("undo")).toBe("Mod+Z");
});

test("a shortcut that answers everywhere needs a modifier or a function key", () => {
  expect(usableEverywhere("Mod+K")).toBe(true);
  expect(usableEverywhere("F6")).toBe(true);
  expect(usableEverywhere("K")).toBe(false);
  expect(usableEverywhere("Shift+K")).toBe(false);
});

/**
 * No hand-written "Ctrl+X" style in the shell's UI strings: menus,
 * tooltips and the sheet read their keys from the keymap or use the
 * one notation. (Comments are skipped.)
 */
test("the shell writes no shortcut in the old Ctrl+X style", () => {
  const dir = import.meta.dir;
  const files = ["index.ts", "commandpalette.ts", "commands.ts", "dom.ts", "findbar.ts", "keyboardsettings.ts", "workspacecommands.ts", "pageheader.ts"];
  const offenders: string[] = [];
  for (const name of files) {
    const text = readFileSync(join(dir, name), "utf8");
    text.split("\n").forEach((line, at) => {
      const code = line.replace(/^\s*(\*|\/\/).*$/, "").replace(/\/\/.*$/, "");
      if (/["'`][^"'`]*\b(Ctrl|Cmd|Alt|Shift|\$\{modKey\})\+[\w⇧]/.test(code)) offenders.push(`${name}:${at + 1}: ${line.trim()}`);
    });
  }
  expect(offenders).toEqual([]);
  expect(readdirSync(dir)).toContain("keymap.ts");
});

/** Menus in the shell take their keys from the keymap, so two menus can't disagree. */
test("the shell's menus write no key by hand", () => {
  const text = readFileSync(join(import.meta.dir, "index.ts"), "utf8");
  const literal = text.split("\n").filter((line) => /shortcut:\s*(`\$\{modKey\}|"(Ctrl|Cmd|F\d|\?))/.test(line));
  expect(literal).toEqual([]);
});

/* ---------- Every shortcut is a button too ---------- */

const SOURCE_DIR = import.meta.dir;

/** Every source file of the window, but the keymap itself and the tests. */
function sourceFiles(): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name}/`);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && entry.name !== "keymap.ts") {
        out.push({ name: `${prefix}${entry.name}`, text: readFileSync(join(dir, entry.name), "utf8") });
      }
    }
  };
  walk(SOURCE_DIR, "");
  return out;
}

test("every keymap command names the button or menu entry that does the same", () => {
  const missing = KEY_COMMANDS.filter((command) => !command.button?.trim()).map((command) => command.id);
  expect(missing).toEqual([]);
});

/**
 * The control a command names shows the command's key from the keymap:
 * a menu entry's `shortcut: keyLabel("id")`, a tooltip's
 * `withKey(label, "id")`, or a find-bar style `…Button(…, "id")`. A
 * command no control reads this way has no button, whatever `button` says.
 */
test("a visible control shows every keymap command's key", () => {
  const files = sourceFiles();
  const unshown = KEY_COMMANDS.filter((command) => {
    const id = command.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const shown = new RegExp(`(keyLabel\\(|withKey\\([^\\n]*|Button\\([^\\n]*)"${id}"`);
    return !files.some((file) => shown.test(file.text));
  }).map((command) => command.id);
  expect(unshown).toEqual([]);
});

test("every key a surface answers names its button, or why it needs none", () => {
  const bad: string[] = [];
  for (const group of SURFACE_KEYS) {
    for (const row of group.rows) {
      const button = row.button?.trim() ?? "";
      const exempt = row.exempt?.trim() ?? "";
      if (!row.keys.trim() || !row.what.trim() || !!button === !!exempt) bad.push(`${group.group}: ${row.keys}`);
    }
  }
  expect(bad).toEqual([]);
});

/** The code block's Sublime keys are one list (codeeditor.ts CODE_COMMANDS); each is on the sheet with its button. */
test("every code-block key is on the sheet, with the Selection menu as its button", () => {
  const text = readFileSync(join(SOURCE_DIR, "codeeditor.ts"), "utf8");
  const block = text.slice(text.indexOf("export const CODE_COMMANDS"), text.indexOf("];", text.indexOf("export const CODE_COMMANDS")));
  const keys = [...block.matchAll(/keys: "([^"]+)"/g)].map((match) => match[1]!);
  expect(keys.length).toBeGreaterThan(5);
  const code = SURFACE_KEYS.find((group) => group.group === "Code blocks")!;
  const listed = new Map<string, string | undefined>();
  for (const row of code.rows) for (const key of formatShortcut(row.keys, false).split(" / ")) listed.set(key, row.button);
  const missing = keys.filter((key) => !listed.get(formatShortcut(key, false))?.includes("Selection menu"));
  expect(missing).toEqual([]);
});

/** docs/SHORTCUTS.md is the whole table: every keymap command by id, every surface by its heading. */
test("docs/SHORTCUTS.md lists every shortcut", () => {
  const doc = readFileSync(join(SOURCE_DIR, "../../docs/SHORTCUTS.md"), "utf8");
  const ids = KEY_COMMANDS.filter((command) => !doc.includes(`\`${command.id}\``)).map((command) => command.id);
  const groups = SURFACE_KEYS.filter((group) => !new RegExp(`^#+ .*${group.group.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m").test(doc)).map((group) => group.group);
  expect({ ids, groups }).toEqual({ ids: [], groups: [] });
});
