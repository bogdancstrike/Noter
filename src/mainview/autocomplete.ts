/**
 * Inline autocomplete in rich-text fields: `@` mentions and `[[` links.
 *
 * Typing `@` (at the start of a line or after a space) opens a small list
 * at the caret: the note's pages, fuzzy filtered by what follows the `@`,
 * the dates Today, Tomorrow and Yesterday, "Pick a date…" (the calendar
 * from `datepicker.ts`), and last "Create page “…”" for the typed text
 * (a sibling of the current page) unless a page has that title already.
 * Typing `[[` opens the same list with pages only; typing `]]` takes the
 * best match.
 *
 *   - A page chosen after `@` becomes a mention, `<a href="#pg…"
 *     class="mention">@Title</a>`; after `[[` a plain page link. Either is
 *     an ordinary page link, so backlinks and the graph count it.
 *   - A date goes in as text, `YYYY-MM-DD`, as dates are written
 *     everywhere else in the app.
 *   - Up and Down move, Enter or Tab choose, Escape closes and leaves the
 *     typed text as it is (and the list stays shut for that trigger).
 *     A space after an `@` query that matches nothing closes it too.
 *   - A link goes in with a space after it; a space typed straight after
 *     that is taken as that space, so there is never a double one.
 *
 * The caret never leaves the field: the list is a `listbox` the field
 * points at with `aria-controls` and `aria-activedescendant`, and the
 * pointer picks from it without taking the focus.
 *
 * Page links in a field are followed from here as well: Ctrl/Cmd-click
 * on any page link, or a plain click on a mention chip.
 *
 * What to offer and how a trigger is recognised is DOM-free and tested,
 * in `shared/mentions.ts`; the editor only calls `attachAutocomplete` on
 * each rich-text field it makes.
 */
import { newPage } from "../shared/document";
import { highlightRuns } from "../shared/fuzzy";
import { findTrigger, hasMatch, pageChoiceHtml, suggestions, type Choice, type Trigger } from "../shared/mentions";
import { insertAfter } from "../shared/pagetree";
import { todayIso } from "../shared/dates";
import { iconSvg } from "../shared/icons";
import { placePopup } from "../shared/popplace";
import { openDatePicker } from "./datepicker";
import { h } from "./dom";
import { followHref } from "./navigate";
import { currentPage, edit, state } from "./state";

/** The stretch of a text node the chosen item replaces: the trigger and its query. */
interface Span {
  node: Text;
  start: number;
  end: number;
}

interface OpenList extends Span {
  field: HTMLElement;
  trigger: Trigger;
  query: string;
  choices: Choice[];
  active: number;
  pop: HTMLElement;
}

let open: OpenList | null = null;
/** The trigger last closed with Escape (or a space): it stays shut until it is gone. */
let dismissed: { node: Text; start: number } | null = null;
let listCount = 0;
/**
 * The space put after the last inserted link, while the caret is still
 * just after it: a space typed there is swallowed (see `swallowSpace`).
 */
let autoSpace: { field: HTMLElement; node: Text; offset: number } | null = null;

// The list is placed once, at the caret: scrolling the sheet under it closes it.
// (Not the explorer's own list, which scrolls by itself when it is drawn again.)
document.addEventListener(
  "scroll",
  (event) => {
    if (open && (event.target as Node).contains(open.field)) close();
  },
  true,
);

/**
 * Wires a rich-text field up. Call it before the field's own keydown
 * listener is added, so the list gets Enter, Tab and the arrows first.
 */
export function attachAutocomplete(field: HTMLElement): void {
  field.addEventListener("input", (event) => {
    if ((event as InputEvent).isComposing) return;
    update(field);
  });
  field.addEventListener("keydown", (event) => {
    if (onKey(event, field) || swallowSpace(event, field)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });
  field.addEventListener("blur", () => {
    if (open?.field === field) close();
    if (autoSpace?.field === field) autoSpace = null;
  });
  field.addEventListener("click", (event) => followLink(event, field));
}

/** Ctrl/Cmd-click on a page link, or a click on a mention, goes to the page. */
function followLink(event: MouseEvent, field: HTMLElement): void {
  const anchor = (event.target as Element | null)?.closest?.("a");
  if (!anchor || !field.contains(anchor)) return;
  if (!(event.ctrlKey || event.metaKey || anchor.classList.contains("mention"))) return;
  const href = anchor.getAttribute("href");
  if (!href?.startsWith("#")) return;
  event.preventDefault();
  followHref(href);
}

/* ------------------------------------------------------------------ *
 * Reading the caret
 * ------------------------------------------------------------------ */

/** The trigger before the caret in this field, with the text node it sits in. */
function triggerAtCaret(field: HTMLElement): (Span & { trigger: Trigger; query: string; closed: boolean }) | null {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || !selection.anchorNode) return null;
  const node = selection.anchorNode;
  if (!(node instanceof Text) || !field.contains(node)) return null;
  // Not inside a link or a code chip: what is typed there is literal.
  const inside = node.parentElement?.closest("a, code");
  if (inside && field.contains(inside)) return null;
  const found = findTrigger(node.data.slice(0, selection.anchorOffset));
  if (!found) return null;
  return { node, start: found.start, end: selection.anchorOffset, trigger: found.trigger, query: found.query, closed: found.closed };
}

