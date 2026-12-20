import { clockText, dayNumber, formatDate, isIsoDate, isoDate, todayIso, weekday } from "../shared/dates";
import { h } from "./dom";

/**
 * A date picker that opens beside the field being edited: a month of
 * days, the days off shaded (a plan's calendar, given as `DayRules` by
 * the planner plugin; weekends otherwise), today ringed, the current
 * date filled, and — when asked — the times of a working day to pick
 * from. The way Project drops a calendar down from a date
 * cell, without the browser's own date input and its locale formats.
 *
 * Keys: arrows move a day (up and down a week), Page Up and Page Down a
 * month, Home and End to the ends of the week, Enter picks, Escape
 * closes. A click outside closes it. The day the arrows are on holds the
 * real focus once the picker has it (opened from its button, or Alt ↓
 * in a date cell), so a screen reader reads each day as it is reached.
 */

/** A calendar as the picker asks it: which days are worked, which are holidays, the times of a working day. */
export interface DayRules {
  /** Whether a day (a UTC day number, shared/dates.ts) is worked. */
  isWork(day: number): boolean;
  /** ISO dates marked as holidays. */
  holidays: readonly string[];
  /** The times offered (minutes past midnight) for a start, or for an end. */
  times(end: boolean): number[];
}

/** Every half hour of a working day from 08:00 to 16:00, when no calendar says otherwise. */
function defaultTimes(): number[] {
  return Array.from({ length: 17 }, (_, n) => 8 * 60 + n * 30);
}

export interface DatePickerOptions {
  /** ISO date, or null for none yet. */
  value: string | null;
  /** Minutes past midnight, when the field has a time. */
  minutes?: number | null;
  /** Offer the times of the working day. */
  withTime?: boolean;
  /** An end (finish) rather than a start: decides the times offered. */
  end?: boolean;
  /** Days off are shaded, and times offered, from this calendar. */
  calendar?: DayRules;
  today?: string | null;
  onPick: (date: string, minutes: number | null) => void;
  /** Offers a Clear button, for a field that can be empty (a deadline). */
  onClear?: () => void;
  /** Take the focus on opening: the picker was asked for from the keyboard or its button. */
  focus?: boolean;
  /** Where the focus goes back to when Escape closes it (the anchor when it can take it). */
  returnFocus?: HTMLElement;
}

let open: { element: HTMLElement; close: () => void } | null = null;

export function closeDatePicker(): void {
  open?.close();
}

export function datePickerOpen(): boolean {
  return open !== null;
}

