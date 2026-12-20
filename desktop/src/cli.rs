//! The `noter` command-line tools without Bun: `noter-tauri --cli …` does
//! what src/cli/noter.ts does on the bundled bun today (the packaged
//! `noter` wrapper hands `generate`, `plugin` and `--help-cli` to it):
//!
//!   noter generate plugin <name> [--dir d] [--id i] [--force] [--builtin [--repo r]]
//!   noter plugin list | ls | path | new <name> | generate <name>
//!
//! Same output, exit codes and files written. The scaffolds come from the
//! TypeScript (desktop/templates/*.txt, written by scripts/gen-cli-templates.ts);
//! src/cli/noter.tauri.test.ts checks they are fresh and that both
//! generators write the same files.

use noter_native::rpc::jsfs;
use std::collections::HashMap;
use std::path::Path;
use unicode_normalization::UnicodeNormalization;

pub const HELP: &str = r#"noter — Noter's command-line tools

Usage:
  noter generate plugin <name> [options]   scaffold a plugin
  noter plugin list                        list your plugins
  noter plugin path                        print the plugins folder
  noter --help                             this text

Options for generate plugin:
  --builtin        make a built-in plugin in a source checkout
                   (src/plugins/<id>/index.ts, added to src/plugins/index.ts)
  --dir <folder>   where user plugins live (default: ~/Noter/plugins,
                   or $NOTER_PLUGINS_DIR)
  --repo <folder>  the source checkout for --builtin (default: found from
                   the current folder upwards)
  --id <id>        the plugin id (default: made from the name)
  --force          overwrite files that exist

After generating a user plugin, run "Plugins: Reload" from the command
palette (Ctrl+Shift+P) in Noter. See docs/PLUGINS.md."#;

const PLUGIN_JS: &str = include_str!("../templates/plugin.js.txt");
const PLUGIN_README: &str = include_str!("../templates/README.md.txt");
const BUILTIN_TS: &str = include_str!("../templates/builtin.ts.txt");

/// `JSON.stringify` of a string (serde_json escapes the same characters, the same way).
fn js_string(value: &str) -> String {
    serde_json::to_string(value).expect("a string serialises")
}

/// A scaffold with its placeholders filled (scripts/gen-cli-templates.ts lists them).
fn fill(template: &str, name: &str, id: &str, folder: &str, js: bool) -> String {
    let mut out = template.to_string();
    if js {
        out = out
            .replace("\"@@NAME@@ (example language)\"", &js_string(&format!("{name} (example language)")))
            .replace("\"@@ID@@-lang\"", &js_string(&format!("{id}-lang")))
            .replace("\".@@ID@@\"", &js_string(&format!(".{id}")))
            .replace("\"@@NAME@@\"", &js_string(name))
            .replace("\"@@ID@@\"", &js_string(id));
    }
    out.replace("@@QNAME@@", &name.replace('"', "'")).replace("@@FOLDER@@", folder).replace("@@ID@@", id).replace("@@NAME@@", name)
}

pub fn user_plugin_source(name: &str, id: &str) -> String {
    fill(PLUGIN_JS, name, id, "", true)
}

pub fn user_plugin_readme(name: &str, id: &str, folder: &str) -> String {
    fill(PLUGIN_README, name, id, folder, false)
}

pub fn builtin_plugin_source(name: &str, id: &str) -> String {
    fill(BUILTIN_TS, name, id, "", true)
}

/// "My JSON Tools!" → "my-json-tools".
pub fn plugin_id(name: &str) -> Result<String, String> {
    let folded: String = name.nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect::<String>().to_lowercase();
    let mut id = String::new();
    let mut dash = false;
    for c in folded.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash {
                id.push('-');
                dash = false;
            }
            id.push(c);
        } else {
            dash = true;
        }
    }
    let id: String = id.trim_matches('-').chars().take(64).collect();
    if id.is_empty() {
        return Err(format!("cannot make a plugin id from \"{name}\"; pass --id"));
    }
    Ok(if id.starts_with(|c: char| c.is_ascii_lowercase()) { id } else { format!("plugin-{id}") })
}

