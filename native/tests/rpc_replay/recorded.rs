//! The recorded sessions still kept whole, `tests/fixtures/rpc/*.json.gz`:
//! importing and exporting other formats (rpcparity.wp3 when it was
//! recorded), and the workspace index, search and Replace (rpcparity.wp4). They were recorded
//! from the parity tests that held every Rust handler to the former
//! TypeScript back end it replaced, in the last run before that back end was
//! deleted (test/helpers/rpcrecord.ts in the git history); the small ones
//! became text cases (tests/cases).
//!
//! A call that runs a program says so (`needs`). Where one is missing only
//! those calls are left out: their recorded files are put in place for the
//! calls after them, and they are reported as an ignored test of their own.
//! Settings are the settings cases' business: what preferences.json holds
//! and what `updateSettings` answers are not compared here.

use crate::compare::{differences, whole};
use crate::files::{apply, changes, recorded_changes, scan, Place};
use crate::{blessing, missing, skipped};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use libtest_mimic::{Completion, Failed, Trial};
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

const PREFERENCES: &str = "Noter/preferences.json";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rpc")
}

fn load(path: &Path) -> Value {
    let mut text = String::new();
    GzDecoder::new(std::fs::File::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).read_to_string(&mut text).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn needs(op: &Value) -> Vec<&str> {
    op["needs"].as_array().map(|list| list.iter().filter_map(Value::as_str).collect()).unwrap_or_default()
}

/// The requests the sessions send.
pub fn methods() -> BTreeSet<String> {
    sessions().iter().flat_map(|(_, path)| load(path)["ops"].as_array().unwrap().iter().filter_map(|op| op["method"].as_str().map(String::from)).collect::<Vec<_>>()).collect()
}

fn sessions() -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = std::fs::read_dir(fixtures()).unwrap().flatten().map(|entry| (entry.file_name().to_string_lossy().trim_end_matches(".json.gz").to_string(), entry.path())).filter(|(_, path)| path.extension().is_some_and(|ext| ext == "gz")).collect();
    out.sort();
    out
}

/// A test for each session, and one for the calls of it that cannot run here.
pub fn trials() -> Vec<Trial> {
    let mut out = Vec::new();
    for (name, path) in sessions() {
        let test = format!("recorded/{name}");
        let left_out = test.clone();
        let at = path.clone();
        out.push(Trial::test(test, move || replay(&name, &at)));
        out.push(Trial::ignorable_test(format!("{left_out}/the_programs_its_calls_need"), move || {
            let session = load(&path);
            let mut without: BTreeMap<String, usize> = BTreeMap::new();
            for op in session["ops"].as_array().unwrap() {
                let lacking = missing(&needs(op));
                if !lacking.is_empty() {
                    *without.entry(lacking.join(", ")).or_default() += 1;
                }
            }
            if without.is_empty() {
                return Ok(Completion::Completed);
            }
            skipped(format!("{left_out}: {}", without.iter().map(|(programs, count)| format!("{count} calls need {programs}")).collect::<Vec<_>>().join("; ")))
        }));
    }
    out
}

/* ---- answers ---- */

fn strip(value: &Value, keys: &[String]) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(|v| strip(v, keys)).collect()),
        Value::Object(map) => Value::Object(map.iter().filter(|(k, _)| !keys.contains(k)).map(|(k, v)| (k.clone(), strip(v, keys))).collect()),
        other => other.clone(),
    }
}

/// Generated ids (a lower-case letter, then 11 or more letters and digits, some digit) as `#id`.
///
/// Not numbered by first appearance as the parity tests did: whether a Markdown note's page keeps
/// the id it was first read with or is read afresh depends on when the index caught up.
fn canon_ids(value: &Value) -> Value {
    let id = Regex::new(r"\b[a-z][a-z0-9]{11,}\b").unwrap();
    fn visit(value: &Value, id: &Regex) -> Value {
        match value {
            Value::String(s) => Value::String(id.replace_all(s, |caps: &regex::Captures| if caps[0].bytes().any(|b| b.is_ascii_digit()) { "#id".to_string() } else { caps[0].to_string() }).into_owned()),
            Value::Array(items) => Value::Array(items.iter().map(|v| visit(v, id)).collect()),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), visit(v, id))).collect()),
            other => other.clone(),
        }
    }
    visit(value, &id)
}

