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

Everything about plans is in the **Project** menu in the title bar.
Any of these works:

- **File → Open note** (or `Ctrl O`) and pick an `.mpp`, `.xml`, `.csv`
  — or several at once; each opens in its own tab.
- **File → Open a project file (.mpp, .xml, .csv …)**, which filters
  the panel to plans.
- **Drag the file onto the window.**
- **Insert → Project plan from a file…** puts the plan into the note
  you are in, at the caret, instead of opening a new note.
- **File → New project plan** (`Ctrl Shift N`, also first in the
  **Project** menu) starts an empty plan in a tab of its own, straight
  in the planner, with one task to type over; **New project plan from an
  example** starts from a small worked plan instead.
- **Insert → Project plan** puts a plan into the note you are in.

An Excel task list (`.xlsx`) opens the same way: Noter's own export,
Project's *Export to Excel*, or any sheet with at least a task-name
column. Columns are found by their headings (Name, Duration, Start,
Finish, Predecessors, Resource Names, % Complete, Outline Level or WBS,
Deadline, Notes — English or Romanian); without a level or WBS column,
Excel's own row grouping says what nests under what.

The Open panels filter by type: the project panel shows `.mpp`, `.mpt`,
`.mpx`, MS Project `.xml`, `.xer`, `.pod`, `.gan`, `.xlsx` and `.csv`
(with *All files* one choice away), and **File → Open** shows notes and
plans together.

**From the desktop.** `scripts/install-desktop.sh` (once, no root) puts
Noter in the applications menu and makes `.mpp`, `.mpt`, `.mpx` and
`.noter.html` open in it with a double-click — in a new tab of the
window already open, or starting Noter if it is not running. Noter is
also offered under *Open with* for `.xer`, `.pod` and `.gan`.
`scripts/install-desktop.sh --remove` takes it out again.

A plan opened from a file becomes a note with one landscape page holding
it. Everything MPXJ reads opens: `.mpp` `.mpt` `.mpx`, Primavera `.xer`
and `.pmxml`, Asta `.pp`, ProjectLibre `.pod`, GanttProject `.gan`,
Planner, Phoenix and more.

Dates come in exactly as Project had them: manually scheduled tasks keep
their dates, a manual summary keeps its own span, and an auto task that
Project held somewhere is held there. A plan holds dates from 1900 to the
end of 2100: one outside that is brought back to the limit (a day off is
left out), and Noter says how many when it opens the file or the note. The
file keeps the old dates until you save it.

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
views as tabs, **Undo** and **Redo**, **Discard changes**, **Save** (with
an orange dot while there are unsaved changes), **Export**, **Shortcuts**
(`F1`) and **Done** (or `Esc`). The bar is the same on every view; what
belongs to one view is on that view's own toolbar. Everything you do is on the note's undo stack: the buttons,
`Ctrl Z` and `Ctrl Shift Z` all step through it, and undoing back to what
was saved clears the unsaved dot.

**Discard changes** (also *File → Discard changes*) asks first, then puts
the plan back as it was last saved — or as it was opened, for a plan not
saved yet. That is one more step on the undo stack, so Undo brings the
changes back if it was a mistake.

### Gantt chart

The task sheet on the left, the chart on the right; they scroll as one,
the dates stay pinned at the top, and the bar between them drags to
widen the sheet.

Above the chart:

- **The toolbar**, in groups: **Add task**, Milestone, Recurring (a new
  task or milestone has its name ready to type over); Outdent, Indent,
  move up and down, **Outline**; Link, Unlink, Split; Delete. Then the
  view — Day / Week / Month, **Critical path**, **Links**, **Baseline**
  (set it, show it, clear it), **Today** — the **filter** box (tasks by
  name or WBS number; their summaries stay for context) and **Details**.
  On a narrower planner the less-used buttons fold to their icons; each
  still says its name and key in its tooltip.
- A new plan shows **Add the first task** over the empty sheet, and the
  sheet always ends in an **Add task** row that adds one at the end.
- **Outline** folds and unfolds: *Fold selected* (the picked summaries,
  or the summaries the picked tasks are in), *Unfold selected* (all levels
  under them), *Fold all*, *Unfold all*, and *Show level 1, 1–2, 1–3 …*
  as Project's Show Outline Level. The same entries are on the right-click
  menu; the keys are Project's: `Alt Shift −` folds, `Alt Shift =`
  unfolds, `Alt Shift *` shows everything.
- **The Timeline**: the whole plan in one strip — phases as coloured
  blocks (in lanes where they overlap), milestones as diamonds, today as
  a line, and a frame round the stretch the chart is showing. Click it
  to scroll the chart there. Phases that find no room in its three lanes
  are counted beside it ("+12 more"); the chart below shows them all.
- **The legend**: one colour per phase. Click a phase to jump to it. A long
  list shows the first 16, and "+N more" shows the rest.

**The task sheet** has Project's columns: ID, mode (a pin marks a
manually scheduled task), Task Name, Duration, Start, Finish,
Predecessors, Resource Names, % Done.

- Click a row to pick it, `Ctrl`-click to add to the pick, `Shift`-click
  for a run.
