import { heading, list, listItem, paragraph, table, tableRow } from "../shared/document";
import type { Block, ListBlock, ListStyle, NoterDoc } from "../shared/types";
import { blocksFromNative, headingHtml, InlineBuilder, noteOf, pictureBlock, plural, type RunStyle } from "./importcommon";
import { nativeFormat, tryNative } from "./native";

/**
 * A Rich Text Format file (.rtf) as a note.
 *
 * A small RTF reader, not a full one: paragraphs, bold, italic,
 * underline and strike-through, tabs, line breaks, `\uN` and `\'hh`
 * characters (in the file's own code page), links made with a HYPERLINK
 * field, headings from `\outlinelevel`, list paragraphs (bulleted, or
 * numbered when their marker is a number), simple `\cell`/`\row` tables
 * and PNG or JPEG pictures. Font, colour and style tables, document
 * info, headers and footers and every `{\* …}` group it does not know
 * are skipped. It never throws on what it meets inside the file.
 *
 * It runs in native code (native/src/importrtf.rs) when the module is
 * there, with the same answer; `readRtfScript` is the reader in script.
 */

/** Groups whose text is not the document's. */
const SKIP = new Set([
  "fonttbl", "colortbl", "info", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf",
  "listtable", "listoverridetable", "revtbl", "rsidtbl", "generator", "xmlnstbl", "themedata", "colorschememapping",
  "latentstyles", "datastore", "pgdsctbl", "mmathPr", "filetbl", "nonshppict", "footnote", "annotation", "atnid", "atnauthor",
  "object", "objdata", "bkmkstart", "bkmkend", "xe", "tc", "txe", "fldtype", "userprops", "docvar", "template",
]);

const SYMBOLS: Record<string, string> = {
  emdash: "—", endash: "–", bullet: "•", lquote: "‘", rquote: "’",
  ldblquote: "“", rdblquote: "”", emspace: " ", enspace: " ", qmspace: " ", tab: " ",
};

type Dest = "text" | "skip" | "pict" | "fldinst" | "pntext" | "stylesheet";

interface GroupState {
  style: RunStyle;
  dest: Dest;
  uc: number;
  /** Set on the group that opened a picture, a field's result or its instruction. */
  owns?: "pict" | "fldrslt" | "fld" | "style";
}

interface Para {
  text: InlineBuilder;
  inTable: boolean;
  outline: number; // -1 when none
  listLevel: number; // -1 when not a list paragraph
  marker: string;
}

function codepageDecoder(cp: number): TextDecoder {
  const label = cp === 932 ? "shift_jis" : cp === 936 ? "gbk" : cp === 949 ? "euc-kr" : cp === 950 ? "big5" : cp >= 874 && cp <= 1258 ? `windows-${cp}` : "windows-1252";
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder("windows-1252");
  }
}

/** A heading level from a style's name: "heading 2" is 2, "Title" is 1, deeper than 3 is 3. */
function headingFromName(name: string): number {
  const lower = name.replace(/;\s*$/, "").trim().toLowerCase();
  if (lower === "title") return 1;
  const match = /^heading\s*(\d)$/.exec(lower);
  return match ? Math.min(3, Math.max(1, Number(match[1]))) : 0;
}

export function readRtf(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const native = nativeFormat("rtfImport");
  const json = native ? tryNative(() => native(bytes, name)) : null;
  if (json === null) return readRtfScript(bytes, name, notes);
  const out = blocksFromNative(json);
  notes.push(...out.notes);
  return noteOf(name, out.blocks);
}

