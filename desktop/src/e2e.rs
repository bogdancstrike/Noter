//! The end-to-end bridge of the app: on
//! when (and only when) `NOTER_E2E` names a scenario bundle (scripts/e2e.ts
//! sets it; a normal start never does, and then nothing here runs).
//!
//! - The bundle (built from src/e2e/) is injected with `WebviewWindow::eval`
//!   a second after each page load, and again at 8 s and 20 s; the guard
//!   (`e2e_guarded`) runs it once per document.
//! - The page's requests come as `log` lines `E2E {op, id, …}`.
//!   Results, logs, the end, restarts, the window's frame and the scripted
//!   native dialogs are answered here. Real input, screenshots, the test
//!   home's files and X11 properties are not: the app does not drive
//!   XTest itself, so it prints them as `E2E-REQ {"request":…,"frame":…}`
//!   for scripts/e2e-driver.ts (the test driver that started it under the
//!   same virtual screen), which carries them out with scripts/e2einput.ts
//!   and answers on this process's stdin with `E2E-ACK {"id":…,"error":…,"value":…}`.
//! - Each request is acknowledged in the page with `window.__e2eAck(id, error, value)`.

use noter_native::rpc::{MessageBox, OpenDialog};
use serde_json::{json, Value};
use std::io::BufRead;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::host::MAIN;

/// Whether this run is an end-to-end test run.
pub fn enabled() -> bool {
    std::env::var_os("NOTER_E2E").is_some_and(|v| !v.is_empty())
}

/// The ops scripts/e2e-driver.ts carries out (scripts/e2einput.ts `INPUT_OPS`).
const DRIVER_OPS: &[&str] = &["key", "type", "click", "move", "hold", "drag", "shot", "fs", "xprop"];

/// The bundle wrapped so a document runs it once, however often it is injected (the first shell's `e2eGuarded`).
pub fn e2e_guarded(bundle: &str) -> String {
    format!("(function(){{if(window.__noterE2EStarted)return;window.__noterE2EStarted=true;\n{bundle}\n}})();")
}

/// The page's acknowledgement of request `id`.
pub fn ack_script(id: i64, error: Option<&str>, value: Option<&Value>) -> String {
    let error = error.map(|e| Value::from(e).to_string()).unwrap_or_else(|| "null".into());
    let value = value.map(|v| format!(", {v}")).unwrap_or_default();
    format!("window.__e2eAck && window.__e2eAck({id}, {error}{value})")
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN)
}

fn ack(app: &AppHandle, id: i64, error: Option<&str>, value: Option<&Value>) {
    if let Some(window) = window(app) {
        let _ = window.eval(ack_script(id, error, value));
    }
}

/// The bundle as injected: the scenario to resume first, after a restart.
fn bundle_script() -> Option<String> {
    let path = std::env::var("NOTER_E2E").ok()?;
    let bundle = std::fs::read_to_string(&path).map_err(|e| eprintln!("E2E-LOG cannot read the bundle {path}: {e}")).ok()?;
    let resume = std::env::var("NOTER_E2E_RESUME").ok().filter(|s| !s.is_empty());
    let head = resume.map(|name| format!("window.__e2eResume = {};\n", Value::from(name))).unwrap_or_default();
    Some(e2e_guarded(&format!("{head}{bundle}")))
}

fn inject(app: &AppHandle) {
    if let (Some(window), Some(script)) = (window(app), bundle_script()) {
        let _ = window.eval(script);
    }
}

/// `WebviewWindowBuilder::on_page_load`: injects the bundle a second after each page has loaded.
pub fn on_page_load(window: &WebviewWindow, event: PageLoadEvent) {
    if !enabled() || event != PageLoadEvent::Finished {
        return;
    }
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(1));
        inject(&app);
    });
}

/// Starts the bridge once the window exists: the fallback injections, the time-out, the driver's answers on stdin.
pub fn start(app: &AppHandle) {
    if !enabled() {
        return;
    }
    for secs in [8, 20] {
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(secs));
            inject(&app);
        });
    }
    // Gives up after NOTER_E2E_TIMEOUT seconds of silence from the scenarios (no bundle ran, or one hangs);
    // every request starts the wait again, as a watchdog: the suite runs far longer than any silence.
    let limit = std::env::var("NOTER_E2E_TIMEOUT").ok().and_then(|s| s.parse::<u64>().ok()).unwrap_or(900);
    heard();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        if now_secs().saturating_sub(LAST_HEARD.load(Ordering::Relaxed)) >= limit {
            println!("E2E-DONE {{\"passed\":0,\"failed\":1,\"timeout\":true}}");
            std::process::exit(2);
        }
    });
    let app = app.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let Some(text) = line.strip_prefix("E2E-ACK ") else { continue };
            let Ok(answer) = serde_json::from_str::<Value>(text) else {
                println!("E2E-LOG bad answer from the driver: {line}");
                continue;
            };
            let id = answer.get("id").and_then(Value::as_i64).unwrap_or(0);
            let error = answer.get("error").and_then(Value::as_str);
            ack(&app, id, error, answer.get("value"));
        }
    });
}

