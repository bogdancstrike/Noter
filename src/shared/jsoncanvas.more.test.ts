import { describe, expect, test } from "bun:test";
import { emptyDiagram, makeCaption, makeEntity, makeField, makeLegend } from "./diagram";
import { diagramToCanvas } from "./jsoncanvas";
import { makeRack, makeRackItem } from "./rack";
import type { DiagramElement } from "./types";

describe("diagramToCanvas: the words of boxes that are not plain nodes", () => {
  test("an entity is its bold name, its note and a list of fields with types", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(
      makeEntity({
        id: "e1",
        name: "User",
        note: "Who signs in",
        fields: [makeField({ name: "id", type: "int" }), makeField({ name: "nick", type: "" })],
      }),
    );
    const [node] = diagramToCanvas(diagram).nodes;
    expect(node).toMatchObject({ id: "e1", type: "text", text: "**User**\nWho signs in\n- id: int\n- nick" });
  });

  test("a caption exports its text as is", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeCaption({ id: "t1", text: "Just *words*" }));
    expect(diagramToCanvas(diagram).nodes[0]).toMatchObject({ id: "t1", type: "text", text: "Just *words*" });
  });

  test("a rack lists its units; an untitled one is called Rack", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeRack({ id: "r1", title: "", items: [makeRackItem({ unit: 3, label: "Web" })] }));
    expect(diagramToCanvas(diagram).nodes[0]!.text).toBe("**Rack**\n- U3: Web");
  });

  test("a legend lists its entries under its title", () => {
    const diagram = emptyDiagram();
    diagram.elements.push(makeLegend({ id: "l1", title: "", entries: [{ id: "x", label: "Fibre", stroke: "#000", strokeWidth: 1, dash: "solid", router: "straight" }] }));
    expect(diagramToCanvas(diagram).nodes[0]!.text).toBe("**Legend**\n- Fibre");
  });

  test("an element of a kind it does not know exports with no text", () => {
    const diagram = emptyDiagram();
    diagram.elements.push({ kind: "mystery", id: "m1", x: 0, y: 0, w: 10, h: 10 } as unknown as DiagramElement);
    expect(diagramToCanvas(diagram).nodes[0]).toMatchObject({ id: "m1", type: "text", text: "" });
  });
});
