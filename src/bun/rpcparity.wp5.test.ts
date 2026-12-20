/**
 * RPC parity, work package 5 (the shell): the window's controls and
 * edges, the zoom, the unsaved-changes question, the desktop's opener,
 * the clipboard and the explorer's live refresh — each request sent to
 * the TypeScript handler (bun/index.ts, bun/clipboard.ts,
 * bun/vaultwatch.ts) and to the Rust one (native/src/rpc/shell.rs,
 * watch.rs), with the same answers, window calls and files expected.
 * The watcher's messages (`vaultChanged`) are compared by count after
 * real file changes in both homes: rapid churn, a deleted folder, a
 * folder with a dot in its name, the app's own settings files.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Utils, windowCalls, windowState } from "../../test/fakes/electrobun-bun";
import { parity, rpcNative, type Parity } from "../../test/helpers/rpcparity";

const available = rpcNative() !== null;
const run = available ? test : test.skip;

/** The requests this package ports (the coverage check below). */
const COVERS = ["confirmDiscard", "reveal", "openUrl", "windowControl", "windowResizeStart", "windowSetFrame", "setPageZoom", "clipboardText", "watchVault"];
const WP5 = COVERS;

function seed(home: string): void {
  const vault = join(home, "Noter");
  for (const dir of ["Projects", "v1.2", "Old.notes", "Gone"]) mkdirSync(join(vault, dir), { recursive: true });
  mkdirSync(join(home, "elsewhere"), { recursive: true });
  writeFileSync(join(vault, "Welcome.md"), "# Welcome");
}

let p: Parity;
if (available) p = await parity(seed);

/** The desktop's opener, as the TypeScript side runs it (Bun.spawn xdg-open), recorded as the Rust host records it — never run. */
async function withOpener<T>(work: () => Promise<T>, fails = false): Promise<T> {
  const spawn = Bun.spawn;
  (Bun as { spawn: unknown }).spawn = (command: string[]) => {
    if (fails) throw new Error("no opener");
    windowCalls.push({ method: "openExternal", args: [command[command.length - 1]] });
    return {};
  };
  try {
    return await work();
  } finally {
    (Bun as { spawn: unknown }).spawn = spawn;
  }
}

/** `vaultChanged` messages each side sent since the last call. */
function changes(): { ts: number; rust: number } {
  let tsCount = 0;
  for (const message of p.ts.sent.splice(0)) if (message.name === "vaultChanged") tsCount++;
  const calls = JSON.parse(p.rust.takeHostCalls()) as { method: string; args: { name?: string } }[];
  const rust = calls.filter((call) => call.method === "send" && call.args.name === "vaultChanged").length;
  return { ts: tsCount, rust };
}

/** Does the same to both homes, waits for the watchers' batch to be told, and expects each side told `want` times. */
async function onDisk(work: (home: string) => void, want: number, wait = 700): Promise<void> {
  changes();
  work(p.tsHome);
  work(p.rustHome);
  await Bun.sleep(wait);
  expect(changes()).toEqual({ ts: want, rust: want });
}

describe("RPC parity: the unsaved-changes question", () => {
  run("Save, Discard or Cancel, with the note named", async () => {
    await p.check("confirmDiscard", { action: "closing" }, { message: [0] });
    await p.check("confirmDiscard", { action: "closing", detail: "~/Noter/plan.noter.html" }, { message: [1] });
    await p.check("confirmDiscard", { action: "quitting", detail: "" }, { message: [2] });
    await p.check("confirmDiscard", { action: "opening another note" }, { message: [5] });
  });
});

describe("RPC parity: the desktop's opener", () => {
  run("a folder or file shown in the file manager", async () => {
    await withOpener(() => p.check("reveal", { path: "~/Noter/Projects" }));
    await withOpener(() => p.check("reveal", { path: "~/Noter/Welcome.md" }));
  });

  run("only web and mail addresses are opened", async () => {
    await withOpener(async () => {
      await p.check("openUrl", { url: "https://example.com/a?b=c" });
      await p.check("openUrl", { url: "  mailto:ada@example.com " });
      for (const url of ["file:///etc/passwd", "~/Noter/Welcome.md", "javascript:alert(1)", "https://a b", "https://", "", "ftp://x"]) await p.check("openUrl", { url });
    });
  });
});