/// "my-json-tools" → "myJsonTools" (a JavaScript identifier).
pub fn identifier(id: &str) -> String {
    let chars: Vec<char> = id.chars().collect();
    let mut camel = String::new();
    let mut i = 0;
    while i < chars.len() {
        if matches!(chars[i], '-' | '_' | '.') {
            let mut j = i;
            while j < chars.len() && matches!(chars[j], '-' | '_' | '.') {
                j += 1;
            }
            if j < chars.len() && (chars[j].is_ascii_lowercase() || chars[j].is_ascii_digit()) {
                camel.push(chars[j].to_ascii_uppercase());
                i = j + 1;
                continue;
            }
            camel.extend(&chars[i..j]);
            i = j;
            continue;
        }
        camel.push(chars[i]);
        i += 1;
    }
    if camel.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_' || c == '$') {
        camel
    } else {
        format!("p{camel}")
    }
}

fn write_new(path: &str, content: &str, force: bool) -> Result<(), String> {
    if Path::new(path).exists() && !force {
        return Err(format!("{path} exists (use --force to overwrite)"));
    }
    std::fs::create_dir_all(jsfs::dirname(path)).map_err(|e| e.to_string())?;
    std::fs::write(path, content).map_err(|e| e.to_string())
}

fn home() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "/".into())
}

fn cwd() -> String {
    std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| home())
}

pub fn default_plugins_dir() -> String {
    std::env::var("NOTER_PLUGINS_DIR").ok().filter(|d| !d.is_empty()).unwrap_or_else(|| jsfs::join(&jsfs::join(&home(), "Noter"), "plugins"))
}

pub struct Scaffolded {
    pub id: String,
    pub files: Vec<String>,
    pub listed: Option<String>,
}

pub fn scaffold_user_plugin(name: &str, dir: Option<&str>, id: Option<&str>, force: bool) -> Result<Scaffolded, String> {
    let id = plugin_id(id.unwrap_or(name))?;
    let folder = jsfs::join(&jsfs::resolve(&cwd(), &dir.map(str::to_string).unwrap_or_else(default_plugins_dir)), &id);
    let script = jsfs::join(&folder, "plugin.js");
    let readme = jsfs::join(&folder, "README.md");
    write_new(&script, &user_plugin_source(name, &id), force)?;
    write_new(&readme, &user_plugin_readme(name, &id, &folder), force)?;
    Ok(Scaffolded { id, files: vec![script, readme], listed: None })
}

const IMPORT_MARK: &str = "// noter-cli: imports above";
const LIST_MARK: &str = "// noter-cli: plugins above";

/// The source checkout: the nearest folder upwards with src/plugins/index.ts.
pub fn find_repo(from: &str) -> Option<String> {
    let mut dir = jsfs::resolve(&cwd(), from);
    loop {
        if Path::new(&jsfs::join(&dir, "src/plugins/index.ts")).exists() && Path::new(&jsfs::join(&dir, "package.json")).exists() {
            return Some(dir);
        }
        let parent = jsfs::dirname(&dir);
        if parent == dir {
            return None;
        }
        dir = parent;
    }
}

/// Whether `word` stands alone at `at` in `text` (JavaScript's ASCII `\b` on both sides).
fn whole_word_at(text: &str, at: usize, word: &str) -> bool {
    let is_word = |c: Option<char>| c.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
    let before = text[..at].chars().next_back();
    let after = text[at + word.len()..].chars().next();
    let first = word.chars().next();
    let last = word.chars().next_back();
    is_word(before) != is_word(first) && is_word(after) != is_word(last)
}

