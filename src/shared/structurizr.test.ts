import { describe, expect, test } from "bun:test";
import { c4Macro, parseStructurizr, stackSvgs, structurizrToMermaid, viewContent, type C4Element } from "./structurizr";

const SHOP = `
workspace "Shop" "An online shop" {
  !identifiers flat
  model {
    customer = person "Customer" "Buys things"
    admin = person "Admin" "Runs the shop" "Staff"
    shop = softwareSystem "Shop" "Sells things online" {
      web = container "Web app" "The storefront" "React"
      api = container "API" "Orders and stock" "Java, Spring Boot" {
        orders = component "Orders controller" "Takes orders" "Spring MVC"
        repo = component "Order repository" "Stores orders" "JPA"
      }
      db = container "Database" "Orders and products" "PostgreSQL" "Database"
    }
    // Someone else's system.
    pay = softwareSystem "Payments" "Card payments" "External"

    customer -> web "Browses and buys" "HTTPS"
    admin -> shop "Manages"
    web -> api "Calls" "JSON/HTTPS"
    orders -> repo "Saves through"
    repo -> db "Reads and writes" "JDBC"
    orders -> pay "Charges cards" "HTTPS"
  }
  views {
    systemContext shop "context" {
      include *
      autoLayout
    }
    container shop "containers" {
      include *
      autoLayout lr
    }
    component api "components" {
      include *
      autoLayout
    }
    styles {
      element "Person" { shape person }
    }
  }
}
`;

describe("Structurizr: reading the model", () => {
  test("people, systems, containers and components, with their fields", () => {
    const { model, errors } = parseStructurizr(SHOP);
    expect(errors).toEqual([]);
    expect(model.name).toBe("Shop");
    expect(model.description).toBe("An online shop");
    const byId = Object.fromEntries(model.elements.map((element) => [element.id, element]));
    expect(byId.customer).toMatchObject({ kind: "person", name: "Customer", description: "Buys things", parent: null });
    expect(byId.admin!.tags).toEqual(["Staff"]);
    expect(byId.web).toMatchObject({ kind: "container", parent: "shop", technology: "React" });
    expect(byId.api!.technology).toBe("Java, Spring Boot");
    expect(byId.db!.tags).toEqual(["Database"]);
    expect(byId.orders).toMatchObject({ kind: "component", parent: "api", technology: "Spring MVC" });
    expect(byId.pay!.tags).toEqual(["External"]);
    expect(model.relationships).toHaveLength(6);
    expect(model.relationships[0]).toMatchObject({ source: "customer", destination: "web", description: "Browses and buys", technology: "HTTPS" });
    expect(model.views.map((view) => [view.type, view.scope, view.key, view.autoLayout])).toEqual([
      ["systemContext", "shop", "context", "tb"],
      ["container", "shop", "containers", "lr"],
      ["component", "api", "components", "tb"],
    ]);
  });

  test("fields and relationships inside an element's braces", () => {
    const { model, errors } = parseStructurizr(`
      model {
        u = person "User"
        s = softwareSystem "S" {
          description "Does it"
          tags "Core, Important"
          -> u "Emails"
          a = container "A" {
            technology "Go"
            this -> b "Reads"
          }
          b = container "B"
        }
      }`);
    expect(errors).toEqual([]);
    const s = model.elements.find((element) => element.id === "s")!;
    expect(s.description).toBe("Does it");
    expect(s.tags).toEqual(["Core", "Important"]);
    expect(model.elements.find((element) => element.id === "a")!.technology).toBe("Go");
    expect(model.relationships.map((r) => `${r.source}->${r.destination}:${r.description}`)).toEqual(["s->u:Emails", "a->b:Reads"]);
  });

  test("hierarchical identifiers, groups and enterprises, unnamed elements", () => {
    const { model, errors } = parseStructurizr(`
      workspace {
        !identifiers hierarchical
        model {
          enterprise "Acme" {
            group "Customers" {
              u = person "User"
            }
            s = softwareSystem "S" {
              web = container "Web"
            }
          }
          softwareSystem "Unnamed"
          u -> s.web "Uses"
        }
      }`);
    expect(errors).toEqual([]);
    expect(model.elements).toHaveLength(4);
    expect(model.relationships[0]).toMatchObject({ source: "u", destination: "web" });
  });

  test("comments of every kind are ignored", () => {
    const { model, errors } = parseStructurizr(`
      # a hash comment
      model { // trailing
        /* a block
           comment */ u = person "User // not a comment"
      }`);
    expect(errors).toEqual([]);
    expect(model.elements[0]!.name).toBe("User // not a comment");
  });

  test("skips what it does not draw, keeps going", () => {
    const { model, errors } = parseStructurizr(`
      workspace {
        model {
          u = person "User"
          properties { "a" "b" }
          deploymentEnvironment "Live" {
            deploymentNode "Server" { containerInstance web }
          }
        }
        views {
          theme default
          dynamic * { u -> u "x" }
          systemLandscape { include * }
        }
        configuration { scope softwaresystem }
      }`);
    expect(errors).toEqual([]);
    expect(model.elements).toHaveLength(1);
    expect(model.views.map((view) => view.type)).toEqual(["systemLandscape"]);
  });

  test("mistakes are reported with their line", () => {
    expect(parseStructurizr('model {\n  u = person "User"\n  u -> nobody "Hi"\n}').errors).toEqual(['Line 3: no element is called "nobody"']);
    expect(parseStructurizr('model {\n  u = person "User\n}').errors[0]).toBe('Line 2: a string is not closed with "');
    expect(parseStructurizr('model {\n  u = person "User"\n').errors[0]).toMatch(/never closed/);
    expect(parseStructurizr("}\n").errors[0]).toBe("Line 1: a } with no { before it");
    expect(parseStructurizr('model {\n  c = container "C"\n}').errors[0]).toBe("Line 2: a container cannot go directly in the model");
    expect(parseStructurizr('model {\n  s = softwareSystem "S"\n}\nviews {\n  component s { include * }\n}').errors[0]).toBe(
      'Line 5: a component view shows a container, and "s" is a software system',
    );
    expect(parseStructurizr('model {\n  u = person "A"\n  u = person "B"\n}').errors[0]).toBe('Line 3: "u" is already used');
  });
});

