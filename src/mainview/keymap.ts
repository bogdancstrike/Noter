/**
 * The keymap: every app-level keyboard shortcut, in one place.
 *
 * Menus, the command palette, tooltips, the F1 sheet and Settings ›
 * Keyboard all read a command's key from here, so a key is written once
 * and shown the same way everywhere. Some commands can be rebound
 * (Settings › Keyboard); the person's choices are kept in localStorage
 * and win over the defaults at once, in every place that shows or
 * answers the key.
 *
 * Keys are written as accelerators, "Mod+Shift+P": modifiers first, in
 * the order Mod, Alt, Shift, then one key. `Mod` is Ctrl, or Cmd on a
 * Mac. `formatShortcut` turns one into what people read ("Ctrl ⇧ P"),
 * and also tidies the older hand-written styles ("Ctrl+B", "Alt+C") so
 * there is only one notation on screen.
 *
 * DOM-free apart from reading `navigator` and `localStorage` when they
 * exist, so the conflict checks run as plain unit tests.
 *
 * Every shortcut is a button too. Nobody should need to know a key, so
 * each command names, in `button`, the visible control that does the
 * same thing: a menu entry ("View › Go to › Page…"), a toolbar button,
 * a right-click entry. That control shows the key by reading it from
 * here, `keyLabel(id)` for a menu entry's `shortcut` and
 * `withKey(label, id)` for a tooltip (or a find-bar style
 * `…Button(…, "id")`), and keymap.test.ts fails when a command has no
 * `button`, or when no source file shows its key that way. The keys a
 * single surface answers on its own (the planner, the diagram studio,
 * the explorer…) are listed in surfacekeys.ts, each with the button
 * that does the same or the reason it needs none; docs/SHORTCUTS.md is
 * the whole table. Adding a key: add its button in the same change.
 */

export interface KeyCommand {
  /** Stable id. Where the palette has a command of its own, the same id ("go.page"). */
  id: string;
  /** What it does, as the sheet and Settings › Keyboard list it. */
  title: string;
  /** A heading to list it under. */
  group: string;
  /** The default accelerator, e.g. "Mod+Shift+P"; "" for none. */
  keys: string;
  /**
   * Where the key answers. "app" keys answer everywhere, so they clash
   * with every other key; keys of one surface (the find bar) only clash
   * with each other and with "app" keys.
   */
  scope?: "app" | "findbar";
  /** Handled by code of its own: listed and checked, but not rebindable. */
  fixed?: boolean;
  /**
   * Where the same command is a visible button or menu entry, for people
   * who do not know the key ("Edit › Find on this page"). That control
   * shows the key through `keyLabel` or `withKey` (see the top of the file).
   */
  button: string;
}

