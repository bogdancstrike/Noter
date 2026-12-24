/**
 * The diagrams drawn from code (mermaidview.ts), kept with what they were
 * drawn from: a repaint of the page builds its views anew, and must not draw
 * again what did not change. One drawing serves every view that asks for it,
 * also while it is being made.
 */

/** What a render gives: markup for the view now, and the light SVG for the saved file. */
export interface Drawing {
  html: string;
  light: string;
}

/** Whether somebody still wants the drawing; asked again when its turn comes. */
export type Wanted = () => boolean;

/** Nobody wanted the drawing any more when its turn came. */
export class Unwanted extends Error {}

/** Drawings kept; past it the one longest unused goes. */
export const DRAWINGS_KEPT = 100;

interface Entry {
  made: Promise<Drawing>;
  /** Set once made. */
  drawing?: Drawing;
  askers: Wanted[];
}

const entries = new Map<string, Entry>();

function used(key: string, entry: Entry): void {
  entries.delete(key);
  entries.set(key, entry);
  if (entries.size > DRAWINGS_KEPT) entries.delete(entries.keys().next().value!);
}

/** The drawing kept under `key`, if it was made. */
export function keptDrawing(key: string): Drawing | null {
  const entry = entries.get(key);
  if (!entry?.drawing) return null;
  used(key, entry);
  return entry.drawing;
}

/** The drawing under `key`: the kept one, the one being made, or a new one from `make`. A failure is not kept. */
export function drawingOf(key: string, wanted: Wanted, make: (wanted: Wanted) => Promise<Drawing>): Promise<Drawing> {
  const known = entries.get(key);
  if (known) {
    known.askers.push(wanted);
    used(key, known);
    return known.made;
  }
  const askers = [wanted];
  const entry: Entry = { askers, made: make(() => askers.some((ask) => ask())) };
  used(key, entry);
  entry.made.then(
    (drawing) => {
      entry.drawing = drawing;
      askers.length = 0;
    },
    () => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  );
  return entry.made;
}
