/** appevents.ts: two notes changed together are both told to the plugins. */
import { expect, test } from "bun:test";
import { doc, ensureHosts, page } from "../../test/helpers/state-group";
import { onAppEvent } from "./appevents";
import { changeNote } from "./opennote";
import { activeNote, file } from "./state";

ensureHosts();

test("each changed note is told of once, after its own quiet spell", async () => {
  file.openDoc(doc([page("A")], "A"));
  const a = activeNote();
  changeNote(a, (d) => void (d.title = "A1"));
  file.openDoc(doc([page("B")], "B"));
  const b = activeNote();
  const heard: string[] = [];
  const stop = onAppEvent("change", ({ noteId }) => heard.push(noteId));
  for (const note of [a, b, a, b, b]) changeNote(note, (d) => void (d.title += "x"));
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(heard.sort()).toEqual([a.id, b.id].sort());
  stop();
});
