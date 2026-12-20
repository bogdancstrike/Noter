import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, docWith, fakeApi, fieldOf, type FakeOptions } from "../fakeapi";
import { paragraph } from "../../shared/document";
import { endOfWeek, formatDate, startOfWeek } from "./format";

const setup = (options: FakeOptions = {}) => activateAll(fakeApi(options), plugin);
const now = (format: string) => formatDate(new Date(), format);

describe("date-format plugin", () => {
  test("insert in the default format, then a set one", async () => {
    const api = await setup({ field: fieldOf("", "rich", 0), picks: ["DD/MM/YYYY"] });
    await api.run("date-format.insert");
    expect(api.field!.text).toBe(now("YYYY-MM-DD"));
    await api.run("date-format.default");
    expect(api.settings.get("default", "")).toBe("DD/MM/YYYY");
    expect(api.toasts.at(-1)!.kind).toBe("ok");
    api.field = { kind: "rich", text: "", from: 0, to: 0 };
    await api.run("date-format.insert");
    expect(api.field.text).toBe(now("DD/MM/YYYY"));
  });
  test("insert in a picked or a custom format; custom ones are remembered", async () => {
    const api = await setup({ field: fieldOf("", "code", 0), picks: ["YYYY", "\u0000custom", "\u0000custom", "\u0000custom", null], answers: ["[Q]Q", "YY", null] });
    await api.run("date-format.insert-format");
    expect(api.field!.text).toBe(now("YYYY"));
    await api.run("date-format.insert-format");
    expect(api.field!.text).toBe(now("YYYY") + now("[Q]Q"));
    expect(api.settings.get("formats", [] as string[])).toEqual(["[Q]Q"]);
    await api.run("date-format.insert-format");
    expect(api.settings.get("formats", [] as string[])).toEqual(["YY", "[Q]Q"]);
    await api.run("date-format.insert-format");
    await api.run("date-format.default");
    expect(api.field!.text).toBe(now("YYYY") + now("[Q]Q") + now("YY"));
  });
  test("weeks", async () => {
    const api = await setup({ field: fieldOf("", "code", 0) });
    await api.run("date-format.week");
    await api.run("date-format.week-start");
    await api.run("date-format.week-end");
    expect(api.field!.text).toBe(now("GGGG-[W]WW") + formatDate(startOfWeek(new Date()), "YYYY-MM-DD") + formatDate(endOfWeek(new Date()), "YYYY-MM-DD"));
  });
  test("reformat in a field, and on the page when nothing is focused", async () => {
    const api = await setup({ field: fieldOf("on 2026-12-17"), picks: ["D MMM YYYY", null] });
    await api.run("date-format.reformat");
    expect(api.field!.text).toBe("on 17 Dec 2026");
    await api.run("date-format.reformat");
    const block = paragraph("<i>2026-01-02</i>");
    const { doc } = docWith([block]);
    const page = await setup({ doc, picks: ["DD.MM.YYYY"] });
    await page.run("date-format.reformat");
    expect(block.html).toBe("<i>02.01.2026</i>");
  });
});

describe("date-format settings", () => {
  test("the default format is a text setting that the default-format insert uses", async () => {
    const api = await setup({ field: fieldOf("", "rich", 0) });
    expect(api.settingsSpecs[0]!.fields[0]).toMatchObject({ key: "default", type: "text", default: "YYYY-MM-DD" });
    api.settings.set("default", "YYYY");
    expect(api.settings.get<unknown>("default")).toBe("YYYY");
  });
});
