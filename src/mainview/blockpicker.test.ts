/**
 * blockpicker.ts: the menu "+ Add a block", "+" beside a block, "/" and
 * a right-click on the page open. Driven through the booted app (the
 * picker is a filtering menu over the sheet), and its entries checked
 * directly for what they put down.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { $, $$, boot, click, key, settle, type } from "../../test/app";
import { choose, closeMenus, field, hover, menuItem, menuLabels, openMenu, page } from "../../test/helpers/editor";
import { paragraph } from "../shared/document";
import type { Block } from "../shared/types";
import { blockPickerEntries, type PickerTarget } from "./blockpicker";
import type { MenuEntry } from "./dom";
import { openBlockPicker } from "./editor";
import { currentPage, state } from "./state";

beforeAll(boot);
afterEach(closeMenus);

/** A target whose callbacks record what they were given. */
function recorder(afterId: string | null, replaceId?: string | null) {
  const opened: Block[] = [];
  const embeds: (string | null)[] = [];
  const t: PickerTarget = {
    afterId,
    replaceId,
    opened: (block) => void opened.push(block),
    embed: (id) => void embeds.push(id),
  };
  return { t, opened, embeds };
}

function entry(entries: MenuEntry[], label: string): MenuEntry {
  const found = entries.find((e) => e.label === label);
  if (!found) throw new Error(`no entry ${label}`);
  return found;
}

describe("the entries", () => {
  test("come in the six groups, each followed by its choices", () => {
    const { t } = recorder(null);
    const entries = blockPickerEntries(t);
    const groups = entries.filter((e) => e.group).map((e) => e.group);
    expect(groups).toEqual(["Text", "Lists and tables", "Visuals", "Planning", "Linking", "Layout"]);
    const labels = entries.filter((e) => e.label).map((e) => e.label);
    expect(labels).toContain("Heading 2");
    expect(labels).toContain("To-do list");
    expect(labels).toContain("Kanban board");
    expect(labels).toContain("Embed a page or block");
    // Each has an icon, a hint and a preview; Markdown triggers show as the shortcut.
    for (const e of entries.filter((x) => x.label)) {
      expect(e.icon).toContain("<svg");
      expect(e.hint).toBeTruthy();
      expect(typeof e.preview).toBe("function");
    }
    expect(entry(entries, "Heading 1").shortcut).toBe("#");
    expect(entry(entries, "Code").shortcut).toBe("```");
    expect(entry(entries, "Divider").keywords).toContain("---");
  });

  test("every choice puts its own kind of block under the target and hands it on", async () => {
    const kinds: Record<string, string> = {
      Text: "paragraph",
      "Heading 1": "heading",
      "Heading 2": "heading",
      "Heading 3": "heading",
      Quote: "quote",
      Code: "code",
      "Bulleted list": "list",
      "Numbered list": "list",
      "To-do list": "list",
      Table: "table",
      Diagram: "diagram",
      "Sequence diagram": "sequence",
      "Mermaid diagram": "code",
      "PlantUML diagram": "code",
      "C4 model (Structurizr)": "code",
      Drawing: "canvas",
      Graph: "graph",
      Image: "image",
      Timeline: "timeline",
      "Project plan": "project",
      "Kanban board": "board",
      Base: "base",
      Contents: "contents",
      Divider: "divider",
      Cover: "cover",
    };
    for (const [label, kind] of Object.entries(kinds)) {
      const [anchor] = await page(paragraph("anchor"));
      const { t, opened } = recorder(anchor!.id);
      entry(blockPickerEntries(t), label).run!();
      const blocks = currentPage().blocks;
      expect(blocks.length).toBe(2);
      expect(blocks[0]).toBe(anchor!);
      expect(blocks[1]!.kind).toBe(kind as Block["kind"]);
      expect(opened).toEqual([blocks[1]!]);
      expect(state.blockId).toBe(blocks[1]!.id);
    }
  });

  test("the variants are the block they say", async () => {
    await page(paragraph("x"));
    const { t, opened } = recorder(null);
    const entries = blockPickerEntries(t);
    for (const label of ["Heading 3", "Numbered list", "To-do list", "PlantUML diagram", "C4 model (Structurizr)"]) {
      entry(entries, label).run!();
    }
    const [h3, ordered, todo, puml, c4] = opened as any[];
    expect(h3.level).toBe(3);
    expect(ordered.style).toBe("ordered");
    expect(todo.style).toBe("todo");
    expect(puml.language).toBe("plantuml");
    expect(puml.text).toContain("@startuml");
    expect(c4.language).toBe("structurizr");
    expect(c4.text).toContain("workspace");
  });

  test("Base is named after the page it goes on", async () => {
    await page(paragraph("x"));
    currentPage().title = "Decisions";
    const { t, opened } = recorder(null);
    entry(blockPickerEntries(t), "Base").run!();
    expect((opened[0] as any).title).toBe("Decisions — index");
    currentPage().title = "";
    entry(blockPickerEntries(t), "Base").run!();
    expect((opened[1] as any).title).toBe("Pages — index");
  });

  test("with replaceId an empty paragraph gives its place to the new block", async () => {
    const [before, blank] = await page(paragraph("before"), paragraph(""));
    const { t } = recorder(blank!.id, blank!.id);
    entry(blockPickerEntries(t), "Divider").run!();
    expect(currentPage().blocks.map((b) => b.kind)).toEqual(["paragraph", "divider"]);
    expect(currentPage().blocks[0]).toBe(before!);
  });

  test("an embed asks for its target instead of putting a block down", async () => {
    const [anchor] = await page(paragraph("a"));
    const { t, opened, embeds } = recorder(anchor!.id);
    entry(blockPickerEntries(t), "Embed a page or block").run!();
    expect(embeds).toEqual([anchor!.id]);
    expect(opened).toEqual([]);
    expect(currentPage().blocks.length).toBe(1);
  });
});

