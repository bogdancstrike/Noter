/**
 * The built-in plugins, in the order they start. A plain list: add a
 * plugin by importing it and naming it below, or let the CLI do it:
 *
 *   bun run noter generate plugin "My plugin" --builtin
 *
 * The CLI inserts before the two "noter-cli" marker comments; keep them.
 */
import type { NoterPlugin } from "../mainview/plugins/api";
import syntaxHighlighting from "./syntax-highlighting";
import textTools from "./text-tools";
import insert from "./insert";
import csv from "./csv";
import database from "./database";
import jsonTools from "./json-tools";
import encode from "./encode";
import wordCount from "./word-count";
import lineTools from "./line-tools";
import wrap from "./wrap";
import typography from "./typography";
import unicode from "./unicode";
import indentation from "./indentation";
import align from "./align";
import markdownText from "./markdown-text";
import dailyNotes from "./daily-notes";
import randomNote from "./random-note";
import tagWrangler from "./tag-wrangler";
import statistics from "./statistics";
import diagramSnippets from "./diagram-snippets";
import regexTools from "./regex-tools";
import diff from "./diff";
import dataFormats from "./data-formats";
import escapeHash from "./escape-hash";
import outliner from "./outliner";
import advancedTables from "./advanced-tables";
import linter from "./linter";
import noteRefactor from "./note-refactor";
import copyAs from "./copy-as";
import linkTools from "./link-tools";
import numbers from "./numbers";
import calculator from "./calculator";
import naturalDates from "./natural-dates";
import dateFormat from "./date-format";
import timestamps from "./timestamps";
import colorTools from "./color-tools";
import idGenerator from "./id-generator";
import callout from "./callout";
import bookmarks from "./bookmarks";
import tasks from "./tasks";
import writingGoal from "./writing-goal";
import developer from "./developer";
import word from "./word";
import pdf from "./pdf";
import planner from "./planner";
import adr from "./adr";
import headings from "./headings";
import sections from "./sections";
// noter-cli: imports above

export const BUILTIN_PLUGINS: NoterPlugin[] = [
  syntaxHighlighting,
  textTools,
  insert,
  csv,
  database,
  word,
  pdf,
  planner,
  jsonTools,
  encode,
  wordCount,
  lineTools,
  wrap,
  typography,
  unicode,
  indentation,
  align,
  markdownText,
  dailyNotes,
  randomNote,
  tagWrangler,
  statistics,
  diagramSnippets,
  regexTools,
  diff,
  dataFormats,
  escapeHash,
  outliner,
  advancedTables,
  linter,
  noteRefactor,
  copyAs,
  linkTools,
  numbers,
  calculator,
  naturalDates,
  dateFormat,
  timestamps,
  colorTools,
  idGenerator,
  callout,
  bookmarks,
  tasks,
  writingGoal,
  adr,
  headings,
  sections,
  developer,
  // noter-cli: plugins above
];
