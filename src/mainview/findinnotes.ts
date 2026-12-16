/**
 * Find in Notes (Ctrl Shift F): IntelliJ's "Find in Files" for notes.
 *
 * A large dialog: the query with Match case / Words / Regex, a scope
 * (Everywhere by default, remembered), a file mask (`*.noter.html,
 * -*\/archive/*`), and the results grouped by note and by where the page
 * sits in its tree (project › module › page), with the match marked in
 * each line. Up and Down walk the results, Enter opens one (Ctrl Enter
 * opens it and keeps the dialog), and a click does the same.
 *
 * Open notes are searched here in the view, from an index per note
 * (`shared/search.ts` `buildIndex`) cached by the note's `revision`, so
 * a note is re-indexed only after it changed. Notes on disk that are not
 * open are searched by the Bun process (`searchLibrary`, `bun/library.ts`),
 * which keeps its own index per file keyed by modification time. The open
 * notes' answer is drawn at once; the disk's is merged in when it comes.
 *
 * Replace in results changes open notes only, one undo step per note;
 * a note on disk has to be opened first, which a click does.
 */
import { compileMask, maskIsEmpty, parseMask, type PathMask } from "../shared/glob";
import { compileReplacer, replaceInDoc } from "../shared/replace";
import {
  buildIndex,
  compileMatcher,
  DEFAULT_OPTIONS,
  docUnits,
  query as runQuery,
  rowsOf,
  SCOPE_HINT,
  SCOPE_LABEL,
  scopePageIds,
  SEARCH_SCOPES,
  type SearchIndex,
  type SearchOptions,
  type SearchRow,
  type SearchScope,
} from "../shared/search";
import type { NoterDoc } from "../shared/types";
import { clear, h, modal, toast } from "./dom";
import { findMatches, paintHighlights, primeFindBar, scrollToMatch, selectMatch, selectedQuery, canHighlight, clearHighlights } from "./findbar";
import { activeNote, allNotes, edit, file, noteLabel, pages, rpc, tabs, type Session } from "./state";

/** Results kept and drawn, open notes and disk together. */
const LIMIT = 1000;
const DEBOUNCE = 120;
const STORE = "noter.find.notes";

/* ------------------------------------------------------------------ *
 * Open notes: one index per note, rebuilt only when the note changed
 * ------------------------------------------------------------------ */

const indexes = new Map<string, { revision: number; index: SearchIndex }>();

function indexOf(note: Session): SearchIndex {
  const known = indexes.get(note.id);
  if (known && known.revision === note.revision) return known.index;
  const index = buildIndex(docUnits(note.doc));
  indexes.set(note.id, { revision: note.revision, index });
  return index;
}

/** Drops the indexes of notes that have been closed. */
function pruneIndexes(): void {
  const open = new Set(allNotes().map((note) => note.id));
  for (const id of indexes.keys()) if (!open.has(id)) indexes.delete(id);
}

/** The pages a scope covers in the note in front (see `scopePageIds`). */
export function scopePages(doc: NoterDoc, pageId: string, scope: SearchScope): Set<string> | null {
  return scopePageIds(doc.pages, pageId, scope);
}

/** The notes a scope looks through, here in the view. */
function scopeNotes(scope: SearchScope, mask: PathMask): Session[] {
  const passes = compileMask(mask);
  const notes = scope === "everywhere" || scope === "open" ? [...allNotes()] : [activeNote()];
  return notes.filter((note) => passes(note.path, note.doc.title, noteLabel(note)));
}

interface Outcome {
  rows: SearchRow[];
  matchCount: number;
  noteCount: number;
  fileCount: number;
  truncated: boolean;
  error?: string;
}

function searchOpen(text: string, options: SearchOptions, scope: SearchScope, mask: PathMask): Outcome {
  pruneIndexes();
  const outcome: Outcome = { rows: [], matchCount: 0, noteCount: 0, fileCount: 0, truncated: false };
  const front = activeNote();
  for (const note of scopeNotes(scope, mask)) {
    const pageIds = note === front ? scopePages(note.doc, note.pageId, scope) : null;
    const found = runQuery(indexOf(note), text, options, pageIds, Math.max(0, LIMIT - outcome.rows.length));
    if (found.error) return { ...outcome, error: found.error };
    if (found.matchCount) outcome.noteCount += 1;
    outcome.matchCount += found.matchCount;
    outcome.truncated ||= found.truncated;
    outcome.rows.push(...rowsOf(note.doc, found.hits, note.id, note.path));
  }
  return outcome;
}

