//! Work package 5, the shell: the window's controls and edges, the
//! interface zoom, the unsaved-changes question, the desktop's opener,
//! the clipboard, the explorer's live refresh — the handlers
//! `confirmDiscard`, `reveal`, `openUrl`, `windowControl`,
//! `windowResizeStart`, `windowSetFrame`, `setPageZoom`, `watchVault`
//! and `clipboardText`, through
//! [`Host`](super::Host) like every handler. Also what the app starts
//! next to the handlers: the open-queue and desktop-scheme watchers
//! (rpc/watch.rs), the quit hook that stops them, and the window's
//! place and size kept between runs (`~/Noter/window.json`).

use super::host::Frame;
use super::files::OpenRequests;
use super::watch::{FolderWatch, QueueWatch, SchemeWatch};
use super::{opt_str, Backend, MessageBox, RpcError, RpcResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};

/// shared/windowframe.ts `MIN_WINDOW`: the window never shrinks past this.
pub const MIN_WINDOW: (f64, f64) = (640.0, 420.0);

/// What the shell keeps while the app runs (`Backend::shell`).
#[derive(Default)]
pub struct Shell {
    /// index.ts `maximized`: the last toggle's result, the answer when the desktop cannot say.
    maximized: AtomicBool,
    vault: Mutex<Option<FolderWatch>>,
    queue: Mutex<Option<QueueWatch>>,
    scheme: Mutex<Option<SchemeWatch>>,
    asked: Mutex<Asked>,
}

/// What was asked to be opened before the window's page could be told.
#[derive(Default)]
struct Asked {
    /// The page has asked once (`takeOpenRequests`): it hears `openPaths` from then on.
    listening: bool,
    kept: OpenRequests,
}

impl Shell {
    /// The quit hook (index.ts `process.on("exit", () => vaultWatch.close())`, and the
    /// watchers' children): every watch stopped. Safe to call more than once.
    pub fn quit(&self) {
        if let Some(watch) = self.vault.lock().unwrap().take() {
            watch.close();
        }
        self.queue.lock().unwrap().take();
        if let Some(watch) = self.scheme.lock().unwrap().take() {
            watch.stop();
        }
    }

    /// The folders the explorer's watch holds now.
    pub fn watched_folders(&self) -> Vec<String> {
        self.vault.lock().unwrap().as_ref().map(FolderWatch::folders).unwrap_or_default()
    }
}

/* ---- prompting ---- */

pub fn confirm_discard(b: &Backend, params: &Value) -> RpcResult {
    let action = opt_str(params, "action").unwrap_or("");
    let detail = opt_str(params, "detail").filter(|detail| !detail.is_empty()).unwrap_or("This note has never been saved.");
    let response = b.host.message_box(&MessageBox {
        kind: "question".into(),
        title: "Unsaved changes".into(),
        message: format!("Save this note before {action}?"),
        detail: detail.into(),
        buttons: vec!["Save".into(), "Discard".into(), "Cancel".into()],
        default_id: 0,
        cancel_id: 2,
    });
    let choice = match response {
        0 => "save",
        1 => "discard",
        _ => "cancel",
    };
    Ok(json!({ "choice": choice }))
}

/* ---- the desktop's opener ---- */

/// textops.ts `isWebAddress`: only web and mail addresses go to the system's opener.
pub fn is_web_address(url: &str) -> bool {
    let url = crate::js::trim(url);
    let lower = url.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("http://").or_else(|| lower.strip_prefix("https://")) {
        rest
    } else if let Some(rest) = lower.strip_prefix("mailto:") {
        rest
    } else {
        return false;
    };
    // `[^\s]+`: JavaScript's white space, the same set `trim` takes off.
    !rest.is_empty() && !rest.chars().any(|c| crate::js::trim(&c.to_string()).is_empty())
}

pub fn reveal(b: &Backend, params: &Value) -> RpcResult {
    let path = opt_str(params, "path").unwrap_or("");
    Ok(json!({ "ok": b.host.open_external(path) }))
}

pub fn open_url(b: &Backend, params: &Value) -> RpcResult {
    let url = opt_str(params, "url").unwrap_or("");
    Ok(json!({ "ok": is_web_address(url) && b.host.open_external(url) }))
}

/* ---- the window ---- */

pub fn window_control(b: &Backend, params: &Value) -> RpcResult {
    match opt_str(params, "action") {
        Some("minimize") => b.host.minimize(),
        Some("toggleMaximize") => {
            let now = !b.host.is_maximized();
            b.shell.maximized.store(now, Ordering::SeqCst);
            if now {
                b.host.maximize()
            } else {
                b.host.unmaximize()
            }
        }
        // As index.ts: anything else closes, and the window is the app.
        _ => b.host.close(),
    }
    Ok(json!({ "maximized": b.shell.maximized.load(Ordering::SeqCst) }))
}

