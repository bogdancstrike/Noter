//! What the operating system does for the handlers: the native panels,
//! the window, the desktop. The Tauri app implements [`Host`] with its
//! window and dialogs (desktop/src/host.rs); the tests use
//! [`RecordingHost`], which answers panels from queues and records
//! every call, as test/fakes/electrobun-bun.ts does for the Bun handlers.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// Sends a message to the view from any thread, for as long as the app runs: what the
/// watchers (rpc/watch.rs) hold, since they outlive the request that started them.
pub type Messenger = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// An Open panel (Electrobun's `Utils.openFileDialog` options).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenDialog {
    pub starting_folder: String,
    /// On Linux: GTK globs, comma-separated ("*.md,*.MD"); "" or "*" for any file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_file_types: Option<String>,
    pub can_choose_files: bool,
    pub can_choose_directory: bool,
    pub allows_multiple_selection: bool,
}

/// A question with buttons (Electrobun's `Utils.showMessageBox`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageBox {
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub message: String,
    pub detail: String,
    pub buttons: Vec<String>,
    pub default_id: usize,
    pub cancel_id: usize,
}

/// A window's place and size.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The desktop, as the handlers see it. Every method may be called from any thread.
pub trait Host: Send + Sync {
    /// The paths chosen; empty when cancelled.
    fn open_dialog(&self, options: &OpenDialog) -> Vec<String>;
    /// The index of the button pressed.
    fn message_box(&self, options: &MessageBox) -> usize;
    fn set_title(&self, title: &str);
    /// Whether the system draws the window's frame (the view then shows no window buttons).
    fn native_frame(&self) -> bool;
    /// "light" or "dark": the desktop's preference.
    fn system_scheme(&self) -> String;
    /// A message to the view (`AppRPC["webview"]["messages"]`).
    fn send(&self, name: &str, payload: Value);
    fn minimize(&self) {}
    fn maximize(&self) {}
    fn unmaximize(&self) {}
    fn is_maximized(&self) -> bool {
        false
    }
    fn close(&self) {}
    fn activate(&self) {}
    fn frame(&self) -> Frame {
        Frame::default()
    }
    fn set_frame(&self, _frame: Frame) {}
    /// Whether the zoom took.
    fn set_page_zoom(&self, _zoom: f64) -> bool {
        false
    }
    /// Opens a file, folder or web address with the desktop's app (`xdg-open`).
    fn open_external(&self, _target: &str) -> bool {
        false
    }
    fn move_to_trash(&self, _path: &str) -> Result<(), String> {
        Err("no Trash here".into())
    }

    /* ---- work package 5, the shell ---- */

    /// The system clipboard's text: `Some("")` when it holds none, `None` when it cannot be read.
    fn clipboard_text(&self) -> Option<String> {
        None
    }
    /// A [`Messenger`] for this host's view; one that drops every message when there is no view.
    fn messenger(&self) -> Messenger {
        Arc::new(|_, _| {})
    }
}

/// One thing a handler asked of the host.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HostCall {
    pub method: String,
    pub args: Value,
}

/// The host of the tests: panels answered from queues, every call recorded.
#[derive(Default)]
pub struct RecordingHost {
    /// Answers for the next Open panels (none queued: cancelled).
    pub open: Mutex<VecDeque<Vec<String>>>,
    /// Answers for the next questions (none queued: the first button).
    pub message: Mutex<VecDeque<usize>>,
    pub calls: Arc<Mutex<Vec<HostCall>>>,
    pub scheme: String,
    pub frame_native: bool,
    pub maximized: Mutex<bool>,
    /// The window's frame (the Electrobun fake's: 10, 20, 1200 × 800).
    pub window: Mutex<Frame>,
    /// The clipboard's text; `None`: it cannot be read.
    pub clipboard: Mutex<Option<String>>,
}

impl RecordingHost {
    pub fn new(scheme: &str, frame_native: bool) -> RecordingHost {
        RecordingHost {
            scheme: scheme.into(),
            frame_native,
            window: Mutex::new(Frame { x: 10.0, y: 20.0, width: 1200.0, height: 800.0 }),
            clipboard: Mutex::new(Some(String::new())),
            ..Default::default()
        }
    }
    fn record(&self, method: &str, args: Value) {
        self.calls.lock().unwrap().push(HostCall { method: method.into(), args });
    }
    /// The calls so far, as JSON, and forgets them.
    pub fn take_calls(&self) -> Vec<HostCall> {
        std::mem::take(&mut *self.calls.lock().unwrap())
    }
}

