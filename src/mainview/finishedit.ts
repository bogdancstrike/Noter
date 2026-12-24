/**
 * Redrawing something under the person's hands (docs/AUDIT-FIXES.md,
 * section d). A redraw takes away the very controls in use, so:
 *
 * - a change made from outside a field first finishes the field
 *   (`finishField`), or what was typed in it goes with it;
 * - the redraw waits while a mouse button is down (`afterRelease`), so a
 *   press, the field it takes the focus from and the click it ends in all
 *   meet the same controls. After it, the field in use is in use again.
 *
 * The planner has the same for a whole view of its own, with controls
 * found by more than their id (plugins/planner/steadypaint.ts).
 */

type Field = HTMLInputElement | HTMLTextAreaElement;

function fieldOf(el: Element | null): Field | null {
  return el?.matches("textarea, input:not([type=checkbox]):not([type=radio])") ? (el as Field) : null;
}

/* ---------- the field in use ---------- */

/** The field with the focus, and its value when it was last taken (a `change`). */
let taken: { field: Field; value: string } | null = null;

document.addEventListener("focusin", (event) => {
  const field = fieldOf(event.target as Element);
  taken = field && { field, value: field.value };
}, true);
document.addEventListener("change", (event) => {
  if (taken?.field === event.target) taken.value = taken.field.value;
}, true);

const typedIn = (field: Field | null) => !!field && taken?.field === field && taken.value !== field.value;
const change = (field: Field) => field.dispatchEvent(new Event("change", { bubbles: true }));

/**
 * Finishes the field in use inside `root`, as leaving it would: it hears
 * its `change` (once) and its `blur`. True when there was one.
 */
export function finishField(root: HTMLElement): boolean {
  const el = document.activeElement as HTMLElement | null;
  const field = fieldOf(el);
  if (!el || !root.contains(el) || (!field && !el.isContentEditable)) return false;
  const kept = taken;
  el.blur();
  // The engine tells what a person typed; what a script put there it does not.
  if (field && kept?.field === field && kept.value !== field.value) change(field);
  return true;
}

/* ---------- the pointer ---------- */

let held = false;
const waiting = new Map<object, () => void>();

document.addEventListener("pointerdown", hold, true);

function hold(): void {
  if (held) return;
  held = true;
  const over = new AbortController();
  const release = () => {
    over.abort();
    held = false;
    // After the click this release makes, which may well redraw by itself.
    setTimeout(() => {
      if (held) return;
      const due = [...waiting.values()];
      waiting.clear();
      for (const repaint of due) steadily(repaint);
    });
  };
  const on = (type: string, when: (event: Event) => boolean = () => true) =>
    window.addEventListener(type, (event) => when(event) && release(), { capture: true, signal: over.signal });
  for (const type of ["pointerup", "mouseup", "pointercancel", "dragend"]) on(type);
  // The window loses the pointer; or a select's own menu swallows the release: a choice, a key, or the pointer moving with no button down end the press too.
  on("blur", (event) => !(event.target instanceof Node));
  on("change", (event) => (event.target as Element).matches?.("select"));
  on("keydown", (event) => !["Shift", "Control", "Alt", "Meta"].includes((event as KeyboardEvent).key));
  on("pointermove", (event) => (event as PointerEvent).buttons === 0);
}

/**
 * Runs `repaint` when no mouse button is held: at once, or after the
 * release and its click, once for each key (the last one asked for). The
 * field with the focus keeps focus, caret and what was typed in it, found
 * again by its id; an id shared by things that differ says which with
 * `data-about` on it or around it.
 */
export function afterRelease(key: object, repaint: () => void): void {
  if (held) waiting.set(key, repaint);
  else steadily(repaint);
}

const aboutOf = (el: Element) => el.closest("[data-about]")?.getAttribute("data-about") ?? "";

function steadily(repaint: () => void): void {
  const field = fieldOf(document.activeElement);
  if (!field) return repaint();
  const { id } = field;
  const about = aboutOf(field);
  const draft = typedIn(field) ? field.value : null;
  const caret = field.selectionStart === null ? null : ([field.selectionStart, field.selectionEnd!] as const);
  repaint();
  if (field.isConnected) return;
  const now = document.activeElement;
  const again = id && (!now || now === document.body) ? fieldOf(document.getElementById(id)) : null;
  if (again && !again.disabled && aboutOf(again) === about) {
    again.focus({ preventScroll: true });
    if (draft !== null) {
      again.value = draft;
      // Put there by a script: the engine would not tell of it when the field is left.
      again.addEventListener("focusout", () => typedIn(again) && change(again), { once: true });
    }
    if (caret && again.selectionStart !== null) again.setSelectionRange(...caret);
  } else if (draft !== null) change(field); // nowhere to put it back: taken where it was typed
}
