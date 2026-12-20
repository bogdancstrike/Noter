/**
 * The `@` / `[[` list in rich-text fields (autocomplete.ts), driven on
 * the real sheet: text is typed into a paragraph, the list's DOM and
 * keys are used, and what lands in the field and the note is checked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, byText, click, key, settle, until } from "../../test/app";
import { caret, fieldOf, inputEvent, stubExecCommand, typeInto, type ExecCalls } from "../../test/helpers/blockinput";
import { newPage, paragraph } from "../shared/document";
import { todayIso } from "../plugins/planner/project";
import { attachAutocomplete } from "./autocomplete";
import { currentPage, pages, state } from "./state";

let exec: ExecCalls;
let alpha = "";
let beta = "";

beforeAll(async () => {
  await boot();
  exec = stubExecCommand();
  pages.insert([newPage("Zebra alpha", [paragraph("first")]), newPage("Zebra beta", [paragraph("second")])]);
  alpha = state.doc.pages.find((page) => page.title === "Zebra alpha")!.id;
  beta = state.doc.pages.find((page) => page.title === "Zebra beta")!.id;
});
afterAll(() => exec.restore());

let field: HTMLElement;
let p = paragraph();

/** A fresh page with one empty paragraph, its field in `field`. */
async function freshField(title = "Writing here"): Promise<void> {
  p = paragraph();
  pages.insert([newPage(title, [p])]);
  await settle(1);
  field = fieldOf(p.id);
}

beforeEach(async () => {
  // Whatever a test left open goes.
  document.querySelectorAll(".ac, .dp").forEach((el) => el.remove());
  await freshField();
});

const list = () => document.querySelector<HTMLElement>(".ac");
const options = () => $$(".ac .ac__opt");
const labels = () => options().map((option) => option.querySelector(".ac__label")!.textContent);

