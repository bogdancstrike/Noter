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
}

/** The app's commands and their default keys. */
export const KEY_COMMANDS: readonly KeyCommand[] = [
  // Anywhere
  { id: "palette", title: "Command palette", group: "Anywhere", keys: "Mod+Shift+P" },
  { id: "go.page", title: "Go to a page", group: "Anywhere", keys: "Mod+P" },
  { id: "go.heading", title: "Go to a heading on this page", group: "Anywhere", keys: "Mod+R" },
  { id: "go.file", title: "Open a file from the vault", group: "Anywhere", keys: "Mod+Alt+P" },
  { id: "settings", title: "Settings", group: "Anywhere", keys: "Mod+," },
  { id: "shortcuts", title: "Keyboard shortcuts", group: "Anywhere", keys: "F1" },
  { id: "docs.open", title: "Documentation", group: "Anywhere", keys: "Shift+F1" },
  { id: "sidebar", title: "Show or hide the sidebar", group: "Anywhere", keys: "Mod+\\" },
  { id: "graph", title: "Graph view", group: "Anywhere", keys: "Mod+G" },
  { id: "graph.local", title: "This page's local graph", group: "Anywhere", keys: "Mod+Shift+G" },
  { id: "zoom.in", title: "Bigger interface", group: "Anywhere", keys: "Mod+=", fixed: true },
  { id: "zoom.out", title: "Smaller interface", group: "Anywhere", keys: "Mod+-", fixed: true },
  { id: "zoom.reset", title: "Interface at 100%", group: "Anywhere", keys: "Mod+0", fixed: true },
  // Notes
  { id: "note.new", title: "New note", group: "Notes", keys: "Mod+N" },
  // Ctrl Alt T opens a terminal on Ubuntu and GNOME, so the app never sees it.
  { id: "note.template", title: "New note from a template", group: "Notes", keys: "Mod+Shift+T" },
  { id: "note.add", title: "Add to this note: page, directory, canvas, plan, daily note", group: "Notes", keys: "Mod+Alt+N" },
  { id: "note.daily", title: "Today's daily note", group: "Notes", keys: "Mod+Alt+D" },
  { id: "plan.new", title: "New project plan", group: "Notes", keys: "Mod+Shift+N" },
  { id: "note.open", title: "Open a note", group: "Notes", keys: "Mod+O" },
  { id: "note.save", title: "Save", group: "Notes", keys: "Mod+S" },
  { id: "note.saveAs", title: "Save as", group: "Notes", keys: "Mod+Shift+S" },
  { id: "note.close", title: "Close the note", group: "Notes", keys: "Mod+W" },
  { id: "note.rename", title: "Rename the note", group: "Notes", keys: "F2" },
  { id: "tabs.next", title: "Next note", group: "Notes", keys: "Mod+Tab", fixed: true },
  { id: "tabs.previous", title: "Previous note", group: "Notes", keys: "Mod+Shift+Tab", fixed: true },
  { id: "undo", title: "Undo", group: "Notes", keys: "Mod+Z", fixed: true },
  { id: "redo", title: "Redo", group: "Notes", keys: "Mod+Shift+Z", fixed: true },
  // Find
  { id: "find", title: "Find on this page", group: "Find", keys: "Mod+F" },
  { id: "replace", title: "Replace on this page", group: "Find", keys: "Mod+H" },
  { id: "find.next", title: "Next match", group: "Find", keys: "F3" },
  { id: "find.previous", title: "Previous match", group: "Find", keys: "Shift+F3" },
  { id: "find.notes", title: "Find in notes", group: "Find", keys: "Mod+Shift+F" },
  { id: "replace.notes", title: "Replace across notes", group: "Find", keys: "Mod+Shift+H" },
  { id: "findbar.case", title: "Find bar: match case", group: "Find", keys: "Alt+C", scope: "findbar", fixed: true },
  { id: "findbar.words", title: "Find bar: whole words", group: "Find", keys: "Alt+W", scope: "findbar", fixed: true },
  { id: "findbar.regex", title: "Find bar: regular expression", group: "Find", keys: "Alt+X", scope: "findbar", fixed: true },
  { id: "findbar.next", title: "Find bar: next match", group: "Find", keys: "Enter", scope: "findbar", fixed: true },
  { id: "findbar.previous", title: "Find bar: previous match", group: "Find", keys: "Shift+Enter", scope: "findbar", fixed: true },
  { id: "findbar.replaceAll", title: "Find bar: replace all", group: "Find", keys: "Mod+Alt+Enter", scope: "findbar", fixed: true },
  { id: "findbar.close", title: "Find bar: close", group: "Find", keys: "Escape", scope: "findbar", fixed: true },
  // Panes and comments (splitview.ts and commentsview.ts answer these)
  { id: "split.right", title: "Split view: the page again, on the right", group: "Panes and comments", keys: "Mod+Alt+\\", fixed: true },
  { id: "pane.close", title: "Close the active pane", group: "Panes and comments", keys: "Mod+Alt+W", fixed: true },
  { id: "pane.next", title: "Next pane", group: "Panes and comments", keys: "Mod+Alt+ArrowRight", fixed: true },
  { id: "pane.previous", title: "Previous pane", group: "Panes and comments", keys: "Mod+Alt+ArrowLeft", fixed: true },
  { id: "comments.add", title: "Add a comment on the selection", group: "Panes and comments", keys: "Mod+Alt+M", fixed: true },
  { id: "comments.next", title: "Next comment", group: "Panes and comments", keys: "Mod+Alt+ArrowDown", fixed: true },
  { id: "comments.previous", title: "Previous comment", group: "Panes and comments", keys: "Mod+Alt+ArrowUp", fixed: true },
  // Text (the editor answers these)
  { id: "text.bold", title: "Bold", group: "Text", keys: "Mod+B", fixed: true },
  { id: "text.italic", title: "Italic", group: "Text", keys: "Mod+I", fixed: true },
  { id: "text.underline", title: "Underline", group: "Text", keys: "Mod+U", fixed: true },
  { id: "edit.copy", title: "Copy (the words, or the block)", group: "Text", keys: "Mod+C", fixed: true },
  { id: "edit.cut", title: "Cut (the words, or the block)", group: "Text", keys: "Mod+X", fixed: true },
  { id: "edit.paste", title: "Paste", group: "Text", keys: "Mod+V", fixed: true },
  { id: "edit.duplicate", title: "Duplicate the block", group: "Text", keys: "Mod+D", fixed: true },
  { id: "edit.selectAll", title: "Select all, then every block", group: "Text", keys: "Mod+A", fixed: true },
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
  return text
    // "Ctrl+B" joins; "Ctrl + / Ctrl −" (a "+" key, spaced) is already in the one notation.
    .replace(/(^|[^\w])(Mod|Ctrl|Cmd|Control|Alt|Option|Shift|⇧)\+(?=\S)/gi, (_all, before: string, name: string) => {
      const modifier = MODIFIER_NAMES[name.toLowerCase()]!;
      const shown = modifier === "Mod" ? (/^mod$/i.test(name) ? (mac ? "Cmd" : "Ctrl") : name) : modifier === "Shift" ? "⇧" : "Alt";
      return `${before}${shown} `;
    });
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
  for (const listener of listeners) listener();
}

/** Called whenever a binding changes. Returns a function that stops listening. */
export function onKeymapChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function keyCommand(id: string): KeyCommand | undefined {
  return KEY_COMMANDS.find((command) => command.id === id);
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

/** "Label (Ctrl H)", or just the label when the command has no key: for tooltips. */
export function withKey(label: string, id: string): string {
  const keys = keyLabel(id);
  return keys ? `${label} (${keys})` : label;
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
  return KEY_COMMANDS.map((command) => ({ ...command, current: binding(command.id) }));
}

/** The rebindable command the event is the key of, in the "app" scope. */
export function commandForEvent(event: Parameters<typeof eventChord>[0]): string | null {
  for (const command of KEY_COMMANDS) {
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
  return KEY_COMMANDS.filter(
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