/// Adds an import and a list entry to src/plugins/index.ts, before the CLI's markers.
pub fn add_to_plugin_list(source: &str, id: &str) -> Result<String, String> {
    let name = identifier(id);
    let import_line = format!("import {name} from \"./{id}\";");
    if source.contains(&import_line) {
        return Ok(source.to_string());
    }
    if !source.contains(IMPORT_MARK) || !source.contains(LIST_MARK) {
        return Err(format!("src/plugins/index.ts has lost its \"{IMPORT_MARK}\" / \"{LIST_MARK}\" markers; add the plugin by hand"));
    }
    let taken = format!("import {name}");
    if source.match_indices(&taken).any(|(at, _)| whole_word_at(source, at, &taken)) {
        return Err(format!("an import named {name} is already in src/plugins/index.ts"));
    }
    // /^([ \t]*)\/\/ noter-cli: plugins above/m: the indent of the first line that is only that before the mark.
    let indent = source
        .split('\n')
        .find_map(|line| {
            let trimmed = line.trim_start_matches([' ', '\t']);
            trimmed.starts_with(LIST_MARK).then(|| line[..line.len() - trimmed.len()].to_string())
        })
        .unwrap_or_else(|| "  ".into());
    let out = source.replacen(IMPORT_MARK, &format!("{import_line}\n{IMPORT_MARK}"), 1);
    Ok(out.replacen(&format!("{indent}{LIST_MARK}"), &format!("{indent}{name},\n{indent}{LIST_MARK}"), 1))
}

pub fn scaffold_builtin_plugin(name: &str, repo: Option<&str>, id: Option<&str>, force: bool) -> Result<Scaffolded, String> {
    let repo = match repo {
        Some(repo) => Some(jsfs::resolve(&cwd(), repo)),
        None => find_repo(&cwd()),
    };
    let list = repo.as_ref().map(|repo| jsfs::join(repo, "src/plugins/index.ts"));
    let (Some(repo), Some(list)) = (repo, list.filter(|list| Path::new(list).exists())) else {
        return Err("--builtin needs a Noter source checkout (run it inside one, or pass --repo <folder>)".into());
    };
    let id = plugin_id(id.unwrap_or(name))?;
    let file = jsfs::join(&jsfs::join(&jsfs::join(&repo, "src/plugins"), &id), "index.ts");
    let updated = add_to_plugin_list(&std::fs::read_to_string(&list).map_err(|e| e.to_string())?, &id)?;
    write_new(&file, &builtin_plugin_source(name, &id), force)?;
    std::fs::write(&list, updated).map_err(|e| e.to_string())?;
    Ok(Scaffolded { id, files: vec![file], listed: Some(list) })
}

pub struct Listed {
    pub id: String,
    pub path: String,
    pub name: Option<String>,
    pub version: Option<String>,
}