pub fn window_resize_start(b: &Backend, _: &Value) -> RpcResult {
    let frame = b.host.frame();
    Ok(json!({ "x": frame.x, "y": frame.y, "width": frame.width, "height": frame.height, "maximized": b.host.is_maximized() }))
}

fn number(params: &Value, key: &str) -> Result<f64, RpcError> {
    params.get(key).and_then(Value::as_f64).ok_or_else(|| RpcError::BadParams(format!("`{key}` must be a number")))
}

pub fn window_set_frame(b: &Backend, params: &Value) -> RpcResult {
    if b.host.is_maximized() {
        return Ok(json!({ "ok": false }));
    }
    let round = super::jsfs::js_round;
    let frame = Frame {
        x: round(number(params, "x")?),
        y: round(number(params, "y")?),
        width: MIN_WINDOW.0.max(round(number(params, "width")?)),
        height: MIN_WINDOW.1.max(round(number(params, "height")?)),
    };
    b.host.set_frame(frame);
    Ok(json!({ "ok": true }))
}

pub fn set_page_zoom(b: &Backend, params: &Value) -> RpcResult {
    let zoom = number(params, "zoom")?;
    Ok(json!({ "ok": b.host.set_page_zoom(zoom.clamp(0.7, 1.6)) }))
}

/* ---- the clipboard ---- */

pub fn clipboard_text(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "text": b.host.clipboard_text() }))
}

/* ---- the explorer's live refresh ---- */

pub fn watch_vault(b: &Backend, params: &Value) -> RpcResult {
    let folders: Vec<String> = params.get("folders").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
    let root = b.prefs.lock().unwrap().settings.vault_folder.clone();
    let mut slot = b.shell.vault.lock().unwrap();
    if slot.is_none() {
        if folders.is_empty() {
            return Ok(json!({ "watching": 0 }));
        }
        let messenger = b.host.messenger();
        *slot = Some(FolderWatch::new(b.root_dir(), move || messenger("vaultChanged", json!({}))));
    }
    let watching = slot.as_ref().map_or(0, |watch| watch.set(&b.config.cwd, &folders, Some(&root)));
    Ok(json!({ "watching": watching }))
}

/* ---- what runs next to the handlers ---- */

/// Opens files or a folder in the window that is there and brings it forward. Before its page
/// listens they are kept for the page's first question, `takeOpenRequests`.
pub fn open_in_window(b: &Backend, asked: OpenRequests) {
    if asked.is_empty() {
        return;
    }
    let now = {
        let mut waiting = b.shell.asked.lock().unwrap();
        if waiting.listening {
            Some(asked)
        } else {
            waiting.kept.add(asked);
            None
        }
    };
    if let Some(asked) = now {
        b.host.messenger()("openPaths", asked.to_json());
    }
    b.host.activate();
}

/// The page's first question: what was kept for it. It hears of the rest itself.
pub fn kept_open_requests(b: &Backend) -> OpenRequests {
    let mut waiting = b.shell.asked.lock().unwrap();
    waiting.listening = true;
    std::mem::take(&mut waiting.kept)
}

/// Files left in `~/Noter/open.queue` while the app runs open in its window (and bring it
/// forward): openqueue.ts `watchOpenRequests`, started by the app once its window is made.
pub fn start_open_queue_watch(b: &Arc<Backend>) {
    let weak: Weak<Backend> = Arc::downgrade(b);
    let watch = QueueWatch::start(&b.root_dir(), move || {
        let Some(b) = weak.upgrade() else { return };
        open_in_window(&b, super::files::take_open_requests_from(&b, false));
    });
    *b.shell.queue.lock().unwrap() = Some(watch);
}

/// The desktop's light/dark setting followed while the app runs: `on_change` gets the new one
/// (the app sends `systemScheme` and sets its window's theme). On macOS and Windows the window
/// itself hears of it (desktop/src/shell.rs `ThemeChanged`), so nothing is watched.
#[cfg(any(target_os = "macos", windows))]
pub fn start_scheme_watch(_: &Backend, _: impl Fn(String) + Send + Sync + 'static) {}

/// The desktop's light/dark setting followed while the app runs: `on_change` gets the new one
/// (the app sends `systemScheme` and sets its window's theme).
#[cfg(not(any(target_os = "macos", windows)))]
pub fn start_scheme_watch(b: &Backend, on_change: impl Fn(String) + Send + Sync + 'static) {
    let home = b.config.home.clone();
    let watch = SchemeWatch::start(move || super::appearance::system_scheme(&home), on_change);
    *b.shell.scheme.lock().unwrap() = Some(watch);
}

/* ---- the window's place and size between runs ---- */

/// `~/Noter/window.json`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub maximized: bool,
}

pub fn window_state_path(b: &Backend) -> String {
    super::jsfs::join(&b.root_dir(), "window.json")
}

