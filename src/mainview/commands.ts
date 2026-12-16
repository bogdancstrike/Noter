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
 */
import type { MenuEntry } from "./dom";
import { fuzzyMatch } from "../shared/fuzzy";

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
  /** Shown on the right, e.g. "Ctrl ⇧ P". Display only: nothing binds it. */
  shortcut?: string;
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
  return [...[...registry.values()].filter(offered), ...commandsFromMenus(fromSources)];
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

/** The rows for a query: matches best first, recent commands lifted. */
export function rankCommands(commands: Command[], query: string, recent: string[]): RankedCommand[] {
  const recentAt = new Map(recent.map((id, index) => [id, index]));
  const text = query.trim();
  if (!text) {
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
      return a.label.localeCompare(b.label);
    });
  }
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

