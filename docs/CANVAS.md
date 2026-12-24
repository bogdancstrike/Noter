# Canvas

A **canvas** is a free-hand whiteboard inside a note: an infinite surface
for sketching, built on [Excalidraw](https://github.com/excalidraw/excalidraw)
(MIT). Noter does not reimplement it. It embeds the real thing.

## Using it

### Canvas pages and canvas blocks

- A **canvas page** is a page that holds one canvas and nothing else. It
  fills the whole document area, edge to edge, with no paper and no margins.
  Create one with **New canvas** in the page list.
- A **canvas block** is a canvas placed among the other blocks of an ordinary
  page (**+ Add a block → Canvas**). The page shows a preview of the
  drawing. Double-click it, or press **Open canvas**, to open it over the
  document area. **Done** (or **Back to the note** in the canvas menu)
  closes it again.

If you delete everything else from a page so that one canvas is all that is
left, the page becomes a canvas page.

### What you can do

Everything Excalidraw does works here:

- **Tools**: rectangle, diamond, ellipse, arrow, line, free draw, text,
  image, eraser, laser pointer, frames, and web embeds (YouTube, Figma and
  similar, which need a network connection). Number keys pick a tool;
  press `?` for the full list of shortcuts.
- **Hand-drawn style**: pick the sloppiness, the stroke and the fill, and a
  font (hand-drawn, normal or code) from the properties panel.
- **Arrows that follow shapes**: an arrow dropped on a shape binds to it and
  follows it when the shape moves. Double-click an arrow to label it. Use the
  arrow-type control to switch to elbow arrows.
- **Mermaid**: open *More tools → Mermaid to Excalidraw*, paste a flowchart,
  sequence or class definition, and get editable shapes.
- **Charts**: paste spreadsheet data (cells copied from a sheet, as
  tab-separated text) to get a bar, line or radar chart.
- **Pictures**: drop an image file on the canvas, or copy an image and press
  **Ctrl+V** with the canvas focused. Double-click an image to crop it.
- **Libraries**: keep shapes for reuse in the library sidebar. You can drop
  `.excalidrawlib` files on the canvas. Your library is shared by every
  canvas and kept between sessions.
- **Light or dark**: the canvas follows the app's theme
  (*Settings → Appearance*).

### Undo

While the canvas has the keyboard, **Ctrl+Z / Ctrl+Shift+Z** are
Excalidraw's own undo and redo, one stroke at a time. In the note itself, a
spell of drawing is a single undo step. A spell ends when you click outside
the canvas or stop for a moment. Undoing it in the note puts the earlier
drawing back.

The app's shortcuts still work while you draw: **Ctrl+S** saves (with the
last stroke included), and **Ctrl+O**, **Ctrl+N**, **Ctrl+W**, **Ctrl+Tab**
and **Ctrl+1…9** work as they do everywhere else.

### Exporting

Open the canvas menu (☰, top left), or use the buttons on a canvas block or
on the open canvas:

| Format | What you get |
| --- | --- |
| PNG | The drawing at twice its size, in the current theme. |
| SVG | The drawing as vector art, in the current theme, with its fonts embedded. |
| HTML | A standalone web page holding that SVG. |
| PDF | The drawing on white paper, fitted to a landscape page, rendered by the same WeasyPrint path as *Export PDF*. |

Printing the note, saving it, and exporting it to PDF, Word or Markdown
include each canvas as a picture: a light-mode SVG that is redrawn after
every change.

## For developers

### Pieces

| File | Role |
| --- | --- |
| `src/canvasview/index.ts` | The canvas view: React and Excalidraw, mounted with `createElement` (no JSX, so `tsconfig.json` is unchanged). |
| `src/canvasview/index.html`, `canvas.css` | Its page. Sets `window.EXCALIDRAW_ASSET_PATH` before Excalidraw loads. |
| `src/mainview/canvaspage.ts` | The editor side: the frame, the message protocol, undo, the block preview, the overlay, and exports. |
| `src/mainview/canvas.css` | The frame, canvas page, block preview and overlay styles. |
| `src/shared/canvas.ts` | DOM-free: `normalizeCanvasScene`, `sanitizeCanvasSvg`, `canvasMarkup` and its print CSS, `isCanvasPage`, `canvasText`, and the protocol types. |
| `src/shared/canvas.test.ts` | Normaliser round trips, sanitiser, markup and canvas pages. |

