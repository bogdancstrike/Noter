import { iconSvg } from "../shared/icons";
import {
  ACTOR_COLORS,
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
} from "../shared/sequence";
import {
  ACTOR_KINDS,
  ACTOR_KIND_LABEL,
  FRAGMENT_KINDS,
  FRAGMENT_LABEL,
  MESSAGE_KINDS,
  MESSAGE_KIND_LABEL,
  type SequenceBlock,
  type SequenceDiagram,
  type SequenceStep,
} from "../shared/types";
import { h, menu, select } from "./dom";
import { onScreen } from "./pagetone";
import { begin, commit, edit, paint, state } from "./state";

/**
 * The sequence block's editor.
 *
 * A sequence diagram has no coordinates, so there is nothing to drag:
 * editing one is editing two lists — the lifelines across the top, and
 * the steps down the page — and the drawing follows. That makes it a
 * panel of controls rather than a canvas, which is why it lives here
 * and not in the diagram studio.
 *
 * It is its own file only because it is long. `editor.ts` still owns
 * the block: `blockView` calls `sequenceBlockView` the same way it
 * calls the views it holds itself.
 */

/**
 * The step the panel is pointing at, so the drawing can ring it. It is
 * a highlight and nothing else — no part of the document depends on it,
 * so it is not worth a place in the session.
 */
let picked: string | null = null;

/* ------------------------------------------------------------------ *
 * Small controls
 * ------------------------------------------------------------------ */

/**
 * A text field that shows as you type and lands on the undo stack once.
 * The drawing is redrawn from the model on every keystroke; the model
 * itself only becomes a history entry when the field is left.
 */
function liveField(
  value: string,
  placeholder: string,
  apply: (value: string) => void,
  redraw: () => void,
  className = "seq__text",
): HTMLInputElement {
  const input = h(`input.${className}`, { value, placeholder }) as HTMLInputElement;
  input.addEventListener("focus", () => begin());
  input.addEventListener("input", () => {
    apply(input.value);
    state.dirty = true;
    redraw();
  });
  input.addEventListener("blur", () => commit("doc", "chrome"));
  return input;
}

function toggle(label: string, on: boolean, run: () => void): HTMLElement {
  return h("button.btn.btn--tiny", {
    text: label,
    class: on ? "btn--on" : "",
    onClick: run,
  });
}

/* ------------------------------------------------------------------ *
 * Lifelines
 * ------------------------------------------------------------------ */