/// When the scenarios last sent a request (seconds since the epoch).
static LAST_HEARD: AtomicU64 = AtomicU64::new(0);

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn heard() {
    LAST_HEARD.store(now_secs(), Ordering::Relaxed);
}

/// Where the page is on screen (its top-left, and its size), for the driver's input.
fn page_frame(app: &AppHandle) -> Value {
    let Some(window) = window(app) else { return json!({ "x": 0, "y": 0, "width": 0, "height": 0, "zoom": 1.0 }) };
    let scale = window.scale_factor().unwrap_or(1.0);
    let at = window.inner_position().map(|p| p.to_logical::<f64>(scale)).unwrap_or_default();
    let size = window.inner_size().map(|s| s.to_logical::<f64>(scale)).unwrap_or_default();
    // The page zoom: page coordinates are CSS pixels, the screen's are that many times larger.
    json!({ "x": at.x, "y": at.y, "width": size.width, "height": size.height, "zoom": zoom() })
}

/// The page zoom the window was last given (`setPageZoom`, the interface size); Tauri has no
/// getter. Stored as f64 bits; 0 means never set, i.e. 1.
static ZOOM: AtomicU64 = AtomicU64::new(0);

/// Called by the host once the window took a page zoom.
pub fn zoom_set(zoom: f64) {
    ZOOM.store(zoom.to_bits(), Ordering::Relaxed);
}

fn zoom() -> f64 {
    match ZOOM.load(Ordering::Relaxed) {
        0 => 1.0,
        bits => f64::from_bits(bits),
    }
}

/// The window's frame as the back end's host reports it (`windowSetFrame` works in the same terms).
fn host_frame(app: &AppHandle) -> Value {
    let Some(window) = window(app) else { return json!({}) };
    let scale = window.scale_factor().unwrap_or(1.0);
    let at = window.outer_position().map(|p| p.to_logical::<f64>(scale)).unwrap_or_default();
    let size = window.inner_size().map(|s| s.to_logical::<f64>(scale)).unwrap_or_default();
    json!({ "x": at.x, "y": at.y, "width": size.width, "height": size.height })
}

/// Takes a `log` line; true when it was an end-to-end request (so it is not printed as a view log).
pub fn handle_message(app: &AppHandle, msg: &str) -> bool {
    if !enabled() {
        return false;
    }
    let Some(text) = msg.strip_prefix("E2E ") else { return false };
    heard();
    let request: Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(_) => {
            println!("E2E-LOG bad request: {msg}");
            return true;
        }
    };
    let id = request.get("id").and_then(Value::as_i64).unwrap_or(0);
    let op = request.get("op").and_then(Value::as_str).unwrap_or("");
    let str_of = |key: &str| request.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    match op {
        op if DRIVER_OPS.contains(&op) => {
            println!("E2E-REQ {}", json!({ "request": request, "frame": page_frame(app) }));
            return true;
        }
        "result" => {
            let mut result = json!({ "name": str_of("name"), "ok": request.get("ok").and_then(Value::as_bool).unwrap_or(false) });
            if let Some(error) = request.get("error").filter(|e| !e.is_null()) {
                result["error"] = error.clone();
            }
            result["ms"] = request.get("ms").cloned().unwrap_or(Value::from(0));
            println!("E2E-RESULT {result}");
            ack(app, id, None, None);
        }
        "log" => {
            println!("E2E-LOG {} | frame {}", str_of("text"), host_frame(app));
            ack(app, id, None, None);
        }
        "dialogs" => {
            let answers = request.get("answers").and_then(Value::as_array).cloned();
            let seen = take_dialogs(answers);
            ack(app, id, None, Some(&Value::Array(seen)));
        }
        "frame" => {
            // The zoom last set (the page's zoom): a test can tell the interface size took.
            let mut frame = host_frame(app);
            frame["zoom"] = json!(zoom());
            ack(app, id, None, Some(&frame));
        }
        "restart" => {
            // scripts/e2e.ts starts the app again once this process has ended.
            println!("E2E-RESTART {}", json!({ "name": str_of("name") }));
            ack(app, id, None, None);
        }
        "done" => {
            let passed = request.get("passed").cloned().unwrap_or(Value::from(0));
            let failed = request.get("failed").and_then(Value::as_i64).unwrap_or(0);
            println!("E2E-DONE {}", json!({ "passed": passed, "failed": failed }));
            ack(app, id, None, None);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                std::process::exit(if failed > 0 { 1 } else { 0 });
            });
        }
        _ => ack(app, id, Some(&format!("unknown request {op}")), None),
    }
    true
}

/* ---- scripted native dialogs ---- */

static ANSWERS: Mutex<Vec<Value>> = Mutex::new(Vec::new());
static SEEN: Mutex<Vec<Value>> = Mutex::new(Vec::new());

