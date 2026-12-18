/**
 * What surrounds a page on the sheet (pageheader.ts), in the booted app:
 * the breadcrumb, the typed properties edited in place, and the links
 * panel at the foot (backlinks, cards that link here, unlinked mentions
 * with "Link it", and links from other notes through the index).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, contextMenu, key, settle, type, until } from "../../../test/app";
import { chooseMenu, closeAllDialogs, escapeMenus, menuItem, menuLabels, onlyNote, waitMenuItem } from "../../../test/helpers/explorer";
import { newFolder, newPage, paragraph } from "../../../src/shared/document";
import { boardBlock, newCard } from "../../../src/shared/kanban";
import type { DocPage, PageProperty } from "../../../src/shared/types";
import { paint, state, tabs } from "../state";
import { clearSelection, selection } from "../selection";

beforeAll(boot);

let folder: DocPage;
let spec: DocPage;
let refs: DocPage;
let boardPage: DocPage;
let cardId = "";

const PROPS: PageProperty[] = [
  { key: "status", type: "text", value: "draft" },
  { key: "points", type: "number", value: 3 },
  { key: "due", type: "date", value: "2026-01-02" },
  { key: "tags", type: "list", value: ["a", "b"] },
  { key: "done", type: "checkbox", value: false },
];

async function openTestNote(): Promise<void> {
  folder = newFolder("Project", "Project");
  spec = { ...newPage("Spec", [paragraph("the spec")], "content", 1), properties: structuredClone(PROPS) };
  refs = newPage("Refs", [paragraph(`see <a href="#${spec.id}">the spec page</a> now`), paragraph("We talk about Spec here without a link")]);
  const board = boardBlock("Work");
  const made = newCard("Finish [[Spec]]", board.columns[0]!.id);
  board.cards.push(made);
  cardId = made.id;
  boardPage = newPage("Board", [board]);
  await onlyNote({ ...state.doc, title: "Header test", pages: [folder, spec, refs, boardPage, newPage("Bare", [paragraph("")])] });
  state.pageId = spec.id;
  paint();
  await settle();
}

beforeEach(openTestNote);

afterEach(async () => {
  escapeMenus();
  closeAllDialogs();
  backend.reset();
  if (selection().length) clearSelection("app");
  await settle();
});

const page = (id: string) => state.doc.pages.find((p) => p.id === id)!;
const props = () => page(spec.id).properties;
const doc = () => $("#doc");

describe("the breadcrumb", () => {
  test("names the directories above the page; a step goes there", async () => {
    const crumbs = $(".crumbs", doc());
    expect($(".crumbs__kind", crumbs).textContent).toBe("Project");
    expect($(".crumbs__here", crumbs).textContent).toBe("Spec");
    click($(".crumbs__item", crumbs));
    await settle();
    expect(state.pageId).toBe(folder.id);
    // A page at the top has none.
    expect(doc().querySelector(".crumbs")).toBeNull();
  });

  test("a page under a plain page names it a Page", async () => {
    const { edit } = await import("../state");
    edit((d) => {
      d.pages.find((p) => p.id === folder.id)!.folderKind = "";
      d.pages.find((p) => p.id === folder.id)!.title = "";
    }, "doc");
    await settle();
    const item = $(".crumbs__item", doc());
    expect(item.title).toBe("Page");
    expect(item.textContent).toBe("Untitled");
  });
});

describe("properties", () => {
  test("each type has its editor, and a change is saved typed", async () => {
    const rows = $$(".props__row", doc());
    expect(rows.map((row) => $(".props__name", row).textContent)).toEqual(["status", "points", "due", "tags", "done"]);
    const text = $('input[aria-label="Value of status"]', doc()) as HTMLInputElement;
    expect(text.value).toBe("draft");
    text.value = "final";
    text.dispatchEvent(new Event("change"));
    await settle();
    expect(props()[0]!.value).toBe("final");
    // Enter leaves the field.
    const again = $('input[aria-label="Value of status"]', doc()) as HTMLInputElement;
    again.focus();
    key("Enter", {}, again);

    const number = $('input[aria-label="Value of points"]', doc()) as HTMLInputElement;
    number.value = "8";
    number.dispatchEvent(new Event("change"));
    await settle();
    expect(props()[1]!.value).toBe(8);

    const date = $('input[aria-label="Value of due"]', doc()) as HTMLInputElement;
    date.value = "2026-05-06";
    date.dispatchEvent(new Event("change"));
    await settle();
    expect(props()[2]!.value).toBe("2026-05-06");

    const box = $('input[aria-label="Value of done"]', doc()) as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    await settle();
    expect(props()[4]!.value).toBe(true);
  });

  test("a list: chips with ×, Enter or comma adds, Backspace on empty removes the last", async () => {
    click($('button[aria-label="Remove a"]', doc()));
    await settle();
    expect(props()[3]!.value).toEqual(["b"]);
    let add = $('input[aria-label="Value of tags"]', doc()) as HTMLInputElement;
    add.value = "c";
    key("Enter", {}, add);
    await settle();
    expect(props()[3]!.value).toEqual(["b", "c"]);
    add = $('input[aria-label="Value of tags"]', doc()) as HTMLInputElement;
    add.value = "d";
    key(",", {}, add);
    await settle();
    expect(props()[3]!.value).toEqual(["b", "c", "d"]);
    add = $('input[aria-label="Value of tags"]', doc()) as HTMLInputElement;
    add.value = "  ";
    key("Enter", {}, add);
    add.value = "";
    key("Backspace", {}, add);
    await settle();
    expect(props()[3]!.value).toEqual(["b", "c"]);
    // Typing letters is the field's own.
    add = $('input[aria-label="Value of tags"]', doc()) as HTMLInputElement;
    add.value = "x";
    key("Backspace", {}, add);
    await settle();
    expect(props()[3]!.value).toEqual(["b", "c"]);
  });

  test("a number left empty, and a list that is not one", async () => {
    const { edit } = await import("../state");
    edit((d) => {
      const p = d.pages.find((x) => x.id === spec.id)!;
      p.properties[1]!.value = null;
      p.properties[3]!.value = "oops" as never;
    }, "doc");
    await settle();
    expect(($('input[aria-label="Value of points"]', doc()) as HTMLInputElement).value).toBe("");
    expect(($('input[aria-label="Value of tags"]', doc()) as HTMLInputElement).placeholder).toBe("Empty — type and press Enter");
  });

  test("the key's menu: change the type, rename, remove", async () => {
    click($$(".props__key", doc())[0]!);
    await waitMenuItem("Remove");
    expect(menuLabels()).toContain("Number");
    chooseMenu("Number");
    await settle();
    expect(props()[0]!.type).toBe("number");

    // Rename asks in the app's own dialog (no window.prompt), the name filled in.
    click($$(".props__key", doc())[0]!);
    await waitMenuItem("Rename…");
    chooseMenu("Rename…");
    let input = await until(() => document.querySelector<HTMLInputElement>('.modal input[aria-label="Property name"]'));
    expect(input.value).toBe("status");
    type(input, "state");
    key("Enter", {}, input);
    await settle();
    expect(props()[0]!.key).toBe("state");
    expect(document.querySelector(".modal")).toBeNull();

    // An empty name keeps the dialog open; Cancel changes nothing.
    click($$(".props__key", doc())[0]!);
    await waitMenuItem("Rename…");
    chooseMenu("Rename…");
    input = await until(() => document.querySelector<HTMLInputElement>('.modal input[aria-label="Property name"]'));
    type(input, "   ");
    key("Enter", {}, input);
    await settle();
    expect(document.querySelector(".modal")).not.toBeNull();
    click(byText("Cancel", ".modal button"));
    await settle();
    expect(props()[0]!.key).toBe("state");

    click($$(".props__key", doc())[0]!);
    await waitMenuItem("Remove");
    chooseMenu("Remove");
    await settle();
    expect(props().map((p) => p.key)).toEqual(["points", "due", "tags", "done"]);
  });

  test("Add property: one used in the note, or a new one named", async () => {
    // A page with none: the button in the meta line.
    state.pageId = refs.id;
    paint();
    await settle();
    expect(doc().querySelector(".props")).toBeNull();
    click(Array.from(doc().querySelectorAll<HTMLElement>(".sheet__meta-btn")).find((b) => b.textContent?.includes("Add property"))!);
    await waitMenuItem("status");
    expect(menuLabels()).toContain("Text…");
    chooseMenu("status");
    await settle();
    expect(page(refs.id).properties).toEqual([{ key: "status", type: "text", value: "" }]);

    // From the panel: a new one, named in the dialog; a name in use is refused.
    const name = async (value: string) => {
      const input = await until(() => document.querySelector<HTMLInputElement>('.modal input[aria-label="Property name"]'));
      expect(input.value).toBe("");
      type(input, value);
      click(byText("Add", ".modal button"));
      await settle();
    };
    click($(".props__add", doc()));
    await waitMenuItem("Text…");
    expect(menuItem("status")).toBeNull();
    chooseMenu("Text…");
    await name("owner");
    expect(page(refs.id).properties.map((p) => p.key)).toEqual(["status", "owner"]);
    click($(".props__add", doc()));
    await waitMenuItem("Date…");
    chooseMenu("Date…");
    await name("owner");
    expect(page(refs.id).properties).toHaveLength(2);
  });
});

describe("the links panel", () => {
  test("backlinks, a card that links here, and an unlinked mention to link", async () => {
    const panel = $("section.links", doc());
    expect(panel.hidden).toBe(false);
    expect($(".links__head", panel).textContent).toBe("Linked from 2 places");
    const rows = $$(".links__row", panel).filter((row) => !row.classList.contains("links__row--mention"));
    expect(rows[0]!.textContent).toContain("Refs");
    expect(rows[1]!.textContent).toContain("Board › Finish [[Spec]]");
    // A backlink reveals the block that links here.
    click(rows[0]!);
    await until(() => state.pageId === refs.id, 2000, "Refs revealed");
    state.pageId = spec.id;
    paint();
    await settle();
    // The card reveals the card.
    const card = $$(".links__row", doc()).find((row) => row.textContent?.includes("Finish"))!;
    click(card);
    await until(() => state.pageId === boardPage.id, 2000, "the board revealed");
    state.pageId = spec.id;
    paint();
    await settle();
    // Right-click on the card's row: the shared menu.
    contextMenu($$(".links__row", doc()).find((row) => row.textContent?.includes("Finish"))!);
    await waitMenuItem("Open linked page");
    escapeMenus();

    const mentions = $("details.links__more", doc());
    expect($("summary", mentions).textContent).toMatch(/^Unlinked mentions \(\d\)$/);
    const refsMention = () => $$(".links__row--mention", doc()).find((row) => $(".links__page", row).textContent === "Refs")!;
    click($(".links__go", refsMention()));
    await until(() => state.pageId === refs.id, 2000, "the mention revealed");
    state.pageId = spec.id;
    paint();
    await settle();
    click($('button[title^="Turn this mention into a link"]', refsMention()));
    await settle();
    expect(page(refs.id).blocks[1]!.kind === "paragraph" && (page(refs.id).blocks[1] as { html: string }).html).toContain(`href="#${spec.id}"`);
  });

  test("links from other notes, from the index; cached for a while", async () => {
    const remoteNote = { path: "/elsewhere/far.noter.html", noteId: "" };
    let asked = 0;
    backend.on("workspaceOccurrences", () => {
      asked += 1;
      return {
        truncated: false,
        occurrences: [
          { note: remoteNote, noteTitle: "Far", pageId: "pgfar", pageTitle: "", blockId: "b1", text: "Bare", kind: "link", snippet: { before: "go to ", match: "Bare", after: " now" } },
          { note: remoteNote, noteTitle: "Far", pageId: "pgfar2", pageTitle: "Two", blockId: "b2", text: " ", kind: "link", item: "it1" },
          // From this note: left out (the panel lists those itself).
          { note: { path: null, noteId: tabs.activeId() }, noteTitle: "Header test", pageId: refs.id, pageTitle: "Refs", blockId: "x", text: "Bare", kind: "link" },
        ],
      };
    });
    const bare = state.doc.pages.find((p) => p.title === "Bare")!;
    state.pageId = bare.id;
    paint();
    // Only links from other notes: the panel shows once the index answers.
    await until(() => doc().querySelector(".links__remote .links__row"), 2000, "remote rows");
    const panel = $("section.links", doc());
    expect(panel.hidden).toBe(false);
    expect($(".links__remote .links__head", panel).textContent).toBe("Linked from 2 places in other notes");
    const rows = $$(".links__remote .links__row", panel);
    expect(rows[0]!.textContent).toContain("Far › Untitled");
    expect(rows[0]!.textContent).toContain("go to Bare now");
    expect(rows[1]!.textContent).toContain("Far › Two");
    // Painted again soon: from the cache, without asking.
    paint();
    await settle();
    expect(asked).toBe(1);
    expect(doc().querySelectorAll(".links__remote .links__row")).toHaveLength(2);
    // A click reveals it (the note is not open: it is read from disk).
    backend.on("openFile", () => ({ doc: null, path: null, message: "" }));
    click($$(".links__remote .links__row", doc())[1]!);
    await settle();
  });

  test("a page nobody links to: the panel stays hidden, even when the index is down", async () => {
    backend.on("workspaceOccurrences", () => {
      throw new Error("no index");
    });
    state.pageId = folder.id;
    paint();
    await settle();
    expect(($("section.links", doc()) as HTMLElement).hidden).toBe(true);
  });

  test("with stale cached links the panel is drawn from the cache, then refreshed", async () => {
    const remoteNote = { path: "/elsewhere/far.noter.html", noteId: "" };
    const long = "x".repeat(200);
    backend.on("workspaceOccurrences", () => ({
      truncated: false,
      occurrences: [{ note: remoteNote, noteTitle: "Far", pageId: "p", pageTitle: "P", blockId: "b", text: long, kind: "link" }],
    }));
    // The spec page was drawn when the note opened: its (empty) answer is cached, so it is drawn later, when stale.
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 30_000;
      state.pageId = spec.id;
      paint();
      await until(() => doc().querySelector(".links__remote .links__row"), 2000, "remote rows");
    } finally {
      Date.now = realNow;
    }
    expect($(".links__remote .links__text", doc()).textContent!.endsWith("…")).toBe(true);
    // The remote rows sit before the unlinked mentions.
    const section = $("section.links", doc());
    const children = [...section.children];
    expect(children.indexOf($(".links__remote", section))).toBeLessThan(children.indexOf($("details.links__more", section)));
    try {
      Date.now = () => realNow() + 60_000;
      paint();
      await settle();
      // Drawn from the cache at once, and asked again.
      expect(doc().querySelectorAll(".links__remote .links__row")).toHaveLength(1);
      expect(backend.callsTo("workspaceOccurrences").length).toBeGreaterThanOrEqual(2);
    } finally {
      Date.now = realNow;
    }
  });
});
