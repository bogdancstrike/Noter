import { describe, expect, test } from "bun:test";
import { encoded } from "./encoding";

describe("a CSV file's encoding", () => {
  test("Windows-1252: every byte comes back as it was, and a character it does not have is told", () => {
    const all = Uint8Array.from({ length: 256 }, (_, byte) => byte);
    const text = new TextDecoder("windows-1252").decode(all);
    expect(encoded(text, "windows-1252")).toEqual(all);
    expect(encoded("caf\u00e9 \u20ac", "windows-1252")).toEqual(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]));
    expect(encoded("\u0219i", "windows-1252")).toBeNull();
    expect(encoded("\u{1F600}", "windows-1252")).toBeNull();
  });
  test("UTF-16 in either byte order, and UTF-8", () => {
    expect(encoded("\ufeff\u0219", "utf-16le")).toEqual(new Uint8Array([0xff, 0xfe, 0x19, 0x02]));
    expect(encoded("\ufeff\u0219", "utf-16be")).toEqual(new Uint8Array([0xfe, 0xff, 0x02, 0x19]));
    expect(encoded("\u0219", "utf-8")).toEqual(new Uint8Array([0xc8, 0x99]));
  });
});
