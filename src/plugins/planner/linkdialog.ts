import { labelled } from "./controls";
import { plan, setLink, unlink } from "./plannerops";
import { durationLabel, parseDuration } from "./project";
import { h, modal, select, toast } from "./bridge";
import { LINK_TYPES, LINK_TYPE_LABEL, type LinkType } from "../../shared/types";

/** The dialog of one dependency: its type, its lag, or taking it off. */
export function linkDialog(key: string): void {
  const project = plan();
  if (!project) return;
  const [from, to] = key.split(">") as [string, string];
  const succ = project.tasks.find((task) => task.id === to);
  const found = succ?.links.find((entry) => entry.taskId === from);
  const pred = project.tasks.find((task) => task.id === from);
  if (!succ || !found || !pred) return;
  modal("Task dependency", (close) => {
    const type = select(
      LINK_TYPES.map((entry) => ({ value: entry, label: `${LINK_TYPE_LABEL[entry]} (${entry})` })),
      found.type,
      () => {},
    );
    const lag = h("input", { value: String(found.lag ? durationLabel(Math.abs(found.lag), project.calendar.hoursPerDay) : "0"), placeholder: "2d, 4h" }) as HTMLInputElement;
    if (found.lag < 0) lag.value = `-${lag.value}`;
    return [
      h(
        "div.modal__body",
        {},
        h("p", { text: `From: ${pred.name || "(unnamed)"}` }),
        h("p", { text: `To: ${succ.name || "(unnamed)"}` }),
        labelled("Type", type),
        labelled("Lag: 2d, 4h, or negative for a lead", lag),
      ),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--danger", {
          text: "Delete",
          onClick: () => {
            close();
            unlink(key);
          },
        }),
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", {
          text: "OK",
          onClick: () => {
            close();
            const text = lag.value.trim();
            const amount = parseDuration(text.replace(/^[-+]/, ""), project.calendar.hoursPerDay);
            if (amount === null) return void toast(`"${text}" is not a lag. Try 2d, 4h or -1d.`, "error");
            setLink(to, from, { type: type.value as LinkType, lag: text.startsWith("-") ? -amount : amount });
          },
        }),
      ),
    ];
  });
}