/** The app's commands and their default keys. */
export const KEY_COMMANDS: readonly KeyCommand[] = [
  // Anywhere
  { id: "palette", title: "Command palette", group: "Anywhere", keys: "Mod+Shift+P", button: "View › Command palette" },
  { id: "go.page", title: "Go to a page", group: "Anywhere", keys: "Mod+P", button: "View › Go to › Page…" },
  { id: "go.heading", title: "Go to a heading on this page", group: "Anywhere", keys: "Mod+R", button: "View › Go to › Heading on this page…" },
  { id: "go.file", title: "Open a file from the vault", group: "Anywhere", keys: "Mod+Alt+P", button: "View › Go to › File in the vault…" },
  { id: "settings", title: "Settings", group: "Anywhere", keys: "Mod+,", button: "Settings in the menu bar (and the compact Menu)" },
  { id: "shortcuts", title: "Keyboard shortcuts", group: "Anywhere", keys: "F1", button: "View › Keyboard shortcuts" },
  { id: "docs.open", title: "Documentation", group: "Anywhere", keys: "Shift+F1", button: "Documentation in the menu bar (and the compact Menu)" },
  { id: "sidebar", title: "Show or hide the sidebar", group: "Anywhere", keys: "Mod+\\", button: "View › Show or hide the sidebar; the sidebar's hide button; the show-sidebar button" },
  { id: "graph", title: "Graph view", group: "Anywhere", keys: "Mod+G", button: "View › Graph view" },
  { id: "graph.local", title: "This page's local graph", group: "Anywhere", keys: "Mod+Shift+G", button: "View › Local graph" },
  { id: "zoom.in", title: "Bigger interface", group: "Anywhere", keys: "Mod+=", fixed: true, button: "View › Interface size › Bigger" },
  { id: "zoom.out", title: "Smaller interface", group: "Anywhere", keys: "Mod+-", fixed: true, button: "View › Interface size › Smaller" },
  { id: "zoom.reset", title: "Interface at 100%", group: "Anywhere", keys: "Mod+0", fixed: true, button: "View › Interface size › 100%" },
  // Notes
  { id: "note.new", title: "New note", group: "Notes", keys: "Mod+N", button: "File › New note" },
  // Ctrl Alt T opens a terminal on Ubuntu and GNOME, so the app never sees it.
  { id: "note.template", title: "New note from a template", group: "Notes", keys: "Mod+Shift+T", button: "File › New note from a template…" },
  { id: "note.add", title: "Add to this note: page, directory, canvas, plan, daily note", group: "Notes", keys: "Mod+Alt+N", button: "File › New › Page or directory in this note…" },
  { id: "note.daily", title: "Today's daily note", group: "Notes", keys: "Mod+Alt+D", button: "File › New › Today's daily note" },
  { id: "plan.new", title: "New project plan", group: "Notes", keys: "Mod+Shift+N", button: "File › New › Project plan; Project › New project plan" },
  { id: "note.open", title: "Open a file", group: "Notes", keys: "Mod+O", button: "File › Open file…" },
  { id: "note.save", title: "Save", group: "Notes", keys: "Mod+S", button: "File › Save; a tab's right-click menu › Save" },
  { id: "note.saveAs", title: "Save as", group: "Notes", keys: "Mod+Shift+S", button: "File › Save as…" },
  { id: "note.close", title: "Close the note", group: "Notes", keys: "Mod+W", button: "File › Close note; a tab's right-click menu › Close" },
  { id: "note.rename", title: "Rename the note", group: "Notes", keys: "F2", button: "File › This note › Rename…; the note's title in the title bar" },
  { id: "tabs.next", title: "Next note", group: "Notes", keys: "Mod+Tab", fixed: true, button: "View › Next note (with two or more notes open)" },
  { id: "tabs.previous", title: "Previous note", group: "Notes", keys: "Mod+Shift+Tab", fixed: true, button: "View › Previous note (with two or more notes open)" },
  { id: "undo", title: "Undo", group: "Notes", keys: "Mod+Z", fixed: true, button: "Edit › Undo" },
  { id: "redo", title: "Redo", group: "Notes", keys: "Mod+Shift+Z", fixed: true, button: "Edit › Redo" },
  // Find
  { id: "find", title: "Find on this page", group: "Find", keys: "Mod+F", button: "Edit › Find on this page" },
  { id: "replace", title: "Replace on this page", group: "Find", keys: "Mod+H", button: "Edit › Replace on this page; the find bar's ⇄ button" },
  { id: "find.next", title: "Next match", group: "Find", keys: "F3", button: "The find bar's ↓ button" },
  { id: "find.previous", title: "Previous match", group: "Find", keys: "Shift+F3", button: "The find bar's ↑ button" },
  { id: "find.notes", title: "Find in notes", group: "Find", keys: "Mod+Shift+F", button: "Edit › Find in notes…" },
  { id: "replace.notes", title: "Replace across notes", group: "Find", keys: "Mod+Shift+H", button: "Edit › Replace across notes…" },
  { id: "findbar.case", title: "Find bar: match case", group: "Find", keys: "Alt+C", scope: "findbar", fixed: true, button: "The find bar's Cc button" },
  { id: "findbar.words", title: "Find bar: whole words", group: "Find", keys: "Alt+W", scope: "findbar", fixed: true, button: "The find bar's W button" },
  { id: "findbar.regex", title: "Find bar: regular expression", group: "Find", keys: "Alt+X", scope: "findbar", fixed: true, button: "The find bar's .* button" },
  { id: "findbar.next", title: "Find bar: next match", group: "Find", keys: "Enter", scope: "findbar", fixed: true, button: "The find bar's ↓ button" },
  { id: "findbar.previous", title: "Find bar: previous match", group: "Find", keys: "Shift+Enter", scope: "findbar", fixed: true, button: "The find bar's ↑ button" },
  { id: "findbar.replaceAll", title: "Find bar: replace all", group: "Find", keys: "Mod+Alt+Enter", scope: "findbar", fixed: true, button: "The find bar's Replace all button" },
  { id: "findbar.close", title: "Find bar: close", group: "Find", keys: "Escape", scope: "findbar", fixed: true, button: "The find bar's × button" },
  // Panes and comments (splitview.ts and commentsview.ts answer these)
  { id: "split.right", title: "Split view: the page again, on the right", group: "Panes and comments", keys: "Mod+Alt+\\", fixed: true, button: "View › Split view › Split right" },
  { id: "pane.close", title: "Close the active pane", group: "Panes and comments", keys: "Mod+Alt+W", fixed: true, button: "View › Split view › Close pane" },
  { id: "pane.next", title: "Next pane", group: "Panes and comments", keys: "Mod+Alt+ArrowRight", fixed: true, button: "View › Split view › Next pane" },
  { id: "pane.previous", title: "Previous pane", group: "Panes and comments", keys: "Mod+Alt+ArrowLeft", fixed: true, button: "View › Split view › Previous pane" },
  { id: "comments.add", title: "Add a comment on the selection", group: "Panes and comments", keys: "Mod+Alt+M", fixed: true, button: "The selection toolbar's comment button; right-click on selected words › Add comment" },
  { id: "comments.next", title: "Next comment", group: "Panes and comments", keys: "Mod+Alt+ArrowDown", fixed: true, button: "View › Comments › Next comment" },
  { id: "comments.previous", title: "Previous comment", group: "Panes and comments", keys: "Mod+Alt+ArrowUp", fixed: true, button: "View › Comments › Previous comment" },
  // Text (the editor answers these)
  { id: "text.bold", title: "Bold", group: "Text", keys: "Mod+B", fixed: true, button: "The selection toolbar's B; right-click on selected words › Bold" },
  { id: "text.italic", title: "Italic", group: "Text", keys: "Mod+I", fixed: true, button: "The selection toolbar's I; right-click on selected words › Italic" },
  { id: "text.underline", title: "Underline", group: "Text", keys: "Mod+U", fixed: true, button: "The selection toolbar's U; right-click on selected words › Format › Underline" },
  { id: "edit.copy", title: "Copy (the words, or the block)", group: "Text", keys: "Mod+C", fixed: true, button: "Edit › Copy block (Copy in the diagram studio); right-click › Copy" },
  { id: "edit.cut", title: "Cut (the words, or the block)", group: "Text", keys: "Mod+X", fixed: true, button: "Edit › Cut block (Cut in the diagram studio); right-click › Cut" },
  { id: "edit.paste", title: "Paste", group: "Text", keys: "Mod+V", fixed: true, button: "Edit › Paste block (Paste in the diagram studio); right-click › Paste" },
  { id: "edit.duplicate", title: "Duplicate the block", group: "Text", keys: "Mod+D", fixed: true, button: "Edit › Duplicate block (Duplicate in the diagram studio)" },
  { id: "edit.selectAll", title: "Select all, then every block", group: "Text", keys: "Mod+A", fixed: true, button: "Right-click on the page › Select every block; Edit › Select all in the diagram studio" },
  { id: "block.up", title: "Move the block (or the picked blocks) up", group: "Text", keys: "Alt+Shift+ArrowUp", button: "Edit › Move block up; the block's handle menu › Move up" },
  { id: "block.down", title: "Move the block (or the picked blocks) down", group: "Text", keys: "Alt+Shift+ArrowDown", button: "Edit › Move block down; the block's handle menu › Move down" },
  { id: "block.delete", title: "Delete the block (or the picked blocks)", group: "Text", keys: "Mod+Shift+Backspace", button: "Edit › Delete block; the block's handle menu › Delete" },
];

