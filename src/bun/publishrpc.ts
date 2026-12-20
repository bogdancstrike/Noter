/**
 * The RPC handler for "Publish as a static site", kept beside
 * `publish.ts` (which does the writing and is tested without Electrobun)
 * so `index.ts` only spreads it in.
 */
import { openFileDialog } from "./e2e";
import { homeDirectory } from "./files";
import { needsConfirm, writeSite } from "./publish";
import { buildSelection } from "./sitebuild";
import { servedSites, serveSite, stopAllSites, stopSite } from "./siteserver";
import type { SiteFile } from "../shared/sitebuilder";
import type { PublishResult, SelectionServed, ServedSite, SiteBuildOptions, SiteSelection } from "../shared/types";

// Served sites end with Noter, however it ends.
process.once("exit", stopAllSites);

export const publishHandlers = {
  publishSite: async ({
    files,
    selection,
    options,
    folder,
    overwrite,
  }: {
    files?: SiteFile[];
    selection?: SiteSelection;
    options?: SiteBuildOptions;
    folder?: string;
    overwrite?: boolean;
  }): Promise<PublishResult & { pages?: number; warnings?: string[] }> => {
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
      if (selection) {
        // A selection: asked about the folder first, then built here (Rust when loaded).
        const none = { cancelled: true, folder: target, files: 0, bytes: 0, removed: 0, pages: 0 };
        if (overwrite !== true && needsConfirm(target)) return { ...none, needsConfirm: true, message: "The folder has files that are not a Noter site" };
        const made = await buildSelection(selection, options ?? {});
        if (!made.built) return { ...none, message: "There is nothing to publish.", warnings: made.warnings };
        return { ...writeSite(made.built.files, target, true), pages: made.built.manifest.pages.length, warnings: made.warnings };
      }
      return writeSite(Array.isArray(files) ? files : [], target, overwrite === true);
    } catch (error) {
      return { cancelled: true, folder: target, files: 0, bytes: 0, removed: 0, message: error instanceof Error ? error.message : String(error) };
    }
  },
  /** Serves a built site on http://127.0.0.1:<free port>/; with `id`, replaces that site's files (pages open in a browser reload). */
  serveSite: ({ files, title, id }: { files: SiteFile[]; title: string; id?: string }): ServedSite =>
    serveSite(Array.isArray(files) ? files : [], typeof title === "string" ? title : "Site", id),
  /**
   * Builds a selection here (Rust when loaded, else script; bun/sitebuild.ts)
   * and serves it; with `id`, that site's files are replaced.
   */
  serveSelection: async ({ selection, options, id }: { selection: SiteSelection; options: SiteBuildOptions; id?: string }): Promise<SelectionServed> => {
    const made = await buildSelection(selection ?? {}, options ?? {});
    if (!made.built) return { site: null, title: made.title, pages: 0, sources: made.sources, warnings: made.warnings, engine: "script", ms: 0 };
    const facts = { title: made.title, sources: made.sources, warnings: made.warnings, engine: made.built.engine, ms: made.ms };
    // A site stopped while it was being built again stays stopped.
    if (id && !servedSites().some((site) => site.id === id)) return { ...facts, site: null, pages: 0 };
    return { ...facts, site: serveSite(made.built.files, made.title, id), pages: made.built.manifest.pages.length };
  },
  /** Stops serving a site; true when it was running. */
  stopServing: ({ id }: { id: string }): { stopped: boolean } => ({ stopped: stopSite(id) }),
  /** The sites being served. */
  servedSites: (): { sites: ServedSite[] } => ({ sites: servedSites() }),
};
