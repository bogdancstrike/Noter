import { describe, expect, test } from "bun:test";
import { PLANTUML_VERSION, plantUmlCommand, plantUmlError, plantUmlJarPath, plantUmlKey, renderPlantUml, withStartEnd } from "./plantuml";

describe("PlantUML", () => {
  test("the jar lives in the per-user tools folder, or where NOTER_PLANTUML_JAR says", () => {
    expect(plantUmlJarPath({ XDG_CACHE_HOME: "/c" })).toBe(`/c/noter/tools/plantuml-${PLANTUML_VERSION}.jar`);
    expect(plantUmlJarPath({ XDG_CACHE_HOME: "/c", NOTER_PLANTUML_JAR: "/opt/p.jar" })).toBe("/opt/p.jar");
  });

  test("@startuml and @enduml are added only when missing", () => {
    expect(withStartEnd("A -> B")).toEqual({ text: "@startuml\nA -> B\n@enduml\n", wrapped: true });
    const whole = "@startuml\nA -> B\n@enduml";
    expect(withStartEnd(whole)).toEqual({ text: whole, wrapped: false });
    expect(withStartEnd("@startmindmap\n* a\n@endmindmap").wrapped).toBe(false);
  });

  test("runs sandboxed, as SVG from a pipe, dark and without Graphviz on request", () => {
    const light = plantUmlCommand("/j.jar", { dark: false, graphviz: true });
    expect(light).toContain("-DPLANTUML_SECURITY_PROFILE=SANDBOX");
    expect(light).toEqual(expect.arrayContaining(["--svg", "--pipe", "-jar", "/j.jar"]));
    expect(light).not.toContain("--dark-mode");
    expect(light).not.toContain("-Playout=smetana");
    const dark = plantUmlCommand("/j.jar", { dark: true, graphviz: false });
    expect(dark).toEqual(expect.arrayContaining(["--dark-mode", "-Playout=smetana"]));
  });

  test("a syntax error reads as the block's own line", () => {
    const stderr = "ERROR\n2\nSyntax Error? (Assumed diagram type: sequence)\nError line 3 in standard input\n";
    expect(plantUmlError(stderr, true)).toBe("Line 2: Syntax Error? (Assumed diagram type: sequence)");
    expect(plantUmlError(stderr, false)).toBe("Line 3: Syntax Error? (Assumed diagram type: sequence)");
    expect(plantUmlError("", false)).toBe("PlantUML could not read this diagram.");
    expect(plantUmlError("ERROR\n1\nCannot open URL\nError line 2 in standard input", false)).toBe("Line 2: Cannot open URL");
  });

  test("the cache key depends on the source and the theme", () => {
    expect(plantUmlKey("A -> B", false)).toBe(plantUmlKey("A -> B", false));
    expect(plantUmlKey("A -> B", false)).not.toBe(plantUmlKey("A -> B", true));
    expect(plantUmlKey("A -> B", false)).not.toBe(plantUmlKey("A -> C", false));
  });

  test("an empty block asks for nothing", async () => {
    expect(await renderPlantUml("  \n", false)).toEqual({ svg: null, message: "" });
  });
});
