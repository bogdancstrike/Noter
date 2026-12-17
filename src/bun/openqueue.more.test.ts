/**
 * The open queue (bun/openqueue.ts): files the desktop hands over through
 * ~/Noter/open.queue (the scratch home's), and the command line.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT_DIR } from "./files";
import { QUEUE_PATH, takeOpenRequests, watchOpenRequests } from "./openqueue";

const scratch = mkdtempSync(join(tmpdir(), "noter-queue-"));
const fileAt = (name: string) => {
  const path = join(scratch, name);
  writeFileSync(path, "x");
  return path;
};

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await Bun.sleep(15);
}

describe("taking the queue", () => {
  test("nothing queued: nothing to open", () => {
    expect(takeOpenRequests()).toEqual([]);
  });

  test("each existing file once, resolved, and the queue emptied", () => {
    const a = fileAt("a.noter.html");
    mkdirSync(ROOT_DIR, { recursive: true });
    writeFileSync(QUEUE_PATH, `${a}\n  ${a}  \n\n${join(scratch, "gone.mpp")}\n${scratch}\n`);
    expect(takeOpenRequests()).toEqual([a]);
    expect(readFileSync(QUEUE_PATH, "utf8")).toBe("");
  });

  test("files on the command line count too, when asked", () => {
    const b = fileAt("b.mpp");
    const argv = process.argv;
    process.argv = ["bun", "index.js", "--flag", b, "notes.ts"];
    try {
      expect(takeOpenRequests(true)).toEqual([b]);
      expect(takeOpenRequests(false)).toEqual([]);
    } finally {
      process.argv = argv;
    }
  });

  test("a queue that cannot be read this instant is left for the watcher", () => {
    rmSync(QUEUE_PATH, { force: true });
    mkdirSync(QUEUE_PATH);
    try {
      expect(takeOpenRequests()).toEqual([]);
    } finally {
      rmSync(QUEUE_PATH, { recursive: true, force: true });
    }
  });
});

describe("watching the queue", () => {
  test("lines written while the app runs arrive together, once written", async () => {
    const got: string[][] = [];
    watchOpenRequests((paths) => got.push(paths));
    const c = fileAt("c.noter.html");
    const d = fileAt("d.noter.html");
    writeFileSync(join(ROOT_DIR, "other.txt"), "not the queue");
    writeFileSync(QUEUE_PATH, `${c}\n`);
    writeFileSync(QUEUE_PATH, `${c}\n${d}\n`);
    await until(() => got.length > 0);
    expect(got).toEqual([[c, d]]);

    // A queue of files that are gone calls nobody.
    writeFileSync(QUEUE_PATH, `${join(scratch, "gone.noter.html")}\n`);
    await Bun.sleep(250);
    expect(got).toHaveLength(1);
  });

  test("without a Noter folder to watch, nothing breaks", () => {
    // ROOT_DIR is fixed; make it impossible to create by replacing it with a file.
    rmSync(ROOT_DIR, { recursive: true, force: true });
    writeFileSync(ROOT_DIR, "a file where the folder should be");
    try {
      expect(() => watchOpenRequests(() => {})).not.toThrow();
    } finally {
      rmSync(ROOT_DIR, { force: true });
    }
  });
});