/** After each keystroke: open, refilter, take a closed `[[…]]`, or close. */
function update(field: HTMLElement): void {
  const at = triggerAtCaret(field);
  if (!at) {
    close();
    dismissed = null;
    return;
  }
  if (dismissed && dismissed.node === at.node && dismissed.start === at.start) return;
  dismissed = null;
  const choices = suggestions(at.trigger, at.query, state.doc.pages, currentPage().id);
  if (at.closed) {
    close();
    // `[[]]` names nothing: it stays as typed.
    const best = at.query.trim() ? choices[0] : undefined;
    if (best) choose(field, at, at.trigger, best);
    return;
  }
  // A space after a query nothing matches: it was ordinary writing.
  if (at.trigger === "@" && /\s$/.test(at.query) && !hasMatch(choices)) {
    close();
    dismissed = { node: at.node, start: at.start };
    return;
  }
  if (!choices.length) {
    close();
    return;
  }
  if (open && open.field !== field) close();
  // The list has changed with the query, so the best match is active again.
  show({ ...at, field, choices, active: 0, pop: open?.pop ?? h("div") });
}

/* ------------------------------------------------------------------ *
 * The list
 * ------------------------------------------------------------------ */

function close(): void {
  if (!open) return;
  open.pop.remove();
  open.field.removeAttribute("aria-controls");
  open.field.removeAttribute("aria-activedescendant");
  open.field.removeAttribute("aria-expanded");
  open = null;
}

/** Draws the list, in place of the one already open (`next.pop`) if there is one. */
function show(next: OpenList): void {
  const id = next.pop.id || `ac-${++listCount}`;
  const pop = h("div.ac", {
    id,
    role: "listbox",
    "aria-label": next.trigger === "@" ? "Mention a page or insert a date" : "Link to a page",
    // Picking with the pointer must not take the caret out of the field.
    onMouseDown: (event: MouseEvent) => event.preventDefault(),
  });
  next.choices.forEach((choice, index) => {
    const option = h(
      "div.ac__opt",
      {
        id: `${id}-${index}`,
        role: "option",
        "aria-selected": String(index === next.active),
        onMouseMove: () => {
          if (open && open.active !== index) setActive(index);
        },
        onClick: () => {
          const list = open;
          if (!list) return;
          close();
          choose(list.field, list, list.trigger, choice);
        },
      },
      ...optionBody(choice),
    );
    if (index === next.active) option.classList.add("is-active");
    // "Create page" sits apart from the pages above it.
    if (choice.kind === "create" && index > 0) option.classList.add("ac__opt--create");
    pop.append(option);
  });
  next.pop.replaceWith(pop);
  if (!pop.isConnected) document.body.appendChild(pop);
  open = { ...next, pop };
  next.field.setAttribute("aria-controls", id);
  next.field.setAttribute("aria-expanded", "true");
  next.field.setAttribute("aria-activedescendant", `${id}-${next.active}`);
  place(pop, next);
}

/** The icon, label and hint of one line. */
function optionBody(choice: Choice): HTMLElement[] {
  const icon = (name: string) => h("span.ac__icon", { html: iconSvg(name, 14) });
  switch (choice.kind) {
    case "page":
      return [
        icon("lucide:file-text"),
        h(
          "span.ac__label",
          {},
          ...highlightRuns(choice.title, choice.positions).map((run) => (run.hit ? h("b", { text: run.text }) : run.text)),
        ),
        choice.trail ? h("span.ac__hint", { text: choice.trail }) : null,
      ].filter((el): el is HTMLElement => el !== null);
    case "date":
      return [icon("lucide:calendar"), h("span.ac__label", { text: choice.label }), h("span.ac__hint", { text: choice.iso })];
    case "pick":
      return [icon("lucide:calendar-days"), h("span.ac__label", { text: choice.label })];
    case "create":
      return [icon("lucide:plus"), h("span.ac__label", { text: `Create page “${choice.title}”` })];
  }
}

/**
 * Under the typed trigger, or above it when there's more room there;
 * never over the line being typed or the title and menu bar.
 */