### The block

```ts
interface CanvasBlock {
  kind: "canvas";
  id: string;
  caption: string;
  scene: {
    elements: unknown[];                        // Excalidraw elements, opaque to Noter
    appState: Record<string, string | number | boolean | null>; // CANVAS_APPSTATE_KEYS only
    files: Record<string, { id; mimeType; dataURL; created }>;  // pictures, as data URIs
  };
  svg: string;   // cached light-mode export, "" until first drawn
}
```

`normalizeBlock` passes the scene through `normalizeCanvasScene`, which:

- keeps only elements that are objects with a string `id` and `type`,
  dropping deleted elements and repeated ids;
- keeps the view settings in `CANVAS_APPSTATE_KEYS` with plain values
  (`zoom` is stored as a number; Excalidraw's `{ value }` is converted at
  the boundary);
- keeps only the files that some element's `fileId` still uses, and only
  `data:` URIs.

Sizes are capped by `CANVAS_LIMITS`: 50,000 elements, 1,000 files, 40 M
characters per file, and 60 M characters for the SVG. `sanitizeCanvasSvg`
accepts only a single `<svg>` root. It strips `<script>`, `on*` handlers,
`javascript:` links and `<foreignObject>`. Every place that shows the SVG
(the preview, the printed file, the PDF) uses `<img src="data:image/svg+xml,…">`,
where scripts cannot run anyway.

Other parts of the app fall back to the cached SVG:

- `blocks.ts` prints it as a picture (`canvasMarkup`).
- `docx.ts` adds it as a figure, with the PNG that `raster.ts` draws.
- `markdown.ts` writes it as a drawing.
- `blockSummary` reads the text and frame names on the canvas.

### Canvas pages

`newCanvasPage(title, level)` (`document.ts`) returns a landscape page whose
title is hidden on paper and whose only block is an empty canvas.
`isCanvasPage(page)` (re-exported from `document.ts`) is true when a page
holds exactly one block and that block is a canvas. `paintDoc` checks it
first and hands the page to `mountCanvasPage(host, page)` instead of
building a sheet.

### One frame, laid over a placeholder

The editor never puts the iframe inside the document. `canvaspage.ts` creates
**one** `<iframe src="views://canvasview/index.html">` on `<body>`. It
lives for the whole session. Wherever a canvas is shown, a placeholder goes
into the layout: `.canvas-page` in `#doc`, or the overlay's slot.
`framefollow.ts` keeps the frame (`position: fixed`) over that placeholder
when something says it may have moved (its size or the document area's, a
scroll, the window, a repaint), and hides the frame when the placeholder
leaves the DOM; with nothing happening it does nothing. This design has three
benefits:

- `paintDoc` can clear `#doc` as often as it likes without reloading 8 MB
  of script.
- Moving between canvases swaps the scene instead of reloading the page.
- A change still in flight when the page changes is not lost along with a
  destroyed frame.

Layering: the frame sits at `z-index` 30 for a page, which is under the
studio and the planner (60), menus (120) and dialogs (140). With the overlay
(100) it sits at 101.

