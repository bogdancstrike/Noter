/**
 * The Find bar (Ctrl F): find and replace in the page in front, the way
 * IntelliJ's editor does it — a bar docked at the top of the document
 * area, a running "3 of 12", Enter / Shift Enter (and F3 / Shift F3) to
 * step, Alt C / Alt W / Alt X for Match case, Words and Regex, and a
 * Replace row that Ctrl H (the "replace" key in keymap.ts) folds out.
 * Tooltips read their keys from the keymap.
 *
 * Finding reads the page as it is drawn: the text of `.sheet`, a rich
 * text field (`.rt`) at a time so a match may run across bold or a link,
 * plus the code blocks' text areas. Matches are painted with the CSS
 * Custom Highlight API, which marks ranges without touching the DOM the
 * editor owns; where that is missing the current match is selected
 * instead.
 *
 * Replacing never edits the DOM: it finds which field of the model the
 * match lives in and replaces there (`shared/replace.ts`, text only,
 * never inside tags), through `edit()`, so it is one undo step and the
 * sheet repaints from the model.
 *
 * The bar lives outside `#doc` (the editor clears `#doc` on every
 * repaint) and is docked in a strip the document area gives up at its
 * top, so it covers nothing; a MutationObserver on `#doc`
 * re-runs the search, debounced, whenever the page changes under it.
 */
import { EditorView } from "@codemirror/view";
import { REGEX_MS } from "../shared/limits";
import { compileMatcher, DEFAULT_OPTIONS, type SearchOptions } from "../shared/search";
import { compileReplacer, replaceInDoc, replaceInHtml, replaceInText } from "../shared/replace";
import type { Block, DocPage, NoterDoc } from "../shared/types";
import { h, toast } from "./dom";
import { binding, eventMatches, withKey } from "./keymap";
import { keysReach } from "./reach";
import { currentPage, edit } from "./state";

/* ------------------------------------------------------------------ *
 * Reading the page
 * ------------------------------------------------------------------ */

/** Parts of the sheet that are the editor's furniture, not the page's words. */
const SKIP =
  "button, svg, script, style, input, select, textarea, [hidden], [aria-hidden='true'], " +
  ".sheet__meta, .sheet__append, .tbl__grip, .tbl__bar, .dgm__bar";

/** A run of text searched as one: a rich text field, a lone text node, or a code block. */
interface Group {
  el: HTMLElement;
  nodes: Text[];
  /** Where each node starts in `text`. */
  starts: number[];
  text: string;
  /** A code block's editor: `text` is all of its code, of which only the lines near the screen are drawn. */
  code?: EditorView;
}

export interface PageMatch {
  group: Group;
  start: number;
  end: number;
  /** Which match it is within its group, counting from 0: what replace counts by. */
  occurrence: number;
  /** Null for a match in a line of code that is not drawn now. */
  range: Range | null;
}

function collectGroups(root: HTMLElement): Group[] {
  const groups: Group[] = [];
  let open: Group | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        if (el.matches(SKIP)) return NodeFilter.FILTER_REJECT;
        const code = el.matches(".cm-editor") ? EditorView.findFromDOM(el) : null;
        if (code) {
          groups.push({ el, nodes: [], starts: [], text: code.state.doc.toString(), code });
          open = null;
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      }
      return (node as Text).data ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const field = text.parentElement?.closest<HTMLElement>(".rt") ?? null;
    if (field && open && open.el === field) {
      open.starts.push(open.text.length);
      open.nodes.push(text);
      open.text += text.data;
      continue;
    }
    const group: Group = { el: field ?? text.parentElement!, nodes: [text], starts: [0], text: text.data };
    groups.push(group);
    // Only a rich text field joins its nodes: elsewhere, separate
    // nodes are separate words (cells of a timeline, labels).
    open = field ? group : null;
  }
  return groups;
}

/** The DOM position of an offset in a group's joined text. */
function positionOf(group: Group, offset: number, end: boolean): [Text, number] {
  let at = 0;
  for (let i = 0; i < group.nodes.length; i += 1) {
    const start = group.starts[i]!;
    const length = group.nodes[i]!.data.length;
    // An end exactly at a node boundary stays in the earlier node.
    if (offset < start + length || (end && offset === start + length)) {
      at = i;
      break;
    }
    at = i;
  }
  return [group.nodes[at]!, Math.min(offset - group.starts[at]!, group.nodes[at]!.data.length)];
}

