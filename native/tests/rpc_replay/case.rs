//! The readable cases, `tests/cases/<group>/<name>.json`: the files a home
//! starts with, the calls, and what each call must answer, ask of the host
//! and do to the files. tests/cases/README.md says how to write one.
//!
//! Everything a call does must be stated, or be named in the case's
//! `unchecked`; preferences.json is the exception, compared only in the
//! cases that say `preferences` (settings/), so that a new setting changes
//! those and no others.

use crate::compare::{brief, changed, differences, each_named, each_text, hide_now, print, shorten, whole};
use crate::files::{apply, b64_decode, b64_encode, scan, Entry, Kind, Place};
use crate::{blessing, missing, skipped};
use libtest_mimic::{Completion, Failed, Trial};
use noter_native::rpc::{Backend, RecordingHost};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const PREFERENCES: &str = "Noter/preferences.json";
/// What a new file and a new folder get under the umask main() sets; other modes are stated.
const FILE_MODE: u32 = 0o664;
const FOLDER_MODE: u32 = 0o775;
/// The answer is stated as what differs from the last answer of the same shape.
const CHANGES: &str = "changed since the last answer";

const CASE_KEYS: [&str; 10] = ["about", "recorded", "needs", "config", "unchecked", "preferences", "ignore", "times", "files", "steps"];
/// A step's keys, in the order they are written.
const STEP_KEYS: [&str; 20] = [
    "about", "files", "remove", "open panel gives", "message box gives", "clipboard holds", "quit", "wait", "call", "with", "ignore", "brief", "answer", "error", "host", "writes", "removes", "preferences", "ids", "unchecked",
];

fn folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/cases")
}

/// Every case: its name (`vault/rename`) and file.
fn all() -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    for group in std::fs::read_dir(folder()).expect("tests/cases").flatten().filter(|entry| entry.path().is_dir() && entry.file_name() != "samples") {
        for file in std::fs::read_dir(group.path()).unwrap().flatten().map(|entry| entry.path()).filter(|path| path.extension().is_some_and(|ext| ext == "json")) {
            out.push((format!("{}/{}", group.file_name().to_string_lossy(), file.file_stem().unwrap().to_string_lossy()), file));
        }
    }
    out.sort();
    out
}