/** Moves the focus into an open picker, onto the day its arrows are on. */
export function focusDatePicker(): void {
  open?.element.querySelector<HTMLElement>(".dp__day--focus")?.focus();
}

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function openDatePicker(anchor: HTMLElement, options: DatePickerOptions): void {
  closeDatePicker();
  const cal = options.calendar ?? null;
  const holidays = new Set(options.calendar?.holidays ?? []);
  const today = dayNumber(options.today && isIsoDate(options.today) ? options.today : todayIso());
  let picked = options.value && isIsoDate(options.value) ? dayNumber(options.value) : null;
  let focus = picked ?? today;
  let minutes = options.minutes ?? null;

  const element = h("div.dp", { role: "dialog", "aria-label": "Pick a date", tabindex: "-1" });
  // After a repaint of the month, the focus goes back onto the focused day
  // when the picker had it, and stays in the field when it did not.
  let wantFocus = !!options.focus;
  const close = () => {
    element.remove();
    document.removeEventListener("mousedown", outside, true);
    if (open?.element === element) open = null;
  };
  const outside = (event: MouseEvent) => {
    if (!element.contains(event.target as Node) && event.target !== anchor && !anchor.contains(event.target as Node)) close();
  };
  const choose = (day: number) => {
    picked = day;
    close();
    options.onPick(isoDate(day), options.withTime ? minutes : null);
  };

  const paint = () => {
    const hadFocus = wantFocus || element.contains(document.activeElement);
    wantFocus = false;
    element.replaceChildren();
    const date = new Date(focus * 86_400_000);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const first = Math.round(Date.UTC(year, month, 1) / 86_400_000);
    const start = first - ((weekday(first) + 6) % 7);
    const shift = (delta: number) => {
      const target = new Date(Date.UTC(year, month + delta, 1));
      const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
      focus = Math.round(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), last)) / 86_400_000);
      paint();
    };

    element.append(
      h(
        "div.dp__head",
        {},
        h("button.dp__nav", { text: "‹", title: "Previous month (Page Up)", "aria-label": "Previous month", type: "button", onClick: () => shift(-1) }),
        h("strong.dp__title", { text: `${MONTH[month]} ${year}`, "aria-live": "polite" }),
        h("button.dp__nav", { text: "›", title: "Next month (Page Down)", "aria-label": "Next month", type: "button", onClick: () => shift(1) }),
      ),
      h("div.dp__grid", { role: "group", "aria-label": `${MONTH[month]} ${year}` }, ...DAY.map((name) => h("span.dp__dow", { text: name, "aria-hidden": "true" }))),
    );
    const grid = element.lastElementChild as HTMLElement;
    for (let day = start; day < start + 42; day += 1) {
      const inMonth = new Date(day * 86_400_000).getUTCMonth() === month;
      const off = cal ? !cal.isWork(day) : weekday(day) === 0 || weekday(day) === 6;
      const note = holidays.has(isoDate(day)) ? " · holiday" : off ? " · not worked" : "";
      const cell = h("button.dp__day", {
        type: "button",
        tabindex: day === focus ? "0" : "-1",
        "aria-label": `${formatDate(isoDate(day), true)}${note}`,
        "aria-pressed": String(day === picked),
        "aria-current": day === today ? "date" : null,
        text: String(new Date(day * 86_400_000).getUTCDate()),
        class: [
          inMonth ? "" : "dp__day--out",
          off ? "dp__day--off" : "",
          holidays.has(isoDate(day)) ? "dp__day--holiday" : "",
          day === today ? "dp__day--today" : "",
          day === picked ? "dp__day--on" : "",
          day === focus ? "dp__day--focus" : "",
        ]
          .filter(Boolean)
          .join(" "),
        title: `${formatDate(isoDate(day), true)}${note}`,
      });
      cell.addEventListener("click", () => choose(day));
      cell.dataset.day = String(day);
      grid.appendChild(cell);
    }

    if (options.withTime) {
      const times = cal ? cal.times(!!options.end) : defaultTimes();
      const select = h("select.dp__time", { title: "Time of day" }) as HTMLSelectElement;
      select.appendChild(h("option", { value: "", text: options.end ? "End of the day" : "Start of the day" }));
      for (const time of times) select.appendChild(h("option", { value: String(time), text: clockText(time) }));
      select.value = minutes === null ? "" : String(minutes);
      select.addEventListener("change", () => {
        minutes = select.value === "" ? null : Number(select.value);
      });
      element.appendChild(h("div.dp__row", {}, h("span", { text: "Time" }), select));
    }

    element.appendChild(
      h(
        "div.dp__foot",
        {},
        h("button.btn.btn--tiny", { type: "button", text: "Today", onClick: () => choose(today) }),
        options.onClear
          ? h("button.btn.btn--tiny.btn--quiet", {
              type: "button",
              text: "Clear",
              onClick: () => {
                close();
                options.onClear!();
              },
            })
          : null,
        h("span.dp__fill", {}),
        h("button.btn.btn--tiny.btn--quiet", { type: "button", text: "Close", onClick: close }),
      ),
    );
    if (hadFocus) element.querySelector<HTMLElement>(".dp__day--focus")?.focus();
  };

  element.addEventListener("keydown", (event) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.target instanceof HTMLSelectElement && event.key !== "Escape" && event.key !== "Enter") return;
    // The days' keys belong to the days (and the picker itself); on the
    // other buttons (Today, Close, the month arrows) Enter presses them.
    const onDays = event.target === element || (event.target as HTMLElement).classList.contains("dp__day");
    if (!onDays && event.key !== "Escape") return;
    if (step[event.key] !== undefined) {
      focus += step[event.key]!;
      paint();
      if (!element.contains(document.activeElement)) element.focus();
    } else if (event.key === "Home" || event.key === "End") {
      // To Monday, or to Sunday, of the week the focus is in.
      const offset = (weekday(focus) + 6) % 7;
      focus += event.key === "Home" ? -offset : 6 - offset;
      paint();
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      const date = new Date(focus * 86_400_000);
      const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (event.key === "PageUp" ? -1 : 1), date.getUTCDate()));
      focus = Math.round(target.getTime() / 86_400_000);
      paint();
      if (!element.contains(document.activeElement)) element.focus();
    } else if (event.key === "Enter" || (event.key === " " && event.target !== element)) {
      choose(focus);
    } else if (event.key === "Escape") {
      close();
      const back = options.returnFocus ?? (anchor.matches("input, button, select, textarea") ? anchor : anchor.querySelector<HTMLElement>("input"));
      back?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });

  paint();
  document.body.appendChild(element);
  // Focusing the day inside `paint` came too early on opening: the
  // picker was not in the page yet, so the focus went nowhere.
  if (options.focus) element.querySelector<HTMLElement>(".dp__day--focus")?.focus();
  // Under the field, kept on screen.
  const box = anchor.getBoundingClientRect();
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, box.left));
  const top = box.bottom + height + 8 > window.innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4;
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
  document.addEventListener("mousedown", outside, true);
  open = { element, close };
}

/**
 * A date field for forms: the date as text you can type in (ISO, or
 * d.m.y), and a calendar button beside it that opens the picker.
 */
export function dateField(
  id: string,
  value: string,
  onCommit: (text: string) => void,
  options: Omit<DatePickerOptions, "onPick" | "value" | "minutes"> & { disabled?: boolean; placeholder?: string; minutes?: number | null } = {},
): HTMLElement {
  const input = h("input.dp-field__input", {
    id,
    value,
    placeholder: options.placeholder ?? "2026-10-19",
    disabled: options.disabled,
  }) as HTMLInputElement;
  input.addEventListener("change", () => onCommit(input.value.trim()));
  const button = h("button.dp-field__button", {
    type: "button",
    title: "Pick from a calendar",
    "aria-label": "Pick a date from a calendar",
    "aria-haspopup": "dialog",
    disabled: options.disabled,
    html: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  });
  const wrap = h("div.dp-field", {}, input, button);
  button.addEventListener("click", () => {
    const [datePart, timePart] = input.value.trim().split(/[ T]/);
    const time = timePart && /^\d{1,2}:\d{2}$/.test(timePart) ? Number(timePart.split(":")[0]) * 60 + Number(timePart.split(":")[1]) : options.minutes ?? null;
    openDatePicker(wrap, {
      ...options,
      focus: true,
      returnFocus: button,
      value: datePart && isIsoDate(datePart) ? datePart : null,
      minutes: time,
      onPick: (date, minutes) => {
        const text = minutes === null ? date : `${date} ${clockText(minutes)}`;
        input.value = text;
        // Back to the field before the change repaints the form, so the
        // focus is found again by the field's id.
        input.focus();
        onCommit(text);
      },
    });
  });
  return wrap;
}
