//! The RPC back end for the window's tests (Node-API, loaded by
//! `bun test`): the view's unit tests boot the whole view in process
//! against this back end (test/fakes/backend.ts). The host is a
//! [`RecordingHost`]: the test queues the panels' answers and reads back
//! what was asked of the window.

use super::{Backend, Config, RecordingHost};
use napi_derive::napi;
use std::sync::Arc;

#[napi(js_name = "RpcBackend")]
pub struct NodeBackend {
    backend: Backend,
    host: Arc<RecordingHost>,
}

#[napi]
impl NodeBackend {
    /// `config`: `{ home, argv, cwd, userName }` as JSON; `scheme` the desktop's colour scheme; `nativeFrame` the window's.
    #[napi(constructor)]
    pub fn new(config: String, scheme: String, native_frame: bool) -> napi::Result<Self> {
        let config_json = config;
        let config: Config = serde_json::from_str(&config_json).map_err(|e| napi::Error::from_reason(e.to_string()))?;
        let host = Arc::new(RecordingHost::new(&scheme, native_frame));
        let mut backend = Backend::new(config, Box::new(host.clone()));
        // `env`: variables over the process's for the programs a handler runs (a test's own `process.env` changes never reach this side).
        backend.env = serde_json::from_str::<serde_json::Value>(&config_json).ok().and_then(|raw| serde_json::from_value(raw.get("env")?.clone()).ok()).unwrap_or_default();
        Ok(NodeBackend { backend, host })
    }

    /// One request: `{"ok":true,"value":…}` or `{"ok":false,"error":"…","notPorted":…}`.
    #[napi]
    pub fn dispatch(&self, method: String, params: String) -> String {
        self.backend.dispatch_envelope(&method, &params)
    }

    /// The next Open panel's answer (an empty list: cancelled).
    #[napi]
    pub fn queue_open(&self, paths: Vec<String>) {
        self.host.open.lock().unwrap().push_back(paths);
    }

    /// The next question's answer (the button's index).
    #[napi]
    pub fn queue_message(&self, button: u32) {
        self.host.message.lock().unwrap().push_back(button as usize);
    }

    /// Variables over the process's for the programs a handler runs (`{"PATH": …}` as JSON).
    #[napi]
    pub fn set_env(&mut self, env: String) -> napi::Result<()> {
        self.backend.env = serde_json::from_str(&env).map_err(|e| napi::Error::from_reason(e.to_string()))?;
        Ok(())
    }

    /// Forgets the panels' and questions' answers not taken yet.
    #[napi]
    pub fn clear_queues(&self) {
        self.host.open.lock().unwrap().clear();
        self.host.message.lock().unwrap().clear();
    }

    /// What the clipboard holds (`null`: it cannot be read).
    #[napi]
    pub fn set_clipboard(&self, text: Option<String>) {
        *self.host.clipboard.lock().unwrap() = text;
    }

    /// The shell's quit hook: every watcher stopped.
    #[napi]
    pub fn quit(&self) {
        self.backend.shell.quit();
    }

    /// What was asked of the host since the last call, as JSON: `[{ method, args }]`.
    #[napi]
    pub fn take_host_calls(&self) -> String {
        serde_json::to_string(&self.host.take_calls()).unwrap()
    }
}

/// The requests the Rust back end answers.
#[napi]
pub fn rpc_ported() -> Vec<String> {
    super::ported().into_iter().map(String::from).collect()
}

/// The constants the handlers were built with (native/src/rpc/constants.json).
#[napi]
pub fn rpc_constants() -> String {
    super::settings::CONSTANTS_JSON.to_string()
}
