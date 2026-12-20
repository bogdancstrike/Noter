/**
 * The requests each work package checks in a parity file of its own
 * (src/bun/rpcparity.<package>.test.ts), so the coverage report in
 * src/bun/rpcparity.test.ts does not expect them there. One line per package.
 */
export const CHECKED_ELSEWHERE: Record<string, readonly string[]> = {
  wp5: ["confirmDiscard", "reveal", "openUrl", "windowControl", "windowResizeStart", "windowSetFrame", "setPageZoom", "clipboardText", "watchVault"],
};

/** Every request checked in a package's own file. */
export function checkedElsewhere(): Set<string> {
  return new Set(Object.values(CHECKED_ELSEWHERE).flat());
}