/**
 * Chords the desktop takes before the app sees them (Ubuntu and GNOME),
 * so a binding there would never fire.
 */
export const DESKTOP_RESERVED: readonly string[] = ["Mod+Alt+T", "Mod+Alt+Delete", "Alt+F4", "Alt+Tab", "Alt+F2"];

/* ---------- Accelerators ---------- */

const MODIFIERS = ["Mod", "Alt", "Shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

/** Names people and older code use for each modifier. */
const MODIFIER_NAMES: Record<string, Modifier> = {
  mod: "Mod",
  ctrl: "Mod",
  control: "Mod",
  cmd: "Mod",
  command: "Mod",
  meta: "Mod",
  "⌘": "Mod",
  alt: "Alt",
  option: "Alt",
  opt: "Alt",
  "⌥": "Alt",
  shift: "Shift",
  "⇧": "Shift",
};

/** Key names as written in accelerators, from the other spellings. */
const KEY_NAMES: Record<string, string> = {
  esc: "Escape",
  escape: "Escape",
  del: "Delete",
  delete: "Delete",
  backspace: "Backspace",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  "⇥": "Tab",
  space: "Space",
  " ": "Space",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  "↑": "ArrowUp",
  "↓": "ArrowDown",
  "←": "ArrowLeft",
  "→": "ArrowRight",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  insert: "Insert",
  plus: "Plus",
  "+": "Plus",
  minus: "-",
  "−": "-",
  contextmenu: "ContextMenu",
};

/** How each key reads on screen. */
const KEY_DISPLAY: Record<string, string> = {
  Escape: "Esc",
  Delete: "Del",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Plus: "+",
  // Ctrl = is the key marked "+" on most keyboards, and reads as such.
  "=": "+",
  "-": "−",
  PageUp: "Page Up",
  PageDown: "Page Down",
  ContextMenu: "Menu",
};

export interface Chord {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  /** The key's name as accelerators write it: "P", "F1", ",", "ArrowUp". */
  key: string;
}

function keyName(raw: string): string | null {
  if (!raw) return null;
  const named = KEY_NAMES[raw.toLowerCase()] ?? KEY_NAMES[raw];
  if (named) return named;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(raw)) return raw.toUpperCase();
  if (raw.length === 1) return raw.toUpperCase();
  return null;
}