fn load(path: &Path) -> Value {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The requests the cases send.
pub fn methods() -> BTreeSet<String> {
    all().iter().flat_map(|(_, path)| list(&load(path)["steps"]).iter().filter_map(|step| step["call"].as_str().map(String::from)).collect::<Vec<_>>()).collect()
}

pub fn trials() -> Vec<Trial> {
    all().into_iter().map(|(name, path)| Trial::ignorable_test(name.clone(), move || run(&name, &path))).collect()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn words(value: &Value) -> Vec<String> {
    list(value).iter().filter_map(|word| word.as_str().map(String::from)).collect()
}

/* ---- files as a case states them ---- */

/// A note's page: a document as Noter keeps it in a file, without the styles the view adds.
fn page(doc: &Value) -> String {
    let doc = match doc.as_str() {
        Some(sample) => load(&folder().join(sample)),
        None => doc.clone(),
    };
    // `<` as the view writes it, so that no text in the note ends the script.
    let json = doc.to_string().replace('<', "\\u003c");
    format!("<!doctype html>\n<title>{}</title>\n<script type=\"application/json\" id=\"noter-document\">\n{json}\n</script>\n", doc["title"].as_str().unwrap_or_default())
}

/// Text said another way: lines, a note's page, JSON on one line, a text repeated.
fn text_of(value: &Value) -> Option<String> {
    if let Some(text) = value.as_str() {
        return Some(text.to_string());
    }
    if let Some(lines) = value.as_array() {
        return Some(lines.iter().map(|line| line.as_str().expect("a line of text")).collect::<Vec<_>>().join("\n"));
    }
    if let Some(text) = value.get("text") {
        return text_of(text);
    }
    if let Some(doc) = value.get("note") {
        return Some(page(doc));
    }
    if let Some(json) = value.get("json") {
        return Some(json.to_string());
    }
    value.get("repeat").and_then(Value::as_str).map(|text| text.repeat(value["times"].as_u64().expect("`times` beside `repeat`") as usize))
}

/// A stated file in the form files.rs writes (`{"f": text, "m": mode, "t": time}`).
fn recorded_form(stated: &Value, times: Option<&str>) -> Value {
    let mut out = if let Some(text) = text_of(stated) {
        json!({ "f": text, "m": FILE_MODE })
    } else if let Some(bytes) = stated.get("base64") {
        json!({ "b": bytes, "m": FILE_MODE })
    } else if let Some(target) = stated.get("link") {
        return json!({ "l": target });
    } else if stated.get("folder").is_some() {
        json!({ "d": 1, "m": FOLDER_MODE })
    } else {
        panic!("not a file a case can state: {stated}")
    };
    if let Some(mode) = stated.get("mode") {
        out["m"] = Value::from(u32::from_str_radix(mode.as_str().expect("a mode in text, as \"600\""), 8).unwrap());
    }
    // Seconds since 1970, with up to nine decimals.
    if let Some(time) = stated.get("time").and_then(Value::as_str).or(times) {
        let (seconds, part) = time.split_once('.').unwrap_or((time, ""));
        out["t"] = Value::from(format!("{seconds}{part:0<9}"));
    }
    out
}

fn put_files(place: &Place, files: &Value, removed: &Value, times: Option<&str>) {
    let set: Vec<Value> = files.as_object().map(|map| map.iter().map(|(path, stated)| json!([path, recorded_form(stated, times)])).collect()).unwrap_or_default();
    apply(&place.home, &set, list(removed), &place.roots);
}

/// A file as this run left it, stated as a case states it.
fn stated(entry: &Entry, place: &Place, sent: &Value) -> Value {
    let (mut out, usual) = match &entry.kind {
        Kind::Dir => (json!({ "folder": true }), FOLDER_MODE),
        Kind::Link(target) => return json!({ "link": place.roots.hide(target) }),
        Kind::File(bytes) => match std::str::from_utf8(bytes) {
            Err(_) => (json!({ "base64": b64_encode(bytes) }), FILE_MODE),
            Ok(text) => {
                let same = sent.as_object().and_then(|map| map.iter().find(|(_, value)| value.as_str() == Some(text) && !text.is_empty()));
                let said = match same {
                    Some((name, _)) => json!({ "as sent": name }),
                    None => {
                        let text = shorten(&hide_now(&place.roots.hide(text)));
                        if text.contains('\n') { Value::from(text.split('\n').collect::<Vec<_>>()) } else { Value::from(text) }
                    }
                };
                (said, FILE_MODE)
            }
        },
    };
    if entry.mode != usual {
        if !out.is_object() {
            out = json!({ "text": out });
        }
        out["mode"] = Value::from(format!("{:o}", entry.mode));
    }
    out
}

/// A stated file in the one form two are compared in, however its text was put.
fn comparable(stated: &Value, sent: &Value, place: &Place) -> Value {
    let mut out = Map::new();
    let sent_text = stated.get("as sent").and_then(Value::as_str).map(|name| sent[name].as_str().unwrap_or_default().to_string());
    if let Some(text) = sent_text {
        out.insert("text".into(), Value::from(shorten(&hide_now(&place.roots.hide(&text)))));
    } else if let Some(text) = text_of(stated) {
        out.insert("text".into(), Value::from(shorten(&text)));
    } else if let Some(bytes) = stated.get("base64").and_then(Value::as_str) {
        out.insert("base64".into(), Value::from(b64_encode(&b64_decode(bytes))));
    } else if let Some(map) = stated.as_object() {
        out = map.clone();
    }
    if let Some(mode) = stated.get("mode") {
        out.insert("mode".into(), mode.clone());
    }
    Value::Object(out)
}

fn comparable_files(files: &Value, sent: &Value, place: &Place) -> Value {
    Value::Object(files.as_object().map(|map| map.iter().map(|(path, stated)| (path.clone(), comparable(stated, sent, place))).collect()).unwrap_or_default())
}

/* ---- a step ---- */

/// What a call is sent: long text written out, `<last answer: stamp>` as the last answer's `stamp`.
fn sent(value: &Value, last: &Value) -> Value {
    match value {
        Value::Object(map) if (map.contains_key("repeat") && map.contains_key("times")) || (map.len() == 1 && map.contains_key("note")) => Value::from(text_of(value).unwrap()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), sent(v, last))).collect()),
        Value::Array(items) => Value::Array(items.iter().map(|v| sent(v, last)).collect()),
        Value::String(text) => match text.strip_prefix("<last answer: ").and_then(|rest| rest.strip_suffix('>')) {
            Some(key) => last[key].clone(),
            None => value.clone(),
        },
        other => other.clone(),
    }
}

