import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLANTUML_VERSION, plantUmlJarPath, renderPlantUml } from "./plantuml";

/*
 * renderPlantUml end to end, with Java, the jar download and the JVM all
 * stubbed: Bun.which, Bun.spawn and fetch are replaced per test and put
 * back afterwards, so nothing runs and nothing touches the network.
 */

type Spawned = { command: string[]; stdin: string };

const real = { which: Bun.which, spawn: Bun.spawn, fetch: globalThis.fetch, hasher: Bun.CryptoHasher, setTimeout: globalThis.setTimeout };
const env = { jar: process.env.NOTER_PLANTUML_JAR, cache: process.env.XDG_CACHE_HOME };
const scratch = mkdtempSync(join(tmpdir(), "noter-plantuml-"));
const jar = join(scratch, "plantuml.jar");
writeFileSync(jar, "not really a jar");

let spawned: Spawned[] = [];

function stubWhich(found: Record<string, string | null>): void {
  (Bun as { which: unknown }).which = (name: string) => found[name] ?? null;
}

/** Bun.spawn answering with one exit code and output; `hang` waits for kill(). */
function stubSpawn(reply: { code?: number; stdout?: string; stderr?: string; hang?: boolean; throws?: string }): void {
  (Bun as { spawn: unknown }).spawn = (command: string[], options: { stdin: Uint8Array }) => {
    if (reply.throws) throw new Error(reply.throws);
    spawned.push({ command, stdin: new TextDecoder().decode(options.stdin) });
    let kill = () => {};
    const exited = reply.hang ? new Promise<number>((resolve) => (kill = () => resolve(143))) : Promise.resolve(reply.code ?? 0);
    return { exited, stdout: reply.stdout ?? "", stderr: reply.stderr ?? "", kill: () => kill() };
  };
}

beforeEach(() => {
  spawned = [];
  process.env.NOTER_PLANTUML_JAR = jar;
});

afterEach(() => {
  (Bun as { which: unknown }).which = real.which;
  (Bun as { spawn: unknown }).spawn = real.spawn;
  (Bun as { CryptoHasher: unknown }).CryptoHasher = real.hasher;
  globalThis.fetch = real.fetch;
  globalThis.setTimeout = real.setTimeout;
  if (env.jar === undefined) delete process.env.NOTER_PLANTUML_JAR;
  else process.env.NOTER_PLANTUML_JAR = env.jar;
  process.env.XDG_CACHE_HOME = env.cache;
  setSystemTime();
});

describe("renderPlantUml without the tools", () => {
  test("without Java it says what to install, and runs nothing", async () => {
    stubWhich({});
    stubSpawn({ code: 0 });
    const result = await renderPlantUml("A -> B", false);
    expect(result.svg).toBeNull();
    expect(result.message).toContain("PlantUML needs Java 11");
    expect(spawned).toHaveLength(0);
  });

  test("NOTER_PLANTUML_JAR pointing at nothing is named", async () => {
    stubWhich({ java: "/usr/bin/java" });
    process.env.NOTER_PLANTUML_JAR = join(scratch, "missing.jar");
    const result = await renderPlantUml("A -> B", false);
    expect(result).toEqual({ svg: null, message: `NOTER_PLANTUML_JAR points at ${join(scratch, "missing.jar")}, which does not exist.` });
  });
});

describe("the jar download", () => {
  test("a failed download is reported, held for a minute, then tried again; a verified one lands in the cache", async () => {
    stubWhich({ java: "/usr/bin/java" });
    delete process.env.NOTER_PLANTUML_JAR;
    const cacheHome = mkdtempSync(join(tmpdir(), "noter-plantuml-cache-"));
    process.env.XDG_CACHE_HOME = cacheHome;
    const target = plantUmlJarPath();
    expect(target).toBe(join(cacheHome, "noter", "tools", `plantuml-${PLANTUML_VERSION}.jar`));

    // 1. GitHub says no.
    const fetched: string[] = [];
    let answer = () => new Response("gone", { status: 404 });
    globalThis.fetch = (async (url: string) => {
      fetched.push(String(url));
      return answer();
    }) as unknown as typeof fetch;

    const first = await renderPlantUml("A -> B", false);
    expect(first.pending).toBe(true);
    expect(first.message).toContain(`Downloading PlantUML ${PLANTUML_VERSION}`);
    // A second ask while the download runs starts no second one.
    expect((await renderPlantUml("A -> C", false)).pending).toBe(true);
    await Bun.sleep(5);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]).toContain(`/v${PLANTUML_VERSION}/plantuml-${PLANTUML_VERSION}.jar`);

    const failed = await renderPlantUml("A -> B", false);
    expect(failed.pending).toBeUndefined();
    expect(failed.message).toContain("Could not download PlantUML");
    expect(failed.message).toContain("GitHub answered 404");
    expect(fetched).toHaveLength(1);

    // 2. A minute later it is tried again; bytes that do not match the checksum are refused.
    setSystemTime(new Date(Date.now() + 61_000));
    answer = () => new Response(new Uint8Array([1, 2, 3]));
    expect((await renderPlantUml("A -> B", false)).pending).toBe(true);
    await Bun.sleep(5);
    expect(fetched).toHaveLength(2);
    expect((await renderPlantUml("A -> B", false)).message).toContain("did not match PlantUML's published checksum");
    expect(existsSync(target)).toBe(false);

    // 3. Bytes that check out are moved into place (the hash is stubbed: no preimage at hand).
    setSystemTime(new Date(Date.now() + 122_000));
    const expected = "e9bc9e6b2eb715e8c0c929f3dcb5fc1923be13f37599b09c293c66d354e88686";
    (Bun as { CryptoHasher: unknown }).CryptoHasher = class {
      update() {
        return this;
      }
      digest() {
        return expected;
      }
    };
    answer = () => new Response("the jar");
    expect((await renderPlantUml("A -> D", false)).pending).toBe(true);
    await Bun.sleep(5);
    (Bun as { CryptoHasher: unknown }).CryptoHasher = real.hasher;
    expect(readFileSync(target, "utf8")).toBe("the jar");
    expect(existsSync(`${target}.part`)).toBe(false);

    // Now the jar is there, so a render runs it.
    stubSpawn({ code: 0, stdout: "<svg><g/></svg>" });
    expect((await renderPlantUml("A -> E", false)).svg).toBe("<svg><g/></svg>");
    expect(spawned[0]!.command).toContain(target);
  });
});