/** From `start` to `end` of a group's text as it is drawn; null where it is not. */
function rangeIn(group: Group, start: number, end: number): Range | null {
  const range = document.createRange();
  if (group.code) {
    const { from, to } = group.code.viewport;
    if (start < from || end > to) return null;
    const first = group.code.domAtPos(start, 1);
    const last = group.code.domAtPos(end, -1);
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, last.offset);
    return range;
  }
  range.setStart(...positionOf(group, start, false));
  range.setEnd(...positionOf(group, end, true));
  return range;
}

const MAX_MATCHES = 5000;

export interface PageMatches {
  matches: PageMatch[];
  /** The query took longer than a search may (`REGEX_MS`): what comes after the last match was not searched. */
  slow: boolean;
}

/** Every match of a query in an element, in reading order. */
export function findMatches(root: HTMLElement, query: string, options: SearchOptions): PageMatches | { error: string } {
  const matcher = compileMatcher(query, options);
  if ("error" in matcher) return matcher;
  const matches: PageMatch[] = [];
  if (!query) return { matches, slow: false };
  const since = performance.now();
  for (const group of collectGroups(root)) {
    if (performance.now() - since > REGEX_MS) return { matches, slow: true };
    for (const [occurrence, [start, end]] of matcher(group.text).entries()) {
      matches.push({ group, start, end, occurrence, range: rangeIn(group, start, end) });
      if (matches.length >= MAX_MATCHES) return { matches, slow: false };
    }
  }
  return { matches, slow: false };
}

/** Where a match is on screen: its words, or the line of code they are in. */
function placeOf(match: PageMatch): { top: number; bottom: number } {
  if (match.range) return match.range.getBoundingClientRect();
  const code = match.group.code;
  if (!code) return match.group.el.getBoundingClientRect();
  const line = code.lineBlockAt(match.start);
  return { top: code.documentTop + line.top, bottom: code.documentTop + line.bottom };
}

/* ------------------------------------------------------------------ *
 * Painting matches
 * ------------------------------------------------------------------ */

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
const registry = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistryLike } }).CSS?.highlights;

/** True where ranges can be painted without touching the DOM. */
export const canHighlight = !!HighlightCtor && !!registry;

export function paintHighlights(all: Range[], current: Range | null): void {
  if (!canHighlight) return;
  registry!.set("noter-find", new HighlightCtor!(...all));
  if (current) registry!.set("noter-find-current", new HighlightCtor!(current));
  else registry!.delete("noter-find-current");
}

export function clearHighlights(): void {
  if (!canHighlight) return;
  registry!.delete("noter-find");
  registry!.delete("noter-find-current");
}

function docHost(): HTMLElement | null {
  return document.getElementById("doc");
}

/** Brings a match into view inside the document area, below the bar. */
export function scrollToMatch(match: PageMatch): void {
  const host = docHost();
  if (!host) return;
  const target = placeOf(match);
  const frame = host.getBoundingClientRect();
  const barBottom = bar && !bar.hidden ? bar.getBoundingClientRect().bottom : frame.top;
  const top = Math.max(frame.top, barBottom) + 12;
  const off = target.top < top || target.bottom > frame.bottom - 12;
  const code = match.group.code;
  if (code) {
    // A long block of code scrolls by itself, and its editor scrolls what is around it too.
    const lines = code.scrollDOM.getBoundingClientRect();
    if (off || target.top < lines.top || target.bottom > lines.bottom) code.dispatch({ effects: EditorView.scrollIntoView(match.start, { y: "center" }) });
    return;
  }
  if (off) host.scrollTop += target.top - (top + (frame.bottom - top) / 3);
}

/** Puts the caret on a match: the field gets focus and the match is selected. */
export function selectMatch(match: PageMatch, focus: boolean): void {
  const code = match.group.code;
  if (code) {
    code.dispatch({ selection: { anchor: match.start, head: match.end } });
    if (focus) code.focus();
    return;
  }
  if (!match.range) return;
  if (focus) {
    const field = match.group.el.closest<HTMLElement>("[contenteditable='true']");
    field?.focus({ preventScroll: true });
  }
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(match.range.cloneRange());
}

/* ------------------------------------------------------------------ *
 * From a match to the model
 * ------------------------------------------------------------------ */

interface ModelField {
  read(): string;
  write(value: string): void;
  rich: boolean;
}