/// The names of the last answer's values a call sends back (`stamp`), with this run's value of each.
fn sent_back(value: &Value, last: &Value, out: &mut Vec<(String, String)>) {
    match value {
        Value::Object(map) => map.values().for_each(|v| sent_back(v, last, out)),
        Value::Array(items) => items.iter().for_each(|v| sent_back(v, last, out)),
        Value::String(text) => {
            if let Some(this) = text.strip_prefix("<last answer: ").and_then(|rest| rest.strip_suffix('>')).and_then(|key| last[key].as_str()) {
                out.push((this.to_string(), text.clone()));
            }
        }
        _ => {}
    }
}

/// Generated ids (a lower-case letter, then 11 or more letters and digits, some digit) as `<id>`.
fn hide_ids(text: &str) -> String {
    static ID: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\b[a-z][a-z0-9]{11,}\b").unwrap());
    ID.replace_all(text, |caps: &regex::Captures| if caps[0].bytes().any(|b| b.is_ascii_digit()) { "<id>".to_string() } else { caps[0].to_string() }).into_owned()
}

/// The host's calls as a case states them: `[{ "setTitle": "Noter" }]`.
fn host_calls(host: &RecordingHost, place: &Place) -> Value {
    let calls = whole(&place.roots.hide_value(&serde_json::to_value(host.take_calls()).unwrap()));
    Value::Array(list(&calls).iter().map(|call| json!({ call["method"].as_str().unwrap(): call["args"] })).collect())
}

/// One case as it runs: what was stated is compared, and in a bless replaced.
struct Run<'a> {
    case: &'a mut Value,
    index: usize,
    found: Vec<String>,
}

impl Run<'_> {
    fn step(&self) -> &Value {
        &self.case["steps"][self.index]
    }

    /// Whether the case leaves `what` (answer, host, files) out of what it is about.
    fn unchecked(&self, what: &str) -> bool {
        words(&self.case["unchecked"]).iter().chain(&words(&self.step()["unchecked"])).any(|word| word == what)
    }

    /// Compares what the step states under `key` with `got`; a bless writes `written` there instead.
    fn check(&mut self, key: &str, want: Value, got: Value, written: Option<Value>) {
        if want == got {
            return;
        }
        let call = self.step()["call"].as_str().unwrap_or("wait").to_string();
        self.found.extend(differences(&format!("step {} ({call}) {key}", self.index + 1), &want, &got));
        if blessing() {
            let step = self.case["steps"][self.index].as_object_mut().unwrap();
            let mut fields = std::mem::take(step);
            fields.shift_remove(key);
            if let Some(written) = written {
                fields.insert(key.into(), written);
            }
            for name in STEP_KEYS {
                if let Some(value) = fields.shift_remove(name) {
                    step.insert(name.into(), value);
                }
            }
        }
    }
}

fn or_none(value: Value) -> Option<Value> {
    let empty = value.as_array().is_some_and(Vec::is_empty) || value.as_object().is_some_and(Map::is_empty);
    (!empty).then_some(value)
}

