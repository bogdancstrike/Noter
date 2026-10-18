/**
 * Writes `examples/sample.noter.html`, the note Noter opens on a first
 * run. It is an ordinary saved file: open it, edit it, save it again.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  emptyDiagram,
  endpointOn,
  fitCanvas,
  hue,
  makeLink,
  makeNode,
  makeZone,
} from "../src/shared/diagram";
import {
  code,
  contents,
  cover,
  coverField,
  diagramBlock,
  divider,
  emptyDoc,
  gatherContents,
  heading,
  list,
  listItem,
  newPage,
  paragraph,
  quote,
  table,
  tableRow,
  timeline,
  timelineBar,
  timelineRow,
} from "../src/shared/document";
import { autoLayout } from "../src/shared/layout";
import { toHtml } from "../src/shared/serialize";
import { template } from "../src/mainview/templates";
import type { Diagram, DiagramElement } from "../src/shared/types";

function diagramOf(elements: DiagramElement[]): Diagram {
  const diagram = emptyDiagram();
  diagram.elements.push(...elements);
  fitCanvas(diagram);
  return diagram;
}

const doc = emptyDoc("Welcome to Noter");

// The note prints as a document, so it carries its own page setup.
doc.print = {
  ...doc.print,
  headerLeft: "Noter",
  headerRight: "A sample note",
  fontSize: 11,
  accent: "#3949ab",
};

/* ------------------------------------------------------------------ *
 * Front matter: a cover, and a contents list that numbers itself
 * ------------------------------------------------------------------ */

const coverPage = newPage(
  "Cover",
  [
    {
      ...cover("Welcome to Noter", "Notes that print", [
        coverField("Version", "0.2"),
        coverField("Saved", "as one HTML file"),
        coverField("Needs", "no network to read"),
      ]),
      stripe: "#1f2937",
    },
  ],
  "cover",
);

const contentsPage = newPage("Contents", [contents("Contents")], "front");

/* ------------------------------------------------------------------ *
 * Page one: what this is
 * ------------------------------------------------------------------ */

const overview = newPage("Overview", [
  paragraph(
    "Noter is a document editor that happens to draw. Pages hold headings, text, lists and tables, " +
      "and a <b>diagram</b> is simply one more kind of block — you can put one in the middle of a " +
      "paragraph of prose and keep writing underneath it.",
  ),
  heading("How a note is put together", 2),
  list("bullet", [
    "<b>Pages</b> down the left. Add, rename and reorder them there.",
    "<b>Blocks</b> in the page: text, headings, lists, tables, quotes, code, dividers and diagrams.",
    "<b>Diagrams</b> open in a studio with the icon library, the shape palette and auto-layout.",
    "Everything saves to <code>one .noter.html file</code> with the document JSON inside it.",
  ]),
  heading("A diagram, in the middle of the words", 2),
  paragraph(
    "The block below is a diagram. Press <b>Edit diagram</b> to open the studio, or use the layout " +
      "buttons under it to rearrange what is already there. With <b>Auto height</b> on, the block " +
      "grows and shrinks to fit the drawing.",
  ),
  diagramBlock(diagramOf(template("cloud")), "Request path through the platform"),
  heading("What is on each page", 2),
  {
    ...table(4, 3),
    rows: [
      tableRow(["Page", "What it shows", "Blocks used"]),
      tableRow(["Overview", "The idea, and a cloud diagram", "text, list, table, diagram"]),
      tableRow(["Network", "Kit on a floor, with vendor icons", "diagram, list, quote"]),
      tableRow(["Onboarding", "A business flow and its checklist", "diagram, checklist, code"]),
    ],
  },
  quote(
    "The diagram and the words around it belong in the same file — that is the whole idea.",
    "Noter",
  ),
]);

/* ------------------------------------------------------------------ *
 * Page two: a network, drawn with the network and vendor sets
 * ------------------------------------------------------------------ */

const slate = hue("slate");
const indigo = hue("indigo");
const sky = hue("sky");

const wan = makeNode({
  x: 60,
  y: 60,
  w: 150,
  h: 96,
  shape: "bare",
  icon: "net:web",
  iconSize: 38,
  label: "Internet",
  fill: "transparent",
  stroke: slate.ink,
});
const edge = makeNode({
  x: 60,
  y: 220,
  w: 170,
  h: 96,
  shape: "round",
  icon: "net:firewall",
  label: "Edge firewall",
  text: "Fortinet",
  fill: hue("rose").wash,
  stroke: hue("rose").ink,
});
const core = makeNode({
  x: 320,
  y: 220,
  w: 170,
  h: 96,
  shape: "round",
  icon: "net:router",
  label: "Core router",
  text: "Cisco ISR",
  fill: indigo.wash,
  stroke: indigo.ink,
});
const access = makeNode({
  x: 580,
  y: 120,
  w: 170,
  h: 96,
  shape: "round",
  icon: "net:switch",
  label: "Access switch",
  fill: indigo.wash,
  stroke: indigo.ink,
});
const wifi = makeNode({
  x: 580,
  y: 320,
  w: 170,
  h: 96,
  shape: "round",
  icon: "net:access-point-network",
  label: "Wi-Fi",
  fill: sky.wash,
  stroke: sky.ink,
});
const nas = makeNode({
  x: 840,
  y: 320,
  w: 150,
  h: 96,
  shape: "round",
  icon: "net:nas",
  label: "NAS",
  fill: hue("teal").wash,
  stroke: hue("teal").ink,
});
const desks = makeNode({
  x: 840,
  y: 120,
  w: 150,
  h: 96,
  shape: "round",
  icon: "net:desktop-classic",
  label: "Desks",
  fill: slate.wash,
  stroke: slate.ink,
});

