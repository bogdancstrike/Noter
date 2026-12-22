//! Work package 5 on the window's side: the close button asks the view
//! first (unsaved notes), the window's place and size are kept between
//! runs, the desktop's light/dark setting is followed, and the open-queue
//! watcher runs (the watchers themselves are noter_native::rpc::watch,
//! tested there; the handlers are rpc::shell).

use crate::host::MAIN;
use crate::AppState;
use noter_native::rpc::shell::{read_window_state, restored_frame, start_open_queue_watch, start_scheme_watch, window_state_path, write_window_state, WindowState};
use noter_native::rpc::Backend;
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, Theme, Window, WindowEvent};

/// How long the view has to take up a close request before the window goes anyway (a page that
/// does not answer must not keep the window open). Its first request comes within milliseconds.
const CLOSE_GRACE: Duration = Duration::from_secs(3);

/// NOTER_RPC_LOG=1: every request and message to the view printed (scripts/tauri-shell-check.sh reads them).
pub fn rpc_log() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("NOTER_RPC_LOG").as_deref() == Ok("1"))
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub struct ShellState {
    /// When the view last sent a request.
    last_heard: AtomicU64,
    /// The window's normal frame and whether it is maximised, as last seen; written when it goes.
    frame: Mutex<Option<WindowState>>,
    state_path: String,
    /// The scheme the view and the window were last given.
    scheme: Mutex<String>,
}

impl ShellState {
    pub fn new(backend: &Backend) -> ShellState {
        ShellState { last_heard: AtomicU64::new(0), frame: Mutex::new(None), state_path: window_state_path(backend), scheme: Mutex::new(backend.host.system_scheme()) }
    }

    /// The view sent a request (the `rpc` command).
    pub fn heard(&self) {
        self.last_heard.store(now_ms(), Ordering::SeqCst);
    }

    /// The desktop's scheme at start, for the window's theme; None where the window follows the system by itself.
    pub fn theme(&self) -> Option<Theme> {
        if cfg!(not(target_os = "linux")) {
            return None;
        }
        Some(if *self.scheme.lock().unwrap() == "dark" {
            Theme::Dark
        } else {
            Theme::Light
        })
    }

    /// A new scheme from the desktop: the window's theme (so the page's `prefers-color-scheme`
    /// follows) and the view's "System" theme (`systemScheme`), once per change.
    fn scheme_changed(&self, app: &AppHandle, scheme: &str) {
        {
            let mut last = self.scheme.lock().unwrap();
            if *last == scheme {
                return;
            }
            *last = scheme.to_string();
        }
        // Elsewhere the window follows the system by itself; a theme set here would stop it hearing the next change.
        if cfg!(target_os = "linux") {
            app.set_theme(Some(if scheme == "dark" { Theme::Dark } else { Theme::Light }));
        }
        if let Some(state) = app.try_state::<AppState>() {
            state.0.host.send("systemScheme", json!({ "scheme": scheme }));
        }
    }

    fn track(&self, window: &Window) {
        let maximized = window.is_maximized().unwrap_or(false);
        if window.is_minimized().unwrap_or(false) {
            return;
        }
        let mut frame = self.frame.lock().unwrap();
        if maximized {
            if let Some(saved) = frame.as_mut() {
                saved.maximized = true;
            }
            return;
        }
        let scale = window.scale_factor().unwrap_or(1.0);
        let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) else { return };
        let (at, size) = (at.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
        *frame = Some(WindowState { x: at.x, y: at.y, width: size.width, height: size.height, maximized: false });
    }
}

/// The saved frame where a screen still shows it (width, height, place) and whether it was maximised.
pub fn restored(app: &tauri::App, backend: &Backend) -> (Option<(f64, f64, Option<(f64, f64)>)>, bool) {
    let Some(saved) = read_window_state(&window_state_path(backend)) else { return (None, false) };
    let areas: Vec<noter_native::rpc::host::Frame> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            noter_native::rpc::host::Frame { x: area.position.x as f64 / scale, y: area.position.y as f64 / scale, width: area.size.width as f64 / scale, height: area.size.height as f64 / scale }
        })
        .collect();
    let Some(frame) = restored_frame(&saved, &areas) else { return (None, false) };
    if let Some(state) = app.try_state::<ShellState>() {
        *state.frame.lock().unwrap() = Some(WindowState { x: frame.x, y: frame.y, width: frame.width, height: frame.height, maximized: saved.maximized });
    }
    (Some((frame.width, frame.height, Some((frame.x, frame.y)))), saved.maximized)
}

/// The watchers that run next to the handlers: files left in the open queue, the desktop's scheme.
pub fn start_watchers(app: &AppHandle, backend: &Arc<Backend>) {
    start_open_queue_watch(backend);
    let app = app.clone();
    start_scheme_watch(backend, move |scheme| {
        if let Some(shell) = app.try_state::<ShellState>() {
            shell.scheme_changed(&app, &scheme);
        }
    });
}

pub fn window_event(window: &Window, event: &WindowEvent) {
    let app = window.app_handle();
    let Some(shell) = app.try_state::<ShellState>() else { return };
    match event {
        // The desktop's close button or shortcut: the view asks about unsaved notes, writes its
        // session and then closes through `windowControl` (rpc::shell, host.rs `close`).
        WindowEvent::CloseRequested { api, .. } if window.label() == MAIN => {
            api.prevent_close();
            let asked = now_ms();
            if let Some(state) = app.try_state::<AppState>() {
                state.0.host.send("command", json!({ "name": "close" }));
            }
            let (app, label) = (app.clone(), window.label().to_string());
            std::thread::spawn(move || {
                std::thread::sleep(CLOSE_GRACE);
                let Some(shell) = app.try_state::<ShellState>() else { return };
                if shell.last_heard.load(Ordering::SeqCst) < asked {
                    eprintln!("Noter: the page did not answer the close request; closing.");
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = window.destroy();
                    }
                }
            });
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => shell.track(window),
        // GTK's own theme switched (an X settings daemon), or macOS's or Windows' mode: the desktop's setting.
        WindowEvent::ThemeChanged(theme) => shell.scheme_changed(app, if *theme == Theme::Dark { "dark" } else { "light" }),
        WindowEvent::Destroyed if window.label() == MAIN => {
            if let Some(frame) = *shell.frame.lock().unwrap() {
                write_window_state(&shell.state_path, &frame);
            }
        }
        _ => {}
    }
}
