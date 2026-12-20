/**
 * Callout (Obsidian and GitHub callouts): a block for a note, a tip, a
 * warning or a danger, with a title and words, in the `/` picker and
 * Insert. It is a plugin block (docs/PLUGINS.md, Blocks), and shows the
 * extension points working together: the block itself, its look
 * (`registerStyle`), its own menu entries, a command with a key, and a
 * transform that turns Markdown callouts back into callouts when a
 * Markdown note is opened. The data, print and Markdown forms are
 * callout.ts.
 */
import { definePlugin, type BlockContext } from "../../mainview/plugins/api";
import { iconSvg } from "../../shared/icons";
import { pluginBlock } from "../../shared/pluginblocks";
import { CALLOUT_CSS, calloutHtml, calloutMarkdown, calloutOf, calloutsFromQuotes, calloutText, TONE_ICON, TONE_LABEL, TONES, TYPE, type Callout, type Tone } from "./callout";

/** A textarea that is as tall as its text. */
function grow(area: HTMLTextAreaElement): void {
  area.style.height = "auto";
  area.style.height = `${area.scrollHeight}px`;
}

function draw(ctx: BlockContext<Callout>): void {
  const callout = calloutOf(ctx.data);
  const box = document.createElement("div");
  box.className = `callout callout--${callout.tone}`;
  const head = document.createElement("div");
  head.className = "callout__head";
  const icon = document.createElement("span");
  icon.className = "callout__icon";
  icon.innerHTML = iconSvg(TONE_ICON[callout.tone], 16);
  const title = document.createElement("input");
  title.className = "callout__title";
  title.value = callout.title;
  title.placeholder = TONE_LABEL[callout.tone];
  title.setAttribute("aria-label", "Callout title");
  title.addEventListener("input", () => ctx.set((data) => ({ ...calloutOf(data), title: title.value })));
  const tone = document.createElement("button");
  tone.type = "button";
  tone.className = "callout__tone";
  tone.textContent = `${TONE_LABEL[callout.tone]} \u25be`;
  tone.title = "Change the kind of callout";
  tone.addEventListener("click", () => {
    const next = TONES[(TONES.indexOf(callout.tone) + 1) % TONES.length]!;
    ctx.update((data) => ({ ...calloutOf(data), tone: next }));
  });
  head.append(icon, title, tone);
  const body = document.createElement("textarea");
  body.className = "callout__body";
  body.rows = 1;
  body.value = callout.body;
  body.placeholder = "Write the callout…";
  body.setAttribute("aria-label", "Callout text");
  body.addEventListener("input", () => {
    grow(body);
    ctx.set((data) => ({ ...calloutOf(data), body: body.value }));
  });
  box.append(head, body);
  ctx.el.append(box);
  requestAnimationFrame(() => grow(body));
}

export default definePlugin({
  id: "callout",
  name: "Callout",
  version: "1.0.0",
  apiVersion: 2,
  description: "A note, tip, warning or danger box, in the block picker and Insert; Markdown callouts (> [!note]) read and written.",

  activate(api) {
    api.registerStyle(CALLOUT_CSS);
    api.registerBlock<Callout>({
      id: "callout",
      title: "Callout",
      icon: "lucide:info",
      hint: "A note, tip, warning or danger box",
      keywords: "callout admonition note tip warning danger info alert box > [!note]",
      group: "Text",
      create: () => ({ tone: "note", title: "", body: "" }),
      sample: () => ({ tone: "tip", title: "Good to know", body: "Callouts stand out from the text around them, on screen and on paper." }),
      render: draw,
      text: calloutText,
      html: calloutHtml,
      markdown: calloutMarkdown,
      menu: (ctx) => [
        { separator: true },
        ...TONES.map((tone: Tone) => ({
          label: TONE_LABEL[tone],
          icon: TONE_ICON[tone],
          checked: calloutOf(ctx.data).tone === tone,
          run: () => ctx.update((data) => ({ ...calloutOf(data), tone })),
        })),
      ],
    });
    api.registerCommand({
      id: "insert",
      title: "Insert a callout",
      keywords: "note tip warning danger admonition box",
      icon: "lucide:info",
      keys: "Mod+Alt+Shift+C",
      run: async () => {
        const tone = (await api.ui.pick(
          "Callout",
          TONES.map((entry) => ({ value: entry, label: TONE_LABEL[entry] })),
        )) as Tone | null;
        if (!tone) return;
        const data = { tone, title: "", body: api.editor.selection() };
        api.document.insertBlocks([pluginBlock(TYPE, data, calloutText(data))]);
      },
    });
    // Imported Markdown's callouts come back as callouts (Noter's Markdown reader keeps them as
    // quotes, the type as the citation). Only for imports (no path): a saved note's quotes stay quotes.
    api.registerTransform("after-open", (doc, info) => {
      if (info.path === null) calloutsFromQuotes(doc);
    });
  },
});
