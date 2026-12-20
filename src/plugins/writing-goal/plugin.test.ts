import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "../../shared/document";
import { activateAll, fakeApi } from "../fakeapi";
import { progress, statusText, wordsIn } from "./goal";
import plugin from "./index";

function doc(words: number) {
  const note = emptyDoc("n");
  note.pages = [newPage("A", [paragraph(Array(words).fill("word").join(" "))]), newPage("B", [paragraph("one two")])];
  return note;
}

describe("writing goal", () => {
  test("progress is capped at 100% and the goal is at least one word", () => {
    expect(progress(250, 1000)).toEqual({ words: 250, goal: 1000, percent: 25, reached: false });
    expect(progress(1200, 1000).percent).toBe(100);
    expect(progress(5, 0).goal).toBe(1);
    expect(statusText(250, 1000)).toBe("25% of 1,000 words");
    expect(statusText(1000, 1000)).toBe("\u2713 1,000 / 1,000 words");
  });

  test("counts the note or one page", () => {
    const note = doc(10);
    expect(wordsIn(note, "page", note.pages[1]!.id)).toBe(2);
    expect(wordsIn(note, "note", "")).toBe(12);
    expect(wordsIn(note, "page", "gone")).toBe(0);
  });
});

describe("writing goal plugin", () => {
  test("settings section, status item following them, and a command to set the target", async () => {
    const api = await activateAll(fakeApi({ doc: doc(100), answers: ["200"] }), plugin);
    expect(api.settingsSpecs[0]!.fields.map((field) => [field.key, field.type, field.default])).toEqual([
      ["enabled", "toggle", false],
      ["goal", "number", 1000],
      ["scope", "select", "note"],
    ]);
    const item = api.statusItems[0]!;
    // Off until turned on: nothing in the status bar.
    expect(item.text()).toBeNull();
    api.settings.set("enabled", true);
    expect(item.text()).toBe("10% of 1,000 words");
    await api.run("writing-goal.set");
    expect(api.settings.get<unknown>("goal")).toBe(200);
    expect(item.text()).toBe("51% of 200 words");
    api.settings.set("scope", "page");
    expect(item.text()).toBe("50% of 200 words");
    expect(typeof item.title === "function" ? item.title() : item.title).toContain("this page");
    api.settings.set("enabled", false);
    expect(item.text()).toBeNull();
  });

  test("a bad target is refused; reaching the goal is said once", async () => {
    const api = await activateAll(fakeApi({ doc: doc(30), answers: ["lots", "20"] }), plugin);
    await api.run("writing-goal.set");
    expect(api.toasts.at(-1)?.kind).toBe("error");
    expect(api.settings.get<unknown>("goal")).toBe(1000);
    await api.run("writing-goal.set");
    expect(api.settings.get<unknown>("enabled")).toBe(true);
    api.emit("change", { noteId: "n1", path: null });
    api.emit("change", { noteId: "n1", path: null });
    expect(api.toasts.filter((toast) => toast.message.startsWith("Writing goal reached"))).toHaveLength(1);
  });
});
