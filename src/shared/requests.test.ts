/** Requests, whole (requests.ts), over a stand-in for the back end: what crosses, in which order, and what the window gets. */
import { expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { completeRequest } from "./requests";
import { toHtml } from "./serialize";
import type { NoterDoc } from "./types";
import type { OpenedOne } from "./wire";

function note(title: string, text = "x"): NoterDoc {
  const doc = emptyDoc(title);
  doc.pages = [newPage("P", [paragraph(text)])];
  return doc;
}
const undated = (html: string) => html.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, "");

/** Answers each step in turn; keeps what was sent. */
function answers(...list: unknown[]) {
  const sent: { method: string; params: any }[] = [];
  return { sent, send: async (method: string, params: unknown) => (sent.push({ method, params }), list.shift()) };
}

test("a request the window has no part in crosses as it is", async () => {
  const { sent, send } = answers({ recent: [], firstRun: false });
  expect(await completeRequest("fileInfo", {}, send)).toEqual({ recent: [], firstRun: false } as never);
  expect(sent).toEqual([{ method: "fileInfo", params: {} }]);
});

test("saving sends the page drawn and the note's title, never the note", async () => {
  const doc = note("A");
  const { sent, send } = answers({ cancelled: false, path: "/a", message: "" }, { cancelled: false, path: null, needsSaveAs: true, message: "" });
  await completeRequest("saveFile", { doc, path: "/a" }, send);
  await completeRequest("saveFile", { doc, path: null }, send);
  expect(undated(sent[0]!.params.html)).toBe(undated(toHtml(doc)));
  expect(sent.map((step) => step.params.doc)).toEqual([{ title: "A" }, { title: "A" }]);
  expect(sent[1]!.params.html).toBeUndefined();
});

test("an opened file's note is read here; one that holds none says so", async () => {
  const { send } = answers(
    { cancelled: false, path: "/a", message: "Opened a", docText: JSON.stringify(note("A")) },
    { cancelled: false, path: "/b", message: "Opened b", docText: "{}" },
    { cancelled: true, path: null, doc: null, message: "No such file" },
  );
  const good = await completeRequest("openFile", { path: "/a" }, send);
  expect([good.doc!.title, good.path, "docText" in good]).toEqual(["A", "/a", false]);
  expect(await completeRequest("openFile", { path: "/b" }, send)).toEqual({ cancelled: true, path: null, doc: null, message: "The file does not carry a Noter document." });
  expect(await completeRequest("openFile", { path: "/c" }, send)).toEqual({ cancelled: true, path: null, doc: null, message: "No such file" });
});

test("several files: the notes in order, and one message for what opened and what did not", async () => {
  const good = (name: string, message?: string): OpenedOne => ({ name, saysWhy: false, path: `/${name}`, docText: JSON.stringify(note(name)), ...(message ? { message } : {}) });
  const bad: OpenedOne = { name: "x.pdf", saysWhy: true, error: "pdftotext is missing" };
  const broken: OpenedOne = { name: "y.html", saysWhy: false, path: "/y", docText: "{}" };
  const message = async (...opened: OpenedOne[]) => (await completeRequest("openFiles", {}, answers({ cancelled: false, opened }).send)).message;
  expect(await message(good("a"))).toBe("Opened a");
  expect(await message(good("a", "Imported a.docx"))).toBe("Imported a.docx");
  expect(await message(good("a", "Imported a.docx"), good("b"))).toBe("Opened 2 notes");
  expect(await message(bad, good("a"), broken)).toBe("Opened a \u00b7 could not read x.pdf (pdftotext is missing), y.html");
  expect(await message(bad, broken)).toBe("Could not read x.pdf (pdftotext is missing), y.html");
  expect(await completeRequest("openFiles", {}, answers({ cancelled: true, opened: [] }).send)).toEqual({ cancelled: true, opened: [], message: "" });
});

test("drafts: read from their files, oldest first, with the format they were saved in; what is no draft is left out", async () => {
  const file = (key: string, savedAt: string, format = "noter") => JSON.stringify({ key, path: null, format, savedAt, doc: note(key) });
  const { send } = answers({ files: [file("late", "2026-02"), "not json", "null", file("early", "2026-01", "csv"), JSON.stringify({ key: "k" })] });
  const { drafts } = await completeRequest("listDrafts", {}, send);
  expect(drafts.map((draft) => [draft.key, draft.format])).toEqual([["early", "csv"], ["late", "noter"]]);
});

test("Replace: planned over each part as it comes, then the notes changed here and sent back written out", async () => {
  const spec = { query: "old", replacement: "new", options: {} } as never;
  const source = (name: string) => ({ path: `/${name}`, title: name, docText: JSON.stringify(note(name, "old words")) });
  const plan = answers({ $plan: { token: 7, total: 2, next: 1, sources: [source("a")] } }, { $plan: { token: 7, total: 2, next: null, sources: [source("b")] } });
  const planned = await completeRequest("planReplaceInFiles", { spec, exclude: [] } as never, plan.send);
  expect(planned.notes.map((entry) => entry.path)).toEqual(["/a", "/b"]);
  expect(plan.sent[1]!.params).toEqual({ $continue: { token: 7, from: 1 } });

  const edits = planned.notes.map((entry) => ({ ...entry, changes: [] })) as never;
  const apply = answers({ $render: [{ index: 0, stamp: "s0", docText: source("a").docText }, { index: 1, stamp: "s1" }] }, { id: "u", applied: [], refused: [] });
  await completeRequest("replaceInFiles", { edits }, apply.send);
  const [first, second] = apply.sent[1]!.params.$rendered;
  expect(first.stamp).toBe("s0");
  expect(first.html).toContain("old words");
  expect(second).toEqual({ index: 1, stamp: "s1", reason: "The file does not carry a Noter document." });
});
