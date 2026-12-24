/**
 * The planner's date fields: the app's own (with its calendar), plus the
 * planner's rule that a date outside what a plan can hold (limits.ts) is
 * refused where it was typed, with the reason beside the field and the
 * text left to correct.
 */
import { dateField, h } from "./bridge";
import { dateProblem } from "./limits";

type Args = Parameters<typeof dateField>;

let shown: { box: HTMLElement; input: HTMLInputElement; clear: () => void } | null = null;

/** Says beside a field why its text cannot be used, until it is typed in again or left. */
export function sayProblem(input: HTMLInputElement, problem: string): void {
  shown?.clear();
  const box = h("div.pl-problem", { id: "pl-problem", role: "alert", text: problem });
  document.body.appendChild(box);
  const at = input.getBoundingClientRect();
  // Over the field: the calendar drops down under it.
  box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${at.top - box.offsetHeight - 4 > 0 ? at.top - box.offsetHeight - 4 : at.bottom + 4}px`;
  input.setAttribute("aria-invalid", "true");
  input.setAttribute("aria-describedby", "pl-problem");
  const over = new AbortController();
  const clear = () => {
    over.abort();
    box.remove();
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    if (shown?.box === box) shown = null;
  };
  const options = { signal: over.signal };
  input.addEventListener("input", clear, options);
  window.addEventListener("pointerdown", clear, { ...options, capture: true });
  window.addEventListener("scroll", clear, { ...options, capture: true });
  window.addEventListener("resize", clear, options);
  shown = { box, input, clear };
}

/** Takes the message away when its field went with a redraw. */
export function clearProblem(): void {
  if (shown && !shown.input.isConnected) shown.clear();
}

/** A date field that never hands on a date the plan cannot hold. */
export function planDateField(id: Args[0], value: Args[1], onCommit: Args[2], options?: Args[3]): HTMLElement {
  const wrap = dateField(
    id,
    value,
    (text) => {
      const problem = dateProblem(text);
      if (problem) sayProblem(wrap.querySelector("input")!, problem);
      else onCommit(text);
    },
    options,
  );
  return wrap;
}
