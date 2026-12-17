/** Exporting picked shapes and drawing elements (shared/shapeexport.ts): the cut-down diagram, the drawing's ids, the Markdown. */
import { expect, test } from "bun:test";
import { emptyDiagram, endpointOn, makeLink, makeNode } from "./diagram";
import { renderDiagram } from "./render";
import { drawingIds, fileStem, itemsMarkdown, PICTURE_PADDING, subDiagram } from "./shapeexport";

function diagram() {
  const d = emptyDiagram();
  const api = makeNode({ id: "api", label: "API gateway", x: 400, y: 300 });
  const orders = makeNode({ id: "orders", label: "Order service", text: "3 replicas", x: 700, y: 300 });
  const db = makeNode({ id: "db", label: "Postgres", x: 1000, y: 300 });
  const apiToOrders = makeLink(endpointOn("api"), endpointOn("orders"), { id: "l1" });
  const ordersToDb = makeLink(endpointOn("orders"), endpointOn("db"), { id: "l2", label: "sql" });
  d.elements.push(api, orders, db, apiToOrders, ordersToDb);
  d.canvas.showGrid = true;
  return d;
}

test("only the picked shapes, the connector between them, on a sheet fitted to them", () => {
  const source = diagram();
  const cut = subDiagram(source, ["api", "orders"])!;
  expect(cut.elements.map((element) => element.id)).toEqual(["api", "orders", "l1"]);
  // Moved to the margin; the sheet as wide as the two boxes and the gap.
  const api = cut.elements.find((element) => element.id === "api") as { x: number; y: number };
  expect(api.x).toBe(PICTURE_PADDING);
  expect(api.y).toBe(PICTURE_PADDING);
  expect(cut.canvas.width).toBe(Math.max(320, 300 + 180 + PICTURE_PADDING * 2));
  expect(cut.canvas.showGrid).toBe(false);
  // The source is untouched.
  expect(source.elements).toHaveLength(5);
  expect((source.elements[0] as { x: number }).x).toBe(400);
  const svg = renderDiagram(cut);
  expect(svg).toContain("API gateway");
  expect(svg).toContain("Order service");
  expect(svg).not.toContain("Postgres");
});

test("a picked connector brings its two ends; nothing known: null", () => {
  const cut = subDiagram(diagram(), ["l2"])!;
  expect(cut.elements.map((element) => element.id).sort()).toEqual(["db", "l2", "orders"]);
  expect(subDiagram(diagram(), ["gone"])).toBeNull();
});

test("a drawing's pick: with the text bound in a picked shape, and the shape a picked text sits in", () => {
  const elements = [
    { id: "box", type: "rectangle" },
    { id: "label", type: "text", containerId: "box" },
    { id: "loose", type: "text" },
    { id: "framed", type: "text", containerId: "ellipse" },
    { id: "ellipse", type: "ellipse" },
    { id: "old", type: "text", isDeleted: true },
    "not an element",
  ];
  expect(drawingIds(elements, ["box"]).sort()).toEqual(["box", "label"]);
  expect(drawingIds(elements, ["framed", "loose"]).sort()).toEqual(["ellipse", "framed", "loose"]);
  expect(drawingIds(elements, ["old"])).toEqual([]);
});

test("the Markdown: a title, the picture, each item with its other lines and its links", () => {
  const text = itemsMarkdown("2 shapes from Request path", "2 shapes from Request path.svg", [
    { label: "API gateway", details: [], links: ["[[Design doc]]"] },
    { label: "Order *service*", details: ["Order *service*", "3 replicas\nin two zones"], links: ["[[Ops#Runbook]]", "[[Design doc]]"] },
  ]);
  expect(text).toBe(
    [
      "# 2 shapes from Request path",
      "",
      "![2 shapes from Request path](2%20shapes%20from%20Request%20path.svg)",
      "",
      "- **API gateway**",
      "  - Links to [[Design doc]]",
      "- **Order \\*service\\***",
      "  3 replicas in two zones",
      "  - Links to [[Ops#Runbook]], [[Design doc]]",
      "",
    ].join("\n"),
  );
  expect(itemsMarkdown("Alone", null, [{ label: "A", details: [], links: [] }])).toBe("# Alone\n\n- **A**\n");
});

test("file names keep what a file system allows", () => {
  expect(fileStem('2 shapes: "a/b" #1', "shapes")).toBe("2 shapes a b 1");
  expect(fileStem("  ", "shapes")).toBe("shapes");
});
