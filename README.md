# Noter

A desktop editor for notes made of words, diagrams and project plans. A
note is a stack of pages; a page is a stack of blocks — headings,
paragraphs, lists, tables, quotes, code — and any one of those blocks can
be a diagram you open in a full drawing studio, or a project plan you
open in a planner.

The planner works with **Microsoft Project** files: it opens `.mpp`
(and MS Project XML, Excel and CSV task lists, Primavera, ProjectLibre,
GanttProject), shows them as an interactive Gantt chart with Project's
own dates, lets you edit them the way Project does — outline, links,
constraints, calendars, resources, hours, deadlines, splits, recurring
tasks, critical path — and saves them as MS Project XML, which Project
opens without loss. See [Project plans](#project-plans-microsoft-project).

Every note saves as **one HTML file** with the document JSON embedded in
it — open it in any browser to read it, export it straight to PDF from
the app, open it in Noter to keep editing it. Pictures ride inside the
file, so there is still only ever one of them.

Built with [Electrobun](https://electrobun.dev) (Bun + a native webview),
no framework in the view, no runtime downloads in the saved file.

```
bun install
bun run dev        # run the app
bun run build      # package it
bun test           # the round-trip, drawing and layout tests

cd tools/pdf && uv sync   # once, for PDF export
cd tools/mpp && uv sync   # once, to open .mpp files (needs Java 11+)
scripts/install-desktop.sh   # optional: Noter in the app menu, .mpp opens on double-click
```

**Opening your first `.mpp`:** start Noter (`bun run dev`, or the built
app at `build/<platform>/Noter*/bin/launcher` started from the
repository folder), then **Project → Open a Microsoft Project file** and
pick the file. It opens as a landscape page with the Gantt chart; **Open
planner** (or a double-click on the chart) to edit it, **Project → Save
as MS Project XML** to hand it back to Microsoft Project.

Documentation lives in [`docs/`](docs/README.md): the guide to project
plans, their design, and the backlog.

The first run opens the sample note, so there is something to look at
before there is anything to save.

## Writing

| Block | What it is |
| --- | --- |
| **Heading** | Three levels. Headings become the page outline in the sidebar, and the contents list in a saved file. |
| **Text** | A paragraph. Bold, italic, underline, strikethrough, code, links. |
| **List** | Bullet, numbered, or a to-do list with ticks. `Tab` and `⇧ Tab` move an item through four levels of indent. |
| **Table** | Rows and columns you add and remove from the bar underneath, with an optional header row. |
| **Quote** | A pull quote. |
| **Code** | Monospaced, untouched — tabs insert spaces rather than moving the focus — with a language label. |
| **Divider** | A rule across the page. |
| **Diagram** | A drawing. See below. |
| **Picture** | An image. Drop a file on the block, paste one, or choose one — either way the bytes go into the note, so the file stays self-contained. Width as a share of the column, left/centre/right, an optional hairline frame, rounded corners, alt text and a caption. |
| **Sequence** | A UML sequence diagram: lifelines across the top, messages down the page. See below. |
| **Cover** | A front page: title, subtitle, and a row of labelled fields. It prints full bleed, with no running head and no page number. |
| **Contents** | A contents list. Gather it from the note's own pages and headings, or write the entries by hand; a blank page number is worked out by the printer, so it is right whatever the text does. |
| **Timeline** | A Gantt chart: named columns across the top, a bar per row, and a marker column for "you are here". |

Typing is what you would expect: `Enter` starts a new paragraph,
`Backspace` at the start of an empty block removes it and puts the caret
at the end of the one above, and `/` on an empty line opens the block
menu. `Ctrl B`, `Ctrl I` and `Ctrl U` format the selection. Anything
pasted in — from a browser, a word processor, anywhere — is reduced to
the same short list of tags the editor itself writes, so a note never
carries markup it cannot show you again later.

Select some words and a toolbar appears over them: bold, italic,
underline, strike, code and links, and three trays of swatches. **Text
colour** sets the words in one of nine colours (or back to the text's
own); **highlight** puts a highlighter-pen wash behind them; and **tag**
turns them into a label — a coloured ground and a slightly smaller
monospaced face, for a status, a version, a hostname. Clicking another
tag colour with the caret in a tag recolours it, and the tray's `×`
takes the tag off again. All three print exactly as they look on screen.

Each block has a handle in the margin: convert it to another kind, change
a heading's level or a list's style, duplicate it, copy or cut it, paste
what is on the clipboard below it, move it up or down, delete it. The
block clipboard belongs to the window rather than to any one note, so a
table copied here pastes into a note in another tab — with everything
inside it renamed on the way, so a copied drawing's links point at the
copy rather than back at the original. It holds a detached copy, and so
survives editing or closing the note it came from, and can be pasted as
many times as you like. Lists come as bullets, numbers, ticks, or plain — indented
lines with no markers at all. Tables come in four dresses: a **grid**, a
**records** table with a header band and banded rows, a borderless
**definitions** table, and **rows** with a bold first column.

Inside a table cell, where a whole block cannot go, a paragraph and an
indented sub-point still keep lines of their own — so a cell that was
written as prose plus a list still reads as prose plus a list.

A table has a grip at the head of every column and the start of every
row. Click one to pick that row or column (`Shift`-click to pick a run
of them), and `Ctrl C`, `Ctrl X`, `Ctrl D` and `Del` copy, cut, duplicate
and delete whole rows or columns; `Ctrl V` pastes after the pick.

What is copied keeps its shape until it lands, and then becomes whatever
the place holds:

| Copied | Pasted into a table | into a list | on a blank line, or below a block |
| --- | --- | --- | --- |
| rows | rows, below the caret's row | an item per row | a new table |
| columns | columns, right of the caret's column | an item per cell | a new table |
| list items | a row per item | items | a new list |
| blocks | a table's rows, a list's items, a row per paragraph | the same, as items | the blocks |
| a page | as blocks | as items | its blocks (in the sidebar: a new page) |

A table that is too narrow or too short for what arrives grows to fit.
The copy also goes to the system clipboard as tab-separated text and
HTML, so rows paste into a spreadsheet cell by cell — and cells copied
out of a spreadsheet and pasted into a table cell fill the table from
that cell on, adding rows and columns as they need to.

Everything with a handle can be dragged, too: a block by the grip in its
margin, rows and columns by theirs, a page by its row in the sidebar.
Drop a block between two others to move it, or on a page in the sidebar
to send it to the end of that page. Drop rows in another table, in a
list (they become items), or between blocks (they become a table of
their own). Drop a page between pages to reorder them, or into the open
page to pour its blocks in there. A drop moves; hold `Ctrl` or `Alt` to
copy instead. Every drop is one step on the undo stack.

The sidebar lists the pages, and under the open one, its headings and
diagrams. Pages can be renamed, duplicated, copied and pasted, reordered
and deleted from the same list.

## Printing

A note that is going to be printed carries its own page: **File → Page
setup** holds the paper size, the margins in millimetres, the running
head along the top of every sheet, the body font and size, and whether
pages are numbered. It is saved with the note, so the file prints the
same wherever it is opened.

Each page has a role, on its menu in the sidebar:

| Role | How it prints |
| --- | --- |
| **Body** | The ordinary case: running head, page number, and it counts. |
| **Front matter** | Headed but not numbered — a version history, a contents list — and the body starts again at page one after it. |
| **Cover** | The whole sheet, no head, no number, and it counts for nothing. |

A page can also be turned **landscape** on its own, for the one wide
table or chart in an otherwise upright document.

## Importing

**File → Import an HTML document** reads a page Noter did not write.
Sections become pages, headings and lists and tables become blocks, and
a cover, a contents list or a Gantt chart written in the usual way are
recognised as what they are. Dropping an `.html` file on the window does
the same thing.

`samples/` has a worked example: `sad.html` is a hand-written
architecture document, `sad.pdf` is what WeasyPrint makes of it, and
`bun scripts/convert-sad.ts` turns the first into `sad.noter.html` — a
note you can keep editing, which prints to the same 32 pages, page for
page.

## Diagrams

A diagram block shows the drawing, a caption, and a row of buttons for
the arrangements below. Open it — the button, or a double-click — and the
studio takes over the window: palette on the left, canvas in the middle,
inspector on the right.

It is a mode, not a separate window. The studio edits the block in place,
on the same undo stack as the words around it, so **Done** simply drops
you back on the page with the drawing already updated.

### What a diagram can hold

| Element | What it is |
| --- | --- |
| **Node** | A box with a heading, body text, an icon, or all three. Twenty-one shapes: rectangle, rounded, stadium, ellipse, circle, decision diamond, hexagon, parallelogram, database cylinder, document, note, cloud, no outline at all, and the eight BPMN adds below. |
| **Caption** | Free text on the canvas: size, weight, italics, alignment, colour. Prose belongs in text blocks; this is for labelling the drawing. |
| **Zone** | A semi-transparent region, always behind everything else — regions, subnets, swimlanes, "phase 2". Its label sits in a corner, or on a solid band across the top, the way a datacentre is boxed off. |
| **Entity** | A table in an entity relationship diagram: a name, an optional note under it for the table it maps to, and a row per field with its type, its key marker and whether it is required. The box is always exactly as tall as its field list. |
| **Link** | A line: between two boxes, from a box to a spot on the canvas, or floating free with nothing at either end. Straight, right-angled, curved or the lightning line a WAN circuit is drawn with; five dash patterns, thirteen ends including the crow's feet an ERD is read by, midpoints it can be dragged through, and a label in the middle. |
| **Legend** | The key to the drawing: one line per link style, drawn exactly as the links themselves are. It can fill itself in from the lines actually in use. |

### BPMN

BPMN is drawn with the ordinary diagram tools rather than a mode of its
own, because most of the notation was already there: a **task** is a
rounded box, a **data object** is a note, a **data store** is a cylinder,
and a **pool** or **lane** is a zone with a title bar. What the shape list
adds is the rest — a thin **start event**, a double-ringed **intermediate
event**, a thick **end event**, the **exclusive**, **parallel** and
**inclusive** gateways with their markers, a **subprocess** with its
collapsed square, and a bracketed **annotation**. Events wear their label
underneath and gateways above, the way the notation reads them.

The three lines are link presets: a solid **sequence flow** inside a
pool, a dashed **message flow** between them, and a dotted
**association** for an annotation. **Insert → BPMN process** drops a
worked example of all of it.

### Sequence diagrams

A sequence block is not a canvas: nothing in it has a position. Lifelines
run left to right in the order they are listed, time runs down, and every
measurement — how far apart the lifelines sit, how tall a frame is, where
a note goes — is worked out from the content. Add a message in the middle
and everything below it moves down on its own.

A lifeline is a **participant**, or one of UML's stereotypes — actor,
boundary, control, entity, database — with its own colour. A step is one
of four things:

| Step | What it is |
| --- | --- |
| **Message** | From one lifeline to another, or to itself. A **call** has a filled head, a **signal** an open one, a **reply** a dashed line; **create** starts a lifeline part-way down the page and **destroy** ends it with a cross. Either end can open or close an activation bar. |
| **Note** | A folded-corner box, left of, right of, or spanning a run of lifelines. |
| **Divider** | A labelled rule across the diagram: a phase, or a jump in time. |
| **Fragment** | UML's combined fragments — alt, opt, loop, par, break, critical — with a branch per section, each with its own guard. Fragments nest, and a nested frame is drawn inside the one around it. |

The panel under the drawing is the editor: clicking a step rings it in
the picture, and clicking the picture points the panel at the same step.
**Insert** has three worked examples — a **sign-in**, a **write path**
and a **retry loop**.

### Icons

1538 of them, inlined so a saved note needs no network to render. They
come in eleven sets, and the palette browses a set by group or searches the
lot at once:

| Set | What is in it |
| --- | --- |
| **Cisco classic** | Cisco's 3015 topology library — the blue icons everyone recognises — cut out of Topology Bench: 294 routers, switches, voice, security, storage, endpoints and places. Dropping one makes a device named the way Packet Tracer names it (Router0, Switch1 …) with its model under it. |
| **Security & ADC** | Firewalls (HA pairs, clusters, virtual and cloud), WAFs, API gateways, DDoS and bot protection, load balancers and ADCs, IPS/IDS, VPN, NAC, SIEM, HSM and the rest of the security estate, 41 of them in vector, each with a drawing for every device status. |
| **Cisco products** | The same vendor's PowerPoint icon library — the photographic renders, and the only copy of a great deal of kit the stencils never drew: the Nexus and NCS lines, the whole collaboration estate (Call Manager, TelePresence, WebEx, the VCS pair), Fibre Channel and the storage boxes, and the older WAN gear. 134 of them. There is no vector version of these anywhere, so they ship as PNG, trimmed and scaled to 128px and inlined as data URIs like everything else. |
| **Cisco** | The vendor's own artwork, converted from its Visio stencils: routers, layer 2 and layer 3 switches and stacks, Nexus and ACI, firewalls and the ASA/FTD, access points and wireless controllers, the SD-WAN and SD-Access roles, ISE, Stealthwatch, Umbrella and the rest of the security line, DNA Center, and the endpoints — phones, laptops, tablets, cameras, badge readers, OT machinery. 101 of them, each drawn in the disc Cisco draws them in. |
| **Network 3D** | Hardware drawn in perspective, the way a rack or site diagram draws it: switches with their arrow marks, a core switch under a red top, a brick-wall firewall, routers, servers, hypervisor hosts, storage, SAN switches, access points, workstations and clouds. Thirty-four of them, all generated from the same primitives so they share one light source, one palette and one angle. |
| **Network** | Generic topology silhouettes for a drawing that is not about one vendor's kit a network diagram is drawn from — router, layer 2 and layer 3 switch, switch stack, firewall, IDS, load balancer, wireless AP and controller, hub, bridge, modem, patch panel, rack, storage array, tape, workstation, IP phone, gateway, proxy, VPN tunnel — plus gear, endpoints, links, security and services from [Material](https://pictogrammers.com/library/mdi/). |
| **Lucide** | 470 general purpose line icons, the same artwork `lucide-react` draws. |
| **Material** | A broader second set, drawn solid rather than as line art. |
| **AWS** | Service marks. |
| **Cloud** | Azure, Google Cloud, platforms, runtimes and data stores. |
| **Brands** | Vendor marks: Cisco, Juniper, Fortinet, Palo Alto and the rest. |

A line-art icon takes its node's line colour by default, or one you pick
for it; the Cisco and perspective sets bring their own colours, and the
raster sets are pictures. Those can still be recoloured — Icon colour in
the inspector gives them a new colour the way Topology Bench does, keeping
their white detail and their shading — and every network device has a
status (normal, minor, major, critical, admin down …): the 2016 and
Security & ADC icons wear the vendor's own drawing of each state, the rest
take the state's colour. The recoloured pictures are real pixels in the
file, so they print and export to PDF exactly as they look.

The cloud vendors do not license their architecture icon sets for
redistribution, so Azure and Google Cloud ship as brand and platform
marks rather than full catalogues.

### Link types

Links carry the meaning in a network drawing, so the common ones are one
click in the inspector: **Ethernet**, **Trunk**, **Fibre**, **Serial**,
**Wireless**, **VPN tunnel**, **Logical** and **Flow**, and the six a
datacentre is documented with — **WAN link**, **10G SFP+**, **10GbE
copper**, **1GbE copper**, **32Gb SAN** and **1GbE management**. Each is
only a starting point — colour, thickness, dash pattern, route and both
arrowheads stay yours to change.

Those last six are what a new legend starts with, so **Insert → Legend**
in the studio drops a key that already matches the drawing.

### Cables, the Packet Tracer way

The palette carries Packet Tracer's cable rail, with its own pictures:
**Automatic**, console, copper straight-through and cross-over, fibre
single- and multi-mode, phone, coaxial, serial DCE and DTE, octal, IoE and
USB. Arm one and drag from one device to another: the link comes out as
that cable — console curls, serial jags, cross-over is dashed, fibre is
orange — with a port named at each end the way the device would name it
(GigabitEthernet0/0 on a router, FastEthernet0/1 on a switch, Serial0/0/0,
Console, RS 232 …) and the link lights on. Automatic picks cross-over
between like devices and straight-through between unlike ones, serial to a
cloud, coax from a cable modem, fibre between optical kit.

The cables are drawn the way Topology Bench draws them: each runs from the
middle of one device's picture to the other's and stops just clear of the
picture and of the name under it, two cables between the same pair run
side by side, console bows out in a curve, serial takes a single jog in
the middle, and the lights and port names sit a fixed distance in from
each end. Drag a midpoint into a cable, or pin an end to a side, and it is
routed like any other line from then on.

The link inspector then has the cable, both port names, the lights (up,
down, blocking, or none), a **weight** printed in a pill at the middle, the
DCE end of a serial line (its clock is drawn there), **Swap ends** and
**Renumber ports**, and **markers**: tags (10G, LACP, PoE …), fifteen
symbols (a lock, a VPN tunnel, QoS, a bundle …), direction arrows, clocks
and any icon, each placed along the line and to either side of it. Fibre
prints SM or MM on itself. A device's inspector lists its connections, and
with nothing selected the canvas lists the cables used. Zones take the
firewall zones in one click — Outside 0, DMZ 50, Inside 100, Management
90, Guest 10, Cloud VPC 60 — print their security level, and can be
ellipses.

Six starter diagrams live under **Insert**: a **network diagram** — a
datacentre with two of everything, drawn with the perspective set, boxed
off by a zone with a title bar and keyed by a legend — a **campus
topology** wired with real cables, ports, link states and security zones,
a **business flow**, a **cloud architecture**, **entity relationships**,
and a **BPMN process**. They drop in as ordinary elements you can pull
apart.

### Where a line goes

Select a link and its route is yours to shape. Every leg carries a hollow
dot in the middle: drag one and it becomes a **midpoint** the line is
pulled through. Drag a midpoint to move it, `Alt`-click it to take it out
again. All four routes honour them — a straight line becomes a polyline,
a right-angled one turns square at each of them, a curve is drawn through
them, and the WAN zigzag runs its teeth along the whole route rather than
cutting the corner.

Where a line lands is yours too. Drag an end onto the middle of a box and
it attaches wherever suits, turning to face the other end as things move.
Drag it near an **edge** and it pins to that exact spot, snapped to
eighths along the side so two links can line up; hold `Alt` while
dropping to go back to "wherever suits". Drop it on an **entity's field
row** and it ties itself to that row, so a foreign key line leaves the
column it belongs to and follows it as the table grows.

### Entity relationships

An entity is a table: a name, a note under it, and a field per row with a
type, a `PK`/`FK` marker and a NOT NULL flag. Keys print underlined. Add,
reorder and delete fields in the inspector, or double-click the name band
to rename it on the canvas; the box grows and shrinks to fit either way.

The relationship ends are the crow's feet an ERD is read by — **one and
only one**, **zero or one**, **many**, **one or many**, **zero or many** —
so a line says how many of one belong to the other. They sit alongside the
ordinary arrowheads in the inspector, on any link.

### Arranging

Six arrangements — five on the diagram block's own bar, all of them in
the studio. **Flow ↓** and **Flow →** rank the nodes by the way the arrows run,
**Tree ↓** and **Tree →** put parents above or left of their children,
and **Grid** and **Circle** ignore the links for the cases where the
links are not the point. Select more than one element and the
arrangement applies to those alone; everything else stays where it is.
Only nodes and entities move — zones, captions and the links themselves
follow.

A canvas set to **Auto height** shrinks to fit the drawing as it changes,
so a diagram block on the page is never mostly empty space.

### Lining things up

Dragging snaps twice over: to the grid, and to the edges and centres of
everything else on the canvas. A red guide line shows what it caught, and
reaches across both the thing you are dragging and the thing it lined up
with. Resizing snaps the edge under the pointer the same way.

Hold `Alt` to ignore both and put it exactly where you meant.

A selection moves as one piece — its own top-left takes the step, and
everything keeps its offset from it, so a group never drifts out of shape.

## Project plans (Microsoft Project)

A **project plan** block holds a schedule the way Microsoft Project keeps
one: an outline of tasks with durations, links, constraints, manual or
automatic scheduling, resources and assignments, working calendars with
holidays, progress, a baseline, deadlines, splits and recurring tasks.
On the page it is a Gantt chart that prints a page-sized run of rows at a
time; opened, it is the **planner**, which takes over the window the way
the diagram studio does and edits the plan in place, on the note's own
undo stack. Everything about plans is in the **Project** menu.

### Setting up

| What | Needed for | How |
| --- | --- | --- |
| Java 11 or newer | opening `.mpp` and the other binary formats | `sudo apt install default-jre`, or any JDK/JRE |
| The reader (`tools/mpp`) | the same | `cd tools/mpp && uv sync` once; a built app does it itself on first use, which takes about half a minute |
| Nothing | MS Project XML, Excel, CSV, and everything Noter saves and exports | — |
| `scripts/install-desktop.sh` (optional) | Noter in the applications menu; `.mpp`, `.mpt`, `.mpx` and `.noter.html` opening on a double-click, in a tab of the running window | run once as yourself; `--remove` undoes it |

**Project → Can Noter open .mpp files here?** checks Java and the reader
and says what is missing.

`.mpp` is read with [MPXJ](https://www.mpxj.org), the library most
Project-compatible tools use; it turns the file into MS Project XML, which
Noter reads.

### Opening and starting plans

| To | Do |
| --- | --- |
| Open an `.mpp` (or `.mpt`, `.mpx`, `.xml`, `.xer`, `.pmxml`, `.pp`, `.pod`, `.gan`, `.xlsx`, `.csv`) | **Project → Open a Microsoft Project file**, **File → Open** (`Ctrl O`), drag it onto the window, or double-click it after `install-desktop.sh` |
| Start a new plan | **File → New project plan** (`Ctrl Shift N`): an empty plan in a new tab, straight in the planner; **… from an example** for a worked one |
| Put a plan into the note you are in | **Insert → Project plan**, or **Project → Add a plan from a file** |

The Open panels filter by type (with *All files* one choice away). A plan
opened from a file arrives as a note with one landscape page holding it,
with **Project's own dates**: manually scheduled tasks and summaries keep
theirs, and auto tasks Project held somewhere stay there.

### The planner

| View | What it is |
| --- | --- |
| **Gantt chart** | Project's task sheet beside the chart, scrolling together under a pinned date header; a Timeline strip of the whole plan and a phase legend above; a task form below |
| **Network** | A box per task in the order the links impose, the critical chain in red |
| **Calendar** | A month at a time, tasks as bars across their days |
| **Resources** | The resource sheet: type, max units, work, peak load, over-allocation |
| **Usage** | Project's Resource Usage: hours per person per day, week or month, over-booked periods in red |
| **Project & calendar** | Name, start and status dates, statistics and baseline variance, the scheduler, and every working calendar |

In the **task sheet** you edit in the cells — double-click, `F2`, or just
type — the way Project reads them: durations `5`, `2w`, `1.5d`, `4h`,
`90m`; dates `2026-10-19`, `19.10.2026`, `2026-10-19 13:00`, with a
calendar dropping down beside the cell; predecessors `3, 5SS+2d, 7FF-4h`;
resources `Ana, Dan[50%]`. Rows drag to reorder the outline (further
right nests a task under the row above; a picked run moves together),
and a right-click opens the task menu: insert above or below, milestone,
recurring task, indent, outdent, move, fold, link, split, auto or manual,
delete.

In the **chart** you drag a bar to move it, its right end to stretch it,
its foot to set % complete, and its dot onto another task to link them;
a click picks a link and a double-click sets its type and lag. Hovering
shows a task's dates, slack and resources. Day, Week and Month zoom,
**Critical path**, **Links**, **Baseline**, **Today** and a filter sit on
the toolbar, with **Outline** to fold and unfold the picked summaries or
all of them, or show the outline to a level.

The **task form** holds a task's name, mode, duration, start and finish,
% complete, milestone, colour, calendar, predecessors with type and lag,
successors, resources with units, constraint, deadline, splits, its
recurrence rule, and notes.

The bar across the top has **Undo**, **Redo**, **Discard changes** (back
to the last save, and itself undoable), **Save** (with a dot while there
are unsaved changes), **Export**, **Keys** and **Done**.

### Scheduling

- **Links**: finish-to-start, start-to-start, finish-to-finish and
  start-to-finish, with lag or lead in days or hours.
- **Constraints**: as soon as possible, start no earlier than, must start
  on, finish no earlier than, must finish on (and the rest of Project's
  list); dragging an auto task's bar sets *start no earlier than*, as in
  Project. **Manual** tasks keep the dates they are given.
- **Hours and times**: durations and lags in hours and minutes; tasks
  start and finish at times of day (08:00–12:00, 13:00–17:00 on the
  standard calendar).
- **Calendars**: the plan's own and any others (a 24-hour shift, a short
  week), each with its working days, hours a day and holidays; any task
  can work to one.
- **Deadlines** do not move a task but pull in how late it may finish:
  missing one makes it critical and flags it.
- **Split tasks** pause in the middle; **recurring tasks** are a summary
  with one task per occurrence, from a daily, weekly or monthly rule.
- **Critical path and slack** are worked out on every change; summaries
  roll up their tasks; a **baseline** can be set and compared against.
- The **engine** is chosen per plan: *working time* (all of the above),
  or *whole days*, the original scheduler kept as an alternative.

### Going back and forth with Microsoft Project

Saving writes **MS Project XML** (**Project → Save as MS Project XML**,
or the type in **Save as**). It follows Microsoft's schema element for
element, in the order Project checks when it opens a file, and carries:

| In Noter | In the XML |
| --- | --- |
| Tasks, outline, WBS, manual/auto, durations in days or hours, start and finish times | Project's own task fields |
| Links with type and lag | PredecessorLink |
| Constraints, deadlines, notes, % complete, baseline | Task fields |
| Calendars, holidays, each task's calendar | Calendars, CalendarUID |
| Resources and assignments with units | Resources, Assignments |
| Split tasks | Time-phased work on the assignment, as Project stores splits |
| Recurring tasks | The summary marked Recurring, the occurrences as tasks, and the rule in custom field Text30 |

A plan opened from `.xml` saves back to it with `Ctrl S`. **Nothing open
can write a binary `.mpp`** — Microsoft never published the format, and
the only library that writes it (Aspose.Tasks) is commercial — so a plan
opened from `.mpp` saves as XML: open that in Project and *Save as*
`.mpp` there if someone needs the binary file. The tests check every
element against the schema's order, and use MPXJ as a second reader of
Noter's files.

### Exports and pictures

| Export | What you get |
| --- | --- |
| MS Project XML | The plan, for Microsoft Project, ProjectLibre, GanttProject |
| Excel workbook | Tasks (real dates, phases grouped and foldable), Resources, Calendar |
| CSV task list | Project's columns, readable back in |
| PDF, Word | The note, the chart printed a page of rows at a time; in Word the tasks also as an editable table |
| PNG or SVG picture | The Gantt chart (as shown), Timeline, Network diagram, Calendar month or Resource usage |

All from the **Project** menu, **File → Export**, or the planner's
**Export** button; pictures also from **Picture** on the plan block.

### Planner keys

The ones used most; **Keys** in the planner, or `?` / `F1` there, lists
them all.

| | |
| --- | --- |
| `Insert` / `Shift` `Insert` | New task / milestone below the picked one |
| `Del` | Delete the picked tasks, or the picked link |
| `F2`, `Enter`, or type | Edit the task name |
| `Alt` `Shift` `→` / `←` | Indent, outdent |
| `Alt` `Shift` `↑` / `↓` | Move among its siblings |
| `Alt` `Shift` `−` / `=` / `*` | Fold the picked summaries, unfold them, unfold all |
| `Ctrl` `F2` / `Shift` `Ctrl` `F2` | Link the picked tasks in order, unlink them |
| `Ctrl` `+` / `-` | Zoom |
| `Ctrl` `F` | Filter |
| `Ctrl` `Z` / `Shift` `Ctrl` `Z`, `Ctrl` `S` | Undo, redo, save |
| `Esc` | Drop the pick, then close the planner |

### When an `.mpp` does not open

- **"Java was not found"**: install a JRE or JDK 11+.
- **"…set up the reader once with uv sync"**: run `cd tools/mpp && uv sync`
  (or let a built app do it: it needs internet once).
- The first `.mpp` a fresh build opens takes about half a minute while
  the reader is set up; after that it is a few seconds.
- **Project → Can Noter open .mpp files here?** says which of these it is.

The whole story is in [`docs/projects/GUIDE.md`](docs/projects/GUIDE.md);
how it is built, in [`docs/projects/DESIGN.md`](docs/projects/DESIGN.md).

## The file format

`something.noter.html` is a normal web page:

```html
<style>@page { size: A4 portrait; margin: 22mm 20mm 28mm 20mm; … }</style>
<article class="noter-doc">
  <section class="noter-sheet noter-sheet--cover">…the front page…</section>
  <section class="noter-sheet noter-sheet--front">
    <nav class="noter-toc">…numbered entries, each linked…</nav>
  </section>
  <section class="noter-sheet noter-sheet--content">
    <h1 class="noter-sheet__title">…</h1>
    <div class="noter-sheet__body">
      …headings, paragraphs, lists, tables…
      <figure class="noter-figure"><div class="noter-canvas"><svg>…</svg></div></figure>
    </div>
  </section>
</article>
<script type="application/json" id="noter-document">{ … }</script>
```

One `<section>` per page, blocks as the tags they mean — a to-do list is
a list, a table is a table, a diagram or a sequence is a `<figure>` with
the SVG in it, a picture is a `<figure>` with an `<img>` whose source is
the picture itself — and every page and heading carries an id, so a contents entry with no page number of its own
can ask the printer where its target landed. The stylesheet is a print
stylesheet: the page setup at the top is the one saved with the note, and
what a browser shows is the same thing with the sheets drawn as cards.
The SVG is rendered by `src/shared/render.ts` and
`src/shared/sequence.ts`, the very same code the editor draws with, so
the file is exactly what was on screen. Nothing in it reaches the
network: icons, pictures and all are inlined.

The JSON in the trailing script tag is the document itself; opening the
file reads that back and ignores the rest. `<` is escaped inside it, so
nothing you type can break out of the tag.

Also exportable, under **File**: the whole note as a **PDF** or a
**Word document**, one drawing — a diagram or a sequence — as a plain
`.svg`, or the document as `.noter.json`. The last two open again like
any other note. A note with a project plan in it also exports the plan
as **MS Project XML**, an **Excel workbook** or a **CSV task list**, and
can be saved as MS Project XML outright.

The Word export (`src/bun/docx.ts`) needs nothing installed. It writes
the note as editable Word content rather than pictures of pages:
headings Word's navigation pane picks up, real lists and tables, one
section per page so each keeps its orientation and running head, and a
contents page whose numbers Word fills in when it opens the file.
Drawings go in as SVG, with a PNG the view draws beside each one for
readers that cannot show SVG.

The PDF is the saved file itself handed to
[WeasyPrint](https://weasyprint.org), which is the engine the print
stylesheet is written against, so the export is exactly what the file
prints. It lives in its own uv project: `cd tools/pdf && uv sync` once,
and **File → Export PDF** works. A `weasyprint` already on `PATH` is used
if there is no project beside the app.

A file written by an older version still opens. The normaliser in
`serialize.ts` fills in whatever is missing: a link saved with the old
`dashed` flag comes back as a dashed line, a note from before pages had a
role or a note had a page setup gets sensible ones, and a version 1 note
— one canvas, no pages — arrives as a one-page note with the drawing in a
diagram block.

## Getting around

Press `?` for this list in the app, or find it under **View**.

**Notes**

| | |
| --- | --- |
| `Ctrl` `N` `O` `S`, `Shift` `Ctrl` `S` | New, open, save, save as |
| `Ctrl` `W` | Close the note |
| `F2` | Rename the note |
| `Ctrl` `Z` / `Shift` `Ctrl` `Z` | Undo, redo |

**Writing**

| | |
| --- | --- |
| `/` on an empty line | The block menu |
| `Enter` | A new paragraph |
| `Backspace` at the start | Remove an empty block |
| `Tab` / `Shift` `Tab` | Indent a list item, or outdent it |
| `Ctrl` `B` `I` `U` | Bold, italic, underline |
| `Ctrl` `C` `X` | Copy, cut the block — with no words selected |
| `Ctrl` `V`, `Shift` `Ctrl` `V` | Paste blocks below it; with `Shift` while typing |
| `Ctrl` `D` | Duplicate the block |

**Diagram tools**

| | |
| --- | --- |
| `V` `N` `T` `Z` `L` `H` | Select, node, text, zone, link, pan |
| Double-click | Edit an element's heading |
| Shift double-click | Edit a node's body text |
| `Enter` | Edit what is selected |
| Drag a node's blue dot | Draw a link from that side |
| Drag with the link tool | A line between nodes, or floating free |

**Diagram editing**

| | |
| --- | --- |
| `Ctrl` `C` `X` `V` | Copy, cut and paste elements |
| `Ctrl` `D`, `Del` | Duplicate, delete |
| `Ctrl` `A` | Select everything |
| `Ctrl` `G` / `Shift` `Ctrl` `G` | Group, ungroup |
| `[` `]` | Send to back, bring to front |
| Arrows, `Shift`+arrows | Nudge by one grid step, or five |
| `Alt`+arrows | Nudge by one unit |
| `Shift`+click | Add to or remove from the selection |
| `Alt` while dragging | Ignore the grid and the guides |
| `Esc` | Drop the selection, then close the diagram |

**Project plans** — the planner's own list is under **Keys** in its bar,
or `?` / `F1` there; the most used are in [Planner keys](#planner-keys).

| | |
| --- | --- |
| `Shift` `Ctrl` `N` | New project plan |
| `Ctrl` `O` | Open a note, or a project file (`.mpp`, `.xml`, `.xlsx` …) |
| `Esc` | Close the planner |

**The view**

| | |
| --- | --- |
| Space-drag, middle-drag | Pan the canvas |
| `Ctrl`+wheel, `Ctrl` `+` `-` | Zoom |
| `Ctrl` `0` / `1` | Actual size / fit to window |
| `G` | Show or hide the grid |
| `?` | The shortcut sheet |

A shortcut about the drawing waits until the caret is out of a text
field: `Ctrl` `A` in a node's heading selects the heading, and `Ctrl` `C`
there copies the words, not the box around them.

Copying takes any link strung between two copied nodes along with them, so
what looks like one picture copies as one picture. A paste lands under the
pointer; `Shift` `Ctrl` `V` puts it back where it came from.

The note's own title — what the window bar shows and what the saved file
is headed with — is under **File → Rename note**, or `F2`.

The window bar is drawn by the app, not the platform: it holds the menus
(File, Edit, Insert, **Project**, View), drags the window, and minimises,
maximises and closes it. Dropping a `.noter.html` file onto the window
opens it; so does dropping a project file — `.mpp`, `.xml`, `.xlsx`,
`.csv` and the rest.

## Layout

```
src/
  shared/      the document, and everything that draws it
    types.ts       blocks, diagram elements, page setup and the RPC contract
    document.ts    block and page factories, and the questions asked of a document
    richtext.ts    the inline formatting subset, and the sanitiser that enforces it
    blocks.ts      blocks -> the semantic HTML a saved note is made of
    import.ts      a small HTML parser, and ordinary HTML -> a note
    diagram.ts     factories, palette, geometry, link routing, alignment
                   snapping, dash patterns, link presets, text wrapping
    layout.ts      automatic arrangement: ranking, trees, grid, circle
    render.ts      a diagram -> SVG (used by the editor and by saved files)
    network.ts     Packet Tracer's rules: device names, port names, the automatic cable
    recolour.ts    a device picture in a status or tint colour: PNG in, PNG out
    clip.ts        what copied rows, columns, items, blocks and pages become where they land
    serialize.ts   document <-> standalone HTML, and normalising files read from disk
    icons.ts       generated: the bundled icon sets
  bun/         the Bun process: window, native dialogs, reading, writing
               and importing files
  mainview/    the editor
    state.ts       the open document, the undo stack, and who repaints what
    editor.ts      the page: blocks, the caret, and typing
    format.ts      colour, highlights and tags on the selected words
    dnd.ts         dragging blocks, table rows and columns, and pages
    studio.ts      the diagram mode and its bar
    canvas.ts      pointer work on the canvas: selection, dragging, snapping
    diagramops.ts  what the studio does to the diagram it has open
    palette.ts     tools, shapes and the icon library
    inspector.ts   everything about the selected element
    networkpanels.ts  the inspector's device, cable, marker and zone panels
    templates.ts   the starter diagrams
    dom.ts         a small element factory, menus, modals, toasts
scripts/
  build-icons.ts   regenerates src/shared/icons.ts: the drawn sets, lucide-static
                   and Iconify
  topology-icons.ts  reads Topology Bench's artwork out of topology-bench.zip,
                   and turns its WebP pictures into PNG (with tools/pdf's Pillow)
  build-sample.ts  regenerates examples/sample.noter.html
  convert-sad.ts   samples/sad.html -> samples/sad.noter.html
```

The document lives in the view and is handed to the Bun process only when
something needs writing, so typing and dragging never wait on a round trip.
The Bun process owns the window and the file system, and nothing else.

Undo is a stack of whole-document snapshots, diagrams included: notes are
small, and an undo that always restores exactly what was on screen is
worth more than a clever diff.

To change which icons ship, edit the catalogues in
`scripts/build-icons.ts` and run `bun run icons`. It reports anything it
could not find by name, and drops a duplicate id rather than emitting it
twice. The perspective set is drawn there too, out of a box primitive
and a couple of glyphs, so a new device is a few lines rather than a
new SVG.
