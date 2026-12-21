import { h, modal } from "./dom";
import { file } from "./state";

/**
 * Discard changes (revert to saved), asked first: the browser's
 * confirm() does not show here. File › This note and the planner's
 * toolbar (`api.document.revert`) both come here.
 */
export function discardDialog(): void {
  modal("Discard changes?", (close) => [
    h(
      "div.modal__body",
      {},
      h("p", { text: "Everything changed since the note was last saved (or opened) goes. Undo brings it back if you change your mind." }),
    ),
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", { text: "Keep my changes", onClick: close }),
      h("button.btn.btn--danger", {
        text: "Discard changes",
        onClick: () => {
          close();
          file.revert();
        },
      }),
    ),
  ]);
}