fn normalize(value: &Value, options: &Value) -> Value {
    let value = &whole(value);
    // Sent with `both`: the test compared what it cared about, with the fresh ids and stamps aside.
    if options.get("loose").and_then(Value::as_bool).unwrap_or(false) {
        let mut keys: Vec<String> = vec!["stamp".into()];
        keys.extend(options.get("ignore").and_then(Value::as_array).map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default());
        return canon_ids(&strip(value, &keys));
    }
    let mut keys: Vec<String> = options.get("ignore").and_then(Value::as_array).map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
    if options.get("ignoreMtime").and_then(Value::as_bool).unwrap_or(false) {
        keys.push("mtime".into());
    }
    let stripped = strip(value, &keys);
    if options.get("canonIds").and_then(Value::as_bool).unwrap_or(false) {
        canon_ids(&stripped)
    } else {
        stripped
    }
}

/// The names of values each run makes anew, and later calls send back.
const MADE_ANEW: [&str; 2] = ["stamp", "id"];

/// The strings that differ between a recorded answer and this run's, at the same place, for the
/// calls after it. Where the answers otherwise agree (`same`) each is such a value, whatever its
/// name. Where they do not (a changed answer, being blessed), the same place may hold another
/// thing altogether, a format or a path, so only values known by name are taken.
fn collect(want: &Value, got: &Value, same: bool, out: &mut BTreeMap<String, String>) {
    match (want, got) {
        (Value::String(a), Value::String(b)) if same && a != b => {
            out.insert(a.clone(), b.clone());
        }
        (Value::Array(a), Value::Array(b)) if same || a.len() == b.len() => a.iter().zip(b).for_each(|(a, b)| collect(a, b, same, out)),
        (Value::Object(a), Value::Object(b)) => a.iter().for_each(|(k, v)| {
            if let Some(other) = b.get(k) {
                collect(v, other, same || (MADE_ANEW.contains(&k.as_str()) && v.is_string()), out)
            }
        }),
        _ => {}
    }
}

fn carry(value: &Value, carried: &BTreeMap<String, String>) -> Value {
    match value {
        Value::String(s) => Value::String(carried.get(s).cloned().unwrap_or_else(|| s.clone())),
        Value::Array(items) => Value::Array(items.iter().map(|v| carry(v, carried)).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), carry(v, carried))).collect()),
        other => other.clone(),
    }
}

/* ---- the replay ---- */

/// A list of changed files without what is not compared here: what preferences.json holds, and a
/// real PDF's bytes, which are another WeasyPrint's on another machine.
fn compared(mut change: Value) -> Value {
    if let Some(set) = change["set"].as_object_mut() {
        set.shift_remove(PREFERENCES);
        for entry in set.values_mut().filter(|entry| entry["b"].as_str().is_some_and(|bytes| bytes.starts_with("JVBERi0"))) {
            entry["b"] = Value::from("<a PDF>");
        }
    }
    change
}

