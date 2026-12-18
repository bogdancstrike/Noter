/** Choosing a page or a note while Documentation or Settings is open shows it: they step aside. */
import { beforeAll, describe, expect, test } from "bun:test";
import { boot, settle } from "../../../test/app";
import { newPage } from "../../shared/document";
import { closeDocs, docsOpen, openDocs } from "../docsview";
import { openSettings, settingsOpen } from "../settingsview";
import { currentPage, edit, pages, state } from "../state";

beforeAll(boot);

describe("leaving Documentation by choosing a page", () => {
  test("a page chosen anywhere (pages.select: explorer, tabs, links) closes Documentation and Settings", async () => {
    const before = currentPage().id;
    let other = "";
    edit((doc) => {
      const page = newPage("Elsewhere");
      doc.pages.push(page);
      other = page.id;
    });
    openDocs();
    await settle();
    expect(docsOpen()).toBe(true);
    pages.select(other);
    await settle();
    expect(docsOpen()).toBe(false);
    expect(state.pageId).toBe(other);
    openSettings();
    await settle();
    pages.select(before);
    await settle();
    expect(settingsOpen()).toBe(false);
    // Choosing the page already in front still shows it.
    openDocs();
    pages.select(before);
    expect(docsOpen()).toBe(false);
    closeDocs();
  });
});
