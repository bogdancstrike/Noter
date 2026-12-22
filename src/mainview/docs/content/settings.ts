/**
 * Documentation: Settings (every setting, by section), Personalization and
 * Keyboard shortcuts.
 *
 * The Settings chapter's section ids are the Settings page's section names
 * in lower case: each section's "Docs" button opens `settings/<name>`
 * (settingsview.ts), and docs.test.ts checks that every one resolves.
 * Defaults are default_settings in native/src/rpc/settings.rs (the view's DEFAULT_SETTINGS in mainview/settings.ts matches it) and DEFAULT_LOOK in
 * src/shared/personalize.ts.
 */
import type { DocChapter } from "../types";

export const settingsChapter: DocChapter = {
  id: "settings",
  title: "Settings",
  icon: "lucide:sliders-horizontal",
  summary: "Every setting, section by section, with what it does and its default.",
  sections: [
    {
      id: "overview",
      title: "The settings page",
      body: `Open Settings from the **Settings** item in the menu bar, with \`Ctrl ,\` (again to close), or from the palette (*Settings: Appearance* and so on). It takes the place of the page; the menus, tabs and sidebar stay. Esc or the **×** at the top right goes back.

- Sections are listed on the left; \`↑\` \`↓\` move between them.
- **There is no OK button**: every change is saved the moment you make it, and most show at once.
- Each section has a **Docs** button that opens its page here.
- General, Appearance and Templates end with **Restore the defaults**, which puts that section's settings back as on a fresh install (Personalization has **Reset to the default look**, Keyboard **Reset all to the defaults**). It is greyed out while nothing differs.

The settings are kept in \`~/Noter/preferences.json\`, together with the recent list. Anything missing or wrong in that file falls back to its default. See [Where things are stored](doc:files/storage).`,
    },
    {
      id: "general",
      title: "General",
      body: `| Setting | What it does | Default |
| --- | --- | --- |
| **Keep unsaved work as drafts** | Unsaved changes are kept in \`~/Noter/drafts\` between runs, without writing your file; the next start brings them back as unsaved tabs. \`Ctrl S\` still writes the file. Applies at once: turned off, the open notes' drafts are removed and closing Noter asks about each unsaved note. See [Saving and drafts](doc:getting-started/saving). | On |
| **Reopen last session's tabs** | At start, the notes open last time come back in their tabs, each on the page it was on, with the split view layout. Unsaved ones come back from their drafts. | On |
| **Your name** | What your review comments are signed with. It stays in your notes; Noter never sends it anywhere. | Your login name |
| **Include comments when printing** | *File › Export › PDF*: each open comment numbered beside its words, its text at the foot of the page. An export preset has its own switch for this, *Print page comments under each page* ([Export](doc:settings/export)). | Off |`,
    },
    {
      id: "appearance",
      title: "Appearance",
      body: `| Setting | What it does | Default |
| --- | --- | --- |
| **Theme** | **System** follows your desktop's light or dark setting, live, as it changes. **Light** and **Dark** stay put. Also in **View › Theme**. | System |
| **Interface size** | Scales the whole window, 70% to 160%. \`Ctrl +\`, \`Ctrl −\` and \`Ctrl 0\` change it too. | 100% |
| **Page width** | **Full width** uses the whole document area; **Paper** shows the page at its printed width, like a sheet on a desk. | Full width |
| **Page colour, dark theme** | The page you write on, with its diagrams, drawings, the planner's task sheet and its Gantt chart: **Mariana** and **Monokai** (Sublime Text's colours), **Slate**, **Midnight**, **Black**, **Match the scheme** (goes with your colour scheme), **White, as printed**, or a colour of your own (darkened if light text would not read on it). Printing, PDF and the saved file are always white. | Mariana |
| **Page colour, light theme** | The same for the light theme: **White**, **Ivory**, **Cream**, **Sepia**, **Mist**, **Sage** or your own. | White |

Colours, fonts and shapes are in [Personalization](doc:settings/personalization).`,
    },
    {
      id: "personalization",
      title: "Personalization",
      body: `Make Noter look the way you like. Every change shows at once, in the preview at the top of the section and in the whole window; the light and dark themes each get a matching shade.

**Colours**

| Setting | What it does | Default |
| --- | --- | --- |
| **Accent colour** | Buttons, selection, links and focus rings: Indigo, Blue, Teal, Green, Amber, Orange, Red, Pink, Grape, Violet or Slate. A colour too light or too dark for the theme is nudged so it stays readable. | The scheme's own |
| **Colour scheme** | The background, panels and lines of the window: Default, Graphite, Nord, Solarized, Forest or Rosé, each in a light and a dark version. | Default |
| **Highlight colour** | What highlighted text and search matches are marked with: Yellow, Green, Blue, Pink or Orange. | Yellow |

**Text**

| Setting | What it does | Default |
| --- | --- | --- |
| **Interface font** | Menus, sidebar and dialogs: System, Humanist sans, Serif, Monospace or Rounded. | System |
| **Page font** | What you write in (code always uses a monospace font). | System |
| **Page text size** | The page's text only, 13 to 22 pixels. Interface size scales everything. | 15.5 px |
| **Line height** | Space between lines on the page, 1.3 to 2. | 1.62 |

**Shape**

| Setting | What it does | Default |
| --- | --- | --- |
| **Corners** | How round buttons, menus and the page are: Sharp, Soft or Round. | Soft |
| **Density** | How tall buttons and fields are: Compact, Comfortable or Spacious. | Comfortable |

**Reset to the default look** puts every one of these back. More about making Noter yours in [Personalization](doc:personalize/overview).`,
      screenshot: { name: "settings-personalization", caption: "Settings › Personalization: accent colour, colour schemes, fonts, text size, corners and density, with a live preview at the top." },
    },
    {
      id: "templates",
      title: "Templates",
      body: `| Setting | What it does | Default |
| --- | --- | --- |
| **New notes start from** | What \`Ctrl N\` makes without asking: any built-in or your own template. *File › New note from a template…* always asks. | Blank |
| **New pages start from** | The template selected first when you add a page. | Blank page |

Below them:

- **Your templates**: each with **Edit** and **Delete**; **New page template** and **Save the open note as a template…**.
- **Built-in** templates by category: **Customise** (an editable copy you save with \`Ctrl S\`), **Edit** and **Reset** once customised, and a switch to show or hide each one in the gallery (all shown by default).

See [Templates](doc:templates/overview).`,
    },
    {
      id: "files",
      title: "Files",
      body: `| Setting | What it does | Default |
| --- | --- | --- |
| **Vault folder** | The folder the sidebar's explorer shows (it lists the new one at once), and where *Open a file from the vault* (\`Ctrl Alt P\`) looks. **Change…** picks another; point it at an Obsidian vault to work on its Markdown notes. | \`~/Noter\` |
| **Templates folder** | Where your templates and customised copies are kept (shown for reference). | \`~/Noter/templates\` |

Find in notes' *Everywhere* scope searches the vault folder, \`~/Noter\` and the recent list.`,
    },
    {
      id: "export",
      title: "Export",
      body: `Your **export presets**: saved profiles for PDF, Word and HTML exports. See [Export presets](doc:import-export/presets).

- **The list**: *New preset…* (starting from a theme), **Duplicate**, **Rename**, **Set as default** (selected first in every export dialog) and **Delete…** (asks first; one preset always stays). \`↑\` \`↓\` move through the list.
- **The editor**, in groups: *Format & theme* (name, the format suggested first, theme, accent colour, heading and body fonts, text size), *Page* (A4 or Letter, orientation, margins in millimetres, where pages break), *Cover* (on or off, title, subtitle, author, date, logo), *Header & footer* (three slots each, with tokens), *Contents* (a contents page, numbered headings, page comments, a watermark).
- **The preview** on the right shows the cover and a sample page in the preset, as you type. **Export a sample PDF…** prints that sample through WeasyPrint.

A fresh install has one preset per theme; Clean is the default. Changes are saved as you make them, in \`preferences.json\`.`,
    },
    {
      id: "plugins",
      title: "Plugins",
      body: `Every plugin, built in or yours, with its name, description, what it adds (commands, blocks, menus, modes, file types …), a **core feature** mark on Noter's own features built as plugins (the planner, Word, PDF, CSV, syntax highlighting), and a switch to turn it on or off. Turning one off asks nothing: a line above the list says what went, and the blocks it added stay in your notes as placeholders, saved as they are. The filter matches names, descriptions, "core" and what a plugin adds. A plugin that failed to load shows its error here. **Reload plugins** reads \`~/Noter/plugins\` again (as does *Plugins: Reload* in the palette).

All plugins are on by default. Which ones are off is remembered by the app (in its local storage), not in \`preferences.json\`. See [Plugins](doc:plugins/overview).`,
    },
    {
      id: "keyboard",
      title: "Keyboard",
      body: `Every command with its shortcut, grouped, with a filter at the top. To change one, press its shortcut, then the new keys: it needs \`Ctrl\` or \`Alt\` (or a function key), so typing never sets it off. \`Esc\` gives up and \`Backspace\` leaves the command with no key. A key the desktop takes first (\`Ctrl Alt T\` opens a terminal on Ubuntu) is refused; a key another command has asks whether to take it from that one. **Reset** puts one back, **Reset all to the defaults** every one. Changes apply at once: the menus, the command palette and the shortcut sheet show the new key. Keys marked *fixed* belong to one place (the find bar, the text, panes and comments) and stay as they are. **Show every shortcut** opens the sheet (\`F1\`).`,
    },
  ],
};

