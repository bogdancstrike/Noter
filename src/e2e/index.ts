/**
 * The scenario bundle's entry: registers every scenario file, then runs
 * them. scripts/e2e.ts builds this with `Bun.build` and passes the
 * result to the app through NOTER_E2E.
 */
import { runAll } from "./harness";
import "./scenarios/smoke";
import "./scenarios/desktop";
import "./scenarios/perf-memory";
import "./scenarios/markdown";
import "./scenarios/uitour";
import "./scenarios/uiaudit";
import "./scenarios/platform";
import "./scenarios/rows-features";
import "./scenarios/pluginpoints";
import "./scenarios/fileformats";
import "./scenarios/rows-explorer";
import "./scenarios/rows-explorer-moves";
import "./scenarios/explorer-steady";
import "./scenarios/page-steady";
import "./scenarios/page-rest";
import "./scenarios/nested-moves";
import "./scenarios/open-notes";
import "./scenarios/file-changes";
import "./scenarios/vaulttasks";
import "./scenarios/notepreviews";
import "./scenarios/vaultbase";
import "./scenarios/rows-editor";
import "./scenarios/rows-shell";
import "./scenarios/audit-2026-12-16";
import "./scenarios/hostile-note";
import "./scenarios/settings";
import "./scenarios/rows-writing";
import "./scenarios/saving";
import "./scenarios/audit-editor";
import "./scenarios/screenshots";
import "./scenarios/graph-perf";
import "./scenarios/planner-hands";
import "./scenarios/frame-gaps";
import "./scenarios/views";
import "./scenarios/big-vault";

declare const NOTER_E2E_ONLY: string;
declare const NOTER_E2E_PART: string;

void runAll(typeof NOTER_E2E_ONLY === "string" ? NOTER_E2E_ONLY : "", typeof NOTER_E2E_PART === "string" ? NOTER_E2E_PART : "");