/** Reads "Mod+Shift+P" (or "Ctrl+Shift+P", "Ctrl ⇧ P"); null when it is not one chord. */
export function parseAccelerator(text: string): Chord | null {
  const source = text.trim();
  if (!source) return null;
  // The key itself may be "+": "Mod++" or "Ctrl +".
  let tokens: string[];
  if (/\+\s*\+$/.test(source)) tokens = [...source.replace(/\+\s*\+$/, "").split(/\s*\+\s*|\s+/), "+"];
  else tokens = source.split(source.includes("+") && source.length > 1 ? /\s*\+\s*/ : /\s+/);
  tokens = tokens.filter(Boolean);
  if (!tokens.length) return null;
  const chord: Chord = { mod: false, alt: false, shift: false, key: "" };
  for (let i = 0; i < tokens.length - 1; i++) {
    const modifier = MODIFIER_NAMES[tokens[i]!.toLowerCase()];
    if (!modifier) return null;
    if (modifier === "Mod") chord.mod = true;
    else if (modifier === "Alt") chord.alt = true;
    else chord.shift = true;
  }
  const key = keyName(tokens[tokens.length - 1]!);
  if (!key) return null;
  chord.key = key;
  return chord;
}

/** The one spelling of a chord: "Mod+Alt+Shift+K". */
export function chordToAccelerator(chord: Chord): string {
  return [chord.mod ? "Mod" : "", chord.alt ? "Alt" : "", chord.shift ? "Shift" : "", chord.key].filter(Boolean).join("+");
}