describe("@ mentions", () => {
  test("@ opens a listbox of pages, dates and the date picker, pointed at by the field", () => {
    typeInto(field, "@");
    const pop = list()!;
    expect(pop.getAttribute("role")).toBe("listbox");
    expect(pop.getAttribute("aria-label")).toBe("Mention a page or insert a date");
    expect(field.getAttribute("aria-controls")).toBe(pop.id);
    expect(field.getAttribute("aria-expanded")).toBe("true");
    expect(field.getAttribute("aria-activedescendant")).toBe(`${pop.id}-0`);
    expect(labels()).toContain("Zebra alpha");
    expect(labels()).toContain("Today");
    expect(labels()).toContain("Pick a date…");
    expect(options()[0]!.classList.contains("is-active")).toBe(true);
    // The pointer picks without taking the caret.
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    pop.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  test("the query filters with the matched letters in bold; arrows move round the list", () => {
    typeInto(field, "@zeb");
    expect(labels().slice(0, 2).sort()).toEqual(["Zebra alpha", "Zebra beta"]);
    expect(options()[0]!.querySelector("b")!.textContent).toBe("Zeb");
    expect(options().at(-1)!.classList.contains("ac__opt--create")).toBe(true);
    const count = options().length;
    expect(key("ArrowDown", {}, field)).toBe(false);
    expect(options()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(options()[0]!.getAttribute("aria-selected")).toBe("false");
    key("ArrowUp", {}, field);
    key("ArrowUp", {}, field);
    expect(options()[count - 1]!.classList.contains("is-active")).toBe(true);
    expect(field.getAttribute("aria-activedescendant")).toBe(options()[count - 1]!.id);
    // The pointer moves it too.
    options()[1]!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(options()[1]!.classList.contains("is-active")).toBe(true);
    options()[1]!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });

  test("Enter takes the page as a mention chip, a space after it, and the list closes", () => {
    typeInto(field, "see @zebra b");
    expect(key("Enter", {}, field)).toBe(false);
    expect(list()).toBeNull();
    expect(field.hasAttribute("aria-controls")).toBe(false);
    const chip = field.querySelector("a.mention")!;
    expect(chip.getAttribute("href")).toBe(`#${beta}`);
    expect(chip.textContent).toBe("@Zebra beta");
    expect(field.textContent).toBe("see @Zebra beta ");
    // The space typed straight after is that space.
    expect(key(" ", {}, field)).toBe(false);
    // Once only.
    expect(key(" ", {}, field)).toBe(true);
  });

  test("a key other than space lets the inserted space be", () => {
    typeInto(field, "@zebra a");
    key("Tab", {}, field);
    expect(field.querySelector("a.mention")!.getAttribute("href")).toBe(`#${alpha}`);
    key("a", {}, field);
    expect(key(" ", {}, field)).toBe(true);
  });

  test("text already after the caret keeps its own space", () => {
    field.replaceChildren(document.createTextNode("@zebra a and more"));
    caret(field.firstChild!, 8);
    inputEvent(field, "a");
    key("Enter", {}, field);
    expect(field.textContent).toBe("@Zebra alpha and more");
  });

  test("a date goes in as YYYY-MM-DD", () => {
    typeInto(field, "@today");
    const today = options().find((option) => option.textContent?.includes("Today"))!;
    expect(today.querySelector(".ac__hint")!.textContent).toBe(todayIso());
    click(today);
    expect(field.textContent).toBe(`${todayIso()} `);
    expect(list()).toBeNull();
  });

  test("Pick a date… opens the calendar; the day picked replaces the trigger", () => {
    typeInto(field, "due @pick");
    click(byText("Pick a date…", ".ac__opt"));
    const picker = $(".dp");
    click(byText("Today", ".dp button"));
    expect(document.querySelector(".dp")).toBeNull();
    expect(picker.isConnected).toBe(false);
    expect(field.textContent).toBe(`due ${todayIso()} `);
  });

  test("Create page makes a sibling page with that title and links to it", () => {
    const here = currentPage().id;
    typeInto(field, "@Quokka plans");
    expect(labels()).toEqual(["Create page “Quokka plans”"]);
    expect(options()[0]!.classList.contains("ac__opt--create")).toBe(false);
    key("Enter", {}, field);
    const made = state.doc.pages.find((page) => page.title === "Quokka plans")!;
    expect(made).toBeTruthy();
    const at = state.doc.pages.findIndex((page) => page.id === here);
    expect(state.doc.pages[at + 1]!.id).toBe(made.id);
    expect(currentPage().id).toBe(here);
  });

  test("Create page makes nothing when the text has changed under the list", () => {
    typeInto(field, "@Wombat");
    const node = field.firstChild as Text;
    node.data = "@W";
    click(options()[0]!);
    expect(state.doc.pages.some((page) => page.title === "Wombat")).toBe(false);
  });

  test("a space after a query that matches nothing closes the list, and it stays shut", () => {
    typeInto(field, "@xqzv");
    expect(list()).not.toBeNull();
    typeInto(field, "@xqzv ");
    expect(list()).toBeNull();
    // Same trigger, same text node: still shut.
    const node = field.firstChild as Text;
    node.data = "@xqzv w";
    caret(node, node.length);
    inputEvent(field, "w");
    expect(list()).toBeNull();
    // Once the trigger is gone, a new one opens again.
    node.data = "plain";
    caret(node, node.length);
    inputEvent(field, "n");
    node.data = "@zeb";
    caret(node, node.length);
    inputEvent(field, "b");
    expect(list()).not.toBeNull();
  });

  test("Escape closes the list and leaves the text; that trigger stays shut", () => {
    typeInto(field, "@zeb");
    expect(key("Escape", {}, field)).toBe(false);
    expect(list()).toBeNull();
    expect(field.textContent).toBe("@zeb");
    const node = field.firstChild as Text;
    node.data = "@zebr";
    caret(node, node.length);
    inputEvent(field, "r");
    expect(list()).toBeNull();
  });

  test("Enter or Tab with a modifier closes the list and is not spent on it", () => {
    typeInto(field, "@zeb");
    key("Enter", { shift: true }, field);
    expect(list()).toBeNull();
    expect(field.querySelector("a")).toBeNull();
    typeInto(field, "@zeb");
    key("Tab", { ctrl: true }, field);
    expect(list()).toBeNull();
    // Other keys pass through while it is open.
    typeInto(field, "@zeb");
    expect(key("x", {}, field)).toBe(true);
    expect(list()).not.toBeNull();
  });

  test("a field taken off the sheet closes its list on the next key", () => {
    typeInto(field, "@zeb");
    const parent = field.parentElement!;
    field.remove();
    expect(key("ArrowDown", {}, field)).toBe(true);
    expect(list()).toBeNull();
    parent.append(field);
  });

  test("scrolling the sheet closes it; scrolling the list does not", () => {
    typeInto(field, "@zeb");
    list()!.dispatchEvent(new Event("scroll"));
    expect(list()).not.toBeNull();
    document.body.dispatchEvent(new Event("scroll"));
    expect(list()).toBeNull();
  });

  test("leaving the field closes it", () => {
    typeInto(field, "@zeb");
    field.dispatchEvent(new Event("blur"));
    expect(list()).toBeNull();
  });

  test("composing input, a caret in a link or code chip, or no caret open nothing", () => {
    typeInto(field, "@zeb", "b");
    list()!.remove();
    field.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "b", isComposing: true }));
    field.innerHTML = '<code>@zeb</code>';
    caret(field.querySelector("code")!.firstChild!, 4);
    inputEvent(field, "b");
    expect(list()).toBeNull();
    field.innerHTML = "@zeb";
    window.getSelection()!.removeAllRanges();
    inputEvent(field, "b");
    expect(list()).toBeNull();
    // A caret on the element rather than in text.
    caret(field, 1);
    inputEvent(field, "b");
    expect(list()).toBeNull();
  });

  test("a second field's list takes the place of the first's", async () => {
    const other = paragraph();
    pages.insert([newPage("Two fields", [p, other])]);
    await settle(1);
    const first = fieldOf(p.id);
    const second = fieldOf(other.id);
    typeInto(first, "@zeb");
    const pop = list()!;
    typeInto(second, "@zeb");
    expect($$(".ac")).toHaveLength(1);
    expect(first.hasAttribute("aria-controls")).toBe(false);
    expect(second.getAttribute("aria-controls")).toBe(list()!.id);
    expect(pop.isConnected).toBe(false);
  });
});

