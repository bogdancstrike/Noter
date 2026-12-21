/**
 * The project formats only the back end's MPXJ reader opens (tools/mpp):
 * Microsoft Project, Primavera, GanttProject and the rest. MS Project XML
 * (.xml), Excel and CSV task lists read without it. The Rust back end's
 * list (native/src/rpc/constants.json) is generated from this one
 * (scripts/gen-rpc-constants.ts).
 */
export const PROJECT_EXTENSIONS = [
  ".mpp",
  ".mpt",
  ".mpx",
  ".xer",
  ".pmxml",
  ".pp",
  ".pod",
  ".gan",
  ".planner",
  ".sdef",
  ".fts",
  ".prx",
  ".ppx",
  ".cdpx",
  ".cdpz",
];

/** Whether a file of this name is one only the MPXJ reader opens. */
export function isBinaryPlan(name: string): boolean {
  const lower = name.toLowerCase();
  return PROJECT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
