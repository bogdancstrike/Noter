/**
 * Diagrams as code, drawn live under a code block's source: Mermaid,
 * PlantUML and C4 models in the Structurizr DSL.
 *
 * A code block whose language is a diagram language (`diagramLanguage`
 * in shared/mdinput.ts) shows its diagram under the CodeMirror source,
 * redrawn a moment after typing stops. A syntax error is shown quietly
 * under the source while the last good drawing stays. The diagram
 * follows the app theme (dark when `<html data-theme>` is dark) and is
 * redrawn when the theme changes. "Hide source" folds the source away
 * (stored on the block, one undo step); a double-click on the diagram
 * brings it back.
 *
 * - **Mermaid** runs here, in the view. It is big (several MB), so it is
 *   not in the main bundle. The mainview build does not split chunks,
 *   and Bun inlines a dynamic `import("mermaid")` into the bundle when
 *   splitting is off, so instead its prebuilt `mermaid.min.js` is copied
 *   beside the view (scripts/app-files.ts) and loaded with a script tag
 *   the first time a diagram needs it. Only its types are imported here.
 * - **C4 / Structurizr** (`structurizr`, `c4`) is turned into Mermaid's
 *   C4 diagrams by `shared/structurizr.ts`, one per view, and drawn by
 *   Mermaid like the rest.
 * - **PlantUML** (`plantuml`, `puml`, `uml`) is drawn by the back end
 *   (`renderPlantUml`, native/src/rpc/wp3tools.rs) with plantuml.jar under Java, on
 *   this computer: the diagram never goes to a server. Its SVG is shown
 *   as an `<img>`, so its ids and styles cannot meet the page's.
 *
 * A drawing is kept with the language, theme and text it was made from
 * (drawings.ts), so a repaint of the page shows it again without drawing.
 *
 * Each good render is also cached on the block (`svg`, light theme,
 * text labels rather than HTML ones) so the saved file and print can
 * show the picture without running anything (`shared/blocks.ts`).
 * Caching is not an edit: it takes no undo step and does not mark the
 * note changed on its own.
 */
import { settings } from "./settings";
import type MermaidApi from "mermaid";
import { sanitizeCanvasSvg, svgDataUri } from "../shared/canvas";
import { DIAGRAM_LANGUAGE_LABEL, diagramLanguage, type DiagramLanguage } from "../shared/mdinput";
import { stackSvgs, structurizrToMermaid } from "../shared/structurizr";
import type { CodeBlock } from "../shared/types";
import { h } from "./dom";
import { drawingOf, keptDrawing, Unwanted, type Drawing, type Wanted } from "./drawings";
import { edit, rpc } from "./state";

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
/** While PlantUML is being downloaded, ask again this often. */
const PENDING_RETRY_MS = 2500;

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

/** Renders run one at a time: Mermaid's settings are global. One nobody waits for any more when its turn comes is not run. */
let queue: Promise<unknown> = Promise.resolve();
let renders = 0;

