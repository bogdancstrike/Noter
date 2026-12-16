/**
 * The RPC handler for "Publish as a static site", kept beside
 * `publish.ts` (which does the writing and is tested without Electrobun)
 * so `index.ts` only spreads it in.
 */
import { Utils } from "electrobun/bun";
import { homeDirectory } from "./files";
import { writeSite } from "./publish";
import type { SiteFile } from "../shared/sitebuilder";
import type { PublishResult } from "../shared/types";

export const publishHandlers = {
  publishSite: async ({ files, folder, overwrite }: { files: SiteFile[]; folder?: string; overwrite?: boolean }): Promise<PublishResult> => {
    const target =
      folder ??
      (
        await Utils.openFileDialog({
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
};