- Double-click a cell, press `F2` or `Enter`, or **just start typing**
  to edit. `Enter` saves and moves down, `Tab` moves to the next column,
  `Esc` gives up.
- Durations read as Project reads them: `5`, `5d`, `2w`, `16h`, `1h30m`,
  `0` for a milestone. Dates: `2026-10-19` or `19.10.2026`, from 1900 to
  the end of 2100; one outside that is refused, with the reason beside the
  field. Tasks that would run past 2100 stop there, and a line over the
  sheet says how many.
- Predecessors are row numbers, with a type and lag when they are not a
  plain finish-to-start: `3, 5SS+2d, 7FF-1d`.
- Resource Names: `Ana, Dan[50%]`. A name nobody has yet becomes a new
  resource.
- **Drag a row** — from anywhere on it, or its ⠿ handle — to move it with
  its subtasks, as pages move in the sidebar: the top of another row puts
  it before that task, the bottom after it, the middle *into* it as its
  last subtask (at any depth). A line (or a box, for into) and a label
  — *Before “Design”*, *Into “Backend”* — show where it lands; over its
  own subtasks it turns red, *Can't go here*. The dragged rows fade, the
  sheet scrolls by itself near its top and bottom, holding over a folded
  summary unfolds it, and `Esc` gives up. Pick several rows first
  (`Ctrl`-click, `Shift`-click) to move them together. Each drop is one
  undo step; links stay and the dates are worked out again.
- **Right-click** a row (or a bar in the chart) for the task menu: open
  details, rename, insert above or below, add a subtask, indent, outdent,
  move, outline, convert to a milestone, *Link to…* (by type, then pick the
  task), set progress, priority, assign, colour, scheduling, duplicate,
  copy, cut, paste, delete (asking first when subtasks would go too). With
  several rows picked it acts on all of them (and *Link in a chain*). A bar
  adds *Remove dependency*; a link has its own menu (type, lag, remove);
  empty space offers new task, paste, zoom, today and the view; a column's
  heading sorts by it (within each summary), hides it or picks the columns.
  The menu key or `Shift F10` opens the picked row's menu.
- **Dates from a calendar.** Editing a Start or Finish cell drops a month
  calendar down beside it — days off shaded, today ringed, and the times
  of the working day when the plan works in hours. Pick a day, or keep
  typing. Every date in the task form and on the Project tab (start,
  finish, constraint, deadline, project start, status date, days off) has
  the same calendar behind its button. Arrows move a day, Page Up and
  Page Down a month, Enter picks, Esc closes.

**The chart**:

| Do this | To |
| --- | --- |
| Drag a bar | Move the task. An auto task gets a *start no earlier than* constraint, as in Project; a manual one simply moves |
| Drag a bar's right end | Change its duration |
| Drag a bar's left end | Change its start, keeping its finish |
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
start on …) and notes. Its heading gives the task's number and name, then
its WBS, length, and slack, or says it is critical; the × beside them
hides the form.

### Hours, times of day and calendars

Durations and lags can be hours and minutes as well as days: `4h`,
`90m`, `1.5d`, `+2h`. A task of half a day ends at 12:00 and the next
one starts at 13:00; Start and Finish show and take a time when there is
one (`2026-10-19 13:00`). The bars are drawn to the hour at the Day zoom.

**Calendars.** Besides the plan's own, a plan can have other calendars —
a 24-hour shift, a short week — made on the **Project & calendar** tab
(*+ Copy of this*, *+ 24 hours*, rename, remove; each with its own
working days, hours and holidays). A task works to the one picked in its
**Calendar** field. Durations stay in the plan's days (8h), so one day
on a 24-hour calendar takes eight hours of it; links between tasks on
different calendars meet at the right hour.

**Engine.** *Project & calendar → Scheduler* chooses **Working time**
(all of the above) or **Whole days (classic)**: the original scheduler,
whole days on the plan's calendar only. Both give the same dates on a
plan in whole days.

### Deadlines

A task's **Deadline** (in its details) is the day it should be finished
by. It does not move the task — as in Project, it shows as a green arrow
on the chart and pulls in how late the task may finish. Miss it and the
arrow turns red, the task gets a warning, goes critical (negative slack),
and its summary is flagged too. The statistics count missed deadlines.

### Split tasks

A task can pause in the middle: arm **Split** in the toolbar and click
its bar where the pause should start (snapped to whole days, or to the
hour at the Day zoom), or use *Split in the middle* in its details. The
pieces are drawn joined by a dotted line; the duration stays the work,
and the finish (and what follows) moves out by the pause. Each split is
listed in the details — *after* how much work, *pause* for how long —
to edit, or × to join the task up again.

### Recurring tasks

**Recurring** in the toolbar makes a task that repeats — a weekly sync,
a monthly report: name, duration of each (`1h`), daily (working days),
weekly on chosen days, or monthly on a day of the month, every so many,
from a date, for a number of times or until a date. A preview says how
many and when. It becomes a summary (with a repeat icon) and one task per
occurrence, each held to its day. **Edit recurrence** in the summary's
details changes the rule and makes the occurrences again; ones that stay
keep their progress and notes.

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
and max units, then how many tasks each has, its work in hours, and its
peak load. A resource booked past its max units on any day is flagged
**over-allocated**, with the day.

