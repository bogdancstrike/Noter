# Project plans in Noter — design

This document describes how Noter opens, edits and writes project plans
(Microsoft Project `.mpp` and friends). It is the reference for the code
under `src/shared/project*.ts`, `src/shared/gantt.ts`,
`src/shared/mspdi.ts`, `src/mainview/planner*.ts`, `src/bun/projectfiles.ts`
and `tools/mpp/`. The step-by-step build is tracked in
[`../BACKLOG.md`](../BACKLOG.md); how to *use* it is in
[`GUIDE.md`](GUIDE.md).

## 1. Goals

- Open `.mpp` files (and the other formats MPXJ reads) and see them as an
  interactive Gantt chart.
- Edit the plan the way Microsoft Project edits one: an outline of tasks,
  durations, dependencies, constraints, resources, a working calendar, a
  critical path, and dates that recalculate when something changes.
- Write the plan back out in a form Microsoft Project opens without loss,
  and to Excel, CSV and PDF.
- Keep Noter's own model: **a note is one HTML file**, a plan is a
  **block** inside a note, and opening it is a **mode**, not a separate
  window — exactly how a diagram block and the diagram studio work.

## 2. Non-goals, and one hard limit

- **Writing binary `.mpp` is not possible with open-source software.**
  Microsoft never published the format; MPXJ, the reference library,
  reads it but does not write it. The only writer is the commercial
  Aspose.Tasks. Noter writes **MS Project XML (MSPDI)** instead — the
  format Microsoft Project itself offers under *Save as → XML*. Project
  opens it directly, with tasks, outline, links, lags, constraints,
  calendars, resources, assignments and progress intact. Open it in
  Project and *Save as* `.mpp` there if a binary file is required.
- No resource calendars, resource levelling, cost accounting or earned
  value. Resource rates and costs read from a file are not kept.
- MS Project XML is written to Microsoft's schema (`mspdi-schema.ts`
  holds the element order of every element written, taken from the JAXB
  classes MPXJ generates from `mspdi_pj15.xsd`; `toMspdi` builds every
  element through `el()`, which sorts children into that order and
  refuses names the schema does not have). Splits go out as the
  assignment's time-phased work (worked stretches and zero-work pauses,
  on resource -65535 when nobody is assigned), as Project writes them;
  a recurring task's rule goes in custom field Text30. Both read back.

## 3. Where things live

```
src/shared/types.ts        ProjectBlock, Project, ProjectTask, … (the model)
src/shared/project.ts      factories, calendar arithmetic, outline, scheduling,
                           critical path, CSV — DOM-free, tested
src/shared/mspdi.ts        MS Project XML: read and write — DOM-free, tested
src/shared/mspdi-schema.ts the schema's element order, for the writer
src/shared/pictures.ts     every view as one SVG, for PNG/SVG exports
src/shared/xml.ts          a small, strict-enough XML reader for the above
src/shared/usage.ts        hours per resource per day, over-allocation (Resource Usage)
native/src/importxlsx.rs   an .xlsx task sheet as rows of text (import)
src/shared/gantt.ts        Gantt chart as SVG — one renderer for the block
                           preview, the planner, the saved file and the PDF
src/shared/blocks.ts       printed markup for the block (paginated chart)
src/shared/serialize.ts    normalizeProject — every field read from disk
src/bun/projectfiles.ts    open/import/export of project files, MPXJ bridge
src/bun/xlsx.ts            Excel workbook writer (on top of bun/zip.ts)
tools/mpp/                 uv project: MPXJ (Java) → MSPDI converter
src/shared/planviews.ts    Network diagram and Calendar views as SVG
src/mainview/planner.ts    the planner mode: bar, views, sheet, chart, task form, keys
src/mainview/plannerops.ts operations on the open plan (one undo step each)
```

## 4. The model

```ts
interface ProjectBlock { kind: "project"; id; caption; project: Project }

interface Project {
  name: string;
  start: string;            // ISO date, the project start
  statusDate: string | null;// "today" line; null = the real today
  calendar: ProjectCalendar;
  tasks: ProjectTask[];     // flat, in outline order; nesting is `level`
  resources: ProjectResource[];
  view: ProjectView;        // how the chart is shown and printed
}

interface ProjectTask {
  id; uid;                  // uid is the MS Project UID, kept for round trips
  name; level;              // 1 = top level
  mode: "auto" | "manual";
  start; finish;            // ISO dates; stored, so a reader needs no engine
  duration;                 // working days; 0 = milestone
  milestone: boolean;
  percent;                  // 0..100
  constraint: { type: ConstraintType; date: string | null };
  links: ProjectLink[];     // predecessors: { taskId, type, lag }
  assignments: { resourceId, units }[];
  notes; color;             // color "" = the phase colour
  baseline: { start, finish } | null;
}
```

