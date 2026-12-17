import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "../../shared/document";
import { activateAll, fakeApi } from "../fakeapi";
import plugin from "./index";

function note() {
  const doc = emptyDoc();
  doc.pages = [newPage("Here", [paragraph("#work start")]), newPage("There", [paragraph("#work more")]), newPage("Else", [paragraph("x")])];
  return doc;
}

describe("random-note commands", () => {
  test("a random page is never the one in front", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    for (let i = 0; i < 10; i++) {
      const before = api.pageId;
      await api.run("random-note.page");
      expect(api.pageId).not.toBe(before);
    }
    const lonely = await activateAll(fakeApi(), plugin);
    await lonely.run("random-note.page");
    expect(lonely.toasts.pop()?.message).toContain("no other page");
  });

  test("a random page with a tag", async () => {
    const api = await activateAll(fakeApi({ doc: note() }), plugin);
    await api.run("random-note.tagged");
    expect(api.document.page().title).toBe("There");
    await api.run("random-note.tagged");
    expect(api.document.page().title).toBe("Here");
    const none = await activateAll(fakeApi({ doc: note(), picks: ["nope", null] }), plugin);
    await none.run("random-note.tagged");
    expect(none.toasts.pop()?.message).toContain("#nope");
    await none.run("random-note.tagged");
    expect(none.visited).toEqual([]);
    const untagged = await activateAll(fakeApi(), plugin);
    await untagged.run("random-note.tagged");
    expect(untagged.toasts.pop()?.message).toContain("no tags");
  });

  test("a random note from the vault, not the one open", async () => {
    const vault = [
      { path: "/v/open.noter.html", name: "open.noter.html", kind: "note" },
      { path: "/v/other.md", name: "other.md", kind: "markdown" },
    ];
    const api = await activateAll(fakeApi({ vault, recent: ["/v/open.noter.html"] }), plugin);
    await api.run("random-note.vault");
    expect(api.opened).toEqual(["/v/other.md"]);
    const empty = await activateAll(fakeApi(), plugin);
    await empty.run("random-note.vault");
    expect(empty.toasts.pop()?.message).toContain("No notes");
  });
});
