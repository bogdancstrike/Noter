//! The desktop for the Rust back end, through Tauri: the main window,
//! the native panels (tauri-plugin-dialog, GTK's on Linux), messages to
//! the view (the `noter://message` event), and the few commands the back end
//! runs (`xdg-open`, `gio trash` on Linux; the system's own calls on macOS and Windows).

use noter_native::rpc::host::{Frame, Messenger};
use noter_native::rpc::jsfs;
use noter_native::rpc::{Host, MessageBox, OpenDialog};
use std::sync::Arc;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

/// The event the view's transport listens to (src/mainview/transport.ts `TAURI_MESSAGE_EVENT`).
pub const MESSAGE_EVENT: &str = "noter://message";
pub const MAIN: &str = "main";

pub struct TauriHost {
    pub app: AppHandle,
    pub native_frame: bool,
}

impl TauriHost {
    fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(MAIN)
    }
}

/// "*.md,*.MD" (the Linux form `dialogFilter` gives) as the extensions a panel's filter takes ("md", "MD").
pub fn filter_extensions(globs: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for glob in globs.split(',') {
        let ext = glob.trim().trim_start_matches('*').trim_start_matches('.');
        if !ext.is_empty() && ext != "*" && !out.iter().any(|known| known == ext) {
            out.push(ext.to_string());
        }
    }
    out
}

impl Host for TauriHost {
    fn open_dialog(&self, options: &OpenDialog) -> Vec<String> {
        // A test run answers panels from its script (desktop/src/e2e.rs); a GTK modal would stall it.
        if let Some(paths) = crate::e2e::scripted_open(options) {
            return paths;
        }
        let mut dialog = self.app.dialog().file();
        if !options.starting_folder.is_empty() {
            dialog = dialog.set_directory(jsfs::to_os(&options.starting_folder));
        }
        if let Some(window) = self.window() {
            dialog = dialog.set_parent(&window);
        }
        if let Some(globs) = options.allowed_file_types.as_deref() {
            let extensions = filter_extensions(globs);
            if !extensions.is_empty() {
                let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
                dialog = dialog.add_filter("Noter", &refs).add_filter("All files", &["*"]);
            }
        }
        let paths = if options.can_choose_directory {
            dialog.blocking_pick_folder().into_iter().collect::<Vec<_>>()
        } else if options.allows_multiple_selection {
            dialog.blocking_pick_files().unwrap_or_default()
        } else {
            dialog.blocking_pick_file().into_iter().collect()
        };
        paths.into_iter().filter_map(|path| path.into_path().ok()).map(|path| jsfs::from_os(&path)).collect()
    }

    fn message_box(&self, options: &MessageBox) -> usize {
        if let Some(button) = crate::e2e::scripted_message(options) {
            return button;
        }
        let text = if options.detail.is_empty() { options.message.clone() } else { format!("{}\n\n{}", options.message, options.detail) };
        let mut dialog = self.app.dialog().message(text).title(&options.title);
        if let Some(window) = self.window() {
            dialog = dialog.parent(&window);
        }
        let labels = &options.buttons;
        dialog = match labels.len() {
            0 | 1 => dialog.buttons(MessageDialogButtons::OkCustom(labels.first().cloned().unwrap_or_else(|| "OK".into()))),
            2 => dialog.buttons(MessageDialogButtons::OkCancelCustom(labels[0].clone(), labels[1].clone())),
            _ => dialog.buttons(MessageDialogButtons::YesNoCancelCustom(labels[0].clone(), labels[1].clone(), labels[2].clone())),
        };
        match dialog.blocking_show_with_result() {
            MessageDialogResult::Custom(label) => labels.iter().position(|known| *known == label).unwrap_or(options.cancel_id),
            MessageDialogResult::Yes | MessageDialogResult::Ok => 0,
            MessageDialogResult::No => 1,
            MessageDialogResult::Cancel => options.cancel_id,
        }
    }

    fn set_title(&self, title: &str) {
        if let Some(window) = self.window() {
            let _ = window.set_title(title);
        }
    }

    fn native_frame(&self) -> bool {
        self.native_frame
    }

    fn system_scheme(&self) -> String {
        // From the desktop's own sources (rpc/appearance.rs): the window's own theme does not hear GNOME's setting.
        noter_native::rpc::appearance::system_scheme(&jsfs::home_dir())
    }

    fn send(&self, name: &str, payload: Value) {
        if crate::shell::rpc_log() {
            println!("[message] {name}");
        }
        let _ = self.app.emit(MESSAGE_EVENT, json!({ "name": name, "payload": payload }));
    }

