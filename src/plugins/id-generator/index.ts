/**
 * Generate: ULIDs, UUID v7s, nanoids, passwords, random hex and numbers
 * at the caret; pick a random line; roll dice. UUID v4, dates and lorem
 * ipsum are in the Insert plugin. The generators are ids.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { askNumber, insertText, sourceText } from "../common";
import { describeRoll, nanoid, parseDice, parseRange, pickLine, randomHex, randomInt, randomPassword, rollDice, ulid, uuidv7 } from "./ids";

export default definePlugin({
  id: "id-generator",
  name: "Generate",
  version: "1.0.0",
  description: "ULID, UUID v7, nanoid, passwords, random hex and numbers, a random line, dice rolls.",

  activate(api) {
    const keywords = "random generate id identifier unique insert";
    api.registerCommand({ id: "ulid", title: "ULID", keywords: `${keywords} sortable`, run: () => insertText(api, ulid()) });
    api.registerCommand({ id: "uuid7", title: "UUID v7 (time-ordered)", keywords: `${keywords} guid uuid7 sortable`, run: () => insertText(api, uuidv7()) });
    api.registerCommand({ id: "nanoid", title: "Nanoid", keywords: `${keywords} short url-safe`, run: () => insertText(api, nanoid()) });
    api.registerCommand({
      id: "password",
      title: "Random password…",
      keywords: `${keywords} secret passphrase strong`,
      run: async () => {
        const length = await askNumber(api, { title: "Random password", label: "Length (4 to 256)", key: "passwordLength", fallback: 20, min: 4, max: 256 });
        if (length !== null) insertText(api, randomPassword(length));
      },
    });
    api.registerCommand({
      id: "hex",
      title: "Random hex string…",
      keywords: `${keywords} token key bytes`,
      run: async () => {
        const bytes = await askNumber(api, { title: "Random hex", label: "Bytes (two hex digits each)", key: "hexBytes", fallback: 16, min: 1, max: 1024 });
        if (bytes !== null) insertText(api, randomHex(bytes));
      },
    });
    api.registerCommand({
      id: "integer",
      title: "Random integer…",
      keywords: `${keywords} number range between`,
      run: async () => {
        const answer = await api.ui.prompt({ title: "Random integer", label: "Range (1-100, -5..5, or 6)", value: api.settings.get("range", "1-100") });
        if (answer === null) return;
        try {
          const [min, max] = parseRange(answer);
          api.settings.set("range", answer.trim());
          insertText(api, String(randomInt(min, max)));
        } catch (error) {
          api.ui.toast((error as Error).message, "error");
        }
      },
    });
    api.registerCommand({
      id: "pick-line",
      title: "Pick a random line",
      keywords: `${keywords} choose lottery draw shuffle one`,
      run: async () => {
        const line = pickLine(sourceText(api));
        if (line === null) {
          api.ui.toast("Select some lines to pick from");
          return;
        }
        const copied = await api.ui.copy(line);
        api.ui.toast(`Picked: ${line}${copied ? " (copied)" : ""}`, "ok");
      },
    });
    api.registerCommand({
      id: "dice",
      title: "Roll dice…",
      keywords: `${keywords} d20 d6 roll game`,
      run: async () => {
        const answer = await api.ui.prompt({ title: "Roll dice", label: "Dice (2d6, d20+3)", value: api.settings.get("dice", "2d6") });
        if (answer === null) return;
        try {
          const spec = parseDice(answer);
          api.settings.set("dice", answer.trim());
          api.ui.toast(describeRoll(spec, rollDice(spec)), "ok");
        } catch (error) {
          api.ui.toast((error as Error).message, "error");
        }
      },
    });
  },
});