fn run(name: &str, path: &Path) -> Result<Completion, Failed> {
    let mut case = load(path);
    let known = |map: &Value, keys: &[&str], at: String| match map.as_object().and_then(|map| map.keys().find(|key| !keys.contains(&key.as_str()))) {
        Some(key) => Err(Failed::from(format!("{name}: {at} has `{key}`, which means nothing here; known: {keys:?}"))),
        None => Ok(()),
    };
    known(&case, &CASE_KEYS, "the case".into())?;
    for (index, step) in list(&case["steps"]).iter().enumerate() {
        known(step, &STEP_KEYS, format!("step {}", index + 1))?;
    }
    let needs = words(&case["needs"]);
    let lacking = missing(&needs.iter().map(String::as_str).collect::<Vec<_>>());
    if !lacking.is_empty() {
        return skipped(format!("{name} needs {}", lacking.join(", ")));
    }

    let place = Place::new(name, false);
    let times = case["times"].as_str().map(String::from);
    put_files(&place, &case["files"], &Value::Null, times.as_deref());
    let (backend, host) = place.backend(&case["config"]);
    let steps = list(&case["steps"]).len();
    let original = case.clone();
    let mut run = Run { case: &mut case, index: 0, found: Vec::new() };
    let mut answers: Vec<Value> = Vec::new();
    for index in 0..steps {
        run.index = index;
        step(&mut run, &place, &backend, &host, &mut answers, times.as_deref());
    }
    backend.shell.quit();

    let found = run.found;
    if blessing() {
        // Tidied too: the file is always as `print` writes it.
        let text = print(&case);
        if case != original || std::fs::read_to_string(path).unwrap() != text {
            std::fs::write(path, text)?;
            println!("rpc replay: {name} written\n  {}", if found.is_empty() { "tidied only".to_string() } else { found.join("\n  ") });
        }
        return Ok(Completion::Completed);
    }
    if found.is_empty() {
        return Ok(Completion::Completed);
    }
    Err(format!("{name}: stated → this run\n  {}\nIf this is what it should do now: NOTER_RPC_BLESS=1 cargo test --test rpc_replay -- {name}", found.join("\n  ")).into())
}

fn step(run: &mut Run, place: &Place, backend: &Backend, host: &RecordingHost, answers: &mut Vec<Value>, times: Option<&str>) {
    let step = run.step().clone();
    if step.get("files").is_some() || step.get("remove").is_some() {
        put_files(place, &step["files"], &step["remove"], times);
    }
    if let Some(paths) = step.get("open panel gives") {
        host.open.lock().unwrap().push_back(words(&place.roots.put_value(paths)));
    }
    if let Some(button) = step.get("message box gives") {
        host.message.lock().unwrap().push_back(button.as_u64().expect("the button's number") as usize);
    }
    if let Some(text) = step.get("clipboard holds") {
        *host.clipboard.lock().unwrap() = text.as_str().map(String::from);
    }
    if step.get("quit").is_some() {
        backend.shell.quit();
    }

    let mut calls = json!([]);
    if let Some(wait) = step.get("wait").and_then(Value::as_u64) {
        std::thread::sleep(Duration::from_millis(wait));
        calls = host_calls(host, place);
        // A busy machine may tell later than the wait; what is not to come has had its time.
        let until = Instant::now() + Duration::from_secs(3);
        while list(&calls).len() < list(&step["host"]).len() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(50));
            calls.as_array_mut().unwrap().extend(list(&host_calls(host, place)).iter().cloned());
        }
    }

    if let Some(method) = step["call"].as_str() {
        let last = answers.last().cloned().unwrap_or_default();
        let params = place.roots.put_value(&sent(step.get("with").unwrap_or(&json!({})), &last));
        let before = scan(&place.home);
        let raw: Value = serde_json::from_str(&backend.dispatch_envelope(method, &params.to_string())).unwrap();
        let after = scan(&place.home);
        calls = host_calls(host, place);
        answer(run, place, &step, &raw, answers);
        if !run.unchecked("files") {
            files(run, place, &step, &params, &before, &after);
        }
        if run.case.get("preferences").is_some() {
            preferences(run, place, &step, &before, &after);
        }
    }
    if !run.unchecked("host") {
        run.check("host", step.get("host").cloned().unwrap_or(json!([])), calls.clone(), or_none(calls));
    }
}