function place(pop: HTMLElement, span: Span): void {
  const range = document.createRange();
  range.setStart(span.node, span.start);
  range.setEnd(span.node, Math.min(span.end, span.node.length));
  const box = range.getBoundingClientRect();
  pop.style.maxHeight = "";
  const bar = document.getElementById("titlebar")?.getBoundingClientRect().bottom ?? 0;
  const at = placePopup(box, { width: pop.offsetWidth, height: pop.offsetHeight }, { width: window.innerWidth, height: window.innerHeight, top: bar });
  pop.style.maxHeight = `${at.maxHeight}px`;
  pop.style.left = `${at.left}px`;
  pop.style.top = `${at.top}px`;
}

function setActive(index: number): void {
  if (!open) return;
  const options = open.pop.querySelectorAll<HTMLElement>(".ac__opt");
  options[open.active]?.classList.remove("is-active");
  options[open.active]?.setAttribute("aria-selected", "false");
  open.active = index;
  const option = options[index];
  if (!option) return;
  option.classList.add("is-active");
  option.setAttribute("aria-selected", "true");
  option.scrollIntoView({ block: "nearest" });
  open.field.setAttribute("aria-activedescendant", option.id);
}

/**
 * A space typed right after the space that came with an inserted link is
 * that space: it is not typed again. Any other key lets the space be.
 */
function swallowSpace(event: KeyboardEvent, field: HTMLElement): boolean {
  const pending = autoSpace;
  if (event.isComposing || !pending || pending.field !== field) return false;
  autoSpace = null;
  if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey) return false;
  const selection = window.getSelection();
  return !!selection?.isCollapsed && selection.anchorNode === pending.node && selection.anchorOffset === pending.offset;
}

/** The list's keys. Returns true when the key was spent on it. */
function onKey(event: KeyboardEvent, field: HTMLElement): boolean {
  if (!open || open.field !== field || event.isComposing) return false;
  if (!field.isConnected || !open.node.isConnected) {
    close();
    return false;
  }
  const count = open.choices.length;
  switch (event.key) {
    case "ArrowDown":
      setActive((open.active + 1) % count);
      return true;
    case "ArrowUp":
      setActive((open.active - 1 + count) % count);
      return true;
    case "Enter":
    case "Tab": {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        close();
        return false;
      }
      const list = open;
      close();
      choose(field, list, list.trigger, list.choices[list.active]!);
      return true;
    }
    case "Escape":
      dismissed = { node: open.node, start: open.start };
      close();
      return true;
    default:
      return false;
  }
}

/* ------------------------------------------------------------------ *
 * Choosing
 * ------------------------------------------------------------------ */

function choose(field: HTMLElement, span: Span, trigger: Trigger, choice: Choice): void {
  switch (choice.kind) {
    case "page":
      replaceSpan(field, span, pageChoiceHtml(trigger, { id: choice.id, title: choice.title }));
      break;
    case "date":
      replaceSpan(field, span, choice.iso);
      break;
    case "pick":
      pickDate(field, { ...span });
      break;
    case "create":
      createPage(field, span, trigger, choice.title);
      break;
  }
}

/** Opens the calendar under the field; the picked day replaces the trigger. */
function pickDate(field: HTMLElement, span: Span): void {
  openDatePicker(field, {
    value: todayIso(),
    focus: true,
    returnFocus: field,
    onPick: (iso) => {
      field.focus();
      replaceSpan(field, span, iso);
    },
  });
}

/**
 * A new page beside the current one, titled with what was typed, and a
 * link to it in place of the trigger. The caret stays where it was: the
 * new page is there to fill in later.
 */
function createPage(field: HTMLElement, span: Span, trigger: Trigger, title: string): void {
  const here = currentPage().id;
  const page = newPage(title);
  if (!replaceSpan(field, span, pageChoiceHtml(trigger, page))) return;
  edit((doc) => {
    doc.pages = insertAfter(doc.pages, here, [page]);
  }, "sidebar");
}

/**
 * Puts markup (or plain text) where the trigger and its query were, with
 * a space after it unless one is already there, and the caret after that.
 * Returns false when the text has changed under it since.
 */
function replaceSpan(field: HTMLElement, span: Span, content: string): boolean {
  const { node, start, end } = span;
  if (!node.isConnected || !field.contains(node) || end > node.length) return false;
  // The undo point, as the editor takes it before any typed change.
  field.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, inputType: "insertReplacementText" }));
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  range.deleteContents();
  const template = document.createElement("template");
  template.innerHTML = content;
  const fragment = template.content;
  const last = fragment.lastChild;
  range.insertNode(fragment);

  // A space after the insertion, so the next word is not part of it: a
  // no-break one, which a contenteditable does not swallow at a line end.
  const after = last?.nextSibling;
  const caret = document.createRange();
  let spaced: Text;
  if (after instanceof Text && /^\s/.test(after.data)) {
    spaced = after;
  } else {
    spaced = document.createTextNode(" ");
    last?.parentNode?.insertBefore(spaced, last.nextSibling);
  }
  caret.setStart(spaced, 1);
  autoSpace = { field, node: spaced, offset: 1 };
  caret.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(caret);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}
