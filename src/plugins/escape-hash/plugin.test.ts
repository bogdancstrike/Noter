import { describe, expect, test } from "bun:test";
import plugin from "./index";
import { activateAll, fakeApi, fieldOf } from "../fakeapi";

describe("escape-hash plugin", () => {
  test("hashes show and copy, and leave the text alone", async () => {
    const api = await activateAll(fakeApi({ field: fieldOf("abc") }), plugin);
    await api.run("escape-hash.md5");
    expect(api.clipboard).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(api.shown[0]!.title).toBe("MD5");
    expect(api.field!.text).toBe("abc");
    await api.run("escape-hash.crc32");
    await api.run("escape-hash.adler32");
    expect(api.shown).toHaveLength(3);
  });
  test("hash with nothing to work on asks for a selection", async () => {
    const api = await activateAll(fakeApi(), plugin);
    await api.run("escape-hash.md5");
    expect(api.toasts[0]!.message).toMatch(/Select some text/);
  });
  test("every transform runs on the selection", async () => {
    const api = await activateAll(fakeApi(), plugin);
    const ids = [...api.commandsById.keys()].filter((id) => !/md5|crc32|adler32/.test(id));
    expect(ids).toHaveLength(13);
    for (const id of ids) {
      api.field = fieldOf("4142");
      await api.run(id);
    }
    api.field = fieldOf("4142");
    await api.run("escape-hash.hex-decode");
    expect(api.field.text).toBe("AB");
    api.field = fieldOf("zz");
    await api.run("escape-hash.hex-decode");
    expect(api.toasts.at(-1)).toEqual({ message: "Hex may only hold 0-9 and a-f", kind: "error" });
  });
});