/* ------------------------------------------------------------------ *
 * Remembered settings
 * ------------------------------------------------------------------ */

interface Saved {
  scope: SearchScope;
  options: SearchOptions;
  mask: string;
  query: string;
}

function loadSaved(): Saved {
  const fallback: Saved = { scope: "everywhere", options: { ...DEFAULT_OPTIONS }, mask: "", query: "" };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Saved> | null;
    if (!raw) return fallback;
    return {
      scope: SEARCH_SCOPES.includes(raw.scope as SearchScope) ? (raw.scope as SearchScope) : "everywhere",
      options: { ...DEFAULT_OPTIONS, ...(raw.options ?? {}) },
      mask: typeof raw.mask === "string" ? raw.mask : "",
      query: typeof raw.query === "string" ? raw.query : "",
    };
  } catch {
    return fallback;
  }
}

function save(saved: Saved): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved));
  } catch {
    /* storage off: settings are simply not remembered */
  }
}

/* ------------------------------------------------------------------ *
 * Going to a result
 * ------------------------------------------------------------------ */

function sameFile(a: string | null, b: string | null): boolean {
  return !!a && !!b && a.replace(/\\/g, "/") === b.replace(/\\/g, "/");
}

/** Opens the note a row is in (from disk if need be) and goes to the match. */
async function goTo(row: SearchRow, text: string, options: SearchOptions, focus: boolean): Promise<void> {
  let note = allNotes().find((entry) => entry.id === row.source) ?? allNotes().find((entry) => sameFile(entry.path, row.path));
  if (!note && row.path) {
    await file.open(row.path);
    note = allNotes().find((entry) => sameFile(entry.path, row.path));
  }
  if (!note) {
    toast("That note is no longer open.", "error");
    return;
  }
  tabs.select(note.id);
  if (!note.doc.pages.some((page) => page.id === row.pageId)) {
    toast("That page is gone; search again.", "error");
    return;
  }
  pages.select(row.pageId);
  primeFindBar(text, options);
  // The sheet is drawn by now; wait a frame so it has its layout.
  requestAnimationFrame(() => reveal(row, text, options, focus));
}

function reveal(row: SearchRow, text: string, options: SearchOptions, focus: boolean): void {
  const host = document.getElementById("doc");
  if (!host) return;
  const target = row.blockId
    ? host.querySelector<HTMLElement>(`[data-block="${CSS.escape(row.blockId)}"]`)
    : host.querySelector<HTMLElement>(".sheet__head");
  if (!target) return;
  target.scrollIntoView({ block: "center" });
  target.classList.remove("find-flash");
  void target.offsetWidth; // restart the animation
  target.classList.add("find-flash");
  window.setTimeout(() => target.classList.remove("find-flash"), 1400);

  const found = findMatches(target, text, options);
  const match = Array.isArray(found) ? found[0] : undefined;
  if (!match) return;
  scrollToMatch(match);
  if (focus) {
    clearHighlights();
    selectMatch(match, true);
  } else if (canHighlight && match.range) {
    // The dialog keeps the caret: mark the match instead of selecting it.
    paintHighlights([], match.range);
    window.setTimeout(clearHighlights, 2500);
  }
}

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

let openDialog: { setQuery(text: string): void } | null = null;
let uid = 0;

function snippetView(row: SearchRow): HTMLElement {
  return h(
    "span.fin__snippet",
    {},
    row.snippet.before,
    h("mark.fin__mark", { text: row.snippet.match }),
    row.snippet.after,
  );
}

const KIND_LABEL: Record<string, string> = {
  title: "Title",
  heading: "Heading",
  paragraph: "Text",
  list: "List",
  table: "Table",
  quote: "Quote",
  code: "Code",
  diagram: "Diagram",
  sequence: "Sequence",
  timeline: "Timeline",
  project: "Plan",
  cover: "Cover",
  image: "Picture",
};

