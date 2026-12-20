/**
 * The explorer reads the folder again when the window comes back to the
 * front: a file added or deleted in a file manager shows without a nudge.
 */
import { beforeAll, expect, test } from "bun:test";
import { backend, boot, settle } from "../../../test/app";

beforeAll(boot);

test("the window's focus reads the folder again", async () => {
  await settle(2);
  const before = backend.callsTo("listVault").length;
  window.dispatchEvent(new Event("focus"));
  await settle(2);
  expect(backend.callsTo("listVault").length).toBe(before + 1);
});
