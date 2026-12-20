/**
 * Whether the desktop is in light or dark mode, for the "System" theme.
 *
 * The view asks its engine too (`prefers-color-scheme`), but WebKitGTK
 * built on GTK 3 does not hear the freedesktop "color-scheme" setting
 * that GNOME, and the settings portal, use today — so on Linux the Bun
 * process asks the desktop directly and tells the view, and keeps
 * listening so a switch in the desktop's settings reaches an open
 * window. The view treats either source saying "dark" as dark.
 *
 * Sources, first that answers:
 *   1. GNOME and friends: `gsettings` org.gnome.desktop.interface
 *      color-scheme ("prefer-dark"), then gtk-theme ("…-dark").
 *   2. KDE Plasma: ~/.config/kdeglobals, the colour scheme's name.
 *   3. GTK_THEME in the environment ("Adwaita:dark").
 * Elsewhere (macOS, Windows) the engine's own answer is right, so this
 * says "light" and lets the view's media query decide.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ColorScheme } from "../shared/types";

function run(command: string[]): string {
  try {
    const result = Bun.spawnSync(command, { stdout: "pipe", stderr: "ignore" });
    return result.success ? result.stdout.toString().trim() : "";
  } catch {
    return ""; // the program is not there
  }
}

/** Reads a scheme out of what a source said; null when it said nothing useful. */
export function schemeFrom(text: string): ColorScheme | null {
  const value = text.toLowerCase().replace(/['"]/g, "");
  if (!value) return null;
  if (value.includes("dark")) return "dark";
  if (value.includes("light") || value === "default") return "light";
  return null;
}

export function systemScheme(): ColorScheme {
  if (process.platform !== "linux") return "light";

  const colorScheme = schemeFrom(run(["gsettings", "get", "org.gnome.desktop.interface", "color-scheme"]));
  if (colorScheme === "dark") return "dark";
  // "default" says light on GNOME 42+, but older desktops only name a theme.
  const gtkTheme = run(["gsettings", "get", "org.gnome.desktop.interface", "gtk-theme"]);
  if (/dark/i.test(gtkTheme)) return "dark";
  if (colorScheme) return colorScheme;

  try {
    const kde = readFileSync(join(homedir(), ".config", "kdeglobals"), "utf8");
    const name = /^ColorScheme=(.*)$/m.exec(kde)?.[1] ?? "";
    if (name) return /dark/i.test(name) ? "dark" : "light";
  } catch {
    /* not KDE */
  }

  return /:dark|dark/i.test(process.env.GTK_THEME ?? "") ? "dark" : "light";
}

/**
 * Calls back whenever the desktop's scheme changes, for as long as the
 * app runs. Uses `gsettings monitor` where there is one; otherwise looks
 * again every half minute, which is cheap and good enough.
 */
export function watchSystemScheme(onChange: (scheme: ColorScheme) => void): void {
  if (process.platform !== "linux") return;
  let last = systemScheme();
  const check = () => {
    const now = systemScheme();
    if (now !== last) {
      last = now;
      onChange(now);
    }
  };

  try {
    const monitor = Bun.spawn(["gsettings", "monitor", "org.gnome.desktop.interface"], {
      stdout: "pipe",
      stderr: "ignore",
    });
    void (async () => {
      const decoder = new TextDecoder();
      const reader = monitor.stdout.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (/color-scheme|gtk-theme/.test(decoder.decode(value))) check();
      }
    })();
    monitor.unref();
    // Stopped with the app: left alone, the child outlives it until the next theme change.
    process.on("exit", () => {
      try {
        monitor.kill();
      } catch {
        // already gone
      }
    });
  } catch {
    setInterval(check, 30_000).unref?.();
  }
}
