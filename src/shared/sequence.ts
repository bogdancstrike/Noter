import { round, textWidth, wrapText } from "./diagram";
import { escapeHtml } from "./encode";
import { FONT_STACK } from "./render";
import type {
  ActorKind,
  FragmentKind,
  MessageKind,
  SequenceActor,
  SequenceDiagram,
  SequenceDivider,
  SequenceFragment,
  SequenceMessage,
  SequenceNote,
  SequenceSection,
  SequenceStep,
} from "./types";

/**
 * Sequence diagrams: the model, the layout, and the SVG.
 *
 * Nothing here has a position. Lifelines are laid out left to right in
 * the order they are listed and time runs down, so every coordinate in
 * the drawing is worked out from the content — which is what makes a
 * sequence diagram worth having as its own block rather than as boxes
 * on the canvas. Add a message in the middle and everything below it
 * moves down on its own.
 *
 * The whole file is DOM-free, like the rest of `shared/`: the same
 * function draws the editor's preview and the SVG in the saved note.
 */

/* ------------------------------------------------------------------ *
 * Building
 * ------------------------------------------------------------------ */

let counter = 0;

function newId(prefix: string): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36).slice(-4)}${counter.toString(36)}`;
}

export const ACTOR_COLORS = ["#4f46e5", "#0891b2", "#16a34a", "#d97706", "#db2777", "#7c3aed"];

export function makeActor(partial: Partial<SequenceActor> = {}): SequenceActor {
  return {
    id: partial.id ?? newId("ac"),
    name: partial.name ?? "Participant",
    kind: partial.kind ?? "participant",
    color: partial.color ?? ACTOR_COLORS[0]!,
  };
}

export function makeMessage(partial: Partial<SequenceMessage> = {}): SequenceMessage {
  return {
    kind: "message",
    id: partial.id ?? newId("ms"),
    from: partial.from ?? "",
    to: partial.to ?? "",
    label: partial.label ?? "",
    arrow: partial.arrow ?? "sync",
    activate: partial.activate ?? false,
    deactivate: partial.deactivate ?? false,
  };
}

export function makeNote(partial: Partial<SequenceNote> = {}): SequenceNote {
  return {
    kind: "note",
    id: partial.id ?? newId("nt"),
    text: partial.text ?? "",
    over: partial.over ?? [],
    side: partial.side ?? "right",
  };
}

export function makeDivider(label = ""): SequenceDivider {
  return { kind: "divider", id: newId("dv"), label };
}

export function makeSection(partial: Partial<SequenceSection> = {}): SequenceSection {
  return {
    id: partial.id ?? newId("sc"),
    label: partial.label ?? "",
    steps: partial.steps ?? [],
  };
}

export function makeFragment(partial: Partial<SequenceFragment> = {}): SequenceFragment {
  const frame = partial.frame ?? "alt";
  return {
    kind: "fragment",
    id: partial.id ?? newId("fr"),
    frame,
    label: partial.label ?? "",
    sections: partial.sections ?? [
      makeSection({ label: frame === "alt" ? "condition" : "" }),
      ...(frame === "alt" ? [makeSection({ label: "else" })] : []),
    ],
  };
}

/** The shell, with nothing in it. What a damaged file falls back to. */
export function blankSequence(): SequenceDiagram {
  return {
    actors: [],
    steps: [],
    spacing: 170,
    activations: true,
    numbered: false,
    background: "#ffffff",
  };
}

/** Two participants and the call between them: enough to see the shape. */
export function emptySequence(): SequenceDiagram {
  const caller = makeActor({ name: "Client", color: ACTOR_COLORS[0] });
  const callee = makeActor({ name: "Service", color: ACTOR_COLORS[1] });
  return {
    actors: [caller, callee],
    steps: [
      makeMessage({ from: caller.id, to: callee.id, label: "request", activate: true }),
      makeMessage({ from: callee.id, to: caller.id, label: "response", arrow: "reply", deactivate: true }),
    ],
    spacing: 170,
    activations: true,
    numbered: false,
    background: "#ffffff",
  };
}

/* ------------------------------------------------------------------ *
 * Walking the tree
 *
 * Steps nest: a fragment holds sections, and a section holds steps.
 * Everything that has to visit them all — renumbering, finding one by
 * id, deleting one — goes through these rather than recursing again.
 * ------------------------------------------------------------------ */

/** Every step in reading order, fragments included, depth first. */
export function walkSteps(steps: SequenceStep[]): SequenceStep[] {
  const all: SequenceStep[] = [];
  for (const step of steps) {
    all.push(step);
    if (step.kind === "fragment") {
      for (const section of step.sections) all.push(...walkSteps(section.steps));
    }
  }
  return all;
}

/** The list a step actually lives in, so it can be moved or removed. */
export function ownerOf(steps: SequenceStep[], id: string): SequenceStep[] | null {
  if (steps.some((step) => step.id === id)) return steps;
  for (const step of steps) {
    if (step.kind !== "fragment") continue;
    for (const section of step.sections) {
      const found = ownerOf(section.steps, id);
      if (found) return found;
    }
  }
  return null;
}

export function stepById(steps: SequenceStep[], id: string | null): SequenceStep | null {
  if (!id) return null;
  return walkSteps(steps).find((step) => step.id === id) ?? null;
}

/** Drops a lifeline, and every message that no longer has both ends. */
export function removeActor(sequence: SequenceDiagram, actorId: string): void {
  sequence.actors = sequence.actors.filter((actor) => actor.id !== actorId);
  const prune = (steps: SequenceStep[]): SequenceStep[] =>
    steps
      .filter((step) => {
        if (step.kind === "message") return step.from !== actorId && step.to !== actorId;
        if (step.kind === "note") return step.over.some((id) => id !== actorId);
        return true;
      })
      .map((step) => {
        if (step.kind === "note") step.over = step.over.filter((id) => id !== actorId);
        if (step.kind === "fragment") {
          for (const section of step.sections) section.steps = prune(section.steps);
        }
        return step;
      });
  sequence.steps = prune(sequence.steps);
}

/* ------------------------------------------------------------------ *
 * Layout
 *
 * Two passes. Columns first, because a message cannot be measured
 * until it knows how far it has to travel; then rows, top to bottom,
 * with fragments opening a frame and closing it once their sections
 * have been placed.
 * ------------------------------------------------------------------ */

const PAD = 24;
const HEAD_H = 46;
const HEAD_MIN_W = 100;
const HEAD_MAX_W = 230;
const HEAD_PAD = 18;
const NAME_SIZE = 13;
const LABEL_SIZE = 12;
const FIRST_ROW = 30;
const ROW_STEP = 46;
const SELF_W = 46;
const SELF_H = 38;
const NOTE_PAD = 9;
const NOTE_MAX = 230;
const DIVIDER_H = 34;
const FRAG_TAB_H = 20;
const FRAG_TOP = 14;
const FRAG_BOTTOM = 14;
const FRAG_INSET = 16;
/** How far a nested frame is pulled inside the one around it. */
const FRAG_NEST = 11;
const SECTION_GAP = 14;
const ACT_W = 11;
const BAR_STEP = 5;

export interface Columns {
  /** Lifeline centres, by actor id. */
  x: Map<string, number>;
  /** Head box widths, by actor id. */
  w: Map<string, number>;
  order: string[];
  width: number;
}

function headWidth(actor: SequenceActor): number {
  const text = textWidth(actor.name || " ", NAME_SIZE, true) + HEAD_PAD * 2;
  return Math.max(HEAD_MIN_W, Math.min(HEAD_MAX_W, Math.round(text)));
}

/**
 * Where each lifeline sits.
 *
 * The heads are placed first, at the diagram's own spacing, and then
 * any gap a message's label will not fit through is widened — pushing
 * everything to its right along, so the columns stay in order.
 */
export function columnsOf(sequence: SequenceDiagram): Columns {
  const order = sequence.actors.map((actor) => actor.id);
  const w = new Map<string, number>();
  for (const actor of sequence.actors) w.set(actor.id, headWidth(actor));

  const x = new Map<string, number>();
  let at = PAD;
  for (let i = 0; i < order.length; i += 1) {
    const id = order[i]!;
    const width = w.get(id)!;
    if (i > 0) {
      const previous = order[i - 1]!;
      const gap = Math.max(sequence.spacing, w.get(previous)! / 2 + width / 2 + 34);
      at = x.get(previous)! + gap;
    } else {
      at = PAD + width / 2;
    }
    x.set(id, at);
  }

  // Widen for labels. Longest spans last, so a wide message across the
  // whole diagram does not undo the room a neighbouring pair just took.
  const messages = walkSteps(sequence.steps).filter(
    (step): step is SequenceMessage => step.kind === "message",
  );
  const spans = messages
    .map((message) => ({
      from: order.indexOf(message.from),
      to: order.indexOf(message.to),
      need: Math.round(textWidth(message.label, LABEL_SIZE) + 34),
    }))
    .filter((span) => span.from !== -1 && span.to !== -1 && span.from !== span.to)
    .sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from));

  for (const span of spans) {
    const left = Math.min(span.from, span.to);
    const right = Math.max(span.from, span.to);
    const have = x.get(order[right]!)! - x.get(order[left]!)!;
    if (have >= span.need) continue;
    const push = span.need - have;
    for (let i = right; i < order.length; i += 1) {
      x.set(order[i]!, x.get(order[i]!)! + push);
    }
  }

  const last = order[order.length - 1];
  const width = last ? x.get(last)! + w.get(last)! / 2 + PAD : PAD * 2;
  return { x, w, order, width };
}

/** One thing to draw, once its place is known. */
type Row =
  | { kind: "message"; step: SequenceMessage; y: number; index: number }
  | {
      kind: "note";
      step: SequenceNote;
      y: number;
      height: number;
      lines: string[];
      /** Worked out here rather than at drawing time: a note that
          hangs off the side is what decides how wide the diagram is. */
      left: number;
      width: number;
    }
  | { kind: "divider"; step: SequenceDivider; y: number };

interface Frame {
  step: SequenceFragment;
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Where each section after the first begins, with its guard. */
  splits: { y: number; label: string }[];
}

export interface Layout {
  columns: Columns;
  rows: Row[];
  frames: Frame[];
  bars: { actor: string; top: number; bottom: number; depth: number }[];
  /** Where a lifeline starts and stops, by actor id. */
  spans: Map<string, { top: number; bottom: number; destroyed: boolean }>;
  /** Heads that a `create` message moved down the page. */
  createdAt: Map<string, number>;
  width: number;
  height: number;
}

function noteLines(note: SequenceNote): string[] {
  return note.text
    .split("\n")
    .flatMap((line) => (line.trim() ? wrapText(line, NOTE_MAX - NOTE_PAD * 2, LABEL_SIZE) : [""]));
}

/**
 * Where a note's box sits. `over` centres it on the lifelines it names,
 * and the two sides put it beside the outermost of them.
 */
function noteBox(
  note: SequenceNote,
  columns: Columns,
  lines: string[],
): { left: number; width: number } | null {
  const centres = note.over
    .map((id) => columns.x.get(id))
    .filter((at): at is number => at !== undefined);
  if (!centres.length) return null;
  const widest = Math.max(...lines.map((line) => textWidth(line, LABEL_SIZE)), 40);
  const width = Math.min(NOTE_MAX, Math.round(widest + NOTE_PAD * 2 + 14));
  const left =
    note.side === "over"
      ? (Math.min(...centres) + Math.max(...centres)) / 2 - width / 2
      : note.side === "left"
        ? Math.min(...centres) - width - 18
        : Math.max(...centres) + 18;
  return { left, width };
}

/**
 * Places everything.
 *
 * `y` walks down as steps are placed, and a fragment simply places its
 * own sections and then records the box it turned out to need.
 */
export function layoutSequence(sequence: SequenceDiagram): Layout {
  const columns = columnsOf(sequence);
  const known = new Set(columns.order);
  const rows: Row[] = [];
  const frames: Frame[] = [];
  const createdAt = new Map<string, number>();
  const destroyedAt = new Map<string, number>();

  // Activation bars, as a stack per lifeline. A message that opens one
  // pushes; one that closes takes the innermost back off again.
  const open = new Map<string, { top: number; depth: number }[]>();
  const bars: Layout["bars"] = [];
  const push = (actor: string, y: number) => {
    const stack = open.get(actor) ?? [];
    stack.push({ top: y, depth: stack.length });
    open.set(actor, stack);
  };
  const pop = (actor: string, y: number) => {
    const stack = open.get(actor);
    const entry = stack?.pop();
    if (entry) bars.push({ actor, top: entry.top, bottom: y, depth: entry.depth });
  };

  let y = 0;
  let index = 0;
  let depth = 0;

  const place = (steps: SequenceStep[]): void => {
    for (const step of steps) {
      if (step.kind === "message") {
        const known1 = known.has(step.from);
        const known2 = known.has(step.to);
        if (!known1 || !known2) continue;
        const self = step.from === step.to;
        y += ROW_STEP / 2;
        index += 1;
        rows.push({ kind: "message", step, y, index });
        if (step.arrow === "create" && !createdAt.has(step.to)) createdAt.set(step.to, y);
        if (step.arrow === "destroy") destroyedAt.set(step.to, y);
        if (sequence.activations) {
          if (step.deactivate) pop(step.from, y);
          if (step.activate) push(step.to, y);
        }
        y += self ? SELF_H + ROW_STEP / 2 : ROW_STEP / 2;
      } else if (step.kind === "note") {
        const lines = noteLines(step);
        const height = Math.max(30, lines.length * 17 + NOTE_PAD * 2);
        const box = noteBox(step, columns, lines);
        if (!box) continue;
        y += 10;
        rows.push({ kind: "note", step, y, height, lines, left: box.left, width: box.width });
        y += height + 10;
      } else if (step.kind === "divider") {
        rows.push({ kind: "divider", step, y: y + DIVIDER_H / 2 });
        y += DIVIDER_H;
      } else {
        const top = y;
        y += FRAG_TAB_H + FRAG_TOP;
        const splits: { y: number; label: string }[] = [];
        depth += 1;
        step.sections.forEach((section, at) => {
          if (at > 0) {
            y += SECTION_GAP / 2;
            splits.push({ y, label: section.label });
            y += SECTION_GAP;
          }
          place(section.steps);
          // An empty section still has to be tall enough to see.
          if (!section.steps.length) y += 20;
        });
        depth -= 1;
        y += FRAG_BOTTOM;
        // A fragment inside another one is drawn inside it, so each
        // level of nesting pulls its frame in a little.
        const inside = framedColumns(step, columns, depth);
        frames.push({ step, top, bottom: y, left: inside.left, right: inside.right, splits });
      }
    }
  };

  place(sequence.steps);

  const headBottom = PAD + HEAD_H;
  const body = Math.max(y, FIRST_ROW);
  const bottom = headBottom + FIRST_ROW + body + PAD;

  // Everything was measured from zero; drop it below the heads.
  const shift = headBottom + FIRST_ROW;
  for (const row of rows) row.y += shift;
  for (const frame of frames) {
    frame.top += shift;
    frame.bottom += shift;
    for (const split of frame.splits) split.y += shift;
  }
  for (const bar of bars) {
    bar.top += shift;
    bar.bottom += shift;
  }
  for (const [id, at] of createdAt) createdAt.set(id, at + shift);
  for (const [id, at] of destroyedAt) destroyedAt.set(id, at + shift);

  // A bar nobody closed runs to the foot of its lifeline.
  for (const [actor, stack] of open) {
    for (const entry of stack) {
      bars.push({ actor, top: entry.top + shift, bottom: bottom - PAD, depth: entry.depth });
    }
  }

  // What sticks out sideways: a note beside the outermost lifeline, or
  // a self-message's loop and its label. The columns were laid out
  // before any of that was measurable, so the canvas is widened — and
  // if something hangs off the left, everything moves right instead.
  let leftmost = 0;
  let rightmost = columns.width;
  for (const row of rows) {
    if (row.kind === "note") {
      leftmost = Math.min(leftmost, row.left - PAD);
      rightmost = Math.max(rightmost, row.left + row.width + PAD);
    } else if (row.kind === "message" && row.step.from === row.step.to) {
      const at = columns.x.get(row.step.from);
      if (at === undefined) continue;
      rightmost = Math.max(
        rightmost,
        at + SELF_W + textWidth(row.step.label, LABEL_SIZE) + PAD + 14,
      );
    }
  }
  const slide = leftmost < 0 ? -leftmost : 0;
  if (slide) {
    for (const id of columns.order) columns.x.set(id, columns.x.get(id)! + slide);
    for (const row of rows) if (row.kind === "note") row.left += slide;
    for (const frame of frames) {
      frame.left += slide;
      frame.right += slide;
    }
    columns.width += slide;
    rightmost += slide;
  }
  const width = Math.max(columns.width, rightmost);

  const spans = new Map<string, { top: number; bottom: number; destroyed: boolean }>();
  for (const id of columns.order) {
    const created = createdAt.get(id);
    const destroyed = destroyedAt.get(id);
    spans.set(id, {
      top: created !== undefined ? created + HEAD_H / 2 : headBottom,
      bottom: destroyed ?? bottom - PAD,
      destroyed: destroyed !== undefined,
    });
  }

  return {
    columns,
    rows,
    frames,
    bars,
    spans,
    createdAt,
    width,
    height: bottom,
  };
}

/** How wide a fragment's frame has to be to hold what is inside it. */
function framedColumns(
  fragment: SequenceFragment,
  columns: Columns,
  depth: number,
): { left: number; right: number } {
  const touched: number[] = [];
  for (const step of walkSteps([fragment])) {
    if (step.kind === "message") {
      for (const id of [step.from, step.to]) {
        const at = columns.x.get(id);
        if (at !== undefined) touched.push(at);
      }
    } else if (step.kind === "note") {
      for (const id of step.over) {
        const at = columns.x.get(id);
        if (at !== undefined) touched.push(at);
      }
    }
  }
  const pull = depth * FRAG_NEST;
  if (!touched.length) return { left: PAD + pull, right: columns.width - PAD - pull };
  return {
    left: Math.min(...touched) - FRAG_INSET - 12 + pull,
    right: Math.max(...touched) + FRAG_INSET + 12 - pull,
  };
}

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

const INK = "#1e293b";
const LINE = "#94a3b8";
const DIM = "#64748b";

function text(
  value: string,
  x: number,
  y: number,
  options: { size?: number; anchor?: string; color?: string; bold?: boolean; italic?: boolean } = {},
): string {
  if (!value) return "";
  return (
    `<text x="${round(x)}" y="${round(y)}" font-family="${FONT_STACK}" ` +
    `font-size="${options.size ?? LABEL_SIZE}" fill="${options.color ?? INK}" ` +
    `text-anchor="${options.anchor ?? "middle"}"` +
    (options.bold ? ` font-weight="600"` : "") +
    (options.italic ? ` font-style="italic"` : "") +
    `>${escapeHtml(value)}</text>`
  );
}

/** The UML stereotype drawn beside a name, or the actor's stick figure. */
function actorGlyph(kind: ActorKind, x: number, y: number, color: string): string {
  const stroke = `fill="none" stroke="${escapeHtml(color)}" stroke-width="1.6"`;
  switch (kind) {
    case "actor":
      return (
        `<circle cx="${round(x)}" cy="${round(y - 5)}" r="3.4" ${stroke} />` +
        `<path d="M${round(x)} ${round(y - 1.6)}V${round(y + 5)}M${round(x - 4)} ${round(y + 1)}h8` +
        `M${round(x - 3.4)} ${round(y + 9)}L${round(x)} ${round(y + 5)}l${3.4} ${4}" ${stroke} />`
      );
    case "boundary":
      return (
        `<circle cx="${round(x + 2)}" cy="${round(y)}" r="5" ${stroke} />` +
        `<path d="M${round(x - 6)} ${round(y - 6)}v12M${round(x - 6)} ${round(y)}h5" ${stroke} />`
      );
    case "control":
      return (
        `<circle cx="${round(x)}" cy="${round(y)}" r="5.4" ${stroke} />` +
        `<path d="M${round(x - 1.6)} ${round(y - 8)}l3 2.6l-3 2.6" ${stroke} />`
      );
    case "entity":
      return (
        `<circle cx="${round(x)}" cy="${round(y - 1)}" r="5" ${stroke} />` +
        `<path d="M${round(x - 6)} ${round(y + 6)}h12" ${stroke} />`
      );
    case "database":
      return (
        `<path d="M${round(x - 5)} ${round(y - 5)}a5 2.2 0 0 1 10 0v10a5 2.2 0 0 1 -10 0z" ${stroke} />` +
        `<path d="M${round(x - 5)} ${round(y - 5)}a5 2.2 0 0 0 10 0" ${stroke} />`
      );
    default:
      return "";
  }
}