describe("previews", () => {
  test("a sample of the block drawn on paper, in a shadow root, with a caption", () => {
    const { t } = recorder(null);
    const box = entry(blockPickerEntries(t), "Table").preview!();
    expect(box.className).toBe("bp-preview");
    const paper = box.querySelector(".bp-preview__paper")!;
    const root = paper.shadowRoot!;
    expect(root.querySelector("style")!.textContent).toContain(".bp");
    expect(!!(root.querySelector(".bp table"))).toBe(true);
    expect(root.textContent).toContain("Payments API");
    expect(box.querySelector(".bp-preview__caption")!.textContent).toBe("Table — Rows and columns");
  });

  test("every entry previews something, captioned with its name and hint", () => {
    const { t } = recorder(null);
    const entries = blockPickerEntries(t).filter((e) => e.label);
    const drawn = entries.filter((e) => {
      const box = e.preview!();
      expect(box.querySelector(".bp-preview__caption")!.textContent).toBe(`${e.label} — ${e.hint}`);
      return !!box.querySelector(".bp-preview__paper");
    });
    // Only the empty picture has nothing to draw.
    expect(entries.length - drawn.length).toBe(1);
  });

  test("text samples, lists and boards show their words", () => {
    const { t } = recorder(null);
    const entries = blockPickerEntries(t);
    const text = (label: string) => entry(entries, label).preview!().querySelector(".bp-preview__paper")!.shadowRoot!.textContent;
    expect(text("Text")).toContain("plain files you own");
    expect(text("Heading 1")).toContain("Getting started");
    expect(text("Quote")).toContain("Dijkstra");
    expect(text("To-do list")).toContain("Draft the HLD");
    expect(text("Kanban board")).toContain("Write the release notes");
    expect(text("Code")).toContain("greet");
    expect(text("Heading 3")).toContain("On Linux");
    expect(text("Bulleted list")).toContain("List the options");
    expect(text("Numbered list")).toContain("Run the installer");
  });

  test("a block with nothing to show gets the caption only", () => {
    const { t } = recorder(null);
    const box = entry(blockPickerEntries(t), "Heading 2").preview!();
    expect(!!(box.querySelector(".bp-preview__paper"))).toBe(true);
    // An image with no picture yet draws nothing.
    const empty = entry(blockPickerEntries(t), "Image").preview!();
    expect(empty.querySelector(".bp-preview__paper") == null).toBe(true);
    expect(empty.querySelector(".bp-preview__caption")!.textContent).toContain("Image");
  });

  test("a block whose sample cannot be drawn still gets its caption", async () => {
    await page(paragraph("x"));
    const { t } = recorder(null);
    const entries = blockPickerEntries(t);
    // Base names itself after the page: a page whose title cannot be read makes its sample throw.
    const p = currentPage();
    const title = p.title;
    Object.defineProperty(p, "title", { configurable: true, get: () => { throw new Error("unreadable"); } });
    try {
      const box = entry(entries, "Base").preview!();
      expect(box.querySelector(".bp-preview__paper") == null).toBe(true);
      expect(box.querySelector(".bp-preview__caption")!.textContent).toBe("Base — A table of pages by their properties");
    } finally {
      Object.defineProperty(p, "title", { configurable: true, writable: true, enumerable: true, value: title });
    }
  });
});

describe("in the app", () => {
  test("/ in an empty paragraph opens the picker; filtering by Markdown finds the block", async () => {
    const [blank] = await page(paragraph(""));
    const el = field(blank!.id);
    el.focus();
    key("/", {}, el);
    const pop = openMenu()!;
    const filter = $(".pop__filter", pop) as HTMLInputElement;
    expect(filter.placeholder).toContain("Find a block");
    expect($$(".pop__group", pop).map((g) => g.textContent)).toContain("Planning");
    type(filter, "[]");
    const shown = $$("[role=menuitem]", pop).filter((b) => !b.hidden).map((b) => b.querySelector(".pop__label")!.textContent);
    expect(shown).toEqual(["To-do list"]);
    // The first entry is active and previewed beside the menu.
    const preview = $(".pop-preview");
    expect(preview.getAttribute("aria-label")).toBe("Preview: To-do list");
    key("Enter", {}, filter);
    await settle();
    // The to-do list took the paragraph's place.
    const blocks = currentPage().blocks;
    expect(blocks.length).toBe(1);
    expect(blocks[0]!.kind).toBe("list");
    expect((blocks[0] as any).style).toBe("todo");
    expect($(`[data-block="${blocks[0]!.id}"] .list--todo`)).toBeTruthy();
  });

  test("hovering an entry previews it; picking Heading 1 under a block puts it there", async () => {
    const [first] = await page(paragraph("first"));
    state.blockId = first!.id;
    openBlockPicker();
    expect(menuLabels()[0]).toBe("Text");
    hover(menuItem("Quote"));
    expect($(".pop-preview").textContent).toContain("A quotation, with who said it");
    await choose("Heading 1");
    expect(currentPage().blocks.map((b) => b.kind)).toEqual(["paragraph", "heading"]);
    expect((currentPage().blocks[1] as any).level).toBe(1);
  });
});
