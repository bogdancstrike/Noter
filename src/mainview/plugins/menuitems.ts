/**
 * A plugin's menu entries (`PluginMenuItem`, api.ts) as the app's menus
 * draw them (`MenuEntry`, dom.ts): a command's key shown beside it, icon
 * ids turned into pictures, and every call into the plugin guarded, so
 * an entry that throws reports against its plugin and the menu carries on.
 */
import { iconSvg } from "../../shared/icons";
import { getCommand, runCommand } from "../commands";
import type { MenuEntry } from "../dom";
import { formatShortcut, keyLabel } from "../keymap";
import type { PluginMenuItem } from "./api";

export type Failed = (where: string, error: unknown) => void;

function icon(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.trimStart().startsWith("<") ? value : iconSvg(value, 14);
}

/** Runs something of the plugin's, its failure (sync or async) reported and shown. */
export function guarded(failed: Failed, where: string, run: () => unknown): void {
  try {
    const result = run();
    if (result && typeof (result as Promise<unknown>).then === "function") {
      (result as Promise<unknown>).catch((error) => failed(where, error));
    }
  } catch (error) {
    failed(where, error);
  }
}

export function toMenuEntry(item: PluginMenuItem, failed: Failed): MenuEntry {
  if (item.separator) return { separator: true };
  const command = item.command ? getCommand(item.command) : undefined;
  const label = item.label ?? command?.title ?? item.command ?? "";
  const shortcut = item.shortcut ? formatShortcut(item.shortcut) : item.command ? keyLabel(item.command) : undefined;
  const submenu = item.submenu;
  return {
    label,
    ...(icon(item.icon ?? command?.icon) ? { icon: icon(item.icon ?? command?.icon) } : {}),
    ...(item.hint ? { hint: item.hint } : {}),
    ...(shortcut ? { shortcut } : {}),
    ...(item.checked !== undefined ? { checked: item.checked } : {}),
    ...(item.disabled ? { disabled: true } : {}),
    ...(item.danger ? { className: "danger" } : {}),
    ...(submenu
      ? {
          submenu: () => {
            try {
              return toMenuEntries(typeof submenu === "function" ? submenu() : submenu, failed);
            } catch (error) {
              failed(`menu “${label}”`, error);
              return [];
            }
          },
        }
      : {
          run: () =>
            guarded(failed, `menu “${label}”`, () => {
              if (item.run) return item.run();
              if (item.command) return runCommand(item.command);
              return undefined;
            }),
        }),
  };
}

export function toMenuEntries(items: PluginMenuItem[], failed: Failed): MenuEntry[] {
  return (Array.isArray(items) ? items : []).map((item) => toMenuEntry(item, failed));
}
