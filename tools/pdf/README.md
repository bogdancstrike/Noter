# PDF export

`uv sync` in this folder, and the app's **Export PDF** works.

The app looks for `.venv/bin/weasyprint` here first, falls back to
`uv run --project tools/pdf weasyprint`, and finally to a `weasyprint`
on `PATH`, so a machine that already has one needs nothing set up.

WeasyPrint is deliberately the same engine `samples/sad.pdf` was
rendered with, so what the app exports is what the fidelity comparison
in `CLAUDE.md` measures.
