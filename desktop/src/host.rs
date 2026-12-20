//! The desktop for the Rust back end, through Tauri: the main window,
//! the native panels (tauri-plugin-dialog, GTK's on Linux), messages to
//! the view (the `noter://message` event), and the few commands the Bun
//! process ran (`xdg-open`, `gio trash`).

use noter_native::rpc::host::Frame;
use noter_native::rpc::{Host, MessageBox, OpenDialog};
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
            dialog = dialog.set_directory(&options.starting_folder);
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
        paths.into_iter().filter_map(|path| path.into_path().ok()).map(|path| path.to_string_lossy().into_owned()).collect()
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
        // As the Bun process asks it (bun/appearance.ts): the window's own theme does not hear GNOME's setting.
        let home = std::env::var("HOME").unwrap_or_default();
        noter_native::rpc::appearance::system_scheme(&home)
    }

    fn send(&self, name: &str, payload: Value) {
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
        if let Some(window) = self.window() {
            let _ = window.close();
        }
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
        self.window().is_some_and(|window| window.set_zoom(zoom).is_ok())
    }
    fn open_external(&self, target: &str) -> bool {
        std::process::Command::new("xdg-open").arg(target).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().is_ok()
    }
    fn move_to_trash(&self, path: &str) -> Result<(), String> {
        let out = std::process::Command::new("gio").args(["trash", "--", path]).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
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
