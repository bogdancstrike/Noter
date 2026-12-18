/**
 * The command registry: everything the command palette can run.
 *
 * Two kinds of thing end up here:
 *
 *   - Commands registered one by one with `registerCommand` — plugins,
 *     and any pane that wants a palette entry of its own. Each has a
 *     stable `id`, so it can be run by name (`runCommand`) and remembered
 *     as recently used.
 *   - Command *sources*: functions that hand back menus as they stand
 *     right now (`addCommandSource`). The app's menu bar (File, Edit,
 *     Insert, Project, View) is exposed this way, so nothing is declared
 *     twice and a disabled menu entry is simply not offered. Sources are
 *     asked afresh every time the palette opens.
 *
 * Recently run commands are remembered in localStorage and ranked first.
 * A command whose id is in the keymap (keymap.ts) shows the key it has
 * there now, so a rebound key shows at once.
 */
import type { MenuEntry } from "./dom";
import { boundaryBonus, fuzzyMatch } from "../shared/fuzzy";
import { keyCommand, keyLabel } from "./keymap";

/** dom.ts touches the document as it loads; fetched only when an error needs showing, so this file stays importable in tests. */
function toast(message: string, kind: "info" | "ok" | "error"): void {
  void import("./dom").then((dom) => dom.toast(message, kind)).catch(() => {});
}

export interface Command {
  /** Stable and unique, e.g. "text-tools.sort-lines". */
  id: string;
  /** What the palette shows, e.g. "Sort lines". */
  title: string;
  /** Shown before the title ("Text: Sort lines") and matched by the filter. */
  category?: string;
  /** Extra words the filter matches. */
  keywords?: string | string[];
  /** Shown on the right, e.g. "Ctrl ⇧ P". Display only: the keymap (or the command's own code) binds it. */
  shortcut?: string;
  /** One of a set of choices, and the one in use (the theme): shown with ✓. */
  checked?: boolean;
  /** Markup, or an icon id from `shared/icons.ts` such as "lucide:hash". */
  icon?: string;
  /** A quieter second line. */
  hint?: string;
  /** Offered only while this returns true. */
  when?: () => boolean;
  run: () => void | Promise<void>;
}

/** One group of menu entries a source hands back. */
export interface CommandGroup {
  /** The category every entry in it gets, e.g. "File". */
  group: string;
  entries: MenuEntry[];
}

export type CommandSource = () => CommandGroup[];

const registry = new Map<string, Command>();
const sources = new Set<CommandSource>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

/** Called whenever a command is registered or removed. */
export function onCommandsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Adds a command. A second command with the same id replaces the first
 * (with a warning in the console). Returns a function that removes it.
 */
export function registerCommand(command: Command): () => void {
  if (!command.id || !command.title || typeof command.run !== "function") {
    throw new Error("A command needs an id, a title and a run function.");
  }
  if (registry.has(command.id)) console.warn(`command ${command.id} registered twice; the later one wins`);
  registry.set(command.id, command);
  changed();
  return () => {
    if (registry.get(command.id) === command) {
      registry.delete(command.id);
      changed();
    }
  };
}

/** Adds a source of menu-shaped commands. Returns a function that removes it. */
export function addCommandSource(source: CommandSource): () => void {
  sources.add(source);
  return () => sources.delete(source);
}

