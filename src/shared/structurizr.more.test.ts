import { describe, expect, test } from "bun:test";
import { parseStructurizr, viewContent } from "./structurizr";

const errorsOf = (source: string) => parseStructurizr(source).errors;

describe("parseStructurizr: what it reports", () => {
  test("workspace extends is refused", () => {
    expect(errorsOf(`workspace extends "other.dsl" {\n}`)).toEqual([expect.stringContaining(`"workspace extends" is not supported`)]);
  });

  test("a relationship needs both ends", () => {
    const errors = errorsOf(`workspace {
  model {
    a = person "A"
    b = person "B"
    a b -> b "two on the left"
    a -> "quoted"
  }
}`);
    expect(errors.some((error) => /Line 5: a relationship needs something on the left of ->/.test(error))).toBe(true);
    expect(errors.some((error) => /Line 6: a relationship needs an element on the right of ->/.test(error))).toBe(true);
  });

  test("a scoped view needs an identifier; includes must name elements", () => {
    const errors = errorsOf(`workspace {
  model {
    s = softwareSystem "S"
  }
  views {
    container "quoted" {
    }
    systemContext s {
      include nobody
    }
  }
}`);
    expect(errors).toContainEqual(expect.stringContaining("the container view needs the identifier of what it shows"));
    expect(errors).toContainEqual(expect.stringContaining(`no element is called "nobody"`));
  });

  test("a well-formed one-person model parses clean", () => {
    const { model, errors } = parseStructurizr(`workspace {\n model {\n  a = person "Ann"\n }\n}`);
    expect(model.elements.map((element) => element.name)).toContain("Ann");
    expect(errors).toEqual([]);
  });
});

describe("viewContent", () => {
  test("a system context view whose scope is gone shows nothing", () => {
    const { model } = parseStructurizr(`workspace {\n model {\n  a = person "A"\n }\n}`);
    const content = viewContent(model, { type: "systemContext", key: "k", scope: "missing", include: ["*"], exclude: [], title: "", autoLayout: null, line: 1 });
    expect(content.elements).toEqual([]);
  });

  test("an identifier like a made-up one, or used twice, makes no element its own ancestor", () => {
    const { model } = parseStructurizr(`workspace {
 model {
  p = person "P"
  _3 = softwareSystem "Shop" {
   container "Web"
  }
  a = softwareSystem "A" {
   a.a = container "B" {
    a = component "C"
   }
  }
 }
}`);
    const view = { type: "container" as const, key: "k", scope: "_3", include: ["*"], exclude: [], title: "", autoLayout: null, line: 1 };
    const content = viewContent(model, view);
    expect(content.boundary?.name).toBe("Shop");
    expect(content.elements.map((element) => element.name)).toContain("Web");
    expect(new Set(model.elements.map((element) => element.id)).size).toBe(model.elements.length);
  });
});
