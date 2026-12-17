import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";
import { paragraph } from "../../shared/document";
import { isoDay } from "./parse";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);
const today = () => isoDay(new Date());

describe("natural-dates plugin", () => {
  test("converts the selected words", async () => {
    const api = await setup({ field: fieldOf(" today ", "rich") });
    await api.run("natural-dates.convert");
    expect(api.field!.text).toBe(` ${today()} `);
    const bad = await setup({ field: fieldOf("someday") });
    await bad.run("natural-dates.convert");
    expect(bad.toasts[0]!.kind).toBe("error");
  });
  test("inserts a date from a prompt, remembering the words", async () => {
    const api = await setup({ field: fieldOf("", "rich", 0), answers: ["today", null, "  ", "never"] });
    await api.run("natural-dates.insert");
    expect(api.field!.text).toBe(today());
    expect(api.settings.get("last", "")).toBe("today");
    await api.run("natural-dates.insert");
    await api.run("natural-dates.insert");
    await api.run("natural-dates.insert");
    expect(api.toasts.at(-1)!.kind).toBe("error");
  });
  test("@dates on the whole page when nothing is focused", async () => {
    const block = paragraph("Due <b>@today</b>");
    const { doc } = docWith([block]);
    const api = await setup({ doc });
    await api.run("natural-dates.at-dates");
    expect(block.html).toBe(`Due <b>${today()}</b>`);
    expect(api.edits).toBe(1);
  });
});
