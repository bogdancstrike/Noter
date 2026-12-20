import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph, quote } from "../../shared/document";
import type { BlockContext } from "../../mainview/plugins/api";
import type { PluginBlock } from "../../shared/types";
import { activateAll, fakeApi } from "../fakeapi";
import { calloutHtml, calloutMarkdown, calloutOf, calloutsFromQuotes, calloutText, TYPE, type Callout } from "./callout";
import plugin from "./index";

function ctxFor(data: Callout) {
  const el = document.createElement("div");
  const changes: Callout[] = [];
  let current = data;
  const apply = (next: Callout | ((d: Callout) => Callout | void)) => {
    const made = typeof next === "function" ? (next as (d: Callout) => Callout | void)(structuredClone(current)) : next;
    if (made) current = made;
    changes.push(current);
  };
  const ctx: BlockContext<Callout> = { id: "b1", type: TYPE, data, el, update: apply, set: apply, select() {} };
  return { ctx, el, changes };
}

describe("callout data", () => {
  test("anything malformed reads as an empty note callout", () => {
    expect(calloutOf(null)).toEqual({ tone: "note", title: "", body: "" });
    expect(calloutOf({ tone: "shout", title: 3, body: "x" })).toEqual({ tone: "note", title: "", body: "x" });
    expect(calloutOf([1])).toEqual({ tone: "note", title: "", body: "" });
  });

  test("text, printed HTML (escaped, styled in place) and Markdown", () => {
    const data = { tone: "warning", title: "Mind <this>", body: "line one\nline two\n\nsecond para" };
    expect(calloutText(data)).toBe("Mind <this>\nline one\nline two\n\nsecond para");
    const html = calloutHtml(data);
    expect(html).toContain("noter-callout--warning");
    expect(html).toContain("Mind &lt;this&gt;");
    expect(html).toContain("line one<br>line two");
    expect(html).toContain("border-left:4px solid");
    expect(calloutMarkdown(data)).toBe("> [!warning] Mind <this>\n> line one\n> line two\n>\n> second para");
    expect(calloutMarkdown({ tone: "tip", title: "", body: "" })).toBe("> [!tip]");
    // An untitled callout prints its kind as the title.
    expect(calloutHtml({ tone: "danger", title: "", body: "" })).toContain("<b>Danger</b>");
  });

  test("imported Markdown callouts (quotes cited with a type) become callouts; other quotes stay", () => {
    const doc = emptyDoc("n");
    doc.pages = [newPage("P", [quote("be careful<br>really", "Warning"), quote("To be or not", "Hamlet"), paragraph("x")])];
    const kept = doc.pages[0]!.blocks[0]!.id;
    expect(calloutsFromQuotes(doc)).toBe(1);
    const [made, other] = doc.pages[0]!.blocks as [PluginBlock, { kind: string }];
    expect(made.kind).toBe("plugin");
    expect(made.id).toBe(kept);
    expect(made.type).toBe(TYPE);
    expect(made.data).toEqual({ tone: "warning", title: "", body: "be careful\nreally" });
    expect(made.text).toBe("be careful\nreally");
    expect(other.kind).toBe("quote");
  });
});

describe("callout plugin", () => {
  test("registers the block in Text, its style, a command with a key, and the after-open transform", async () => {
    const api = await activateAll(fakeApi(), plugin);
    expect(api.blocks.map((block) => [block.id, block.title, block.group])).toEqual([["callout", "Callout", "Text"]]);
    expect(api.blocks[0]!.create()).toEqual({ tone: "note", title: "", body: "" });
    expect(api.styles.join("")).toContain(".callout--warning");
    expect(api.commandsById.get("callout.insert")?.keys).toBe("Mod+Alt+Shift+C");
    expect(api.transforms.map((entry) => entry.name)).toEqual(["after-open"]);
  });

  test("draws an editable box: typing sets, the kind button updates and cycles", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const spec = api.blocks[0]!;
    const { ctx, el, changes } = ctxFor({ tone: "note", title: "T", body: "B" });
    spec.render(ctx);
    const title = el.querySelector<HTMLInputElement>(".callout__title")!;
    const body = el.querySelector<HTMLTextAreaElement>(".callout__body")!;
    expect(title.value).toBe("T");
    expect(body.value).toBe("B");
    title.value = "New";
    title.dispatchEvent(new Event("input"));
    body.value = "Words";
    body.dispatchEvent(new Event("input"));
    el.querySelector<HTMLButtonElement>(".callout__tone")!.click();
    expect(changes.at(-1)).toEqual({ tone: "tip", title: "New", body: "Words" });
  });

  test("its menu offers the four kinds, the one in use checked", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const { ctx, changes } = ctxFor({ tone: "danger", title: "", body: "" });
    const entries = api.blocks[0]!.menu!(ctx).filter((entry) => !entry.separator);
    expect(entries.map((entry) => [entry.label, !!entry.checked])).toEqual([
      ["Note", false],
      ["Tip", false],
      ["Warning", false],
      ["Danger", true],
    ]);
    await entries[1]!.run!();
    expect(changes.at(-1)?.tone).toBe("tip");
  });

  test("Insert a callout: the picked kind, with the selected words as its text", async () => {
    const api = await activateAll(fakeApi({ picks: ["warning"], field: { kind: "rich", text: "hello", from: 0, to: 5 } }), plugin);
    await api.run("callout.insert");
    const inserted = api.docState.pages[0]!.blocks.find((block) => block.kind === "plugin") as PluginBlock;
    expect(inserted.type).toBe(TYPE);
    expect(inserted.data).toEqual({ tone: "warning", title: "", body: "hello" });
  });

  test("the after-open transform touches only imports (no path)", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const transform = api.transforms[0]!.transform as (doc: ReturnType<typeof emptyDoc>, info: { path: string | null; format: string }) => void;
    const doc = emptyDoc("n");
    doc.pages = [newPage("P", [quote("x", "Note")])];
    transform(doc, { path: "/notes/a.noter.html", format: "noter" });
    expect(doc.pages[0]!.blocks[0]!.kind).toBe("quote");
    transform(doc, { path: null, format: "noter" });
    expect(doc.pages[0]!.blocks[0]!.kind).toBe("plugin");
  });
});
