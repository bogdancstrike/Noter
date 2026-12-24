import { afterEach, describe, expect, test } from "bun:test";
import { backend } from "../../test/fakes/backend";
import { hold } from "../../test/helpers/hold";
import { changeSettings, loadSettings, onSettingsChange, settings } from "./settings";

/*
 * The view's copy of the settings, against the real (Rust) back end over
 * the scratch home (and an override where the answer has to differ).
 */

afterEach(() => backend.reset());

describe("settings", () => {
  test("start from the fallback until the back end answers", () => {
    expect(settings().theme).toBe("system");
    expect(settings().uiZoom).toBe(1);
    expect(settings().defaultTemplate).toBe("blank");
  });

  test("loadSettings reads them from the back end and hands back the desktop's scheme", async () => {
    backend.on("settings", () => ({ settings: { ...settings(), authorName: "Ada" }, system: "dark" }));
    const heard: string[] = [];
    const stop = onSettingsChange((next, previous) => heard.push(`${previous.authorName}→${next.authorName}`));
    expect(await loadSettings()).toBe("dark");
    expect(settings().authorName).toBe("Ada");
    expect(heard).toEqual(["Me→Ada"]);
    stop();
  });

  test("changeSettings applies at once, saves through the back end, and takes its answer", async () => {
    const seen: number[] = [];
    const stop = onSettingsChange((next) => seen.push(next.uiZoom));
    const pending = changeSettings({ uiZoom: 1.2 });
    expect(settings().uiZoom).toBe(1.2); // optimistic
    const result = await pending;
    expect(result.uiZoom).toBe(1.2);
    expect(backend.callsTo("updateSettings")).toEqual([{ uiZoom: 1.2 }]);
    expect(seen[0]).toBe(1.2);
    expect(seen.every((zoom) => zoom === 1.2)).toBe(true);
    // The back end kept it: reading the settings again gives the same.
    await loadSettings();
    expect(settings().uiZoom).toBe(1.2);
    stop();
  });

  test("the back end's answer corrects the optimistic copy", async () => {
    backend.on("updateSettings", () => ({ settings: { ...settings(), uiZoom: 1.6 } }));
    const seen: number[] = [];
    const stop = onSettingsChange((next) => seen.push(next.uiZoom));
    await changeSettings({ uiZoom: 9 });
    expect(settings().uiZoom).toBe(1.6);
    expect(seen).toEqual([9, 1.6]);
    stop();
  });

  test("two changes in a row: neither is undone for a moment by the other's answer, and they reach the back end in order", async () => {
    await changeSettings({ drafts: true, theme: "system" });
    const held = hold("updateSettings");
    const seen: string[] = [];
    const stop = onSettingsChange((next) => seen.push(`${next.theme} ${next.drafts}`));
    const both = [changeSettings({ theme: "dark" }), changeSettings({ drafts: false })];
    held.release();
    await Promise.all(both);
    expect(seen).toEqual(["dark true", "dark false"]);
    expect(backend.callsTo("updateSettings").slice(-2)).toEqual([{ theme: "dark" }, { drafts: false }]);
    await loadSettings();
    expect(settings()).toMatchObject({ theme: "dark", drafts: false });
    stop();
    await changeSettings({ drafts: true, theme: "system" });
  });

  test("no change, no news; an unsubscribed listener hears nothing", async () => {
    let calls = 0;
    const stop = onSettingsChange(() => (calls += 1));
    await changeSettings({ uiZoom: settings().uiZoom });
    expect(calls).toBe(0);
    stop();
    await changeSettings({ pageWidth: "paper" });
    expect(calls).toBe(0);
    expect(settings().pageWidth).toBe("paper");
  });
});