/// Queues answers (when given) and hands back, then forgets, the dialogs asked since the last call.
pub fn take_dialogs(answers: Option<Vec<Value>>) -> Vec<Value> {
    if let Some(answers) = answers {
        *ANSWERS.lock().unwrap() = answers;
    }
    std::mem::take(&mut *SEEN.lock().unwrap())
}

fn next_answer(kind: &str, title: &str, message: &str, detail: &str, buttons: &[String]) -> Option<Value> {
    let answer = {
        let mut queue = ANSWERS.lock().unwrap();
        if queue.is_empty() {
            None
        } else {
            Some(queue.remove(0))
        }
    };
    SEEN.lock().unwrap().push(json!({ "kind": kind, "title": title, "message": message, "detail": detail, "buttons": buttons, "answered": answer.is_some() }));
    println!("E2E-LOG {kind} dialog: {message}{}", if answer.is_some() { "" } else { " (no answer queued: cancelled)" });
    answer
}

/// An Open panel's scripted answer, or None outside an end-to-end run (the real panel then shows).
pub fn scripted_open(options: &OpenDialog) -> Option<Vec<String>> {
    if !enabled() {
        return None;
    }
    let answer = next_answer("file", "", &options.starting_folder, "", &[]);
    let home = std::env::var("HOME").unwrap_or_default();
    let repo = std::env::var("NOTER_E2E_REPO").ok().filter(|r| !r.is_empty());
    let paths = answer.as_ref().and_then(|a| a.get("paths")).and_then(Value::as_array).cloned().unwrap_or_default();
    let mut out = Vec::new();
    for path in paths.iter().filter_map(Value::as_str) {
        // The test's home, or the repository's own files (a scenario opening the README).
        if let Some(repo) = &repo {
            if path.starts_with(&format!("{repo}/")) && !path.contains("/../") {
                out.push(path.to_string());
                continue;
            }
        }
        match home_path(path, &home) {
            Some(full) => out.push(full.to_string_lossy().into_owned()),
            None => println!("E2E-LOG {path} is outside the test's home folder"),
        }
    }
    Some(out)
}

/// A question's scripted button, or None outside an end-to-end run.
pub fn scripted_message(options: &MessageBox) -> Option<usize> {
    if !enabled() {
        return None;
    }
    let answer = next_answer("message", &options.title, &options.message, &options.detail, &options.buttons);
    Some(answer.and_then(|a| a.get("button").and_then(Value::as_u64)).map(|b| b as usize).unwrap_or(options.cancel_id))
}

/// A path in the test's home folder (`~/x` or relative to it); None when it leads out of it.
pub fn home_path(path: &str, home: &str) -> Option<PathBuf> {
    // Absolute inside the home folder is the same place as `~/…`, wherever `--out` put it.
    let inside = Path::new(path).strip_prefix(home).ok().and_then(Path::to_str);
    let rest = if path == "~" { "" } else { inside.or_else(|| path.strip_prefix("~/")).unwrap_or(path) };
    let mut full = PathBuf::from(home);
    for part in Path::new(rest).components() {
        match part {
            Component::Normal(name) => full.push(name),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(full)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_zoom_is_one_until_the_window_takes_another() {
        assert_eq!(zoom(), 1.0);
        zoom_set(1.1);
        assert_eq!(zoom(), 1.1);
        zoom_set(1.0);
        assert_eq!(zoom(), 1.0);
    }

    #[test]
    fn the_bundle_runs_once_per_document() {
        let script = e2e_guarded("window.x = 1;");
        assert!(script.starts_with("(function(){if(window.__noterE2EStarted)return;window.__noterE2EStarted=true;\n"));
        assert!(script.contains("window.x = 1;"));
    }

    #[test]
    fn acks_name_the_request_its_error_and_value() {
        assert_eq!(ack_script(7, None, None), "window.__e2eAck && window.__e2eAck(7, null)");
        assert_eq!(ack_script(8, Some("no \"key\""), None), "window.__e2eAck && window.__e2eAck(8, \"no \\\"key\\\"\")");
        assert_eq!(ack_script(9, None, Some(&json!({ "a": [1] }))), "window.__e2eAck && window.__e2eAck(9, null, {\"a\":[1]})");
    }

    #[test]
    fn dialog_paths_stay_in_the_test_home() {
        assert_eq!(home_path("~/Noter/a.md", "/h"), Some(PathBuf::from("/h/Noter/a.md")));
        assert_eq!(home_path("Notes/a.md", "/h"), Some(PathBuf::from("/h/Notes/a.md")));
        assert_eq!(home_path("~", "/h"), Some(PathBuf::from("/h")));
        assert_eq!(home_path("/h/Vault", "/h"), Some(PathBuf::from("/h/Vault")));
        assert_eq!(home_path("/h/../x", "/h"), None);
        assert_eq!(home_path("/hx/a", "/h"), None);
        assert_eq!(home_path("../x", "/h"), None);
        assert_eq!(home_path("/etc/passwd", "/h"), None);
        assert_eq!(home_path("~/../x", "/h"), None);
    }
}