/** Which field of the page model a group of rendered text came from, or null. */
function modelField(page: DocPage, group: Group): ModelField | null {
  const el = group.el;
  if (el.matches(".sheet__title")) {
    return { read: () => page.title, write: (value) => (page.title = value), rich: false };
  }
  // The page's own block, not one shown inside an embed of another page.
  const shell = el.closest<HTMLElement>(".sheet__blocks > [data-block]");
  if (!shell || el.closest(".blk--embed")) return null;
  const block: Block | undefined = page.blocks.find((entry) => entry.id === shell.dataset.block);
  if (!block) return null;
  if (block.kind === "code" && group.code) {
    return { read: () => block.text, write: (value) => (block.text = value), rich: false };
  }
  if (!el.matches(".rt")) {
    if (block.kind === "quote" && el.matches(".quote__cite")) {
      return { read: () => block.cite, write: (value) => (block.cite = value), rich: false };
    }
    return null;
  }
  const itemId = el.dataset.item;
  if (itemId && block.kind === "list") {
    const item = block.items.find((entry) => entry.id === itemId);
    return item ? { read: () => item.html, write: (value) => (item.html = value), rich: true } : null;
  }
  const cellId = el.dataset.cell;
  if (cellId && block.kind === "table") {
    for (const row of block.rows) {
      const cell = row.cells.find((entry) => entry.id === cellId);
      if (cell) return { read: () => cell.html, write: (value) => (cell.html = value), rich: true };
    }
    return null;
  }
  if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote") {
    return { read: () => block.html, write: (value) => (block.html = value), rich: true };
  }
  return null;
}

/**
 * Leaving a field writes its DOM back to the model; a rebuild after a
 * replace must not have a stale field do that over the new words.
 */
function settleField(): void {
  const active = document.activeElement as HTMLElement | null;
  if (active?.isContentEditable) active.blur();
}

/* ------------------------------------------------------------------ *
 * The bar
 * ------------------------------------------------------------------ */

const STORE = "noter.find.bar";

interface Saved {
  options: SearchOptions;
  replacing: boolean;
}

function loadSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Saved> | null;
    return { options: { ...DEFAULT_OPTIONS, ...(raw?.options ?? {}) }, replacing: !!raw?.replacing };
  } catch {
    return { options: { ...DEFAULT_OPTIONS }, replacing: false };
  }
}

const saved = loadSaved();
let options: SearchOptions = saved.options;
let replacing = saved.replacing;
let queryText = "";

let bar: HTMLElement | null = null;
let findInput: HTMLInputElement;
let replaceInput: HTMLInputElement;
let replaceRow: HTMLElement;
let countEl: HTMLElement;
let toggles: Record<keyof SearchOptions, HTMLButtonElement>;
let replaceToggle: HTMLButtonElement;

let matches: PageMatch[] = [];
/** The last search stopped before the end of the page (`PageMatches.slow`). */
let slow = false;
const SLOW = "The pattern is slow; not everything was searched.";
let current = -1;
let returnFocus: HTMLElement | null = null;
let observer: MutationObserver | null = null;
let refreshTimer = 0;
let resizing: ResizeObserver | null = null;

function persist(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify({ options, replacing }));
  } catch {
    /* storage full or off: the bar still works */
  }
}

function sheet(): HTMLElement | null {
  return docHost()?.querySelector<HTMLElement>(".sheet") ?? null;
}

/**
 * A small button whose tooltip shows its keys from the keymap (`keyIds`:
 * one command, or several that do the same), kept current if a key is rebound.
 */
function iconButton(label: string, glyph: string, onClick: () => void, keyIds?: string | string[]): HTMLButtonElement {
  const ids = keyIds === undefined ? [] : Array.isArray(keyIds) ? keyIds : [keyIds];
  return h("button.findbar__btn", {
    type: "button",
    title: withKey(label, ...ids),
    dataset: ids.length ? { keyCommand: ids.join(","), keyLabel: label } : undefined,
    "aria-label": label,
    text: glyph,
    onClick,
  }) as HTMLButtonElement;
}

function toggleButton(key: keyof SearchOptions, label: string, glyph: string, keyId: string): HTMLButtonElement {
  const button = iconButton(label, glyph, () => toggle(key), keyId);
  button.classList.add("findbar__toggle", `findbar__toggle--${key}`);
  button.setAttribute("aria-pressed", String(options[key]));
  return button;
}

