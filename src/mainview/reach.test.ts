/** What a key acts on (reach.ts), with each thing that can cover the page. */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { boot } from "../../test/app";
import { registerMode } from "./modes";
import { keysReach } from "./reach";
import { state } from "./state";

beforeAll(boot);

const undo: (() => void)[] = [];
afterEach(() => {
  for (const back of undo.splice(0)) back();
});

function put(html: string, where: Element = document.body): void {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const el = holder.firstElementChild!;
  where.append(el);
  undo.push(() => el.remove());
}
function body(name: string): void {
  document.body.classList.add(name);
  undo.push(() => document.body.classList.remove(name));
}

const studio = () => {
  state.dia.blockId = "x";
  undo.push(() => (state.dia.blockId = null));
};
const mode = () => {
  undo.push(registerMode({ id: "test.mode", title: "", mount() {}, isOpen: () => true, paint() {}, close() {} }));
};

const COVERS: [string, () => void, "note" | "nothing"][] = [
  ["a dialog", () => put('<div class="backdrop"></div>', document.getElementById("modal-root")!), "nothing"],
  ["the graph", () => put('<div class="graph"></div>'), "nothing"],
  ["Settings", () => body("settings-open"), "nothing"],
  ["the docs", () => body("docs-open"), "nothing"],
  ["a plugin's view", () => body("view-open"), "nothing"],
  ["the studio", studio, "note"],
  ["the planner", mode, "note"],
  ["a drawing opened from its block", () => put('<div class="canvas-overlay"></div>'), "note"],
];

test("nothing over it: the page", () => {
  expect(keysReach()).toBe("page");
});

for (const [name, open, reach] of COVERS) {
  test(`${name}: ${reach}`, () => {
    open();
    expect(keysReach()).toBe(reach);
  });
}

test("a dialog over the studio: nothing", () => {
  studio();
  put('<div class="backdrop"></div>', document.getElementById("modal-root")!);
  expect(keysReach()).toBe("nothing");
});

test("the graph docked to one side: the page beside it", () => {
  put('<div class="graph graph--docked"></div>');
  expect(keysReach()).toBe("page");
});

test("a graph block on the page is not the graph view", () => {
  put('<div><div class="graph"></div></div>');
  expect(keysReach()).toBe("page");
});