A task is a **summary** when the next task in the list is deeper than it.
That is computed, never stored, which is what lets indent and outdent be
a change to one number.

`start`/`finish` are stored even for auto tasks so that a saved file is
self-describing and the printed chart never needs to run the scheduler.

## 5. Working time

Dates are ISO `YYYY-MM-DD` strings, handled as UTC day numbers so no
time zone can shift them. A working day is one whose weekday is ticked
in a calendar's `workDays` (Sunday first, as MS Project numbers them)
and that is not in its `holidays`.

A task also has a **time** at each end: `startOffset` and `finishOffset`
are fractions of a working day (0 and 1 for a whole-day task). On the
standard 8-hour day they map onto 08:00–12:00 and 13:00–17:00; a longer
day runs straight from 08:00, and 24 hours from midnight
(`offsetToMinutes` / `minutesToOffset`). Durations and lags are in the
plan's working days, so hours are fractions: 4h is 0.5 on an 8-hour day.

The scheduler works in **moments** — a day number plus minutes ÷ 1440,
real clock time — and each calendar has a **clock** (`Clock`) that turns
a moment into a position in that calendar's working time (working days
from an anchor, fractions included) and back: `startAt` for where
something starts, `endAt` for where it ends (a whole day ends at that
day's end, not at the next one's start). In working time every rule is
addition. Tasks on different calendars meet in moments, which is what
makes a 24-hour task hand over to a day shift at the right hour.

A plan picks its engine (`project.scheduler`): **working time** (`time`,
the default, all of the above) or **whole days** (`days`, the original
scheduler kept as `scheduleByDays`: the plan's calendar only, durations
and lags rounded up to days). The tests hold the two to the same dates,
slack and critical path on whole-day plans.

A plan holds dates from 1900-01-01 to 2100-12-31 (`limits.ts`). A date
outside them is refused where it is typed; in a file it is brought back
to the limit, or dropped where it stands for "no date" (0001-01-01,
9999-12-31), and the planner says how many on
opening, for a note of its own too; days off outside the range are left
out. The file keeps its dates until it is saved. Tasks that would run past the end
stop on the last day, and the plan warns how many did.

## 6. Scheduling

`schedule(project)` runs after **every** edit (inside the same undo step):

1. **Forward pass** over leaf tasks in dependency order (topological;
   a cycle is refused whatever change would make it: a link, a move
   under another summary, an indent).
   For an **auto** task the earliest start is the project start, raised by
   each predecessor link, in the task's own working time:

   | Link | Rule (pred → succ) |
   | --- | --- |
   | FS | succ starts where pred ends, + lag (a whole day: the next working day) |
   | SS | succ starts no earlier than pred start + lag |
   | FF | succ finishes no earlier than pred finish + lag |
   | SF | succ finishes no earlier than pred start + lag |

   A milestone placed by an end (after a task) sits at that day's end;
   one placed by a start, at the day's start. A task's span is its work
   plus its **splits** (pauses after so much work), so a split moves the
   finish out and what follows with it.

   then by its constraint: *Start no earlier than* raises it, *Must start
   on* pins it, *Finish no earlier than* raises the finish, *As soon as
   possible* does nothing. A **manual** task keeps the dates it was given
   — that is what manual means in MS Project too — but still counts as a
   predecessor for others.
2. **Roll-up**: a summary starts at its earliest child and finishes at its
   latest; its duration is the working days between, and its percent is
   the duration-weighted mean of its children.
3. **Backward pass** for slack: late finish of a task is the project
   finish, pulled in by every successor and by its **deadline**; total
   slack is late finish − early finish in working days. **Critical** =
   slack ≤ 0, so a missed deadline (negative slack) is critical. A
   summary is critical when any child is, and late when any child is.

**Recurring tasks** are a summary holding the rule (`recurrence`) and one
task per occurrence, each held to its day with *start no earlier than*;
changing the rule makes the occurrences again (`regenerateRecurring`),
reusing the ones that stay.

**Resource usage** (`usage.ts`) counts the hours each task works on each
day from its own calendar and splits; a work resource is over-allocated
on a day when it has more hours than max units × the plan's working day.

Dragging an auto task's bar sets a *Start no earlier than* constraint at
the drop date — the same thing MS Project does.

## 7. The Gantt renderer (`gantt.ts`)

One function, `renderGantt(project, options)`, returns SVG. Options pick
the scale (`day`, `week`, `month`), the table columns, the row range (for
paging in print), whether to draw links / critical path / baseline /
status line, and `interactive`, which only adds `data-*` ids and
invisible hit targets — the drawing itself is identical, the same rule
`render.ts` follows for diagrams. The planner draws the same parts a
stretch of rows at a time (`planChart`): only the rows in view.

Drawn: a header with two tiers (months over weeks or days), shaded
non-working days, a status line, a table of columns at the left, summary
brackets, task bars with a progress fill, milestones as diamonds,
finish-to-start/… link arrows routed with an elbow, critical bars and
links in red, and baseline bars as a thin grey line under each bar.