function renderSvg(source: string, dark: boolean, wanted: Wanted): Promise<string> {
  const run = queue.then(async () => {
    if (!wanted()) throw new Unwanted();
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

/**
 * Dark when the page is drawn dark: on a white or light page the diagram
 * stays as it prints (U20). The setting (Appearance › Page colour) moves <html data-page>, which is watched below.
 */
function isDark(): boolean {
  return document.documentElement.dataset.theme === "dark" && settings().look.pageDark !== "white";
}

/** The first lines of an error: enough to find the mistake. */
function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n").filter((line) => line.trim()).slice(0, 3).join("\n").slice(0, 400);
}

/* ------------------------------------------------------------------ *
 * Drawing each language
 * ------------------------------------------------------------------ */

/** PlantUML is still downloading: not an error, ask again soon. */
class Pending extends Error {}

async function drawMermaid(text: string, dark: boolean, wanted: Wanted): Promise<Drawing> {
  const svg = await renderSvg(text, dark, wanted);
  return { html: svg, light: dark ? await renderSvg(text, false, wanted) : svg };
}

/** A C4 model: each view drawn by Mermaid, one under the other. */
async function drawStructurizr(text: string, dark: boolean, wanted: Wanted): Promise<Drawing> {
  const { diagrams, errors } = structurizrToMermaid(text);
  if (errors.length) throw new Error(errors.join("\n"));
  const shown: string[] = [];
  const light: string[] = [];
  for (const diagram of diagrams) {
    const svg = await renderSvg(diagram.mermaid, dark, wanted);
    shown.push(`<div class="mmd__view">${svg}</div>`);
    light.push(dark ? await renderSvg(diagram.mermaid, false, wanted) : svg);
  }
  return { html: shown.join(""), light: stackSvgs(light) };
}

async function plantUmlSvg(text: string, dark: boolean): Promise<string> {
  const result = await rpc.renderPlantUml({ source: text, dark });
  if (result.pending) throw new Pending(result.message);
  const svg = result.svg ? sanitizeCanvasSvg(result.svg) : "";
  if (!svg) throw new Error(result.message || "PlantUML did not return a picture.");
  return svg;
}

/** PlantUML, drawn by the back end; shown as a picture so its ids stay its own. */
async function drawPlantUml(text: string, dark: boolean): Promise<Drawing> {
  const svg = await plantUmlSvg(text, dark);
  return {
    html: `<img class="mmd__picture" alt="PlantUML diagram" draggable="false" src="${svgDataUri(svg)}" />`,
    light: dark ? await plantUmlSvg(text, false) : svg,
  };
}

const DRAW: Record<DiagramLanguage, (text: string, dark: boolean, wanted: Wanted) => Promise<Drawing>> = {
  mermaid: drawMermaid,
  structurizr: drawStructurizr,
  plantuml: drawPlantUml,
};

const EMPTY_HINT: Record<DiagramLanguage, string> = {
  mermaid: "Write a Mermaid diagram above: graph TD, sequenceDiagram, gantt …",
  plantuml: "Write a PlantUML diagram above: Alice -> Bob : hello, class Order … Drawn on this computer with Java.",
  structurizr: "Write a C4 model above in the Structurizr DSL: workspace { model { … } views { … } }",
};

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
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-page"] });
}

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

/**
 * The diagram parts of a code block (Mermaid, PlantUML or C4): a source
 * toggle for its head and a diagram for under `source` (the CodeMirror
 * body, hidden by the toggle). They stay hidden while the block's
 * language is anything else. (Named for the first language it drew.)
 */
export function mermaidView(block: CodeBlock, source: HTMLElement): MermaidView {
  const out = h("div.mmd__out", { role: "img", "aria-label": "Diagram" });
  const error = h("div.mmd__error", { role: "status", hidden: true });
  const view = h("div.mmd", { hidden: true }, out, error);
  const toggle = h("button.btn.btn--tiny.mmd__toggle", { type: "button", hidden: true }) as HTMLButtonElement;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn = ""; // the source and theme of what is on show
  let good = false;

  const label = () => DIAGRAM_LANGUAGE_LABEL[diagramLanguage(block.language) ?? "mermaid"];
  const showSource = (hide: boolean) => {
    source.hidden = hide;
    toggle.textContent = hide ? "Show source" : "Hide source";
    toggle.title = hide ? `Show the ${label()} source` : "Show the diagram only";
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

  const show = (key: string, drawing: Drawing) => {
    drawn = key;
    good = true;
    out.innerHTML = drawing.html;
    error.hidden = true;
    error.textContent = "";
    error.classList.remove("mmd__error--note");
    // The picture for the saved file is always the light one.
    block.svg = drawing.light;
  };
  const keyOf = (language: DiagramLanguage, dark: boolean) => `${language}\n${dark ? "dark" : "light"}\n${block.text}`;
  const nameIt = (language: DiagramLanguage) => out.setAttribute("aria-label", `${DIAGRAM_LANGUAGE_LABEL[language]} diagram`);

  /** Shows the drawing kept for the block as it is now, at once; false when there is none. */
  const showKept = (language: DiagramLanguage): boolean => {
    const key = keyOf(language, isDark());
    const kept = keptDrawing(key);
    if (!kept) return false;
    nameIt(language);
    show(key, kept);
    return true;
  };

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
    const language = diagramLanguage(block.language);
    if (!language) return;
    const text = block.text;
    const dark = isDark();
    const key = keyOf(language, dark);
    if (key === drawn) return;
    if (showKept(language)) return;
    nameIt(language);
    if (!text.trim()) {
      drawn = key;
      good = false;
      out.replaceChildren(h("p.mmd__empty", { text: EMPTY_HINT[language] }));
      error.hidden = true;
      delete block.svg;
      return;
    }
    view.classList.add("mmd--busy");
    // Typed on, or the language changed, meanwhile: the next draw has it.
    const stale = () => block.text !== text || diagramLanguage(block.language) !== language;
    try {
      const drawing = await drawingOf(key, () => view.isConnected && !stale(), (wanted) => DRAW[language](text, dark, wanted));
      if (!stale()) show(key, drawing);
    } catch (failure) {
      if (stale() || failure instanceof Unwanted) return;
      const pending = failure instanceof Pending;
      // A download in progress is not a verdict on the source: ask again.
      if (!pending) drawn = key;
      else schedule(PENDING_RETRY_MS);
      error.textContent = errorText(failure);
      error.classList.toggle("mmd__error--note", pending);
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
    if (diagramLanguage(block.language)) schedule(0);
  }

  const update = () => {
    const on = diagramLanguage(block.language) !== null;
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
    // Kept from before the page was drawn again: shown at once, so nothing moves.
    if (!good && block.text.trim() && showKept(diagramLanguage(block.language)!)) return;
    // The first drawing straight away; while typing, once it pauses.
    schedule(good ? DEBOUNCE_MS : 0);
  };

  update();
  return { toggle, view, update };
}