impl Host for RecordingHost {
    fn open_dialog(&self, options: &OpenDialog) -> Vec<String> {
        self.record("openFileDialog", serde_json::to_value(options).unwrap());
        // Electrobun answers a cancelled panel with [""]; the handlers drop the blanks.
        self.open.lock().unwrap().pop_front().unwrap_or_default()
    }
    fn message_box(&self, options: &MessageBox) -> usize {
        self.record("showMessageBox", serde_json::to_value(options).unwrap());
        self.message.lock().unwrap().pop_front().unwrap_or(0)
    }
    fn set_title(&self, title: &str) {
        self.record("setTitle", Value::from(title));
    }
    fn native_frame(&self) -> bool {
        self.frame_native
    }
    fn system_scheme(&self) -> String {
        self.scheme.clone()
    }
    fn send(&self, name: &str, payload: Value) {
        self.record("send", serde_json::json!({ "name": name, "payload": payload }));
    }
    fn minimize(&self) {
        self.record("minimize", Value::Null);
    }
    fn maximize(&self) {
        *self.maximized.lock().unwrap() = true;
        self.record("maximize", Value::Null);
    }
    fn unmaximize(&self) {
        *self.maximized.lock().unwrap() = false;
        self.record("unmaximize", Value::Null);
    }
    fn is_maximized(&self) -> bool {
        *self.maximized.lock().unwrap()
    }
    fn close(&self) {
        self.record("close", Value::Null);
    }
    fn activate(&self) {
        self.record("activate", Value::Null);
    }
    fn open_external(&self, target: &str) -> bool {
        self.record("openExternal", Value::from(target));
        true
    }
    fn move_to_trash(&self, path: &str) -> Result<(), String> {
        self.record("moveToTrash", Value::from(path));
        Ok(())
    }
    fn frame(&self) -> Frame {
        *self.window.lock().unwrap()
    }
    fn set_frame(&self, frame: Frame) {
        *self.window.lock().unwrap() = frame;
        self.record("setFrame", serde_json::json!([frame.x, frame.y, frame.width, frame.height]));
    }
    fn set_page_zoom(&self, zoom: f64) -> bool {
        self.record("setPageZoom", Value::from(zoom));
        true
    }
    fn clipboard_text(&self) -> Option<String> {
        self.clipboard.lock().unwrap().clone()
    }
    /// Messages sent from other threads (the watchers) are recorded as `send` calls too.
    fn messenger(&self) -> Messenger {
        let calls = self.calls.clone();
        Arc::new(move |name, payload| calls.lock().unwrap().push(HostCall { method: "send".into(), args: serde_json::json!({ "name": name, "payload": payload }) }))
    }
}

/// A shared host is a host (the tests keep a handle to queue answers and read the calls).
impl<T: Host + ?Sized> Host for Arc<T> {
    fn open_dialog(&self, options: &OpenDialog) -> Vec<String> {
        (**self).open_dialog(options)
    }
    fn message_box(&self, options: &MessageBox) -> usize {
        (**self).message_box(options)
    }
    fn set_title(&self, title: &str) {
        (**self).set_title(title)
    }
    fn native_frame(&self) -> bool {
        (**self).native_frame()
    }
    fn system_scheme(&self) -> String {
        (**self).system_scheme()
    }
    fn send(&self, name: &str, payload: Value) {
        (**self).send(name, payload)
    }
    fn minimize(&self) {
        (**self).minimize()
    }
    fn maximize(&self) {
        (**self).maximize()
    }
    fn unmaximize(&self) {
        (**self).unmaximize()
    }
    fn is_maximized(&self) -> bool {
        (**self).is_maximized()
    }
    fn close(&self) {
        (**self).close()
    }
    fn activate(&self) {
        (**self).activate()
    }
    fn frame(&self) -> Frame {
        (**self).frame()
    }
    fn set_frame(&self, frame: Frame) {
        (**self).set_frame(frame)
    }
    fn set_page_zoom(&self, zoom: f64) -> bool {
        (**self).set_page_zoom(zoom)
    }
    fn open_external(&self, target: &str) -> bool {
        (**self).open_external(target)
    }
    fn move_to_trash(&self, path: &str) -> Result<(), String> {
        (**self).move_to_trash(path)
    }
    fn clipboard_text(&self) -> Option<String> {
        (**self).clipboard_text()
    }
    fn messenger(&self) -> Messenger {
        (**self).messenger()
    }
}
