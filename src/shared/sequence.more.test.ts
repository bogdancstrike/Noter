import { describe, expect, test } from "bun:test";
import {
  blankSequence,
  columnsOf,
  emptySequence,
  layoutSequence,
  makeActor,
  makeDivider,
  makeFragment,
  makeMessage,
  makeNote,
  makeSection,
  ownerOf,
  removeActor,
  renderSequence,
  stepById,
  walkSteps,
} from "./sequence";
import type { ActorKind, SequenceDiagram } from "./types";

function three(): { seq: SequenceDiagram; a: string; b: string; c: string } {
  const seq = blankSequence();
  const a = makeActor({ id: "a", name: "Alice" });
  const b = makeActor({ id: "b", name: "Bob", color: "#0891b2" });
  const c = makeActor({ id: "c", name: "Carol" });
  seq.actors = [a, b, c];
  return { seq, a: a.id, b: b.id, c: c.id };
}

describe("sequence model", () => {
  test("a blank sequence has no actors or steps and default settings", () => {
    expect(blankSequence()).toEqual({ actors: [], steps: [], spacing: 170, activations: true, numbered: false, background: "#ffffff" });
  });

  test("a divider carries its label and a fresh id", () => {
    const one = makeDivider("Later");
    expect(one).toMatchObject({ kind: "divider", label: "Later" });
    expect(makeDivider().id).not.toBe(one.id);
  });

  test("an alt fragment starts with a condition and an else; others with one empty section", () => {
    expect(makeFragment().sections.map((section) => section.label)).toEqual(["condition", "else"]);
    const loop = makeFragment({ frame: "loop", label: "each item" });
    expect(loop.sections.map((section) => section.label)).toEqual([""]);
    expect(loop.label).toBe("each item");
  });

  test("ownerOf and stepById find steps nested in fragments", () => {
    const inner = makeMessage({ id: "m-inner", from: "a", to: "b" });
    const nested = makeFragment({ id: "f2", frame: "opt", sections: [makeSection({ steps: [inner] })] });
    const outer = makeFragment({ id: "f1", frame: "loop", sections: [makeSection({ steps: [makeNote({ id: "n1", over: ["a"] })] }), makeSection({ steps: [nested] })] });
    const top = [makeMessage({ id: "m-top" }), outer];
    expect(ownerOf(top, "m-inner")).toBe(nested.sections[0]!.steps);
    expect(ownerOf(top, "m-top")).toBe(top);
    expect(ownerOf(top, "nope")).toBeNull();
    expect(stepById(top, "m-inner")).toBe(inner);
    expect(stepById(top, null)).toBeNull();
    expect(stepById(top, "nope")).toBeNull();
    expect(walkSteps(top).map((step) => step.id)).toEqual(["m-top", "f1", "n1", "f2", "m-inner"]);
  });

  test("removing an actor drops its messages and its share of notes, inside fragments too", () => {
    const { seq } = three();
    seq.steps = [
      makeMessage({ id: "ab", from: "a", to: "b" }),
      makeNote({ id: "nb", over: ["b"] }),
      makeNote({ id: "nac", over: ["a", "c"] }),
      makeFragment({ id: "f", frame: "opt", sections: [makeSection({ steps: [makeMessage({ id: "ca", from: "c", to: "a" }), makeMessage({ id: "bc", from: "b", to: "c" })] })] }),
    ];
    removeActor(seq, "b");
    expect(seq.actors.map((actor) => actor.id)).toEqual(["a", "c"]);
    expect(walkSteps(seq.steps).map((step) => step.id)).toEqual(["nac", "f", "ca"]);
  });
});

describe("sequence layout", () => {
  test("a long label pushes the far lifeline out", () => {
    const { seq } = three();
    const before = columnsOf(seq);
    seq.steps = [makeMessage({ from: "a", to: "b", label: "a very long message label ".repeat(10) })];
    const after = columnsOf(seq);
    expect(after.x.get("b")! - after.x.get("a")!).toBeGreaterThan(before.x.get("b")! - before.x.get("a")!);
    // Everything right of the pushed column moves with it.
    expect(after.x.get("c")! - after.x.get("b")!).toBe(before.x.get("c")! - before.x.get("b")!);
  });

  test("no actors is just padding", () => {
    expect(columnsOf(blankSequence()).width).toBe(48);
  });

  test("a note on the left of the first lifeline slides everything right", () => {
    const { seq } = three();
    const plain = layoutSequence(seq);
    seq.steps = [makeNote({ text: "A wide note on the left side", over: ["a"], side: "left" })];
    const layout = layoutSequence(seq);
    const row = layout.rows[0]!;
    expect(row.kind).toBe("note");
    expect(layout.columns.x.get("a")!).toBeGreaterThan(plain.columns.x.get("a")!);
    if (row.kind === "note") expect(row.left).toBeGreaterThanOrEqual(24);
  });

  test("a note over lifelines no one has is skipped", () => {
    const { seq } = three();
    seq.steps = [makeNote({ over: ["ghost"] }), makeDivider("Phase 2")];
    const layout = layoutSequence(seq);
    expect(layout.rows.map((row) => row.kind)).toEqual(["divider"]);
  });

  test("a self-message with a long label widens the diagram", () => {
    const { seq } = three();
    const plain = layoutSequence(seq).width;
    seq.steps = [makeMessage({ from: "c", to: "c", label: "thinks about it for a long while" })];
    expect(layoutSequence(seq).width).toBeGreaterThan(plain);
  });

  test("an activation never closed runs to the foot of the lifeline", () => {
    const { seq } = three();
    seq.steps = [makeMessage({ from: "a", to: "b", activate: true })];
    const layout = layoutSequence(seq);
    expect(layout.bars).toHaveLength(1);
    expect(layout.bars[0]!.bottom).toBe(layout.height - 24);
  });
});

