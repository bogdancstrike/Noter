import {
  clockText,
  dayNumber,
  formatDate,
  isIsoDate,
  isoDate,
  minutesToOffset,
  offsetToMinutes,
  todayIso,
  weekday,
  workCalendar,
} from "../shared/project";
import type { ProjectCalendar } from "../shared/types";
import { h } from "./dom";

/**
 * A date picker that opens beside the field being edited: a month of
 * days, the plan's days off shaded, today ringed, the current date
 * filled, and — when the plan works in hours — the times of its working
 * day to pick from. The way Project drops a calendar down from a date
 * cell, without the browser's own date input and its locale formats.
 *
 * Keys: arrows move a day (up and down a week), Page Up and Page Down a
 * month, Enter picks, Escape closes. A click outside closes it.
 */

export interface DatePickerOptions {
  /** ISO date, or null for none yet. */
  value: string | null;
  /** Minutes past midnight, when the field has a time. */
  minutes?: number | null;
  /** Offer the times of the working day. */
  withTime?: boolean;
  /** An end (finish) rather than a start: decides the times offered. */
  end?: boolean;
  /** Days off are shaded from this calendar. */
  calendar?: ProjectCalendar;
  today?: string | null;
  onPick: (date: string, minutes: number | null) => void;
  /** Offers a Clear button, for a field that can be empty (a deadline). */
  onClear?: () => void;
}

let open: { element: HTMLElement; close: () => void } | null = null;

export function closeDatePicker(): void {
  open?.close();
}

export function datePickerOpen(): boolean {
  return open !== null;
}

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The times a working day offers, every half hour, as minutes past midnight. */
export function workingTimes(hoursPerDay: number, end: boolean): number[] {
  const slots = Math.round(hoursPerDay * 2);
  const times: number[] = [];
  for (let n = 0; n <= slots; n += 1) times.push(offsetToMinutes(n / slots, hoursPerDay, end && n > 0));
  return [...new Set(times)];
}

export function openDatePicker(anchor: HTMLElement, options: DatePickerOptions): void {
  closeDatePicker();
  const cal = options.calendar ? workCalendar(options.calendar) : null;
  const holidays = new Set(options.calendar?.holidays ?? []);
  const today = dayNumber(options.today && isIsoDate(options.today) ? options.today : todayIso());
  let picked = options.value && isIsoDate(options.value) ? dayNumber(options.value) : null;
  let focus = picked ?? today;
  let minutes = options.minutes ?? null;
  const hoursPerDay = options.calendar?.hoursPerDay ?? 8;

  const element = h("div.dp", { role: "dialog", "aria-label": "Pick a date", tabindex: "-1" });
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
        h("button.dp__nav", { text: "‹", title: "Previous month (Page Up)", type: "button", onClick: () => shift(-1) }),
        h("strong.dp__title", { text: `${MONTH[month]} ${year}` }),
        h("button.dp__nav", { text: "›", title: "Next month (Page Down)", type: "button", onClick: () => shift(1) }),
      ),
      h("div.dp__grid", {}, ...DAY.map((name) => h("span.dp__dow", { text: name }))),
    );
    const grid = element.lastElementChild as HTMLElement;
    for (let day = start; day < start + 42; day += 1) {
      const inMonth = new Date(day * 86_400_000).getUTCMonth() === month;
      const off = cal ? !cal.isWork(day) : weekday(day) === 0 || weekday(day) === 6;
      const cell = h("button.dp__day", {
        type: "button",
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
        title: `${formatDate(isoDate(day), true)}${holidays.has(isoDate(day)) ? " · holiday" : off ? " · not worked" : ""}`,
      });
      cell.addEventListener("click", () => choose(day));
      grid.appendChild(cell);
    }

    if (options.withTime) {
      const times = workingTimes(hoursPerDay, !!options.end);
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
  };

  element.addEventListener("keydown", (event) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.target instanceof HTMLSelectElement && event.key !== "Escape" && event.key !== "Enter") return;
    if (step[event.key] !== undefined) {
      focus += step[event.key]!;
      paint();
      element.focus();
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      const date = new Date(focus * 86_400_000);
      const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (event.key === "PageUp" ? -1 : 1), date.getUTCDate()));
      focus = Math.round(target.getTime() / 86_400_000);
      paint();
      element.focus();
    } else if (event.key === "Enter") {
      choose(focus);
    } else if (event.key === "Escape") {
      close();
      anchor.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });

  paint();
  document.body.appendChild(element);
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
    disabled: options.disabled,
    html: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  });
  const wrap = h("div.dp-field", {}, input, button);
  button.addEventListener("click", () => {
    const [datePart, timePart] = input.value.trim().split(/[ T]/);
    const time = timePart && /^\d{1,2}:\d{2}$/.test(timePart) ? Number(timePart.split(":")[0]) * 60 + Number(timePart.split(":")[1]) : options.minutes ?? null;
    openDatePicker(wrap, {
      ...options,
      value: datePart && isIsoDate(datePart) ? datePart : null,
      minutes: time,
      onPick: (date, minutes) => {
        const text = minutes === null ? date : `${date} ${clockText(minutes)}`;
        input.value = text;
        onCommit(text);
      },
    });
  });
  return wrap;
}

export { minutesToOffset };
