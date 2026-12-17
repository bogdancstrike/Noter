import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, settle, type } from "../../test/app";
import { blockEl, chooseMenu, menuItem, openPageWith } from "../../test/helpers/blockviews";
import { findBlock, paragraph, sequenceBlock } from "../shared/document";
import { blankSequence, emptySequence, makeActor, makeDivider, makeFragment, makeMessage, makeNote, makeSection } from "../shared/sequence";
import type { SequenceBlock, SequenceDiagram, SequenceFragment, SequenceMessage, SequenceNote } from "../shared/types";
import { runCommand } from "./commands";
import { activeNote, state } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const pop of $$(".pop")) pop.remove();
  backend.reset();
});

function live(id: string): SequenceDiagram {
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "sequence") throw new Error("sequence gone");
  return site.block.sequence;
}

const el = (block: SequenceBlock) => blockEl(block.id);
const btn = (root: HTMLElement, text: string) => ($$("button", root) as HTMLButtonElement[]).find((b) => b.textContent?.trim() === text || b.title === text)!;
const steps = (block: SequenceBlock) => $$(".seq__steps > .seq__step, .seq__steps > .seq__fragment", el(block));
const actors = (block: SequenceBlock) => $$(".seq__actor", el(block));

test("Insert › Sequence diagram draws two lifelines and a call, with the panel under it", async () => {
  await openPageWith([paragraph("intro")], "Seq insert");
  runCommand("menu.insert.sequence-diagram");
  await settle();
  const page = state.doc.pages.find((p) => p.id === state.pageId)!;
  const block = page.blocks.find((b) => b.kind === "sequence") as SequenceBlock;
  expect(block).toBeDefined();
  expect($(".dgm__canvas svg", el(block))).toBeDefined();
  expect($$(".blk__hint", el(block)).at(-1)!.textContent).toBe("2 lifelines, 2 messages");
  expect(actors(block).length).toBe(2);
  expect(steps(block).map((s) => $(".seq__kind", s).textContent)).toEqual(["Message", "Message"]);
});

test("an empty diagram asks for a lifeline, then for a first step", async () => {
  const block = sequenceBlock(blankSequence());
  await openPageWith([block], "Seq empty");
  expect(el(block).textContent).toContain("Add a lifeline first: a message needs two ends.");
  expect($$(".blk__hint", el(block)).at(-1)!.textContent).toBe("0 lifelines, 0 messages");
  // Add a step with no lifelines: a message with no ends, a note over no one.
  click(btn(el(block), "Add a step"));
  chooseMenu("Note");
  await settle();
  expect((live(block.id).steps[0] as SequenceNote).over).toEqual([]);
  click(btn(el(block), "Add a step"));
  chooseMenu("Message");
  await settle();
  expect(live(block.id).steps[1]).toMatchObject({ kind: "message", from: "", to: "" });
  live(block.id).steps.length = 0;

  click(btn(el(block), "+ Lifeline"));
  await settle();
  expect(live(block.id).actors.map((a) => a.name)).toEqual(["Participant 1"]);
  expect(el(block).textContent).toContain("No steps yet. Add a message to start the conversation.");
  expect($$(".blk__hint", el(block)).at(-1)!.textContent).toBe("1 lifeline, 0 messages");
  click(btn(el(block), "+ Lifeline"));
  await settle();
  expect(live(block.id).actors.map((a) => a.name)).toEqual(["Participant 1", "Participant 2"]);
  expect(live(block.id).actors[1]!.color).not.toBe(live(block.id).actors[0]!.color);
});

