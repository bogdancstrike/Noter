/** Saves a note as one of the person's templates; a name that is taken is asked about (writenew.ts). */
import type { NoterDoc, Taken } from "../shared/types";
import { rpc } from "./state";
import { writeNew } from "./writenew";

export interface SavedTemplate {
  /** Null when nothing was written. */
  path: string | null;
  /** The name it has now: the free one when that was chosen. */
  name: string;
  /** Why it was not written; "" when the person backed out. */
  message: string;
  taken?: Taken;
}

export function saveTemplateAs(doc: NoterDoc, wanted: string): Promise<SavedTemplate> {
  return writeNew(async ({ overwrite, filename }): Promise<SavedTemplate> => {
    const name = filename ? filename.replace(/\.noter\.html$/i, "") : wanted;
    return { ...(await rpc.saveTemplate({ doc, name, ...(overwrite ? { overwrite } : {}) })), name };
  });
}