function toggle(key: keyof SearchOptions): void {
  options = { ...options, [key]: !options[key] };
  toggles[key].setAttribute("aria-pressed", String(options[key]));
  persist();
  search(true);
}

function setReplacing(on: boolean): void {
  replacing = on;
  replaceRow.hidden = !on;
  replaceToggle.setAttribute("aria-expanded", String(on));
  document.body.classList.toggle("findbar-replacing", on);
  persist();
  placeBar();
}

function build(): HTMLElement {
  findInput = h("input.findbar__input", {
    type: "search",
    placeholder: "Find in page",
    "aria-label": "Find in page",
    spellcheck: "false",
    autocomplete: "off",
  }) as HTMLInputElement;
  findInput.addEventListener("input", () => {
    queryText = findInput.value;
    search(true);
  });
  replaceInput = h("input.findbar__input", {
    type: "text",
    placeholder: "Replace with",
    "aria-label": "Replace with",
    spellcheck: "false",
    autocomplete: "off",
  }) as HTMLInputElement;

  toggles = {
    caseSensitive: toggleButton("caseSensitive", "Match case", "Cc", "findbar.case"),
    wholeWord: toggleButton("wholeWord", "Words", "W", "findbar.words"),
    regex: toggleButton("regex", "Regex", ".*", "findbar.regex"),
  };
  countEl = h("span.findbar__count", { role: "status", "aria-live": "polite", text: "" });
  replaceToggle = iconButton("Replace", "⇄", () => setReplacing(!replacing), "replace");
  replaceToggle.classList.add("findbar__expand");

  replaceRow = h(
    "div.findbar__row.findbar__row--replace",
    {},
    replaceInput,
    h("button.btn.btn--tiny", { type: "button", text: "Replace", title: "Replace this match (Enter)", onClick: () => replaceCurrent() }),
    h("button.btn.btn--tiny", { type: "button", text: "Replace all", title: withKey("Replace every match on this page", "findbar.replaceAll"), onClick: () => replaceAll() }),
  );

  const root = h(
    "div#findbar.findbar",
    { role: "search", "aria-label": "Find in page" },
    h(
      "div.findbar__row",
      {},
      replaceToggle,
      h("div.findbar__field", {}, findInput, toggles.caseSensitive, toggles.wholeWord, toggles.regex),
      countEl,
      iconButton("Previous match", "↑", () => step(-1), ["findbar.previous", "find.previous"]),
      iconButton("Next match", "↓", () => step(1), ["findbar.next", "find.next"]),
      h("span.findbar__spacer"),
      iconButton("Close", "×", () => closeFindBar(), "findbar.close"),
    ),
    replaceRow,
  );
  root.addEventListener("keydown", onKey);
  root.hidden = true;
  document.body.appendChild(root);
  window.addEventListener("resize", placeBar);
  setReplacing(replacing);
  return root;
}

function onKey(event: KeyboardEvent): void {
  const key = event.key;
  let handled = true;
  if (key === "Escape") closeFindBar();
  else if (key === "F3") step(event.shiftKey ? -1 : 1);
  else if (key === "Enter" && event.target === replaceInput) {
    if (event.ctrlKey && event.altKey) replaceAll();
    else replaceCurrent();
  } else if (key === "Enter") step(event.shiftKey ? -1 : 1);
  else if (event.altKey && !event.ctrlKey && (event.code === "KeyC" || key.toLowerCase() === "c")) toggle("caseSensitive");
  else if (event.altKey && !event.ctrlKey && (event.code === "KeyW" || key.toLowerCase() === "w")) toggle("wholeWord");
  else if (event.altKey && !event.ctrlKey && (event.code === "KeyX" || key.toLowerCase() === "x")) toggle("regex");
  // The "replace" key (Ctrl H) folds the Replace row in and out while in the bar.
  else if (eventMatches(event, binding("replace"))) {
    setReplacing(!replacing);
    (replacing ? replaceInput : findInput).focus();
  } else if (eventMatches(event, binding("find"))) {
    findInput.focus();
    findInput.select();
  } else handled = false;
  if (handled) {
    event.preventDefault();
    event.stopPropagation();
  } else if (!event.ctrlKey && !event.metaKey) {
    // Typing in the bar is not a command for the window.
    event.stopPropagation();
  }
}

