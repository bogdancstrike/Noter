/**
 * A plan on the page: the chart as it prints, the facts above it, and a
 * bar for how it is shown. Editing the plan itself happens in the
 * planner (the plugin's mode), the way a diagram is drawn in the studio.
 * The block's `render` (`api.registerBlock`, index.ts): changes go
 * through `ctx.update`, one undo step each.
 */
import type { BlockContext } from "../../mainview/plugins/api";
import { iconSvg } from "../../shared/icons";
import { GANTT_COLUMNS, GANTT_COLUMN_LABEL, GANTT_SCALES, type ProjectBlock } from "../../shared/types";
import { h, menu, planner } from "./bridge";
import { renderGantt } from "./gantt";
import { exportPlanPicture } from "./planner";
import { stoppedText } from "./limits";
import { formatDate, projectStats, schedule } from "./project";

export function renderPlanBlock(ctx: BlockContext<ProjectBlock>): void {
  const block = ctx.data;
  const project = block.project;
  const view = project.view;
  const result = schedule(project, false);
  const stats = projectStats(project, result);
  const change = (mutate: (block: ProjectBlock) => void) => ctx.update((data) => mutate(data));

  const chart = h("div.dgm__canvas.plan__chart", {
    html: renderGantt(project).svg,
    role: "img",
    "aria-label": `Gantt chart of ${project.name}: double-click to open it in the planner`,
  });
  chart.addEventListener("dblclick", () => planner.open(ctx.id));
  // A caret on a summary folds it right here on the page as well.
  chart.addEventListener("click", (event) => {
    const caret = (event.target as Element).closest("[data-toggle]");
    if (!caret) return;
    const id = caret.getAttribute("data-toggle")!;
    change((data) => {
      const shown = data.project.view;
      shown.collapsed = shown.collapsed.includes(id) ? shown.collapsed.filter((entry) => entry !== id) : [...shown.collapsed, id];
    });
  });

  const toggle = (label: string, on: boolean, hint: string, flip: (data: ProjectBlock) => void) =>
    h("button.btn.btn--tiny", { text: label, title: hint, class: on ? "btn--on" : "", "aria-pressed": String(on), onClick: () => change(flip) });

  const caption = h("input.dgm__caption", { value: block.caption, placeholder: "Caption (optional)" }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    change((data) => {
      data.caption = caption.value;
    }),
  );

  const columnsButton = h("button.btn.btn--tiny", { text: "Columns", title: "Which columns the table shows" });
  columnsButton.addEventListener("click", () =>
    menu(
      columnsButton,
      GANTT_COLUMNS.map((column) => ({
        label: GANTT_COLUMN_LABEL[column],
        className: view.columns.includes(column) ? "on" : "",
        run: () =>
          change((data) => {
            const shown = data.project.view;
            shown.columns = shown.columns.includes(column)
              ? shown.columns.filter((entry) => entry !== column)
              : GANTT_COLUMNS.filter((entry) => entry === column || shown.columns.includes(entry));
          }),
      })),
    ),
  );

  const summaries = project.tasks.filter((_, i) => project.tasks[i + 1] && project.tasks[i + 1]!.level > project.tasks[i]!.level).map((task) => task.id);

  ctx.el.append(
    h(
      "figure.dgm.plan",
      {},
      h("p.plan__facts", {
        text:
          `${project.name} \u00b7 ${stats.tasks} task${stats.tasks === 1 ? "" : "s"} \u00b7 ${formatDate(stats.start)} \u2192 ${formatDate(stats.finish)} \u00b7 ` +
          `${stats.workdays} working days \u00b7 ${stats.percent}% done \u00b7 ${stats.critical} critical` +
          (result.stopped.length ? ` \u00b7 ${stoppedText(result.stopped.length)}` : ""),
      }),
      chart,
      h(
        "div.dgm__bar",
        {},
        h("button.btn.btn--primary.btn--tiny", {
          html: `${iconSvg("lucide:calendar-clock", 12)}<span>Open planner</span>`,
          title: "Edit tasks, links, resources and the calendar (or double-click the chart)",
          onClick: () => planner.open(ctx.id),
        }),
        h("span.dgm__sep", {}),
        ...GANTT_SCALES.map((scale) =>
          toggle(scale[0]!.toUpperCase() + scale.slice(1), view.scale === scale, `Zoom to ${scale}s`, (data) => {
            data.project.view.scale = scale;
          }),
        ),
        h("span.dgm__sep", {}),
        toggle("Critical path", view.critical, "Show the tasks that decide the finish date in red", (data) => {
          data.project.view.critical = !data.project.view.critical;
        }),
        toggle("Links", view.links, "Draw the arrows between linked tasks", (data) => {
          data.project.view.links = !data.project.view.links;
        }),
        project.tasks.some((task) => task.baseline)
          ? toggle("Baseline", view.baseline, "Show the saved baseline under each bar", (data) => {
              data.project.view.baseline = !data.project.view.baseline;
            })
          : null,
        columnsButton,
        h("button.btn.btn--tiny", {
          text: "Picture",
          title: "Export the Gantt chart, timeline, network, calendar or usage as PNG or SVG",
          onClick: () => exportPlanPicture(ctx.id),
        }),
        summaries.length
          ? h("button.btn.btn--tiny", {
              text: view.collapsed.length ? "Expand all" : "Phases only",
              title: view.collapsed.length ? "Show every task" : "Fold every phase to its summary",
              onClick: () =>
                change((data) => {
                  const shown = data.project.view;
                  shown.collapsed = shown.collapsed.length
                    ? []
                    : data.project.tasks.filter((task) => task.level === 1 && summaries.includes(task.id)).map((task) => task.id);
                }),
            })
          : null,
        caption,
      ),
    ),
  );
}
