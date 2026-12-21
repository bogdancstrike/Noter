import { describe, expect, test } from "bun:test";
import { makeTask, outline, schedule, emptyProject, addLink } from "./project";
import { canPlaceTask, copyTasks, insertCopies, movingIds, placeTask, refreshCopies, rootIndexes, sameOutline, sortSiblings } from "./projecttree";
import type { ProjectTask } from "../../shared/types";

/** A plan from "name:level" pairs, ids equal to names. */
function tasks(...spec: string[]): ProjectTask[] {
  return spec.map((entry) => {
    const [name, level] = entry.split(":") as [string, string];
    return makeTask({ id: name, name, level: Number(level) });
  });
}

/** The outline as "name:level" again, to compare. */
const shape = (list: ProjectTask[] | null) => list?.map((task) => `${task.id}:${task.level}`) ?? null;

describe("placeTask", () => {
  const plan = () => tasks("A:1", "A1:2", "A2:2", "B:1", "B1:2", "C:1");

  test("reorders a task before another", () => {
    expect(shape(placeTask(plan(), ["C"], "A", "before"))).toEqual(["C:1", "A:1", "A1:2", "A2:2", "B:1", "B1:2"]);
  });

  test("after a summary lands after its whole subtree, as a sibling", () => {
    expect(shape(placeTask(plan(), ["C"], "A", "after"))).toEqual(["A:1", "A1:2", "A2:2", "C:1", "B:1", "B1:2"]);
  });

  test("inside nests as the last subtask, at any depth", () => {
    expect(shape(placeTask(plan(), ["C"], "A", "inside"))).toEqual(["A:1", "A1:2", "A2:2", "C:2", "B:1", "B1:2"]);
    expect(shape(placeTask(plan(), ["C"], "A1", "inside"))).toEqual(["A:1", "A1:2", "C:3", "A2:2", "B:1", "B1:2"]);
  });

  test("a summary moves with its whole subtree, levels shifted together", () => {
    expect(shape(placeTask(plan(), ["B"], "A1", "inside"))).toEqual(["A:1", "A1:2", "B:3", "B1:4", "A2:2", "C:1"]);
    expect(shape(placeTask(plan(), ["A"], "C", "after"))).toEqual(["B:1", "B1:2", "C:1", "A:1", "A1:2", "A2:2"]);
  });

  test("a subtask brought out to the top level", () => {
    expect(shape(placeTask(plan(), ["A2"], "C", "after"))).toEqual(["A:1", "A1:2", "B:1", "B1:2", "C:1", "A2:1"]);
  });

  test("several picked tasks move together, in their order", () => {
    expect(shape(placeTask(plan(), ["C", "A1"], "B1", "after"))).toEqual(["A:1", "A2:2", "B:1", "B1:2", "A1:2", "C:2"]);
  });

  test("a pick inside another picked task goes with it, not twice", () => {
    expect(rootIndexes(plan(), ["A1", "A"])).toEqual([0]);
    expect(shape(placeTask(plan(), ["A", "A1"], "C", "after"))).toEqual(["B:1", "B1:2", "C:1", "A:1", "A1:2", "A2:2"]);
  });

  test("into its own subtree, or onto itself, is refused", () => {
    expect(placeTask(plan(), ["A"], "A1", "inside")).toBeNull();
    expect(placeTask(plan(), ["A"], "A", "after")).toBeNull();
    expect(placeTask(plan(), ["A", "C"], "C", "before")).toBeNull();
    expect(canPlaceTask(plan(), ["A"], "A2")).toBe(false);
    expect(canPlaceTask(plan(), ["A"], "B1")).toBe(true);
    expect(movingIds(plan(), ["A"])).toEqual(new Set(["A", "A1", "A2"]));
  });

  test("nothing to move, or a target that is gone, is refused", () => {
    expect(placeTask(plan(), [], "A", "before")).toBeNull();
    expect(placeTask(plan(), ["Z"], "A", "before")).toBeNull();
    expect(placeTask(plan(), ["C"], "Z", "before")).toBeNull();
  });

  test("a drop where it already is changes nothing", () => {
    const list = plan();
    expect(sameOutline(placeTask(list, ["B"], "A", "after")!, list)).toBe(true);
    expect(sameOutline(placeTask(list, ["A2"], "A", "inside")!, list)).toBe(true);
  });

  test("does not touch the list it was given", () => {
    const list = plan();
    const before = shape(list);
    placeTask(list, ["B"], "A1", "inside");
    expect(shape(list)).toEqual(before);
  });

  test("links survive a move and the summaries roll up again", () => {
    const project = emptyProject("P", "2026-10-19");
    project.tasks = [
      makeTask({ id: "a", name: "a", level: 1, duration: 2, start: "2026-10-19" }),
      makeTask({ id: "b", name: "b", level: 1, duration: 3, start: "2026-10-19" }),
      makeTask({ id: "c", name: "c", level: 1, duration: 1, start: "2026-10-19" }),
    ];
    expect(addLink(project, "a", "b")).toBeNull();
    schedule(project);
    project.tasks = placeTask(project.tasks, ["b"], "c", "inside")!;
    schedule(project);
    const c = project.tasks.find((task) => task.id === "c")!;
    const b = project.tasks.find((task) => task.id === "b")!;
    expect(outline(project.tasks).summary[1]).toBe(true);
    expect(b.links.map((entry) => entry.taskId)).toEqual(["a"]);
    // c now spans b, which follows a.
    expect(c.start).toBe(b.start);
    expect(c.finish).toBe(b.finish);
    expect(b.start > "2026-10-19").toBe(true);
  });
});