/** The same chord however it was written, or "" when it is not one. */
export function normalizeAccelerator(text: string): string {
  const chord = parseAccelerator(text);
  return chord ? chordToAccelerator(chord) : "";
}

function onMac(): boolean {
  return typeof navigator !== "undefined" && /mac/i.test(navigator.platform ?? "");
}

/** How a chord reads: "Ctrl ⇧ P", "Alt C", "F1". */
export function formatChord(chord: Chord, mac = onMac()): string {
  const parts: string[] = [];
  if (chord.mod) parts.push(mac ? "Cmd" : "Ctrl");
  if (chord.alt) parts.push("Alt");
  if (chord.shift) parts.push("⇧");
  parts.push(KEY_DISPLAY[chord.key] ?? chord.key);
  return parts.join(" ");
}

/**
 * Any shortcut text, in the app's one notation ("Ctrl ⇧ G"): an
 * accelerator ("Mod+Shift+G"), an older "Ctrl+⇧+G" or "Alt+C", or a
 * phrase with a chord in it ("Ctrl+click", "F1 in the planner"), which
 * keeps its words.
 */
export function formatShortcut(text: string | undefined | null, mac = onMac()): string {
  if (!text) return "";
  // A bare accelerator: "Mod+Shift+P", "Shift+F3", "Alt+C", "Escape".
  if (!/\s/.test(text.replace(/\s*\+\s*/g, "+"))) {
    const chord = parseAccelerator(text);
    if (chord) return formatChord(chord, mac);
  }
  // Words with a chord inside: only the "+" joins and the "Mod" go.
  // "Ctrl+B" joins; "Ctrl + / Ctrl −" (a "+" key, spaced) is already in
  // the one notation. Again until nothing changes, for chained
  // modifiers ("Mod+Alt+↑"), whose matches would otherwise overlap.
  const join = /(^|[^\w])(Mod|Ctrl|Cmd|Control|Alt|Option|Shift|⇧)\+(?=\S)/gi;
  let out = text;
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(join, (_all, lead: string, name: string) => {
      const modifier = MODIFIER_NAMES[name.toLowerCase()]!;
      const shown = modifier === "Mod" ? (/^mod$/i.test(name) ? (mac ? "Cmd" : "Ctrl") : name) : modifier === "Shift" ? "⇧" : "Alt";
      return `${lead}${shown} `;
    });
  }
  return out;
}

/* ---------- Events ---------- */

/** The key event, as the chord the keymap would write. Null for a lone modifier. */
export function eventChord(event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, mac = onMac()): Chord | null {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "Super", "Hyper", "CapsLock"].includes(event.key)) return null;
  let key: string | null = null;
  // Letters and digits by the physical key, so Alt (which types "ç" on
  // some layouts), Shift and Caps Lock leave the name alone.
  const letter = /^Key([A-Z])$/.exec(event.code ?? "");
  const digit = /^Digit([0-9])$/.exec(event.code ?? "");
  if (letter) key = letter[1]!;
  else if (digit && !event.shiftKey) key = digit[1]!;
  // Shift Tab comes from GTK as ISO_Left_Tab, which WebKitGTK names "Unidentified".
  else if (event.code === "Tab") key = "Tab";
  else key = keyName(event.key === "+" ? "Plus" : event.key);
  if (!key) return null;
  // A symbol typed with Shift ("?" is Shift /) carries the Shift in itself.
  const symbol = key === "Plus" || (key.length === 1 && !/[A-Z0-9]/.test(key));
  return {
    mod: mac ? event.metaKey : event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey && !symbol,
    key,
  };
}

