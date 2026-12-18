/**
 * The interface size (task 29) on a window that cannot zoom: Electrobun's
 * Linux webview ignores setPageZoom (found by the real-app test), so the
 * app says so and the setting goes back to 100% instead of claiming 110%.
 */
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { backend, boot, until } from "../../../test/app";
import { menuPath, resetShell, toastWith } from "../../../test/helpers/shell";
import { changeSettings, settings } from "../settings";

beforeAll(boot);
beforeEach(resetShell);

test("Bigger on a window without zoom: a toast explains, and the size is 100% again", async () => {
  await changeSettings({ uiZoom: 1 });
  backend.on("setPageZoom", ({ zoom }: { zoom: number }) => ({ ok: zoom === 1 }));
  menuPath("View", "Interface size", "Bigger");
  await toastWith("The interface size can't change here");
  await until(() => settings().uiZoom === 1);
  expect(backend.callsTo("setPageZoom").map((call: { zoom: number }) => call.zoom)).toEqual([1.1]);
  // Settings › Appearance's slider: the same, and the slider goes back.
});

test("a failed request reads as no zoom; where zoom works nothing is said", async () => {
  await changeSettings({ uiZoom: 1 });
  backend.on("setPageZoom", () => Promise.reject(new Error("gone")));
  menuPath("View", "Interface size", "Smaller");
  await toastWith("The interface size can't change here");
  await until(() => settings().uiZoom === 1);
  backend.on("setPageZoom", () => ({ ok: true }));
  menuPath("View", "Interface size", "Bigger");
  await until(() => settings().uiZoom === 1.1);
  await changeSettings({ uiZoom: 1 });
});

test("the Settings slider asks the window first, and goes back when it cannot zoom", async () => {
  await changeSettings({ uiZoom: 1 });
  backend.on("setPageZoom", ({ zoom }: { zoom: number }) => ({ ok: zoom === 1 }));
  const { openSettings, closeSettings } = await import("../settingsview");
  openSettings("Appearance");
  const slider = await until(() => document.querySelector<HTMLInputElement>('input[aria-label="Interface size"]'));
  slider.value = "120";
  slider.dispatchEvent(new Event("change", { bubbles: true }));
  await toastWith("The interface size can't change here");
  await until(() => slider.value === "100");
  expect(settings().uiZoom).toBe(1);
  closeSettings();
});

test("a size set some other way (a saved setting at start) goes back to 100% when the window cannot zoom", async () => {
  await changeSettings({ uiZoom: 1 });
  backend.on("setPageZoom", ({ zoom }: { zoom: number }) => ({ ok: zoom === 1 }));
  await changeSettings({ uiZoom: 1.3 });
  await toastWith("The interface size can't change here");
  await until(() => settings().uiZoom === 1);
});
