/**
 * Data formats: XML/HTML pretty-print and minify, JSON ↔ YAML, JSON →
 * TypeScript interfaces, query string ↔ JSON, and text ↔ a JSON string
 * literal. Each converts the selection (or the field, or the code block
 * the caret was last in). CSV and JSON formatting are in csv-tools and
 * json-tools. The conversions are in xml.ts, yaml.ts and formats.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { transformText } from "../common";
import { formatXml, minifyXml } from "./xml";
import { jsonToYaml, yamlToJson } from "./yaml";
import { fromJsonString, jsonToQuery, jsonToTypescript, queryToJson, toJsonString } from "./formats";

const TOOLS: { id: string; title: string; keywords: string; fn: (text: string) => string }[] = [
  { id: "xml-format", title: "Format XML / HTML", keywords: "pretty print indent beautify markup svg xhtml", fn: (text) => formatXml(text) },
  { id: "xml-minify", title: "Minify XML / HTML", keywords: "compact whitespace squeeze markup", fn: minifyXml },
  { id: "json-to-yaml", title: "JSON → YAML", keywords: "convert yml config", fn: jsonToYaml },
  { id: "yaml-to-json", title: "YAML → JSON", keywords: "convert yml config parse", fn: yamlToJson },
  { id: "json-to-ts", title: "JSON → TypeScript interfaces", keywords: "types typescript interface generate schema quicktype", fn: (text) => jsonToTypescript(text) },
  { id: "query-to-json", title: "Query string → JSON", keywords: "url parameters params search decode", fn: queryToJson },
  { id: "json-to-query", title: "JSON → query string", keywords: "url parameters params search encode", fn: jsonToQuery },
  { id: "to-json-string", title: "Wrap as a JSON string", keywords: "stringify escape quote literal", fn: toJsonString },
  { id: "from-json-string", title: "Unwrap a JSON string", keywords: "parse unescape unquote literal", fn: fromJsonString },
];

export default definePlugin({
  id: "data-formats",
  name: "Data formats",
  version: "1.0.0",
  description: "Format or minify XML and HTML; JSON to and from YAML; JSON to TypeScript interfaces; query strings; JSON string literals.",

  activate(api) {
    for (const tool of TOOLS) {
      api.registerCommand({ id: tool.id, title: tool.title, keywords: `${tool.keywords} selection convert`, run: () => void transformText(api, tool.fn) });
    }
  },
});