/** Whether the event is the accelerator. "Mod+=" also takes "Mod+Plus" (one key on most layouts). */
export function eventMatches(event: Parameters<typeof eventChord>[0], accelerator: string, mac = onMac()): boolean {
  const chord = eventChord(event, mac);
  if (!chord || !accelerator) return false;
  const want = normalizeAccelerator(accelerator);
  const got = chordToAccelerator(chord);
  if (got === want) return true;
  return want.endsWith("+=") && got === want.replace(/=$/, "Plus");
}

/* ---------- Bindings: defaults and the person's own ---------- */

const STORE_KEY = "noter.keymap";
const listeners = new Set<() => void>();
let overrides: Record<string, string> = readOverrides();

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readOverrides(): Record<string, string> {
  try {
    const raw = JSON.parse(storage()?.getItem(STORE_KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, string> = {};
    for (const [id, keys] of Object.entries(raw)) if (typeof keys === "string") out[id] = keys;
    return out;
  } catch {
    return {};
  }
}

function writeOverrides(): void {
  try {
    storage()?.setItem(STORE_KEY, JSON.stringify(overrides));
  } catch {
    /* storage blocked: the change holds until the window closes */
  }
  notify();
}

/** Called whenever a binding changes. Returns a function that stops listening. */
export function onKeymapChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* ---------- Commands that bring their own key (plugins) ---------- */

/**
 * Keys given by plugins' commands (`registerCommand({ keys })`): listed,
 * checked and rebindable like the app's own, answered by running the
 * command of the same id (commands.ts). Kept apart from KEY_COMMANDS,
 * whose every entry must name its button (see the top of the file).
 */
const extraCommands: KeyCommand[] = [];

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Adds a command with a key of its own. It is not bound (and the reason
 * is returned) when its key is not a usable accelerator or another
 * command already answers it: the app's own commands always win.
 */
export function registerKeyCommand(command: KeyCommand): { dispose: () => void; problem: string | null } {
  let problem: string | null = null;
  const keys = normalizeAccelerator(command.keys);
  const entry: KeyCommand = { ...command, keys };
  if (command.keys && !keys) {
    problem = `“${command.keys}” is not a key this app can bind (write it like "Mod+Alt+K")`;
    entry.keys = "";
  } else if (keys && !usableEverywhere(keys)) {
    problem = `${formatShortcut(keys)} would fire while typing: a key needs Ctrl, Alt or a function key`;
    entry.keys = "";
  } else if (keys) {
    const taken = allKeyCommands().filter((other) => other.id !== command.id && normalizeAccelerator(binding(other.id)) === keys);
    if (taken.length) {
      problem = `${formatShortcut(keys)} is already ${taken.map((other) => `“${other.title}”`).join(", ")}: not bound (choose another in Settings › Keyboard)`;
      entry.keys = "";
    } else if (desktopTakes(keys)) {
      problem = `${formatShortcut(keys)} is taken by the desktop before the app sees it`;
    }
  }
  extraCommands.push(entry);
  notify();
  return {
    problem,
    dispose: () => {
      const at = extraCommands.indexOf(entry);
      if (at === -1) return;
      extraCommands.splice(at, 1);
      notify();
    },
  };
}

/** Whether `id` is a command that brought its own key (run it as a command). */
export function isExtraKeyCommand(id: string): boolean {
  return extraCommands.some((command) => command.id === id);
}

/** The app's commands and those that brought their own key. */
export function allKeyCommands(): readonly KeyCommand[] {
  return extraCommands.length ? [...KEY_COMMANDS, ...extraCommands] : KEY_COMMANDS;
}

export function keyCommand(id: string): KeyCommand | undefined {
  return KEY_COMMANDS.find((command) => command.id === id) ?? extraCommands.find((command) => command.id === id);
}

/** A command's accelerator now: the person's own, else the default; "" for none. */
export function binding(id: string): string {
  const command = keyCommand(id);
  if (!command) return "";
  if (!command.fixed && id in overrides) return overrides[id]!;
  return command.keys;
}

/** A command's key as shown ("Ctrl ⇧ P"), or undefined when it has none, for a menu entry's `shortcut`. */
export function keyLabel(id: string): string | undefined {
  const keys = binding(id);
  return keys ? formatShortcut(keys) : undefined;
}

/**
 * "Label (Ctrl H)", or just the label when the command has no key: for
 * tooltips. With several commands, every key that has one: "Next match (Enter, F3)".
 */
export function withKey(label: string, ...ids: string[]): string {
  const keys = ids.map(keyLabel).filter((key): key is string => !!key);
  return keys.length ? `${label} (${keys.join(", ")})` : label;
}

/** Whether the person changed this command's key. */
export function isRebound(id: string): boolean {
  return id in overrides;
}

/** Gives a command a new key ("" leaves it with none). */
export function rebind(id: string, accelerator: string): void {
  const command = keyCommand(id);
  if (!command || command.fixed) return;
  const keys = accelerator ? normalizeAccelerator(accelerator) : "";
  if (accelerator && !keys) return;
  if (keys === command.keys) delete overrides[id];
  else overrides[id] = keys;
  writeOverrides();
}

/** Back to the default key: one command, or all of them. */
export function resetBinding(id?: string): void {
  if (id) delete overrides[id];
  else overrides = {};
  writeOverrides();
}

/** Every command with its key now. */
export function currentBindings(): (KeyCommand & { current: string })[] {
  return allKeyCommands().map((command) => ({ ...command, current: binding(command.id) }));
}

/** The rebindable command the event is the key of, in the "app" scope. */
export function commandForEvent(event: Parameters<typeof eventChord>[0]): string | null {
  for (const command of allKeyCommands()) {
    if (command.fixed || (command.scope ?? "app") !== "app") continue;
    if (eventMatches(event, binding(command.id))) return command.id;
  }
  return null;
}

/* ---------- Checks ---------- */

/** Whether two scopes can see the same key press. */
function scopesMeet(a: KeyCommand["scope"], b: KeyCommand["scope"]): boolean {
  const left = a ?? "app";
  const right = b ?? "app";
  return left === "app" || right === "app" || left === right;
}

export interface Conflict {
  keys: string;
  ids: string[];
}

/** Keys given to more than one command where both would answer. */
export function findConflicts(commands: readonly { id: string; keys: string; scope?: KeyCommand["scope"] }[]): Conflict[] {
  const out: Conflict[] = [];
  const seen = new Set<string>();
  commands.forEach((command, index) => {
    const keys = normalizeAccelerator(command.keys);
    if (!keys) return;
    const clash = commands.filter(
      (other, at) => at !== index && normalizeAccelerator(other.keys) === keys && scopesMeet(command.scope, other.scope),
    );
    if (!clash.length) return;
    const ids = [command.id, ...clash.map((other) => other.id)].sort();
    const tag = `${keys}|${ids.join(",")}`;
    if (seen.has(tag)) return;
    seen.add(tag);
    out.push({ keys, ids });
  });
  return out;
}

/** The commands that already answer `accelerator` where `id` would (for a warning while rebinding). */
export function conflictsWith(id: string, accelerator: string): KeyCommand[] {
  const keys = normalizeAccelerator(accelerator);
  if (!keys) return [];
  const self = keyCommand(id);
  return allKeyCommands().filter(
    (command) => command.id !== id && normalizeAccelerator(binding(command.id)) === keys && scopesMeet(self?.scope, command.scope),
  );
}

/** Whether the desktop takes the chord before the app could. */
export function desktopTakes(accelerator: string): boolean {
  const keys = normalizeAccelerator(accelerator);
  return !!keys && DESKTOP_RESERVED.some((taken) => normalizeAccelerator(taken) === keys);
}

/**
 * Whether a chord can be a shortcut that answers everywhere: it needs
 * Ctrl or Alt, or a function key, so typing never sets it off.
 */
export function usableEverywhere(accelerator: string): boolean {
  const chord = parseAccelerator(accelerator);
  if (!chord) return false;
  return chord.mod || chord.alt || /^F([1-9]|1[0-9]|2[0-4])$/.test(chord.key);
}