/**
 * Docks the bar along the top of the document area, in the strip the
 * area gives up for it (`body.findbar-open #doc` has a top margin the
 * height of the bar), so the bar covers none of the page.
 */
function placeBar(): void {
  if (!bar || bar.hidden) return;
  const host = docHost();
  if (!host) return;
  const frame = host.getBoundingClientRect();
  const strip = parseFloat(getComputedStyle(host).marginTop) || 0;
  const scrollbar = host.offsetWidth - host.clientWidth;
  bar.style.left = `${Math.round(frame.left)}px`;
  bar.style.top = `${Math.round(frame.top - strip)}px`;
  bar.style.width = `${Math.round(frame.width - scrollbar)}px`;
  document.body.style.setProperty("--findbar-h", `${bar.offsetHeight}px`);
}

function watch(): void {
  const host = docHost();
  if (!host || observer) return;
  observer = new MutationObserver(() => scheduleRefresh());
  observer.observe(host, { childList: true, subtree: true, characterData: true });
  host.addEventListener("input", scheduleRefresh, true);
  if (!resizing) {
    resizing = new ResizeObserver(() => placeBar());
    resizing.observe(host);
  }
}

function unwatch(): void {
  observer?.disconnect();
  observer = null;
  docHost()?.removeEventListener("input", scheduleRefresh, true);
}

function scheduleRefresh(): void {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => search(false), 150);
}

/**
 * Runs the query over the page. `jump` is a new query: go to the first
 * match at or below what is on screen. Otherwise the page changed under
 * the bar: keep the place, and do not scroll.
 */
function search(jump: boolean): void {
  window.clearTimeout(refreshTimer);
  const root = sheet();
  const query = queryText;
  const found = root && query ? findMatches(root, query, options) : { matches: [], slow: false };
  if ("error" in found) {
    matches = [];
    slow = false;
    current = -1;
    findInput.setAttribute("aria-invalid", "true");
    findInput.title = found.error;
    countEl.textContent = "Bad pattern";
    countEl.title = found.error;
    paintCurrent(false);
    return;
  }
  findInput.removeAttribute("aria-invalid");
  findInput.title = "";
  countEl.title = "";
  ({ matches, slow } = found);
  if (!matches.length) current = -1;
  else if (jump) current = firstVisible();
  else current = Math.min(Math.max(current, 0), matches.length - 1);
  paintCurrent(jump);
}

/** The first match from the top of what is on screen down, else the first. */
function firstVisible(): number {
  const host = docHost();
  if (!host) return 0;
  const top = host.getBoundingClientRect().top + (bar?.offsetHeight ?? 0);
  const at = matches.findIndex((match) => placeOf(match).bottom >= top);
  return at === -1 ? 0 : at;
}

function paintCurrent(reveal: boolean): void {
  const match = matches[current] ?? null;
  if (!queryText) countEl.textContent = "";
  else if (!findInput.hasAttribute("aria-invalid")) {
    const place = matches.length
      ? `${current + 1} of ${matches.length}${matches.length >= MAX_MATCHES || slow ? "+" : ""}`
      : slow ? "" : "No results";
    countEl.textContent = slow ? [place, SLOW].filter(Boolean).join(". ") : place;
  }
  bar?.classList.toggle("findbar--none", !!queryText && !matches.length);
  if (canHighlight) {
    paintHighlights(
      matches.flatMap((entry) => (entry.range ? [entry.range] : [])),
      match?.range ?? null,
    );
  }
  if (!match) return;
  if (!canHighlight && reveal) {
    // No highlights to paint: the selection shows the match. WebKit may
    // move focus into the field it lands in; the bar keeps the caret.
    const typing = document.activeElement;
    selectMatch(match, false);
    if (typing instanceof HTMLElement && bar?.contains(typing) && document.activeElement !== typing) typing.focus();
  }
  if (reveal) scrollToMatch(match);
}

function step(delta: number): void {
  if (!bar || bar.hidden) {
    openFindBar();
    return;
  }
  if (!matches.length) {
    search(true);
    return;
  }
  current = (current + delta + matches.length) % matches.length;
  paintCurrent(true);
}

