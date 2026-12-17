import { describe, expect, test } from "bun:test";
import { makeTask } from "./project";
import { copyTasks, insertCopies, refreshCopies } from "./projecttree";

describe("copies with generated ids", () => {
  test("copyTasks and refreshCopies make fresh task ids of their own when none are given", () => {
    const list = [makeTask({ id: "A", name: "A", level: 1 }), makeTask({ id: "A1", name: "A1", level: 2 })];
    list[1]!.links = [{ taskId: "A", type: "FS", lag: 0 }];
    const copies = copyTasks(list, ["A"]);
    expect(copies.length).toBe(2);
    expect(new Set(copies.map((task) => task.id)).size).toBe(2);
    for (const task of copies) expect(["A", "A1"]).not.toContain(task.id);
    expect(copies[1]!.links[0]!.taskId).toBe(copies[0]!.id);
    const again = refreshCopies(copies);
    expect(again.map((task) => task.id).some((id) => copies.some((copy) => copy.id === id))).toBe(false);
    expect(again[1]!.links[0]!.taskId).toBe(again[0]!.id);
  });

  test("nothing picked copies nothing, and inserting nothing leaves the list", () => {
    const list = [makeTask({ id: "A", name: "A", level: 1 })];
    expect(copyTasks(list, ["missing"])).toEqual([]);
    expect(insertCopies(list, "A", [])).toBe(list);
  });
});