fn answer(run: &mut Run, place: &Place, step: &Value, raw: &Value, answers: &mut Vec<Value>) {
    let given = place.roots.hide_value(&raw["value"]);
    let last = answers.last().cloned().unwrap_or_default();
    answers.push(given.clone());
    if raw["ok"] == false {
        let error = Value::from(place.roots.hide(raw["error"].as_str().unwrap_or_default()));
        run.check("answer", step.get("answer").cloned().unwrap_or_default(), Value::Null, None);
        run.check("error", step.get("error").cloned().unwrap_or_default(), error.clone(), Some(error));
        return;
    }
    run.check("error", step.get("error").cloned().unwrap_or_default(), Value::Null, None);
    if run.unchecked("answer") {
        return;
    }
    let shown = shown_answer(run, step, &last, &given);
    let as_changes = step.get("answer").is_some_and(|stated| stated == CHANGES || stated.get(CHANGES).is_some());
    let got = if as_changes {
        // Compared with the last answer that had a key of this one.
        let base = answers.iter().rev().skip(1).find(|old| old.as_object().zip(given.as_object()).is_some_and(|(a, b)| b.keys().any(|key| a.contains_key(key)))).cloned().unwrap_or_default();
        let kept: Map<String, Value> = base.as_object().map(|map| map.iter().filter(|(key, _)| given.get(key.as_str()).is_some()).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
        json!({ CHANGES: Value::Object(changed(&shown_answer(run, step, &last, &Value::Object(kept)), &shown)) })
    } else {
        shown
    };
    let want = step.get("answer").cloned().unwrap_or(Value::from("<not stated yet>"));
    run.check("answer", want, got.clone(), Some(got));
}

/// An answer as a case states it: what it is to leave out by name, moments and long text put short.
fn shown_answer(run: &Run, step: &Value, last: &Value, given: &Value) -> Value {
    let ignore: Vec<String> = words(&run.case["ignore"]).into_iter().chain(words(&step["ignore"])).collect();
    let mut returned = Vec::new();
    sent_back(&step["with"], last, &mut returned);
    let shown = each_named(&whole(given), &ignore, &|_| Value::from("<any>"));
    let shown = each_named(&shown, &words(&step["brief"]), &brief);
    each_text(&shown, &|text| {
        let mut text = returned.iter().fold(text.to_string(), |text, (this, token)| text.replace(this, token));
        if step["ids"] == "any" {
            text = hide_ids(&text);
        }
        shorten(&hide_now(&text))
    })
}

fn files(run: &mut Run, place: &Place, step: &Value, params: &Value, before: &BTreeMap<String, Entry>, after: &BTreeMap<String, Entry>) {
    let same = |path: &String, entry: &Entry| before.get(path).is_some_and(|old| old.kind == entry.kind && old.mode == entry.mode);
    let written: Map<String, Value> = after.iter().filter(|(path, entry)| *path != PREFERENCES && !same(path, entry)).map(|(path, entry)| (path.clone(), stated(entry, place, params))).collect();
    let gone: Vec<&String> = before.keys().filter(|path| !after.contains_key(*path)).collect();
    let (written, gone) = (Value::Object(written), json!(gone));
    let want = comparable_files(&step["writes"], params, place);
    run.check("writes", want, comparable_files(&written, params, place), or_none(written));
    run.check("removes", step.get("removes").cloned().unwrap_or(json!([])), gone.clone(), or_none(gone));
}

/// preferences.json after a call: the file's text where the step states text, else what changed in it.
fn preferences(run: &mut Run, place: &Place, step: &Value, before: &BTreeMap<String, Entry>, after: &BTreeMap<String, Entry>) {
    let text = |files: &BTreeMap<String, Entry>| match files.get(PREFERENCES).map(|entry| &entry.kind) {
        Some(Kind::File(bytes)) => Some(place.roots.hide(&String::from_utf8_lossy(bytes))),
        _ => None,
    };
    let (old, new) = (text(before), text(after));
    let got = match &new {
        _ if old == new => json!({}),
        None => Value::from("<gone>"),
        Some(new) if step.get("preferences").is_some_and(|stated| stated == "text" || stated.is_array()) => Value::from(new.split('\n').collect::<Vec<_>>()),
        Some(_) if old.is_none() => Value::from("<first written>"),
        Some(new) => {
            let read = |text: &str| serde_json::from_str::<Value>(text).map(|value| whole(&value)).unwrap_or_default();
            let changes = Value::Object(changed(&read(old.as_deref().unwrap()), &read(new)));
            let names: Vec<String> = words(&step["brief"]);
            Value::Object(changes.as_object().unwrap().iter().map(|(at, value)| (at.clone(), if names.iter().any(|name| at.rsplit('.').next() == Some(name)) { brief(value) } else { value.clone() })).collect())
        }
    };
    run.check("preferences", step.get("preferences").cloned().unwrap_or(json!({})), got.clone(), or_none(got));
}
