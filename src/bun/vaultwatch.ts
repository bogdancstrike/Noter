/**
 * The explorer's live refresh: the folders it shows, watched while the
 * window is in front, so a note added, removed or renamed in the vault
 * folder by another program shows up within about a second.
 *
 * The view says which folders it shows (the vault's root and the open
 * folders, `watchVault`) when the window comes to the front and when they
 * change, and an empty list when the window goes to the back. Each is
 * one non-recursive `fs.watch` (one inotify watch on Linux): no walk of
 * the tree, no watch per folder of a big vault (the view sends nothing
 * for a vault of more than a few thousand files, which the window's focus
 * refreshes instead), at most MAX_FOLDERS. Events are debounced and only
 * then is the view told (`vaultChanged`); it asks for the listing again
 * with its stamp, so nothing changed costs a few bytes. Watchers do not
 * keep the process alive and are closed on `close()` and at exit.
 *
 * Kept out of vault.ts and workspace.ts on purpose: it only says "look
 * again", it never reads the files.
 */
import { readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { join, resolve, sep } from "node:path";
import { isCanvasPath, isMarkdownPath } from "./vault";

/** No more folders than this are watched at once. */
export const MAX_FOLDERS = 200;
/** Changes are gathered this long before the view is told. */
export const DEBOUNCE_MS = 250;

/** Names that never change what the explorer lists: hidden files, editors' swap and backup files, partial writes. */
export function ignoredName(name: string | null | undefined): boolean {
  if (!name) return false;
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.startsWith(".") || base.endsWith("~") || /\.(swp|swx|tmp|part|crdownload)$/i.test(base) || /^#.*#$/.test(base);
}

/**
 * Whether a change to `name` in `folder` can change what the explorer
 * lists: a note (.noter.html / .noter.json), a Markdown file, a canvas,
 * or a folder (one that is there now, or a name with no extension that
 * went). The app's own settings and session files, kept in ~/Noter, are
 * none of these, so saving them never sets off a listing. `known` are the
 * folders seen in `folder`, so one named like a file ("v1.2") counts
 * when it goes too; without them, a name that went counts when it has no
 * extension.
 */
export function listable(folder: string, name: string | null | undefined, known?: ReadonlySet<string>): boolean {
  if (!name) return true; // the system did not say what changed: look again
  if (ignoredName(name)) return false;
  const lower = name.toLowerCase();
  if (lower.endsWith(".noter.html") || lower.endsWith(".noter.json") || isMarkdownPath(lower) || isCanvasPath(lower)) return true;
  try {
    return statSync(join(folder, name)).isDirectory();
  } catch {
    // Gone: a folder seen here, or one by its name (no extension).
    return !!known?.has(name) || !/\.[a-z0-9]{1,8}$/i.test(name);
  }
}

/** The folders in `folder` now, by name. */
function subfolders(folder: string): Set<string> {
  try {
    return new Set(readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name));
  } catch {
    return new Set();
  }
}

/** Whether `path` is a folder now. */
function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export class FolderWatch {
  private watchers = new Map<string, FSWatcher>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onChange: () => void,
    private readonly debounceMs = DEBOUNCE_MS,
  ) {}

  /**
   * Watches exactly `folders` (inside `root` when one is given; others are
   * ignored), closing the watchers of folders no longer in it. Returns
   * how many are watched.
   */
  set(folders: string[], root?: string): number {
    const base = root ? resolve(root) : null;
    const wanted = new Set<string>();
    for (const folder of folders) {
      if (typeof folder !== "string" || !folder) continue;
      const full = resolve(folder);
      if (base && full !== base && !full.startsWith(base.endsWith(sep) ? base : base + sep)) continue;
      wanted.add(full);
      if (wanted.size >= MAX_FOLDERS) break;
    }
    for (const [folder, watcher] of this.watchers) {
      if (wanted.has(folder)) continue;
      watcher.close();
      this.watchers.delete(folder);
    }
    for (const folder of wanted) {
      if (this.watchers.has(folder)) continue;
      try {
        // The folders in it, so one that goes is told apart from a file (whatever its name).
        const known = subfolders(folder);
        const watcher = watch(folder, { persistent: false }, (_event, name) => {
          const named = typeof name === "string" ? name : null;
          if (!isFolder(folder)) {
            // The folder itself went (Linux says so with its own name, and no error): let its watch go.
            watcher.close();
            if (this.watchers.get(folder) === watcher) this.watchers.delete(folder);
            this.changed();
            return;
          }
          if (listable(folder, named, known)) this.changed();
          if (named) {
            if (isFolder(join(folder, named))) known.add(named);
            else known.delete(named);
          }
        });
        // A folder deleted under its watcher: its parent's watcher reports that.
        watcher.on("error", () => {
          watcher.close();
          this.watchers.delete(folder);
        });
        this.watchers.set(folder, watcher);
      } catch {
        // Gone, or not readable: nothing to watch there.
      }
    }
    return this.watchers.size;
  }

  /** The folders watched now. */
  folders(): string[] {
    return [...this.watchers.keys()];
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }

  private changed(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.watchers.size) this.onChange();
    }, this.debounceMs);
    (this.timer as { unref?: () => void }).unref?.();
  }
}