export function readRtfScript(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  // Bytes as Latin-1, one char per byte: RTF itself is 7-bit, and the
  // 8-bit bytes in it are decoded through its code page below.
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1"); // not TextDecoder("latin1"): that is windows-1252
  if (!/^\s*\{\\rtf/.test(source)) throw new Error(`${name} is not an RTF file.`);

  let decoder = codepageDecoder(1252);
  const blocks: Block[] = [];
  const stack: GroupState[] = [];
  let state: GroupState = { style: {}, dest: "text", uc: 1 };
  let para: Para = newPara();
  let pendingIgnorable = false;
  let skipChars = 0; // the fallback characters after a \uN
  let hexBytes: number[] = []; // \'hh run, decoded together for multi-byte code pages
  let pict: { hex: string[]; mime: string | null } | null = null;
  let fieldInstruction = "";
  let fieldHref: string | undefined;
  let skippedPictures = 0;
  let pendingPictures: Block[] = [];
  /** Style number → heading level, from the stylesheet. */
  const styleHeadings = new Map<number, number>();
  let styleEntry: { no: number; name: string; outline: number } | null = null;

  // A table being built: rows of cells of rich text.
  let rows: string[][] = [];
  let cells: string[] = [];
  let cellLines: string[] = [];
  let openList: ListBlock | null = null;

  function newPara(inTable = false): Para {
    return { text: new InlineBuilder(), inTable, outline: -1, listLevel: -1, marker: "" };
  }

  function flushHex(): void {
    if (!hexBytes.length) return;
    const text = decoder.decode(new Uint8Array(hexBytes));
    hexBytes = [];
    emit(text);
  }

  function emit(text: string): void {
    if (state.dest === "fldinst") {
      fieldInstruction += text;
      return;
    }
    if (state.dest === "pntext") {
      para.marker += text;
      return;
    }
    if (state.dest === "stylesheet") {
      if (styleEntry) styleEntry.name += text;
      return;
    }
    if (state.dest !== "text") return;
    para.text.add(text, fieldHref ? { ...state.style, href: fieldHref } : state.style);
  }

  function flushTable(): void {
    if (cells.length || cellLines.length) endRow();
    if (rows.length) {
      const width = Math.max(...rows.map((row) => row.length));
      const block = table(0, 0, "grid");
      block.rows = rows.map((row) => tableRow([...row, ...Array.from({ length: width - row.length }, () => "")]));
      blocks.push(block);
    }
    rows = [];
  }

  function endPara(): void {
    flushHex();
    if (para.inTable) {
      if (!para.text.empty) cellLines.push(para.text.html());
    } else {
      flushTable();
      const html = para.text.html();
      if (para.listLevel >= 0) {
        const style: ListStyle = /\d|^[a-z]{1,3}[.)]/i.test(para.marker.trim()) ? "ordered" : "bullet";
        if (!openList || openList.style !== style) {
          openList = list(style, []);
          blocks.push(openList);
        }
        openList.items.push(listItem(html, Math.min(3, para.listLevel)));
      } else {
        openList = null;
        if (para.outline >= 0 && !para.text.empty) blocks.push(heading(headingHtml(html), Math.min(3, para.outline + 1) as 1 | 2 | 3));
        else if (!para.text.empty) blocks.push(paragraph(html));
      }
    }
    blocks.push(...pendingPictures);
    pendingPictures = [];
    const keep = para;
    para = newPara(keep.inTable);
    para.outline = keep.outline;
    para.listLevel = keep.listLevel;
  }

  function endCell(): void {
    flushHex();
    if (!para.text.empty) cellLines.push(para.text.html());
    cells.push(cellLines.join("<br>"));
    cellLines = [];
    para = newPara(true);
  }

  function endRow(): void {
    if (cellLines.length) endCell();
    if (cells.length) rows.push(cells);
    cells = [];
  }

  function endPicture(): void {
    if (!pict) return;
    const hex = pict.hex.join("").replace(/[^0-9a-f]/gi, "");
    const data = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < data.length; i += 1) data[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const block = pictureBlock(data, pict.mime);
    if (block) pendingPictures.push(block);
    else skippedPictures += 1;
    pict = null;
  }

  function control(word: string, param: number | null): void {
    if (pendingIgnorable) {
      pendingIgnorable = false;
      if (word !== "shppict" && word !== "fldinst" && word !== "pntext" && word !== "pn") {
        state.dest = "skip";
        return;
      }
    }
    if (state.dest === "skip") return;
    if (state.dest === "pict") {
      if (word === "pngblip" && pict) pict.mime = "image/png";
      else if (word === "jpegblip" && pict) pict.mime = "image/jpeg";
      return;
    }
    if (word === "stylesheet") {
      state.dest = "stylesheet";
      return;
    }
    if (state.dest === "stylesheet") {
      // Only which styles are headings matters.
      if (word === "s") {
        state.owns = "style";
        styleEntry = { no: param ?? 0, name: "", outline: -1 };
      } else if (word === "outlinelevel" && styleEntry) styleEntry.outline = param ?? 0;
      return;
    }
    if (state.dest === "pntext") {
      // A list marker ("1.", a bullet): only its characters matter.
      if (word === "u") {
        let code = param ?? 0;
        if (code < 0) code += 65536;
        emit(String.fromCharCode(code));
        skipChars = state.uc;
      } else if (word in SYMBOLS) emit(SYMBOLS[word]!);
      return;
    }
    if (SKIP.has(word)) {
      state.dest = "skip";
      return;
    }
    const flag = param === null || param !== 0;
    switch (word) {
      case "ansicpg":
        if (param) decoder = codepageDecoder(param);
        break;
      case "par":
      case "sect":
      case "page":
        if (state.dest === "text") endPara();
        break;
      case "line":
        if (state.dest === "text") para.text.lineBreak();
        break;
      case "pard":
        para.inTable = false;
        para.outline = -1;
        para.listLevel = -1;
        break;
      case "intbl":
        para.inTable = true;
        break;
      case "cell":
        endCell();
        break;
      case "row":
        endRow();
        para = newPara(false);
        break;
      case "outlinelevel":
        para.outline = param ?? 0;
        break;
      case "s": {
        const level = styleHeadings.get(param ?? 0);
        if (level) para.outline = level - 1;
        break;
      }
      case "ls":
        if (para.listLevel < 0) para.listLevel = 0;
        break;
      case "ilvl":
        para.listLevel = param ?? 0;
        break;
      case "pntext":
      case "listtext":
        state.dest = "pntext";
        if (para.listLevel < 0) para.listLevel = 0;
        break;
      case "pn":
        state.dest = "skip";
        break;
      case "plain":
        state.style = {};
        break;
      case "b":
        state.style = { ...state.style, bold: flag };
        break;
      case "i":
        state.style = { ...state.style, italic: flag };
        break;
      case "ul":
      case "uld":
      case "uldb":
      case "ulw":
        state.style = { ...state.style, underline: flag };
        break;
      case "ulnone":
        state.style = { ...state.style, underline: false };
        break;
      case "strike":
      case "striked":
        state.style = { ...state.style, strike: flag };
        break;
      case "uc":
        state.uc = param ?? 1;
        break;
      case "u": {
        flushHex();
        let code = param ?? 0;
        if (code < 0) code += 65536;
        emit(String.fromCharCode(code));
        skipChars = state.uc;
        break;
      }
      case "pict":
        state.dest = "pict";
        state.owns = "pict";
        pict = { hex: [], mime: null };
        break;
      case "field":
        state.owns = "fld";
        break;
      case "fldinst":
        state.dest = "fldinst";
        fieldInstruction = "";
        break;
      case "fldrslt": {
        const match = /HYPERLINK\s+"([^"]+)"/i.exec(fieldInstruction) ?? /HYPERLINK\s+(\S+)/i.exec(fieldInstruction);
        fieldHref = match?.[1];
        state.owns = "fldrslt";
        break;
      }
      default:
        if (word in SYMBOLS) emit(SYMBOLS[word]!);
    }
  }

  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    if (ch === "{") {
      flushHex();
      stack.push(state);
      state = { ...state, owns: undefined };
      i += 1;
      continue;
    }
    if (ch === "}") {
      flushHex();
      if (state.owns === "pict") endPicture();
      if (state.owns === "fldrslt") fieldHref = undefined;
      // Set by control(), which TS cannot see from here.
      const entry = styleEntry as { no: number; name: string; outline: number } | null;
      if (state.owns === "style" && entry) {
        const level = entry.outline >= 0 && entry.outline < 9 ? Math.min(3, entry.outline + 1) : headingFromName(entry.name);
        if (level) styleHeadings.set(entry.no, level);
        styleEntry = null;
      }
      state = stack.pop() ?? state;
      pendingIgnorable = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = source[i + 1] ?? "";
      if (next === "'") {
        const byte = parseInt(source.slice(i + 2, i + 4), 16);
        i += 4;
        if (skipChars > 0) {
          skipChars -= 1;
          continue;
        }
        if (Number.isFinite(byte) && state.dest !== "skip") hexBytes.push(byte);
        continue;
      }
      flushHex();
      if (/[a-z]/i.test(next)) {
        const match = /^([a-z]+)(-?\d+)? ?/i.exec(source.slice(i + 1, i + 40))!;
        i += 1 + match[0].length;
        const word = match[1]!;
        const param = match[2] !== undefined ? Number(match[2]) : null;
        if (word === "bin") {
          i += Math.max(0, param ?? 0); // raw bytes: never text
          continue;
        }
        if (skipChars > 0 && word !== "u") {
          skipChars -= 1;
          continue;
        }
        control(word, param);
        continue;
      }
      i += 2;
      if (next === "*") pendingIgnorable = true;
      else if (skipChars > 0) skipChars -= 1;
      else if (next === "~") emit(" ");
      else if (next === "_") emit("-");
      else if (next === "\\" || next === "{" || next === "}") emit(next);
      else if (next === "\n" || next === "\r") {
        if (state.dest === "text") endPara();
      }
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    // Plain text up to the next special character.
    let j = i;
    while (j < n && source[j] !== "\\" && source[j] !== "{" && source[j] !== "}" && source[j] !== "\r" && source[j] !== "\n") j += 1;
    let run = source.slice(i, j);
    i = j;
    if (skipChars > 0) {
      const cut = Math.min(skipChars, run.length);
      run = run.slice(cut);
      skipChars -= cut;
    }
    if (!run) continue;
    if (state.dest === "pict") {
      (pict as { hex: string[] } | null)?.hex.push(run); // set by control(), which TS cannot see
      continue;
    }
    flushHex();
    // Bytes above 0x7f written raw are in the code page too.
    if (/[\u0080-ÿ]/.test(run)) emit(decoder.decode(Uint8Array.from(run, (c) => c.charCodeAt(0))));
    else emit(run);
  }
  flushHex();
  if (!para.text.empty || pendingPictures.length) endPara();
  flushTable();
  if (skippedPictures) notes.push(`${plural(skippedPictures, "picture")} in a format Noter cannot show left out`);
  return noteOf(name, blocks);
}
