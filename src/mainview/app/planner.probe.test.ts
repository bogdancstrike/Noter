import { beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, byText, click, key, settle } from "../../../test/app";
import { file, state } from "../state";

beforeAll(boot);

test("probe", async () => {
  await file.newProject(true);
  await settle();
  console.log(document.getElementById("planner")!.hidden, $("#planner-bar").outerHTML.slice(0, 600));
  console.log($$("#planner-body [id]").map((e) => e.id).join(" "));
  console.log(document.activeElement?.id);
  console.log($$(".pl-row").length, $("#planner-body .pl-chart").innerHTML.slice(0, 1500));
});
