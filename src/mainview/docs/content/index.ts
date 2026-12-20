/**
 * Every chapter of the in-app documentation, in reading order. Add a
 * chapter here and it gets a place in the contents, Prev / Next links and
 * a "Documentation: <chapter>" palette command.
 */
import type { DocChapter } from "../types";
import { gettingStarted, theWindow } from "./basics";
import { cli, files, howItWorks, plugins, troubleshooting } from "./extend";
import { graph, importExport, projects, search, splitView, templates } from "./organise";
import { pageTypes, pagesChapter } from "./pages";
import { keyboard, personalize, settingsChapter } from "./settings";
import { writing } from "./writing";
import { tutorials } from "./tutorials";

export const CHAPTERS: DocChapter[] = [
  gettingStarted,
  tutorials,
  theWindow,
  pagesChapter,
  pageTypes,
  writing,
  templates,
  search,
  graph,
  projects,
  importExport,
  splitView,
  settingsChapter,
  personalize,
  keyboard,
  plugins,
  cli,
  howItWorks,
  files,
  troubleshooting,
];
