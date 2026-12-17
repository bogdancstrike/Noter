/**
 * workspace.ts: the open notes pushed to the Bun side's workspace index
 * (600 ms after a change, or before any query), and the typed queries.
 * The index is the real one (bun/workspacerpc.ts).
 */
import { afterEach, expect, jest, test } from "bun:test";
import { paragraph } from "../shared/document";
import { backend } from "../../test/fakes/backend";
import { doc, ensureHosts, page } from "../../test/helpers/state-group";
import { activeNote, edit, file, tabs } from "./state";
import {
  flushWorkspace,
  noteKeyOf,
  startWorkspaceSync,
  workspaceActivity,
  workspaceGraph,
  workspaceOccurrences,
  workspacePages,
  workspaceSearch,
  workspaceStats,
} from "./workspace";

ensureHosts();

afterEach(() => {
  jest.useRealTimers();
  backend.reset();
});

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}

const updates = () => backend.callsTo("workspaceUpdate");

test("noteKeyOf names an open note by its session and file", () => {
  expect(noteKeyOf({ id: "s1", path: "/a.noter.html" })).toEqual({ path: "/a.noter.html", noteId: "s1" });
});

test("a query first sends every open note the index has not seen, then answers for them", async () => {
  file.openDoc(doc([page("Alpha", [paragraph("apples and pears")]), page("Beta", [paragraph("see [[Alpha]]")])], "Fruit"));
  const fruit = activeNote();
  const pages = await workspacePages([]);
  expect(updates().map((u) => u.note)).toEqual([{ path: null, noteId: fruit.id }]);
  expect(updates()[0].open).toEqual([fruit.id]);
  expect(pages.map((p) => p.title).sort()).toEqual(["Alpha", "Beta"]);

  // Nothing new: the query only tells the index which notes are open.
  backend.reset();
  const { hits } = await workspaceSearch({ query: "apples" });
  expect(updates()).toEqual([{ note: { path: null, noteId: "" }, doc: null, open: [fruit.id] }]);
  expect(hits.length).toBe(1);

  const graph = await workspaceGraph({ refs: [] });
  expect(graph.nodes.length).toBeGreaterThan(0);
  const stats = await workspaceStats({ refs: [] });
  expect(stats).toBeTruthy();
  const activity = await workspaceActivity();
  expect(activity).toHaveProperty("days");
  const found = await workspaceOccurrences({ note: noteKeyOf(fruit), pageId: fruit.doc.pages[0]!.id }, { text: true });
  expect(found).toHaveProperty("occurrences");
  expect(backend.callsTo("workspaceOccurrences")[0]).toMatchObject({ text: true });
});

test("changes are pushed 600 ms after the last one; closed notes are let go", async () => {
  startWorkspaceSync();
  startWorkspaceSync(); // idempotent
  file.openDoc(doc([page("Gamma")], "Second note"));
  const note = activeNote();
  await flushWorkspace();
  backend.reset();

  jest.useFakeTimers();
  edit((d) => void d.pages[0]!.blocks.push(paragraph("one")));
  jest.advanceTimersByTime(300);
  edit((d) => void d.pages[0]!.blocks.push(paragraph("two"))); // restarts the wait
  jest.advanceTimersByTime(599);
  expect(updates().length).toBe(0);
  jest.advanceTimersByTime(1);
  jest.useRealTimers();
  await settle();
  expect(updates().length).toBe(1); // one push for the burst
  expect(updates()[0].note.noteId).toBe(note.id);
  expect(updates()[0].doc.pages[0].blocks.length).toBe(3);

  // A change still waiting goes at once when a query comes.
  edit((d) => void d.pages[0]!.blocks.push(paragraph("three")));
  await flushWorkspace();
  expect(updates().length).toBe(2);
  await new Promise((r) => setTimeout(r, 650));
  expect(updates().length).toBe(2); // the timer was cancelled

  // Closed: the next query's open list drops it.
  backend.on("confirmDiscard", () => ({ choice: "discard" }));
  await tabs.close(note.id);
  backend.reset();
  await flushWorkspace();
  expect(updates().at(-1)!.open).not.toContain(note.id);
});

test("a push the Bun side refuses is tried again with the next query", async () => {
  file.openDoc(doc([page("Delta")], "Refused"));
  const note = activeNote();
  backend.on("workspaceUpdate", () => {
    throw new Error("index busy");
  });
  await flushWorkspace();
  backend.off("workspaceUpdate");
  backend.calls.length = 0;
  await flushWorkspace();
  expect(updates().map((u) => u.note.noteId)).toContain(note.id);
});

test("a tab handed a new document without a new revision (the welcome note over the blank one) is sent again", async () => {
  file.openDoc(doc([page("Blank")], "Start"));
  const note = activeNote();
  await flushWorkspace();
  backend.calls.length = 0;
  const revision = note.revision;
  note.doc = doc([page("Cover"), page("Overview"), page("Network")], "Welcome");
  expect(note.revision).toBe(revision);
  const pages = await workspacePages([{ kind: "note", note: noteKeyOf(note) }]);
  expect(updates().map((u) => u.note.noteId)).toContain(note.id);
  expect(pages.map((p) => p.title).sort()).toEqual(["Cover", "Network", "Overview"]);
});
