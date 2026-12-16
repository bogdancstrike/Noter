/**
 * Mermaid diagrams, drawn live under a code block's source.
 *
 * A code block whose language is `mermaid` shows its diagram under the
 * CodeMirror source, redrawn a moment after typing stops. A syntax error
 * is shown quietly under the source while the last good drawing stays.
 * The diagram follows the app theme (Mermaid's dark theme when
 * `<html data-theme>` is dark) and is redrawn when the theme changes.
 * "Hide source" folds the source away (stored on the block, one undo
 * step); a double-click on the diagram brings it back.
 *
 * Mermaid is big (several MB), so it is not in the main bundle. The
 * mainview build does not split chunks, and Bun inlines a dynamic
 * `import("mermaid")` into the bundle when splitting is off, so instead
 * its prebuilt `mermaid.min.js` is copied beside the view
 * (electrobun.config.ts) and loaded with a script tag the first time a
 * Mermaid block is shown. Only its types are imported here.
 *
 * Each good render is also cached on the block (`svg`, light theme,
 * text labels rather than HTML ones) so the saved file and print can
 * show the picture without running Mermaid (`shared/blocks.ts`). Caching
 * is not an edit: it takes no undo step and does not mark the note
 * changed on its own.
 */
import type MermaidApi from "mermaid";
import { isMermaid } from "../shared/mdinput";
import type { CodeBlock } from "../shared/types";
import { h } from "./dom";
import { edit } from "./state";

type Mermaid = typeof MermaidApi;

export interface MermaidView {
  /** The Hide/Show source button, for the code block's head. */
  toggle: HTMLElement;
  /** The diagram and its error line, for under the source. */
  view: HTMLElement;
  /** Call after the block's text or language changes. */
  update(): void;
}

const DEBOUNCE_MS = 400;

/* ------------------------------------------------------------------ *
 * Loading and rendering
 * ------------------------------------------------------------------ */

let loading: Promise<Mermaid> | null = null;

/** Mermaid, loaded on first use from the copy beside the view. */
function loadMermaid(): Promise<Mermaid> {
  const ready = (globalThis as { mermaid?: Mermaid }).mermaid;
  if (ready) return Promise.resolve(ready);
  if (!loading) {
    loading = new Promise<Mermaid>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "mermaid.min.js";
      script.async = true;
      script.onload = () => {
        const mermaid = (globalThis as { mermaid?: Mermaid }).mermaid;
        if (mermaid) resolve(mermaid);
        else reject(new Error("Mermaid did not start"));
      };
      script.onerror = () => {
        script.remove();
        reject(new Error("Mermaid could not be loaded"));
      };
      document.head.appendChild(script);
    });
    // A failed load may be tried again by the next render.
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/** Renders run one at a time: Mermaid's settings are global. */
let queue: Promise<unknown> = Promise.resolve();
let renders = 0;

function renderSvg(source: string, dark: boolean): Promise<string> {
  const run = queue.then(async () => {
    const mermaid = await loadMermaid();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark ? "dark" : "default",
      suppressErrorRendering: true,
      // Text labels, not HTML in <foreignObject>: the cached picture is
      // shown as an <img> and cleaned of foreignObject when loaded.
      htmlLabels: false,
      flowchart: { htmlLabels: false },
    });
    await mermaid.parse(source);
    renders += 1;
    const { svg } = await mermaid.render(`noter-mermaid-${renders}`, source);
    return svg;
  });
  queue = run.catch(() => undefined);
  return run;
}

function isDark(): boolean {
  return document.documentElement.dataset.theme === "dark";
}

/** The first line or two of a Mermaid error: enough to find the mistake. */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n").filter((line) => line.trim()).slice(0, 3).join("\n").slice(0, 400);
}

/* ------------------------------------------------------------------ *
 * Redrawing on a theme change
 * ------------------------------------------------------------------ */

const live = new Set<() => void>();
let watching = false;

function watchTheme(): void {
  if (watching) return;
  watching = true;
  new MutationObserver(() => {
    for (const redraw of [...live]) redraw();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

/**
 * The Mermaid parts of a code block: a source toggle for its head and a
 * diagram for under `source` (the CodeMirror body, hidden by the toggle).
 * They stay hidden while the block's language is anything else.
 */
export function mermaidView(block: CodeBlock, source: HTMLElement): MermaidView {
  const out = h("div.mmd__out", { role: "img", "aria-label": "Mermaid diagram" });
  const error = h("div.mmd__error", { role: "status", hidden: true });
  const view = h("div.mmd", { hidden: true }, out, error);
  const toggle = h("button.btn.btn--tiny.mmd__toggle", { type: "button", hidden: true }) as HTMLButtonElement;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn = ""; // the source and theme of what is on show
  let good = false;

  const showSource = (hide: boolean) => {
    source.hidden = hide;
    toggle.textContent = hide ? "Show source" : "Hide source";
    toggle.title = hide ? "Show the Mermaid source" : "Show the diagram only";
  };

  const setHidden = (hide: boolean) => {
    if (!!block.hideSource === hide) return;
    edit(() => {
      if (hide) block.hideSource = true;
      else delete block.hideSource;
    }, "chrome");
    showSource(hide);
  };

  toggle.addEventListener("click", () => setHidden(!block.hideSource));
  out.addEventListener("dblclick", () => setHidden(false));

  let waits = 0;
  const draw = async () => {
    timer = null;
    if (!view.isConnected) {
      // Not on the sheet yet (it is built before it is shown): a few
      // tries, then it has been thrown away by a repaint.
      if (waits++ < 10) schedule(50);
      else live.delete(redraw);
      return;
    }
    waits = 0;
    const text = block.text;
    const dark = isDark();
    const key = `${dark ? "dark" : "light"}\n${text}`;
    if (key === drawn) return;
    if (!text.trim()) {
      drawn = key;
      good = false;
      out.replaceChildren(h("p.mmd__empty", { text: "Write a Mermaid diagram above: graph TD, sequenceDiagram, gantt …" }));
      error.hidden = true;
      delete block.svg;
      return;
    }
    view.classList.add("mmd--busy");
    try {
      const svg = await renderSvg(text, dark);
      // Typed on meanwhile: the next draw has it.
      if (block.text !== text) return;
      drawn = key;
      good = true;
      out.innerHTML = svg;
      error.hidden = true;
      error.textContent = "";
      // The picture for the saved file is always the light one.
      block.svg = dark ? await renderSvg(text, false) : svg;
    } catch (failure) {
      if (block.text !== text) return;
      drawn = key;
      error.textContent = errorText(failure);
      error.hidden = false;
      if (!good) out.replaceChildren();
    } finally {
      view.classList.remove("mmd--busy");
    }
  };

  const schedule = (delay: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void draw(), delay);
  };

  // A theme change redraws at once.
  function redraw(): void {
    if (!view.isConnected) {
      live.delete(redraw);
      return;
    }
    if (isMermaid(block.language)) schedule(0);
  }

  const update = () => {
    const on = isMermaid(block.language);
    view.hidden = !on;
    toggle.hidden = !on;
    if (!on) {
      source.hidden = false;
      live.delete(redraw);
      if (timer) clearTimeout(timer);
      timer = null;
      drawn = "";
      return;
    }
    showSource(!!block.hideSource);
    watchTheme();
    live.add(redraw);
    // The first drawing straight away; while typing, once it pauses.
    schedule(good ? DEBOUNCE_MS : 0);
  };

  update();
  return { toggle, view, update };
}
