/**
 * The RPC handler for "Publish as a static site", kept beside
 * `publish.ts` (which does the writing and is tested without Electrobun)
 * so `index.ts` only spreads it in.
 */
import { openFileDialog } from "./e2e";
import { homeDirectory } from "./files";
import { writeSite } from "./publish";
import { servedSites, serveSite, stopAllSites, stopSite } from "./siteserver";
import type { SiteFile } from "../shared/sitebuilder";
import type { PublishResult, ServedSite } from "../shared/types";

// Served sites end with Noter, however it ends.
process.once("exit", stopAllSites);

export const publishHandlers = {
  publishSite: async ({ files, folder, overwrite }: { files: SiteFile[]; folder?: string; overwrite?: boolean }): Promise<PublishResult> => {
    const target =
      folder ??
      (
        await openFileDialog({
          startingFolder: homeDirectory(),
          canChooseFiles: false,
          canChooseDirectory: true,
          allowsMultipleSelection: false,
        })
      ).filter(Boolean)[0];
    if (!target) return { cancelled: true, folder: null, files: 0, bytes: 0, removed: 0, message: "" };
    try {
      return writeSite(Array.isArray(files) ? files : [], target, overwrite === true);
    } catch (error) {
      return { cancelled: true, folder: target, files: 0, bytes: 0, removed: 0, message: error instanceof Error ? error.message : String(error) };
    }
  },
  /** Serves a built site on http://127.0.0.1:<free port>/; with `id`, replaces that site's files (pages open in a browser reload). */
  serveSite: ({ files, title, id }: { files: SiteFile[]; title: string; id?: string }): ServedSite =>
    serveSite(Array.isArray(files) ? files : [], typeof title === "string" ? title : "Site", id),
  /** Stops serving a site; true when it was running. */
  stopServing: ({ id }: { id: string }): { stopped: boolean } => ({ stopped: stopSite(id) }),
  /** The sites being served. */
  servedSites: (): { sites: ServedSite[] } => ({ sites: servedSites() }),
};
