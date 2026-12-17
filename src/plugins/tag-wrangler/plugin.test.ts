import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "../../shared/document";
import { activateAll, fakeApi } from "../fakeapi";
import plugin from "./index";

function note() {
  const doc = emptyDoc();
  doc.pages = [newPage("A", [paragraph("#work and #home")]), newPage("B", [paragraph("#work/deep")])];
  return doc;
}

const html = (api: Awaited<ReturnType<typeof setup>>, page: number) => (api.docState.pages[page]!.blocks[0] as { html: string }).html;
const setup = (options: Parameters<typeof fakeApi>[0] = {}) => activateAll(fakeApi({ doc: note(), ...options }), plugin);

describe("tag-wrangler commands", () => {
  test("rename in this note: one undo step", async () => {
    const api = await setup({ picks: ["work", "note"], answers: ["#job"] });
    await api.run("tag-wrangler.rename");
    expect(html(api, 0)).toBe("#job and #home");
    expect(html(api, 1)).toBe("#job/deep");
    expect(api.edits).toBe(1);
    expect(api.replaced).toEqual([]);
  });

  test("rename everywhere also previews the other notes", async () => {
    const api = await setup({ picks: ["home", "all"], answers: ["house"] });
    await api.run("tag-wrangler.rename");
    expect(html(api, 0)).toBe("#work and #house");
    expect(api.replaced).toHaveLength(1);
    expect(api.replaced[0]!.spec.replacement).toBe("#house$1");
    expect(api.replaced[0]!.spec.regex).toBe(true);
    expect(api.replaced[0]!.scope).toBe("everywhere");
  });

  test("rename: cancelled, empty, unchanged, no tags", async () => {
    for (const [picks, answers] of [[[null], []], [["work"], [null]], [["work"], ["  "]], [["work"], ["work"]], [["work", null], ["job"]]] as const) {
      const api = await setup({ picks: [...picks], answers: [...answers] });
      await api.run("tag-wrangler.rename");
      expect(api.edits).toBe(0);
    }
    const none = await activateAll(fakeApi(), plugin);
    await none.run("tag-wrangler.rename");
    expect(none.toasts.pop()?.message).toContain("no tags");
  });

  test("merge one tag into another", async () => {
    const api = await setup({ picks: ["home", "work", "note"] });
    await api.run("tag-wrangler.merge");
    expect(html(api, 0)).toBe("#work and #work");
    const nothing = await setup({ picks: ["home", "work", "note"] });
    nothing.docState.pages = [newPage("only", [paragraph("x")])];
    await nothing.run("tag-wrangler.merge");
    expect(nothing.toasts.pop()?.message).toContain("two tags");
    for (const picks of [[null], ["home", null], ["home", "work", null]]) {
      const api2 = await setup({ picks });
      await api2.run("tag-wrangler.merge");
      expect(api2.edits).toBe(0);
    }
  });

  test("lists", async () => {
    const api = await setup();
    await api.run("tag-wrangler.list");
    expect(api.shown[0]!.title).toBe("Tags (3)");
    expect(api.shown[0]!.content).toContain("#work");
    await api.run("tag-wrangler.page-tags");
    expect(api.shown[1]!.content).toBe("#work\n#home");
    const none = await activateAll(fakeApi(), plugin);
    await none.run("tag-wrangler.list");
    await none.run("tag-wrangler.page-tags");
    expect(none.toasts.map((toast) => toast.message)).toEqual(["This note has no tags yet", "This page has no tags"]);
  });

  test("add and remove a page's tag", async () => {
    const api = await setup({ answers: ["Project/Alpha", "project/alpha", "", null], picks: ["work"] });
    await api.run("tag-wrangler.add");
    expect(api.document.page().properties).toEqual([{ key: "tags", type: "list", value: ["Project/Alpha"] }]);
    await api.run("tag-wrangler.add");
    expect(api.toasts.pop()?.message).toContain("already");
    await api.run("tag-wrangler.add");
    expect(api.toasts.pop()?.kind).toBe("error");
    await api.run("tag-wrangler.add");
    expect(api.edits).toBe(1);
    // "work" is written in the text, so it cannot be taken off here.
    await api.run("tag-wrangler.remove");
    expect(api.toasts.pop()?.message).toContain("written in the page's text");
    const removing = await setup({ picks: ["Project/Alpha"], answers: ["Project/Alpha"] });
    await removing.run("tag-wrangler.add");
    await removing.run("tag-wrangler.remove");
    expect(removing.document.page().properties[0]!.value).toEqual([]);
    expect(removing.edits).toBe(2);
    const cancelled = await setup({ picks: [null] });
    await cancelled.run("tag-wrangler.remove");
    expect(cancelled.edits).toBe(0);
    const none = await activateAll(fakeApi(), plugin);
    await none.run("tag-wrangler.remove");
    expect(none.toasts.pop()?.message).toBe("This page has no tags");
  });
});