const floor = makeZone({
  x: 30,
  y: 190,
  w: 990,
  h: 260,
  label: "GROUND FLOOR",
  fill: indigo.ink,
  stroke: indigo.ink,
  labelColor: indigo.ink,
  opacity: 0.06,
});

const networkPage = newPage("Network", [
  heading("A datacentre, as it is built", 1),
  paragraph(
    "Dropped in from <b>Insert → Network diagram</b>. The hardware comes from the " +
      "<b>Network 3D</b> icon set, the site is boxed off by a zone with a title bar, and the " +
      "legend takes its lines from the links that are actually in the drawing.",
  ),
  diagramBlock(diagramOf(template("network")), "Datacentre, both halves live"),
  heading("A campus, wired the Packet Tracer way", 1),
  paragraph(
    "Dropped in from <b>Insert → Campus topology</b>. The devices come from the <b>Cisco classic</b> " +
      "and <b>Security &amp; ADC</b> sets and were named as they landed; each link is a real cable " +
      "from the palette's cable rail, so it carries a port at each end and its lights. Web2 and " +
      "the printer show a device status, and the zones print their security levels.",
  ),
  diagramBlock(diagramOf(template("campus")), "HQ campus: firewall zones, cables and link state"),
  heading("Ground floor", 1),
  paragraph(
    "The flatter <b>Network</b> set draws the same kit as line art, for when a diagram sits " +
      "inside a paragraph rather than on a page of its own.",
  ),
  diagramBlock(
    diagramOf([
      floor,
      wan,
      edge,
      core,
      access,
      wifi,
      nas,
      desks,
      makeLink(endpointOn(wan.id), endpointOn(edge.id), { label: "1 Gb fibre" }),
      makeLink(endpointOn(edge.id), endpointOn(core.id)),
      makeLink(endpointOn(core.id), endpointOn(access.id)),
      makeLink(endpointOn(core.id), endpointOn(wifi.id)),
      makeLink(endpointOn(access.id), endpointOn(desks.id)),
      makeLink(endpointOn(wifi.id), endpointOn(nas.id), { dash: "dashed" }),
    ]),
    "Ground floor, as cabled",
  ),
  heading("Kit list", 2),
  list("bullet", [
    "Fortinet FG-60F at the edge, two WAN uplinks",
    "Cisco ISR 1100 doing inter-VLAN routing",
    "Two 24-port access switches, one per riser",
    "Four ceiling access points on the guest VLAN",
  ]),
  quote("Anything on the guest VLAN reaches the internet and nothing else.", "Network policy"),
]);

/* ------------------------------------------------------------------ *
 * Page three: a process, with a checklist beside it
 * ------------------------------------------------------------------ */

const flow = diagramOf(template("flow"));
autoLayout(flow, "layered-lr");
fitCanvas(flow);

const onboarding = newPage("Onboarding", [
  heading("Order to dispatch", 1),
  paragraph(
    "This flow was dropped in from <b>Insert → Business flow</b> and then tidied with the " +
      "<b>Flow →</b> layout button. Auto-layout ranks the nodes by the way the arrows run.",
  ),
  diagramBlock(flow, "Order handling, left to right"),
  heading("Before the first run", 2),
  {
    ...list("todo"),
    items: [
      { ...listItem("Confirm stock feed is live"), done: true },
      { ...listItem("Point the invoice template at the new logo"), done: true },
      { ...listItem("Dry run with a test order"), done: false },
      { ...listItem("Hand the checklist to the warehouse", 1), done: false },
    ],
  },
  heading("The bit the warehouse scanner posts", 2),
  code(
    `POST /orders/{id}/picked
{
  "picker": "sam",
  "items": [{ "sku": "AA-114", "qty": 2 }],
  "at": "2026-09-06T09:12:00Z"
}`,
    "http",
  ),
  heading("When it lands", 2),
  {
    ...timeline(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"]),
    marker: 3,
    rows: [
      timelineRow("Platform", [timelineBar("Build", 0, 2), timelineBar("Harden", 3, 4)]),
      timelineRow("Flows", [timelineBar("Design", 1, 2), timelineBar("Implement", 3, 5)]),
      timelineRow("Rollout", [timelineBar("Pilot", 5, 6), timelineBar("Live", 7, 7, "#34a866")]),
    ],
  },
  divider(),
  paragraph(
    "Every page here is ordinary content: change it, add pages, and save with " +
      "<code>Ctrl S</code>. The file that comes out opens in any browser.",
  ),
]);

doc.pages = [coverPage, contentsPage, overview, networkPage, onboarding];

// The contents list is built from the pages themselves, so it is right
// by construction — and the page numbers are left to the printer.
for (const block of contentsPage.blocks) {
  if (block.kind === "contents") {
    block.entries = gatherContents(doc, 2);
    block.auto = true;
  }
}

const out = join(import.meta.dir, "..", "examples", "sample.noter.html");
writeFileSync(out, toHtml(doc), "utf8");
console.log(
  `wrote ${out} — ${doc.pages.length} pages, ${doc.pages.reduce((total, page) => total + page.blocks.length, 0)} blocks`,
);