function actorRow(
  sequence: SequenceDiagram,
  actorId: string,
  redraw: () => void,
): HTMLElement {
  const actor = sequence.actors.find((entry) => entry.id === actorId)!;
  const at = sequence.actors.indexOf(actor);

  const colour = h("input.color.seq__color", { type: "color", value: actor.color }) as HTMLInputElement;
  colour.addEventListener("input", () => {
    actor.color = colour.value;
    state.dirty = true;
    redraw();
  });
  colour.addEventListener("change", () => commit("doc"));

  return h(
    "div.seq__actor",
    {},
    colour,
    liveField(actor.name, "Name", (value) => (actor.name = value), redraw, "seq__text seq__text--name"),
    select(
      ACTOR_KINDS.map((kind) => ({ value: kind, label: ACTOR_KIND_LABEL[kind] })),
      actor.kind,
      (value) =>
        edit(() => {
          actor.kind = value as (typeof ACTOR_KINDS)[number];
        }, "doc"),
    ),
    h("button.btn.btn--tiny", {
      text: "←",
      title: "Move this lifeline left",
      disabled: at === 0,
      onClick: () =>
        edit(() => {
          sequence.actors.splice(at, 1);
          sequence.actors.splice(at - 1, 0, actor);
        }, "doc"),
    }),
    h("button.btn.btn--tiny", {
      text: "→",
      title: "Move this lifeline right",
      disabled: at === sequence.actors.length - 1,
      onClick: () =>
        edit(() => {
          sequence.actors.splice(at, 1);
          sequence.actors.splice(at + 1, 0, actor);
        }, "doc"),
    }),
    h("button.btn.btn--tiny.btn--danger", {
      text: "×",
      title: "Remove this lifeline, and everything on it",
      onClick: () =>
        edit(() => {
          removeActor(sequence, actor.id);
        }, "doc"),
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Steps
 * ------------------------------------------------------------------ */

function actorOptions(sequence: SequenceDiagram): { value: string; label: string }[] {
  return sequence.actors.map((actor) => ({ value: actor.id, label: actor.name || "Participant" }));
}

/** What "add a step" offers, wherever it is offered from. */
function addMenu(anchor: HTMLElement, sequence: SequenceDiagram, into: SequenceStep[]): void {
  const first = sequence.actors[0]?.id ?? "";
  const second = sequence.actors[1]?.id ?? first;
  menu(anchor, [
    {
      label: "Message",
      icon: "lucide:arrow-right",
      run: () =>
        edit(() => {
          into.push(makeMessage({ from: first, to: second, label: "" }));
        }, "doc"),
    },
    {
      label: "Note",
      icon: "lucide:message-square",
      run: () =>
        edit(() => {
          into.push(makeNote({ over: first ? [first] : [], text: "" }));
        }, "doc"),
    },
    {
      label: "Divider",
      icon: "lucide:menu",
      run: () =>
        edit(() => {
          into.push(makeDivider(""));
        }, "doc"),
    },
    { separator: true },
    ...FRAGMENT_KINDS.map((frame) => ({
      label: FRAGMENT_LABEL[frame],
      run: () =>
        edit(() => {
          into.push(makeFragment({ frame }));
        }, "doc"),
    })),
  ]);
}

function moveButtons(sequence: SequenceDiagram, step: SequenceStep): HTMLElement[] {
  const owner = ownerOf(sequence.steps, step.id);
  const at = owner ? owner.indexOf(step) : -1;
  const shift = (delta: number) =>
    edit(() => {
      if (!owner || at === -1) return;
      const to = at + delta;
      if (to < 0 || to >= owner.length) return;
      owner.splice(at, 1);
      owner.splice(to, 0, step);
    }, "doc");
  return [
    h("button.btn.btn--tiny", {
      text: "↑",
      title: "Move up",
      disabled: at <= 0,
      onClick: () => shift(-1),
    }),
    h("button.btn.btn--tiny", {
      text: "↓",
      title: "Move down",
      disabled: at === -1 || !owner || at === owner.length - 1,
      onClick: () => shift(1),
    }),
    h("button.btn.btn--tiny.btn--danger", {
      text: "×",
      title: "Delete",
      onClick: () =>
        edit(() => {
          if (owner && at !== -1) owner.splice(at, 1);
        }, "doc"),
    }),
  ];
}

/**
 * Pointing the panel at a step.
 *
 * The whole row is the target, but a click that landed in one of the
 * row's own controls is that control's — repainting under a field
 * somebody just clicked into would take the caret with it.
 */
function pick(step: SequenceStep, event: Event): void {
  if ((event.target as Element | null)?.closest("input, select, button, textarea")) return;
  picked = picked === step.id ? null : step.id;
  paint("doc");
}

function stepRow(
  sequence: SequenceDiagram,
  step: SequenceStep,
  redraw: () => void,
): HTMLElement {
  const head = (kind: string, ...controls: (HTMLElement | null)[]) =>
    h(
      "div.seq__step",
      {
        class: picked === step.id ? "seq__step--on" : "",
        onClick: (event: MouseEvent) => pick(step, event),
      },
      h("span.seq__kind", { text: kind }),
      ...controls,
      h("span.seq__grow"),
      ...moveButtons(sequence, step),
    );

  if (step.kind === "message") {
    return head(
      "Message",
      select(actorOptions(sequence), step.from, (value) =>
        edit(() => {
          step.from = value;
        }, "doc"),
      ),
      h("span.seq__arrow", { text: step.from === step.to ? "↺" : "→" }),
      select(actorOptions(sequence), step.to, (value) =>
        edit(() => {
          step.to = value;
        }, "doc"),
      ),
      liveField(step.label, "What is being said", (value) => (step.label = value), redraw),
      select(
        MESSAGE_KINDS.map((kind) => ({ value: kind, label: MESSAGE_KIND_LABEL[kind] })),
        step.arrow,
        (value) =>
          edit(() => {
            step.arrow = value as (typeof MESSAGE_KINDS)[number];
          }, "doc"),
      ),
      toggle("Activate", step.activate, () =>
        edit(() => {
          step.activate = !step.activate;
        }, "doc"),
      ),
      toggle("Return", step.deactivate, () =>
        edit(() => {
          step.deactivate = !step.deactivate;
        }, "doc"),
      ),
    );
  }

  if (step.kind === "note") {
    const from = step.over[0] ?? "";
    const to = step.over[step.over.length - 1] ?? from;
    return head(
      "Note",
      select(
        [
          { value: "left", label: "Left of" },
          { value: "right", label: "Right of" },
          { value: "over", label: "Over" },
        ],
        step.side,
        (value) =>
          edit(() => {
            step.side = value as "left" | "right" | "over";
            if (step.side !== "over") step.over = step.over.slice(0, 1);
          }, "doc"),
      ),
      select(actorOptions(sequence), from, (value) =>
        edit(() => {
          step.over = step.side === "over" ? [value, to] : [value];
        }, "doc"),
      ),
      step.side === "over"
        ? select(actorOptions(sequence), to, (value) =>
            edit(() => {
              step.over = [from, value];
            }, "doc"),
          )
        : null,
      liveField(step.text, "What the note says", (value) => (step.text = value), redraw),
    );
  }

  if (step.kind === "divider") {
    return head(
      "Divider",
      liveField(step.label, "A phase, or a jump in time", (value) => (step.label = value), redraw),
    );
  }

  const frame = h(
    "div.seq__fragment",
    { class: picked === step.id ? "seq__fragment--on" : "" },
    h(
      "div.seq__step.seq__step--frame",
      { onClick: (event: MouseEvent) => pick(step, event) },
      h("span.seq__kind", { text: FRAGMENT_LABEL[step.frame] }),
      select(
        FRAGMENT_KINDS.map((kind) => ({ value: kind, label: FRAGMENT_LABEL[kind] })),
        step.frame,
        (value) =>
          edit(() => {
            step.frame = value as (typeof FRAGMENT_KINDS)[number];
          }, "doc"),
      ),
      liveField(step.label, "What the frame is about", (value) => (step.label = value), redraw),
      h("span.seq__grow"),
      h("button.btn.btn--tiny", {
        text: "+ Branch",
        title: "Another section: the else of an alt, a second lane of a par",
        onClick: () =>
          edit(() => {
            step.sections.push(makeSection());
          }, "doc"),
      }),
      ...moveButtons(sequence, step),
    ),
    ...step.sections.map((section, at) =>
      h(
        "div.seq__section",
        {},
        h(
          "div.seq__guard",
          {},
          h("span.seq__kind", { text: at === 0 ? "when" : "else" }),
          liveField(section.label, "Guard", (value) => (section.label = value), redraw),
          h("span.seq__grow"),
          h("button.btn.btn--tiny", {
            text: "+ Step",
            onClick: (event: MouseEvent) =>
              addMenu(event.currentTarget as HTMLElement, sequence, section.steps),
          }),
          step.sections.length > 1
            ? h("button.btn.btn--tiny.btn--danger", {
                text: "×",
                title: "Remove this branch",
                onClick: () =>
                  edit(() => {
                    step.sections.splice(at, 1);
                  }, "doc"),
              })
            : null,
        ),
        ...section.steps.map((child) => stepRow(sequence, child, redraw)),
      ),
    ),
  );
  return frame;
}

/* ------------------------------------------------------------------ *
 * The block
 * ------------------------------------------------------------------ */

export function sequenceBlockView(block: SequenceBlock): HTMLElement {
  const sequence = block.sequence;
  if (picked && !stepById(sequence.steps, picked)) picked = null;

  const canvas = h("div.dgm__canvas", {
    html: onScreen(renderSequence(sequence, { interactive: true, highlight: picked })),
  });
  const redraw = () => {
    canvas.innerHTML = onScreen(renderSequence(sequence, { interactive: true, highlight: picked }));
  };

  // Clicking the drawing points the panel at the same step.
  canvas.addEventListener("click", (event) => {
    const target = (event.target as Element | null)?.closest("[data-step]");
    const id = target?.getAttribute("data-step") ?? null;
    if (!id) return;
    picked = picked === id ? null : id;
    paint("doc");
  });

  const caption = h("input.dgm__caption", {
    value: block.caption,
    placeholder: "Caption (optional)",
  }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    edit(() => {
      block.caption = caption.value;
    }, "doc"),
  );

  const spacing = h("input.pic__range", {
    type: "range",
    min: "90",
    max: "320",
    step: "10",
    value: String(sequence.spacing),
  }) as HTMLInputElement;
  spacing.addEventListener("input", () => {
    sequence.spacing = Number(spacing.value);
    state.dirty = true;
    redraw();
  });
  spacing.addEventListener("change", () => commit("doc"));

  const messages = walkSteps(sequence.steps).filter((step) => step.kind === "message").length;

  return h(
    "div.seq__block",
    {},
    h("figure.seq", {}, canvas),
    h(
      "div.dgm__bar",
      {},
      h("button.btn.btn--primary.btn--tiny", {
        html: `${iconSvg("lucide:plus", 12)}<span>Add a step</span>`,
        onClick: (event: MouseEvent) =>
          addMenu(event.currentTarget as HTMLElement, sequence, sequence.steps),
      }),
      h("button.btn.btn--tiny", {
        text: "+ Lifeline",
        onClick: () =>
          edit(() => {
            sequence.actors.push(
              makeActor({
                name: `Participant ${sequence.actors.length + 1}`,
                color: ACTOR_COLORS[sequence.actors.length % ACTOR_COLORS.length],
              }),
            );
          }, "doc"),
      }),
      h("span.dgm__sep", {}),
      toggle("Activations", sequence.activations, () =>
        edit(() => {
          sequence.activations = !sequence.activations;
        }, "doc"),
      ),
      toggle("Numbered", sequence.numbered, () =>
        edit(() => {
          sequence.numbered = !sequence.numbered;
        }, "doc"),
      ),
      h("span.dgm__sep", {}),
      h("span.blk__hint", { text: "Spacing" }),
      spacing,
      h("span.dgm__sep", {}),
      h("span.blk__hint", {
        text: `${sequence.actors.length} lifeline${sequence.actors.length === 1 ? "" : "s"}, ${messages} message${messages === 1 ? "" : "s"}`,
      }),
    ),
    h("div.seq__actors", {}, ...sequence.actors.map((actor) => actorRow(sequence, actor.id, redraw))),
    sequence.actors.length
      ? h("div.seq__steps", {}, ...sequence.steps.map((step) => stepRow(sequence, step, redraw)))
      : h("p.dgm__empty", { text: "Add a lifeline first: a message needs two ends." }),
    !sequence.steps.length && sequence.actors.length
      ? h("p.dgm__empty", { text: "No steps yet. Add a message to start the conversation." })
      : null,
    caption,
  );
}