describe("copies", () => {
  let n = 0;
  const id = () => `n${++n}`;

  test("copy a subtree with fresh ids, links inside kept, links outside dropped", () => {
    const list = tasks("A:1", "A1:2", "A2:2", "B:1");
    list[2]!.links = [{ taskId: "A1", type: "FS", lag: 0 }];
    list[1]!.links = [{ taskId: "B", type: "FS", lag: 0 }];
    list[0]!.baseline = { start: "2026-01-01", finish: "2026-01-02" };
    n = 0;
    const copies = copyTasks(list, ["A"], id);
    expect(copies.map((task) => `${task.id}:${task.name}:${task.level}`)).toEqual(["n1:A:1", "n2:A1:2", "n3:A2:2"]);
    expect(copies[2]!.links).toEqual([{ taskId: "n2", type: "FS", lag: 0 }]);
    expect(copies[1]!.links).toEqual([]);
    expect(copies[0]!.baseline).toBeNull();
    expect(copies.every((task) => task.uid === 0)).toBe(true);
    // The originals are untouched.
    expect(list[1]!.links).toEqual([{ taskId: "B", type: "FS", lag: 0 }]);
  });

  test("levels are made relative to the shallowest copied task", () => {
    const list = tasks("A:1", "A1:2", "A11:3", "A2:2");
    n = 0;
    expect(copyTasks(list, ["A1", "A2"], id).map((task) => task.level)).toEqual([1, 2, 1]);
  });

  test("insert after a task's subtree at its level, or at the end", () => {
    const list = tasks("A:1", "A1:2", "B:1");
    const copies = copyTasks(list, ["A"], id);
    expect(shape(insertCopies(list, "A", copies))!.map((entry) => entry.split(":")[1])).toEqual(["1", "2", "1", "2", "1"]);
    expect(insertCopies(list, "A1", copies).map((task) => task.level)).toEqual([1, 2, 2, 3, 1]);
    expect(insertCopies(list, null, copies).slice(-2).map((task) => task.level)).toEqual([1, 2]);
  });

  test("a second paste gets ids of its own", () => {
    const list = tasks("A:1", "A1:2");
    list[1]!.links = [];
    const first = copyTasks(list, ["A"], id);
    const again = refreshCopies(first, id);
    expect(again.map((task) => task.id)).not.toEqual(first.map((task) => task.id));
    expect(again.map((task) => task.level)).toEqual([1, 2]);
  });
});

describe("sortSiblings", () => {
  test("sorts each group of siblings, subtrees kept under their tasks", () => {
    const list = tasks("C:1", "C2:2", "C1:2", "A:1", "B:1", "B2:2", "B1:2");
    expect(shape(sortSiblings(list, (task) => task.name))).toEqual(["A:1", "B:1", "B1:2", "B2:2", "C:1", "C1:2", "C2:2"]);
    expect(shape(sortSiblings(list, (task) => task.name, true))).toEqual(["C:1", "C2:2", "C1:2", "B:1", "B2:2", "B1:2", "A:1"]);
  });

  test("numbers sort as numbers, ties keep their order", () => {
    const list = tasks("x:1", "y:1", "z:1");
    list[0]!.duration = 10;
    list[1]!.duration = 2;
    list[2]!.duration = 2;
    expect(sortSiblings(list, (task) => task.duration).map((task) => task.id)).toEqual(["y", "z", "x"]);
  });
});
