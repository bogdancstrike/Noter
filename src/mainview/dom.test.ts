import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { clear, closeMenu, field, h, inlineRename, isSecondClick, menu, menuAt, menuIsOpen, modal, panel, select, toast, type MenuEntry } from "./dom";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function press(target: EventTarget, name: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function pop(): HTMLElement {
  const all = [...document.querySelectorAll<HTMLElement>(".pop:not(.pop--sub)")];
  return all[all.length - 1]!;
}

function sub(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".pop--sub");
}

function items(root: HTMLElement = pop()): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[role^=menuitem]")];
}

function activeLabel(root: HTMLElement = pop()): string | undefined {
  return root.querySelector(".is-active .pop__label")?.textContent ?? undefined;
}

/** Overrides a getter on a prototype for the length of a test. */
const restores: (() => void)[] = [];
function stubGetter(proto: object, name: string, get: (this: HTMLElement) => unknown): void {
  const before = Object.getOwnPropertyDescriptor(proto, name);
  Object.defineProperty(proto, name, { configurable: true, get });
  restores.push(() => {
    if (before) Object.defineProperty(proto, name, before);
    else delete (proto as Record<string, unknown>)[name];
  });
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} } as DOMRect;
}

beforeEach(() => {
  document.body.innerHTML = '<div id="titlebar"></div><div id="toasts"></div><div id="modal-root"></div>';
});

afterEach(() => {
  closeMenu();
  while (restores.length) restores.pop()!();
});

/* ------------------------------------------------------------------ *
 * h() and the small helpers
 * ------------------------------------------------------------------ */

describe("h", () => {
  test("tag, id and classes from the spec, props of every kind, nested children", () => {
    let clicks = 0;
    const el = h(
      "section#main.card.wide",
      {
        class: "extra",
        title: "Tip",
        hidden: true,
        skipped: false,
        nothing: null,
        undef: undefined,
        dataset: { kind: "note" },
        style: { color: "red", "--gap": "4px" },
        onClick: () => (clicks += 1),
      },
      "text",
      7,
      null,
      false,
      undefined,
      [h("b", { text: "bold" }), ["deep"]],
    );
    expect(el.tagName).toBe("SECTION");
    expect(el.id).toBe("main");
    expect(el.className).toBe("card wide extra");
    expect(el.getAttribute("title")).toBe("Tip");
    expect(el.hasAttribute("hidden")).toBe(true);
    expect(el.hasAttribute("skipped")).toBe(false);
    expect(el.dataset.kind).toBe("note");
    expect(el.style.color).toBe("red");
    expect(el.style.getPropertyValue("--gap")).toBe("4px");
    expect(el.textContent).toBe("text7bolddeep");
    el.click();
    expect(clicks).toBe(1);
  });

  test("an empty spec makes a div; html and a style string are set as given", () => {
    const el = h("", { html: "<i>x</i>", style: "color: blue" });
    expect(el.tagName).toBe("DIV");
    expect(el.innerHTML).toBe("<i>x</i>");
    expect(el.getAttribute("style")).toContain("blue");
    expect(h(".only").tagName).toBe("DIV");
    expect(h("#x").id).toBe("x");
  });

  test("clear empties an element and hands it back", () => {
    const el = h("div", {}, "a", h("span"));
    expect(clear(el)).toBe(el);
    expect(el.childNodes.length).toBe(0);
  });
});

