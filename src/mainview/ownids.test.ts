import { expect, test } from "bun:test";
import { diagramBlock } from "../shared/document";
import { renderDiagram } from "../shared/render";
import { makeNode } from "../shared/diagram";
import { withOwnIds } from "./ownids";

test("blocks give up their ids; a drawing's parts and the references to them get the copy's own", () => {
  const out = withOwnIds('<p id="b1"><a href="#b1">x</a></p><svg><defs><g id="glow"/><g id="s"/></defs><path fill="url(#glow)" style="filter:url(&quot;#glow&quot;)"/><use xlink:href="#s"/></svg>', "p2-");
  expect(out).toBe('<p data-id="b1"><a href="#b1">x</a></p><svg><defs><g id="p2-glow"/><g id="p2-s"/></defs><path fill="url(#p2-glow)" style="filter:url(&quot;#p2-glow&quot;)"/><use xlink:href="#p2-s"/></svg>');
});

test("an AWS icon with a shadow finds its gradient and its shadow", () => {
  const block = diagramBlock();
  block.diagram.elements = [makeNode({ icon: "aws:athena", shadow: true })];
  const out = withOwnIds(renderDiagram(block.diagram), "p2-");
  const ids = new Set([...out.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!));
  const wanted = [...out.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1]!);
  expect(wanted.length).toBeGreaterThan(1);
  for (const id of wanted) expect([id, ids.has(id)]).toEqual([id, true]);
  expect([...ids].every((id) => id.startsWith("p2-"))).toBe(true);
});
