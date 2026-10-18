import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    name: "Noter",
    identifier: "dev.noter.app",
    version: "0.1.0",
    description: "Notes with diagrams, saved as standalone HTML with the document JSON embedded.",
  },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
      external: [],
    },
    views: {
      mainview: {
        entrypoint: "src/mainview/index.ts",
      },
    },
    copy: {
      "src/mainview/index.html": "views/mainview/index.html",
      "src/mainview/index.css": "views/mainview/index.css",
      "src/mainview/icon.png": "views/mainview/icon.png",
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
