import { afterEach, describe, expect, test } from "bun:test";
import {
  DESKTOP_RESERVED,
  KEY_COMMANDS,
  binding,
  chordToAccelerator,
  commandForEvent,
  conflictsWith,
  currentBindings,
  desktopTakes,
  eventChord,
  eventMatches,
  findConflicts,
  formatChord,
  formatShortcut,
  isRebound,
  keyCommand,
  keyLabel,
  normalizeAccelerator,
  onKeymapChange,
  parseAccelerator,
  rebind,
  resetBinding,
  usableEverywhere,
  withKey,
} from "./keymap";

afterEach(() => resetBinding());

function press(key: string, code: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean; meta?: boolean } = {}) {
  return { key, code, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, altKey: !!mods.alt, shiftKey: !!mods.shift };
}

describe("accelerators", () => {
  test("parse every spelling of modifiers and key names", () => {
    expect(parseAccelerator("Control+Option+Esc")).toEqual({ mod: true, alt: true, shift: false, key: "Escape" });
    expect(parseAccelerator("cmd+opt+return")).toEqual({ mod: true, alt: true, shift: false, key: "Enter" });
    expect(parseAccelerator("⌘ ⌥ ⇧ ↑")).toEqual({ mod: true, alt: true, shift: true, key: "ArrowUp" });
    expect(parseAccelerator("meta+command+del")?.key).toBe("Delete");
    expect(parseAccelerator("f12")?.key).toBe("F12");
    expect(parseAccelerator("F25")).toBeNull();
    expect(parseAccelerator("Ctrl + +")).toEqual({ mod: true, alt: false, shift: false, key: "Plus" });
    expect(parseAccelerator("+")?.key).toBe("Plus");
    expect(parseAccelerator("pagedown")?.key).toBe("PageDown");
    expect(parseAccelerator("space")?.key).toBe("Space");
    expect(parseAccelerator("minus")?.key).toBe("-");
    expect(parseAccelerator("contextmenu")?.key).toBe("ContextMenu");
    expect(parseAccelerator("x")?.key).toBe("X");
    expect(parseAccelerator("")).toBeNull();
    expect(parseAccelerator("   ")).toBeNull();
    expect(parseAccelerator("Hyper+K")).toBeNull();
    expect(parseAccelerator("Ctrl+Banana")).toBeNull();
    expect(chordToAccelerator({ mod: false, alt: true, shift: true, key: "K" })).toBe("Alt+Shift+K");
    expect(normalizeAccelerator("nonsense key")).toBe("");
  });

  test("chords read the same everywhere, with Cmd on a Mac", () => {
    expect(formatChord({ mod: true, alt: true, shift: true, key: "PageUp" }, false)).toBe("Ctrl Alt ⇧ Page Up");
    expect(formatChord({ mod: true, alt: false, shift: false, key: "ContextMenu" }, true)).toBe("Cmd Menu");
    expect(formatShortcut(null)).toBe("");
    expect(formatShortcut(undefined)).toBe("");
    expect(formatShortcut("Mod+click", true)).toBe("Cmd click");
    expect(formatShortcut("Option+drag", false)).toBe("Alt drag");
    expect(formatShortcut("Cmd+drag", false)).toBe("Cmd drag");
    // The default notation follows the platform.
    expect(formatShortcut("Mod+K")).toMatch(/^(Ctrl|Cmd) K$/);
  });
});

describe("events", () => {
  test("a lone modifier is no chord; letters and digits go by their physical key", () => {
    expect(eventChord(press("Shift", "ShiftLeft", { shift: true }))).toBeNull();
    expect(eventChord(press("ç", "KeyC", { alt: true }), false)).toEqual({ mod: false, alt: true, shift: false, key: "C" });
    expect(eventChord(press("1", "Digit1", { ctrl: true }), false)).toEqual({ mod: true, alt: false, shift: false, key: "1" });
    // GTK sends Shift Tab as ISO_Left_Tab, which WebKitGTK names "Unidentified".
    expect(eventChord(press("Unidentified", "Tab", { ctrl: true, shift: true }), false)).toEqual({ mod: true, alt: false, shift: true, key: "Tab" });
    expect(eventMatches(press("Unidentified", "Tab", { ctrl: true, shift: true }), "Mod+Shift+Tab", false)).toBe(true);
    // Shift+1 is "!", a symbol: the Shift is in the symbol.
    expect(eventChord(press("!", "Digit1", { shift: true }), false)).toEqual({ mod: false, alt: false, shift: false, key: "!" });
    expect(eventChord(press("+", "Equal", { ctrl: true, shift: true }), false)).toEqual({ mod: true, alt: false, shift: false, key: "Plus" });
    expect(eventChord(press("Unidentified", ""), false)).toBeNull();
    // Mod is Cmd on a Mac.
    expect(eventChord(press("p", "KeyP", { meta: true }), true)?.mod).toBe(true);
    expect(eventChord(press("p", "KeyP", { ctrl: true }), true)?.mod).toBe(false);
  });

  test("eventMatches: Mod+= also answers Mod+Plus; nothing matches an empty accelerator", () => {
    expect(eventMatches(press("=", "Equal", { ctrl: true }), "Mod+=", false)).toBe(true);
    expect(eventMatches(press("+", "Equal", { ctrl: true, shift: true }), "Mod+=", false)).toBe(true);
    expect(eventMatches(press("p", "KeyP", { ctrl: true }), "", false)).toBe(false);
    expect(eventMatches(press("Shift", "ShiftLeft"), "Shift", false)).toBe(false);
    expect(eventMatches(press("p", "KeyP", { ctrl: true }), "Mod+O", false)).toBe(false);
  });

  test("commandForEvent finds the app-scope command a key belongs to", () => {
    expect(commandForEvent(press("P", "KeyP", { ctrl: true, shift: true }))).toBe("palette");
    expect(commandForEvent(press("F3", "F3"))).toBe("find.next");
    // Find-bar keys and fixed keys are not the app's to answer.
    expect(commandForEvent(press("c", "KeyC", { alt: true }))).toBeNull();
    expect(commandForEvent(press("z", "KeyZ", { ctrl: true }))).toBeNull();
  });
});