Excalidraw asks for an animation frame for as long as it is shown (its trails
of other people's laser pointers, which Noter has not). `canvasview/rest.ts`
lets such a loop wait after three seconds in which nobody touched the canvas;
the next pointer move, press, wheel or key lets it on.

The app serves the canvas view's files beside the main view's
(`canvasview/index.html` next to `mainview/`, both in the views Tauri embeds;
`shared/viewurl.ts`). An iframe in the main view loads them, and the two
windows talk with `postMessage`. Each message is tagged
`tag: "noter-canvas"`.

### Protocol (`ToCanvas` / `FromCanvas` in `shared/canvas.ts`)

- `load {key, scene, theme, name, closable}` sends a scene to the frame. The
  first load mounts Excalidraw. Later loads call `updateScene` and clear
  Excalidraw's history. Before replacing the scene, the frame flushes any
  change still waiting for the old one.
- `change {key, scene}` comes back debounced by 250 ms. The frame sends it
  only when the drawing or its settings changed. Pans, zooms and selections
  are not changes, but the scroll position travels with the next real change.
  What Excalidraw says first after a load is the loaded scene with its own
  settings filled in: the start to compare with, not a change.
- `svg {key, svg}` follows 1.2 s after the last change. It is the cached
  light-mode SVG.
- `theme`, `export {id, format, dark}` → `exported {id, data}`, and
  `flush {id}` → `flushed {id}`.
- `focus`, `blur`, `key` (an app shortcut passed up and re-dispatched on the
  editor's `document`), and `menu` (export items and *Back to the note*).

Every `load` carries a new `key`. A ticket maps that key to
`{ note, blockId, scene }`, and a later message updates its block only while
the block still holds the scene object the ticket last wrote. After an undo
in the note, the block holds a different object, so stale messages are
dropped and the redo stack survives.

### Undo

The frame's history belongs to Excalidraw. The note's history follows the
same rule as typing in a text block:

- The first `change` of a spell calls `begin()`, which snapshots the note
  before the change.
- That change and every later one in the spell are written with `typed()`,
  which marks the note dirty and repaints the chrome only.
- The spell ends on `blur` or after 1.5 s without a change.
- `svg` updates are derived data, so they never take a snapshot.

When an undo in the note replaces the block, `mountCanvasPage` sees a
different scene object and sends a new `load`. A change for a note that is
no longer in front is still written to that note's document, which is then
marked dirty.

### Offline

Excalidraw fetches its fonts from `EXCALIDRAW_ASSET_PATH`, and only falls
back to `esm.sh` when that fails. `scripts/app-files.ts` (`COPIES`) copies
`node_modules/@excalidraw/excalidraw/dist/prod/fonts` (about 14 MB, most of
it the Xiaolai CJK font) to `views/canvasview/fonts`, and copies Excalidraw's
`index.css` to `views/canvasview/excalidraw.css`. The CSS's own `./fonts/…`
URLs resolve to the same folder. `index.html` sets the asset path to its
own folder (`new URL("./", location.href)`).

This was verified by building, replacing the `esm.sh` fallback in the built
bundle with an unresolvable host, and exporting: the SVG still embedded the
woff2 subset. The AI features (`aiEnabled: false`) and Excalidraw's own file
menu items (open, save, export dialogs) are turned off. Mermaid and charts
work offline. Web embeds and *Browse libraries* need the network by nature.

### Build

The view is built by `scripts/build-views.ts` like the main view (its entry in
`VIEWS`, `scripts/app-files.ts`). Its build sets:

- `splitting: true`, so Mermaid and the locales load only when used;
- `minify: true`;
- `conditions: ["production"]`, which selects Excalidraw's production
  build;
- `define: process.env.NODE_ENV = "production"`, which selects React's
  production build.

The output is about 8 MB of JavaScript in ~140 chunks. None of it enters
`views/mainview/index.js`.

### Limitations

- The canvas is always shown in a frame. Its contents are not part of the
  editor's find bar or text selection. The page list, search and word
  counts read the canvas's text through `blockSummary`.
- Links on canvas elements open the way Excalidraw opens them. Noter does
  not route them.
- Exports pick a folder with the folder picker and name the file after the
  caption or the page.
- A PDF of a very tall drawing is scaled down to fit one page.
- WeasyPrint draws the SVG's text with its own fonts, so hand-drawn text
  may print in a fallback face.