describe("Structurizr: what each view shows", () => {
  const { model } = parseStructurizr(SHOP);
  const ids = (list: { id: string }[]) => list.map((element) => element.id);
  const rels = (list: { source: string; destination: string }[]) => list.map((r) => `${r.source}->${r.destination}`);

  test("system context: the system and everything connected to it, relationships lifted", () => {
    const content = viewContent(model, model.views[0]!);
    expect(ids(content.elements)).toEqual(["customer", "admin", "shop", "pay"]);
    expect(content.boundary).toBeNull();
    expect(rels(content.relationships)).toEqual(["admin->shop", "customer->shop", "shop->pay"]);
  });

  test("container: the system's containers in a boundary, and their neighbours", () => {
    const content = viewContent(model, model.views[1]!);
    expect(content.boundary!.id).toBe("shop");
    expect(ids(content.elements)).toEqual(["customer", "web", "api", "db", "pay"]);
    // admin -> shop is to the system itself, which is the boundary here.
    expect(rels(content.relationships)).toEqual(["customer->web", "web->api", "api->db", "api->pay"]);
  });

  test("component: the container's components, other containers as containers", () => {
    const content = viewContent(model, model.views[2]!);
    expect(content.boundary!.id).toBe("api");
    // The web app calls the API container itself, not one of its components, so it is not here.
    expect(ids(content.elements)).toEqual(["orders", "repo", "db", "pay"]);
    expect(rels(content.relationships)).toEqual(["orders->repo", "repo->db", "orders->pay"]);
  });

  test("an implied relationship is not added beside a direct one", () => {
    const { model: m } = parseStructurizr(`
      model {
        u = person "U"
        s = softwareSystem "S" { a = container "A" }
        u -> s "Uses directly"
        u -> a "Uses A"
      }
      views { systemContext s { include * } }`);
    expect(viewContent(m, m.views[0]!).relationships.map((r) => r.description)).toEqual(["Uses directly"]);
  });

  test("include by name and exclude", () => {
    const { model: m } = parseStructurizr(`
      model {
        u = person "U"
        v = person "V"
        s = softwareSystem "S"
        t = softwareSystem "T"
        u -> s
        v -> s
      }
      views {
        systemContext s { include * t
          exclude v }
        systemLandscape { include u t }
      }`);
    expect(ids(viewContent(m, m.views[0]!).elements)).toEqual(["u", "s", "t"]);
    expect(ids(viewContent(m, m.views[1]!).elements)).toEqual(["u", "t"]);
  });
});

