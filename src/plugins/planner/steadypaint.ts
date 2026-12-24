/**
 * Redrawing a view under someone's hands. The planner is built again
 * from the plan on every change, and a rebuild takes away the very
 * controls in use. This holds it steady:
 *
 * - while the pointer is down inside the view nothing is rebuilt, so the
 *   press, the field it takes the focus from and the click it ends in all
 *   meet the same controls; one redraw follows the release;
 * - a Tab is held in the same way, until the focus has moved;
 * - what was typed belongs to what the view was on (`about`): `take()` it
 *   before turning to something else, or it is dropped, never moved over;
 * - after a redraw the focus, the caret and what was typed but not yet
 *   taken are put back on the same control, found by its key; when that
 *   control is gone, what was typed is taken as if the field had been left.
 * It knows nothing about plans. It listens on the window only while the pointer is down.
 */
export interface SteadyView {
  /** What the view is on. What was typed about one thing is never put into another, whatever ids they share. */
  about(): string;
  /** Builds the view again, from nothing. It may put the focus somewhere new itself. */
  draw(): void;
  /** The focus was in the view and its control is gone: ids of what it was in, the nearest first. */
  lost(within: string[]): void;
}

interface Mark {
  key: string;
  /** Ids of the elements around it, the nearest first. */
  within: string[];
  field: Field | null;
  /** Typed and not taken yet, or null. */
  draft: string | null;
  caret: [number, number] | null;
}

type Field = HTMLInputElement | HTMLTextAreaElement;

const CONTROLS = "input, textarea, select, button, [tabindex]";

function fieldOf(el: Element | null): Field | null {
  return el?.matches("textarea, input:not([type=checkbox]):not([type=radio])") ? (el as Field) : null;
}

const nameOf = (el: Element) => el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent?.trim() || "";