export const personalize: DocChapter = {
  id: "personalize",
  title: "Personalization",
  icon: "lucide:paintbrush",
  summary: "Theme, colours, fonts, sizes and the layout of the window, made yours.",
  sections: [
    {
      id: "overview",
      title: "Making Noter yours",
      body: `What you can change, and where:

| To change | Go to |
| --- | --- |
| Light, dark, or follow the desktop | **View › Theme**, or [Settings › Appearance](doc:settings/appearance) |
| Accent colour, colour scheme, highlight colour | [Settings › Personalization](doc:settings/personalization) |
| Fonts, text size, line height | Settings › Personalization |
| Round or square corners, compact or roomy controls | Settings › Personalization |
| The page in the dark theme: white paper or dark | Settings › Appearance |
| The size of everything | \`Ctrl +\` / \`Ctrl −\` / \`Ctrl 0\`, or Settings › Appearance |
| Page at full width or paper width | Settings › Appearance |
| The sidebar: width, hidden, outline | Drag its edge; \`Ctrl \\\`; the explorer header's buttons |
| What new notes and pages start from | [Settings › Templates](doc:settings/templates) |
| Which templates the gallery shows | Settings › Templates |
| Your own commands | [Plugins](doc:plugins/overview) |`,
    },
    {
      id: "theme",
      title: "Theme",
      body: `Noter has a light and a dark theme. **System** (the default) follows your desktop: GNOME's or KDE's light or dark setting, or \`GTK_THEME\`, and switches live when the desktop does. The Excalidraw canvas, Mermaid diagrams and the graph follow the theme too.

Each theme has its own page colour, on screen: in the dark theme the page is dark too (Sublime Text's Mariana). Change it in Settings › Appearance › **Page colour, dark theme**; **White, as printed** shows it as it prints. Printed and exported files are always light.

Both themes meet WCAG AA contrast: text and hints read at 4.5:1 or more against what they sit on, and controls at 3:1.`,
    },
    {
      id: "colours-fonts",
      title: "Colours and fonts",
      body: `In [Settings › Personalization](doc:settings/personalization):

- the **accent colour** colours buttons, selections, links and focus rings;
- the **colour scheme** recolours the background, panels and lines (Default, Graphite, Nord, Solarized, Forest, Rosé), each with a light and a dark version;
- the **highlight colour** marks highlighted text and search matches;
- the **interface font** and the **page font** are chosen separately, with the page's **text size** and **line height**;
- **corners** and **density** set how round and how roomy the controls are.

Everything is a matter of taste and safe to try: **Reset to the default look** undoes it all. Your notes are not changed by any of this: the saved file and its PDF keep their own print style, set in **File › Page setup** (see [Printing](doc:import-export/printing)).`,
    },
    {
      id: "layout",
      title: "Layout of the window",
      body: `- **Sidebar**: drag its edge to resize it, double-click the edge to reset it, \`Ctrl \\\` to hide it (a [slim bar](doc:window/rail) stays).
- **The outline** under the open page: the **Headings under the open page** button in the explorer's header.
- **Page width**: full width or paper, in Settings › Appearance.
- **Split view**: several pages side by side, saved with the session. See [Split view](doc:split-view/overview).
- **Interface size**: \`Ctrl +\` and \`Ctrl −\`.`,
    },
  ],
};

