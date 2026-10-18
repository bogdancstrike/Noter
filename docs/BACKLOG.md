# Backlog

Work is done in small steps, each one committed on its own. A step is
done when `bun test` passes and `bun run typecheck 2>&1 | grep '^src/'`
is empty.

## Project plans (MS Project support)

Design: [`projects/DESIGN.md`](projects/DESIGN.md) · Guide: [`projects/GUIDE.md`](projects/GUIDE.md)

| # | Step | Status |
| --- | --- | --- |
| 0 | Git, baseline commit, design and backlog | done |
| 1 | Model (`types.ts`) and engine (`project.ts`): calendar, outline, scheduling, critical path, CSV; tests | done |
| 2 | MS Project XML (`xml.ts`, `mspdi.ts`): read and write, round-trip tests | |
| 3 | Gantt renderer (`gantt.ts`) and the `project` block wired through document, markup, normaliser, copy, Word; tests | |
| 4 | Block on the page: preview, bar, insert menu | |
| 5 | Files: `tools/mpp` (MPXJ), open/import/save/save-as/export (XML, Excel, CSV, PDF, SVG) over RPC | |
| 6 | Planner mode: grid, interactive chart, details, resources, calendar | |
| 7 | Drag and drop (files onto the window, bars, links, rows) and keyboard | |
| 8 | Docs: guide, README, CLAUDE.md; verify against a real `.mpp` | |

## Later

- Real `.mpp` writing via Aspose.Tasks, if a licence is ever bought:
  `src/bun/projectfiles.ts` `writeProject` is the one place it would go.
- Hour-level durations and per-task calendars.
- Resource usage view and over-allocation warnings.
- Import from Excel (`.xlsx`) task lists; CSV import exists.
- Splitting tasks, recurring tasks, deadlines.
