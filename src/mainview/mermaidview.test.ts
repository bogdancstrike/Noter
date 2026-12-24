/**
 * Diagrams drawn under a code block (mermaidview.ts). Mermaid itself is
 * several MB and needs a real layout engine, so a small stand-in is put
 * where the app looks for it (`globalThis.mermaid`); PlantUML's RPC is
 * answered by the test (it would run Java). The script-tag loader is
 * checked with the tag caught before happy-dom could fetch it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { $, backend, boot, click, settle, until } from "../../test/app";
import { callsTo } from "../../test/helpers/work";
import { code, newPage, paragraph } from "../shared/document";
import type { CodeBlock } from "../shared/types";
import { mermaidView } from "./mermaidview";
import { currentPage, edit, pages, undo } from "./state";

/* ---- a Mermaid stand-in ---- */

const calls: { initialize: Record<string, unknown>[]; render: string[] } = { initialize: [], render: [] };
let theme = "default";
let parseError: string | null = null;
let gate: Promise<void> | null = null;

const fakeMermaid = {
  initialize: (config: Record<string, unknown>) => {
    calls.initialize.push(config);
    theme = String(config.theme);
  },
  parse: async (source: string) => {
    if (gate) await gate;
    if (parseError) throw new Error(parseError);
    return source;
  },
  render: async (id: string, source: string) => {
    calls.render.push(source);
    return { svg: `<svg id="${id}" data-theme="${theme}"><text>${source.split("\n")[0]}</text></svg>` };
  },
};

const global = globalThis as { mermaid?: unknown };