describe("rendering", () => {
  test("the source goes in on stdin, wrapped; the SVG comes back sanitized and is cached", async () => {
    stubWhich({ java: "/usr/bin/java", dot: null });
    stubSpawn({ code: 0, stdout: 'warning text\n<svg onload="x()"><script>bad()</script><rect/></svg>' });
    const result = await renderPlantUml("Alice -> Bob", true);
    expect(result).toEqual({ svg: "<svg><rect/></svg>", message: "" });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.stdin).toBe("@startuml\nAlice -> Bob\n@enduml\n");
    expect(spawned[0]!.command).toEqual(expect.arrayContaining(["java", "-jar", jar, "--dark-mode", "-Playout=smetana"]));

    // The same source and theme again: from the cache, no JVM.
    expect(await renderPlantUml("Alice -> Bob", true)).toEqual(result);
    expect(spawned).toHaveLength(1);
    // The light copy is a separate render; Graphviz is used when `dot` is there.
    stubWhich({ java: "/usr/bin/java", dot: "/usr/bin/dot" });
    await renderPlantUml("Alice -> Bob", false);
    expect(spawned).toHaveLength(2);
    expect(spawned[1]!.command).not.toContain("-Playout=smetana");
  });

  test("a syntax error (exit 200) is reported by line and cached; other failures are not cached", async () => {
    stubWhich({ java: "/usr/bin/java" });
    stubSpawn({ code: 200, stderr: "ERROR\n2\nSyntax Error?\nError line 3 in standard input\n" });
    expect((await renderPlantUml("bad syntax", false)).message).toBe("Line 2: Syntax Error?");
    expect((await renderPlantUml("bad syntax", false)).message).toBe("Line 2: Syntax Error?");
    expect(spawned).toHaveLength(1);

    stubSpawn({ code: 1, stderr: "Picked up JAVA_OPTIONS\nOut of memory" });
    expect((await renderPlantUml("big one", false)).message).toBe("Out of memory");
    await renderPlantUml("big one", false);
    expect(spawned).toHaveLength(3);
  });

  test("no picture on stdout, a JVM that will not start, and a render that runs too long", async () => {
    stubWhich({ java: "/usr/bin/java" });
    stubSpawn({ code: 0, stdout: "nothing useful" });
    expect((await renderPlantUml("one", false)).message).toBe("PlantUML did not return a picture.");

    stubSpawn({ throws: "spawn java ENOENT" });
    expect((await renderPlantUml("two", false)).message).toBe("spawn java ENOENT");

    // The 20 s timer fires at once: the child is killed and the render says so.
    globalThis.setTimeout = ((fn: () => void, ms: number) => {
      if (ms === 20_000) fn();
      return 0;
    }) as unknown as typeof setTimeout;
    stubSpawn({ hang: true });
    const slow = await renderPlantUml("three", false);
    expect(slow.message).toBe("PlantUML took longer than 20 s and was stopped.");
  });

  test("the cache keeps at most 200 diagrams, dropping the oldest", async () => {
    stubWhich({ java: "/usr/bin/java" });
    stubSpawn({ code: 0, stdout: "<svg></svg>" });
    for (let i = 0; i < 201; i += 1) await renderPlantUml(`cached ${i}`, false);
    expect(spawned).toHaveLength(201);
    await renderPlantUml("cached 200", false);
    expect(spawned).toHaveLength(201);
    await renderPlantUml("cached 0", false);
    expect(spawned).toHaveLength(202);
  });
});
