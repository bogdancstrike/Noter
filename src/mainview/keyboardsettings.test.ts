import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { keyboardSettings } from "./keyboardsettings";
import { binding, isRebound, rebind, resetBinding } from "./keymap";

/*
 * Settings › Keyboard on its own: the section is built into the page,
 * driven with clicks and key presses, and read back from the keymap.
 */

let showSheet: ReturnType<typeof mock>;
let root: HTMLElement;

function mount(): HTMLElement {
  showSheet = mock(() => {});
  root = keyboardSettings({ showSheet });
  document.body.replaceChildren(root);
  return root;
}

function row(id: string): HTMLElement {
  const el = root.querySelector<HTMLElement>(`.kbd-set__row[data-command="${id}"]`);
  if (!el) throw new Error(`no row ${id}`);
  return el;
}

function keyButton(id: string): HTMLButtonElement {
  return row(id).querySelector<HTMLButtonElement>("button.kbd-set__key")!;
}

function shown(id: string): string {
  return row(id).querySelector(".kbd-set__key kbd")?.textContent ?? "";
}

function message(id: string): string {
  return row(id).querySelector(".kbd-set__msg")?.textContent ?? "";
}

/** A key press as the window sees it while a key button records. */
function press(key: string, init: { ctrl?: boolean; alt?: boolean; shift?: boolean; code?: string } = {}): KeyboardEvent {
  const code = init.code ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^[0-9]$/.test(key) ? `Digit${key}` : key);
  const event = new KeyboardEvent("keydown", {
    key,
    code,
    ctrlKey: !!init.ctrl,
    altKey: !!init.alt,
    shiftKey: !!init.shift,
    bubbles: true,
    cancelable: true,
  });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  resetBinding();
  mount();
});

afterEach(() => {
  // A row still recording lets go of the window's keys.
  press("Escape");
  resetBinding();
  document.body.replaceChildren();
});

describe("the list", () => {
  test("every rebindable command has a key button; fixed ones are marked and cannot be pressed", () => {
    expect(root.querySelector("h2.set__title")?.textContent).toBe("Keyboard");
    expect(shown("note.save")).toBe("Ctrl S");
    expect(keyButton("note.save").getAttribute("aria-label")).toBe("Save: Ctrl S. Press to change");
    const undo = row("undo");
    expect(undo.querySelector("button.kbd-set__key")).toBeNull();
    expect(undo.querySelector(".kbd-set__key.is-fixed kbd")?.textContent).toBe("Ctrl Z");
    expect(undo.querySelector(".kbd-set__tag")?.textContent).toBe("fixed");
    // Groups carry their names.
    const groups = [...root.querySelectorAll("section.kbd-set__group")].map((el) => el.getAttribute("aria-label"));
    expect(groups).toContain("Anywhere");
    expect(groups).toContain("Notes");
  });

  test("the filter narrows by title, group or key, and says when nothing matches", () => {
    const filter = root.querySelector<HTMLInputElement>(".kbd-set__filter")!;
    filter.value = "save";
    filter.dispatchEvent(new Event("input"));
    const ids = [...root.querySelectorAll<HTMLElement>(".kbd-set__row")].map((el) => el.dataset.command);
    expect(ids).toContain("note.save");
    expect(ids).toContain("note.saveAs");
    expect(ids).not.toContain("palette");

    filter.value = "ctrl+shift+p";
    filter.dispatchEvent(new Event("input"));
    const chord = [...root.querySelectorAll<HTMLElement>(".kbd-set__row")].map((el) => el.dataset.command);
    expect(chord).toContain("palette");
    expect(chord).not.toContain("note.save");

    filter.value = "zzzz nothing";
    filter.dispatchEvent(new Event("input"));
    expect(root.querySelectorAll(".kbd-set__row").length).toBe(0);
    expect(root.querySelector(".kbd-set__list .set__note")?.textContent).toBe("No command matches.");
  });

  test("the filter keeps its words and the focus across a repaint", () => {
    const filter = root.querySelector<HTMLInputElement>(".kbd-set__filter")!;
    filter.focus();
    filter.value = "note";
    filter.dispatchEvent(new Event("input"));
    rebind("note.save", "Mod+Alt+S"); // the keymap changes: the section repaints itself
    const again = root.querySelector<HTMLInputElement>(".kbd-set__filter")!;
    expect(again).not.toBe(filter);
    expect(again.value).toBe("note");
    expect(document.activeElement).toBe(again);
    expect(shown("note.save")).toBe("Ctrl Alt S");
  });

  test("Show every shortcut opens the sheet", () => {
    const show = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Show every shortcut")!;
    show.click();
    expect(showSheet).toHaveBeenCalledTimes(1);
  });

  test("Reset all is off until a key is changed, then puts every key back", () => {
    const resetAll = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset all to the defaults")!;
    expect(resetAll().disabled).toBe(true);
    rebind("note.save", "Mod+Alt+S");
    expect(resetAll().disabled).toBe(false);
    resetAll().click();
    expect(binding("note.save")).toBe("Mod+S");
    expect(resetAll().disabled).toBe(true);
  });

  test("a changed key has its own Reset, back to the default", () => {
    rebind("graph", "Mod+Alt+G");
    const reset = row("graph").querySelector<HTMLButtonElement>("button.btn--tiny")!;
    expect(reset.textContent).toBe("Reset");
    expect(reset.getAttribute("aria-label")).toBe("Reset Graph view to Ctrl G");
    reset.click();
    expect(binding("graph")).toBe("Mod+G");
    expect(isRebound("graph")).toBe(false);
  });

  test("a section no longer on screen stops listening to the keymap", () => {
    const old = root;
    document.body.replaceChildren();
    rebind("note.save", "Mod+Alt+S");
    // Nothing repainted: the detached section still shows the old key.
    expect(old.querySelector('.kbd-set__row[data-command="note.save"] kbd')?.textContent).toBe("Ctrl S");
    rebind("note.save", "Mod+Alt+Q");
    expect(old.querySelector('.kbd-set__row[data-command="note.save"] kbd')?.textContent).toBe("Ctrl S");
  });
});

