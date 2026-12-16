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
  const files = ["index.ts", "commandpalette.ts", "commands.ts", "dom.ts", "findbar.ts", "keyboardsettings.ts", "workspacecommands.ts"];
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
