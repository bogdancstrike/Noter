import type { ElectrobunConfig } from "electrobun";
import { docScreenshotCopies } from "./scripts/doc-screenshots";

export default {
  app: {
    name: "Noter",
    identifier: "dev.noter.app",
    version: "0.1.0",
    description: "Notes with diagrams, saved as standalone HTML with the document JSON embedded.",
  },
  scripts: {
    // Builds native/noter_native.node when Rust is installed (scripts/build-native.ts).
    preBuild: "scripts/build-native.ts",
    // The views' scripts in ASCII, so WebKit keeps their text in one byte a
    // character instead of two (23 MB less for the main view; scripts/ascii-views.ts).
    postBuild: "scripts/ascii-views.ts",
  },
  build: {
    // Release builds (`--env=canary|stable`) also write update artifacts;
    // keep them under build/ (ignored by git) rather than a top-level folder.
    artifactFolder: "build/artifacts",
    // The Bun the app runs on. Electrobun 1.18 ships Bun 1.3.13, whose
    // threadsafe FFI callbacks copy GC handles on the calling (GTK) thread:
    // a stream of them (every key press and release is one) corrupts the
    // worker's heap, and the app segfaults or hangs (docs/TASKS.md, row 95).
    // Bun 1.4 rewrote those callbacks; electrobun build downloads it once.
    bunVersion: "1.4.5",
    bun: {
      entrypoint: "src/bun/index.ts",
      external: [],
    },
    views: {
      mainview: {
        entrypoint: "src/mainview/index.ts",
      },
      // The canvas page: Excalidraw (React) in a view of its own, shown in
      // an <iframe>, so none of it enters the main bundle. docs/CANVAS.md.
      // The raster icon sets' pictures (6 MB of base64), a script of their
      // own the main view loads the first time one is drawn
      // (mainview/iconsets.ts, shared/iconraster.ts): −25 MB at start.
      iconsets: {
        entrypoint: "src/iconsets/index.ts",
      },
      canvasview: {
        entrypoint: "src/canvasview/index.ts",
        splitting: true,
        minify: true,
        conditions: ["production"],
        define: { "process.env.NODE_ENV": '"production"' },
      },
    },
    copy: {
      // The native search indexer (native/, Rust), built by the preBuild
      // script below; without Rust it is missing and the app indexes in
      // script (electrobun logs that it could not copy it).
      "native/noter_native.node": "bun/noter_native.node",
      // The graph's physics in WebAssembly (native/forcesim), built by the
      // same preBuild script; without it the view runs the script physics.
      "native/forcesim.wasm": "views/mainview/forcesim.wasm",
      "src/mainview/index.html": "views/mainview/index.html",
      "src/mainview/index.css": "views/mainview/index.css",
      "src/mainview/search.css": "views/mainview/search.css",
      "src/mainview/planner.css": "views/mainview/planner.css",
      "src/mainview/code.css": "views/mainview/code.css",
      "src/mainview/embed-base.css": "views/mainview/embed-base.css",
      "src/mainview/kanban.css": "views/mainview/kanban.css",
      "src/mainview/graph.css": "views/mainview/graph.css",
      "src/mainview/vault.css": "views/mainview/vault.css",
      "src/mainview/canvas.css": "views/mainview/canvas.css",
      "src/mainview/shell.css": "views/mainview/shell.css",
      "src/mainview/splitview.css": "views/mainview/splitview.css",
      "src/mainview/commandpalette.css": "views/mainview/commandpalette.css",
      // Only the pictures the in-app Documentation shows; the README's and
      // the UX audit's stay in the repository (scripts/doc-screenshots.ts).
      ...docScreenshotCopies(import.meta.dir),
      "src/mainview/docs.css": "views/mainview/docs.css",
      "src/mainview/icon.png": "views/mainview/icon.png",
      // Mermaid's own prebuilt bundle, loaded only when a Mermaid code
      // block is shown (mermaidview.ts), so the main bundle stays small.
      "node_modules/mermaid/dist/mermaid.min.js": "views/mainview/mermaid.min.js",
      // The `noter` CLI (one dependency-free file), run by /usr/bin/noter on the bundled bun.
      "src/cli/noter.ts": "cli/noter.ts",
      "src/canvasview/index.html": "views/canvasview/index.html",
      "src/canvasview/canvas.css": "views/canvasview/canvas.css",
      // Excalidraw's stylesheet and fonts, served locally so a canvas
      // works offline (index.html points EXCALIDRAW_ASSET_PATH here).
      "node_modules/@excalidraw/excalidraw/dist/prod/index.css": "views/canvasview/excalidraw.css",
      "node_modules/@excalidraw/excalidraw/dist/prod/fonts": "views/canvasview/fonts",
      "examples/sample.noter.html": "examples/sample.noter.html",
      // The PDF exporter's uv project. The environment itself is not
      // shipped: `uv run` builds it from these on first use.
      "tools/pdf/pyproject.toml": "tools/pdf/pyproject.toml",
      "tools/pdf/uv.lock": "tools/pdf/uv.lock",
      "tools/pdf/.python-version": "tools/pdf/.python-version",
      // The project-file reader (MPXJ), set up the same way on first use.
      "tools/mpp/pyproject.toml": "tools/mpp/pyproject.toml",
      "tools/mpp/uv.lock": "tools/mpp/uv.lock",
      "tools/mpp/.python-version": "tools/mpp/.python-version",
      "tools/mpp/convert.py": "tools/mpp/convert.py",
      "tools/mpp/mpxj_view.py": "tools/mpp/mpxj_view.py",
    },
    mac: {
      icons: "assets/icon.iconset",
    },
    win: {
      icon: "assets/icon.ico",
    },
    linux: {
      icon: "assets/icon.png",
    },
  },
  release: {
    baseUrl: "",
  },
} satisfies ElectrobunConfig;