describe("recording a key", () => {
  test("pressing the key button records the next chord, and the row keeps the focus", () => {
    const button = keyButton("note.save");
    button.focus();
    button.click();
    expect(button.classList.contains("is-recording")).toBe(true);
    expect(button.textContent).toBe("Press keys…");
    expect(button.getAttribute("aria-label")).toBe("Press the new keys for Save. Escape gives up");
    // A modifier alone waits for the key.
    press("Control", { ctrl: true, code: "ControlLeft" });
    expect(button.classList.contains("is-recording")).toBe(true);
    const event = press("j", { ctrl: true, alt: true });
    expect(event.defaultPrevented).toBe(true);
    expect(binding("note.save")).toBe("Mod+Alt+J");
    expect(shown("note.save")).toBe("Ctrl Alt J");
    expect(document.activeElement).toBe(keyButton("note.save"));
  });

  test("Escape gives up and leaves the key as it was", () => {
    const button = keyButton("note.save");
    button.click();
    press("Escape");
    expect(binding("note.save")).toBe("Mod+S");
    expect(button.classList.contains("is-recording")).toBe(false);
    expect(button.querySelector("kbd")?.textContent).toBe("Ctrl S");
    expect(message("note.save")).toBe("Unchanged.");
    // The window's keys are its own again.
    expect(press("j", { ctrl: true, alt: true }).defaultPrevented).toBe(false);
  });

  test("Backspace leaves the command with no key", () => {
    keyButton("note.open").click();
    press("Backspace");
    expect(binding("note.open")).toBe("");
    expect(shown("note.open")).toBe("None");
  });

  test("leaving the button stops recording", () => {
    const button = keyButton("note.save");
    button.click();
    button.dispatchEvent(new Event("blur"));
    expect(button.classList.contains("is-recording")).toBe(false);
    expect(button.querySelector("kbd")?.textContent).toBe("Ctrl S");
    expect(press("j", { ctrl: true }).defaultPrevented).toBe(false);
  });

  test("a plain letter is refused: it would fire while typing", () => {
    keyButton("note.save").click();
    press("j");
    expect(message("note.save")).toBe("J would fire while typing. Add Ctrl or Alt, or use a function key.");
    expect(binding("note.save")).toBe("Mod+S");
    expect(keyButton("note.save").classList.contains("is-recording")).toBe(true);
  });

  test("a chord the desktop takes is refused", () => {
    keyButton("note.save").click();
    press("t", { ctrl: true, alt: true });
    expect(message("note.save")).toBe("The desktop takes Ctrl Alt T before Noter sees it. Choose another.");
    expect(binding("note.save")).toBe("Mod+S");
  });

  test("a chord a fixed command owns is refused with its name", () => {
    keyButton("note.save").click();
    press("z", { ctrl: true });
    expect(message("note.save")).toBe("Ctrl Z is “Undo”, which can't change. Choose another.");
    expect(binding("note.save")).toBe("Mod+S");
  });

  test("a chord another command has is offered: take it from that one", () => {
    keyButton("note.save").click();
    press("o", { ctrl: true });
    expect(message("note.save")).toContain("Ctrl O is already “Open a note”.");
    const take = [...row("note.save").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith("Use it here"))!;
    expect(take.textContent).toBe("Use it here (“Open a note” loses it)");
    expect(document.activeElement).toBe(take);
    take.click();
    expect(binding("note.save")).toBe("Mod+O");
    expect(binding("note.open")).toBe("");
  });

  test("… or cancel and leave both as they are", () => {
    keyButton("note.save").click();
    press("o", { ctrl: true });
    const cancel = [...row("note.save").querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Cancel")!;
    cancel.click();
    expect(message("note.save")).toBe("Unchanged.");
    expect(binding("note.save")).toBe("Mod+S");
    expect(binding("note.open")).toBe("Mod+O");
  });
});
