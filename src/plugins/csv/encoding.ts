/**
 * Text as the bytes of the encoding a CSV file came in, by the name the
 * back end gives it (`decode_text`, native/src/importsheet.rs).
 * Pure, DOM-free; tested in encoding.test.ts.
 */

/** The byte of each character Windows-1252 has. */
function ansiBytes(): Map<string, number> {
  const all = Uint8Array.from({ length: 256 }, (_, byte) => byte);
  return new Map([...new TextDecoder("windows-1252").decode(all)].map((char, byte) => [char, byte]));
}

/** The bytes, or null when the encoding does not have every character of the text. */
export function encoded(text: string, encoding: string): Uint8Array | null {
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    const view = new DataView(new ArrayBuffer(text.length * 2));
    for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), encoding === "utf-16le");
    return new Uint8Array(view.buffer);
  }
  if (encoding !== "windows-1252") return new TextEncoder().encode(text);
  const bytes = ansiBytes();
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const byte = bytes.get(text[i]!);
    if (byte === undefined) return null;
    out[i] = byte;
  }
  return out;
}
