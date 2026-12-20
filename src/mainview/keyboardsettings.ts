/**
 * Settings › Keyboard: every command with its key, and a way to change
 * it.
 *
 * Each row's key is a button. Pressing it starts recording: the next
 * chord (with Ctrl or Alt, or a function key, so typing can never set it
 * off) becomes the command's key. Esc gives up, Backspace leaves the
 * command with no key. A chord the desktop takes first, or one a fixed
 * command owns, is refused with the reason; one another command has is
 * offered with a choice (take it, or cancel). "Reset" goes back to the
 * default. The change is live at once: the menus, the palette and the
 * F1 sheet read their keys from the keymap whenever they open.
 */
import { h } from "./dom";
import {
  allKeyCommands,
  binding,
  chordToAccelerator,
  conflictsWith,
  desktopTakes,
  eventChord,
  formatShortcut,
  isRebound,
  onKeymapChange,
  rebind,
  resetBinding,
  usableEverywhere,
  type KeyCommand,
} from "./keymap";

export interface KeyboardSettingsHooks {
  /** Opens the whole shortcut sheet (F1). */
  showSheet: () => void;
}

/** The section's body. It repaints itself when a key changes, for as long as it is on screen. */
export function keyboardSettings(hooks: KeyboardSettingsHooks): HTMLElement {
  const root = h("div.kbd-set");
  let query = "";
  const paint = () => {
    // The focus stays where it was across the repaint: the filter, or the row just changed.
    const focused = document.activeElement as HTMLElement | null;
    const filterHadFocus = !!focused?.classList.contains("kbd-set__filter");
    const rowId = root.contains(focused) ? focused?.closest<HTMLElement>(".kbd-set__row")?.dataset.command : undefined;
    root.replaceChildren(...content(hooks, query, (next) => (query = next), paint));
    if (filterHadFocus) {
      const filter = root.querySelector<HTMLInputElement>(".kbd-set__filter");
      filter?.focus();
      filter?.setSelectionRange(query.length, query.length);
    } else if (rowId) {
      root.querySelector<HTMLElement>(`.kbd-set__row[data-command="${CSS.escape(rowId)}"] .kbd-set__key`)?.focus();
    }
  };
  const stop = onKeymapChange(() => {
    if (!root.isConnected) {
      stop();
      return;
    }
    paint();
  });
  paint();
  return root;
}

function content(hooks: KeyboardSettingsHooks, query: string, setQuery: (text: string) => void, repaint: () => void): HTMLElement[] {
  const filter = h("input.kbd-set__filter", {
    type: "search",
    value: query,
    placeholder: "Filter commands or keys…",
    "aria-label": "Filter the commands",
    spellcheck: "false",
    autocomplete: "off",
  }) as HTMLInputElement;
  const list = h("div.kbd-set__list");
  const paintList = () => {
    const words = query.toLowerCase().replace(/\+/g, " ").split(/\s+/).filter(Boolean);
    const groups = new Map<string, KeyCommand[]>();
    for (const command of allKeyCommands()) {
      const hay = `${command.title} ${command.group} ${formatShortcut(binding(command.id))} ${binding(command.id)}`.toLowerCase();
      if (!words.every((word) => hay.includes(word))) continue;
      if (!groups.has(command.group)) groups.set(command.group, []);
      groups.get(command.group)!.push(command);
    }
    list.replaceChildren(
      ...[...groups].map(([group, commands]) =>
        h(
          "section.kbd-set__group",
          { "aria-label": group },
          h("h3.kbd-set__head", { text: group }),
          ...commands.map((command) => row(command)),
        ),
      ),
    );
    if (!groups.size) list.append(h("p.set__note", { text: "No command matches." }));
  };
  filter.addEventListener("input", () => {
    query = filter.value;
    setQuery(query);
    paintList();
  });
  paintList();
  const anyRebound = allKeyCommands().some((command) => isRebound(command.id));
  return [
    h("h2.set__title", { text: "Keyboard" }),
    h("p.set__note", {
      text: "Press a shortcut to change it, then press the new keys (Esc gives up, Backspace removes the key). Keys marked “fixed” belong to one place, such as the find bar or the text, and stay as they are.",
    }),
    filter,
    list,
    h(
      "div.set__actions",
      {},
      h("button.btn", { text: "Show every shortcut", onClick: () => hooks.showSheet() }),
      h("button.btn.btn--quiet", {
        text: "Reset all to the defaults",
        disabled: !anyRebound,
        onClick: () => {
          resetBinding();
          repaint();
        },
      }),
    ),
  ];
}