function actorHead(actor: SequenceActor, x: number, top: number, width: number): string {
  const left = x - width / 2;
  const glyph = actor.kind === "participant" ? "" : actorGlyph(actor.kind, left + 16, top + HEAD_H / 2, actor.color);
  const nameX = actor.kind === "participant" ? x : x + 8;
  const lines = wrapText(actor.name, width - HEAD_PAD * 2 - (glyph ? 16 : 0), NAME_SIZE, true).slice(0, 2);
  const first = top + HEAD_H / 2 + (lines.length > 1 ? -3 : 4);
  return (
    `<rect x="${round(left)}" y="${round(top)}" width="${round(width)}" height="${HEAD_H}" rx="7" ` +
    `fill="#ffffff" stroke="${escapeHtml(actor.color)}" stroke-width="1.6" />` +
    `<rect x="${round(left)}" y="${round(top)}" width="${round(width)}" height="${HEAD_H}" rx="7" ` +
    `fill="${escapeHtml(actor.color)}" opacity="0.08" />` +
    glyph +
    lines
      .map((line, at) => text(line, nameX, first + at * 15, { size: NAME_SIZE, bold: true }))
      .join("")
  );
}

/** The head of the arrow, pointing along `dir` (1 right, -1 left). */
function messageHead(kind: MessageKind, x: number, y: number, dir: number, color: string): string {
  const size = 8;
  const tipX = x;
  const back = x - dir * size;
  if (kind === "sync") {
    return (
      `<polygon points="${round(tipX)},${round(y)} ${round(back)},${round(y - 4)} ` +
      `${round(back)},${round(y + 4)}" fill="${escapeHtml(color)}" />`
    );
  }
  if (kind === "destroy") {
    return (
      `<path d="M${round(x - 6)} ${round(y - 6)}l12 12M${round(x + 6)} ${round(y - 6)}l-12 12" ` +
      `stroke="${escapeHtml(color)}" stroke-width="2" stroke-linecap="round" />`
    );
  }
  return (
    `<path d="M${round(back)} ${round(y - 4.5)}L${round(tipX)} ${round(y)}L${round(back)} ${round(y + 4.5)}" ` +
    `fill="none" stroke="${escapeHtml(color)}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />`
  );
}