/** Opens Find in Notes (Ctrl Shift F), seeded with the selection or the last query. */
export function openFindInNotes(initialQuery?: string): void {
  const seed = initialQuery ?? selectedQuery();
  if (openDialog) {
    if (seed) openDialog.setQuery(seed);
    return;
  }
  const saved = loadSaved();
  let options = saved.options;
  let scope = saved.scope;
  let rows: SearchRow[] = [];
  let active = -1;
  let seq = 0;
  let timer = 0;
  let lastText = "";
  let lastOutcome: Outcome | null = null;
  let confirming = false;
  const prefix = `fin${(uid += 1)}`;

  const input = h("input.fin__input", {
    type: "search",
    placeholder: "Find in notes",
    "aria-label": "Find in notes",
    spellcheck: "false",
    autocomplete: "off",
    role: "combobox",
    "aria-expanded": "true",
    "aria-autocomplete": "list",
    "aria-controls": `${prefix}-list`,
  }) as HTMLInputElement;
  input.value = seed || saved.query;

  const toggleButtons = {} as Record<keyof SearchOptions, HTMLButtonElement>;
  const makeToggle = (key: keyof SearchOptions, label: string, glyph: string, shortcut: string) => {
    const button = h("button.findbar__btn.findbar__toggle", {
      type: "button",
      title: `${label} (${shortcut})`,
      "aria-label": label,
      "aria-pressed": String(options[key]),
      text: glyph,
      onClick: () => flip(key),
    }) as HTMLButtonElement;
    toggleButtons[key] = button;
    return button;
  };
  const flip = (key: keyof SearchOptions) => {
    options = { ...options, [key]: !options[key] };
    toggleButtons[key].setAttribute("aria-pressed", String(options[key]));
    schedule(0);
  };

  const scopeButtons = new Map<SearchScope, HTMLButtonElement>();
  const scopeGroup = h("div.fin__scopes", { role: "radiogroup", "aria-label": "Where to search" });
  for (const entry of SEARCH_SCOPES) {
    const button = h("button.fin__scope", {
      type: "button",
      role: "radio",
      "aria-checked": String(entry === scope),
      tabindex: entry === scope ? "0" : "-1",
      title: SCOPE_HINT[entry],
      text: SCOPE_LABEL[entry],
      onClick: () => setScope(entry, false),
    }) as HTMLButtonElement;
    scopeButtons.set(entry, button);
    scopeGroup.appendChild(button);
  }
  scopeGroup.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const at = SEARCH_SCOPES.indexOf(scope);
    const next = SEARCH_SCOPES[(at + (event.key === "ArrowRight" ? 1 : -1) + SEARCH_SCOPES.length) % SEARCH_SCOPES.length]!;
    setScope(next, true);
  });
  const setScope = (next: SearchScope, focus: boolean) => {
    scope = next;
    for (const [entry, button] of scopeButtons) {
      button.setAttribute("aria-checked", String(entry === next));
      button.tabIndex = entry === next ? 0 : -1;
    }
    if (focus) scopeButtons.get(next)!.focus();
    schedule(0);
  };

  const maskInput = h("input.fin__mask", {
    type: "text",
    placeholder: "*.noter.html, -*/archive/*",
    spellcheck: "false",
    autocomplete: "off",
    id: `${prefix}-mask`,
    title: "Comma-separated globs. A leading - (or !) excludes. A pattern without / matches the file name; with /, the path.",
  }) as HTMLInputElement;
  maskInput.value = saved.mask;

  const replaceInput = h("input.fin__replace", {
    type: "text",
    placeholder: "Replace with",
    spellcheck: "false",
    autocomplete: "off",
    id: `${prefix}-replace`,
  }) as HTMLInputElement;
  const replaceButton = h("button.btn", {
    type: "button",
    text: "Replace all in open notes…",
    title: "Replace every match in the open notes in scope: one undo step per note",
    onClick: () => replaceAll(),
  }) as HTMLButtonElement;
  const confirmRow = h("div.fin__confirm", { hidden: true, role: "alert" });

  const status = h("div.fin__status", { text: "" });
  const live = h("div.sr-only", { role: "status", "aria-live": "polite" });
  const list = h("div.fin__list", {
    id: `${prefix}-list`,
    role: "listbox",
    "aria-label": "Results",
    tabindex: "-1",
  });

  const describe = (outcome: Outcome | null, pending: boolean, elapsed: number) => {
    if (!lastText) return "Type to search.";
    if (!outcome) return "Searching…";
    if (outcome.error) return outcome.error;
    const notes = outcome.noteCount;
    let line = outcome.matchCount
      ? `${outcome.matchCount} match${outcome.matchCount === 1 ? "" : "es"} in ${notes} note${notes === 1 ? "" : "s"}`
      : "No matches";
    if (outcome.truncated) line += ` (first ${rows.length} shown)`;
    if (outcome.fileCount) line += ` · ${outcome.fileCount} saved note${outcome.fileCount === 1 ? "" : "s"} searched`;
    line += pending ? " · Searching saved notes…" : ` · ${Math.max(1, Math.round(elapsed))} ms`;
    return line;
  };

  const optionId = (index: number) => `${prefix}-opt-${index}`;

  const setActive = (index: number, scroll = true) => {
    if (!rows.length) {
      active = -1;
      input.removeAttribute("aria-activedescendant");
      list.removeAttribute("aria-activedescendant");
      return;
    }
    active = Math.max(0, Math.min(rows.length - 1, index));
    list.querySelectorAll(".fin__row--active").forEach((el) => {
      el.classList.remove("fin__row--active");
      el.setAttribute("aria-selected", "false");
    });
    const el = document.getElementById(optionId(active));
    if (el) {
      el.classList.add("fin__row--active");
      el.setAttribute("aria-selected", "true");
      if (scroll) el.scrollIntoView({ block: "nearest" });
    }
    input.setAttribute("aria-activedescendant", optionId(active));
    list.setAttribute("aria-activedescendant", optionId(active));
  };

  const render = () => {
    clear(list);
    const openIds = new Set(allNotes().map((note) => note.id));
    let index = 0;
    let at = 0;
    while (at < rows.length) {
      const source = rows[at]!.source;
      let end = at;
      let count = 0;
      while (end < rows.length && rows[end]!.source === source) count += rows[end++]!.count;
      const first = rows[at]!;
      const isOpen = openIds.has(source);
      const groupId = `${prefix}-g-${at}`;
      const group = h("div.fin__group", { role: "group", "aria-labelledby": groupId });
      group.appendChild(
        h(
          "div.fin__note",
          { id: groupId },
          h("span.fin__note-title", { text: first.noteTitle }),
          first.path ? h("span.fin__path", { text: first.path, title: first.path }) : h("span.fin__path", { text: "not saved" }),
          isOpen ? null : h("span.fin__hint", { text: "Open to replace", title: "Saved on disk, not open: open it to replace in it" }),
          h("span.fin__count", { text: String(count) }),
        ),
      );
      let lastPage = "";
      for (let i = at; i < end; i += 1) {
        const row = rows[i]!;
        if (row.pageId !== lastPage) {
          lastPage = row.pageId;
          group.appendChild(
            h(
              "div.fin__page",
              { role: "presentation" },
              ...row.trail.flatMap((title) => [h("span.fin__crumb", { text: title }), h("span.fin__sep", { text: "›" })]),
              h("span.fin__crumb.fin__crumb--page", { text: row.pageTitle }),
            ),
          );
        }
        const rowIndex = index;
        const option = h(
          "div.fin__row",
          {
            id: optionId(rowIndex),
            role: "option",
            "aria-selected": "false",
            onMousedown: (event: MouseEvent) => event.preventDefault(),
            onClick: (event: MouseEvent) => {
              setActive(rowIndex, false);
              choose(event.ctrlKey || event.metaKey);
            },
          },
          h("span.fin__kind", { text: KIND_LABEL[row.kind] ?? row.kind }),
          snippetView(row),
          row.count > 1 ? h("span.fin__times", { text: `×${row.count}` }) : null,
        );
        group.appendChild(option);
        index += 1;
      }
      list.appendChild(group);
      at = end;
    }
    if (!rows.length && lastText && lastOutcome && !lastOutcome.error) {
      list.appendChild(h("div.fin__empty", { text: "Nothing found." }));
    }
    setActive(Math.max(0, active), false);
  };

  const run = async () => {
    window.clearTimeout(timer);
    const text = input.value;
    const mask = parseMask(maskInput.value);
    save({ scope, options, mask: maskInput.value, query: text });
    const mine = ++seq;
    lastText = text;
    confirming = false;
    confirmRow.hidden = true;
    input.removeAttribute("aria-invalid");
    if (!text) {
      rows = [];
      lastOutcome = null;
      active = -1;
      render();
      status.textContent = describe(null, false, 0);
      live.textContent = "";
      return;
    }
    const matcher = compileMatcher(text, options);
    if ("error" in matcher) {
      rows = [];
      lastOutcome = { rows: [], matchCount: 0, noteCount: 0, fileCount: 0, truncated: false, error: `Bad pattern: ${matcher.error}` };
      input.setAttribute("aria-invalid", "true");
      render();
      status.textContent = describe(lastOutcome, false, 0);
      live.textContent = status.textContent;
      return;
    }
    const started = performance.now();
    const local = searchOpen(text, options, scope, mask);
    const disk = scope === "everywhere";
    rows = local.rows;
    lastOutcome = local;
    active = 0;
    render();
    status.textContent = describe(local, disk, performance.now() - started);
    if (!disk) {
      live.textContent = status.textContent;
      return;
    }
    const exclude = allNotes().flatMap((note) => (note.path ? [note.path] : []));
    try {
      const result = await rpc.searchLibrary({
        query: text,
        options,
        exclude,
        limit: Math.max(0, LIMIT - local.rows.length),
        ...(maskIsEmpty(mask) ? {} : { mask }),
      });
      if (mine !== seq) return; // a newer search has started
      const merged: Outcome = {
        rows: [...local.rows, ...result.rows],
        matchCount: local.matchCount + result.matchCount,
        noteCount: local.noteCount + new Set(result.rows.map((row) => row.source)).size,
        fileCount: result.fileCount,
        truncated: local.truncated || result.truncated,
        error: result.error,
      };
      const keep = rows[active];
      rows = merged.rows;
      lastOutcome = merged;
      active = keep ? Math.max(0, rows.indexOf(keep)) : 0;
      render();
      status.textContent = describe(merged, false, performance.now() - started);
    } catch (error) {
      if (mine !== seq) return;
      status.textContent = `${describe(local, false, performance.now() - started)} · Saved notes could not be searched: ${
        error instanceof Error ? error.message : String(error)
      }`;
    }
    live.textContent = status.textContent;
  };

  const schedule = (delay = DEBOUNCE) => {
    window.clearTimeout(timer);
    status.textContent = input.value ? "Searching…" : describe(null, false, 0);
    timer = window.setTimeout(() => void run(), delay);
  };

  let closeDialog: () => void = () => {};
  const finish = () => {
    window.clearTimeout(timer);
    seq += 1;
    openDialog = null;
  };

  const choose = (keep: boolean) => {
    const row = rows[active];
    if (!row) return;
    const text = lastText;
    const chosenOptions = { ...options };
    if (!keep) {
      closeDialog();
      finish();
    }
    void goTo(row, text, chosenOptions, !keep);
  };

  const replaceAll = () => {
    const text = input.value;
    if (!text) return;
    const replacer = compileReplacer(text, options);
    if ("error" in replacer) {
      toast(replacer.error, "error");
      return;
    }
    const mask = parseMask(maskInput.value);
    const front = activeNote();
    const plan = scopeNotes(scope, mask)
      .map((note) => {
        const pageIds = note === front ? scopePages(note.doc, note.pageId, scope) : null;
        const trial = JSON.parse(JSON.stringify(note.doc)) as NoterDoc;
        return { note, pageIds, count: replaceInDoc(trial, replacer, replaceInput.value, pageIds) };
      })
      .filter((entry) => entry.count > 0);
    const total = plan.reduce((sum, entry) => sum + entry.count, 0);
    if (!total) {
      toast("Nothing in the open notes can be replaced: matches in diagrams, plans and saved notes are left alone.");
      return;
    }
    if (!confirming) {
      confirming = true;
      const disk = rows.filter((row) => !allNotes().some((note) => note.id === row.source)).length;
      clear(confirmRow).append(
        h("span", {
          text:
            `Replace ${total} match${total === 1 ? "" : "es"} in ${plan.length} open note${plan.length === 1 ? "" : "s"} with “${replaceInput.value}”?` +
            (disk ? ` ${disk} result${disk === 1 ? "" : "s"} in saved notes will not change.` : ""),
        }),
        h("button.btn.btn--primary", { type: "button", text: "Replace", onClick: () => replaceAll() }),
        h("button.btn", {
          type: "button",
          text: "Cancel",
          onClick: () => {
            confirming = false;
            confirmRow.hidden = true;
            replaceInput.focus();
          },
        }),
      );
      confirmRow.hidden = false;
      return;
    }
    confirming = false;
    confirmRow.hidden = true;
    const back = front.id;
    const focused = document.activeElement as HTMLElement | null;
    if (focused?.isContentEditable) focused.blur();
    for (const entry of plan) {
      tabs.select(entry.note.id);
      edit((doc) => {
        replaceInDoc(doc, replacer, replaceInput.value, entry.pageIds);
      }, "doc", "sidebar", "chrome");
    }
    tabs.select(back);
    toast(`Replaced ${total} match${total === 1 ? "" : "es"} in ${plan.length} note${plan.length === 1 ? "" : "s"}. Undo works per note.`, "ok");
    void run();
  };

  const onKey = (event: KeyboardEvent) => {
    const key = event.key;
    const inText = event.target instanceof HTMLInputElement;
    let handled = true;
    if (key === "ArrowDown" && (event.target === input || event.target === list)) setActive(active + 1);
    else if (key === "ArrowUp" && (event.target === input || event.target === list)) setActive(active - 1);
    else if (key === "PageDown" && (event.target === input || event.target === list)) setActive(active + 10);
    else if (key === "PageUp" && (event.target === input || event.target === list)) setActive(active - 10);
    else if (key === "Enter" && event.target === replaceInput) replaceAll();
    else if (key === "Enter" && (event.target === input || event.target === list || event.target === maskInput)) {
      if (rows.length) choose(event.ctrlKey || event.metaKey);
      else void run();
    } else if (event.altKey && !event.ctrlKey && event.code === "KeyC") flip("caseSensitive");
    else if (event.altKey && !event.ctrlKey && event.code === "KeyW") flip("wholeWord");
    else if (event.altKey && !event.ctrlKey && event.code === "KeyX") flip("regex");
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    } else if (inText && key !== "Escape" && !event.ctrlKey && !event.metaKey) {
      // Typing here is not a command for the window behind.
      event.stopPropagation();
    }
  };

  input.addEventListener("input", () => schedule());
  maskInput.addEventListener("input", () => schedule());

  modal(
    "Find in Notes",
    (close) => {
      closeDialog = close;
      const body = h(
        "div.fin",
        {},
        h(
          "div.fin__line",
          {},
          h("div.findbar__field.fin__field", {}, input, makeToggle("caseSensitive", "Match case", "Cc", "Alt+C"), makeToggle("wholeWord", "Words", "W", "Alt+W"), makeToggle("regex", "Regex", ".*", "Alt+X")),
        ),
        h("div.fin__line", {}, scopeGroup),
        h(
          "div.fin__line.fin__line--fields",
          {},
          h("label.fin__label", { for: `${prefix}-mask`, text: "File mask" }),
          maskInput,
          h("label.fin__label", { for: `${prefix}-replace`, text: "Replace" }),
          replaceInput,
          replaceButton,
        ),
        confirmRow,
        status,
        live,
        list,
      );
      body.addEventListener("keydown", onKey);
      const foot = h(
        "div.modal__foot.fin__foot",
        {},
        h("span.fin__keys", { text: "↑ ↓ move · Enter open · Ctrl+Enter open and keep this · Esc close" }),
        h("button.btn", {
          type: "button",
          text: "Close",
          onClick: () => {
            close();
            finish();
          },
        }),
      );
      return [body, foot];
    },
    finish,
  );

  const dialog = document.querySelector<HTMLElement>("#modal-root .modal");
  if (dialog) {
    dialog.classList.add("modal--find");
    const head = dialog.querySelector<HTMLElement>(".modal__head");
    if (head) {
      head.id = `${prefix}-title`;
      dialog.setAttribute("aria-labelledby", head.id);
    }
  }

  openDialog = {
    setQuery(text: string) {
      input.value = text;
      input.focus();
      input.select();
      schedule(0);
    },
  };
  input.focus();
  input.select();
  if (input.value) schedule(0);
  else status.textContent = describe(null, false, 0);
}