    fn minimize(&self) {
        if let Some(window) = self.window() {
            let _ = window.minimize();
        }
    }
    fn maximize(&self) {
        if let Some(window) = self.window() {
            let _ = window.maximize();
        }
    }
    fn unmaximize(&self) {
        if let Some(window) = self.window() {
            let _ = window.unmaximize();
        }
    }
    fn is_maximized(&self) -> bool {
        self.window().and_then(|window| window.is_maximized().ok()).unwrap_or(false)
    }
    fn close(&self) {
        shell::close(self)
    }
    fn activate(&self) {
        if let Some(window) = self.window() {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }
    fn frame(&self) -> Frame {
        let Some(window) = self.window() else { return Frame::default() };
        let scale = window.scale_factor().unwrap_or(1.0);
        let at = window.outer_position().map(|p| p.to_logical::<f64>(scale)).unwrap_or_default();
        let size = window.inner_size().map(|s| s.to_logical::<f64>(scale)).unwrap_or_default();
        Frame { x: at.x, y: at.y, width: size.width, height: size.height }
    }
    fn set_frame(&self, frame: Frame) {
        if let Some(window) = self.window() {
            let _ = window.set_position(tauri::LogicalPosition::new(frame.x, frame.y));
            let _ = window.set_size(tauri::LogicalSize::new(frame.width, frame.height));
        }
    }
    fn set_page_zoom(&self, zoom: f64) -> bool {
        let took = self.window().is_some_and(|window| window.set_zoom(zoom).is_ok());
        if took {
            crate::e2e::zoom_set(zoom);
        }
        took
    }
    fn open_external(&self, target: &str) -> bool {
        shell::open_external(target)
    }
    fn clipboard_text(&self) -> Option<String> {
        shell::clipboard_text(self)
    }
    fn messenger(&self) -> Messenger {
        shell::messenger(self)
    }
    fn move_to_trash(&self, path: &str) -> Result<(), String> {
        shell::move_to_trash(path)
    }
}

/// Work package 5, the shell: what the window and the desktop do for its handlers.
mod shell {
    use super::*;

    /// The view settled its questions (`windowControl` close): the window goes without asking
    /// again (`destroy`, not `close`, which would come back as a close request), and with it the app.
    pub fn close(host: &TauriHost) {
        if let Some(window) = host.window() {
            let _ = window.destroy();
        }
    }

    #[cfg(target_os = "linux")]
    pub fn open_external(target: &str) -> bool {
        std::process::Command::new("xdg-open").arg(target).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().is_ok()
    }

    /// `open` on macOS, `ShellExecute` on Windows. An address keeps its slashes; a path gets the system's.
    #[cfg(not(target_os = "linux"))]
    pub fn open_external(target: &str) -> bool {
        let target = if jsfs::is_absolute(target) { jsfs::to_os(target) } else { target.to_string() };
        open::that_detached(target).is_ok()
    }

    /// `gio trash`, with its messages.
    #[cfg(target_os = "linux")]
    pub fn move_to_trash(path: &str) -> Result<(), String> {
        noter_native::rpc::wp2::vaultops::gio_trash(path)
    }

    /// The Trash on macOS, the Recycle Bin on Windows.
    #[cfg(not(target_os = "linux"))]
    pub fn move_to_trash(path: &str) -> Result<(), String> {
        #[allow(unused_mut)]
        let mut trash = trash::TrashContext::new();
        #[cfg(target_os = "macos")]
        {
            // Not through Finder, which would first ask to be controlled by Noter.
            use trash::macos::{DeleteMethod, TrashContextExtMacos};
            trash.set_delete_method(DeleteMethod::NsFileManager);
        }
        trash.delete(jsfs::to_os(path)).map_err(|error| format!("Could not move {} to the {}: {error}.", jsfs::basename(path), if cfg!(windows) { "Recycle Bin" } else { "Trash" }))
    }

    /// The clipboard's text: `""` when it holds no text, `None` when it cannot be read.
    #[cfg(not(target_os = "linux"))]
    pub fn clipboard_text(_: &TauriHost) -> Option<String> {
        match arboard::Clipboard::new().ok()?.get_text() {
            Ok(text) => Some(text),
            Err(arboard::Error::ContentNotAvailable) => Some(String::new()),
            Err(_) => None,
        }
    }

    /// The clipboard's text through GTK, on the main thread: `""` when it holds no text, `None`
    /// when it cannot be read in time (the view gives up after 2 s too).
    #[cfg(target_os = "linux")]
    pub fn clipboard_text(host: &TauriHost) -> Option<String> {
        let (tx, rx) = std::sync::mpsc::channel();
        host.app
            .run_on_main_thread(move || {
                let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
                let _ = tx.send(clipboard.wait_for_text().map(|text| text.to_string()).unwrap_or_default());
            })
            .ok()?;
        rx.recv_timeout(std::time::Duration::from_millis(1800)).ok()
    }

    pub fn messenger(host: &TauriHost) -> Messenger {
        let app = host.app.clone();
        Arc::new(move |name: &str, payload: Value| {
            if crate::shell::rpc_log() {
                println!("[message] {name}");
            }
            let _ = app.emit(MESSAGE_EVENT, json!({ "name": name, "payload": payload }));
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs_become_extensions() {
        assert_eq!(filter_extensions("*.noter.html,*.NOTER.HTML,*.md,*.md"), ["noter.html", "NOTER.HTML", "md"]);
        assert!(filter_extensions("*").is_empty());
        assert!(filter_extensions("").is_empty());
    }
}