describe("[[ links", () => {
  test("[[ lists pages only; choosing one makes a plain page link", () => {
    typeInto(field, "[[zebra al");
    expect(list()!.getAttribute("aria-label")).toBe("Link to a page");
    expect(labels()).not.toContain("Today");
    key("Enter", {}, field);
    const link = field.querySelector("a")!;
    expect(link.classList.contains("mention")).toBe(false);
    expect(link.getAttribute("href")).toBe(`#${alpha}`);
  });

  test("typing ]] takes the best match; [[]] stays as typed", () => {
    typeInto(field, "[[zebra b]]");
    expect(list()).toBeNull();
    expect(field.querySelector("a")!.getAttribute("href")).toBe(`#${beta}`);
    typeInto(field, "[[]]");
    expect(field.querySelector("a")).toBeNull();
    expect(field.textContent).toBe("[[]]");
  });

  test("a query naming only the page being written on offers nothing", async () => {
    await freshField("Qqxjv only here");
    typeInto(field, "[[");
    expect(list()).not.toBeNull();
    typeInto(field, "[[Qqxjv only here");
    expect(list()).toBeNull();
  });
});

describe("following links from a field", () => {
  test("a click on a mention goes to the page; a plain click on a page link does not", async () => {
    field.innerHTML = `<a class="mention" href="#${alpha}">@Zebra alpha</a> <a href="#${beta}">Zebra beta</a> <a href="https://example.com">out</a>`;
    const [mention, link, outside] = [...field.querySelectorAll("a")];
    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    link!.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(outside).toBeTruthy();
    click(mention!);
    await until(() => state.pageId === alpha, 1000, "the mentioned page");
  });

  test("Ctrl click on a page link; nothing for outside links or clicks off a link", async () => {
    field.innerHTML = `<a href="#${beta}">Zebra beta</a> <a class="mention" href="https://example.com">out</a> words`;
    const [link, outside] = [...field.querySelectorAll("a")];
    const away = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    outside!.dispatchEvent(away);
    expect(away.defaultPrevented).toBe(false);
    field.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
    click(link!, { ctrlKey: true });
    await until(() => state.pageId === beta, 1000, "the linked page");
  });

  test("a link outside the field it was wired on is not its business", () => {
    const own = document.createElement("div");
    const stray = document.createElement("a");
    stray.className = "mention";
    stray.href = `#${alpha}`;
    document.body.append(own, stray);
    attachAutocomplete(own);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: stray });
    own.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    own.remove();
    stray.remove();
  });
});