/// `\b<key>\s*:\s*["'`]([^"'`]+)["'`]` on a plugin's first 20,000 UTF-16 units.
fn field(text: &str, key: &str) -> Option<String> {
    let pattern = regex::Regex::new(&format!(r#"(?-u:\b){key}\s*:\s*["'`]([^"'`]+)["'`]"#)).ok()?;
    pattern.captures(text).map(|c| c[1].to_string())
}

pub fn list_user_plugins(dir: &str) -> Vec<Listed> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut ids: Vec<String> = entries.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let mut out = Vec::new();
    for id in ids {
        let Some(path) = ["plugin.js", "plugin.mjs"].iter().map(|file| jsfs::join(&jsfs::join(dir, &id), file)).find(|p| std::fs::metadata(p).is_ok_and(|m| m.is_file())) else {
            continue;
        };
        let full = String::from_utf8_lossy(&std::fs::read(&path).unwrap_or_default()).into_owned();
        let mut units = 0;
        let text: String = full
            .chars()
            .take_while(|c| {
                units += c.len_utf16();
                units <= 20000
            })
            .collect();
        out.push(Listed { id, name: field(&text, "name"), version: field(&text, "version"), path });
    }
    out
}

/// The arguments: words, and `--flag`, `--flag value` (dir, repo, id) or `--flag=value`.
pub fn parse_args(argv: &[String]) -> Result<(Vec<String>, HashMap<String, Option<String>>), String> {
    let mut positional = Vec::new();
    let mut flags: HashMap<String, Option<String>> = HashMap::new();
    let mut i = 0;
    while i < argv.len() {
        let arg = &argv[i];
        if arg == "-h" {
            flags.insert("help".into(), None);
        } else if let Some(rest) = arg.strip_prefix("--") {
            // `split("=", 2)`: the key and the text up to a second "=", if any.
            let mut parts = rest.split('=');
            let key = parts.next().unwrap_or("").to_string();
            match parts.next() {
                Some(inline) => {
                    flags.insert(key, Some(inline.to_string()));
                }
                None if ["dir", "repo", "id"].contains(&key.as_str()) => {
                    let value = argv.get(i + 1).ok_or_else(|| format!("--{key} needs a value"))?;
                    flags.insert(key, Some(value.clone()));
                    i += 1;
                }
                None => {
                    flags.insert(key, None);
                }
            }
        } else {
            positional.push(arg.clone());
        }
        i += 1;
    }
    Ok((positional, flags))
}

/// Runs the CLI; returns the exit code. `out`/`err` take whole lines (console.log / console.error).
pub fn main(argv: &[String], out: &mut dyn FnMut(&str), err: &mut dyn FnMut(&str)) -> i32 {
    let (positional, flags) = match parse_args(argv) {
        Ok(parsed) => parsed,
        Err(why) => {
            err(&format!("noter: {why}"));
            return 2;
        }
    };
    let command = positional.first().map(String::as_str);
    let what = positional.get(1).map(String::as_str);
    let rest = positional.get(2..).unwrap_or_default();
    let flag = |key: &str| flags.contains_key(key);
    if flag("help") || flag("help-cli") || command.is_none_or(|c| c.is_empty()) || command == Some("help") {
        out(HELP);
        return if command.is_some_and(|c| !c.is_empty()) || flag("help") || flag("help-cli") { 0 } else { 2 };
    }
    let command = command.unwrap_or("");
    let str_flag = |key: &str| flags.get(key).and_then(|v| v.as_deref());
    let result: Result<Option<i32>, String> = (|| {
        if (command == "generate" || command == "g") && what == Some("plugin") {
            let name = rest.join(" ").trim().to_string();
            if name.is_empty() {
                err("noter: generate plugin needs a name, e.g. noter generate plugin \"My tools\"");
                return Ok(Some(2));
            }
            if flag("builtin") {
                let made = scaffold_builtin_plugin(&name, str_flag("repo"), str_flag("id"), flag("force"))?;
                out(&format!("Created built-in plugin \"{}\":", made.id));
                for file in &made.files {
                    out(&format!("  {file}"));
                }
                out(&format!("  listed in {}", made.listed.unwrap_or_default()));
                out("Restart `bun run dev` to load it.");
            } else {
                let made = scaffold_user_plugin(&name, str_flag("dir"), str_flag("id"), flag("force"))?;
                out(&format!("Created plugin \"{}\":", made.id));
                for file in &made.files {
                    out(&format!("  {file}"));
                }
                out("In Noter: Ctrl+Shift+P → \"Plugins: Reload\", then type its name.");
            }
            return Ok(Some(0));
        }
        if command == "plugin" && matches!(what, Some("list" | "ls")) {
            let dir = str_flag("dir").map(str::to_string).unwrap_or_else(default_plugins_dir);
            let plugins = list_user_plugins(&dir);
            if plugins.is_empty() {
                out(&format!("No plugins in {dir}. Make one with: noter generate plugin <name>"));
            }
            for plugin in plugins {
                out(&format!("{}\t{}\t{}\t{}", plugin.id, plugin.version.unwrap_or_default(), plugin.name.unwrap_or_default(), plugin.path));
            }
            return Ok(Some(0));
        }
        if command == "plugin" && what == Some("path") {
            out(&str_flag("dir").map(str::to_string).unwrap_or_else(default_plugins_dir));
            return Ok(Some(0));
        }
        Ok(None)
    })();
    match result {
        Ok(Some(code)) => return code,
        Ok(None) => {}
        Err(why) => {
            err(&format!("noter: {why}"));
            return 1;
        }
    }
    if command == "plugin" && matches!(what, Some("new" | "generate")) {
        let mut copy = argv.to_vec();
        if let Some(at) = copy.iter().position(|a| a == command) {
            copy.remove(at);
        }
        if let Some(at) = copy.iter().position(|a| Some(a.as_str()) == what) {
            copy.remove(at);
        }
        let mut again = vec!["generate".to_string(), "plugin".to_string()];
        again.extend(copy);
        return main(&again, out, err);
    }
    err(&format!("noter: unknown command \"{}\"\n", positional.join(" ")));
    err(HELP);
    2
}

/// `noter-tauri --cli …`: runs the tools and exits with their code.
pub fn run(args: &[String]) -> ! {
    let code = main(args, &mut |line| println!("{line}"), &mut |line| eprintln!("{line}"));
    std::process::exit(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_ids_and_identifiers() {
        assert_eq!(plugin_id("My JSON Tools!").unwrap(), "my-json-tools");
        assert_eq!(plugin_id("Crème brûlée").unwrap(), "creme-brulee");
        assert_eq!(plugin_id("42 things").unwrap(), "plugin-42-things");
        assert!(plugin_id("!!!").is_err());
        assert_eq!(identifier("my-json-tools"), "myJsonTools");
        assert_eq!(identifier("a--b"), "aB");
        assert_eq!(identifier("ab-"), "ab-");
    }

    #[test]
    fn arguments() {
        let argv: Vec<String> = ["generate", "plugin", "A", "B", "--dir", "/x", "--force", "--id=a=b"].iter().map(|s| s.to_string()).collect();
        let (positional, flags) = parse_args(&argv).unwrap();
        assert_eq!(positional, ["generate", "plugin", "A", "B"]);
        assert_eq!(flags.get("dir"), Some(&Some("/x".to_string())));
        assert_eq!(flags.get("force"), Some(&None));
        assert_eq!(flags.get("id"), Some(&Some("a".to_string())));
        assert!(parse_args(&["--dir".to_string()]).is_err());
    }

    #[test]
    fn the_plugin_list_gets_an_import_and_an_entry() {
        let source = "import a from \"./a\";\n// noter-cli: imports above\n\nexport const PLUGINS = [\n  a,\n  // noter-cli: plugins above\n];\n";
        let out = add_to_plugin_list(source, "my-tool").unwrap();
        assert_eq!(out, "import a from \"./a\";\nimport myTool from \"./my-tool\";\n// noter-cli: imports above\n\nexport const PLUGINS = [\n  a,\n  myTool,\n  // noter-cli: plugins above\n];\n");
        assert_eq!(add_to_plugin_list(&out, "my-tool").unwrap(), out);
        assert!(add_to_plugin_list("nothing", "x").is_err());
        assert!(add_to_plugin_list("import myTool from \"./other\";\n// noter-cli: imports above\n// noter-cli: plugins above", "my-tool").is_err());
    }

    #[test]
    fn templates_fill_every_placeholder() {
        let source = user_plugin_source("Quote \"it\"", "quote-it");
        assert!(!source.contains("@@"));
        assert!(source.contains("name: \"Quote \\\"it\\\"\","));
        assert!(source.contains("description: \"What Quote 'it' does, in one line.\","));
        assert!(source.contains("label: \"Quote \\\"it\\\" (example language)\","));
        assert!(!user_plugin_readme("A", "a", "/f").contains("@@"));
        assert!(!builtin_plugin_source("A", "a").contains("@@"));
    }
}
