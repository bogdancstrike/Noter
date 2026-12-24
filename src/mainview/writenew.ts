/**
 * Writing under a name the person chose (docs/adr/0003-writing-files.md).
 * The back end refuses a name that is taken; here the person says what
 * happens: replace the file, keep both under a free name, or leave it.
 * Every "Save as" and export goes through `writeNew`.
 */
import type { Taken } from "../shared/types";
import { h, modal } from "./dom";

/** What a write is asked with besides its own params: the answer to the question. Spread last. */
export type How = { overwrite?: true; directory?: string; filename?: string };

/**
 * Runs a write; when the name is taken asks Replace / Save as "free" /
 * Cancel, and runs it again. An answer that still says `taken` is one the
 * person backed out of: nothing was written, and there is nothing to tell.
 */
export async function writeNew<T extends { taken?: Taken; message: string }>(write: (how: How) => Promise<T>): Promise<T> {
  let how: How = {};
  for (;;) {
    const answer = await write(how);
    const { taken } = answer;
    if (!taken) return answer;
    const choice = await ask(taken);
    if (choice === "cancel") return { ...answer, message: "" };
    how = choice === "replace" ? { overwrite: true, directory: taken.directory, filename: taken.name } : { directory: taken.directory, filename: taken.free };
  }
}

function ask(taken: Taken): Promise<"replace" | "free" | "cancel"> {
  return new Promise((resolve) => {
    modal(
      `“${taken.name}” already exists`,
      (close) => {
        const button = (look: string, text: string, choice: "replace" | "free" | "cancel", first = false) =>
          h(`button.btn${look}`, {
            type: "button",
            text,
            autofocus: first,
            onClick: () => {
              close();
              resolve(choice);
            },
          });
        return [
          h(
            "div.modal__body",
            {},
            h("p", { text: `There is a file with this name in ${taken.directory}.` }),
            h("p.hint", { text: "Replacing it cannot be undone: what it holds now is lost." }),
          ),
          h("div.modal__foot", {}, button(".btn--quiet", "Cancel", "cancel"), button("", "Replace", "replace"), button(".btn--primary", `Save as “${taken.free}”`, "free", true)),
        ];
      },
      () => resolve("cancel"),
    );
  });
}
