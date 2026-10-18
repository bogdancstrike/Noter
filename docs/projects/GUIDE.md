# Working with project plans

Noter opens Microsoft Project files, shows them as an interactive Gantt
chart, lets you edit them the way Project does, and writes them back out
for Project, Excel, or paper. A plan is a block in a note, like a
diagram: it sits on a page, prints with it, and opens into a full-window
**planner** when you want to work on it.

How it is built is in [`DESIGN.md`](DESIGN.md).

## Setting up, once

`.xml` (MS Project XML) and `.csv` plans need nothing. Binary project
files — `.mpp` above all — are read with [MPXJ](https://www.mpxj.org),
which is Java:

```
java -version            # needs 11 or newer; install a JDK or JRE if missing
cd tools/mpp && uv sync  # sets up the reader
```

If either is missing, opening an `.mpp` says which in plain words.

## Opening a plan

Any of these works:

- **File → Open note** (or `Ctrl O`) and pick an `.mpp`, `.xml`, `.csv`
  — or several at once; each opens in its own tab.
- **File → Open a project file (.mpp, .xml, .csv …)**, which filters
  the panel to plans.
- **Drag the file onto the window.**
- **Insert → Project plan from a file…** puts the plan into the note
  you are in, at the caret, instead of opening a new note.
- **Insert → Project plan** starts a fresh one from a small worked plan.

A plan opened from a file becomes a note with one landscape page holding
it. Everything MPXJ reads opens: `.mpp` `.mpt` `.mpx`, Primavera `.xer`
and `.pmxml`, Asta `.pp`, ProjectLibre `.pod`, GanttProject `.gan`,
Planner, Phoenix and more.

Dates come in exactly as Project had them: manually scheduled tasks keep
their dates, a manual summary keeps its own span, and an auto task that
Project held somewhere is held there.

## The plan on the page

The block shows the plan's facts (tasks, start → finish, working days,
% done, critical tasks), the chart as it prints, and a bar:

| Control | What it does |
| --- | --- |
| **Open planner** | Opens the plan to edit (or double-click the chart) |
| **Day / Week / Month** | The time scale |
| **Critical path** | Tasks that decide the finish date, in red |
| **Links** | Arrows between linked tasks |
| **Baseline** | Grey bars under each task where the saved baseline had it |
| **Columns** | Which columns the table at the left shows |
| **Phases only / Expand all** | Fold every phase to its summary row |

Click a summary's caret in the chart to fold it right there.

## The planner

The bar across the top holds the plan's name (click to rename), the
views, the time scale, **Critical path**, **Links**, **Baseline**,
**Today**, **Export** and **Done** (or `Esc`). Everything you do is on
the note's undo stack: `Ctrl Z` and `Ctrl Shift Z` work as anywhere else.

### Gantt chart

The task sheet on the left, the chart on the right; they scroll as one,
the dates stay pinned at the top, and the bar between them drags to
widen the sheet.

Above the chart:

- **The toolbar**: + Task, + Milestone, Delete, Outdent, Indent, move
  up and down, Link, Unlink, Phases only, Set or Clear baseline, and the
  **filter** box (tasks by name or WBS number; their summaries stay for
  context).
- **The Timeline**: the whole plan in one strip — phases as coloured
  blocks (in lanes where they overlap), milestones as diamonds, today as
  a line, and a frame round the stretch the chart is showing. Click it
  to scroll the chart there.
- **The legend**: one colour per phase. Click a phase to jump to it.

**The task sheet** has Project's columns: ID, mode (a pin marks a
manually scheduled task), Task Name, Duration, Start, Finish,
Predecessors, Resource Names, % Done.

- Click a row to pick it, `Ctrl`-click to add to the pick, `Shift`-click
  for a run.
- Double-click a cell, press `F2` or `Enter`, or **just start typing**
  to edit. `Enter` saves and moves down, `Tab` moves to the next column,
  `Esc` gives up.
- Durations read as Project reads them: `5`, `5d`, `2w`, `16h`, `0`
  for a milestone. Dates: `2026-10-19` or `19.10.2026`.
- Predecessors are row numbers, with a type and lag when they are not a
  plain finish-to-start: `3, 5SS+2d, 7FF-1d`.
- Resource Names: `Ana, Dan[50%]`. A name nobody has yet becomes a new
  resource.
- Drag a row by its ID to move it and its subtasks; drop it further
  right to put it under the row above.

**The chart**:

