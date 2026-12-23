/**
 * Opening any file of the vault from the explorer: what Noter reads opens
 * here, the rest in the desktop's application for it. A program is never
 * started by a click: its folder is shown instead.
 */
import { file, rpc } from "./state";
import { toast } from "./dom";
import { BUILTIN_OWNERS, extensionOf, openingType } from "./filetypes";
import { vaultBaseName, vaultParent } from "../shared/treemoves";

const NOTES = /\.(noter|noter\.html|noter\.json|md|markdown|canvas|noter-workspace)$/i;
const PROGRAMS = /\.(exe|com|bat|cmd|msi|scr|lnk|ps1|vbs|vbe|jse|wsf|hta|reg|jar|appimage|desktop|app|command)$/i;
/** Windows runs these with its script host; elsewhere they open in an editor. */
const WINDOWS_SCRIPTS = /\.(js|wsh)$/i;

/**
 * Whether Noter opens a file of this name. A type whose plugin is off
 * counts: opening it says which plugin to turn on. An .xml is rarely a
 * plan, so it is left to the desktop (File › Open file still reads one).
 */
export function opensInNoter(path: string): boolean {
  if (NOTES.test(path)) return true;
  const ext = extensionOf(path, Object.keys(BUILTIN_OWNERS));
  return ext !== ".xml" && (!!openingType(path) || !!BUILTIN_OWNERS[ext]);
}

/** Whether the desktop would run a file of this name instead of showing it. */
export function isProgram(path: string, platform = navigator.platform): boolean {
  return PROGRAMS.test(path) || (/^win/i.test(platform) && WINDOWS_SCRIPTS.test(path));
}

export async function openAnyFile(path: string): Promise<void> {
  if (opensInNoter(path)) {
    await file.open(path);
    return;
  }
  const program = isProgram(path);
  const { ok } = await rpc.reveal({ path: program ? vaultParent(path) : path });
  const name = vaultBaseName(path);
  if (!ok) toast(`Could not open ${name}`, "error");
  else toast(program ? `${name} is a program: its folder is shown instead` : `${name} opens in its own application`, "info");
}
