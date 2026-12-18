/**
 * The command palette (Ctrl ⇧ P): every command the registry offers,
 * narrowed by name. With nothing typed it lists the recent commands,
 * then the core ones, then the rest; typed words must fit a label well
 * (`rankCommands`' strict rules), so stray letters don't list everything.
 *
 * A centred overlay with a combobox over a listbox, keyboard-first:
 * ↑ ↓ PageUp PageDown move, Enter runs, Escape closes; the pointer works
 * too. The list is virtual (only the rows in view exist), so a thousand
 * commands cost no more than twenty.
 *
 * Opening the palette takes the focus from wherever it was — usually a
 * text field with words selected. That focus and selection are put back
 * before a command runs, so "sort lines" or "Base64 encode" act on what
 * was selected, and Escape leaves things as they were.
 */
import { closeMenu, h } from "./dom";
import { formatShortcut } from "./keymap";
import { allCommands, rankCommands, recentCommandIds, runResolved, type Command, type RankedCommand as Row } from "./commands";
import { highlightRuns } from "../shared/fuzzy";
import { ICONS, iconSvg } from "../shared/icons";

const ROW = 34;
const BUFFER = 6;

/** Where the focus was before the palette took it. */
interface Restore {
  element: HTMLElement | null;
  range: Range | null;
  start: number | null;
  end: number | null;
}

let open: { close: (restoreFocus: boolean) => void; setQuery: (text: string) => void } | null = null;
let paletteCount = 0;

export function commandPaletteOpen(): boolean {
  return open !== null;
}

/** The focused field and its selection, to give back after a dialog (the palette, a plugin prompt). */
export function captureFocus(): Restore {
  const element = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const restore: Restore = { element, range: null, start: null, end: null };
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    restore.start = element.selectionStart;
    restore.end = element.selectionEnd;
  } else {
    const selection = window.getSelection();
    if (selection && selection.rangeCount) restore.range = selection.getRangeAt(0).cloneRange();
  }
  return restore;
}

/** Gives the focus and the selection `captureFocus` took back to the field, if it is still there. */
export function restoreFocus(restore: Restore): void {
  const { element } = restore;
  if (!element || !element.isConnected) return;
  element.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (restore.start !== null && restore.end !== null) {
      try {
        element.setSelectionRange(restore.start, restore.end);
      } catch {
        /* some input types have no selection */
      }
    }
  } else if (restore.range && element.isContentEditable && !element.closest(".cm-editor")) {
    // CodeMirror keeps its own selection and puts it back on focus.
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(restore.range);
  }
}

function iconMarkup(icon: string | undefined): string {
  if (!icon) return "";
  if (icon.trimStart().startsWith("<")) return icon;
  return ICONS[icon] ? iconSvg(icon, 16) : "";
}

/** Opens the palette, or, if it is open, puts `initial` in its field. */
export function openCommandPalette(initial = ""): void {
  if (open) {
    open.setQuery(initial);
    return;
  }
  openList({
    commands: allCommands(),
    recent: recentCommandIds(),
    initial,
    placeholder: "Type a command…",
    label: "Command palette",
    noun: ["command", "commands"],
    onChoose: (command) => void runResolved(command),
    strict: true,
  });
}

/** One choice in a quick pick. */
export interface QuickPickItem {
  value: string;
  label: string;
  hint?: string;
  /** Shown quieter before the label, and matched too ("Page", "File"…). */
  category?: string;
  /** Markup, or an icon id such as "lucide:file-text". */
  icon?: string;
  keywords?: string;
  shortcut?: string;
}

/**
 * The palette's look and fuzzy filter over any list: resolves to the
 * chosen item's value, or null when dismissed. The focus (and selection)
 * it took is given back before it resolves, so what runs next acts on
 * it. `first` is put at the top when there is no query (the current
 * value, say).
 */
export function quickPick(title: string, items: QuickPickItem[], options: { placeholder?: string; first?: string } = {}): Promise<string | null> {
  open?.close(true);
  return new Promise((resolve) => {
    const commands: Command[] = items.map((item) => ({
      id: item.value,
      title: item.label,
      category: item.category,
      hint: item.hint,
      icon: item.icon,
      keywords: item.keywords,
      shortcut: item.shortcut,
      run: () => {},
    }));
    openList({
      commands,
      recent: options.first ? [options.first] : [],
      initial: "",
      placeholder: options.placeholder ?? title,
      label: title,
      noun: ["match", "matches"],
      onChoose: (command) => resolve(command.id),
      onDismiss: () => resolve(null),
      badge: options.first ? "current" : undefined,
    });
  });
}

