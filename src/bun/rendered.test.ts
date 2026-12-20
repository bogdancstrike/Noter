import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportRendered, writeRendered } from "./rendered";

const dir = mkdtempSync(join(tmpdir(), "noter-rendered-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("writeRendered (the Electrobun twin of exportRendered)", () => {
  test("text, bytes and a zip; an error is thrown", async () => {
    expect(readFileSync(await writeRendered({ text: "a;b\r\n" }, join(dir, "t.csv")), "utf8")).toBe("a;b\r\n");
    expect([...readFileSync(await writeRendered({ base64: "AAEC" }, join(dir, "b.bin")))]).toEqual([0, 1, 2]);
    const docx = readFileSync(await writeRendered({ entries: [{ name: "word/document.xml", text: "<w:document/>" }, { name: "media/x.png", base64: "AAE=" }] }, join(dir, "sub", "d.docx")));
    expect(docx.subarray(0, 2).toString()).toBe("PK");
    expect(docx.includes("word/document.xml")).toBe(true);
    await expect(writeRendered({ error: "no table to write" }, join(dir, "e.csv"))).rejects.toThrow("no table to write");
  });

  test("exportRendered names the file with its extension once, and a cancelled folder writes nothing", async () => {
    const done = await exportRendered({ rendered: { text: "x" }, extension: "csv", filename: "Prices.csv", directory: dir }, async () => null);
    expect(done).toEqual({ cancelled: false, path: join(dir, "Prices.csv"), message: "Exported Prices.csv" });
    expect(readFileSync(join(dir, "Prices.csv"), "utf8")).toBe("x");
    expect(await exportRendered({ rendered: { text: "x" }, extension: ".csv", filename: "n" }, async () => null)).toEqual({ cancelled: true, path: null, message: "" });
    expect((await exportRendered({ rendered: { error: "bad" }, extension: ".csv", filename: "n", directory: dir }, async () => null)).message).toBe("bad");
  });
});
