/**
 * Controls bound to the note: a text field, slider or colour that writes
 * into the document as it changes, and is one undo step per spell.
 *
 * A spell starts at the first real change, so visiting a field and
 * leaving it does nothing at all, and ends when the field is left (a
 * slider or colour: when it settles). Every change in between marks the
 * note and is heard by its listeners (drafts, the index), with no more
 * steps. An undo or another edit in the middle ends the spell too: what
 * is typed next can be undone on its own.
 *
 * Rich text (editor.ts) and code (codeeditor.ts) have undo points of
 * their own and do not use this.
 */
import { beginStep, noteChanged, type Session } from "./opennote";
import { activeNote, paint, typed, type Pane } from "./state";
import type { NoterDoc } from "../shared/types";

export interface Spell {
  /** One change, already shown where it was made. `during` redraws what else shows it (the title bar and explorer, unless given). */
  write(mutate: () => void, during?: () => void): void;
  /** Ends the spell. True when something was written. */
  end(): boolean;
}

/** A spell on a note: the one in front when the control was drawn, whatever is in front when it is left. */
export function newSpell(note: Session = activeNote()): Spell {
  let step: NoterDoc | null = null;
  return {
    write(mutate, during) {
      if (!step || note.past.at(-1) !== step) step = beginStep(note);
      mutate();
      if (during) {
        noteChanged(note);
        during();
      } else typed(note);
    },
    end() {
      const wrote = step !== null;
      step = null;
      return wrote;
    },
  };
}

type Control = HTMLInputElement | HTMLTextAreaElement;

export interface BindOptions {
  /** Redraws what shows the value while it changes. */
  during?: () => void;
  /** Panes painted when the spell ends, if anything changed. */
  after?: Pane[];
}

/** Binds a control: `apply` writes its value into the document. Returns the spell, for keys that write too. */
export function bindSpell<T extends HTMLElement>(control: T, apply: (value: string) => void, options: BindOptions = {}, read: () => string = () => (control as unknown as Control).value): Spell {
  const spell = newSpell();
  const end = () => {
    if (spell.end() && options.after) paint(...options.after);
  };
  control.addEventListener("input", () => spell.write(() => apply(read()), options.during));
  control.addEventListener("blur", end);
  // A slider let go, a colour chosen: that spell is over though the control keeps the keyboard.
  if (control instanceof HTMLInputElement && (control.type === "range" || control.type === "color")) control.addEventListener("change", end);
  return spell;
}
