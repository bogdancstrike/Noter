/**
 * The native RTF reader (native/src/importrtf.rs) against the script one
 * (`readRtfScript`): hand-made files for every feature, every prefix of
 * them (files cut short), and thousands of random ones built from RTF's
 * own pieces. Same note, same notes for the reader, same error.
 */
import { describe, expect } from "bun:test";
import { fuzz, nativeNote, nativeTest, outcome, prefixes } from "../../test/helpers/nativediff";
import { PNG } from "../../test/helpers/importfixtures";
import { readRtf, readRtfScript } from "./importrtf";
import { nativeFormat } from "./native";

const enc = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const HEAD = String.raw`{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fswiss Arial;}{\f1 Symbol;}}{\colortbl;\red255\green0\blue0;}{\*\generator Some Writer;}{\info{\title Hidden title}{\author Someone}}`;

const FILES: string[] = [
  "",
  "not rtf",
  "  {\\rtf",
  HEAD + String.raw`\pard First line\par Second line\par}`,
  HEAD + String.raw`\pard Plain {\b bold} {\i italic} {\ul under}\ulnone  {\strike gone} \b0 x\par}`,
  HEAD + String.raw`\pard caf\'e9 \u8364? \uc2\u20013XY! \uc0\u8212 end\par}`,
  String.raw`{\rtf1\ansi\ansicpg1251 \'cf\'f0\'e8\'e2\'e5\'f2\par}`,
  String.raw`{\rtf1\ansi\ansicpg932 \'82\'a0\'82\'a2\par}`,
  String.raw`{\rtf1\ansi\ansicpg936 \'c4\'e3\'ba\'c3\par}`,
  String.raw`{\rtf1\ansi\ansicpg9999 \'e9\par}`,
  String.raw`{\rtf1 \u-10179?\u-8704? emoji\par}`,
  String.raw`{\rtf1 \u-10179?x lone\par}`,
  String.raw`{\rtf1{\stylesheet{\s0 Normal;}{\s1\outlinelevel0 heading 1;}{\s2 Heading 2;}{\s3 heading 9;}{\s4 Title;}}\pard\s1 Big\par\pard\s2 Mid\par\pard\s3 Deep\par\pard\s4 Top\par\pard\outlinelevel1 Direct\par}`,
  String.raw`{\rtf1\pard{\pntext 1.\tab}\ls1 one\par{\pntext 2.\tab}\ls1\ilvl1 two\par{\pntext \u8226?\tab}\ls1 dot\par\pard after\par}`,
  String.raw`{\rtf1\pard{\listtext a)}\ls1 alpha\par{\*\pn\pnlvlblt{\pntxtb\'b7}}\ls1 bullet\par\pard\par}`,
  String.raw`{\rtf1\pard{\field{\*\fldinst HYPERLINK "https://example.com/a?b=1"}{\fldrslt {\ul site}}} and {\field{\*\fldinst{ HYPERLINK mailto:x@y.z }}{\fldrslt mail}}\par}`,
  String.raw`{\rtf1\pard{\field{\*\fldinst HYPERLINK "javascript:alert(1)"}{\fldrslt bad}}\par}`,
  String.raw`{\rtf1\trowd\cellx1000\cellx2000\intbl a\cell {\b b}\cell\row\trowd\intbl c\par d\cell\cell e\cell\row\pard after\par}`,
  String.raw`{\rtf1\trowd\intbl only\cell}`,
  String.raw`{\rtf1\pard x{\pict\pngblip\picw1\pich1 ` + hex(PNG) + String.raw`}y\par{\pict\jpegblip ffd8ffe0}{\pict\wmetafile8 0102}{\pict\emfblip 01}\par}`,
  String.raw`{\rtf1{\*\shppict{\pict\pngblip ` + hex(PNG) + String.raw`}}{\nonshppict{\pict\wmetafile8 00}}}`,
  String.raw`{\rtf1 a\line b\line\line\par \emdash\endash\bullet\lquote\rquote\ldblquote\rdblquote\emspace\enspace\qmspace\tab|\~\_\-\\\{\}\par}`,
  String.raw`{\rtf1 {\header head}{\footer foot}{\footnote note}{\*\annotation ann} body\par\sect next\page last}`,
  String.raw`{\rtf1 \bin5 {}{}xafter\par}`,
  String.raw`{\rtf1 \b\i bold-italic\plain plain\par}`,
  "{\\rtf1 raw \xe9\xe8 bytes \x80\par}",
  "{\\rtf1 line\r\nbreaks\\\r\nhere\\\npar}",
  String.raw`{\rtf1 \abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz123 long word\par}`,
  String.raw`{\rtf1 \u12345678901234567890? \uc-1\u65 neg \uc1.5 x\par}`,
  String.raw`{\rtf1 \'zz \'4 \' \par}`,
  String.raw`{\rtf1 \constructor x\par}`,
  String.raw`{\rtf1 \tostring \toString y\par}`,
  String.raw`{\rtf1 }}}} extra closes {{ open\par`,
];

