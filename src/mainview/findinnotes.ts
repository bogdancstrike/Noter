/**
 * Find in notes (Ctrl Shift F): IntelliJ's "Find in Files" for notes.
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
 * open are searched by the back end (`searchLibrary`, native/src/rpc/library/),
 * which keeps its own index per file keyed by modification time. The open
 * notes' answer is drawn at once; the disk's is merged in when it comes.
 *
 * Replace sits behind the ⇄ toggle, folded away by default (Ctrl Shift H
 * opens the dialog with it shown). Its button says what it would do
 * ("Replace 12 in 3 notes…") and is off until there are matches; it
 * plans every change in scope, open notes and saved ones alike, and
 * shows a preview to tick and apply, with one-click undo
 * (`replaceacross.ts`).
 *
 * Scopes: Everywhere, a Folder (the vault folder or one picked), Open
 * notes, This note / project / module / directory / page, and "These
 * items" when opened from the explorer's "Find in these…" with refs.
 * A page-tree scope that doesn't apply to the page in front (a flat
 * note has no project) is greyed out, its tooltip says why, and the
 * search falls back to This note (`scopeUnavailable`).
 */
import { maskIsEmpty, parseMask, type PathMask } from "../shared/glob";
import { REGEX_MS } from "../shared/limits";
import { compileReplacer } from "../shared/replace";
import {
  buildIndex,
  compileMatcher,
  DEFAULT_OPTIONS,
  docUnits,
  query as runQuery,
  rowsOf,
  SCOPE_HINT,
  SCOPE_LABEL,
  SEARCH_SCOPES,
  scopeUnavailable,
  type SearchIndex,
  type SearchOptions,
  type SearchRow,
  type SearchScope,
} from "../shared/search";
import { clear, h, modal, toast } from "./dom";
import { formatShortcut, withKey } from "./keymap";
import { refLabel, type ItemRef, type NoteKey } from "../shared/itemref";
import { iconSvg } from "../shared/icons";
import { wirePick } from "./itemactions";
import { primeFindBar, selectedQuery } from "./findbar";
import { openNotesInScope, previewReplace, problemLine, scopeReachesDisk, slowLine, type ReplaceScope } from "./replaceacross";
import { reveal } from "./reveal";
import { showThreadsAt } from "./commentsview";
import { settings } from "./settings";
import { activeNote, allNotes, rpc, type Session } from "./state";
import { lookup } from "../shared/lookup";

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



interface Outcome {
  rows: SearchRow[];
  matchCount: number;
  noteCount: number;
  fileCount: number;
  truncated: boolean;
  /** The pattern was too slow for the open notes: not all of them were searched. */
  slow?: true;
  /** Saved notes that could not be read, and those the pattern was too slow for, by path. */
  unread?: string[];
  gaveUp?: string[];
  error?: string;
}

