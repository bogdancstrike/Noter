/**
 * Excel workbooks: the parts are written by shared/xlsx.ts (the view
 * runs it too, under Tauri) and zipped here (bun/zip.ts); tables go
 * through the native writer (native/src/xlsx.rs) when it is there.
 */
import { tablesXlsxEntries, type TableSheet } from "../shared/xlsx";
import { projectXlsxEntries } from "../plugins/planner/planxlsx";
import type { Project } from "../shared/types";
import { nativeFormat, tryNative } from "./native";
import { zip } from "./zip";

export * from "../shared/xlsx";

export function toXlsx(project: Project): Uint8Array {
  return zip(projectXlsxEntries(project));
}

/** Past this many rows a sheet is the script's: its `Math.max(...)` over the rows runs out of stack somewhere beyond. */
const NATIVE_MAX_ROWS = 200_000;

/**
 * Tables as a workbook, one sheet each: numbers as numbers, the header
 * row bold, frozen and filtered. Written in native code
 * (native/src/xlsx.rs) when the module is there, part for part the same.
 */
export function tablesToXlsx(tables: TableSheet[]): Uint8Array {
  const native = nativeFormat("xlsxTables");
  if (native && tables.every((table) => table.rows.length <= NATIVE_MAX_ROWS)) {
    const bytes = tryNative(() => native(JSON.stringify(tables)));
    if (bytes) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return tablesToXlsxScript(tables);
}

export function tablesToXlsxScript(tables: TableSheet[]): Uint8Array {
  return zip(tablesXlsxEntries(tables));
}