interface ListOptions {
  commands: Command[];
  /** Ids lifted to the top (and badged) when there is no query. */
  recent: string[];
  initial: string;
  placeholder: string;
  label: string;
  noun: [string, string];
  onChoose: (command: Command) => void;
  onDismiss?: () => void;
  badge?: string;
  /** The command palette's ranking (see `rankCommands`); quick picks match loosely. */
  strict?: boolean;
}

function openList(options: ListOptions): void {
  const { commands, recent } = options;
  // A menu left open under the palette would take its first Escape (found in the real app, task 43).
  closeMenu();
  const restore = captureFocus();
  paletteCount += 1;
  const listId = `cmdp-list-${paletteCount}`;

  let rows: Row[] = [];
  let active = 0;

  const input = h("input.cmdp__input", {
    type: "text",
    role: "combobox",
    placeholder: options.placeholder,
    spellcheck: "false",
    autocomplete: "off",
    "aria-label": options.label,
    "aria-autocomplete": "list",
    "aria-expanded": "true",
    "aria-controls": listId,
  }) as HTMLInputElement;
  const inner = h("div.cmdp__inner");
  const list = h("div.cmdp__list", { id: listId, role: "listbox", "aria-label": options.label }, inner);
  const status = h("div.cmdp__status", { "aria-live": "polite" });
  const dialog = h(
    "div.cmdp",
    { role: "dialog", "aria-modal": "true", "aria-label": options.label },
    h("div.cmdp__field", {}, input),
    list,
    h(
      "div.cmdp__foot",
      {},
      status,
      h("span.cmdp__keys", {}, h("kbd", { text: "↑↓" }), " move ", h("kbd", { text: "↵" }), " run ", h("kbd", { text: "Esc" }), " close"),
    ),
  );
  const backdrop = h("div.cmdp-backdrop", {}, dialog);

  const rowId = (index: number) => `${listId}-${index}`;

  const renderRow = (row: Row, index: number): HTMLElement => {
    const title = h("span.cmdp__label");
    const categoryLength = row.command.category ? row.command.category.length + 2 : 0;
    let at = 0;
    for (const run of highlightRuns(row.label, row.positions)) {
      const from = at;
      at += run.text.length;
      // The "Category: " prefix is quieter than the title.
      const pieces: { text: string; dim: boolean }[] = [];
      if (from < categoryLength && at > categoryLength) {
        pieces.push({ text: run.text.slice(0, categoryLength - from), dim: true });
        pieces.push({ text: run.text.slice(categoryLength - from), dim: false });
      } else pieces.push({ text: run.text, dim: from < categoryLength });
      for (const piece of pieces) {
        const el = run.hit ? h("mark", { text: piece.text }) : h("span", { text: piece.text });
        if (piece.dim) el.classList.add("cmdp__cat");
        title.appendChild(el);
      }
    }
    const icon = iconMarkup(row.command.icon);
    return h(
      "div.cmdp__row",
      {
        id: rowId(index),
        role: "option",
        title: row.command.hint ? `${row.label}\n${row.command.hint}` : row.label,
        "aria-selected": index === active ? "true" : "false",
        "aria-label": `${row.label}${row.command.checked ? ", in use" : ""}${row.command.shortcut ? `, ${formatShortcut(row.command.shortcut)}` : ""}`,
        class: index === active ? "is-active" : "",
        style: { top: `${index * ROW}px`, height: `${ROW}px` },
        dataset: { index: String(index) },
      },
      h("span.cmdp__icon", { html: icon, "aria-hidden": "true" }),
      h("span.cmdp__text", {}, title, row.command.hint ? h("span.cmdp__hint", { text: row.command.hint }) : null),
      row.command.checked ? h("span.cmdp__check", { text: "\u2713", title: "In use", "aria-label": "in use" }) : null,
      row.recent ? h("span.cmdp__badge", { text: options.badge ?? "recent" }) : null,
      row.command.shortcut ? h("kbd.cmdp__kbd", { text: formatShortcut(row.command.shortcut) }) : null,
    );
  };

  const paintWindow = () => {
    const top = list.scrollTop;
    const height = list.clientHeight || 420;
    const first = Math.max(0, Math.floor(top / ROW) - BUFFER);
    const last = Math.min(rows.length, Math.ceil((top + height) / ROW) + BUFFER);
    const children: HTMLElement[] = [];
    for (let index = first; index < last; index++) children.push(renderRow(rows[index]!, index));
    if (active >= 0 && active < rows.length && (active < first || active >= last)) {
      children.push(renderRow(rows[active]!, active));
    }
    inner.replaceChildren(...children);
    inner.style.height = `${rows.length * ROW}px`;
    if (!rows.length) inner.replaceChildren(h("div.cmdp__empty", { text: `No matching ${options.noun[1]}` }));
    if (rows.length && active >= 0) input.setAttribute("aria-activedescendant", rowId(active));
    else input.removeAttribute("aria-activedescendant");
  };

  const reveal = () => {
    const top = active * ROW;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW > list.scrollTop + list.clientHeight) list.scrollTop = top + ROW - list.clientHeight;
  };

  const setActive = (index: number) => {
    if (!rows.length) return;
    active = Math.max(0, Math.min(rows.length - 1, index));
    reveal();
    paintWindow();
  };

  const refilter = () => {
    rows = rankCommands(commands, input.value, recent, { strict: options.strict });
    active = 0;
    list.scrollTop = 0;
    status.textContent = rows.length === 1 ? `1 ${options.noun[0]}` : `${rows.length} ${options.noun[1]}`;
    paintWindow();
  };

  let closed = false;
  const close = (giveBack: boolean) => {
    if (closed) return;
    closed = true;
    open = null;
    backdrop.remove();
    document.removeEventListener("focusin", keepFocus, true);
    if (giveBack) restoreFocus(restore);
  };

  const choose = (index: number) => {
    const row = rows[index];
    if (!row) return;
    close(true);
    options.onChoose(row.command);
  };

  const dismiss = () => {
    close(true);
    options.onDismiss?.();
  };

  /** Focus stays in the palette while it is open. */
  const keepFocus = (event: FocusEvent) => {
    if (!dialog.contains(event.target as Node)) input.focus();
  };

  input.addEventListener("input", refilter);
  input.addEventListener("keydown", (event) => {
    const page = Math.max(1, Math.floor(list.clientHeight / ROW) - 1);
    let handled = true;
    switch (event.key) {
      case "ArrowDown":
        setActive(active + 1 >= rows.length ? 0 : active + 1);
        break;
      case "ArrowUp":
        setActive(active - 1 < 0 ? rows.length - 1 : active - 1);
        break;
      case "PageDown":
        setActive(active + page);
        break;
      case "PageUp":
        setActive(active - page);
        break;
      case "Home":
        if (event.ctrlKey) setActive(0);
        else handled = false;
        break;
      case "End":
        if (event.ctrlKey) setActive(rows.length - 1);
        else handled = false;
        break;
      case "Enter":
        choose(active);
        break;
      case "Escape":
        dismiss();
        break;
      case "Tab":
        break;
      default:
        handled = false;
    }
    if (handled) event.preventDefault();
    // The window's own shortcuts must not act behind the palette.
    event.stopPropagation();
  });
  list.addEventListener("scroll", paintWindow);
  list.addEventListener("mousedown", (event) => event.preventDefault());
  // Only a real pointer move picks a row, so a list scrolling under a
  // still pointer does not steal the keyboard's choice.
  list.addEventListener("mousemove", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(".cmdp__row");
    const index = row ? Number(row.dataset.index) : -1;
    if (index >= 0 && index !== active) {
      active = index;
      paintWindow();
    }
  });
  list.addEventListener("click", (event) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>(".cmdp__row");
    if (row) choose(Number(row.dataset.index));
  });
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) {
      event.preventDefault();
      dismiss();
    }
  });
  backdrop.addEventListener("keydown", (event) => event.stopPropagation());

  open = {
    close: (giveBack: boolean) => {
      close(giveBack);
      options.onDismiss?.();
    },
    setQuery: (text: string) => {
      input.value = text;
      refilter();
      input.focus();
    },
  };
  document.body.appendChild(backdrop);
  document.addEventListener("focusin", keepFocus, true);
  input.value = options.initial;
  input.focus();
  refilter();
}

/** Closes the palette, if open, without running anything. */
export function closeCommandPalette(): void {
  open?.close(true);
}