| Do this | To |
| --- | --- |
| Drag a bar | Move the task. An auto task gets a *start no earlier than* constraint, as in Project; a manual one simply moves |
| Drag a bar's right end | Change its duration |
| Drag the small handle at the bottom of a bar | Set % complete |
| Drag the dot right of a bar onto another task | Link them, finish-to-start |
| Click a link | Pick it; `Delete` removes it |
| Double-click a link | Set its type (FS, SS, FF, SF) and lag |
| Double-click a bar | Open its details |
| Hover | Name, dates, duration, % done, slack or critical, resources |

The picked task's predecessors and successors are tinted, and its links
drawn in blue.

**The task form** under the chart (**Details** to show or hide) has
everything about the picked task: name, auto or manual, duration, start,
finish, % complete, milestone, bar colour; its predecessors with type
and lag, and its successors (click one to go there); its resources with
units; its constraint (as soon as possible, start no earlier than, must
start on …) and notes. The line at the top gives its ID, WBS, length,
and slack, or says it is critical.

### Network

A box per task, placed one column after the tasks it waits for, so the
plan reads left to right in the order work happens. With **Critical
path** on, the chain that decides the finish date is red. Double-click a
box to see the task in the Gantt chart.

### Calendar

A month at a time, the tasks as bars across their days, today ringed.
‹ and › step through the months.

### Resources

The resource sheet: name, type (work, material, cost), initials, group
and max units, then how many tasks each has, the work in person-days,
and its peak load. A resource booked past its max units on any day is
flagged **over-allocated**, with the day.

### Project & calendar

The plan's name, start date and status date (blank means today; it is
where the today line is drawn), the facts from the original file
(author, company …), the statistics — start, finish, duration, tasks,
critical tasks, % complete, and the variance against the baseline when
one is saved — and the working calendar: which weekdays are worked, how
many hours a day, and holidays.

## Keys

| Key | Does |
| --- | --- |
| `Insert` (`Shift Insert`) | New task (milestone) under the picked one |
| `Delete` | Delete the picked tasks, or the picked link |
| `Alt Shift →` / `←` | Indent / outdent |
| `Alt Shift ↑` / `↓` | Move up / down among its siblings |
| `Alt →` / `←` | Unfold / fold a summary |
| `↑` `↓` (`Shift` to extend), `Home`, `End` | Move the pick |
| `F2`, `Enter`, or any letter | Edit the name |
| `Ctrl F2` / `Ctrl Shift F2` | Link the picked tasks in order / unlink them |
| `Ctrl F` | Filter |
| `Ctrl +` / `Ctrl −` | Zoom in / out |
| `Ctrl A` | Pick every visible task |
| `Esc` | Drop the pick, then close the planner |

## Saving and exporting

| Command | Writes |
| --- | --- |
| **Save** (`Ctrl S`) | A plan opened from `.xml` goes back to that file. A note saves as itself |
| **Save as** | Choose **Noter note (.noter.html)** — everything — or **MS Project XML (.xml)** |
| **File → Export MS Project XML** | The plan, for Microsoft Project, ProjectLibre, GanttProject |
| **File → Export Excel workbook** | Tasks (real dates, phases grouped and foldable), Resources, Calendar |
| **File → Export CSV task list** | Project's columns, readable back in with Open |
| **File → Export SVG of a plan** | The whole chart as one drawing |
| **File → Export PDF** | The note, the plan printed a page-sized run of rows at a time |
| **File → Export Word document** | The chart as pictures and the tasks as an editable table |

The planner's **Export** button has the same list.

### About `.mpp`

Nothing open-source can *write* `.mpp`: Microsoft never published the
format, and the only library that writes it (Aspose.Tasks) is
commercial. So a plan opened from an `.mpp` saves as **MS Project XML**,
which Microsoft Project opens directly, with nothing lost — tasks,
outline, links and lags, constraints, manual scheduling, calendar and
holidays, resources and assignments, progress and baselines. If you need
a binary `.mpp` for someone, open the `.xml` in Project and *Save as*
`.mpp` there.

MS Project XML holds one plan and nothing else. When the note has more
in it, Noter says so once, and the rest of the note stays in the
`.noter.html` if you save that too.

## What is not there (yet)

Scheduling is in whole working days; hours and minutes are rounded up
to days on the way in. One calendar for the whole plan, no resource
calendars, no levelling, no costs. See the *Later* list in
[`../BACKLOG.md`](../BACKLOG.md).
