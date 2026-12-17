import { existsSync, mkdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT_DIR } from "./files";

/**
 * Files to open, handed over by the desktop.
 *
 * Double-clicking an .mpp (or a note) runs `scripts/noter-open`, which
 * writes the file's path to `~/Noter/open.queue` and starts Noter only if
 * it is not already running. Noter takes the queue when its window is
 * ready, and watches it afterwards, so a file opened from the file
 * manager lands in a new tab of the window already open, the way a
 * desktop app is expected to behave. Paths given on the command line are
 * taken too, for a launcher that does pass them through.
 */

export const QUEUE_PATH = join(ROOT_DIR, "open.queue");

function existingFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Everything waiting in the queue (emptied as it is read), and any files on the command line. */
export function takeOpenRequests(includeArgs = false): string[] {
  const paths: string[] = [];
  if (existsSync(QUEUE_PATH)) {
    try {
      paths.push(...readFileSync(QUEUE_PATH, "utf8").split("\n").map((line) => line.trim()).filter(Boolean));
      writeFileSync(QUEUE_PATH, "", "utf8");
    } catch {
      /* someone else has it this instant; the watcher will be back */
    }
  }
  if (includeArgs) paths.push(...fileArgs(process.argv));
  return [...new Set(paths.map((path) => resolve(path)))].filter(existingFile);
}

/** Calls `onFiles` whenever paths arrive in the queue while Noter runs. */
export function watchOpenRequests(onFiles: (paths: string[]) => void): void {
  try {
    mkdirSync(ROOT_DIR, { recursive: true });
    let timer: ReturnType<typeof setTimeout> | null = null;
    watch(ROOT_DIR, (_event, name) => {
      if (name !== "open.queue") return;
      if (timer) clearTimeout(timer);
      // The opener writes a line at a time; wait for it to finish.
      timer = setTimeout(() => {
        timer = null;
        const paths = takeOpenRequests();
        if (paths.length) onFiles(paths);
      }, 150);
    });
  } catch {
    /* without a watcher, files still open at the next start */
  }
}

/**
 * The files named on a command line. Bun's argv is `[bun, script, …args]`:
 * the script is the app's own `index.js`, never a note to open (reading
 * from index 1 once showed "index.js does not carry a Noter document" at
 * every start).
 */
export function fileArgs(argv: readonly string[]): string[] {
  return argv.slice(2).filter((arg) => !arg.startsWith("-") && /\.[a-z]{2,6}$/i.test(arg) && !/\.(?:js|mjs|cjs|ts)$/i.test(arg));
}