/** A menu entry's own nested entries, if it carries any (`children`, `entries` or `submenu`). */
function nested(entry: MenuEntry): MenuEntry[] | null {
  const extra = entry as MenuEntry & { children?: unknown; entries?: unknown; submenu?: unknown };
  const list = extra.children ?? extra.entries ?? extra.submenu;
  if (Array.isArray(list)) return list as MenuEntry[];
  if (typeof list === "function") {
    try {
      const made = (list as () => unknown)();
      return Array.isArray(made) ? (made as MenuEntry[]) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/** Turns menus into commands: nested lists flattened, separators and disabled entries skipped. */
export function commandsFromMenus(groups: CommandGroup[]): Command[] {
  const out: Command[] = [];
  const seen = new Set<string>();
  const walk = (entries: MenuEntry[], group: string, path: string[]) => {
    let heading: string | null = null;
    for (const entry of entries) {
      if (!entry || entry.separator) continue;
      if (entry.group) {
        heading = entry.group;
        continue;
      }
      const children = nested(entry);
      if (children) {
        walk(children, group, [...path, entry.label ?? ""].filter(Boolean));
        continue;
      }
      if (entry.disabled || !entry.label || !entry.run) continue;
      const trail = [...path, ...(heading ? [heading] : [])];
      const title = path.length ? `${path.join(" › ")} › ${entry.label}` : entry.label;
      let id = `menu.${slug(group)}.${slug(title)}`;
      while (seen.has(id)) id += "_";
      seen.add(id);
      const run = entry.run;
      out.push({
        id,
        title,
        category: group,
        keywords: [entry.keywords ?? "", entry.hint ?? "", ...trail].filter(Boolean).join(" "),
        shortcut: entry.shortcut,
        checked: entry.checked,
        icon: entry.icon,
        hint: entry.hint,
        run: () => run(),
      });
    }
  };
  for (const { group, entries } of groups) walk(entries, group, []);
  return out;
}

function offered(command: Command): boolean {
  if (!command.when) return true;
  try {
    return command.when();
  } catch {
    return false;
  }
}

/** Every command on offer right now: registered ones (whose `when` holds) and the sources'. */
export function allCommands(): Command[] {
  const fromSources: CommandGroup[] = [];
  for (const source of sources) {
    try {
      fromSources.push(...source());
    } catch (error) {
      console.error("a command source failed", error);
    }
  }
  const registered = [...registry.values()].filter(offered).map((command) =>
    keyCommand(command.id) ? { ...command, shortcut: keyLabel(command.id) } : command,
  );
  return [...registered, ...commandsFromMenus(fromSources)];
}

/** A registered command by id, whether or not it is on offer right now. */
export function getCommand(id: string): Command | undefined {
  return registry.get(id);
}

/**
 * Runs a command by id: a registered one, or one a source offers right
 * now. Errors are caught and shown. Resolves to whether it was found.
 */
export async function runCommand(id: string): Promise<boolean> {
  const command = registry.get(id) ?? allCommands().find((entry) => entry.id === id);
  if (!command || !offered(command)) return false;
  await runResolved(command);
  return true;
}

/** Runs a command the caller already holds (the palette does this). */
export async function runResolved(command: Command): Promise<void> {
  rememberRecent(command.id);
  try {
    await command.run();
  } catch (error) {
    console.error(`command ${command.id} failed`, error);
    toast(`${command.title}: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/* ---------- recently used ---------- */

const RECENT_KEY = "noter.commands.recent";
const RECENT_MAX = 40;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Ids of recently run commands, most recent first. */
export function recentCommandIds(): string[] {
  try {
    const raw = JSON.parse(storage()?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string): void {
  const next = [id, ...recentCommandIds().filter((entry) => entry !== id)].slice(0, RECENT_MAX);
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: forgetting is fine */
  }
}

/** The text a command is matched (and shown) as: "Category: Title". */
export function commandLabel(command: Command): string {
  return command.category ? `${command.category}: ${command.title}` : command.title;
}

/** The extra words a command is matched by, beyond its label. */
export function commandKeywords(command: Command): string {
  const { keywords } = command;
  return Array.isArray(keywords) ? keywords.join(" ") : (keywords ?? "");
}

/**
 * Exposes the app's menu bar as palette commands, read afresh each time
 * the palette opens. Pass the functions that build each menu, e.g.
 * `registerShellCommands({ File: fileEntries, Edit: editEntries, … })`.
 * Returns a function that removes them.
 */
export function registerShellCommands(menus: Record<string, () => MenuEntry[]>): () => void {
  return addCommandSource(() => Object.entries(menus).map(([group, build]) => ({ group, entries: build() })));
}

/* ---------- ranking (the palette's order) ---------- */

export interface RankedCommand {
  command: Command;
  /** "Category: Title", as shown. */
  label: string;
  /** Matched character indexes in `label`. */
  positions: number[];
  recent: boolean;
  score: number;
}

/**
 * What the palette lists first when nothing is typed, after the recent
 * commands: the everyday ones, in this order.
 */
export const CORE_COMMANDS: readonly string[] = [
  "menu.file.new-note",
  "go.page",
  "menu.edit.find-in-notes",
  "menu.file.open-note",
  "menu.file.save",
  "go.heading",
  "settings",
  "menu.view.theme-light",
  "menu.view.theme-dark",
  "menu.view.theme-system",
  "shortcuts",
  "docs.open",
];

/**
 * How well a query fits a command, best first. A command that fits
 * none of these is not listed: letters scattered through a label
 * ("theme" in "Hide the title in print") are noise.
 */
const TIER = {
  /** The query as typed, starting a word of the label: "theme" in "Theme › Light". */
  wordStart: 5,
  /** Every typed word starts a word of the label, in any order: "new tem" in "New note from a template". */
  words: 4,
  /** The query as typed, inside a word: "plate" in "template". */
  inside: 3,
  /** The query's letters start the label's words, as initials: "cp" for "Command palette". */
  initials: 2,
  /** Every typed word starts a word of the keywords or hint. */
  keywords: 1,
} as const;

/** Whether `index` starts a word of `text`. */
function atWordStart(text: string, index: number): boolean {
  return index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1]!);
}

/** Every place `needle` starts a word in `hay` (both lower case). */
function wordStarts(hay: string, needle: string): number[] {
  const out: number[] = [];
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) if (atWordStart(hay, at)) out.push(at);
  return out;
}

const span = (from: number, length: number) => Array.from({ length }, (_, i) => from + i);

/** The tier a query reaches in a label and its keywords, with the letters to highlight; null when it does not fit. */
export function matchTier(query: string, label: string, keywords = ""): { tier: number; positions: number[] } | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return { tier: 0, positions: [] };
  const lower = label.toLowerCase();
  const whole = wordStarts(lower, q)[0];
  if (whole !== undefined) return { tier: TIER.wordStart, positions: span(whole, q.length) };
  const words = q.split(" ");
  if (words.length > 1) {
    const hits = words.map((word) => wordStarts(lower, word)[0]);
    if (hits.every((at) => at !== undefined)) {
      return { tier: TIER.words, positions: hits.flatMap((at, i) => span(at!, words[i]!.length)).sort((a, b) => a - b) };
    }
  }
  const inside = lower.indexOf(q);
  if (inside !== -1 && q.length >= 3) return { tier: TIER.inside, positions: span(inside, q.length) };
  const fuzzy = fuzzyMatch(q, label);
  if (fuzzy && fuzzy.positions.length && runsStartWords(label, fuzzy.positions)) return { tier: TIER.initials, positions: fuzzy.positions };
  // The best fuzzy alignment can miss initials that are there ("nnt" takes the t of "note", not of "template").
  const initials = q.includes(" ") ? null : initialsIn(q, label);
  if (initials) return { tier: TIER.initials, positions: initials };
  const extra = keywords.toLowerCase();
  if (extra && words.every((word) => wordStarts(extra, word).length > 0)) return { tier: TIER.keywords, positions: [] };
  return null;
}

/**
 * The first way the letters of `query` read as initials in `text` (each
 * run starts a word or a camelCase hump and is at most two letters
 * long, as `runsStartWords` wants), or null. A short search with
 * backtracking: queries are a few letters, labels a few words.
 */
export function initialsIn(query: string, text: string): number[] | null {
  if (!query || query.length > 12) return null;
  const lower = text.toLowerCase();
  const out: number[] = [];
  const from = (qi: number, start: number, run: number): boolean => {
    if (qi === query.length) return true;
    const ch = query[qi];
    // The run goes on with the next letter of the same word…
    if (run === 1 && lower[start] === ch) {
      out.push(start);
      if (from(qi + 1, start + 1, 2)) return true;
      out.pop();
    }
    // … or a new one starts a later word.
    for (let at = start; at < lower.length; at++) {
      if (lower[at] !== ch || boundaryBonus(text, at) <= 0) continue;
      out.push(at);
      if (from(qi + 1, at + 1, 1)) return true;
      out.pop();
    }
    return false;
  };
  return from(0, 0, 0) ? out : null;
}

/**
 * Whether the matched letters read as initials: every run of them begins
 * a word (or a camelCase hump) and is at most two letters long ("cp" in
 * "Command palette", "nnt" in "New note from a template"). Longer runs
 * split across words ("the" + "me" for "theme" in "The menu") are noise.
 */
function runsStartWords(text: string, positions: readonly number[]): boolean {
  let run = 0;
  return positions.every((at, i) => {
    run = i > 0 && positions[i - 1] === at - 1 ? run + 1 : 1;
    return run <= 2 && (run > 1 || boundaryBonus(text, at) > 0);
  });
}

export interface RankOptions {
  /**
   * The command palette's rules: only labels the query fits well
   * (`matchTier`), and the core commands first when nothing is typed.
   * Off, as for the quick picks over pages and files, any fuzzy match
   * counts, best first.
   */
  strict?: boolean;
}

/**
 * The rows for a query, best first. With nothing typed: the recent
 * commands, then (strict) the core ones (`CORE_COMMANDS`), then the rest
 * by name. With a query, strict: by how well it fits (`matchTier`), then
 * the fuzzy score, recent commands lifted within their tier; loose: by
 * the fuzzy score over the label and keywords.
 */
export function rankCommands(commands: Command[], query: string, recent: string[], options: RankOptions = {}): RankedCommand[] {
  const recentAt = new Map(recent.map((id, index) => [id, index]));
  const text = query.trim();
  if (!text) {
    const coreAt = new Map(options.strict ? CORE_COMMANDS.map((id, index) => [id, index]) : []);
    const rows = commands.map((command) => ({
      command,
      label: commandLabel(command),
      positions: [],
      recent: recentAt.has(command.id),
      score: 0,
    }));
    return rows.sort((a, b) => {
      const ra = recentAt.get(a.command.id) ?? Infinity;
      const rb = recentAt.get(b.command.id) ?? Infinity;
      if (ra !== rb) return ra - rb;
      const ca = coreAt.get(a.command.id) ?? Infinity;
      const cb = coreAt.get(b.command.id) ?? Infinity;
      if (ca !== cb) return ca - cb;
      return a.label.localeCompare(b.label);
    });
  }
  if (!options.strict) return rankLoose(commands, text, recentAt);
  const rows: RankedCommand[] = [];
  for (const command of commands) {
    const label = commandLabel(command);
    const fit = matchTier(text, label, [commandKeywords(command), command.hint ?? ""].join(" "));
    if (!fit) continue;
    // Within a tier: the fuzzy score (early, tight, short wins), then recency.
    const fine = fuzzyMatch(text, label)?.score ?? 0;
    const index = recentAt.get(command.id);
    const lift = index !== undefined ? Math.max(2, 12 - index * 0.5) : 0;
    rows.push({ command, label, positions: fit.positions, recent: index !== undefined, score: fit.tier * 1000 + Math.min(fine, 900) + lift });
  }
  return rows.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}

/** Any fuzzy match of the label (or, a little behind, the keywords), best first. */
function rankLoose(commands: Command[], text: string, recentAt: Map<string, number>): RankedCommand[] {
  const rows: RankedCommand[] = [];
  for (const command of commands) {
    const label = commandLabel(command);
    let found = fuzzyMatch(text, label);
    let positions = found?.positions ?? [];
    let score = found?.score ?? -Infinity;
    const keywords = commandKeywords(command);
    if (keywords) {
      // Matching on the keywords too, a little behind a label match.
      const wide = fuzzyMatch(text, `${label} ${keywords}`);
      if (wide && wide.score - 12 > score) {
        found = wide;
        score = wide.score - 12;
        positions = wide.positions.filter((at) => at < label.length);
      }
    }
    if (!found) continue;
    const index = recentAt.get(command.id);
    if (index !== undefined) score += Math.max(2, 12 - index * 0.5);
    rows.push({ command, label, positions, recent: index !== undefined, score });
  }
  return rows.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
}