pub fn read_window_state(path: &str) -> Option<WindowState> {
    let state: WindowState = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    [state.x, state.y, state.width, state.height].iter().all(|n| n.is_finite()).then_some(state)
}

/// Written next to the preferences; never fatal.
pub fn write_window_state(path: &str, state: &WindowState) {
    let Ok(text) = serde_json::to_string_pretty(state) else { return };
    let _ = super::filewrite::save_cache(path, text.as_bytes());
}

/// Where a saved window goes back: on the screen (`areas`, the monitors' work areas) that holds
/// most of its title bar, no bigger than that screen and no smaller than [`MIN_WINDOW`]. None
/// (the app centres it) when no screen shows enough of it to grab, or none is known.
pub fn restored_frame(saved: &WindowState, areas: &[Frame]) -> Option<Frame> {
    const GRAB: f64 = 48.0; // the title bar's height that must show
    let wide = saved.width.max(MIN_WINDOW.0);
    let bar = |area: &Frame| {
        let w = (saved.x + wide).min(area.x + area.width) - saved.x.max(area.x);
        let h = (saved.y + GRAB).min(area.y + area.height) - saved.y.max(area.y);
        if w > 0.0 && h > 0.0 {
            w * h
        } else {
            0.0
        }
    };
    let area = areas.iter().filter(|area| area.width > 0.0 && area.height > 0.0).max_by(|a, b| bar(a).total_cmp(&bar(b)))?;
    if bar(area) < 100.0 * GRAB.min(area.height) / 2.0 {
        return None;
    }
    let width = saved.width.min(area.width).max(MIN_WINDOW.0);
    let height = saved.height.min(area.height).max(MIN_WINDOW.1);
    let x = saved.x.min(area.x + area.width - width).max(area.x);
    let y = saved.y.min(area.y + area.height - height).max(area.y);
    Some(Frame { x: x.round(), y: y.round(), width: width.round(), height: height.round() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_and_mail_addresses() {
        for url in ["https://example.com", "HTTP://x", "  https://a.b/c?d=e  ", "mailto:ada@example.com"] {
            assert!(is_web_address(url), "{url}");
        }
        for url in ["", "https://", "file:///etc/passwd", "/home/x", "javascript:alert(1)", "https://a b", "ftp://x", "mailto:", "https://a\u{a0}b"] {
            assert!(!is_web_address(url), "{url}");
        }
    }

    #[test]
    fn a_saved_window_comes_back_where_it_can_be_grabbed() {
        let screen = [Frame { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 }];
        let saved = WindowState { x: 100.0, y: 50.0, width: 1200.0, height: 800.0, maximized: false };
        assert_eq!(restored_frame(&saved, &screen), Some(Frame { x: 100.0, y: 50.0, width: 1200.0, height: 800.0 }));
        // Bigger than the screen: made to fit; hanging over an edge: pulled in.
        let big = WindowState { x: 1500.0, y: 900.0, width: 3000.0, height: 2000.0, maximized: false };
        assert_eq!(restored_frame(&big, &screen), Some(Frame { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 }));
        let over = WindowState { x: 1700.0, y: 600.0, width: 800.0, height: 600.0, maximized: false };
        assert_eq!(restored_frame(&over, &screen), Some(Frame { x: 1120.0, y: 480.0, width: 800.0, height: 600.0 }));
        // On a screen that is gone: centred again.
        let gone = WindowState { x: 2500.0, y: 100.0, width: 800.0, height: 600.0, maximized: false };
        assert_eq!(restored_frame(&gone, &screen), None);
        // On the second screen.
        let two = [screen[0], Frame { x: 1920.0, y: 0.0, width: 1280.0, height: 1024.0 }];
        assert_eq!(restored_frame(&gone, &two), Some(Frame { x: 2400.0, y: 100.0, width: 800.0, height: 600.0 }));
        // Tiny: the minimum. No screen known: centred.
        let tiny = WindowState { x: 10.0, y: 10.0, width: 20.0, height: 20.0, maximized: false };
        assert_eq!(restored_frame(&tiny, &screen).map(|f| (f.width, f.height)), Some(MIN_WINDOW));
        assert_eq!(restored_frame(&saved, &[]), None);
    }

    #[test]
    fn the_window_state_file_round_trips_and_bad_ones_are_ignored() {
        let dir = std::env::temp_dir().join(format!("noter-winstate-{}", std::process::id()));
        let path = dir.join("Noter/window.json").to_string_lossy().into_owned();
        let state = WindowState { x: 1.0, y: 2.0, width: 900.0, height: 700.0, maximized: true };
        write_window_state(&path, &state);
        assert_eq!(read_window_state(&path), Some(state));
        std::fs::write(&path, "{ not json").unwrap();
        assert_eq!(read_window_state(&path), None);
        std::fs::write(&path, r#"{"x":1,"y":2,"width":900}"#).unwrap();
        assert_eq!(read_window_state(&path), None);
        assert_eq!(read_window_state("/no/such/window.json"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