test("the bar: Activations, Numbered, spacing and caption", async () => {
  const block = sequenceBlock(emptySequence());
  await openPageWith([block], "Seq bar");
  click(btn(el(block), "Activations"));
  await settle();
  expect(live(block.id).activations).toBe(false);
  click(btn(el(block), "Numbered"));
  await settle();
  expect(live(block.id).numbered).toBe(true);
  expect(btn(el(block), "Numbered").classList.contains("btn--on")).toBe(true);

  const spacing = $(".pic__range", el(block)) as HTMLInputElement;
  const before = $(".dgm__canvas", el(block)).innerHTML;
  spacing.value = "300";
  spacing.dispatchEvent(new Event("input"));
  expect(live(block.id).spacing).toBe(300);
  expect($(".dgm__canvas", el(block)).innerHTML).not.toBe(before);
  const past = activeNote().past.length;
  spacing.dispatchEvent(new Event("change"));
  await settle();
  expect(activeNote().past.length).toBe(past); // commit, no new snapshot

  type($(".dgm__caption", el(block)) as HTMLInputElement, "Login flow");
  expect((findBlock(state.doc, block.id)!.block as SequenceBlock).caption).toBe("Login flow");
});

test("lifelines: colour, name, kind, move left and right, remove", async () => {
  const sequence = emptySequence();
  sequence.actors.push(makeActor({ name: "DB" }));
  const block = sequenceBlock(sequence);
  await openPageWith([block], "Seq actors");
  const row = (at: number) => actors(block)[at]!;

  const colour = $("input[type=color]", row(0)) as HTMLInputElement;
  colour.value = "#ff0000";
  colour.dispatchEvent(new Event("input"));
  expect(live(block.id).actors[0]!.color).toBe("#ff0000");
  colour.dispatchEvent(new Event("change"));

  const name = $(".seq__text--name", row(0)) as HTMLInputElement;
  const past = activeNote().past.length;
  name.dispatchEvent(new FocusEvent("focus"));
  name.value = "Browser";
  name.dispatchEvent(new Event("input"));
  expect(live(block.id).actors[0]!.name).toBe("Browser");
  expect($(".dgm__canvas", el(block)).innerHTML).toContain("Browser");
  name.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect(activeNote().past.length).toBe(past + 1);

  type($("select", row(1)) as HTMLSelectElement, "actor");
  await settle();
  expect(live(block.id).actors[1]!.kind).toBe("actor");

  expect(btn(row(0), "Move this lifeline left").disabled).toBe(true);
  expect(btn(row(2), "Move this lifeline right").disabled).toBe(true);
  click(btn(row(0), "Move this lifeline right"));
  await settle();
  expect(live(block.id).actors.map((a) => a.name)).toEqual(["Service", "Browser", "DB"]);
  click(btn(row(2), "Move this lifeline left"));
  await settle();
  expect(live(block.id).actors.map((a) => a.name)).toEqual(["Service", "DB", "Browser"]);

  // Removing a lifeline takes its messages with it.
  click(btn(row(0), "Remove this lifeline, and everything on it"));
  await settle();
  expect(live(block.id).actors.map((a) => a.name)).toEqual(["DB", "Browser"]);
  expect(live(block.id).steps.length).toBe(0);
});

test("a message: ends, words, arrow kind, activate and return; a message to itself loops", async () => {
  const block = sequenceBlock(emptySequence());
  await openPageWith([block], "Seq message");
  const [client, service] = live(block.id).actors;
  const row = () => steps(block)[0]!;
  const selects = () => $$("select", row()) as HTMLSelectElement[];

  type(selects()[1]!, client!.id);
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).to).toBe(client!.id);
  expect($(".seq__arrow", row()).textContent).toBe("↺");
  type(selects()[0]!, service!.id);
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).from).toBe(service!.id);
  expect($(".seq__arrow", row()).textContent).toBe("→");

  const label = $(".seq__text", row()) as HTMLInputElement;
  label.dispatchEvent(new FocusEvent("focus"));
  label.value = "login()";
  label.dispatchEvent(new Event("input"));
  label.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).label).toBe("login()");

  type(selects()[2]!, "async");
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).arrow).toBe("async");

  click(btn(row(), "Activate"));
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).activate).toBe(false);
  click(btn(row(), "Return"));
  await settle();
  expect((live(block.id).steps[0] as SequenceMessage).deactivate).toBe(true);
});

