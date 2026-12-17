/**
 * The canvas view when the editor's first scene arrives before React has
 * drawn the page: the scene is queued and the page starts from it. Also
 * a library in local storage that is not a list, or not JSON.
 */
import { beforeAll, expect, test } from "bun:test";
import { fake, installExcalidraw, posted, recordPosts, send, until } from "../../test/helpers/canvasview";
import { CANVAS_TAG } from "../shared/canvas";

beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.setItem("noter.canvas.library", "{not json");
  recordPosts();
  installExcalidraw();
  fake.autoApi = true;
  await import("./index");
  // Before React has had a turn: the scene and a theme change wait for it.
  send({
    tag: CANVAS_TAG,
    type: "load",
    key: "q1",
    scene: { elements: [{ id: "a", type: "rectangle" }], appState: { viewBackgroundColor: "#fff", scrollX: 1 }, files: {} },
    theme: "light",
    name: "Queued",
    closable: true,
  });
  send({ tag: CANVAS_TAG, type: "theme", theme: "dark" });
});

test("a scene sent before React draws becomes the first scene, with the latest theme", async () => {
  await until(() => fake.props);
  expect(posted[0]).toEqual({ type: "ready" });
  expect(fake.props!.name).toBe("Queued");
  expect(fake.props!.theme).toBe("dark");
  expect(fake.props!.initialData.elements).toEqual([{ id: "a", type: "rectangle" }]);
  // A saved scroll position is kept, not replaced by scrolling to the content.
  expect(fake.props!.initialData.scrollToContent).toBe(false);
  // The library could not be read: it starts empty.
  expect(fake.props!.initialData.libraryItems).toEqual([]);
  expect(document.querySelector(".menu-item")?.textContent).toBe("Back to the note");
  await until(() => document.documentElement.dataset.theme === "dark");
  // The API came with the first draw and no scene was waiting for it.
  expect(fake.api.calls).toEqual([]);
});

test("a library that is JSON but not a list reads as empty", async () => {
  localStorage.setItem("noter.canvas.library", '{"a":1}');
  // A later load with the API present replaces the scene in place.
  send({
    tag: CANVAS_TAG,
    type: "load",
    key: "q2",
    scene: { elements: [], appState: {}, files: {} },
    theme: "dark",
    name: "Queued",
    closable: true,
  });
  await until(() => fake.api.calls.length === 2);
  expect(fake.api.calls.map((call) => call.method)).toEqual(["updateScene", "history.clear"]);
  // initialData is rebuilt on each render; the non-list library is read as [].
  expect(fake.props!.initialData.libraryItems).toEqual([]);
});
