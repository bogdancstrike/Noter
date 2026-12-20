import { emptyDiagram, fitCanvas } from "../../shared/diagram";
import { baseBlock, code, diagramBlock, emptyDoc, heading, list, paragraph, quote } from "../../shared/document";
import type { DocPage } from "../../shared/types";
import { addCard, boardBlock, newSubtask } from "../../shared/kanban";
import { pageLinkHtml as link } from "../../shared/links";
import { page, props, recordPage, rows, tag } from "../../shared/templatekit";
import { template } from "../templates";

/**
 * Pages plugins add to the practice note (`api.registerPracticePage`):
 * the planner's launch schedule. Each is made fresh on every run.
 */
const extras: { title: string; build: () => DocPage }[] = [];

export function registerPracticePage(title: string, build: () => DocPage): () => void {
  const entry = { title, build };
  extras.push(entry);
  return () => {
    const at = extras.indexOf(entry);
    if (at !== -1) extras.splice(at, 1);
  };
}

/** A fresh, unsaved copy on every run. Links point into this copy only. */
export function practiceNote() {
  const doc = emptyDoc("Harbor checkout");
  const diagram = emptyDiagram();
  diagram.elements = template("cloud");
  fitCanvas(diagram);
  const architecture = page("Order flow", [diagramBlock(diagram, "From browser to database")]);
  const api = page("Order API", [
    heading("Create an order"),
    paragraph("Submit a basket once. Repeating the request with the same key returns the original order."),
    code('def submit(basket, key):\n    if key in orders:\n        return orders[key]\n\n    order = create_order(basket)\n    orders[key] = order\n    return order', "python"),
    heading("Test cases"),
    rows([["Input", "Expected result"], ["New key", "One order created"], ["Same key twice", "Same order returned"]]),
    paragraph(`Follow the request through the ${link(architecture)} diagram.`),
  ]);

  const board = boardBlock("Launch checklist");
  const columns: [string, string][][] = [
    [["Write release notes", "Docs"], ["Record a checkout demo", "Design"], ["Set up alerts", "Operations"]],
    [["Test duplicate orders", "QA"], ["Review mobile receipts", "Design"]],
    [["Agree on response codes", "API"], ["Map the order flow", "Design"], ["Prepare test baskets", "QA"]],
  ];
  columns.forEach((cards, index) => {
    for (const [title, label] of cards) {
      const card = addCard(board, board.columns[index]!.id, title);
      card.labels = [label];
    }
  });
  const test = board.cards.find((card) => card.title === "Test duplicate orders")!;
  test.subtasks = [newSubtask("Send the first request", true), newSubtask("Retry with the same key"), newSubtask("Count the orders")];
  const tasks = page("Release board", [board]);

  const added: DocPage[] = [];
  for (const extra of extras) {
    try {
      added.push(extra.build());
    } catch (error) {
      console.error(`practice page ${extra.title} failed`, error);
    }
  }
  const plan = added[0];

  const decisions = page("Decision log", [baseBlock({ title: "Decisions", groupBy: "status" })]);
  const records = ([
    ["Retry policy", "Accepted", "Ana", "Reuse the request key when a connection drops."],
    ["Confirmation email", "Proposed", "Dan", "Send the receipt after the database confirms the order."],
    ["Guest checkout", "Accepted", "Dan", "Let a guest order without creating a profile."],
    ["Order history", "Proposed", "Ana", "Show the last ten orders on the account page."],
  ] as const).map(([title, status, owner, text]) =>
    recordPage(title, props(["status", "text", status], ["owner", "text", owner]),
      [paragraph(text), paragraph(`See ${link(api)} and the ${link(tasks)}.`)], 1),
  );
  const checklist = list("todo", ["Walk through the happy path", "Retry a payment on a slow connection", "Check the confirmation email on mobile"]);
  checklist.items[0]!.done = true;
  const brief = page("Launch brief", [
    paragraph(`A customer should be able to place an order on a slow connection without paying twice. Start with the ${link(architecture)} diagram and the ${link(api)} contract.`),
    heading("Pilot milestones"),
    rows([
      ["Workstream", "Owner", "Status", "Details"],
      ["Architecture", "Dan", tag("Complete", "green"), link(decisions)],
      ["Checkout", "Ana", tag("In progress", "blue"), link(tasks)],
      ["Pilot", "Ana", tag("Planned", "orange"), plan ? link(plan) : "Next month"],
    ]),
    heading("Before the pilot"),
    checklist,
    quote("What happens if I press Pay twice?", "Customer interview"),
  ]);
  doc.pages = [brief, architecture, api, tasks, ...added, decisions, ...records];
  return doc;
}
