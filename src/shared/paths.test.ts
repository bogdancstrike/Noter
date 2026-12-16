import { describe, expect, test } from "bun:test";
import { tildePath } from "./paths";

describe("tildePath", () => {
  test("the home folder becomes ~ on Linux and macOS", () => {
    expect(tildePath("/home/me/Noter")).toBe("~/Noter");
    expect(tildePath("/home/me")).toBe("~");
    expect(tildePath("/Users/me/Notes/vault")).toBe("~/Notes/vault");
    expect(tildePath("/root/Noter")).toBe("~/Noter");
  });

  test("other paths, and paths already with ~, are left alone", () => {
    expect(tildePath("/mnt/data/Noter")).toBe("/mnt/data/Noter");
    expect(tildePath("~/Noter")).toBe("~/Noter");
    expect(tildePath("/homework/x")).toBe("/homework/x");
  });

  test("a known home folder is used exactly", () => {
    expect(tildePath("/srv/users/me/Noter", "/srv/users/me/")).toBe("~/Noter");
    expect(tildePath("/home/other/Noter", "/srv/users/me")).toBe("/home/other/Noter");
  });
});