describe("RPC parity: the window", () => {
  run("minimise, maximise and restore, then close (which ends the app)", async () => {
    windowState.maximized = false;
    await p.check("windowControl", { action: "minimize" });
    await p.check("windowControl", { action: "toggleMaximize" });
    await p.check("windowResizeStart");
    await p.check("windowSetFrame", { x: 0, y: 0, width: 900, height: 700 });
    await p.check("windowControl", { action: "minimize" });
    await p.check("windowControl", { action: "toggleMaximize" });
    const exit = process.exit;
    const codes: (number | undefined)[] = [];
    process.exit = ((code?: number) => void codes.push(code)) as typeof process.exit;
    try {
      await p.check("windowControl", { action: "close" });
      await p.check("windowControl", { action: "something else" });
      await Bun.sleep(120);
    } finally {
      process.exit = exit;
    }
    expect(codes).toEqual([0, 0]);
  });

  run("resizing from an edge: rounded, never smaller than the minimum", async () => {
    windowState.maximized = false;
    await p.check("windowResizeStart");
    await p.check("windowSetFrame", { x: 10.4, y: 20.6, width: 50, height: 60 });
    await p.check("windowResizeStart");
    await p.check("windowSetFrame", { x: -5.5, y: 2.5, width: 1333.5, height: 777.49 });
    await p.check("windowResizeStart");
  });

  run("the interface zoom is kept between 70% and 160%", async () => {
    await p.check("setPageZoom", { zoom: 3 });
    await p.check("setPageZoom", { zoom: 0.1 });
    await p.check("setPageZoom", { zoom: 1.25 });
  });
});

describe("RPC parity: the clipboard", () => {
  run("its text, \"\" when it holds none, null when it cannot be read", async () => {
    for (const text of ["hello\nworld", "ünï 🙂", ""]) {
      Utils.clipboardWriteText(text);
      p.rust.setClipboard(text);
      await p.check("clipboardText");
    }
    const read = Utils.clipboardReadText;
    Utils.clipboardReadText = () => {
      throw new Error("no display");
    };
    p.rust.setClipboard(null);
    try {
      await p.check("clipboardText");
    } finally {
      Utils.clipboardReadText = read;
    }
  });
});

describe("RPC parity: the explorer's live refresh", () => {
  run("the folders shown inside the vault are watched, at most once each", async () => {
    await p.check("watchVault", { folders: [] });
    await p.check("watchVault", { folders: ["~/Noter", "~/Noter/Projects", "~/Noter/Projects", "~/elsewhere", "~/Noter/missing", "", "~/Noter/../Noter/v1.2"] });
    await p.check("watchVault", { folders: ["~/Noter", "~/Noter/Old.notes", "~/Noter/Gone"] });
  });

  run("a note added, renamed or removed is told once per burst; settings files are not", async () => {
    await onDisk((home) => {
      for (let i = 0; i < 30; i++) writeFileSync(join(home, "Noter", `n${i}.md`), "# x");
      for (let i = 0; i < 30; i += 2) rmSync(join(home, "Noter", `n${i}.md`));
    }, 1);
    await onDisk((home) => {
      writeFileSync(join(home, "Noter", "preferences.json"), "{}");
      writeFileSync(join(home, "Noter", "session.json"), "{}");
      writeFileSync(join(home, "Noter", ".hidden.md"), "x");
      writeFileSync(join(home, "Noter", "draft.md.swp"), "x");
    }, 0, 500);
  });

  run("folders that go are told, a dot in the name or not, and their watches let go", async () => {
    await onDisk((home) => rmSync(join(home, "Noter", "v1.2"), { recursive: true }), 1);
    await onDisk((home) => rmSync(join(home, "Noter", "Gone"), { recursive: true }), 1);
    await onDisk((home) => rmSync(join(home, "Noter", "Old.notes"), { recursive: true }), 1);
    await p.check("watchVault", { folders: ["~/Noter", "~/Noter/Old.notes", "~/Noter/Gone"] });
  });

  run("the window to the back: nothing watched, nothing told", async () => {
    await p.check("watchVault", { folders: [] });
    await onDisk((home) => writeFileSync(join(home, "Noter", "late.md"), "x"), 0, 400);
    await p.check("watchVault", { folders: ["~/Noter"] });
    await onDisk((home) => writeFileSync(join(home, "Noter", "later.md"), "x"), 1);
    // The quit hook stops the Rust side's watches (the TypeScript side's go with its process).
    p.rust.quit();
    changes();
    writeFileSync(join(p.rustHome, "Noter", "after-quit.md"), "x");
    await Bun.sleep(400);
    expect(changes().rust).toBe(0);
  });
});

describe("RPC parity: work package 5 coverage", () => {
  run("every request of the shell is ported and checked here", () => {
    const ported = rpcNative()!.rpcPorted();
    for (const name of WP5) expect(ported).toContain(name);
    expect(WP5.filter((name) => !p.checked.has(name))).toEqual([]);
  });
});