function replaceCurrent(): void {
  const match = matches[current];
  if (!match) return;
  const replacer = compileReplacer(queryText, options);
  if ("error" in replacer) {
    toast(replacer.error, "error");
    return;
  }
  const page = currentPage();
  const field = modelField(page, match.group);
  if (!field) {
    toast("This match is not in text that can be replaced here; skipped.");
    step(1);
    return;
  }
  const replacement = replaceInput.value;
  const before = field.read();
  const result = field.rich
    ? replaceInHtml(before, replacer, replacement, match.occurrence)
    : replaceInText(before, replacer, replacement, match.occurrence);
  if (!result.count) {
    toast("That match has moved; searching again.");
    search(false);
    return;
  }
  settleField();
  // The match after this one moves into its place: stay at this index.
  edit(() => field.write(result.value), "doc", "sidebar", "chrome");
  search(false);
  paintCurrent(true);
}

function replaceAll(): void {
  if (!queryText) return;
  const replacer = compileReplacer(queryText, options);
  if ("error" in replacer) {
    toast(replacer.error, "error");
    return;
  }
  // Over the whole page it would hold the window as long as the search was not let to.
  if (slow) {
    toast("The pattern is too slow to replace every match.", "error");
    return;
  }
  const page = currentPage();
  // A dry run on a copy first, so a page with nothing to replace leaves no undo step.
  const trial = JSON.parse(JSON.stringify(page)) as DocPage;
  const doc = { pages: [trial] } as unknown as NoterDoc;
  const count = replaceInDoc(doc, replacer, replaceInput.value);
  const skipped = Math.max(0, matches.length - count);
  if (!count) {
    toast(matches.length ? "None of these matches is in text that can be replaced." : "Nothing to replace.");
    return;
  }
  settleField();
  edit((note) => {
    replaceInDoc(note, replacer, replaceInput.value, new Set([page.id]));
  }, "doc", "sidebar", "chrome");
  toast(
    `Replaced ${count} match${count === 1 ? "" : "es"}${skipped ? `; ${skipped} in diagrams or other blocks left as they are` : ""}.`,
    "ok",
  );
  search(false);
}

/* ------------------------------------------------------------------ *
 * The bar's doors
 * ------------------------------------------------------------------ */

/** The words selected on the page, if they make a sensible query. */
export function selectedQuery(): string {
  const text = window.getSelection()?.toString() ?? "";
  return text && !text.includes("\n") && text.length <= 200 ? text : "";
}

/**
 * Opens the bar (Ctrl F), seeded with the selection, and puts the caret
 * in it. `replace` also folds out the Replace row (Ctrl H / Ctrl R).
 */
export function openFindBar(replace = false): void {
  if (keysReach() !== "page") return;
  const seed = selectedQuery();
  if (!bar) bar = build();
  if (bar.hidden) {
    const active = document.activeElement as HTMLElement | null;
    returnFocus = active && active !== document.body && !bar.contains(active) ? active : null;
  }
  bar.hidden = false;
  document.body.classList.add("findbar-open");
  placeBar();
  watch();
  if (seed) queryText = seed;
  findInput.value = queryText;
  if (replace && !replacing) setReplacing(true);
  findInput.focus();
  findInput.select();
  search(true);
}

/** Ctrl H: the bar with its Replace row open. */
export function openReplaceBar(): void {
  openFindBar(true);
}

/** Closes the bar (Escape), leaving the caret on the match it was at. */
export function closeFindBar(): void {
  if (!bar || bar.hidden) return;
  const match = matches[current] ?? null;
  bar.hidden = true;
  document.body.classList.remove("findbar-open");
  unwatch();
  clearHighlights();
  if (match && match.group.el.isConnected) selectMatch(match, true);
  else if (returnFocus?.isConnected) returnFocus.focus();
  returnFocus = null;
  matches = [];
  current = -1;
}

export function findBarOpen(): boolean {
  return !!bar && !bar.hidden;
}

/** F3: the next match (opening the bar with the last query if it is shut). */
export function findNext(): void {
  step(1);
}

/** Shift F3: the previous match. */
export function findPrevious(): void {
  step(-1);
}

/**
 * Hands the bar a query without opening it — Find in Notes does, so F3
 * goes on through the page it just opened, as IntelliJ's does.
 */
export function primeFindBar(query: string, searchOptions: SearchOptions): void {
  queryText = query;
  options = { ...searchOptions };
  persist();
  if (bar) {
    findInput.value = query;
    for (const key of Object.keys(toggles) as (keyof SearchOptions)[]) {
      toggles[key].setAttribute("aria-pressed", String(options[key]));
    }
    if (!bar.hidden) search(true);
  }
}