const FRAME_WORD: Record<FragmentKind, string> = {
  alt: "alt",
  opt: "opt",
  loop: "loop",
  par: "par",
  break: "break",
  critical: "critical",
};

function fragmentFrame(frame: Frame): string {
  const { step, top, bottom, left, right } = frame;
  const word = FRAME_WORD[step.frame];
  const tabW = Math.round(textWidth(word, 11, true) + 22);
  // The tab holds the operator; what the frame is about and the first
  // section's guard both sit beside it, in that order.
  const title = step.label;
  const guard = step.sections[0]?.label ?? "";
  const titleX = left + tabW + 18;
  const guardX = titleX + (title ? textWidth(title, 11) + 10 : 0);
  return (
    `<rect x="${round(left)}" y="${round(top)}" width="${round(right - left)}" ` +
    `height="${round(bottom - top)}" rx="4" fill="none" stroke="${LINE}" stroke-width="1.2" />` +
    `<path d="M${round(left)} ${round(top)}h${tabW}l8 ${FRAG_TAB_H}H${round(left)}z" ` +
    `fill="${LINE}" opacity="0.16" />` +
    `<path d="M${round(left)} ${round(top + FRAG_TAB_H)}h${tabW}l8 ${-FRAG_TAB_H}" ` +
    `fill="none" stroke="${LINE}" stroke-width="1.2" />` +
    text(word, left + 10, top + 14, { size: 11, bold: true, anchor: "start", color: DIM }) +
    (title ? text(title, titleX, top + 14, { size: 11, anchor: "start", color: DIM }) : "") +
    (guard
      ? text(`[${guard}]`, guardX, top + 14, {
          size: 11,
          anchor: "start",
          color: DIM,
          italic: true,
        })
      : "") +
    frame.splits
      .map(
        (split) =>
          `<path d="M${round(left)} ${round(split.y)}H${round(right)}" stroke="${LINE}" ` +
          `stroke-width="1.2" stroke-dasharray="6 4" />` +
          text(`[${split.label || "else"}]`, left + 10, split.y + 14, {
            size: 11,
            anchor: "start",
            color: DIM,
            italic: true,
          }),
      )
      .join("")
  );
}