describe("Structurizr: Mermaid C4", () => {
  test("each view becomes its diagram, with shapes picked by tags", () => {
    const { diagrams, errors } = structurizrToMermaid(SHOP);
    expect(errors).toEqual([]);
    expect(diagrams.map((diagram) => diagram.key)).toEqual(["context", "containers", "components"]);
    const [context, containers, components] = diagrams.map((diagram) => diagram.mermaid);
    expect(context!.split("\n")[0]).toBe("C4Context");
    expect(context).toContain("  title System context: Shop");
    expect(context).toContain('Person(customer, "Customer", "Buys things")');
    expect(context).toContain('System_Ext(pay, "Payments", "Card payments")');
    expect(context).toContain('Rel(customer, shop, "Browses and buys", "HTTPS")');

    expect(containers!.split("\n")[0]).toBe("C4Container");
    expect(containers).toContain('System_Boundary(shop, "Shop") {');
    expect(containers).toContain('    Container(web, "Web app", "React", "The storefront")');
    expect(containers).toContain('    ContainerDb(db, "Database", "PostgreSQL", "Orders and products")');
    expect(containers).toContain('UpdateLayoutConfig($c4ShapeInRow="4", $c4BoundaryInRow="2")');

    expect(components!.split("\n")[0]).toBe("C4Component");
    expect(components).toContain('Container_Boundary(api, "API") {');
    expect(components).toContain('    Component(orders, "Orders controller", "Spring MVC", "Takes orders")');
    expect(components).toContain('Rel(repo, db, "Reads and writes", "JDBC")');
  });

  test("people come first, the boundary next, then the rest, then relationships", () => {
    const lines = structurizrToMermaid(SHOP).diagrams[1]!.mermaid.split("\n");
    const at = (prefix: string) => lines.findIndex((line) => line.trim().startsWith(prefix));
    expect(at("Person(")).toBeLessThan(at("System_Boundary("));
    expect(at("System_Boundary(")).toBeLessThan(at("System_Ext("));
    expect(at("System_Ext(")).toBeLessThan(at("Rel("));
  });

  test("macros for every kind and tag", () => {
    const e = (kind: C4Element["kind"], tags: string[] = []): C4Element => ({ id: "x", kind, name: "", description: "", technology: "", tags, parent: null, line: 1 });
    expect(c4Macro(e("person", ["External"]))).toBe("Person_Ext");
    expect(c4Macro(e("softwareSystem", ["Existing System"]))).toBe("System_Ext");
    expect(c4Macro(e("softwareSystem", ["Database"]))).toBe("SystemDb");
    expect(c4Macro(e("container", ["Queue"]))).toBe("ContainerQueue");
    expect(c4Macro(e("container", ["Database", "External"]))).toBe("ContainerDb_Ext");
    expect(c4Macro(e("component"))).toBe("Component");
  });

  test("quotes and odd identifiers are made safe for Mermaid", () => {
    const { diagrams } = structurizrToMermaid(`
      model {
        my-user = person "The \\"boss\\""
        9s = softwareSystem "S"
        my-user -> 9s "Says \\"hi\\""
      }`);
    const landscape = diagrams[0]!.mermaid;
    expect(landscape).toContain("Person(my_user, \"The 'boss'\", \"\")");
    expect(landscape).toContain('System(e9s, "S", "")');
    expect(landscape).toContain("Rel(my_user, e9s, \"Says 'hi'\")");
  });

  test("with no views, a landscape and each system's containers", () => {
    const { diagrams } = structurizrToMermaid(`
      model {
        u = person "U"
        s = softwareSystem "S" { a = container "A" }
        t = softwareSystem "T"
        u -> a "Uses"
      }`);
    expect(diagrams.map((diagram) => diagram.key)).toEqual(["landscape", "s-containers"]);
    expect(diagrams[0]!.mermaid).toContain('Rel(u, s, "Uses")');
    expect(diagrams[1]!.mermaid).toContain('Container(a, "A", "", "")');
  });

  test("errors leave no diagrams; an empty model says so", () => {
    expect(structurizrToMermaid("model {\n  a -> b\n}").diagrams).toEqual([]);
    expect(structurizrToMermaid("model {\n  a -> b\n}").errors).toHaveLength(2);
    expect(structurizrToMermaid("workspace {\n}\n").errors).toEqual(["The model has no people or software systems yet."]);
  });
});

describe("Structurizr: one picture of several views", () => {
  test("one SVG is kept as it is", () => {
    expect(stackSvgs(['<svg viewBox="0 0 10 10"><g/></svg>'])).toBe('<svg viewBox="0 0 10 10"><g/></svg>');
  });

  test("views are stacked with a gap, their ids kept for Mermaid's styles", () => {
    const stacked = stackSvgs([
      '<svg id="m1" viewBox="-50 -10 200 100" style="max-width: 200px"><style>#m1 .a{}</style><rect/></svg>',
      '<svg id="m2" width="120" height="40"><circle/></svg>',
    ]);
    expect(stacked).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* viewBox="0 0 200 164" width="200" height="164">/);
    expect(stacked).toContain('<g id="m1" transform="translate(50 10)"><style>#m1 .a{}</style><rect/></g>');
    expect(stacked).toContain('<g id="m2" transform="translate(0 124)"><circle/></g>');
    expect(stacked.endsWith("</svg>")).toBe(true);
  });
});
