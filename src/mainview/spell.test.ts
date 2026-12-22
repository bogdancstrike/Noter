/** Controls bound to the note (spell.ts): when an undo step is taken, and on which note. */
import { beforeEach, expect, test } from "bun:test";
import { doc, ensureHosts, page } from "../../test/helpers/state-group";
import { liveInput, liveText, colorField, slider } from "./inspector";
import { bindSpell, newSpell } from "./spell";
import { activeNote, edit, file, onNoteChange, state, tabs, undo } from "./state";

ensureHosts();
const title = (value: string) => void (state.doc.title = value);
const fire = (el: HTMLElement, type: string) => el.dispatchEvent(new Event(type));
const put = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  el.value = value;
  fire(el, "input");
};

beforeEach(() => file.openDoc(doc([page("P")], "Start"), `/n/${Math.random()}.noter.html`));

function input(type = "text"): HTMLInputElement {
  const el = document.createElement("input");
  el.type = type;
  return el;
}

const controls: [string, () => HTMLInputElement | HTMLTextAreaElement, string, string][] = [
  ["a text field", () => { const el = input(); bindSpell(el, title); return el; }, "blur", "x"],
  ["the inspector's field", () => liveInput("i", "", title), "blur", "x"],
  ["the inspector's text", () => liveText("t", "", title), "blur", "x"],
  ["the inspector's colour", () => colorField("c", "#000000", title).querySelector("input")!, "change", "#112233"],
  ["the inspector's slider", () => slider("s", 1, 0, 9, 1, (n) => title(String(n))).querySelector("input")!, "change", "5"],
];

for (const [name, make, end, value] of controls) {
  test(`${name}: a visit leaves nothing behind; a spell is one step and undo takes it back`, () => {
    const note = activeNote();
    const el = make();
    fire(el, "focus");
    fire(el, "pointerdown");
    fire(el, "blur");
    expect([note.past.length, note.dirty, note.revision]).toEqual([0, false, note.revision]);
    let heard = 0;
    const stop = onNoteChange(() => (heard += 1));
    put(el, "1".padStart(value.length, value[0]));
    put(el, value);
    expect([note.past.length, note.dirty, heard]).toEqual([1, true, 2]);
    stop();
    fire(el, end);
    put(el, value);
    expect(note.past.length).toBe(2);
    undo();
    undo();
    expect([state.doc.title, note.dirty]).toEqual(["Start", false]);
  });
}

test("an undo or another edit in the middle of a spell: what is typed next is a step of its own", () => {
  const spell = newSpell();
  spell.write(() => title("one"));
  edit((d) => void d.pages[0]!.blocks.pop());
  spell.write(() => title("two"));
  expect(activeNote().past).toHaveLength(3);
  undo();
  undo();
  undo();
  spell.write(() => title("three"));
  undo();
  expect(state.doc.title).toBe("Start");
});

test("a field left after its tab went to the back writes to its own note", () => {
  const first = activeNote();
  const el = input();
  bindSpell(el, (value) => void (first.doc.title = value));
  file.openDoc(doc([page("Q")], "Other"), "/n/other.noter.html");
  const other = activeNote();
  put(el, "late");
  expect([first.dirty, first.past.length, other.dirty, other.past.length]).toEqual([true, 1, false, 0]);
  tabs.select(first.id);
});
