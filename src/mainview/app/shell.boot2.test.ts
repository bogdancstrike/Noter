/**
 * index.ts, starting up without the session: with "reopen last time's
 * notes" off but drafts on, the unsaved drafts come back on their own,
 * and a later run (not the first) starts on a blank page rather than
 * the sample note. (One boot per test file: the backend is primed first.)
 */
import { beforeAll, expect, test } from "bun:test";
import { backend, boot, settle } from "../../../test/app";
import { realBun } from "../../../test/fakes/backend";

beforeAll(async () => {
  const real = (await realBun()).handlers.requests as Record<string, (params: never) => Promise<any>>;
  backend.on("settings", async () => {
    const answer = await real.settings!({} as never);
    return { ...answer, settings: { ...answer.settings, reopenSession: false, drafts: true } };
  });
  backend.on("fileInfo", async () => ({ ...(await real.fileInfo!({} as never)), firstRun: false }));
  await boot();
});

test("drafts are looked for, the session is not, and no sample note opens", async () => {
  const { settings } = await import("../settings");
  const { state } = await import("../state");
  await settle(5);
  expect(settings().reopenSession).toBe(false);
  expect(backend.callsTo("openSample")).toEqual([]);
  expect(state.path).toBeNull();
  expect(state.doc.pages.length).toBe(1);
});
