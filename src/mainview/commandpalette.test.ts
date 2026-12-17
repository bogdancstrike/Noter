import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { captureFocus, closeCommandPalette, commandPaletteOpen, openCommandPalette, quickPick, restoreFocus } from "./commandpalette";
import { registerCommand, registerShellCommands, recentCommandIds, type Command } from "./commands";

const disposers: (() => void)[] = [];

beforeEach(() => {
  document.body.innerHTML = '<div id="toasts"></div><input id="field" value="hello world">';
  localStorage.clear();
});

afterEach(() => {
  closeCommandPalette();
  while (disposers.length) disposers.pop()!();
});

function add(id: string, title: string, extra: Partial<Command> = {}): string[] {
  const ran: string[] = [];
  disposers.push(registerCommand({ id, title, run: () => void ran.push(id), ...extra }));
  return ran;
}

function input(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>(".cmdp__input")!;
}

function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(".cmdp__row")].sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index));
}

function activeText(): string {
  return document.querySelector(".cmdp__row.is-active .cmdp__label")?.textContent ?? "";
}

function press(name: string, init: KeyboardEventInit = {}, target: EventTarget = input()): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function typeQuery(text: string): void {
  input().value = text;
  input().dispatchEvent(new Event("input"));
}

describe("the command palette", () => {
  test("lists commands with category, hint, icon, check, key and recent badge, and runs one on Enter", async () => {
    const ran = add("t.sort", "Sort lines", { category: "Text", hint: "A to Z", icon: "<svg class='mine'></svg>", shortcut: "Mod+Alt+S" });
    add("t.dark", "Dark", { category: "Theme", checked: true, icon: "lucide:moon" });
    add("t.none", "No icon", { icon: "nope:unknown" });
    add("t.recent", "Recently used");
    localStorage.setItem("noter.commands.recent", JSON.stringify(["t.recent"]));
    const field = document.getElementById("field") as HTMLInputElement;
    field.focus();
    field.setSelectionRange(0, 5);

    openCommandPalette();
    expect(commandPaletteOpen()).toBe(true);
    const dialog = document.querySelector<HTMLElement>(".cmdp")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute("aria-controls")).toBe(document.querySelector(".cmdp__list")!.id);
    expect(document.querySelector(".cmdp__status")!.textContent).toBe("4 commands");
    // The recent one first, badged.
    expect(rows()[0]!.querySelector(".cmdp__badge")!.textContent).toBe("recent");
    expect(input().getAttribute("aria-activedescendant")).toBe(rows()[0]!.id);

    const sort = rows().find((row) => row.textContent!.includes("Sort lines"))!;
    expect(sort.querySelector(".cmdp__cat")!.textContent).toBe("Text: ");
    expect(sort.querySelector(".cmdp__hint")!.textContent).toBe("A to Z");
    expect(sort.querySelector(".cmdp__icon")!.innerHTML).toContain("mine");
    expect(sort.querySelector("kbd")!.textContent).toBe("Ctrl Alt S");
    expect(sort.getAttribute("title")).toBe("Text: Sort lines\nA to Z");
    expect(sort.getAttribute("aria-label")).toBe("Text: Sort lines, Ctrl Alt S");
    const dark = rows().find((row) => row.textContent!.includes("Dark"))!;
    expect(dark.querySelector(".cmdp__check")).not.toBeNull();
    expect(dark.getAttribute("aria-label")).toBe("Theme: Dark, in use");
    expect(dark.querySelector(".cmdp__icon svg")).not.toBeNull();
    expect(rows().find((row) => row.textContent!.includes("No icon"))!.querySelector(".cmdp__icon")!.innerHTML).toBe("");

    // Typing narrows; the match is marked, the category split from the title.
    typeQuery("sort");
    expect(rows().length).toBe(1);
    expect(document.querySelector(".cmdp__status")!.textContent).toBe("1 command");
    expect(rows()[0]!.querySelector("mark")!.textContent).toBe("Sort");
    typeQuery("text: so");
    const marks = [...rows()[0]!.querySelectorAll("mark")];
    expect(marks.some((mark) => mark.classList.contains("cmdp__cat"))).toBe(true);
    typeQuery("sort");
    press("Enter");
    await Promise.resolve();
    expect(ran).toEqual(["t.sort"]);
    expect(commandPaletteOpen()).toBe(false);
    expect(recentCommandIds()[0]).toBe("t.sort");
    // The focus and the selection go back to the field.
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 5]);
  });

  test("nothing matching says so; Enter then does nothing", () => {
    add("t.one", "One");
    openCommandPalette("zzzz");
    expect(document.querySelector(".cmdp__empty")!.textContent).toBe("No matching commands");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    press("Enter");
    expect(commandPaletteOpen()).toBe(true);
    // Arrows on an empty list do nothing either.
    press("ArrowDown");
    expect(commandPaletteOpen()).toBe(true);
  });

  test("arrows wrap, PageUp/PageDown and Ctrl Home/End jump; the list is virtual", () => {
    for (let i = 0; i < 60; i++) add(`t.c${String(i).padStart(2, "0")}`, `Cmd ${String(i).padStart(2, "0")}`);
    openCommandPalette();
    // Only the rows in view (and a buffer) exist.
    expect(rows().length).toBeLessThan(30);
    expect(document.querySelector<HTMLElement>(".cmdp__inner")!.style.height).toBe(`${60 * 34}px`);
    expect(activeText()).toBe("Cmd 00");
    press("ArrowUp");
    expect(activeText()).toBe("Cmd 59");
    press("ArrowDown");
    expect(activeText()).toBe("Cmd 00");
    press("ArrowDown");
    expect(activeText()).toBe("Cmd 01");
    press("PageDown");
    expect(activeText()).toBe("Cmd 02");
    press("PageUp");
    expect(activeText()).toBe("Cmd 01");
    expect(press("End", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(activeText()).toBe("Cmd 59");
    // The active row is drawn even when it is outside the window.
    expect(rows().some((row) => row.dataset.index === "59")).toBe(true);
    expect(press("Home", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(activeText()).toBe("Cmd 00");
    // Plain Home and End are the field's.
    expect(press("Home").defaultPrevented).toBe(false);
    expect(press("End").defaultPrevented).toBe(false);
    // Tab stays in the palette; typing keys are not the window's.
    expect(press("Tab").defaultPrevented).toBe(true);
    let reached = 0;
    document.addEventListener("keydown", () => (reached += 1), { once: true });
    press("a");
    expect(reached).toBe(0);
    // Scrolling repaints the window further down.
    const list = document.querySelector<HTMLElement>(".cmdp__list")!;
    list.scrollTop = 40 * 34;
    list.dispatchEvent(new Event("scroll"));
    expect(rows().some((row) => row.dataset.index === "45")).toBe(true);
  });

  test("a pointer move picks a row, a click runs it; a mouse down in the list keeps the focus", async () => {
    add("t.a", "Alpha");
    const ranB = add("t.b", "Beta");
    openCommandPalette();
    const beta = rows().find((row) => row.textContent!.includes("Beta"))!;
    beta.querySelector(".cmdp__label")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(activeText()).toBe("Beta");
    // Moving over the same row, or not over a row, changes nothing.
    rows().find((row) => row.textContent!.includes("Beta"))!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    document.querySelector(".cmdp__list")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(activeText()).toBe("Beta");
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    document.querySelector(".cmdp__list")!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    // A click outside any row does nothing.
    document.querySelector(".cmdp__list")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(commandPaletteOpen()).toBe(true);
    rows().find((row) => row.textContent!.includes("Beta"))!.click();
    await Promise.resolve();
    expect(ranB).toEqual(["t.b"]);
  });

  test("Escape and a click on the backdrop close it without running anything", () => {
    const ran = add("t.a", "Alpha");
    openCommandPalette();
    press("Escape");
    expect(commandPaletteOpen()).toBe(false);
    openCommandPalette();
    const backdrop = document.querySelector<HTMLElement>(".cmdp-backdrop")!;
    // A mouse down on the dialog itself keeps it open.
    document.querySelector(".cmdp")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(commandPaletteOpen()).toBe(true);
    backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(commandPaletteOpen()).toBe(false);
    expect(ran).toEqual([]);
  });

  test("the focus stays in the palette while it is open", () => {
    add("t.a", "Alpha");
    openCommandPalette();
    const other = document.getElementById("field")!;
    other.focus();
    expect(document.activeElement).toBe(input());
    // Keys on the backdrop do not reach the window.
    let reached = 0;
    const listener = () => (reached += 1);
    document.addEventListener("keydown", listener);
    document.querySelector(".cmdp")!.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    document.removeEventListener("keydown", listener);
    expect(reached).toBe(0);
  });

  test("opening it again puts the new text in its field", () => {
    add("t.a", "Alpha");
    add("t.b", "Beta");
    openCommandPalette();
    openCommandPalette("bet");
    expect(input().value).toBe("bet");
    expect(rows().length).toBe(1);
    expect(document.querySelectorAll(".cmdp").length).toBe(1);
  });

  test("menu commands from the shell sources are offered too", async () => {
    let ran = 0;
    disposers.push(registerShellCommands({ File: () => [{ label: "Print", run: () => void (ran += 1) }] }));
    openCommandPalette("print");
    press("Enter");
    await Promise.resolve();
    expect(ran).toBe(1);
  });
});

describe("quick picks", () => {
  test("resolves to the chosen value; the current one is first and badged", async () => {
    const picked = quickPick(
      "Choose a page",
      [
        { value: "p1", label: "Intro", category: "Page", icon: "lucide:moon" },
        { value: "p2", label: "Usage", hint: "how to", keywords: "guide", shortcut: "F2" },
        { value: "p3", label: "Zeta" },
      ],
      { first: "p3" },
    );
    expect(input().placeholder).toBe("Choose a page");
    expect(rows()[0]!.querySelector(".cmdp__badge")!.textContent).toBe("current");
    expect(document.querySelector(".cmdp__status")!.textContent).toBe("3 matches");
    // Loose matching: keywords count.
    typeQuery("guide");
    expect(rows().length).toBe(1);
    typeQuery("intr");
    expect(document.querySelector(".cmdp__status")!.textContent).toBe("1 match");
    press("Enter");
    expect(await picked).toBe("p1");
  });

  test("resolves to null when dismissed, or when another pick replaces it", async () => {
    const first = quickPick("One", [{ value: "a", label: "A" }], { placeholder: "Pick one" });
    expect(input().placeholder).toBe("Pick one");
    const second = quickPick("Two", [{ value: "b", label: "B" }]);
    expect(await first).toBeNull();
    press("Escape");
    expect(await second).toBeNull();
  });
});

describe("focus capture and restore", () => {
  test("a contenteditable selection is put back; CodeMirror keeps its own; a gone element is skipped", () => {
    document.body.innerHTML = '<div id="ed" contenteditable="true">some words here</div><div class="cm-editor"><div id="cm" contenteditable="true">code</div></div>';
    const ed = document.getElementById("ed")!;
    ed.focus();
    const range = document.createRange();
    range.setStart(ed.firstChild!, 5);
    range.setEnd(ed.firstChild!, 10);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const saved = captureFocus();
    expect(saved.range).not.toBeNull();
    window.getSelection()!.removeAllRanges();
    restoreFocus(saved);
    expect(window.getSelection()!.toString()).toBe("words");

    const cm = document.getElementById("cm")!;
    cm.focus();
    const inCm = captureFocus();
    window.getSelection()!.removeAllRanges();
    restoreFocus(inCm);
    expect(document.activeElement).toBe(cm);

    const gone = captureFocus();
    cm.remove();
    restoreFocus(gone);
    restoreFocus({ element: null, range: null, start: null, end: null });
  });

  test("an input whose type has no selection is focused all the same", () => {
    document.body.innerHTML = '<input id="n" type="number" value="3">';
    const field = document.getElementById("n") as HTMLInputElement;
    const original = HTMLInputElement.prototype.setSelectionRange;
    HTMLInputElement.prototype.setSelectionRange = () => {
      throw new Error("InvalidStateError");
    };
    try {
      restoreFocus({ element: field, range: null, start: 0, end: 1 });
      expect(document.activeElement).toBe(field);
      // With no selection remembered, nothing is set.
      restoreFocus({ element: field, range: null, start: null, end: null });
    } finally {
      HTMLInputElement.prototype.setSelectionRange = original;
    }
  });
});
