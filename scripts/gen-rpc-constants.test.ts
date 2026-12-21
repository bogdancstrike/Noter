/** native/src/rpc/constants.json (the lists the Rust handlers check settings against) is the TypeScript's. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CONSTANTS_PATH, rpcConstants } from "./gen-rpc-constants";

test("the constants the Rust handlers are built with are the view's (bun scripts/gen-rpc-constants.ts writes them)", () => {
  expect(readFileSync(CONSTANTS_PATH, "utf8")).toBe(rpcConstants());
});