describe("panels and form helpers", () => {
  test("a panel remembers being shut for the session", () => {
    const first = panel("p1", "Details", h("p", { text: "body" }), null) as HTMLDetailsElement;
    expect(first.open).toBe(true);
    expect(first.querySelector("summary")!.textContent).toBe("Details");
    expect(first.querySelector("p")!.textContent).toBe("body");
    first.open = false;
    first.dispatchEvent(new Event("toggle"));
    expect((panel("p1", "Details") as HTMLDetailsElement).open).toBe(false);
    first.open = true;
    first.dispatchEvent(new Event("toggle"));
    expect((panel("p1", "Details") as HTMLDetailsElement).open).toBe(true);
  });

  test("field labels a control; select commits the chosen value", () => {
    const committed: string[] = [];
    const sel = select(
      [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
      ],
      "b",
      (value) => committed.push(value),
    );
    expect(sel.value).toBe("b");
    expect([...sel.options].map((o) => o.textContent)).toEqual(["Alpha", "Beta"]);
    sel.value = "a";
    sel.dispatchEvent(new Event("change"));
    expect(committed).toEqual(["a"]);
    const wrap = field("Kind", sel);
    expect(wrap.querySelector("label")!.textContent).toBe("Kind");
    expect(wrap.contains(sel)).toBe(true);
    expect(select([{ value: "", label: "None" }], null, () => {}).value).toBe("");
  });

  test("isSecondClick counts two clicks on the same thing within the window", () => {
    expect(isSecondClick("row-1")).toBe(false);
    expect(isSecondClick("row-1")).toBe(true);
    // The pair is spent: a third click starts over.
    expect(isSecondClick("row-1")).toBe(false);
    expect(isSecondClick("row-2")).toBe(false);
    expect(isSecondClick("row-2", -1)).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Menus
 * ------------------------------------------------------------------ */

describe("menu from a button", () => {
  function button(text = "Open"): HTMLButtonElement {
    const el = h("button", { text, id: `btn-${text}` }) as HTMLButtonElement;
    document.body.appendChild(el);
    return el;
  }

  test("builds ARIA entries with icons, hints, keys, checks and separators only between groups", () => {
    const anchor = button();
    anchor.focus();
    menu(anchor, [
      { separator: true },
      { label: "New", icon: "<svg></svg>", shortcut: "Mod+N", hint: "A blank note", className: "x-new", run: () => {} },
      { separator: true },
      { separator: true },
      { group: "Theme" },
      { label: "Light", checked: true, run: () => {} },
      { label: "Dark", checked: false, run: () => {} },
      { separator: true },
      { label: "Off", disabled: true },
      { separator: true },
    ]);
    const root = pop();
    expect(root.getAttribute("role")).toBe("menu");
    expect(menuIsOpen()).toBe(true);
    expect(anchor.getAttribute("aria-haspopup")).toBe("menu");
    expect(anchor.getAttribute("aria-expanded")).toBe("true");
    const entries = items(root);
    expect(entries.map((el) => el.getAttribute("role"))).toEqual(["menuitem", "menuitemradio", "menuitemradio", "menuitem"]);
    expect(entries[0]!.classList.contains("x-new")).toBe(true);
    expect(entries[0]!.querySelector(".pop__icon")!.innerHTML).toBe("<svg></svg>");
    expect(entries[0]!.querySelector(".pop__hint")!.textContent).toBe("A blank note");
    expect(entries[0]!.querySelector("kbd")!.textContent).toBe("Ctrl N");
    expect(entries[1]!.getAttribute("aria-checked")).toBe("true");
    expect(entries[1]!.querySelector(".pop__check")!.textContent).toBe("✓");
    expect(entries[2]!.querySelector(".pop__check")!.textContent).toBe("");
    expect(entries[3]!.getAttribute("aria-disabled")).toBe("true");
    // One rule after the heading's group, none leading or trailing, never doubled.
    expect(root.querySelectorAll("hr").length).toBe(1);
    expect(root.querySelector(".pop__group")!.textContent).toBe("Theme");
    // It takes the focus, on its first entry.
    expect(document.activeElement).toBe(entries[0]!);
    expect(entries[0]!.getAttribute("tabindex")).toBe("0");
    // The context menu inside a menu is the menu's own.
    const ctx = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    root.dispatchEvent(ctx);
    expect(ctx.defaultPrevented).toBe(true);
  });

  test("entries without an icon keep an empty icon's room when others have one, so labels line up", () => {
    menu(button("Mixed"), [
      { label: "Paste", icon: "<svg></svg>", run: () => {} },
      { label: "Paste as plain text", run: () => {} },
    ]);
    const [withIcon, without] = items(pop());
    expect(withIcon!.querySelector(".pop__icon--blank")).toBeNull();
    const blank = without!.querySelector(".pop__icon.pop__icon--blank")!;
    expect(blank.getAttribute("aria-hidden")).toBe("true");
    expect(blank.innerHTML).toBe("");
    closeMenu();
    // A menu with no icons at all reserves nothing.
    menu(button("Plain"), [{ label: "A", run: () => {} }, { label: "B", run: () => {} }]);
    expect(pop().querySelector(".pop__icon")).toBeNull();
  });

  test("the same button again closes it; closing resets the anchor", () => {
    const anchor = button();
    menu(anchor, [{ label: "A", run: () => {} }]);
    expect(anchor.dataset.menuOpen).toBe("true");
    menu(anchor, [{ label: "A", run: () => {} }]);
    expect(menuIsOpen()).toBe(false);
    expect(anchor.dataset.menuOpen).toBe("false");
    expect(anchor.getAttribute("aria-expanded")).toBe("false");
  });

  test("arrows, Home, End move between enabled entries, wrapping; Enter runs and gives the focus back", () => {
    const anchor = button();
    anchor.focus();
    const ran: string[] = [];
    menu(anchor, [
      { label: "One", run: () => ran.push("one") },
      { label: "Two", disabled: true },
      { label: "Three", run: () => ran.push("three") },
      { label: "Four", run: () => ran.push("four") },
    ]);
    expect(activeLabel()).toBe("One");
    press(document.activeElement!, "ArrowDown");
    expect(activeLabel()).toBe("Three");
    press(document.activeElement!, "End");
    expect(activeLabel()).toBe("Four");
    press(document.activeElement!, "ArrowDown");
    expect(activeLabel()).toBe("One");
    press(document.activeElement!, "ArrowUp");
    expect(activeLabel()).toBe("Four");
    press(document.activeElement!, "Home");
    expect(activeLabel()).toBe("One");
    press(document.activeElement!, "ArrowDown");
    const enter = press(document.activeElement!, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(ran).toEqual(["three"]);
    expect(menuIsOpen()).toBe(false);
    expect(document.activeElement).toBe(anchor);
  });

  test("Space presses an entry when the entries have the focus", () => {
    const anchor = button();
    anchor.focus();
    const ran: string[] = [];
    menu(anchor, [{ label: "One", run: () => ran.push("one") }]);
    press(document.activeElement!, " ");
    expect(ran).toEqual(["one"]);
  });

  test("Escape dismisses, calls onDismiss and gives the focus back", () => {
    const anchor = button();
    anchor.focus();
    let dismissed = 0;
    menu(anchor, [{ label: "One", run: () => {} }], { onDismiss: () => (dismissed += 1) });
    expect(document.activeElement).not.toBe(anchor);
    press(document.activeElement!, "Escape");
    expect(dismissed).toBe(1);
    expect(menuIsOpen()).toBe(false);
    expect(document.activeElement).toBe(anchor);
  });

  test("Tab leaves the menu without being spent; other keys pass through", () => {
    const anchor = button();
    anchor.focus();
    menu(anchor, [{ label: "One", run: () => {} }]);
    const other = press(document.activeElement!, "q");
    expect(other.defaultPrevented).toBe(false);
    expect(menuIsOpen()).toBe(true);
    // ← and → without a submenu or a neighbour menu are not the menu's.
    expect(press(document.activeElement!, "ArrowLeft").defaultPrevented).toBe(false);
    expect(press(document.activeElement!, "ArrowRight").defaultPrevented).toBe(false);
    const tab = press(document.activeElement!, "Tab");
    expect(tab.defaultPrevented).toBe(false);
    expect(menuIsOpen()).toBe(false);
    expect(document.activeElement).toBe(anchor);
  });

  test("← and → move across the menu bar through onArrowAcross", () => {
    const anchor = button();
    const steps: number[] = [];
    menu(anchor, [{ label: "One", run: () => {} }], { onArrowAcross: (step) => steps.push(step) });
    press(document.body, "ArrowRight");
    press(document.body, "ArrowLeft");
    expect(steps).toEqual([1, -1]);
  });

  test("a click on an entry runs it; a mouse down on it keeps the focus", () => {
    const anchor = button();
    const ran: string[] = [];
    menu(anchor, [{ label: "One", run: () => ran.push("one") }, { label: "Two" }]);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    items()[0]!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(menuIsOpen()).toBe(true);
    items()[0]!.click();
    expect(ran).toEqual(["one"]);
    // An entry without run just closes.
    menu(anchor, [{ label: "Two" }]);
    items()[0]!.click();
    expect(menuIsOpen()).toBe(false);
  });

  test("a mouse down outside dismisses the menu", () => {
    const anchor = button();
    let dismissed = 0;
    menu(anchor, [{ label: "One", run: () => {} }], { onDismiss: () => (dismissed += 1) });
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(menuIsOpen()).toBe(false);
    expect(dismissed).toBe(1);
    // With no menu open, a mouse down is nothing.
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(dismissed).toBe(1);
  });

  test("↓ on a menu button opens its menu; not on other buttons, nor with a modifier", () => {
    let clicks = 0;
    const anchor = h("button", { "aria-haspopup": "menu", onClick: () => (clicks += 1) });
    const plain = h("button", { onClick: () => (clicks += 100) });
    const inside = h("div.pop", {}, h("button", { "aria-haspopup": "menu", onClick: () => (clicks += 1000) }));
    document.body.append(anchor, plain, inside);
    expect(press(anchor, "ArrowDown").defaultPrevented).toBe(true);
    expect(clicks).toBe(1);
    press(anchor, "ArrowDown", { ctrlKey: true });
    press(plain, "ArrowDown");
    press(inside.firstElementChild!, "ArrowDown");
    press(document.body, "ArrowDown");
    press(anchor, "ArrowUp");
    expect(clicks).toBe(1);
  });

  test("opens above the anchor when there is more room there", () => {
    const anchor = button();
    stubGetter(HTMLElement.prototype, "offsetHeight", function () {
      return this.classList.contains("pop") ? 300 : 0;
    });
    anchor.getBoundingClientRect = () => rect(100, 700, 80, 24);
    menu(anchor, [{ label: "One", run: () => {} }]);
    const root = pop();
    expect(root.style.top).toBe("auto");
    expect(root.style.bottom).not.toBe("");
  });

  test("a menu opened from a text field leaves it the focus and announces the active entry", () => {
    const input = h("input", { type: "text" }) as HTMLInputElement;
    const anchor = button("Format");
    document.body.appendChild(input);
    input.focus();
    const ran: string[] = [];
    menu(anchor, [
      { label: "Bold", run: () => ran.push("bold") },
      { label: "Italic", run: () => ran.push("italic") },
    ]);
    expect(document.activeElement).toBe(input);
    press(input, "ArrowDown");
    const root = pop();
    expect(root.getAttribute("aria-activedescendant")).toBe(items(root)[1]!.id);
    expect(document.querySelector("[aria-live=polite]")!.textContent).toBe("Italic");
    // Space is a space in the field.
    expect(press(input, " ").defaultPrevented).toBe(false);
    // Escape from a text field opener leaves the focus where it is.
    press(input, "Escape");
    expect(document.activeElement).toBe(input);
  });

  test("the focus goes back to a repainted opener's stand-in, by id or by data-key", () => {
    // By id.
    const first = button("Repaint");
    first.focus();
    menu(first, [{ label: "One", run: () => {} }]);
    first.remove();
    const standIn = h("button", { id: "btn-Repaint" });
    document.body.appendChild(standIn);
    press(document.activeElement ?? document.body, "Escape");
    expect(document.activeElement).toBe(standIn);

    // By data-key (a tree row).
    const row = h("div", { tabindex: "0", dataset: { key: "page:1" } });
    document.body.appendChild(row);
    row.focus();
    menu(row, [{ label: "Rename", run: () => {} }]);
    row.remove();
    const row2 = h("div", { tabindex: "0", dataset: { key: "page:1" } });
    document.body.appendChild(row2);
    items()[0]!.click();
    expect(document.activeElement).toBe(row2);
  });

  test("an entry that opens a dialog keeps that dialog's focus", () => {
    const anchor = button();
    anchor.focus();
    const other = h("input");
    document.body.appendChild(other);
    menu(anchor, [{ label: "Dialog", run: () => other.focus() }]);
    // Something took the focus before the menu gave it back.
    const elsewhere = h("button", { text: "x" });
    document.body.appendChild(elsewhere);
    elsewhere.focus();
    press(elsewhere, "Enter");
    expect(document.activeElement).toBe(other);
  });
});

describe("submenus", () => {
  function open(entries: MenuEntry[]): HTMLButtonElement {
    const anchor = h("button", { text: "Menu" }) as HTMLButtonElement;
    document.body.appendChild(anchor);
    anchor.focus();
    menu(anchor, entries);
    return anchor;
  }

  test("→ opens a submenu on its first entry, ← and Escape come back to the parent", () => {
    const ran: string[] = [];
    open([
      { label: "Export", submenu: () => [{ group: "As" }, { label: "PDF", run: () => ran.push("pdf") }, { label: "HTML", run: () => ran.push("html") }] },
      { label: "Close", run: () => ran.push("close") },
    ]);
    const parentEntry = items()[0]!;
    expect(parentEntry.getAttribute("aria-haspopup")).toBe("menu");
    expect(parentEntry.querySelector(".pop__more")).not.toBeNull();
    press(document.activeElement!, "ArrowRight");
    const child = sub()!;
    expect(child).not.toBeNull();
    expect(parentEntry.getAttribute("aria-expanded")).toBe("true");
    expect(activeLabel(child)).toBe("PDF");
    expect(document.activeElement).toBe(items(child)[0]!);
    press(document.activeElement!, "ArrowDown");
    expect(activeLabel(child)).toBe("HTML");
    press(document.activeElement!, "ArrowLeft");
    expect(sub()).toBeNull();
    expect(parentEntry.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(parentEntry);
    // Enter opens it too; Escape steps back one level only.
    press(document.activeElement!, "Enter");
    expect(sub()).not.toBeNull();
    press(document.activeElement!, "Escape");
    expect(sub()).toBeNull();
    expect(menuIsOpen()).toBe(true);
    // Running a submenu entry closes everything.
    press(document.activeElement!, "ArrowRight");
    press(document.activeElement!, "Enter");
    expect(ran).toEqual(["pdf"]);
    expect(menuIsOpen()).toBe(false);
  });

  test("a menu opening under a pointer that has not moved ignores it until the pointer moves", () => {
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 40, clientY: 50 }));
    open([
      { label: "Plain", run: () => {} },
      { label: "More", submenu: () => [{ label: "A", run: () => {} }] },
    ]);
    const [, more] = items();
    // The entries landed under the resting pointer: nothing changes.
    more!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 40, clientY: 50 }));
    expect(sub()).toBeNull();
    expect(activeLabel()).toBe("Plain");
    // A real move: the hover works again.
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 41, clientY: 50 }));
    more!.dispatchEvent(new MouseEvent("mouseenter", { clientX: 41, clientY: 50 }));
    expect(sub()).not.toBeNull();
    expect(activeLabel()).toBe("More");
    closeMenu();
  });

  test("hovering opens and closes submenus; a click on the parent entry focuses into it", () => {
    open([
      { label: "More", submenu: () => [{ label: "A", run: () => {} }] },
      { label: "Plain", run: () => {} },
    ]);
    const [more, plain] = items();
    more!.dispatchEvent(new MouseEvent("mouseenter"));
    const child = sub()!;
    expect(child).not.toBeNull();
    // Hovering it again keeps the same submenu.
    more!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(sub()).toBe(child);
    // A click on the entry whose submenu is open moves into it.
    more!.click();
    expect(sub()).toBe(child);
    expect(document.activeElement).toBe(items(child)[0]!);
    // A mouse down inside the submenu does not dismiss.
    items(child)[0]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(menuIsOpen()).toBe(true);
    plain!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(sub()).toBeNull();
    expect(activeLabel()).toBe("Plain");
    // Click on a closed submenu entry opens it.
    more!.click();
    expect(sub()).not.toBeNull();
  });

  test("a submenu that throws or holds nothing does not open", () => {
    open([
      { label: "Broken", submenu: () => { throw new Error("no"); } },
      { label: "Empty", submenu: () => [{ separator: true }, { group: "None" }] },
    ]);
    press(document.activeElement!, "ArrowRight");
    expect(sub()).toBeNull();
    press(document.activeElement!, "ArrowDown");
    press(document.activeElement!, "ArrowRight");
    expect(sub()).toBeNull();
  });

  test("a submenu opens on the left when there is no room on the right", () => {
    stubGetter(HTMLElement.prototype, "offsetWidth", function () {
      return this.classList.contains("pop--sub") ? 200 : 0;
    });
    stubGetter(HTMLElement.prototype, "offsetHeight", function () {
      return this.classList.contains("pop--sub") ? 100 : 0;
    });
    open([{ label: "Export", submenu: () => [{ label: "PDF", run: () => {} }] }]);
    pop().getBoundingClientRect = () => rect(window.innerWidth - 150, 100, 140, 200);
    items()[0]!.dispatchEvent(new MouseEvent("mouseenter"));
    const child = sub()!;
    expect(parseFloat(child.style.left)).toBeLessThan(window.innerWidth - 150);
    closeMenu();
    // And on the right when there is.
    open([{ label: "Export", submenu: () => [{ label: "PDF", run: () => {} }] }]);
    pop().getBoundingClientRect = () => rect(10, 100, 140, 200);
    items()[0]!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(sub()!.style.left).toBe("148px");
  });
});