export const keyboard: DocChapter = {
  id: "keyboard",
  title: "Keyboard shortcuts",
  icon: "lucide:keyboard",
  summary: "Every shortcut, from the app's own list, so it is always current.",
  sections: [
    {
      id: "basics",
      title: "How the keys work",
      body: `- On a Mac, read \`Cmd\` wherever this says \`Ctrl\`.
- **\`F1\` shows the shortcut sheet**, with a filter field: type a key (\`ctrl h\`) or what it does. In the planner, \`F1\` shows the planner's own keys. \`?\` does the same when you are not typing, and it is under **View › Keyboard shortcuts**.
- **\`Shift F1\` opens this documentation.**
- The command palette (\`Ctrl Shift P\`) shows each command's shortcut beside it, so it is a good way to learn them.
- Change a shortcut in **Settings › Keyboard**.
- **Every shortcut is a button too.** You never need to know a key: each one has a menu entry, a toolbar button or a right-click entry that does the same, and that entry shows the key beside it. The list below names it in its last column. The only keys without one move the caret or the keyboard focus (arrows, \`Home\`, \`Tab\`), answer a dialog (\`Enter\`, \`Esc\`), or change a mouse drag while it happens.

Typing in a text field has priority: keys such as \`Ctrl D\` act on the field (a code block's next occurrence) rather than the page.`,
    },
    {
      id: "all",
      title: "Every shortcut",
      body: `This list is the app's own, the same one the shortcut dialog shows. **Button or menu** says where the same thing is for the mouse (a dash: a key that moves the caret or the focus, answers a dialog, or a mouse gesture itself). Use the search box above the contents to find a key or an action.`,
      generated: "shortcuts",
    },
    {
      id: "code-keys",
      title: "Code blocks",
      body: `The code editor's keys (multiple cursors, line moves, comments) are listed in [Multiple cursors](doc:writing/multiple-cursors); the code block's **Selection** button (top right of the block) has them as a menu.`,
    },
    {
      id: "canvas-keys",
      title: "Canvas",
      body: `Inside an Excalidraw canvas, its own keys apply: number keys pick a tool, and \`?\` lists them all. \`Ctrl S\`, \`Ctrl O\`, \`Ctrl N\`, \`Ctrl W\`, \`Ctrl Tab\` and \`Ctrl 1…9\` still work while you draw.`,
    },
  ],
};
