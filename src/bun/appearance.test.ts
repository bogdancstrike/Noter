/**
 * The desktop's light or dark mode (bun/appearance.ts). gsettings never
 * really runs: Bun.spawnSync / Bun.spawn are stubbed per test and put back.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { schemeFrom, systemScheme, watchSystemScheme } from "./appearance";

type Answers = Record<string, string | null | Error>;

const realSpawnSync = Bun.spawnSync;
const realSpawn = Bun.spawn;
const realPlatform = process.platform;
const realGtk = process.env.GTK_THEME;
const KDE = join(homedir(), ".config", "kdeglobals");

/** gsettings answers by key: text, null (fails), or an Error (not installed). */
function gsettings(answers: Answers): string[][] {
  const asked: string[][] = [];
  (Bun as { spawnSync: unknown }).spawnSync = (command: string[]) => {
    asked.push(command);
    const answer = answers[command[command.length - 1]!] ?? null;
    if (answer instanceof Error) throw answer;
    return { success: answer !== null, stdout: Buffer.from(answer ?? "") };
  };
  return asked;
}

function platform(value: string): void {
  Object.defineProperty(process, "platform", { value, configurable: true });
}

afterEach(() => {
  (Bun as { spawnSync: unknown }).spawnSync = realSpawnSync;
  (Bun as { spawn: unknown }).spawn = realSpawn;
  platform(realPlatform);
  if (realGtk === undefined) delete process.env.GTK_THEME;
  else process.env.GTK_THEME = realGtk;
  rmSync(KDE, { force: true });
});

describe("reading a scheme out of what a source said", () => {
  test("dark, light, default and nothing useful", () => {
    expect(schemeFrom("'prefer-dark'")).toBe("dark");
    expect(schemeFrom('"Adwaita-dark"')).toBe("dark");
    expect(schemeFrom("'prefer-light'")).toBe("light");
    expect(schemeFrom("'default'")).toBe("light");
    expect(schemeFrom("")).toBeNull();
    expect(schemeFrom("'Adwaita'")).toBeNull();
  });
});

describe("the desktop's scheme", () => {
  test("off Linux the view's own media query decides", () => {
    platform("darwin");
    const asked = gsettings({});
    expect(systemScheme()).toBe("light");
    expect(asked).toEqual([]);
  });

  test("GNOME's color-scheme says dark", () => {
    platform("linux");
    const asked = gsettings({ "color-scheme": "'prefer-dark'" });
    expect(systemScheme()).toBe("dark");
    expect(asked).toEqual([["gsettings", "get", "org.gnome.desktop.interface", "color-scheme"]]);
  });

  test("an older desktop names a dark GTK theme", () => {
    platform("linux");
    gsettings({ "color-scheme": "'default'", "gtk-theme": "'Yaru-dark'" });
    expect(systemScheme()).toBe("dark");
  });

  test("color-scheme 'default' with a light theme is light", () => {
    platform("linux");
    gsettings({ "color-scheme": "'default'", "gtk-theme": "'Adwaita'" });
    expect(systemScheme()).toBe("light");
  });

  test("without gsettings, KDE's colour scheme decides", () => {
    platform("linux");
    gsettings({ "color-scheme": new Error("ENOENT"), "gtk-theme": new Error("ENOENT") });
    mkdirSync(join(homedir(), ".config"), { recursive: true });
    writeFileSync(KDE, "[General]\nColorScheme=BreezeDark\n");
    expect(systemScheme()).toBe("dark");
    writeFileSync(KDE, "[General]\nColorScheme=BreezeLight\n");
    expect(systemScheme()).toBe("light");
  });

  test("a KDE file without a scheme, or none at all, falls back to GTK_THEME", () => {
    platform("linux");
    gsettings({});
    mkdirSync(join(homedir(), ".config"), { recursive: true });
    writeFileSync(KDE, "[General]\nName=x\n");
    process.env.GTK_THEME = "Adwaita:dark";
    expect(systemScheme()).toBe("dark");
    rmSync(KDE);
    process.env.GTK_THEME = "Adwaita";
    expect(systemScheme()).toBe("light");
    delete process.env.GTK_THEME;
    expect(systemScheme()).toBe("light");
  });
});

describe("following the desktop while the app runs", () => {
  test("off Linux nothing is watched", () => {
    platform("win32");
    let spawned = false;
    (Bun as { spawn: unknown }).spawn = () => {
      spawned = true;
    };
    watchSystemScheme(() => {});
    expect(spawned).toBe(false);
  });

  test("gsettings monitor's lines about the scheme trigger a check; a change is reported once", async () => {
    platform("linux");
    const answers: Answers = { "color-scheme": "'default'", "gtk-theme": "'Adwaita'" };
    gsettings(answers);
    let push!: (text: string) => void;
    let end!: () => void;
    const stdout = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (text) => controller.enqueue(new TextEncoder().encode(text));
        end = () => controller.close();
      },
    });
    let unref = false;
    let command: string[] = [];
    (Bun as { spawn: unknown }).spawn = (cmd: string[]) => {
      command = cmd;
      return { stdout, unref: () => void (unref = true) };
    };
    const seen: string[] = [];
    watchSystemScheme((scheme) => seen.push(scheme));
    expect(command).toEqual(["gsettings", "monitor", "org.gnome.desktop.interface"]);
    expect(unref).toBe(true);

    push("font-name: 'Cantarell 11'\n");
    await Bun.sleep(5);
    answers["color-scheme"] = "'prefer-dark'";
    push("color-scheme: 'prefer-dark'\n");
    await Bun.sleep(5);
    push("gtk-theme: 'Adwaita'\n"); // still dark: not reported again
    await Bun.sleep(5);
    answers["color-scheme"] = "'default'";
    push("color-scheme: 'default'\n");
    await Bun.sleep(5);
    end();
    await Bun.sleep(5);
    expect(seen).toEqual(["dark", "light"]);
  });

  test("without gsettings monitor it looks again every half minute", () => {
    platform("linux");
    const answers: Answers = { "color-scheme": "'prefer-light'" };
    gsettings(answers);
    (Bun as { spawn: unknown }).spawn = () => {
      throw new Error("ENOENT");
    };
    const realSetInterval = globalThis.setInterval;
    let tick: (() => void) | null = null;
    let every = 0;
    globalThis.setInterval = ((fn: () => void, ms: number) => {
      tick = fn;
      every = ms;
      return { unref: () => {} };
    }) as never;
    try {
      const seen: string[] = [];
      watchSystemScheme((scheme) => seen.push(scheme));
      expect(every).toBe(30_000);
      tick!();
      expect(seen).toEqual([]);
      answers["color-scheme"] = "'prefer-dark'";
      tick!();
      expect(seen).toEqual(["dark"]);
    } finally {
      globalThis.setInterval = realSetInterval;
    }
  });
});
