/**
 * The explorer's filter box. It is made once and never drawn again, so a
 * dead key, an input method and the caret are never cut off; the rows
 * follow a pause in typing, not each key (docs/AUDIT-FIXES.md, section d).
 */
import { iconSvg } from "../shared/icons";
import { h } from "./dom";
import { explorerFilter, setExplorerFilter } from "./explorertree";

/** How long typing must pause before the rows are filtered. */
const PAUSE_MS = 120;

/** `changed` draws the rows for the new filter; `down` takes the keys into them. */
export function filterBox(changed: () => void, down: () => void): HTMLElement {
  let pause: ReturnType<typeof setTimeout> | undefined;
  const input = h("input.side__filter.explorer__filter", {
    type: "search",
    placeholder: "Filter notes and pages",
    "aria-label": "Filter notes and pages",
  }) as HTMLInputElement;
  const now = () => {
    clearTimeout(pause);
    if (input.value === explorerFilter()) return;
    setExplorerFilter(input.value);
    changed();
  };
  const soon = () => {
    clearTimeout(pause);
    pause = setTimeout(now, PAUSE_MS);
  };
  // What an input method is still putting together is not a word yet.
  input.addEventListener("input", (event) => (event as InputEvent).isComposing || soon());
  input.addEventListener("compositionend", soon);
  input.addEventListener("change", now);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      now();
      down();
    } else if (event.key === "Escape" && input.value) {
      event.stopPropagation();
      input.value = "";
      now();
    }
  });
  return h("div.side__search", {}, h("span.side__search-icon", { html: iconSvg("lucide:search", 13), "aria-hidden": "true" }), input);
}
