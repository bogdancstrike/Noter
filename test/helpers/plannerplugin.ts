/**
 * The planner is a built-in plugin (src/plugins/planner): tests of the
 * app's own modules that open plans without booting the whole app start
 * it here first, the way the app does at boot.
 */
import { startBuiltin } from "../../src/mainview/plugins/host";

export async function plannerOn(): Promise<void> {
  await startBuiltin("planner");
}
