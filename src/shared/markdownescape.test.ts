import { expect, test } from "bun:test";
import { escapeMd } from "./markdown";

/*
 * escapeMd scans only for the characters that may need a backslash
 * (a Markdown export of 20,000 pages spent most of its time in the
 * character-at-a-time loop). Held to that loop, kept here as it was.
 */

const WORD = /[\p{L}\p{N}]/u;
const TAG_CHAR = /[\p{L}\p{N}_/-]/u;
function before(text: string): string {
  const pieces = text.split(/(\[\[[^\]\n]+\]\])/);
  return pieces
    .map((piece, index) => {
      if (index % 2 === 1) return piece;
      let out = "";
      for (let i = 0; i < piece.length; i += 1) {
        const c = piece[i]!;
        const prev = piece[i - 1] ?? " ";
        const next = piece[i + 1] ?? " ";
        if ("\\`*[]<".includes(c)) out += `\\${c}`;
        else if ((c === "~" && next === "~") || (c === "=" && next === "=")) out += `\\${c}`;
        else if (c === "_" && !(WORD.test(prev) && WORD.test(next))) out += "\\_";
        else if (c === "#" && /\s/.test(prev) && TAG_CHAR.test(next)) out += "\\#";
        else if (c === "%" && next === "%") out += "\\%";
        else if (c === "$" && /\S/.test(next)) out += "\\$";
        else out += c;
      }
      return out.replace(/^#(?=[\p{L}\p{N}_/-])/u, "\\#");
    })
    .join("");
}

test("hand-made cases", () => {
  const cases = [
    "", "plain words", "#tag at start", " #tag", "a#b", "snake_case and _under_ __x__", "~~strike~~ ~one",
    "==mark== =x", "%%comment%% 50%", "$5 and $ x$", "[[Link]] and [x] and [[open", "*star* `code` <b> \\",
    "é_é ü_1 _é", "#", "#é", "##", "#\n#x", "a\u00a0#tag", "😀_😀", "[[a]]#b", "[[a\nb]]",
  ];
  for (const text of cases) expect(escapeMd(text)).toBe(before(text));
});

test("thousands of random texts", () => {
  let seed = 11;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const pool = ["a", "Z", "1", " ", "\n", "\t", "_", "#", "~", "=", "%", "$", "*", "`", "[", "]", "<", "\\", "é", "😀", "[[", "]]", "/", "-", "\u00a0"];
  for (let n = 0; n < 20_000; n += 1) {
    let text = "";
    const length = Math.floor(rand() * 16);
    for (let k = 0; k < length; k += 1) text += pool[Math.floor(rand() * pool.length)];
    expect(escapeMd(text)).toBe(before(text));
  }
});