### Usage

Project's **Resource Usage**: each resource with its tasks under it, and
the hours of work in each day, week or month (the zoom buttons choose).
Periods where a person has more work than time are red. Hours come from
each task's own calendar and splits, so a four-hour job books four hours.
Click a task to see it in the Gantt chart. A task that works an
over-booked person on one of their busy days gets a warning in the task
sheet, and the statistics count the over-allocated resources.

### Project & calendar

The plan's name, start date and status date (blank means today; it is
where the today line is drawn), the facts from the original file
(author, company …), the statistics — start, finish, duration, tasks,
critical tasks, % complete, and the variance against the baseline when
one is saved — and the working calendar: which weekdays are worked, how
many hours a day, and holidays.

## Keys

All of these are in the app: **Shortcuts** in the planner's bar, or `?` or
`F1` in the planner, lists the planner's shortcuts (and, one click on,
all of Noter's); **View → Planner keyboard shortcuts** does the same.

Everything in the planner can be reached without the mouse. `Tab` goes
from the view tabs to the bar's buttons, the toolbar, the filter and the
task sheet; inside a toolbar or the tabs, `←` and `→` move along it and
`Enter` or `Space` presses. Menus (Export, Outline, Baseline) open with
`Enter` or `↓` and are walked with the arrows. The task sheet is one
stop: the arrows move the pick in it, and a screen reader reads each
task, its level, and whether it is folded. In a Start or Finish cell,
`Alt ↓` goes into the calendar beside it.

| Key | Does |
| --- | --- |
| `Insert` (`Shift Insert`) | New task (milestone) under the picked one |
| `Delete` | Delete the picked tasks, or the picked link |
| `Alt Shift →` / `←` | Indent / outdent |
| `Alt Shift ↑` / `↓` | Move up / down among its siblings |
| `Alt →` / `←` | Unfold / fold a summary |
| `Ctrl D` | Duplicate the picked tasks with their subtasks |
| `Ctrl C` / `Ctrl X` / `Ctrl V` | Copy, cut, paste tasks (after the pick) |
| Menu key, `Shift F10` | The picked task's menu |
| `↑` `↓` (`Shift` to extend), `Home`, `End` | Move the pick |
| `F2`, `Enter`, or any letter | Edit the name |
| `Ctrl F2` / `Ctrl Shift F2` | Link the picked tasks in order / unlink them |
| `Ctrl F` | Filter |
| `Ctrl +` / `Ctrl −` | Zoom in / out |
| `Ctrl A` | Pick every visible task |
| `Esc` | Disarm Split, drop the pick, then close the planner |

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

### Working back and forth with Microsoft Project

The MS Project XML Noter writes follows Microsoft's own schema element
for element, in the order Project checks when it opens a file, and it
carries everything a plan in Noter holds:

| In Noter | In the XML |
| --- | --- |
| Tasks, outline, WBS, manual/auto, durations in days or hours, start and finish times | Task fields, Project's own |
| Links with type and lag (days or hours) | PredecessorLink |
| Constraints (finish ones at the end of their day), deadlines, notes, % complete, baseline | Task fields |
| Calendars: working week, hours, holidays; each task's calendar | Calendars, CalendarUID |
| Resources, assignments with units | Resources, Assignments |
| Split tasks | Time-phased work on the assignment, the way Project stores splits |
| Recurring tasks | The summary marked Recurring, the occurrences as tasks, and the rule in custom field **Text30** ("Noter recurrence") so it comes back |

So the round trip is: open the `.mpp` in Noter (or Project's own XML),
work on it, save as MS Project XML, open that in Project — and the other
way. To hand someone an `.mpp`, open the XML in Project and *Save as*.

Noter's tests hold this to account: every element of a file using all of
the above is checked against the schema's order, and MPXJ — the library
other Project-compatible tools use — reads Noter's files back with the
same dates, links, calendars, deadlines and splits.

## Pictures

Every view of a plan exports as **PNG** (twice its size on screen, for
slides, mail and chat) or **SVG** (a drawing that stays sharp at any
size, for print and documents):

| View | What the picture shows |
| --- | --- |
| Gantt chart | The whole plan in one picture, as it is shown: zoom, table columns, folded phases, critical path, links, baseline, and the filter when the planner has one |
| Timeline | The plan on one line: phases in lanes, milestones, months, today, start and finish |
| Network diagram | The task boxes in link order, critical chain in red when that is on |
| Calendar month | The month the Calendar tab shows |
| Resource usage | Hours per person per day, week or month (the zoom), over-booked periods in red |

From the planner's **Export** menu (each view as PNG or SVG, or *Picture
of any view…*), from **Picture** on the plan block's bar, or from
**File → Export a picture of a plan**.

## What is not there (yet)

No resource calendars, no levelling, no costs. See the *Later* list in
[`../BACKLOG.md`](../BACKLOG.md).
