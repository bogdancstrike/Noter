import { describe, expect, test } from "bun:test";
import { newFolder, newPage } from "../../shared/document";
import { isoDate } from "../../shared/templatekit";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";
import { emptyDoc } from "../../shared/document";
import plugin from "./index";
import { shiftDay } from "./days";

const today = isoDate(new Date());
const yesterday = isoDate(shiftDay(new Date(), -1));
const tomorrow = isoDate(shiftDay(new Date(), 1));

function setup(titles: string[], options: Parameters<typeof fakeApi>[0] = {}) {
  const doc = emptyDoc();
  doc.pages = titles.map((title) => (title === "Journal" ? newFolder("Journal", "Journal") : newPage(title)));
  return activateAll(fakeApi({ doc, ...options }), plugin);
}

describe("daily-notes commands", () => {
  test("previous and next from a day page, and from another page (today)", async () => {
    const api = await setup(["Notes", "2020-01-01", "2020-01-05", "2999-01-01"]);
    api.pageId = api.docState.pages[2]!.id;
    await api.run("daily-notes.previous");
    expect(api.document.page().title).toBe("2020-01-01");
    await api.run("daily-notes.previous");
    expect(api.toasts.pop()?.message).toBe("No earlier daily note");
    await api.run("daily-notes.next");
    expect(api.document.page().title).toBe("2020-01-05");
    api.pageId = api.docState.pages[0]!.id;
    await api.run("daily-notes.next");
    expect(api.document.page().title).toBe("2999-01-01");
    await api.run("daily-notes.next");
    expect(api.toasts.pop()?.message).toBe("No later daily note");
  });

  test("open for a day: existing, under Journal, and with a new Journal", async () => {
    const api = await setup(["Notes", yesterday]);
    await api.run("daily-notes.open-day"); // "today" by default: made, with a Journal
    expect(api.docState.pages.map((page) => page.title)).toEqual(["Notes", yesterday, "Journal", today]);
    expect(api.edits).toBe(1);
    api.pageId = api.docState.pages[0]!.id;
    await api.run("daily-notes.tomorrow");
    expect(api.docState.pages.map((page) => page.title)).toContain(tomorrow);
    expect(api.edits).toBe(2);
    const opened = await setup(["Notes", yesterday], { answers: ["yesterday"] });
    await opened.run("daily-notes.open-day");
    expect(opened.document.page().title).toBe(yesterday);
    expect(opened.edits).toBe(0);
  });

  test("bad and cancelled days", async () => {
    const api = await setup(["Notes"], { answers: ["someday", null] });
    await api.run("daily-notes.open-day");
    expect(api.toasts.pop()?.kind).toBe("error");
    await api.run("daily-notes.open-day");
    expect(api.edits).toBe(0);
  });

  test("link to a day page", async () => {
    const api = await setup(["Journal", today], { field: fieldOf("", "rich", 0), answers: ["today", "tomorrow", "today"] });
    api.docState.pages[1]!.level = 1;
    await api.run("daily-notes.link-day");
    expect(api.field!.text).toContain(`#${api.docState.pages[1]!.id}`);
    await api.run("daily-notes.link-day");
    expect(api.toasts.pop()?.message).toContain("no daily note");
    api.field = null;
    await api.run("daily-notes.link-day");
    expect(api.toasts.pop()?.message).toContain("caret");
    const cancelled = await setup(["Notes"], { answers: [null] });
    await cancelled.run("daily-notes.link-day");
    expect(cancelled.toasts).toEqual([]);
  });
});