describe("filtering menus and previews", () => {
  test("Escape gives the focus back to the text field that opened it (the \"/\" picker), the caret where it was", () => {
    const field = h("div", { contenteditable: "true", text: "abcdef" });
    document.body.appendChild(field);
    field.focus();
    const range = document.createRange();
    range.setStart(field.firstChild!, 3);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    menu(field, [{ label: "Paragraph", run: () => {} }], { filter: true });
    const input = pop().querySelector<HTMLInputElement>(".pop__filter")!;
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menuIsOpen()).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(window.getSelection()!.anchorOffset).toBe(3);
    field.remove();
  });

  test("typing narrows the entries by label, keywords and hint; the best label start is active", () => {
    const anchor = h("button", { text: "/" });
    document.body.appendChild(anchor);
    const ran: string[] = [];
    menu(
      anchor,
      [
        { group: "Text" },
        { label: "Paragraph", run: () => ran.push("p") },
        { separator: true },
        { label: "Stable list", keywords: "grid", run: () => ran.push("dt") },
        { label: "Table", run: () => ran.push("table") },
        { label: "Quote", hint: "a cited passage", run: () => ran.push("quote") },
      ],
      { filter: true, placeholder: "Insert…" },
    );
    const root = pop();
    const input = root.querySelector<HTMLInputElement>(".pop__filter")!;
    expect(input.placeholder).toBe("Insert…");
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-activedescendant")).toBe(items(root)[0]!.id);
    input.value = "tab";
    input.dispatchEvent(new Event("input"));
    expect(items(root).filter((el) => !el.hidden).map((el) => el.textContent)).toEqual(["Stable list", "Table"]);
    expect(activeLabel(root)).toBe("Table");
    expect(root.querySelector<HTMLElement>("hr")!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>(".pop__group")!.hidden).toBe(true);
    // Home and End are the field's; Space is a space.
    expect(press(input, "Home").defaultPrevented).toBe(false);
    expect(press(input, "End").defaultPrevented).toBe(false);
    expect(press(input, " ").defaultPrevented).toBe(false);
    input.value = "grid";
    input.dispatchEvent(new Event("input"));
    expect(activeLabel(root)).toBe("Stable list");
    input.value = "cited";
    input.dispatchEvent(new Event("input"));
    expect(activeLabel(root)).toBe("Quote");
    input.value = "zzz";
    input.dispatchEvent(new Event("input"));
    expect(root.querySelector(".pop__empty")!.textContent).toBe("Nothing matches");
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    // Enter on nothing does nothing.
    press(input, "Enter");
    expect(ran).toEqual([]);
    input.value = "";
    input.dispatchEvent(new Event("input"));
    expect(root.querySelector(".pop__empty")).toBeNull();
    input.value = "quo";
    input.dispatchEvent(new Event("input"));
    press(input, "Enter");
    expect(ran).toEqual(["quote"]);
  });

  test("a filter picks an entry that has the word as typed before one that only matches it loosely", () => {
    const anchor = h("button");
    document.body.appendChild(anchor);
    const ran: string[] = [];
    menu(
      anchor,
      [
        { label: "To-do", hint: "Tick boxes you can check off", run: () => ran.push("todo") },
        { label: "Drawing", keywords: "canvas excalidraw sketch", run: () => ran.push("drawing") },
      ],
      { filter: true },
    );
    const root = pop();
    const input = root.querySelector<HTMLInputElement>(".pop__filter")!;
    input.value = "canvas";
    input.dispatchEvent(new Event("input"));
    // "can" in To-do's hint still lets it show, but Drawing has "canvas" itself.
    expect(items(root).filter((el) => !el.hidden).length).toBe(2);
    expect(activeLabel(root)).toBe("Drawing");
    press(input, "Enter");
    expect(ran).toEqual(["drawing"]);
  });

  test("a filter field uses its default placeholder", () => {
    const anchor = h("button");
    document.body.appendChild(anchor);
    menu(anchor, [{ label: "A", run: () => {} }], { filter: true });
    expect(pop().querySelector<HTMLInputElement>(".pop__filter")!.placeholder).toBe("Type to filter…");
  });

  test("an entry's preview shows beside the menu while it is active, and a broken one is skipped", () => {
    const anchor = h("button");
    document.body.appendChild(anchor);
    anchor.focus();
    menu(anchor, [
      { label: "Card", preview: () => h("div.card-preview", { text: "A card" }) },
      { label: "Broken", preview: () => { throw new Error("x"); } },
      { label: "Plain" },
    ]);
    const panelEl = document.querySelector<HTMLElement>(".pop-preview")!;
    expect(panelEl.getAttribute("aria-label")).toBe("Preview: Card");
    expect(panelEl.textContent).toBe("A card");
    press(document.activeElement!, "ArrowDown");
    expect(document.querySelector(".pop-preview")).toBeNull();
    press(document.activeElement!, "ArrowUp");
    expect(document.querySelector(".pop-preview")).not.toBeNull();
    closeMenu();
    expect(document.querySelector(".pop-preview")).toBeNull();
  });

  test("a preview goes to the left of the menu when the right has no room", () => {
    stubGetter(HTMLElement.prototype, "offsetWidth", function () {
      return this.classList.contains("pop-preview") ? 300 : 0;
    });
    const anchor = h("button");
    document.body.appendChild(anchor);
    anchor.focus();
    const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const before = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLElement) {
      return this.classList.contains("pop") ? rect(window.innerWidth - 200, 50, 190, 300) : before.call(this);
    };
    restores.push(() => (proto.getBoundingClientRect = before));
    menu(anchor, [{ label: "Card", preview: () => h("div", { text: "x" }) }]);
    const panelEl = document.querySelector<HTMLElement>(".pop-preview")!;
    expect(parseFloat(panelEl.style.left)).toBe(window.innerWidth - 200 - 300 - 8);
  });
});

