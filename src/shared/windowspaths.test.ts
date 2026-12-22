/** Windows' paths as the back end hands them over: a drive, then `/` between the parts. */
import { expect, test } from "bun:test";
import { fileUrlPath, isRooted, pathOfFileUrl, tildePath } from "./paths";
import { basename, dirname, join, normalize, resolve } from "./posixpath";
import { joinPath } from "./renameplan";
import { targetOfHref } from "./workspaceindex";

test("a drive is the root of its paths", () => {
  expect(normalize("C:/a/../../b.md")).toBe("C:/b.md");
  expect(join("C:/Notes", "../x.md")).toBe("C:/x.md");
  expect(resolve("C:/Notes", "sub/a.md")).toBe("C:/Notes/sub/a.md");
  expect(resolve("C:/Notes", "D:/a.md")).toBe("D:/a.md");
  expect(resolve("C:/")).toBe("C:/");
  expect(dirname("C:/Notes/a.md")).toBe("C:/Notes");
  expect(dirname("C:/Notes")).toBe("C:/");
  expect(basename("C:/Notes/a.md")).toBe("a.md");
  expect(joinPath("C:/Notes", "../b.md")).toBe("C:/b.md");
  expect(isRooted("C:/a") && isRooted("/a")).toBe(true);
  expect(isRooted("a/b") || isRooted("https://x")).toBe(false);
  expect(tildePath("C:/Users/Ada/Noter/a.md")).toBe("~/Noter/a.md");
});

test("a file link names the drive's file", () => {
  expect(pathOfFileUrl("/C:/Notes/a.md")).toBe("C:/Notes/a.md");
  expect(pathOfFileUrl("/home/a.md")).toBe("/home/a.md");
  expect(fileUrlPath("C:/Notes/a.md")).toBe("/C:/Notes/a.md");
  const none = () => null;
  expect(targetOfHref("file:///C:/Notes/My%20note.md", null, none)).toEqual({ kind: "file", path: "C:/Notes/My note.md" });
  expect(targetOfHref("../b.md", "C:/Notes/sub/a.md", none)).toEqual({ kind: "file", path: "C:/Notes/b.md" });
});