export class SteadyPaint {
  private held = false;
  private due = false;
  private drawing = false;
  /** What the view was on when it was last drawn. */
  private on = "";
  /** The control last pressed: a click does not focus a button everywhere. */
  private pressed: Element | null = null;
  /** The field with the focus, and its value when it was last taken. */
  private taken: { field: Field; value: string } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly view: SteadyView,
  ) {
    root.addEventListener("pointerdown", (event) => this.hold(event), true);
    root.addEventListener("keydown", (event) => this.holdTab(event));
    root.addEventListener("focusin", (event) => {
      const field = fieldOf(event.target as Element);
      this.taken = field && { field, value: field.value };
    });
    root.addEventListener("change", (event) => {
      if (this.taken?.field === event.target) this.taken.value = this.taken.field.value;
    }, true);
    root.addEventListener("focusout", () => {
      if (!this.drawing) this.take();
    });
  }

  /** Draws the view again: now, or once the pointer is released. `now` is for a change the pointer itself is making. */
  paint(now = false): void {
    const about = this.view.about();
    // Another thing in view is drawn at once: the controls still there would act on it.
    if (this.drawing || (this.held && !now && about === this.on)) {
      this.due = true;
      return;
    }
    const kept = this.mark();
    const mark = about === this.on ? kept : null;
    this.on = about;
    this.due = false;
    this.drawing = true;
    try {
      this.view.draw();
    } finally {
      this.drawing = false;
    }
    if (mark) this.restore(mark);
    if (this.due) this.paint(now);
  }

  /** Takes what was typed in the field in use, as leaving it does. The view calls this before it turns to something else. */
  take(): void {
    const { taken } = this;
    this.taken = null;
    if (taken && taken.field.value !== taken.value) taken.field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /**
   * The same with the field still in use (the view is read, not left):
   * its text stays as typed, half a date or a space at the end too, and
   * so does the caret. What was refused is offered again on leaving.
   */
  takeOpen(): void {
    const { taken } = this;
    if (!taken || taken.field.value === taken.value) return;
    const key = this.root.contains(taken.field) ? this.keyOf(taken.field) : null;
    const { value: typed } = taken.field;
    const caret = caretOf(taken.field);
    this.take();
    const field = key && fieldOf(this.find(key));
    if (!field || field !== document.activeElement) return;
    const refused = field.value === taken.value;
    this.taken = { field, value: refused ? field.value : typed };
    if (field.value === typed) return;
    field.value = typed;
    if (caret) placeCaret(field, caret);
  }

  /* ---------- the pointer ---------- */

  private hold(event: PointerEvent): void {
    this.pressed = (event.target as Element).closest(CONTROLS);
    if (this.held) return;
    this.held = true;
    const over = new AbortController();
    const release = () => {
      over.abort();
      this.held = false;
      // After the click this release makes, which may well redraw by itself.
      setTimeout(() => {
        if (this.held) return;
        if (this.due) this.paint();
        this.pressed = null;
      });
    };
    const on = (type: string, when: (event: Event) => boolean = () => true) =>
      window.addEventListener(type, (e) => when(e) && release(), { capture: true, signal: over.signal });
    for (const type of ["pointerup", "pointercancel", "dragend"]) on(type);
    // A select's own menu can swallow the release: choosing from it, a key, or the pointer moving with no button down end the press too.
    on("change", (e) => (e.target as Element).matches?.("select"));
    on("keydown", (e) => !["Shift", "Control", "Alt", "Meta"].includes((e as KeyboardEvent).key));
    on("pointermove", (e) => (e as PointerEvent).buttons === 0);
  }

  /** Tab takes what a field holds first, and only then finds the next one. One with another use (the next cell) is not held. */
  private holdTab(event: KeyboardEvent): void {
    if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || this.held) return;
    this.held = true;
    setTimeout(() => {
      this.held = false;
      if (this.due) this.paint();
    });
  }

  /* ---------- the control in use ---------- */

  /** A control's name that holds across a redraw: its id, or its kind, label and place in the nearest element with one; and what it is about. */
  private keyOf(el: Element): string {
    const about = el.closest("[data-about]")?.getAttribute("data-about") ?? "";
    if (el.id) return JSON.stringify([about, el.id]);
    const home = this.homeOf(el);
    return JSON.stringify([about, home.id, el.tagName, nameOf(el), this.alike(home, el.tagName, nameOf(el)).indexOf(el)]);
  }

  private homeOf(el: Element): Element {
    return el.parentElement?.closest("[id]") ?? this.root;
  }

  private alike(home: ParentNode, tag: string, name: string): Element[] {
    return [...home.querySelectorAll(tag)].filter((el) => nameOf(el) === name);
  }

  private find(key: string): HTMLElement | null {
    const [about, id, tag, name, nth] = JSON.parse(key) as [string, string, string?, string?, number?];
    const home = document.getElementById(id);
    const el = home && tag ? this.alike(home, tag, name!)[nth!] : home;
    return el && this.root.contains(el) && (el.closest("[data-about]")?.getAttribute("data-about") ?? "") === about ? (el as HTMLElement) : null;
  }

  private mark(): Mark | null {
    const active = document.activeElement;
    const el = active && active !== document.body ? active : this.pressed;
    this.pressed = null;
    if (!el || el === this.root || !this.root.contains(el)) return null;
    const within: string[] = [];
    for (let at = el.parentElement; at && at !== this.root; at = at.parentElement) if (at.id) within.push(at.id);
    const field = fieldOf(el);
    const draft = field && this.taken?.field === field && field.value !== this.taken.value ? field.value : null;
    return { key: this.keyOf(el), within, field, draft, caret: field && caretOf(field) };
  }

  private restore(mark: Mark): void {
    const moved = this.root.contains(document.activeElement) && document.activeElement !== this.root;
    const el = moved ? null : this.find(mark.key);
    const field = fieldOf(el);
    if (el && !(el as HTMLButtonElement).disabled && (mark.draft === null || field)) {
      if (el !== document.activeElement) el.focus({ preventScroll: true });
      if (field && mark.draft !== null) field.value = mark.draft;
      if (field && mark.caret) placeCaret(field, mark.caret);
      if (document.activeElement === el) return;
    }
    // Nowhere to put it back: taken where it was typed.
    if (mark.draft !== null) mark.field!.dispatchEvent(new Event("change", { bubbles: true }));
    const active = document.activeElement;
    if (!active || active === document.body) this.view.lost(mark.within);
  }
}

/** Where the caret is, or null in a field that has none (a number, a date). */
function caretOf(field: Field): [number, number] | null {
  return field.selectionStart === null || field.selectionEnd === null ? null : [field.selectionStart, field.selectionEnd];
}

function placeCaret(field: Field, [from, to]: [number, number]): void {
  if (field.selectionStart !== null) field.setSelectionRange(from, to);
}