fn replay(name: &str, path: &Path) -> Result<(), Failed> {
    let mut session = load(path);
    let place = Place::new(name, session["config"]["cwd"] == "<CWD>");
    let roots = &place.roots;
    let put = |op: &Value| apply(Path::new(roots.root(op["root"].as_str().unwrap())), op["set"].as_array().unwrap(), op["del"].as_array().unwrap(), roots);

    // The files the session starts with come before the back end reads its preferences.
    let ops = session["ops"].as_array().unwrap().clone();
    let start = ops.iter().position(|op| op["op"] != "files").unwrap_or(ops.len());
    ops[..start].iter().for_each(&put);
    let (backend, host) = place.backend(&session["config"]);

    let mut found: Vec<String> = Vec::new();
    let mut carried: BTreeMap<String, String> = BTreeMap::new();
    let mut tracked: Vec<(String, PathBuf)> = vec![("<HOME>".into(), place.home.clone())];
    tracked.extend(place.cwd.iter().map(|cwd| ("<CWD>".to_string(), cwd.clone())));
    let mut left_out = false;

    for index in start..ops.len() {
        let op = &ops[index];
        match op["op"].as_str().unwrap() {
            "files" => put(op),
            "queueOpen" => {
                let paths = roots.put_value(&op["paths"]);
                host.open.lock().unwrap().push_back(paths.as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect());
            }
            "takeHostCalls" => {
                let clear = op["clear"].as_bool().unwrap_or(false);
                let waited = op["waited"].as_u64().unwrap_or(0);
                // A watcher's batch is told after a quiet moment: wait as the recording did.
                if !clear && waited > 100 {
                    std::thread::sleep(Duration::from_millis(waited.min(3000)));
                }
                let calls = whole(&roots.hide_value(&serde_json::to_value(host.take_calls()).unwrap()));
                let want = whole(&op["calls"]);
                if !clear && !left_out && calls != want {
                    found.extend(differences(&format!("#{index} host"), &want, &calls));
                    session["ops"][index]["calls"] = calls;
                }
            }
            "dispatch" => {
                let method = op["method"].as_str().unwrap();
                left_out = !missing(&needs(op)).is_empty();
                if left_out {
                    // What it wrote, for the calls after it; a panel it would have opened is not asked for again.
                    for (token, _) in &tracked {
                        if let Some(change) = op["files"].get(token) {
                            let set: Vec<Value> = change["set"].as_object().map(|map| map.iter().map(|(rel, entry)| serde_json::json!([rel, entry])).collect()).unwrap_or_default();
                            apply(Path::new(roots.root(token)), &set, change["del"].as_array().map(Vec::as_slice).unwrap_or_default(), roots);
                        }
                    }
                    host.open.lock().unwrap().clear();
                    continue;
                }
                // A value an earlier answer gave (a listing's stamp) sent back as this run's.
                let params = roots.put_value(&carry(&op["params"], &carried));
                let before: Vec<_> = tracked.iter().map(|(_, p)| scan(p)).collect();
                let result = roots.hide_value(&serde_json::from_str::<Value>(&backend.dispatch_envelope(method, &params.to_string())).unwrap());
                let options = &op["options"];
                // An answer that repeats a carried value (the stamp it was asked with) has this run's.
                let recorded = carry(&op["result"], &carried);
                let (want, got) = (normalize(&recorded, options), normalize(&result, options));
                collect(&recorded, &result, want == got, &mut carried);
                if method != "updateSettings" && want != got {
                    found.extend(differences(&format!("#{index} {method} answer"), &want, &got));
                    session["ops"][index]["result"] = result;
                }
                for (i, (token, root)) in tracked.iter().enumerate() {
                    let change = compared(changes(&before[i], &scan(root), roots));
                    let want = compared(recorded_changes(op["files"].get(token).unwrap_or(&Value::Null)));
                    if want != change {
                        found.extend(differences(&format!("#{index} {method} files {token}"), &want, &change));
                        session["ops"][index]["files"][token] = change;
                    }
                }
            }
            other => panic!("{name}: unknown op {other}"),
        }
    }
    backend.shell.quit();

    if found.is_empty() {
        return Ok(());
    }
    if blessing() {
        let mut out = GzEncoder::new(std::fs::File::create(path)?, flate2::Compression::best());
        out.write_all(serde_json::to_string(&session)?.as_bytes())?;
        out.finish()?;
        // git shows only that the file changed: this report is what there is to review.
        println!("rpc replay: recorded/{name} written: recorded → this run\n  {}", found.join("\n  "));
        return Ok(());
    }
    let shown = if std::env::var_os("NOTER_RPC_ALL").is_some() { found.len() } else { 20 };
    let more = if found.len() > shown { format!("\n  … and {} more (NOTER_RPC_ALL=1 lists them)", found.len() - shown) } else { String::new() };
    Err(format!("recorded/{name}: {} differences, recorded → this run\n  {}{more}\nIf this is what it should do now: NOTER_RPC_BLESS=1 cargo test --test rpc_replay -- recorded/{name}", found.len(), found.iter().take(shown).cloned().collect::<Vec<_>>().join("\n  ")).into())
}
