//! Noter, the app: one Tauri window showing the view pages (built by
//! scripts/build-views.ts), whose requests all go to the Rust back end
//! (`noter_native::rpc::Backend::dispatch`) through the `rpc` command.
//! This is the app the installers ship: packaging/linux/build-deb.sh on Linux,
//! `tauri build` (scripts/bundle.ts) on macOS and Windows; what differs there is platform.rs.

// A windowed program on Windows: no console opens beside it (`--cli` writes to the one it was called from).
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod cli;
mod devscript;
mod e2e;
mod host;
mod platform;
mod shell;

use host::{TauriHost, MAIN};
use noter_native::rpc::files::{named_args, OpenRequests};
use noter_native::rpc::{Backend, Config};
use serde_json::value::RawValue;
use serde_json::Value;
use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

struct AppState(Arc<Backend>);

/// Every request of the view (`AppRPC["backend"]["requests"]`): answered off the main thread,
/// since a request may wait on a native panel.
#[tauri::command]
async fn rpc(state: tauri::State<'_, AppState>, shell: tauri::State<'_, shell::ShellState>, method: String, params: Value) -> Result<Box<RawValue>, String> {
    shell.heard();
    if shell::rpc_log() {
        println!("[rpc] {method}");
    }
    let backend = state.0.clone();
    let params = params.to_string();
    let answer = tauri::async_runtime::spawn_blocking(move || backend.dispatch(&method, &params)).await.map_err(|e| e.to_string())?;
    let text = answer.map_err(|e| {
        // Said once per request, so a test run can tell which scenario met which unported request (scripts/e2e.ts).
        if matches!(e, noter_native::rpc::RpcError::NotPorted(_)) {
            eprintln!("[rpc] {e}");
        }
        e.to_string()
    })?;
    RawValue::from_string(text).map_err(|e| e.to_string())
}

/// The view's messages (`log`).
#[tauri::command]
fn rpc_message(app: tauri::AppHandle, state: tauri::State<'_, AppState>, name: String, payload: Value) {
    if name == "log" {
        // An end-to-end request (desktop/src/e2e.rs), not a view log.
        if payload.get("msg").and_then(Value::as_str).is_some_and(|msg| e2e::handle_message(&app, msg)) {
            return;
        }
        if let Some(msg) = payload.get("msg").and_then(Value::as_str) {
            if std::env::var("NOTER_TIMING").as_deref() == Ok("1") || !msg.starts_with("STARTUP ") {
                println!("[view] {msg}");
            }
        }
    }
    state.0.message(&name, &payload);
}

/// The command line as the back end reads it: `[program, script, …args]`, as the handlers were written for.
fn backend_argv(args: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut argv = vec!["noter".to_string(), "app".to_string()];
    argv.extend(args);
    argv
}

/// Most of the main screen (80%, at most 1600×1000), centred; 1600×1000 without a screen to measure.
fn start_frame(app: &tauri::App) -> (f64, f64, Option<(f64, f64)>) {
    let monitor = app.primary_monitor().ok().flatten();
    let Some(monitor) = monitor else { return (1600.0, 1000.0, None) };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (aw, ah) = (area.size.width as f64 / scale, area.size.height as f64 / scale);
    let (ax, ay) = (area.position.x as f64 / scale, area.position.y as f64 / scale);
    if aw <= 0.0 || ah <= 0.0 {
        return (1600.0, 1000.0, None);
    }
    let width = aw.min(1100f64.max(1600f64.min((aw * 0.8).round())));
    let height = ah.min(760f64.max(1000f64.min((ah * 0.85).round())));
    (width, height, Some((ax + ((aw - width) / 2.0).round().max(0.0), ay + ((ah - height) / 2.0).round().max(0.0))))
}

fn main() {
    // `noter-tauri --cli generate plugin …`: the command-line tools, no window (the `noter` wrapper's subcommands).
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--cli") {
        platform::attach_console();
        cli::run(&args[2..]);
    }
    // The system draws the frame on Linux unless NOTER_FRAME=app (or a test run).
    let native_frame = std::env::var("NOTER_FRAME").as_deref() != Ok("app") && std::env::var_os("NOTER_E2E").is_none();
    platform::find_programs();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = platform::with_menu(builder);
    builder
        // A second `noter file.md` (or `noter folder`) hands what it names to this window and quits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let asked = OpenRequests::sorted(&cwd, named_args(&cwd, &backend_argv(argv.into_iter().skip(1))));
            match app.try_state::<AppState>() {
                Some(state) if asked.is_empty() => state.0.host.activate(),
                Some(state) => noter_native::rpc::shell::open_in_window(&state.0, asked),
                // This one is still starting: it reads the queue when its page does.
                None => platform::queue_files(asked.paths.into_iter().chain(asked.folder)),
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![rpc, rpc_message])
        .setup(move |app| {
            let host = TauriHost { app: app.handle().clone(), native_frame };
            let (cwd, args) = platform::working_folder(std::env::args().skip(1).collect());
            let config = Config { argv: backend_argv(args), cwd, ..Config::default() };
            let backend = Arc::new(Backend::new(config, Box::new(host)));
            // The library is indexed in the background a moment after start.
            noter_native::rpc::library::warm_up(&backend);
            app.manage(AppState(backend.clone()));
            app.manage(shell::ShellState::new(&backend));
            // Where the window was last time, if a screen still shows it; else most of the main screen, centred.
            let (restored, maximized) = shell::restored(app, &backend);
            let (width, height, at) = restored.unwrap_or_else(|| start_frame(app));
            // The page's own `prefers-color-scheme` follows the window's theme: the desktop's, as the back
            // end reads it (rpc/appearance.rs), not whatever GTK guessed.
            let theme = app.state::<shell::ShellState>().theme();
            let mut window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("mainview/index.html".into()))
                .title("Noter")
                .inner_size(width, height)
                .min_inner_size(640.0, 420.0)
                .decorations(native_frame)
                .theme(theme);
            // The page takes drops itself (files, and its own dragged rows); Tauri's handler would keep them
            // from it, on Windows even those that start in the page.
            if cfg!(not(target_os = "linux")) {
                window = window.disable_drag_drop_handler();
            }
            if let Some((x, y)) = at {
                window = window.position(x, y);
            }
            if let Some(script) = devscript::script() {
                window = window.initialization_script(&script);
            }
            // A test run (NOTER_E2E): the scenario bundle goes in after each page load.
            window = window.on_page_load(|window, payload| e2e::on_page_load(&window, payload.event()));
            let window = window.build()?;
            if maximized {
                let _ = window.maximize();
            }
            // The open queue and the desktop's light/dark setting, watched while the app runs.
            shell::start_watchers(app.handle(), &backend);
            e2e::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| shell::window_event(window, event))
        .build(tauri::generate_context!())
        .expect("Noter could not start")
        .run(|app, event| {
            // Finder's double-click and "Open With": macOS sends the files as an event, not as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                platform::queue_files(urls.iter().filter_map(|url| url.to_file_path().ok()).map(|file| file.to_string_lossy().into_owned()));
            }
            // The quit hook: every program a request waits for ended, the watchers stopped.
            if let tauri::RunEvent::Exit = event {
                noter_native::rpc::end_programs();
                if let Some(state) = app.try_state::<AppState>() {
                    state.0.shell.quit();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_line_reads_as_bun_reads_it() {
        let argv = backend_argv(["/opt/noter/noter-tauri".to_string(), "a.noter.html".into(), "--x".into()].into_iter().skip(1));
        assert_eq!(named_args("/", &argv), ["a.noter.html"]);
    }
}