test("steps move up and down and are deleted", async () => {
  const block = sequenceBlock(emptySequence());
  await openPageWith([block], "Seq move");
  const labels = () => live(block.id).steps.map((s) => (s as SequenceMessage).label);
  expect(btn(steps(block)[0]!, "Move up").disabled).toBe(true);
  expect(btn(steps(block)[1]!, "Move down").disabled).toBe(true);
  click(btn(steps(block)[0]!, "Move down"));
  await settle();
  expect(labels()).toEqual(["response", "request"]);
  click(btn(steps(block)[1]!, "Move up"));
  await settle();
  expect(labels()).toEqual(["request", "response"]);
  click(btn(steps(block)[1]!, "Delete"));
  await settle();
  expect(labels()).toEqual(["request"]);
});

test("Add a step offers a message, a note, a divider and every kind of frame", async () => {
  const block = sequenceBlock(emptySequence());
  await openPageWith([block], "Seq add");
  const add = () => click(btn(el(block), "Add a step"));
  add();
  expect(menuItem("Loop")).not.toBeNull();
  chooseMenu("Message");
  await settle();
  const sequence = live(block.id);
  expect(sequence.steps[2]).toMatchObject({ kind: "message", from: sequence.actors[0]!.id, to: sequence.actors[1]!.id });
  add();
  chooseMenu("Note");
  await settle();
  expect(live(block.id).steps[3]).toMatchObject({ kind: "note", over: [sequence.actors[0]!.id] });
  add();
  chooseMenu("Divider");
  await settle();
  expect(live(block.id).steps[4]!.kind).toBe("divider");
  add();
  chooseMenu("Loop");
  await settle();
  expect(live(block.id).steps[5]).toMatchObject({ kind: "fragment", frame: "loop" });
  expect($$(".blk__hint", el(block)).at(-1)!.textContent).toBe("2 lifelines, 3 messages");
});

test("a note: which side, over whom, and what it says", async () => {
  const sequence = emptySequence();
  const [a, b] = sequence.actors;
  sequence.steps = [makeNote({ over: [a!.id], side: "right", text: "hi" })];
  const block = sequenceBlock(sequence);
  await openPageWith([block], "Seq note");
  const row = () => steps(block)[0]!;
  const note = () => live(block.id).steps[0] as SequenceNote;
  expect($$("select", row()).length).toBe(2);

  type($$("select", row())[1] as HTMLSelectElement, b!.id);
  await settle();
  expect(note().over).toEqual([b!.id]);

  type($$("select", row())[0] as HTMLSelectElement, "over");
  await settle();
  expect(note().side).toBe("over");
  expect($$("select", row()).length).toBe(3);
  type($$("select", row())[2] as HTMLSelectElement, a!.id);
  await settle();
  expect(note().over).toEqual([b!.id, a!.id]);
  type($$("select", row())[1] as HTMLSelectElement, a!.id);
  await settle();
  expect(note().over).toEqual([a!.id, a!.id]);

  type($$("select", row())[0] as HTMLSelectElement, "left");
  await settle();
  expect(note()).toMatchObject({ side: "left", over: [a!.id] });

  const text = $(".seq__text", row()) as HTMLInputElement;
  text.value = "remember";
  text.dispatchEvent(new Event("input"));
  expect(note().text).toBe("remember");
});

