//! Noter on Tauri: one window showing the view pages (built by
//! scripts/build-views.ts), whose requests all go to the Rust back end
//! (`noter_native::rpc::Backend::dispatch`) through the `rpc` command.
//! See docs/TAURI-MIGRATION.md; the Electrobun app stays the shipped one
//! until every request is ported.

mod cli;
mod e2e;
mod host;

use host::{TauriHost, MAIN};
use noter_native::rpc::files::file_args;
use noter_native::rpc::jsfs::resolve;
use noter_native::rpc::{Backend, Config};
use serde_json::value::RawValue;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

struct AppState(Arc<Backend>);

/// Every request of the view (`AppRPC["bun"]["requests"]`): answered off the main thread,
/// since a request may wait on a native panel.
#[tauri::command]
async fn rpc(state: tauri::State<'_, AppState>, method: String, params: Value) -> Result<Box<RawValue>, String> {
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

/// The view's messages (`logToBun`).
#[tauri::command]
fn rpc_message(app: tauri::AppHandle, state: tauri::State<'_, AppState>, name: String, payload: Value) {
    if name == "logToBun" {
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

/// The command line as the back end reads it: Bun's argv is `[bun, script, …args]`.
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
        cli::run(&args[2..]);
    }
    // As bun/index.ts: the system draws the frame on Linux unless NOTER_FRAME=app (or a test run).
    let native_frame = std::env::var("NOTER_FRAME").as_deref() != Ok("app") && std::env::var_os("NOTER_E2E").is_none();
    tauri::Builder::default()
        // A second `noter file.md` hands its files to this window and quits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let paths: Vec<String> = file_args(&backend_argv(argv.into_iter().skip(1)))
                .into_iter()
                .map(|path| resolve(&cwd, &path))
                .filter(|path| std::fs::metadata(path).is_ok_and(|m| m.is_file()))
                .collect();
            if let Some(state) = app.try_state::<AppState>() {
                if !paths.is_empty() {
                    state.0.host.send("openPaths", json!({ "paths": paths }));
                }
                state.0.host.activate();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![rpc, rpc_message])
        .setup(move |app| {
            let host = TauriHost { app: app.handle().clone(), native_frame };
            let config = Config { argv: backend_argv(std::env::args().skip(1)), ..Config::default() };
            app.manage(AppState(Arc::new(Backend::new(config, Box::new(host)))));
            let (width, height, at) = start_frame(app);
            // The page's own `prefers-color-scheme` follows the window's theme: the desktop's, as the Bun
            // process reads it (bun/appearance.ts), not whatever GTK guessed.
            let home = std::env::var("HOME").unwrap_or_default();
            let theme = if noter_native::rpc::appearance::system_scheme(&home) == "dark" { tauri::Theme::Dark } else { tauri::Theme::Light };
            let mut window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("mainview/index.html".into()))
                .title("Noter")
                .inner_size(width, height)
                .min_inner_size(640.0, 420.0)
                .decorations(native_frame)
                .theme(Some(theme));
            if let Some((x, y)) = at {
                window = window.position(x, y);
            }
            // A test run (NOTER_E2E): the scenario bundle goes in after each page load.
            window = window.on_page_load(|window, payload| e2e::on_page_load(&window, payload.event()));
            window.build()?;
            e2e::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            // The "System" theme follows the desktop while the window is open.
            if let tauri::WindowEvent::ThemeChanged(theme) = event {
                if let Some(state) = window.app_handle().try_state::<AppState>() {
                    let scheme = if *theme == tauri::Theme::Dark { "dark" } else { "light" };
                    state.0.host.send("systemScheme", json!({ "scheme": scheme }));
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Noter could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_line_reads_as_bun_reads_it() {
        let argv = backend_argv(["/opt/noter/noter-tauri".to_string(), "a.noter.html".into(), "--x".into()].into_iter().skip(1));
        assert_eq!(file_args(&argv), ["a.noter.html"]);
    }
}