/** One command: its name, its key (a button that records a new one), and Reset. */
function row(command: KeyCommand): HTMLElement {
  const keys = binding(command.id);
  const shown = keys ? formatShortcut(keys) : "None";
  const message = h("div.kbd-set__msg", { role: "status", "aria-live": "polite" });
  const el = h("div.kbd-set__row", { dataset: { command: command.id } });
  const name = h("span.kbd-set__name", { id: `kbd-set-${command.id}`, text: command.title });
  if (command.fixed) {
    el.append(name, h("span.kbd-set__key.is-fixed", {}, h("kbd", { text: shown })), h("span.kbd-set__tag", { text: "fixed" }), message);
    return el;
  }
  const keyButton = h(
    "button.kbd-set__key",
    {
      type: "button",
      "aria-label": `${command.title}: ${shown}. Press to change`,
      title: "Press, then the new keys",
    },
    h("kbd", { text: shown }),
  ) as HTMLButtonElement;
  keyButton.addEventListener("click", () => record(command, keyButton, message));
  el.append(
    name,
    keyButton,
    isRebound(command.id)
      ? h("button.btn.btn--tiny.btn--quiet", {
          type: "button",
          text: "Reset",
          title: `Back to ${formatShortcut(command.keys) || "no key"}`,
          "aria-label": `Reset ${command.title} to ${formatShortcut(command.keys) || "no key"}`,
          onClick: () => resetBinding(command.id),
        })
      : h("span.kbd-set__tag", { text: "" }),
    message,
  );
  return el;
}

/** Listens for the next chord on `button` and makes it the command's key. */
function record(command: KeyCommand, button: HTMLButtonElement, message: HTMLElement): void {
  const kbd = button.querySelector("kbd")!;
  const before = kbd.textContent ?? "";
  button.classList.add("is-recording");
  button.setAttribute("aria-label", `Press the new keys for ${command.title}. Escape gives up`);
  kbd.textContent = "Press keys…";
  message.replaceChildren();
  const stop = () => {
    window.removeEventListener("keydown", onKey, true);
    button.removeEventListener("blur", onBlur);
    button.classList.remove("is-recording");
    if (button.isConnected) kbd.textContent = before;
  };
  const onBlur = () => stop();
  const say = (text: string) => message.replaceChildren(h("span", { text }));
  const onKey = (event: KeyboardEvent) => {
    // The window's own shortcuts (and Settings' Escape) must not act while recording.
    event.preventDefault();
    event.stopImmediatePropagation();
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    if (event.key === "Escape" && plain) {
      stop();
      say("Unchanged.");
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && plain) {
      stop();
      rebind(command.id, "");
      return;
    }
    const chord = eventChord(event);
    if (!chord) return; // a modifier on its own: wait for the key
    const keys = chordToAccelerator(chord);
    const shown = formatShortcut(keys);
    if (!usableEverywhere(keys)) {
      say(`${shown} would fire while typing. Add Ctrl or Alt, or use a function key.`);
      return;
    }
    if (desktopTakes(keys)) {
      say(`The desktop takes ${shown} before Noter sees it. Choose another.`);
      return;
    }
    const clash = conflictsWith(command.id, keys);
    const fixed = clash.find((other) => other.fixed);
    if (fixed) {
      say(`${shown} is “${fixed.title}”, which can't change. Choose another.`);
      return;
    }
    stop();
    if (!clash.length) {
      rebind(command.id, keys);
      return;
    }
    offerSwap(command, keys, clash, message);
  };
  window.addEventListener("keydown", onKey, true);
  button.addEventListener("blur", onBlur);
}

/** The chord belongs to other commands: take it from them, or leave things as they are. */
function offerSwap(command: KeyCommand, keys: string, clash: KeyCommand[], message: HTMLElement): void {
  const shown = formatShortcut(keys);
  const names = clash.map((other) => `“${other.title}”`).join(" and ");
  const take = h("button.btn.btn--tiny", {
    type: "button",
    text: `Use it here (${names} loses it)`,
    onClick: () => {
      for (const other of clash) rebind(other.id, "");
      rebind(command.id, keys);
    },
  });
  const cancel = h("button.btn.btn--tiny.btn--quiet", {
    type: "button",
    text: "Cancel",
    onClick: () => message.replaceChildren(h("span", { text: "Unchanged." })),
  });
  message.replaceChildren(h("span.kbd-set__warn", { text: `${shown} is already ${names}. ` }), take, cancel);
  take.focus();
}