beforeAll(async () => {
  await boot();
  backend.on("renderPlantUml", ({ source, dark }: { source: string; dark: boolean }) => {
    if (source.includes("pending")) return { pending: true, message: "Downloading PlantUML…" };
    if (source.includes("broken")) return { svg: "", message: "Syntax error on line 2" };
    if (source.includes("silent")) return {};
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>${dark ? "dark" : "light"}</text></svg>` };
  });
});
afterAll(() => {
  delete global.mermaid;
  delete document.documentElement.dataset.theme;
});
beforeEach(() => {
  global.mermaid = fakeMermaid;
  calls.initialize.length = 0;
  calls.render.length = 0;
  parseError = null;
  gate = null;
  delete document.documentElement.dataset.theme;
});

const hosts: HTMLElement[] = [];
afterEach(async () => {
  // Off the sheet: their redraws forget them.
  for (const host of hosts.splice(0)) host.remove();
  delete document.documentElement.dataset.theme;
  await settle(2);
});

/**
 * Timers that keep their order but do not wait: the debounce, the
 * PlantUML retry and the not-yet-shown retries run at once. The delays
 * asked for are kept in `delays`.
 */
function quickTimers(): { delays: number[]; restore: () => void } {
  const real = globalThis.setTimeout;
  const delays: number[] = [];
  globalThis.setTimeout = ((fn: () => void, ms = 0, ...args: unknown[]) => {
    delays.push(ms);
    return real(fn, Math.min(ms, 1), ...args);
  }) as typeof setTimeout;
  return { delays, restore: () => (globalThis.setTimeout = real) };
}

/** A code block on its own page, its diagram parts mounted on the sheet the way the editor does. */
function mounted(language: string, text: string) {
  const block = code(text, language);
  const source = document.createElement("div");
  const parts = mermaidView(block, source);
  const host = document.createElement("div");
  host.append(parts.toggle, source, parts.view);
  document.body.append(host);
  hosts.push(host);
  const out = parts.view.querySelector<HTMLElement>(".mmd__out")!;
  const error = parts.view.querySelector<HTMLElement>(".mmd__error")!;
  return { block, source, parts, host, out, error };
}

const drawn = (out: HTMLElement) => until(() => out.querySelector("svg, img, .mmd__empty"), 1000, "a drawing");

describe("Mermaid", () => {
  test("draws the diagram under the source, and caches it on the block", async () => {
    const { block, out, parts, error } = mounted("mermaid", "graph TD\nA-->B");
    expect(parts.view.hidden).toBe(false);
    expect(parts.toggle.hidden).toBe(false);
    expect(parts.toggle.textContent).toBe("Hide source");
    await drawn(out);
    expect(out.querySelector("svg text")!.textContent).toBe("graph TD");
    expect(out.getAttribute("aria-label")).toBe("Mermaid diagram");
    expect(error.hidden).toBe(true);
    expect(block.svg).toContain("<svg");
    expect(calls.initialize[0]).toMatchObject({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, theme: "default" });
    expect(parts.view.classList.contains("mmd--busy")).toBe(false);
  });

  test("in the dark theme it draws dark on screen and keeps a light copy; a theme change redraws", async () => {
    const { block, out } = mounted("mermaid", "graph LR\nX-->Y");
    await drawn(out);
    expect(out.querySelector("svg")!.getAttribute("data-theme")).toBe("default");
    document.documentElement.dataset.theme = "dark";
    await until(() => out.querySelector("svg")?.getAttribute("data-theme") === "dark", 1000, "the dark drawing");
    expect(block.svg).toContain('data-theme="default"');
    // Back to light: the drawing kept from before, not drawn again.
    const before = calls.render.length;
    delete document.documentElement.dataset.theme;
    await until(() => out.querySelector("svg")?.getAttribute("data-theme") === "default", 1000, "the light drawing");
    expect(calls.render.length).toBe(before);
  });

  test("a syntax error is shown quietly; the last good drawing stays", async () => {
    const { block, out, error, parts } = mounted("mermaid", "graph TD\nA-->B");
    await drawn(out);
    parseError = "Parse error on line 2:\n\n...A-->\n----^\nExpecting 'NODE'\nmore\nlines";
    block.text = "graph TD\nA-->";
    const timers = quickTimers();
    try {
      parts.update();
      expect(timers.delays).toEqual([400]);
      await until(() => !error.hidden, 1000, "the error");
    } finally {
      timers.restore();
    }
    expect(error.textContent).toBe("Parse error on line 2:\n...A-->\n----^");
    expect(error.classList.contains("mmd__error--note")).toBe(false);
    expect(out.querySelector("svg")).not.toBeNull();
  });

  test("an error before any good drawing leaves the picture empty", async () => {
    parseError = "bad";
    const { out, error } = mounted("mermaid", "nonsense");
    await until(() => !error.hidden, 1000, "the error");
    expect(error.textContent).toBe("bad");
    expect(out.childElementCount).toBe(0);
  });

  test("an empty block shows a hint and drops the cached picture", async () => {
    const { block, out } = mounted("mermaid", "   ");
    block.svg = "<svg/>";
    await drawn(out);
    expect(out.querySelector(".mmd__empty")!.textContent).toContain("Write a Mermaid diagram above");
    expect(block.svg).toBeUndefined();
  });

  test("a drawing that went stale while it rendered is dropped, error or not", async () => {
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const { block, out, error } = mounted("mermaid", "graph TD\nOld");
    await until(() => calls.initialize.length, 1000, "the render to start");
    block.text = "graph TD\nNew";
    open();
    await settle(3);
    expect(out.querySelector("svg")).toBeNull();
    gate = new Promise((resolve) => (open = resolve));
    parseError = "late";
    const second = mounted("mermaid", "graph TD\nOlder");
    await until(() => calls.initialize.length > 1, 1000, "the second render");
    second.block.language = "python";
    open();
    await settle(3);
    expect(second.error.hidden).toBe(true);
    expect(error.hidden).toBe(true);
  });

  test("a view taken off the page before its turn is not drawn; one asking for the same meanwhile is, once", async () => {
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    mounted("mermaid", "graph TD\nTurn first");
    await until(() => calls.initialize.length === 1, 1000, "the first render");
    const gone = mounted("mermaid", "graph TD\nTurn gone");
    const left = mounted("mermaid", "graph TD\nTurn kept");
    const stays = mounted("mermaid", "graph TD\nTurn kept");
    await settle(3);
    gone.host.remove();
    left.host.remove();
    open();
    await drawn(stays.out);
    expect(calls.render).toEqual(["graph TD\nTurn first", "graph TD\nTurn kept"]);
    expect(gone.error.hidden).toBe(true);
  });

  test("a failed render does not stop the next one", async () => {
    const failing = {
      ...fakeMermaid,
      render: async () => {
        throw "plain failure";
      },
    };
    global.mermaid = failing;
    const first = mounted("mermaid", "graph TD\nA");
    await until(() => !first.error.hidden, 1000, "the error");
    expect(first.error.textContent).toBe("plain failure");
    global.mermaid = fakeMermaid;
    const second = mounted("mermaid", "graph TD\nB");
    await drawn(second.out);
  });
});

describe("the source toggle", () => {
  test("Hide source folds the source away (stored on the block); a double-click on the diagram brings it back", async () => {
    const { block, source, parts, out } = mounted("mermaid", "graph TD\nA");
    click(parts.toggle);
    expect(block.hideSource).toBe(true);
    expect(source.hidden).toBe(true);
    expect(parts.toggle.textContent).toBe("Show source");
    expect(parts.toggle.title).toBe("Show the Mermaid source");
    out.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(block.hideSource).toBeUndefined();
    expect(source.hidden).toBe(false);
    expect(parts.toggle.title).toBe("Show the diagram only");
    // Already shown: a second double-click changes nothing.
    out.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(block.hideSource).toBeUndefined();
    await drawn(out);
  });

  test("a block stored with its source hidden starts that way", () => {
    const block: CodeBlock = { ...code("graph TD", "mermaid"), hideSource: true };
    const source = document.createElement("div");
    const parts = mermaidView(block, source);
    expect(source.hidden).toBe(true);
    expect(parts.toggle.textContent).toBe("Show source");
  });
});

describe("other languages", () => {
  test("a block that is not a diagram shows none; switching to one and away again", async () => {
    const { block, parts, source, out } = mounted("python", "print(1)");
    expect(parts.view.hidden).toBe(true);
    expect(parts.toggle.hidden).toBe(true);
    block.language = "mermaid";
    block.text = "graph TD\nA";
    block.hideSource = true;
    parts.update();
    expect(source.hidden).toBe(true);
    await drawn(out);
    block.language = "js";
    parts.update();
    expect(parts.view.hidden).toBe(true);
    expect(source.hidden).toBe(false);
    // Off the diagram list, a theme change draws nothing.
    const before = calls.render.length;
    document.documentElement.dataset.theme = "dark";
    await settle(3);
    expect(calls.render.length).toBe(before);
  });

  test("PlantUML is drawn by the back end and shown as a picture", async () => {
    const { block, out } = mounted("plantuml", "Alice -> Bob : hello");
    await drawn(out);
    const img = out.querySelector("img.mmd__picture")!;
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(out.getAttribute("aria-label")).toBe("PlantUML diagram");
    expect(block.svg).toContain("light");
    expect(backend.callsTo("renderPlantUml").at(-1)).toEqual({ source: "Alice -> Bob : hello", dark: false });
  });

  test("PlantUML in the dark theme asks for both pictures", async () => {
    document.documentElement.dataset.theme = "dark";
    const { block, out } = mounted("puml", "Alice -> Bob");
    await drawn(out);
    expect(decodeURIComponent(out.querySelector("img")!.getAttribute("src")!)).toContain("dark");
    expect(block.svg).toContain("light");
  });

  test("PlantUML's own message, or a stock one, when it draws nothing", async () => {
    const broken = mounted("plantuml", "broken");
    await until(() => !broken.error.hidden, 1000, "the message");
    expect(broken.error.textContent).toBe("Syntax error on line 2");
    const silent = mounted("plantuml", "silent");
    await until(() => !silent.error.hidden, 1000, "the message");
    expect(silent.error.textContent).toBe("PlantUML did not return a picture.");
  });

  test("while PlantUML downloads, a note is shown and it asks again 2.5 s later; typing is drawn once it pauses", async () => {
    const timers = quickTimers();
    try {
      const { error, block, parts, out } = mounted("plantuml", "pending");
      await until(() => !error.hidden, 1000, "the note");
      expect(error.classList.contains("mmd__error--note")).toBe(true);
      expect(error.textContent).toBe("Downloading PlantUML…");
      expect(timers.delays).toContain(2500);
      block.text = "Alice -> Bob";
      await until(() => out.querySelector("img"), 1000, "the picture");
      expect(error.hidden).toBe(true);
      expect(error.classList.contains("mmd__error--note")).toBe(false);
      block.text = "Alice -> Carol";
      parts.update();
      parts.update();
      expect(timers.delays.at(-1)).toBe(400);
    } finally {
      timers.restore();
    }
  });

  test("a C4 model in the Structurizr DSL is drawn view by view", async () => {
    const dsl = `workspace {
  model {
    user = person "User"
    app = softwareSystem "App"
    user -> app "Uses"
  }
  views {
    systemContext app "ctx" {
      include *
    }
  }
}`;
    const { block, out } = mounted("structurizr", dsl);
    await drawn(out);
    expect(out.querySelectorAll(".mmd__view").length).toBeGreaterThan(0);
    expect(calls.render[0]).toContain("C4Context");
    expect(block.svg).toContain("<svg");
    document.documentElement.dataset.theme = "dark";
    await until(() => out.querySelector("svg")?.getAttribute("data-theme") === "dark", 1000, "the dark C4 drawing");
  });

  test("a C4 model with mistakes shows them", async () => {
    const { error } = mounted("c4", "workspace {\n}\n");
    await until(() => !error.hidden, 1000, "the error");
    expect(error.textContent).toContain("no people or software systems");
  });
});

describe("before and after it is on the sheet", () => {
  test("built before it is shown: it waits, then draws", async () => {
    const block = code("graph TD\nLate", "mermaid");
    const parts = mermaidView(block, document.createElement("div"));
    await settle(2);
    expect(calls.render).toEqual([]);
    document.body.append(parts.view);
    await until(() => parts.view.querySelector("svg"), 1000, "the late drawing");
  });

  test("thrown away by a repaint: it stops trying after ten, and a theme change forgets it", async () => {
    const timers = quickTimers();
    try {
      const block = code("graph TD\nGone", "mermaid");
      const parts = mermaidView(block, document.createElement("div"));
      await settle(30);
      expect(timers.delays.filter((ms) => ms === 50).length).toBeGreaterThanOrEqual(10);
      // Shown later: the theme no longer reaches it.
      document.body.append(parts.view);
      document.documentElement.dataset.theme = "dark";
      await settle(5);
      expect(parts.view.querySelector("svg")).toBeNull();
      parts.view.remove();
      // One on the sheet, then off it when the theme changes.
      const shown = mounted("mermaid", "graph TD\nShown");
      await drawn(shown.out);
      shown.host.remove();
      delete document.documentElement.dataset.theme;
      await settle(5);
      expect(shown.out.querySelector("svg")!.getAttribute("data-theme")).toBe("dark");
    } finally {
      timers.restore();
    }
  });
});

describe("loading Mermaid", () => {
  test("from mermaid.min.js beside the view, once; a failed load can be tried again", async () => {
    delete global.mermaid;
    const scripts: HTMLScriptElement[] = [];
    const append = document.head.appendChild.bind(document.head);
    const spy = mock(<T extends Node>(node: T): T => {
      if (node instanceof HTMLScriptElement) {
        scripts.push(node);
        return node;
      }
      return append(node);
    });
    document.head.appendChild = spy as typeof document.head.appendChild;
    try {
      // The script loads but Mermaid does not start.
      const first = mounted("mermaid", "graph TD\nFirst try");
      await until(() => scripts.length === 1, 1000, "the script tag");
      expect(scripts[0]!.src).toContain("mermaid.min.js");
      scripts[0]!.onload!(new Event("load"));
      await until(() => !first.error.hidden, 1000, "the error");
      expect(first.error.textContent).toBe("Mermaid did not start");

      // It cannot be fetched at all.
      const second = mounted("mermaid", "graph TD\nSecond try");
      await until(() => scripts.length === 2, 1000, "a second script tag");
      scripts[1]!.onerror!(new Event("error"));
      await until(() => !second.error.hidden, 1000, "the error");
      expect(second.error.textContent).toBe("Mermaid could not be loaded");

      // Third time lucky: two drawings share the one load.
      const third = mounted("mermaid", "graph TD\nC");
      const fourth = mounted("mermaid", "graph TD\nD");
      await until(() => scripts.length === 3, 1000, "a third script tag");
      global.mermaid = fakeMermaid;
      scripts[2]!.onload!(new Event("load"));
      await drawn(third.out);
      await drawn(fourth.out);
      expect(scripts).toHaveLength(3);
    } finally {
      document.head.appendChild = append as typeof document.head.appendChild;
    }
  });
});

describe("in the app", () => {
  test("the page drawn again shows its diagrams at once and draws none of them", async () => {
    const blocks = ["One", "Two", "Three"].map((name) => code(`graph TD\n${name}-->Page`, "mermaid"));
    pages.insert([newPage("Three diagrams", blocks)]);
    const shown = () => blocks.filter((block) => document.querySelector(`#doc [data-block="${block.id}"] .mmd__out svg`)).length;
    await until(() => shown() === 3, 1000, "the three drawings");
    const renders = await callsTo(fakeMermaid, "render", async () => {
      for (let i = 0; i < 5; i += 1) {
        edit((doc) => void doc.pages.find((page) => page.id === currentPage().id)!.blocks.push(paragraph(`line ${i}`)), "doc");
        // In the same turn: nothing below a diagram moves.
        expect(shown()).toBe(3);
      }
      undo();
      await settle(5);
    });
    expect(renders).toBe(0);
    expect(shown()).toBe(3);
  });

  test("a Mermaid code block draws under its editor, and the toggle is in its head", async () => {
    const block = code("graph TD\nApp-->Sheet", "mermaid");
    pages.insert([newPage("Mermaid in the app", [block])]);
    await settle(1);
    const shell = $(`[data-block="${block.id}"]`);
    const out = await until(() => shell.querySelector(".mmd__out svg"), 1000, "the drawing");
    expect(out.textContent).toBe("graph TD");
    click($(".code__head .mmd__toggle", shell));
    const stored = currentPage().blocks.find((entry) => entry.id === block.id) as CodeBlock;
    expect(stored.hideSource).toBe(true);
  });
});
