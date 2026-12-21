# Backlog — project plans

The step-by-step plan the MS Project support was built by; every step is
done. Current work is tracked in [`TASKS.md`](TASKS.md).

Work is done in small steps, each one committed on its own. A step is
done when `bun test` passes and `bun run typecheck 2>&1 | grep '^src/'`
is empty.

## Project plans (MS Project support)

Design: [`projects/DESIGN.md`](projects/DESIGN.md) · Guide: [`projects/GUIDE.md`](projects/GUIDE.md)

| # | Step | Status |
| --- | --- | --- |
| 0 | Git, baseline commit, design and backlog | done |
| 1 | Model (`types.ts`) and engine (`project.ts`): calendar, outline, scheduling, critical path, CSV; tests | done |
| 2 | MS Project XML (`xml.ts`, `mspdi.ts`): read and write, round-trip tests | done |
| 3 | Gantt renderer (`gantt.ts`) and the `project` block wired through document, markup, normaliser, copy, Word; tests | done |
| 4 | Block on the page: preview, bar, insert menu | done |
| 5 | Files: `tools/mpp` (MPXJ), open/import/save/save-as/export (XML, Excel, CSV, PDF, SVG) over RPC | done |
| 6 | Planner mode: grid, interactive chart, details, resources, calendar | done |
| 7 | Drag and drop (files onto the window, bars, links, rows) and keyboard | done |
| 8 | Docs: guide, README, ARCH.md; verify against a real `.mpp` | done |

### Planner look and feel (step 6/7 checklist)

Everything the stand-alone PlanProiect Gantt page had, plus what
Microsoft Project users reach for:

- [x] Phase colours: each top-level phase has its own colour; a legend under the bar jumps to a phase
- [x] Sticky task table on the left of the chart, synchronised scrolling
- [x] Zoom: Day / Week / Month, keeping the centre of the view
- [x] Today (status date) line, and a Today button that scrolls to it
- [x] Dependency arrows; the selected task's links highlighted
- [x] Critical path toggle: critical bars outlined red, the rest dimmed
- [x] Filter box: tasks by name or WBS, ancestors kept for context
- [x] Click a task: its predecessors and successors highlighted, details strip with clickable links
- [x] Hover tooltip on bars: name, dates, duration, critical
- [x] Expand all / Phases only, carets on summaries, Alt ← / → on a row
- [x] Weekends and holidays shaded
- [x] MS Project: Task sheet columns (ID, mode, WBS, name, duration, start, finish, predecessors, resources, % complete)
- [x] MS Project: summary brackets, milestone diamonds, progress fill, baseline bars, slack
- [x] MS Project: Timeline strip across the top showing the whole plan and the visible window
- [x] MS Project: Resource sheet, Calendar & project information
- [x] MS Project: task information panel — general, predecessors (type, lag), resources (units), advanced (constraint, mode), notes
- [x] MS Project: Network diagram view (boxes and arrows, by link order)
- [x] MS Project: Calendar view (month grid of task bars)

## Project plans, round two

The items that were under *Later*, one commit each.

| # | Step | Status |
| --- | --- | --- |
| 9 | Scheduler on working time: hour-level durations and start/finish times, per-task calendars | done |
| 10 | Deadlines: marker on the chart, missed-deadline warnings, in XML/Excel/CSV | done |
| 11 | Split tasks: gaps inside a task, drawn as segments | done |
| 12 | Recurring tasks: a summary with generated occurrences, editable rule | done |
| 13 | Resource usage view (work per resource per period) and over-allocation warnings on tasks | done |
| 14 | Import task lists from Excel (`.xlsx`) | done |
| 15 | Docs for all of the above | done |

## Round three: MS Project round trips, pictures of every view

| # | Step | Status |
| --- | --- | --- |
| 16 | MS Project XML written in the schema's element order (checked by test), splits as Project's time-phased work, recurring rule in Text30, finish constraints at day end; MPXJ as a second opinion in the tests | done |
| 17 | PNG and SVG of every view: Gantt chart, Timeline, Network diagram, Calendar, Resource usage | done |
| 18 | Docs | done |

## Later

- Real `.mpp` writing via Aspose.Tasks, if a licence is ever bought:
  The `writeProject` handler (`native/src/rpc/`) is the one place it would go.
- Resource calendars and resource levelling.
- Costs and earned value.
