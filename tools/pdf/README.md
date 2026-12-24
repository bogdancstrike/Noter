# PDF export

`uv sync` in this folder, and the app's **Export PDF** works.

The app (native/src/rpc/wp3tools.rs) looks for `.venv/bin/weasyprint` here first
(an installed, read-only copy uses `~/.cache/noter/venv-pdf` instead),
falls back to `uv run --project tools/pdf weasyprint`, and finally to a
`weasyprint` on `PATH`, so a machine that already has one needs nothing
set up. It must be version 67 or later: the app prints with
`--allowed-protocols data,http,https`, so a page (a note anyone may have
written) cannot put a file of this computer into the PDF.

WeasyPrint is deliberately the engine the print stylesheet in
`src/shared/serialize.ts` is tuned for; ARCH.md › Printing says how to
check a stylesheet change against it.

`bun run icons` borrows this environment's Pillow (a WeasyPrint
dependency) to turn Topology Bench's WebP pictures into PNG; see
`scripts/topology-icons.ts`.