describe("menuAt", () => {
  test("opens at the point, flips when there is no room, and is skipped with no entries", () => {
    menuAt(10, 10, [{ separator: true }, { group: "Nothing" }]);
    expect(menuIsOpen()).toBe(false);
    menuAt(20, 30, [{ label: "Copy", run: () => {} }]);
    expect(pop().style.left).toBe("20px");
    expect(pop().style.top).toBe("30px");
    stubGetter(HTMLElement.prototype, "offsetWidth", function () {
      return this.classList.contains("pop") ? 100 : 0;
    });
    stubGetter(HTMLElement.prototype, "offsetHeight", function () {
      return this.classList.contains("pop") ? 100 : 0;
    });
    menuAt(window.innerWidth - 10, window.innerHeight - 10, [{ label: "Copy", run: () => {} }]);
    expect(pop().style.left).toBe(`${window.innerWidth - 110}px`);
    expect(pop().style.top).toBe(`${window.innerHeight - 110}px`);
  });

  test("a filtering menu at the point focuses its field", () => {
    menuAt(5, 5, [{ label: "Alpha", run: () => {} }], { filter: true });
    expect(document.activeElement).toBe(pop().querySelector(".pop__filter"));
  });

  test("with nothing focused, Escape just closes", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    menuAt(5, 5, [{ label: "Alpha", run: () => {} }]);
    press(document.body, "Escape");
    expect(menuIsOpen()).toBe(false);
  });

  test("a menu of disabled entries has nothing active", () => {
    menuAt(5, 5, [{ label: "Off", disabled: true }]);
    expect(pop().querySelector(".is-active")).toBeNull();
    press(document.body, "Enter");
    expect(menuIsOpen()).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Feedback: toasts, dialogs, inline rename
 * ------------------------------------------------------------------ */

describe("toast", () => {
  test("adds a toast of the right kind, and does nothing without a host", () => {
    toast("Saved", "ok");
    toast("Oops", "error");
    toast("Note");
    const all = [...document.querySelectorAll<HTMLElement>("#toasts .toast")];
    expect(all.map((el) => el.textContent)).toEqual(["Saved", "Oops", "Note"]);
    expect(all[0]!.classList.contains("toast--ok")).toBe(true);
    expect(all[1]!.classList.contains("toast--error")).toBe(true);
    expect(all[2]!.className).toBe("toast");
  });

  test("toasts go away on their own, errors later than the rest", () => {
    jest.useFakeTimers();
    try {
      toast("Quick");
      toast("Slow", "error");
      jest.advanceTimersByTime(4000);
      expect([...document.querySelectorAll("#toasts .toast")].map((el) => el.textContent)).toEqual(["Slow"]);
      jest.advanceTimersByTime(4000);
      expect(document.querySelectorAll("#toasts .toast").length).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  test("the same message again restarts the toast showing it instead of stacking a copy", () => {
    jest.useFakeTimers();
    try {
      toast("New note");
      jest.advanceTimersByTime(3000);
      toast("New note");
      toast("New note");
      toast("New note", "error"); // another kind is another toast
      const texts = () => [...document.querySelectorAll("#toasts .toast")].map((el) => el.className);
      expect(texts()).toEqual(["toast", "toast toast--error"]);
      // Restarted: still there past the first one's time…
      jest.advanceTimersByTime(3000);
      expect(texts()).toEqual(["toast", "toast toast--error"]);
      // …and gone a full time after the last.
      jest.advanceTimersByTime(700);
      expect(texts()).toEqual(["toast toast--error"]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("no host, no toast", () => {
    document.getElementById("toasts")!.remove();
    toast("Lost");
    expect(document.body.textContent).not.toContain("Lost");
  });
});

describe("modal", () => {
  async function frame(): Promise<void> {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  }

  test("a titled dialog takes the focus, keeps Tab inside, and gives the focus back on close", async () => {
    const before = h("button", { text: "before" });
    document.body.appendChild(before);
    before.focus();
    let closeIt: () => void = () => {};
    modal("Rename", (close) => {
      closeIt = close;
      return [h("input.name"), h("div.modal__foot", {}, h("button.cancel", { text: "Cancel" }), h("button.btn--primary", { text: "OK" }))];
    }, undefined, { className: "modal--wide" });
    const dialog = document.querySelector<HTMLElement>("#modal-root .modal")!;
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.classList.contains("modal--wide")).toBe(true);
    const head = dialog.querySelector(".modal__head")!;
    expect(dialog.getAttribute("aria-labelledby")).toBe(head.id);
    expect(head.textContent).toBe("Rename");
    await frame();
    const input = dialog.querySelector<HTMLInputElement>("input.name")!;
    expect(document.activeElement).toBe(input);

    // Tab wraps around (happy-dom has no layout: every control counts as shown).
    stubGetter(HTMLElement.prototype, "offsetParent", function () {
      return document.body;
    });
    const ok = dialog.querySelector<HTMLElement>(".btn--primary")!;
    ok.focus();
    expect(press(ok, "Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(press(input, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(ok);
    // In the middle, Tab is the browser's.
    const cancel = dialog.querySelector<HTMLElement>(".cancel")!;
    cancel.focus();
    expect(press(cancel, "Tab").defaultPrevented).toBe(false);
    closeIt();
    closeIt();
    expect(document.querySelector("#modal-root")!.childElementCount).toBe(0);
    expect(document.activeElement).toBe(before);
  });

  test("Tab does nothing in a dialog with nothing shown to focus", () => {
    modal("Empty", () => [h("p", { text: "nothing" })]);
    expect(press(document.body, "Tab").defaultPrevented).toBe(false);
    press(document.body, "Escape");
  });

  test("Escape and the backdrop dismiss; only the top dialog answers; a menu takes Escape first", async () => {
    const dismissed: string[] = [];
    modal("Under", () => [h("button", { text: "u" })], () => dismissed.push("under"));
    modal("Over", () => [h("button", { text: "o" })], () => dismissed.push("over"));
    press(document.body, "Escape");
    expect(dismissed).toEqual(["over"]);
    // A menu open over the dialog takes Escape.
    const anchor = h("button");
    document.body.appendChild(anchor);
    menu(anchor, [{ label: "A", run: () => {} }]);
    press(document.body, "Escape");
    expect(dismissed).toEqual(["over"]);
    // The backdrop: a click on the dialog itself does nothing, on the backdrop dismisses.
    const backdrop = document.querySelector<HTMLElement>("#modal-root .backdrop")!;
    backdrop.querySelector<HTMLElement>(".modal")!.click();
    expect(dismissed).toEqual(["over"]);
    backdrop.click();
    expect(dismissed).toEqual(["over", "under"]);
    await frame();
  });

  test("a dialog whose build gave the focus away keeps it there; a closed dialog takes none", async () => {
    modal("Focus", () => {
      const field = h("textarea.mine");
      setTimeout(() => {});
      queueMicrotask(() => field.focus());
      return [h("input.first"), field];
    });
    await Promise.resolve();
    await frame();
    expect((document.activeElement as HTMLElement).className).toBe("mine");
    press(document.body, "Escape");
    let close: () => void = () => {};
    modal("Gone", (c) => ((close = c), [h("input.gone")]));
    close();
    await frame();
    expect(document.querySelector(".gone")).toBeNull();
  });
});

describe("inlineRename", () => {
  function setup(): { row: HTMLElement; label: HTMLElement } {
    const label = h("span.label", { text: "Old" });
    const row = h("div.row", { draggable: "true", tabindex: "0" }, label);
    document.body.appendChild(row);
    return { row, label };
  }

  test("Enter keeps a new name; the label comes back and the row is draggable again", () => {
    const { row, label } = setup();
    const names: string[] = [];
    inlineRename(label, "Old", (name) => names.push(name));
    const input = row.querySelector<HTMLInputElement>("input.inline-rename")!;
    expect(document.activeElement).toBe(input);
    expect(row.draggable).toBe(false);
    // Clicks stay in the box.
    let reached = 0;
    row.addEventListener("click", () => (reached += 1));
    input.click();
    expect(reached).toBe(0);
    // Other keys stay in the box too.
    let keys = 0;
    row.addEventListener("keydown", () => (keys += 1));
    press(input, "a");
    expect(keys).toBe(0);
    input.value = "  New  ";
    expect(press(input, "Enter").defaultPrevented).toBe(true);
    expect(names).toEqual(["New"]);
    expect(row.contains(label)).toBe(true);
    expect(row.draggable).toBe(true);
  });

  test("Escape, an unchanged or empty name put the label back and focus the row", () => {
    const { row, label } = setup();
    const names: string[] = [];
    inlineRename(label, "Old", (name) => names.push(name));
    let input = row.querySelector<HTMLInputElement>("input")!;
    input.value = "Other";
    press(input, "Escape");
    expect(names).toEqual([]);
    expect(document.activeElement).toBe(row);

    inlineRename(label, "Old", (name) => names.push(name));
    input = row.querySelector<HTMLInputElement>("input")!;
    input.value = "  ";
    input.dispatchEvent(new Event("blur"));
    // A second finish (blur after Enter) does nothing.
    press(input, "Enter");
    expect(names).toEqual([]);

    // Leaving the box keeps a new name.
    inlineRename(label, "Old", (name) => names.push(name));
    input = row.querySelector<HTMLInputElement>("input")!;
    input.value = "Kept";
    input.dispatchEvent(new Event("blur"));
    expect(names).toEqual(["Kept"]);
  });

  test("in a <button> row, Space released in the box does not press the row (it would repaint the box away)", () => {
    const label = h("span.label", { text: "R48 Folder" });
    const row = h("button.row", { draggable: "true" }, label);
    document.body.appendChild(row);
    let pressed = 0;
    row.addEventListener("click", () => (pressed += 1));
    const names: string[] = [];
    inlineRename(label, "R48 Folder", (name) => names.push(name));
    const input = row.querySelector<HTMLInputElement>("input.inline-rename")!;
    const up = new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true });
    input.dispatchEvent(up);
    expect(up.defaultPrevented).toBe(true);
    // What the browser does with Space on a button: a click with no pointer (detail 0).
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(pressed).toBe(0);
    expect(row.contains(input)).toBe(true);
    input.value = "R48 Folder renamed";
    press(input, "Enter");
    expect(names).toEqual(["R48 Folder renamed"]);
    // Once the rename is over the row clicks as before.
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(pressed).toBe(1);
  });

  test("works on a label outside a draggable row", () => {
    const label = h("span", { text: "Loose" });
    document.body.appendChild(label);
    inlineRename(label, "Loose", () => {});
    const input = document.querySelector<HTMLInputElement>("input.inline-rename")!;
    press(input, "Escape");
    expect(document.body.contains(label)).toBe(true);
  });
});
