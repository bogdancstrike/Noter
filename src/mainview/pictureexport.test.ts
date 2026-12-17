/**
 * "Export the shapes…" (pictureexport.ts): picked shapes of one diagram,
 * a picture of just them with their labels and links in Markdown.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, backend, boot, click, settle, until } from "../../test/app";
import { doc, page } from "../../test/helpers/state-group";
import { diagramBlock } from "../shared/document";
import { emptyDiagram, endpointOn, makeLink, makeNode } from "../shared/diagram";
import type { ItemRef } from "../shared/itemref";
import { applicableActions } from "./actions";
import { activeNoteKey, currentContext } from "./platform";
import { file } from "./state";

beforeAll(boot);

afterEach(() => {
  for (const el of document.querySelectorAll(".modal-backdrop, .modal")) el.remove();
  backend.reset();
});

test("two shapes: a picture of just them, Markdown with their labels and links, written together", async () => {
  const diagram = emptyDiagram();
  const api = makeNode({ label: "API gateway", text: "See [[Design doc]]" });
  const orders = makeNode({ label: "Order service", text: "3 replicas", x: 400 });
  const db = makeNode({ label: "Postgres", x: 700 });
  diagram.elements.push(api, orders, db, makeLink(endpointOn(api.id), endpointOn(orders.id)));
  const block = diagramBlock(diagram, "Request path");
  const host = page("Host", [block]);
  file.openDoc(doc([host, page("Design doc")], "Pictures"));
  const note = activeNoteKey();
  const ref = (item: string): ItemRef => ({ kind: "block", note, pageId: host.id, blockId: block.id, item });
  const exportOf = (refs: ItemRef[]) => applicableActions(currentContext("test", refs)).find((action) => action.id === "item.export-picture");

  expect(exportOf([{ kind: "page", note, pageId: host.id }])).toBeUndefined();
  const refs = [ref(api.id), ref(orders.id)];
  const action = exportOf(refs)!;
  const ctx = currentContext("test", refs);
  expect(typeof action.title === "function" ? action.title(ctx) : action.title).toBe("Export the 2 shapes…");

  await action.run(ctx);
  const dialog = await until(() => document.querySelector<HTMLElement>(".modal"), 2000, "the dialog");
  const preview = decodeURIComponent($(".picture-export__preview", dialog).getAttribute("src")!);
  expect(preview).toContain("API gateway");
  expect(preview).toContain("Order service");
  expect(preview).not.toContain("Postgres");
  const markdown = $(".picture-export__md", dialog).textContent!;
  expect(markdown).toContain("# 2 shapes from Request path");
  expect(markdown).toContain("- **API gateway**\n  See [[Design doc]]\n  - Links to [[Design doc]]");
  expect(markdown).toContain("- **Order service**\n  3 replicas");
  expect(markdown).not.toContain("Postgres");

  backend.on("exportImage", () => ({ cancelled: false, path: null, message: "Exported both" }));
  click([...dialog.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Export…")!);
  await until(() => backend.callsTo("exportImage").length > 0, 2000, "the export");
  await settle();
  const sent = backend.callsTo("exportImage")[0];
  expect(sent.format).toBe("svg");
  expect(sent.filename).toBe("2 shapes from Request path");
  expect(sent.data).toContain("Order service");
  expect(sent.markdown).toContain("![2 shapes from Request path](2%20shapes%20from%20Request%20path.svg)");
});

test("shapes of two diagrams are not one picture", () => {
  const first = diagramBlock(emptyDiagram(), "A");
  const second = diagramBlock(emptyDiagram(), "B");
  const a = makeNode({ label: "A1" });
  const b = makeNode({ label: "B1" });
  first.diagram.elements.push(a);
  second.diagram.elements.push(b);
  const host = page("Two", [first, second]);
  file.openDoc(doc([host], "Two diagrams"));
  const note = activeNoteKey();
  const refs: ItemRef[] = [
    { kind: "block", note, pageId: host.id, blockId: first.id, item: a.id },
    { kind: "block", note, pageId: host.id, blockId: second.id, item: b.id },
  ];
  expect(applicableActions(currentContext("test", refs)).some((action) => action.id === "item.export-picture")).toBe(false);
});