function searchOpen(text: string, options: SearchOptions, choice: ReplaceScope, mask: PathMask): Outcome {
  pruneIndexes();
  const outcome: Outcome = { rows: [], matchCount: 0, noteCount: 0, fileCount: 0, truncated: false };
  const until = performance.now() + REGEX_MS;
  for (const { note, pageIds } of openNotesInScope(choice, mask)) {
    const found = runQuery(indexOf(note), text, options, pageIds, Math.max(0, LIMIT - outcome.rows.length), until);
    if (found.error) return { ...outcome, error: found.error };
    if (found.matchCount) outcome.noteCount += 1;
    outcome.matchCount += found.matchCount;
    outcome.truncated ||= found.truncated;
    if (found.slow) outcome.slow = true;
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
  /** The Folder scope's folder ("" for the vault folder). */
  folder: string;
  preserveCase: boolean;
  includeLinks: boolean;
}

function loadSaved(): Saved {
  const fallback: Saved = { scope: "everywhere", options: { ...DEFAULT_OPTIONS }, mask: "", query: "", folder: "", preserveCase: false, includeLinks: false };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Saved> | null;
    if (!raw) return fallback;
    return {
      scope: SEARCH_SCOPES.includes(raw.scope as SearchScope) ? (raw.scope as SearchScope) : "everywhere",
      folder: typeof raw.folder === "string" ? raw.folder : "",
      preserveCase: !!raw.preserveCase,
      includeLinks: !!raw.includeLinks,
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

/**
 * Opens the note a row is in (from disk if need be) and goes to the
 * match, through Reveal: the block flashes and the matched text is
 * highlighted, with the "1 of N" chip when the page holds it more than
 * once. The Find bar is primed too, so F3 carries on from there.
 */
/** The note a result is in, as a NoteKey: its tab while it is open, else its file. */
function rowNote(row: SearchRow): NoteKey {
  const open = allNotes().find((entry) => entry.id === row.source);
  return { path: open?.path ?? row.path, noteId: open?.id ?? "" };
}

/** The page a result is on: what Ctrl or Shift click picks into the Selection, and what its right-click acts on. */
function rowPageRef(row: SearchRow): ItemRef {
  return { kind: "page", note: rowNote(row), pageId: row.pageId };
}

async function goTo(row: SearchRow, text: string, options: SearchOptions): Promise<void> {
  const note = rowNote(row);
  // The text the query matched (a regex or whole-word query matches more than its letters).
  const highlight = row.snippet.match || text;
  const ref: ItemRef = row.blockId ? { kind: "block", note, pageId: row.pageId, blockId: row.blockId } : { kind: "page", note, pageId: row.pageId };
  if (row.kind === "comment") {
    // The words are in a review comment, not the page: open the page at the thread's words and show the thread.
    if (await reveal(ref)) showThreadsAt(row.pageId, row.blockId, highlight);
    return;
  }
  // The caret goes to the block found, so the keyboard carries on there
  // (the dialog that had it is gone; it was left on nothing).
  if (await reveal(ref, { highlight, caret: !!row.blockId })) primeFindBar(text, options);
}

/* ------------------------------------------------------------------ *
 * The dialog
 * ------------------------------------------------------------------ */

export interface FindInNotesOptions {
  /** Show the Replace row (Ctrl Shift H, "Replace in these…"). */
  replace?: boolean;
  /** Search these (the explorer's "Find in these…"): the "These items" scope. */
  refs?: ItemRef[];
}

let openDialog: { setQuery(text: string): void; apply(opts: FindInNotesOptions): void } | null = null;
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

const KIND_LABEL: Record<string, string> = lookup({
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
  comment: "Comment",
  board: "Board",
  base: "Base",
  canvas: "Drawing",
  graph: "Graph",
});

/** Opens Find in notes (Ctrl Shift F), seeded with the selection or the last query. */
export function openFindInNotes(initialQuery?: string, opts: FindInNotesOptions = {}): void {
  const seed = initialQuery ?? selectedQuery();
  if (openDialog) {
    openDialog.apply(opts);
    if (seed) openDialog.setQuery(seed);
    return;
  }
  const saved = loadSaved();
  let options = saved.options;
  let scope: SearchScope = opts.refs?.length ? "refs" : saved.scope;
  /** The scope last picked by hand: what is remembered, even while it doesn't apply. */
  let preferred: SearchScope = saved.scope;
  let refs: ItemRef[] = opts.refs ?? [];
  let folder = saved.folder;
  let preserveCase = saved.preserveCase;
  let includeLinks = saved.includeLinks;
  let rows: SearchRow[] = [];
  let active = -1;
  let seq = 0;
  let timer = 0;
  let lastText = "";
  let lastOutcome: Outcome | null = null;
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
      title: `${label} (${formatShortcut(shortcut)})`,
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
  /** The scopes on offer: "These items" only while there are refs, and none that doesn't apply. */
  const offered = () => (refs.length ? (["refs", ...SEARCH_SCOPES] as SearchScope[]) : SEARCH_SCOPES).filter((entry) => !unavailable.has(entry));
  /** Scopes that don't apply around the page in front, with why. */
  let unavailable = new Map<SearchScope, string>();
  /**
   * Greys out the scopes that don't apply to the page in front (their
   * tooltip says why) and, if the scope in use is one, searches This
   * note instead; the scope picked by hand comes back once it applies.
   */
  const refreshScopes = () => {
    const front = activeNote();
    unavailable = new Map();
    for (const entry of SEARCH_SCOPES) {
      const why = scopeUnavailable(front.doc.pages, front.pageId, entry);
      if (why) unavailable.set(entry, why);
    }
    for (const [entry, button] of scopeButtons) {
      const why = unavailable.get(entry);
      button.setAttribute("aria-disabled", String(!!why));
      button.classList.toggle("fin__scope--off", !!why);
      if (entry !== "refs") button.title = why ? `${SCOPE_LABEL[entry]}: ${why}` : SCOPE_HINT[entry];
    }
    const wanted = scope === "refs" ? scope : preferred;
    setScope(unavailable.has(wanted) ? "note" : wanted, false);
  };
  for (const entry of ["refs", ...SEARCH_SCOPES] as SearchScope[]) {
    const button = h("button.fin__scope", {
      type: "button",
      role: "radio",
      "aria-checked": String(entry === scope),
      tabindex: entry === scope ? "0" : "-1",
      title: SCOPE_HINT[entry],
      text: SCOPE_LABEL[entry],
      onClick: () => {
        if (!unavailable.has(entry)) setScope(entry, false, true);
      },
    }) as HTMLButtonElement;
    if (entry === "refs") button.hidden = !refs.length;
    scopeButtons.set(entry, button);
    scopeGroup.appendChild(button);
  }
  const refsLabel = () => {
    const button = scopeButtons.get("refs")!;
    button.hidden = !refs.length;
    button.textContent = refs.length === 1 ? `In ${refLabel(refs[0]!)}` : `These ${refs.length} items`;
    button.title = refs.map((ref) => refLabel(ref)).join(", ");
  };
  refsLabel();
  scopeGroup.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const list = offered();
    const at = list.indexOf(scope);
    const next = list[(at + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length]!;
    setScope(next, true, true);
  });
  const setScope = (next: SearchScope, focus: boolean, picked = false) => {
    scope = next;
    if (picked && next !== "refs") preferred = next;
    for (const [entry, button] of scopeButtons) {
      button.setAttribute("aria-checked", String(entry === next));
      button.tabIndex = entry === next ? 0 : -1;
    }
    if (focus) scopeButtons.get(next)!.focus();
    folderRow.hidden = next !== "folder";
    schedule(0);
  };

  // The Folder scope's folder: the vault folder unless one is picked.
  const folderInput = h("input.fin__mask.fin__folder", {
    type: "text",
    placeholder: settings().vaultFolder || "~/Noter",
    spellcheck: "false",
    autocomplete: "off",
    id: `${prefix}-folder`,
    title: "The folder to search, and everything under it. Empty: the vault folder.",
  }) as HTMLInputElement;
  folderInput.value = folder;
  folderInput.addEventListener("input", () => {
    folder = folderInput.value.trim();
    schedule();
  });
  const folderRow = h(
    "div.fin__line.fin__folder-row",
    { hidden: scope !== "folder" },
    h("label.fin__label", { for: `${prefix}-folder`, text: "Folder" }),
    h(
      "div.fin__pick",
      {},
      folderInput,
      h("button.btn", {
        type: "button",
        text: "Choose…",
        onClick: async () => {
          const picked = await rpc.pickFolder({});
          if (!picked.path) return;
          folderInput.value = folder = picked.path;
          schedule(0);
        },
      }),
    ),
  );

  /** The scope as the search and the replace use it. */
  const currentScope = (): ReplaceScope => {
    if (scope === "refs") return { scope, refs };
    if (scope === "folder") {
      const path = folder || settings().vaultFolder;
      return { scope, refs: path ? [{ kind: "folder", path }] : [] };
    }
    return { scope };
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
    text: "Replace…",
    disabled: true,
    title: "Preview every change in scope, open notes and saved ones (Enter in Replace)",
    onClick: () => replaceAll(),
  }) as HTMLButtonElement;
  /** The Replace button says how much it would change, and is off while nothing matches. */
  const updateReplaceButton = () => {
    const found = lastText && lastOutcome && !lastOutcome.error ? lastOutcome : null;
    const count = found?.matchCount ?? 0;
    replaceButton.disabled = count === 0;
    replaceButton.textContent = count
      ? `Replace ${count}${found!.truncated ? "+" : ""} in ${found!.noteCount} note${found!.noteCount === 1 ? "" : "s"}…`
      : "Replace…";
  };
  const optionToggle = (label: string, glyph: string, get: () => boolean, set: (on: boolean) => void, shortcut: string) => {
    const button = h("button.findbar__btn.findbar__toggle", {
      type: "button",
      title: `${label} (${formatShortcut(shortcut)})`,
      "aria-label": label,
      "aria-pressed": String(get()),
      text: glyph,
    }) as HTMLButtonElement;
    button.addEventListener("click", () => {
      set(!get());
      button.setAttribute("aria-pressed", String(get()));
      persist();
    });
    return button;
  };
  const caseToggle = optionToggle("Preserve case", "Aa→", () => preserveCase, (on) => (preserveCase = on), "Alt+P");
  const linkToggle = optionToggle("Include link targets", "[[]]", () => includeLinks, (on) => (includeLinks = on), "Alt+L");
  const replaceRow = h(
    "div.fin__line.fin__replace-row",
    { hidden: !opts.replace },
    h("label.fin__label", { for: `${prefix}-replace`, text: "Replace" }),
    h("div.findbar__field.fin__field", {}, replaceInput, caseToggle, linkToggle),
    replaceButton,
  );
  const showReplace = (on: boolean) => {
    replaceRow.hidden = !on;
    replaceShown.setAttribute("aria-expanded", String(on));
    if (on) replaceInput.focus();
  };
  const replaceShown = h("button.findbar__btn.findbar__expand", {
    type: "button",
    title: withKey("Show or hide Replace", "replace.notes"),
    "aria-label": "Replace",
    "aria-expanded": String(!!opts.replace),
    text: "⇄",
    onClick: () => showReplace(replaceRow.hidden),
  }) as HTMLButtonElement;
  const persist = () => save({ scope: preferred, options, mask: maskInput.value, query: input.value, folder, preserveCase, includeLinks });

  const status = h("div.fin__status", { text: "" });
  /** What the search left out, and why. */
  const problems = h("div");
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

  /** Shows how the search went, and says it to a screen reader once it is over. */
  const report = (line: string, outcome: Outcome | null, over: boolean) => {
    status.textContent = line;
    clear(problems);
    if (outcome?.gaveUp?.length) problems.append(slowLine(outcome.gaveUp));
    else if (outcome?.slow) problems.append(h("div.fin__status.fin__problem", { text: "The pattern is slow; not everything was searched." }));
    if (outcome?.unread?.length) problems.append(problemLine(outcome.unread, "could not be read"));
    if (over) live.textContent = [line, ...[...problems.children].map((el) => el.textContent)].join(". ");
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
          isOpen ? null : h("span.fin__hint", { text: "on disk" }),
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
            title: "Click to open · Ctrl or Shift click to select its page · right-click for more",
            onMousedown: (event: MouseEvent) => event.preventDefault(),
          },
          h("span.fin__kind", { text: KIND_LABEL[row.kind] ?? row.kind }),
          snippetView(row),
          row.count > 1 ? h("span.fin__times", { text: `×${row.count}` }) : null,
        );
        // An explorer row's ways (docs/PLATFORM.md): a click opens, Ctrl or Shift click picks the page, right-click
        // offers the shared actions, with "Open, keep this list" among the result's own entries.
        wirePick(option, rowPageRef(row), "search", () => {
          setActive(rowIndex, false);
          choose(false);
        }, () => [
          {
            label: "Open, keep this list",
            icon: iconSvg("lucide:external-link", 14),
            shortcut: "Ctrl Enter",
            run: () => {
              setActive(rowIndex, false);
              choose(true);
            },
          },
        ]);
        group.appendChild(option);
        index += 1;
      }
      list.appendChild(group);
      at = end;
    }
    if (!rows.length && lastText && lastOutcome && !lastOutcome.error) {
      list.appendChild(h("div.fin__empty", { text: "Nothing found." }));
    } else if (!rows.length && !lastText) {
      list.appendChild(h("div.fin__empty.fin__empty--idle", { text: "Matches show here, grouped by note and page." }));
    }
    status.classList.toggle("fin__status--error", !!lastOutcome?.error);
    setActive(Math.max(0, active), false);
    updateReplaceButton();
  };

  const run = async () => {
    window.clearTimeout(timer);
    timer = 0;
    const text = input.value;
    const mask = parseMask(maskInput.value);
    persist();
    const mine = ++seq;
    lastText = text;
    input.removeAttribute("aria-invalid");
    if (!text) {
      rows = [];
      lastOutcome = null;
      active = -1;
      render();
      report(describe(null, false, 0), null, false);
      live.textContent = "";
      return;
    }
    const matcher = compileMatcher(text, options);
    if ("error" in matcher) {
      rows = [];
      lastOutcome = { rows: [], matchCount: 0, noteCount: 0, fileCount: 0, truncated: false, error: `Bad pattern: ${matcher.error}` };
      input.setAttribute("aria-invalid", "true");
      render();
      report(describe(lastOutcome, false, 0), null, true);
      return;
    }
    const started = performance.now();
    const choice = currentScope();
    const local = searchOpen(text, options, choice, mask);
    const disk = scopeReachesDisk(choice);
    rows = local.rows;
    lastOutcome = local;
    active = 0;
    render();
    report(describe(local, disk, performance.now() - started), local, !disk);
    if (!disk) return;
    const exclude = allNotes().flatMap((note) => (note.path ? [note.path] : []));
    try {
      const result = await rpc.searchLibrary({
        query: text,
        options,
        exclude,
        limit: Math.max(0, LIMIT - local.rows.length),
        ...(maskIsEmpty(mask) ? {} : { mask }),
        ...(choice.scope === "everywhere" ? {} : { refs: choice.refs ?? [] }),
      });
      if (mine !== seq) return; // a newer search has started
      const merged: Outcome = {
        rows: [...local.rows, ...result.rows],
        matchCount: local.matchCount + result.matchCount,
        noteCount: local.noteCount + new Set(result.rows.map((row) => row.source)).size,
        fileCount: result.fileCount,
        truncated: local.truncated || result.truncated,
        slow: local.slow,
        unread: result.unread,
        gaveUp: result.gaveUp,
        error: result.error,
      };
      const keep = rows[active];
      rows = merged.rows;
      lastOutcome = merged;
      active = keep ? Math.max(0, rows.indexOf(keep)) : 0;
      render();
      report(describe(merged, false, performance.now() - started), merged, true);
    } catch (error) {
      if (mine !== seq) return;
      const why = error instanceof Error ? error.message : String(error);
      report(`${describe(local, false, performance.now() - started)} · Saved notes could not be searched: ${why}`, local, true);
    }
  };

  const schedule = (delay = DEBOUNCE) => {
    window.clearTimeout(timer);
    status.textContent = input.value ? "Searching…" : describe(null, false, 0);
    timer = window.setTimeout(() => void run(), delay); // 0 once it ran: the rows are those of what is typed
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
    void goTo(row, text, chosenOptions);
  };

  /** Enter: opens the active result. While the last letters are still to be searched for, theirs, as soon as there is one. */
  const enter = async (keep: boolean) => {
    if (timer || !rows.length) {
      const searching = run();
      const mine = seq;
      if (!rows.length) await searching;
      if (mine !== seq) return; // typed on, or closed
    }
    choose(keep);
  };

  /** Replace…: the preview of every change in scope (replaceacross.ts). */
  const replaceAll = () => {
    const text = input.value;
    if (!text) {
      input.focus();
      return;
    }
    if (replaceButton.disabled) return; // nothing matches: nothing to replace
    const replacer = compileReplacer(text, options);
    if ("error" in replacer) {
      toast(replacer.error, "error");
      return;
    }
    persist();
    const mask = parseMask(maskInput.value);
    void previewReplace(
      { query: text, options: { ...options }, replacement: replaceInput.value, preserveCase, includeLinks },
      currentScope(),
      maskIsEmpty(mask) ? null : mask,
      () => void run(),
    );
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
    // Enter in the file mask searches with it now, the way a filter field
    // does; it never opens a hit (one found before the mask changed, or
    // found while typing it, is not what Enter there asks for).
    else if (key === "Enter" && event.target === maskInput) void run();
    else if (key === "Enter" && (event.target === input || event.target === list)) void enter(event.ctrlKey || event.metaKey);
    else if (event.altKey && !event.ctrlKey && event.code === "KeyC") flip("caseSensitive");
    else if (event.altKey && !event.ctrlKey && event.code === "KeyW") flip("wholeWord");
    else if (event.altKey && !event.ctrlKey && event.code === "KeyX") flip("regex");
    else if (event.altKey && !event.ctrlKey && event.code === "KeyP") caseToggle.click();
    else if (event.altKey && !event.ctrlKey && event.code === "KeyL") linkToggle.click();
    else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyH") showReplace(replaceRow.hidden);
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
    "Find in notes",
    (close) => {
      closeDialog = close;
      const body = h(
        "div.fin",
        {},
        h(
          "div.fin__line.fin__line--query",
          {},
          replaceShown,
          h("div.findbar__field.fin__field", {}, input, makeToggle("caseSensitive", "Match case", "Cc", "Alt+C"), makeToggle("wholeWord", "Words", "W", "Alt+W"), makeToggle("regex", "Regex", ".*", "Alt+X")),
        ),
        replaceRow,
        h(
          "div.fin__options",
          {},
          h("div.fin__line.fin__line--scope", {}, h("span.fin__label", { text: "Search in", "aria-hidden": "true" }), scopeGroup),
          folderRow,
          h(
            "div.fin__line.fin__line--mask",
            {},
            h("label.fin__label", { for: `${prefix}-mask`, text: "File mask" }),
            maskInput,
          ),
        ),
        status,
        problems,
        live,
        list,
      );
      body.addEventListener("keydown", onKey);
      const foot = h(
        "div.modal__foot.fin__foot",
        {},
        h("span.fin__keys", { text: "↑ ↓ move · Enter open · Ctrl Enter open and keep this · Ctrl click select · Esc close" }),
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

  refreshScopes();
  openDialog = {
    apply(next: FindInNotesOptions) {
      refreshScopes();
      if (next.refs?.length) {
        refs = next.refs;
        refsLabel();
        setScope("refs", false);
      }
      if (next.replace) showReplace(true);
    },
    setQuery(text: string) {
      input.value = text;
      input.focus();
      input.select();
      schedule(0);
    },
  };
  if (opts.replace && input.value) replaceInput.focus();
  else {
    input.focus();
    input.select();
  }
  if (input.value) schedule(0);
  else status.textContent = describe(null, false, 0);
}