function noteShape(row: Extract<Row, { kind: "note" }>): string {
  const { y, height, lines, left, width } = row;
  const fold = 10;
  return (
    `<path d="M${round(left)} ${round(y)}h${round(width - fold)}l${fold} ${fold}v${round(height - fold)}` +
    `H${round(left)}z" fill="#fffbeb" stroke="#d9c9a3" stroke-width="1.1" />` +
    `<path d="M${round(left + width - fold)} ${round(y)}v${fold}h${fold}" fill="none" ` +
    `stroke="#d9c9a3" stroke-width="1.1" />` +
    lines
      .map((line, at) =>
        text(line, left + NOTE_PAD, y + NOTE_PAD + 13 + at * 17, {
          anchor: "start",
          color: "#78350f",
        }),
      )
      .join("")
  );
}

function messageRow(
  row: Extract<Row, { kind: "message" }>,
  layout: Layout,
  sequence: SequenceDiagram,
): string {
  const { step, y } = row;
  const from = layout.columns.x.get(step.from)!;
  const to = layout.columns.x.get(step.to)!;
  const actor = sequence.actors.find((entry) => entry.id === step.from);
  const color = step.arrow === "reply" ? DIM : (actor?.color ?? INK);
  const dashed = step.arrow === "reply" || step.arrow === "create" ? ` stroke-dasharray="7 5"` : "";
  const number = sequence.numbered ? `${row.index}. ` : "";
  const line = `stroke="${escapeHtml(color)}" stroke-width="1.6"${dashed} fill="none"`;

  if (step.from === step.to) {
    const start = from + (layout.bars.some((bar) => bar.actor === step.from) ? ACT_W / 2 : 0);
    const out = start + SELF_W;
    return (
      `<path d="M${round(start)} ${round(y)}H${round(out)}V${round(y + SELF_H)}H${round(start + 6)}" ${line} />` +
      messageHead(step.arrow, start + 6, y + SELF_H, -1, color) +
      text(`${number}${step.label}`, out + 8, y + SELF_H / 2 + 4, { anchor: "start", color: INK })
    );
  }

  const dir = to > from ? 1 : -1;
  // Stop at the edge of an activation bar rather than at the lifeline.
  const busy = (actorId: string, at: number) =>
    layout.bars.some((bar) => bar.actor === actorId && at >= bar.top - 1 && at <= bar.bottom + 1);
  const startX = from + (busy(step.from, y) ? (dir * ACT_W) / 2 : 0);
  const endX = to - dir * (busy(step.to, y) ? ACT_W / 2 : 0) - dir * 1;
  const label = `${number}${step.label}`;

  return (
    `<path d="M${round(startX)} ${round(y)}H${round(endX)}" ${line} />` +
    messageHead(step.arrow, endX, y, dir, color) +
    text(label, (startX + endX) / 2, y - 7, { color: INK })
  );
}