describe("native RTF reader", () => {
  const read = nativeFormat("rtfImport");
  const both = (bytes: Uint8Array) => {
    const script = outcome(() => {
      const notes: string[] = [];
      return { doc: readRtfScript(bytes, "Letter.rtf", notes), notes };
    });
    const native = outcome(() => nativeNote(read!(bytes, "Letter.rtf"), "Letter.rtf"));
    return { script, native };
  };

  nativeTest("rtfImport")("every feature reads the same", () => {
    let fallbacks = 0;
    for (const file of FILES) {
      const { script, native } = both(enc(file));
      if (native === "fallback") {
        fallbacks += 1;
        continue;
      }
      expect<unknown>({ file, out: native }).toEqual({ file, out: script });
    }
    // Only the lone surrogate and the inherited-name control words are left to the script.
    expect(fallbacks).toBe(3);
  });

  nativeTest("rtfImport")("files cut short read the same", () => {
    for (const file of FILES.slice(3)) {
      for (const bytes of prefixes(enc(file), 60)) {
        const { script, native } = both(bytes);
        if (native !== "fallback") expect<unknown>(native).toEqual(script);
      }
    }
  });

  nativeTest("rtfImport")("random RTF reads the same", () => {
    const pieces = [
      "{", "}", "\\par ", "\\pard", "\\b ", "\\b0 ", "\\i", "\\ul", "\\ulnone", "\\strike", "\\plain", "text ", "more", "é", "\xe9", "\\'e9", "\\'8", "\\u233?", "\\u-10179?\\u-8704?",
      "\\uc0", "\\uc2", "\\line", "\\tab", "\\*", "\\fonttbl", "\\stylesheet", "\\s1 ", "\\outlinelevel0", "heading 2;", "\\pntext 1.", "\\ls1", "\\ilvl2", "\\intbl", "\\cell",
      "\\row", "\\trowd", "\\pict", "\\pngblip", "89504e47", "\\field", "\\fldinst", " HYPERLINK \"http://a.b\"", "\\fldrslt", "\\bin3", "\\~", "\\_", "\\{", "\\\\", "\n", "\r\n",
      "\\ansicpg1251", "\\emdash", "\\bullet", "  ", "\\", "\\'", "<&>\"",
    ];
    let fallbacks = 0;
    const cases = fuzz(1234, 3000, pieces, 60);
    for (const body of cases) {
      const { script, native } = both(enc(`{\\rtf1 ${body}`));
      if (native === "fallback") {
        fallbacks += 1;
        continue;
      }
      expect<unknown>({ body, out: native }).toEqual({ body, out: script });
    }
    expect(fallbacks).toBeLessThan(cases.length / 10);
  });

  nativeTest("rtfImport")("readRtf answers through the native reader, and falls back where it declines", () => {
    const lone = enc(String.raw`{\rtf1 \u-10179?x lone\par}`);
    expect(readRtf(lone, "x.rtf").pages[0]!.blocks.length).toBe(readRtfScript(lone, "x.rtf").pages[0]!.blocks.length);
    expect(() => readRtf(enc("nope"), "x.rtf")).toThrow("x.rtf is not an RTF file.");
    const notes: string[] = [];
    readRtf(enc(String.raw`{\rtf1{\pict\wmetafile8 00}x\par}`), "x.rtf", notes);
    expect(notes).toEqual(["1 picture in a format Noter cannot show left out"]);
  });
});