test("a divider's words, and a frame: kind, words, branches and steps inside", async () => {
  const sequence = emptySequence();
  const inner = makeMessage({ from: sequence.actors[0]!.id, to: sequence.actors[1]!.id, label: "inner" });
  const alt = makeFragment({ frame: "alt" });
  alt.sections[0]!.steps.push(inner);
  sequence.steps = [makeDivider("phase"), alt, makeFragment({ frame: "opt", sections: [makeSection()] })];
  const block = sequenceBlock(sequence);
  await openPageWith([block], "Seq frame");
  const frameOf = () => live(block.id).steps[1] as SequenceFragment;

  const divider = $(".seq__text", steps(block)[0]!) as HTMLInputElement;
  divider.value = "later";
  divider.dispatchEvent(new Event("input"));
  expect((live(block.id).steps[0] as { label: string }).label).toBe("later");

  const frame = steps(block)[1]!;
  expect(frame.classList.contains("seq__fragment")).toBe(true);
  expect($$(".seq__guard .seq__kind", frame).map((k) => k.textContent)).toEqual(["when", "else"]);
  type($("select", $(".seq__step--frame", frame)) as HTMLSelectElement, "par");
  await settle();
  expect(frameOf().frame).toBe("par");

  const words = $(".seq__step--frame .seq__text", steps(block)[1]!) as HTMLInputElement;
  words.value = "retry";
  words.dispatchEvent(new Event("input"));
  expect(frameOf().label).toBe("retry");
  const guard = $(".seq__guard .seq__text", steps(block)[1]!) as HTMLInputElement;
  guard.value = "ok";
  guard.dispatchEvent(new Event("input"));
  expect(frameOf().sections[0]!.label).toBe("ok");

  click(btn($(".seq__step--frame", steps(block)[1]!), "+ Branch"));
  await settle();
  expect(frameOf().sections.length).toBe(3);
  click($$(".seq__guard button[title='Remove this branch']", steps(block)[1]!)[2]!);
  await settle();
  expect(frameOf().sections.length).toBe(2);
  // A frame with one branch cannot lose it.
  expect($$(".seq__guard button[title='Remove this branch']", steps(block)[2]!).length).toBe(0);

  // + Step inside a branch adds there.
  click(btn($$(".seq__guard", steps(block)[1]!)[1]!, "+ Step"));
  chooseMenu("Message");
  await settle();
  expect(frameOf().sections[1]!.steps.length).toBe(1);

  // A step inside a frame moves within its branch.
  const nested = $$(".seq__section", steps(block)[1]!)[0]!;
  expect(btn($(".seq__step", nested), "Move up").disabled).toBe(true);
  click(btn($(".seq__step", nested), "Delete"));
  await settle();
  expect(frameOf().sections[0]!.steps.length).toBe(0);

  // Frames move like any step.
  click(btn($(".seq__step--frame", steps(block)[1]!), "Move up"));
  await settle();
  expect(live(block.id).steps.map((s) => s.kind)).toEqual(["fragment", "divider", "fragment"]);
});

test("pointing at a step, from the panel or the drawing, rings it; a click in a control does not", async () => {
  const block = sequenceBlock(emptySequence());
  await openPageWith([block], "Seq pick");
  const id = live(block.id).steps[0]!.id;
  click($(".seq__kind", steps(block)[0]!));
  await settle();
  expect(steps(block)[0]!.classList.contains("seq__step--on")).toBe(true);
  expect($(".dgm__canvas", el(block)).innerHTML).toContain(`data-step="${id}"`);
  // Again: off.
  click($(".seq__kind", steps(block)[0]!));
  await settle();
  expect(steps(block)[0]!.classList.contains("seq__step--on")).toBe(false);
  // A click in the row's own field is the field's.
  click($(".seq__text", steps(block)[0]!));
  await settle();
  expect(steps(block)[0]!.classList.contains("seq__step--on")).toBe(false);

  // From the drawing.
  const target = $(`.dgm__canvas [data-step="${id}"]`, el(block));
  click(target);
  await settle();
  expect(steps(block)[0]!.classList.contains("seq__step--on")).toBe(true);
  click($(`.dgm__canvas [data-step="${id}"]`, el(block)));
  await settle();
  expect(steps(block)[0]!.classList.contains("seq__step--on")).toBe(false);
  // A click on the drawing away from any step does nothing.
  click($(".dgm__canvas", el(block)));

  // A frame rings as a whole.
  const frame = makeFragment({ frame: "loop" });
  const { edit } = await import("./state");
  edit(() => void live(block.id).steps.push(frame), "doc");
  click($(".seq__step--frame .seq__kind", el(block)));
  await settle();
  expect($(".seq__fragment", el(block)).classList.contains("seq__fragment--on")).toBe(true);
  // The picked step deleted: the ring goes with it.
  edit(() => void live(block.id).steps.pop(), "doc");
  await settle();
  expect($$(".seq__step--on, .seq__fragment--on", el(block)).length).toBe(0);
});