## 8. Files

| Direction | Format | How |
| --- | --- | --- |
| open | `.mpp` `.mpt` `.mpx` `.xer` `.pmxml` `.pp` `.pod` `.gan` `.planner` … | `tools/mpp` (MPXJ) converts to MSPDI, then `mspdi.ts` reads it |
| open | `.xml` (MS Project XML) | `mspdi.ts` directly — no Java needed |
| open | `.csv` (task list) | `project.ts` `projectFromCsv` |
| open | `.xlsx` `.xlsm` (task list) | `native/src/zip.rs`, `importxlsx.rs`, then `projectFromRows` — the CSV reader's columns, nesting from a level/WBS column or Excel's row grouping |
| save | `.noter.html` | the ordinary note; the plan rides in the document JSON |
| save | `.xml` (MSPDI) | `mspdi.ts` `toMspdi` — Ctrl S writes it back if the note came from one |
| export | `.xlsx` | `bun/xlsx.ts`: Tasks, Resources, and Calendar sheets |
| export | `.csv` | `project.ts` `projectToCsv` |
| export | `.pdf` | the note through WeasyPrint, the chart paginated by `blocks.ts` |
| export | `.svg` `.png` | any view (Gantt, Timeline, Network, Calendar, Usage) via `pictures.ts`; PNG drawn by the view (`raster.ts` `svgToPng`), written by `exportImage` |

A note opened from a project file is a new note with one landscape page
holding the plan. Saving it asks where; the format defaults to the one it
came in (MS Project XML when it came from `.mpp`, since `.mpp` cannot be
written). A note opened from `.xml` remembers its path and format, so
Ctrl S writes the XML back in place. When the note holds more than the
plan, saving as XML says so: only the first plan goes into the XML.

### The MPXJ bridge

`tools/mpp/mpxj_view.py FILE` prints what MPXJ reads from a file as JSON;
the tests use it as a second opinion on Noter's XML.

`tools/mpp` is a uv project, like `tools/pdf`. `convert.py IN OUT.xml`
reads anything MPXJ's `UniversalProjectReader` knows and writes MSPDI.
MPXJ is Java, so a JDK or JRE (11+) must be on `PATH`. The Bun side tries
the project's `.venv` first, then `uv run`, and reports what is missing
in plain words if neither works. Dropped files have no path, so their
bytes are written to a scratch file first.

## 9. The planner

`#planner` in `index.html`, shown over the document while a project block
is open (`state.plan.blockId`). Layout:

```
┌ bar: name · [Gantt|Network|Calendar|Resources|Usage|Project] tabs ·               ┐
│      Undo Redo │ Discard Save Export ▾ │ Shortcuts F1 │ Done                       │
├ toolbar: Add task Milestone Recurring │ ← → ↑ ↓ Outline ▾ │ Link Unlink Split │   ┤
│          Delete ……… Day/Week/Month Critical Links Baseline ▾ Today │ filter Details│
├ Timeline strip: phases in lanes, milestones, today, the visible window ────────────┤
├ Timeline strip: phases in lanes, milestones, today, the visible window ────────────┤
├ legend: a chip per phase, 16 and "+N more" ────────────────────────────────────────┤
│ sheet header (HTML)               ║ chart header (SVG, part "header")              │
│ sheet rows (HTML, editable cells) ║ chart rows (SVG, part "body", interactive)     │
├ task form: heading + facts · schedule · dependencies · resources and limits ───────┤
└─────────────────────────────────────────────────────────────────────────────────────┘
```

The bar is the same on every view; each view has its own toolbar row
(the Gantt chart's above, the calendar's month arrows, the usage zoom).
Toolbars and the tabs are one Tab stop each with arrow keys inside
(roving focus); the sheet and chart together are an ARIA treegrid whose
active row is the pick; the chart is `aria-hidden`, the sheet says it
all. Styles are in `planner.css`, on index.css's theme variables, with
the paper (sheet, chart) white in either theme.

The chart body is the one scroller; the chart header and the sheet
follow its scroll. Pointer work mutates nothing until the button comes
up: the dragged pieces are moved with a transform, then one operation
runs.

Every change is one call through `plannerops.ts`, which wraps it in
`edit()` and re-runs `schedule()`, so undo restores exactly what was on
screen. Pointer work on the chart: drag a bar to move it, drag its right
end to change the duration, drag its progress handle to set % complete,
drag from a bar's end onto another bar to link them; click a link to
select it, Delete removes it. Grid rows drag by their grip to reorder
(the whole subtree moves). Keys follow MS Project where it has one:
Insert/Enter add, Delete removes, Alt Shift → / ← indent and outdent,
Alt Shift ↑ / ↓ move, F2 renames, Ctrl F2 links the selected tasks.