describe("bindings", () => {
  test("rebinding: the person's key wins, shows everywhere, is remembered and can be reset", () => {
    const heard: number[] = [];
    const stop = onKeymapChange(() => heard.push(1));
    expect(binding("palette")).toBe("Mod+Shift+P");
    expect(isRebound("palette")).toBe(false);
    rebind("palette", "ctrl+k");
    expect(binding("palette")).toBe("Mod+K");
    expect(isRebound("palette")).toBe(true);
    expect(localStorage.getItem("noter.keymap")).toContain("Mod+K");
    expect(keyLabel("palette")).toMatch(/K$/);
    expect(commandForEvent(press("k", "KeyK", { ctrl: true }))).toBe("palette");
    expect(currentBindings().find((entry) => entry.id === "palette")!.current).toBe("Mod+K");
    // Back to its default key drops the override.
    rebind("palette", "Mod+Shift+P");
    expect(isRebound("palette")).toBe(false);
    // No key at all.
    rebind("palette", "");
    expect(binding("palette")).toBe("");
    expect(keyLabel("palette")).toBeUndefined();
    expect(withKey("Palette", "palette")).toBe("Palette");
    resetBinding("palette");
    expect(binding("palette")).toBe("Mod+Shift+P");
    expect(heard.length).toBe(4);
    stop();
    rebind("palette", "Mod+J");
    expect(heard.length).toBe(4);
  });

  test("fixed, unknown commands and nonsense keys are not rebound", () => {
    rebind("undo", "Mod+Q");
    expect(binding("undo")).toBe("Mod+Z");
    rebind("no.such", "Mod+Q");
    expect(binding("no.such")).toBe("");
    expect(keyCommand("no.such")).toBeUndefined();
    rebind("palette", "Banana+Q");
    expect(binding("palette")).toBe("Mod+Shift+P");
  });

  test("withKey lists every key of the commands named", () => {
    expect(withKey("Next match", "findbar.next", "find.next")).toBe(`Next match (${formatShortcut("Enter")}, F3)`);
    expect(withKey("Nothing")).toBe("Nothing");
  });

  test("blocked storage: changes still hold for the session", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    try {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => ({ getItem: () => null, setItem: () => { throw new Error("quota"); } }),
      });
      rebind("graph", "Mod+Alt+G");
      expect(binding("graph")).toBe("Mod+Alt+G");
      Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
      rebind("graph", "Mod+Alt+H");
      expect(binding("graph")).toBe("Mod+Alt+H");
    } finally {
      Object.defineProperty(globalThis, "localStorage", descriptor);
    }
  });
});

describe("checks", () => {
  test("conflicts only where both scopes see the key", () => {
    expect(
      findConflicts([
        { id: "a", keys: "Mod+K" },
        { id: "b", keys: "ctrl+k" },
        { id: "c", keys: "Alt+C", scope: "findbar" },
        { id: "d", keys: "Alt+C", scope: "findbar" },
        { id: "e", keys: "" },
        { id: "f", keys: "Enter", scope: "findbar" },
      ]),
    ).toEqual([
      { keys: "Mod+K", ids: ["a", "b"] },
      { keys: "Alt+C", ids: ["c", "d"] },
    ]);
    expect(findConflicts(KEY_COMMANDS)).toEqual([]);
    expect(conflictsWith("graph", "Mod+Shift+P").map((c) => c.id)).toEqual(["palette"]);
    expect(conflictsWith("graph", "")).toEqual([]);
    expect(conflictsWith("findbar.case", "Alt+W").map((c) => c.id)).toEqual(["findbar.words"]);
    expect(conflictsWith("no.such", "F1").map((c) => c.id)).toEqual(["shortcuts"]);
  });

  test("desktop-reserved and usable-everywhere chords", () => {
    expect(DESKTOP_RESERVED.length).toBeGreaterThan(0);
    expect(desktopTakes("ctrl+alt+t")).toBe(true);
    expect(desktopTakes("Mod+T")).toBe(false);
    expect(desktopTakes("")).toBe(false);
    expect(usableEverywhere("Mod+K")).toBe(true);
    expect(usableEverywhere("Alt+K")).toBe(true);
    expect(usableEverywhere("F5")).toBe(true);
    expect(usableEverywhere("K")).toBe(false);
    expect(usableEverywhere("Shift+K")).toBe(false);
    expect(usableEverywhere("")).toBe(false);
  });
});
