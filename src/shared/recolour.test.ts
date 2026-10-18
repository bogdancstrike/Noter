import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { ICONS, iconsIn } from "./icons";
import {
  decodePng,
  encodePng,
  fromBase64,
  inflate,
  parseHex,
  recolouredBody,
  recolourPng,
  recolourSvg,
  toBase64,
} from "./recolour";

/** RGBA pixels as a PNG data URI. */
function png(width: number, height: number, pixels: number[]): string {
  return `data:image/png;base64,${toBase64(encodePng(width, height, new Uint8Array(pixels)))}`;
}

function pixelsOf(uri: string): number[] {
  return [...decodePng(fromBase64(uri.split(",")[1]!))!.pixels];
}

describe("the pieces", () => {
  test("base64 round trips", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    for (let n = 0; n <= bytes.length; n += 1) {
      const part = bytes.subarray(0, n);
      expect([...fromBase64(toBase64(part))]).toEqual([...part]);
      expect(toBase64(part)).toBe(Buffer.from(part).toString("base64"));
    }
  });

  test("inflate reads what zlib writes", () => {
    const text = new TextEncoder().encode("network ".repeat(3000) + "end");
    expect([...inflate(new Uint8Array(deflateSync(text)))]).toEqual([...text]);
    expect([...inflate(new Uint8Array(deflateSync(text, { level: 0 })))]).toEqual([...text]);
  });

  test("a PNG written here reads back", () => {
    const pixels = [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40];
    expect(pixelsOf(png(2, 2, pixels))).toEqual(pixels);
  });

  test("every device picture shipped decodes", () => {
    for (const set of ["classic", "ciscopng"]) {
      for (const icon of iconsIn(set)) {
        const uri = /data:image\/png;base64,[A-Za-z0-9+/=]+/.exec(icon.body)![0];
        expect(decodePng(fromBase64(uri.split(",")[1]!))).not.toBeNull();
      }
    }
  });
});

describe("recolouring", () => {
  test("coloured pixels take the hue; white, grey, black and clear ones stay", () => {
    const blue = [20, 110, 200, 255];
    const white = [255, 255, 255, 255];
    const grey = [120, 122, 124, 255];
    const clear = [20, 110, 200, 0];
    const out = pixelsOf(recolourPng(png(4, 1, [...blue, ...white, ...grey, ...clear]), "#d5333a")!);
    const [r, g, b] = out.slice(0, 3);
    expect(r!).toBeGreaterThan(150);
    expect(g!).toBeLessThan(80);
    expect(b!).toBeLessThan(90);
    expect(out.slice(4, 16)).toEqual([...white, ...grey, ...clear]);
  });

  test("the drawing's shading survives: darker blue stays darker", () => {
    const out = pixelsOf(recolourPng(png(2, 1, [40, 120, 220, 255, 20, 60, 110, 255]), "#28b14a")!);
    expect(out[1]!).toBeGreaterThan(out[5]!);
  });

  test("vector fills move and neutrals stay", () => {
    const body = `<path fill="#1f6bff"/><path fill="#fff" stroke="#333333"/><rect style="fill:rgb(20, 110, 200)"/>`;
    const out = recolourSvg(body, "#d8352b");
    expect(out).not.toContain("#1f6bff");
    expect(out).not.toContain("rgb(20, 110, 200)");
    expect(out).toContain(`fill="#fff"`);
    expect(out).toContain(`stroke="#333333"`);
    const hex = /fill="(#[0-9a-f]{6})"/.exec(out)![1]!;
    const [r, , b] = parseHex(hex)!;
    expect(r).toBeGreaterThan(b);
  });

  test("a line icon is not recoloured here: it takes a paint colour", () => {
    expect(recolouredBody(ICONS["lucide:server"]!, "#ff0000")).toBeNull();
  });

  test("copies are cached", () => {
    const icon = ICONS["classic:router"]!;
    expect(recolouredBody(icon, "#123456")).toBe(recolouredBody(icon, "#123456"));
  });
});