export interface SequenceOptions {
  /** Adds element ids, the way the diagram renderer does. */
  interactive?: boolean;
  /** Draws a ring round one step, so the editor can show the selection. */
  highlight?: string | null;
}

/** The whole diagram as an `<svg>` element. */
export function renderSequence(
  sequence: SequenceDiagram,
  options: SequenceOptions = {},
): string {
  const layout = layoutSequence(sequence);
  const { width, height } = layout;
  const parts: string[] = [];

  // Lifelines, then the frames over them, then everything else.
  for (const actor of sequence.actors) {
    const x = layout.columns.x.get(actor.id);
    const span = layout.spans.get(actor.id);
    if (x === undefined || !span) continue;
    parts.push(
      `<path d="M${round(x)} ${round(span.top)}V${round(span.bottom)}" stroke="${escapeHtml(actor.color)}" ` +
        `stroke-width="1.2" stroke-dasharray="5 5" opacity="0.55" />`,
    );
    if (span.destroyed) {
      parts.push(
        `<path d="M${round(x - 7)} ${round(span.bottom - 7)}l14 14M${round(x + 7)} ` +
          `${round(span.bottom - 7)}l-14 14" stroke="${escapeHtml(actor.color)}" stroke-width="2" ` +
          `stroke-linecap="round" />`,
      );
    }
  }

  for (const frame of layout.frames) parts.push(fragmentFrame(frame));

  if (sequence.activations) {
    for (const bar of layout.bars) {
      const x = layout.columns.x.get(bar.actor);
      const actor = sequence.actors.find((entry) => entry.id === bar.actor);
      if (x === undefined) continue;
      parts.push(
        `<rect x="${round(x - ACT_W / 2 + bar.depth * BAR_STEP)}" y="${round(bar.top)}" ` +
          `width="${ACT_W}" height="${round(Math.max(12, bar.bottom - bar.top))}" rx="2" ` +
          `fill="#ffffff" stroke="${escapeHtml(actor?.color ?? INK)}" stroke-width="1.3" />`,
      );
    }
  }

  for (const row of layout.rows) {
    const body =
      row.kind === "message"
        ? messageRow(row, layout, sequence)
        : row.kind === "note"
          ? noteShape(row)
          : `<path d="M0 ${round(row.y)}H${round(width)}" stroke="${LINE}" stroke-width="1" ` +
            `stroke-dasharray="2 4" />` +
            (row.step.label
              ? `<rect x="${round(width / 2 - textWidth(row.step.label, 11) / 2 - 10)}" ` +
                `y="${round(row.y - 11)}" width="${round(textWidth(row.step.label, 11) + 20)}" ` +
                `height="22" rx="11" fill="#f1f5f9" stroke="${LINE}" stroke-width="1" />` +
                text(row.step.label, width / 2, row.y + 4, { size: 11, color: DIM, bold: true })
              : "");
    const ring =
      options.highlight === row.step.id
        ? `<rect x="2" y="${round(row.y - 22)}" width="${round(width - 4)}" height="44" rx="6" ` +
          `fill="none" stroke="#4f46e5" stroke-width="1.4" stroke-dasharray="4 3" opacity="0.7" />`
        : "";
    parts.push(
      options.interactive
        ? `<g data-step="${escapeHtml(row.step.id)}">${ring}${body}</g>`
        : `${ring}${body}`,
    );
  }

  // The heads last, so a lifeline never shows through one, and a head
  // a `create` message moved down sits over the message that made it.
  for (const actor of sequence.actors) {
    const x = layout.columns.x.get(actor.id);
    const w = layout.columns.w.get(actor.id);
    if (x === undefined || w === undefined) continue;
    const born = layout.createdAt.get(actor.id);
    const top = born !== undefined ? born - HEAD_H / 2 : PAD;
    parts.push(
      options.interactive
        ? `<g data-actor="${escapeHtml(actor.id)}">${actorHead(actor, x, top, w)}</g>`
        : actorHead(actor, x, top, w),
    );
  }

  const background =
    sequence.background && sequence.background !== "transparent"
      ? `<rect width="${round(width)}" height="${round(height)}" fill="${escapeHtml(sequence.background)}" />`
      : "";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" ` +
    `width="${round(width)}" height="${round(height)}" role="img">` +
    background +
    parts.join("") +
    `</svg>`
  );
}