describe("renderSequence", () => {
  test("each kind of actor draws its glyph beside the name", () => {
    const kinds: ActorKind[] = ["participant", "actor", "boundary", "control", "entity", "database"];
    const seq = blankSequence();
    seq.actors = kinds.map((kind) => makeActor({ id: kind, name: kind, kind }));
    const svg = renderSequence(seq);
    for (const kind of kinds) expect(svg).toContain(`>${kind}</text>`);
    // Every kind but participant adds a glyph made of circles or paths.
    expect((svg.match(/r="3.4"/g) ?? []).length).toBe(1);
    expect(svg).toContain(`r="5.4"`);
    expect(svg).toContain("a5 2.2 0 0 1 10 0v10");
  });

  test("an unknown actor kind draws no glyph", () => {
    const seq = blankSequence();
    seq.actors = [makeActor({ id: "x", name: "X", kind: "robot" as ActorKind })];
    expect(renderSequence(seq)).toContain(">X</text>");
  });

  test("numbered messages, replies, destroys, self calls, notes, dividers and frames all draw", () => {
    const { seq } = three();
    seq.numbered = true;
    seq.background = "transparent";
    seq.steps = [
      makeMessage({ id: "m1", from: "a", to: "b", label: "hello", activate: true }),
      makeMessage({ id: "m2", from: "b", to: "b", label: "self" }),
      makeMessage({ id: "m3", from: "b", to: "a", label: "back", arrow: "reply", deactivate: true }),
      makeMessage({ id: "m4", from: "a", to: "c", label: "bye", arrow: "destroy" }),
      makeNote({ id: "n1", text: "note text", over: ["a", "b"], side: "over" }),
      makeDivider(""),
      makeDivider("Phase"),
      makeFragment({ id: "f1", frame: "alt", label: "check", sections: [makeSection({ label: "ok" }), makeSection({ label: "" })] }),
    ];
    const svg = renderSequence(seq, { interactive: true, highlight: "m2" });
    expect(svg).toContain("1. hello");
    expect(svg).toContain("2. self");
    expect(svg).toContain("3. back");
    expect(svg).toContain(`stroke-dasharray="7 5"`);
    expect(svg).toContain("l12 12M"); // the destroy cross
    expect(svg).toContain("note text");
    expect(svg).toContain(">Phase</text>");
    expect(svg).toContain(">[ok]</text>");
    expect(svg).toContain(">[else]</text>");
    expect(svg).toContain(">check</text>");
    expect(svg).toContain(`data-step="m2"`);
    expect(svg).toContain(`data-actor="a"`);
    expect(svg).toContain(`stroke="#4f46e5" stroke-width="1.4" stroke-dasharray="4 3"`);
    // Transparent: no background rectangle first thing.
    expect(svg).not.toMatch(/role="img"><rect width/);
  });

  test("a frame round notes hugs them, and slides with a note that hangs off the left", () => {
    const { seq } = three();
    seq.steps = [
      makeFragment({
        id: "f",
        frame: "opt",
        sections: [makeSection({ label: "", steps: [makeNote({ text: "left of Alice", over: ["a"], side: "left" }), makeNote({ text: "right of Bob", over: ["b"] }), makeMessage({ from: "a", to: "b", label: "inside" })] })],
      }),
    ];
    const layout = layoutSequence(seq);
    const frame = layout.frames[0]!;
    const notes = layout.rows.filter((row) => row.kind === "note");
    expect(notes).toHaveLength(2);
    expect(frame.left).toBeLessThan(layout.columns.x.get("a")!);
    expect(frame.right).toBeGreaterThan(layout.columns.x.get("b")!);
    expect(frame.right).toBeLessThan(layout.columns.x.get("c")!);
    // No guard on the first section: only the operator word in the tab.
    const svg = renderSequence(seq);
    expect(svg).toContain(">opt</text>");
    expect(svg).not.toContain(">[");
  });

  test("an empty fragment frame spans the diagram; the sample sequence renders", () => {
    const { seq } = three();
    seq.steps = [makeFragment({ frame: "par", sections: [makeSection()] })];
    expect(layoutSequence(seq).frames[0]!.left).toBe(24);
    expect(renderSequence(emptySequence())).toContain(">request</text>");
  });
});
