/**
 * Finding a block by name in the picker: the filter forgives word
 * endings ("drawing" finds Drawing by "draw"), and the picker opens from
 * the menubar's Insert › Find a block… as well as "+" and "/".
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { $, $$, boot, settle, type } from "../../test/app";
import { closeMenus, page } from "../../test/helpers/editor";
import { menuPath } from "../../test/helpers/shell";
import { paragraph } from "../shared/document";
import { matchesWord } from "./dom";
import { currentPage, state } from "./state";

beforeAll(async () => {
  await boot();
});

describe("matchesWord", () => {
  test("a word inside the entry's words, or one of them with an ending", () => {
    expect(matchesWord("drawing canvas excalidraw", "draw")).toBe(true);
    expect(matchesWord("canvas excalidraw sketch draw", "drawing")).toBe(true);
    expect(matchesWord("table grid", "tables")).toBe(true);
    expect(matchesWord("chart", "charts")).toBe(true);
    expect(matchesWord("table grid", "tablet-stand")).toBe(false);
    expect(matchesWord("code", "cod")).toBe(true);
    expect(matchesWord("code", "xyz")).toBe(false);
    // Short words are matched only as they are.
    expect(matchesWord("map", "maps")).toBe(true);
    expect(matchesWord("ab", "abc")).toBe(false);
  });
});

describe("Insert › Find a block…", () => {
  test("opens the picker with its search field, and typing narrows it to the blocks named", async () => {
    const [a] = await page(paragraph("A"));
    state.blockId = a!.id;
    menuPath("Insert", "Find a block…");
    await settle(1);
    const filter = $(".pop .pop__filter") as HTMLInputElement;
    expect(document.activeElement).toBe(filter);
    type(filter, "drawing");
    const shown = $$(".pop [role^=menuitem]").filter((el) => !el.hidden).map((el) => el.querySelector(".pop__label")?.textContent);
    // Drawing, and the diagram that mentions drawings; the one named so is the one Enter takes.
    expect(shown).toContain("Drawing");
    expect(shown.length).toBeLessThanOrEqual(2);
    expect($(".pop .pop__filter").getAttribute("aria-activedescendant")).toBe($$(".pop [role^=menuitem]").find((el) => el.querySelector(".pop__label")?.textContent === "Drawing")!.id);
    type(filter, "mermaid");
    const mermaid = $$(".pop [role^=menuitem]").find((el) => !el.hidden)!;
    mermaid.click();
    await settle(1);
    const added = currentPage().blocks[1]!;
    expect(added.kind === "code" && added.language).toBe("mermaid");
    closeMenus();
  });
});
