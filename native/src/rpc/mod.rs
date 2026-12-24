//! The back end's RPC handlers in Rust: one entry point,
//! [`Backend::dispatch`], answering the requests the view sends
//! (`AppRPC["backend"]["requests"]`, src/shared/types.ts), on the files
//! the former TypeScript back end read and wrote, the same way.
//!
//! - The Tauri app (desktop/) exposes `dispatch` as its single `rpc`
//!   command; messages to the view go out through [`Host::send`].
//! - With the `node` feature, the Node-API module exposes the same
//!   `dispatch` (`node.rs`): the window's unit tests run the view against
//!   it under `bun test`.
//! - tests/rpc_replay holds every request to its stated answer, host calls
//!   and files (tests/cases, and sessions recorded from the TypeScript
//!   handlers).
//!
//! Everything the operating system does for a handler (dialogs, the
//! window, opening a URL, the Trash, the desktop's colour scheme) goes
//! through [`Host`], so a test answers it from queues and records it.
//!
//! A request not ported yet answers [`RpcError::NotPorted`]; see
//! docs/TAURI-MIGRATION.md for the work packages that port the rest.

pub mod appearance;
mod child;
pub use child::end_all as end_programs;
pub mod collate;
pub mod files;
pub mod filewrite;
pub mod host;
pub mod jsfs;
pub mod library;
pub mod settings;
pub mod shell;
pub mod taken;
pub mod vault;
pub mod wp3;
pub mod filetypes;
pub mod watch;
pub mod wp2;
#[cfg(test)]
mod tests;

use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;

pub use host::{Host, MessageBox, OpenDialog, RecordingHost};

/// Why a request got no answer.
#[derive(Debug, Clone, PartialEq)]
pub enum RpcError {
    /// No handler for this request.
    NotPorted(String),
    /// The params did not have the request's shape.
    BadParams(String),
    /// The handler failed where the TypeScript one throws (the view's request rejects).
    Failed(String),
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RpcError::NotPorted(what) => write!(f, "not ported: {what}"),
            RpcError::BadParams(why) => write!(f, "bad params: {why}"),
            RpcError::Failed(why) => f.write_str(why),
        }
    }
}

impl std::error::Error for RpcError {}

pub type RpcResult = Result<Value, RpcError>;

/// How the back end starts: where home is, the command line, the environment it reads.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// The home folder (`os.homedir()`); `~/Noter` is under it.
    pub home: String,
    /// The process's command line (`process.argv`: the runtime, the script, then the arguments).
    pub argv: Vec<String>,
    /// The working folder relative paths resolve against (`process.cwd()`); home when empty.
    pub cwd: String,
    /// The OS user's name (`os.userInfo().username`); asked of the system when empty.
    pub user_name: String,
}

type Handler = fn(&Backend, &Value) -> RpcResult;

/// The handlers ported so far, by request name.
const HANDLERS: &[(&str, Handler)] = &[
    ("fileInfo", files::file_info),
    ("clearRecent", files::clear_recent),
    ("settings", files::settings),
    ("updateSettings", files::update_settings),
    ("homeDirectory", files::home_directory),
    ("listDirectory", files::list_directory),
    ("openFile", files::open_file),
    ("openFiles", files::open_files),
    ("saveFile", files::save_file),
    ("saveFileAs", files::save_file_as),
    ("filesChanged", files::files_changed),
    ("takeOpenRequests", files::take_open_requests),
    ("setTitle", files::set_title),
    ("windowFrame", files::window_frame),
    ("pickFolder", files::pick_folder),
    ("listVault", vault::list_vault),
    ("importFile", wp3::import_file), ("openDocument", wp3::open_document), ("openProject", wp3::open_project), ("readForImport", wp3::read_for_import), ("pickVaultSource", wp3::pick_vault_source), ("pickImage", wp3::pick_image), ("projectTools", wp3::project_tools), ("renderPlantUml", wp3::render_plantuml), ("exportFile", wp3::export_file), ("exportImage", wp3::export_image), ("exportMarkdown", wp3::export_markdown), ("exportCanvas", wp3::export_canvas), ("exportRendered", filetypes::export_rendered),
    ("confirmDiscard", shell::confirm_discard),
    ("reveal", shell::reveal),
    ("openUrl", shell::open_url),
    ("windowControl", shell::window_control),
    ("windowResizeStart", shell::window_resize_start),
    ("windowSetFrame", shell::window_set_frame),
    ("setPageZoom", shell::set_page_zoom),
    ("clipboardText", shell::clipboard_text),
    ("watchVault", shell::watch_vault),
    ("openSample", wp2::sample::open_sample), ("saveDraft", wp2::drafts::save_draft), ("discardDraft", wp2::drafts::discard_draft), ("listDrafts", wp2::drafts::list_drafts), ("saveSession", wp2::session::save_session), ("loadSession", wp2::session::load_session), ("saveWorkspace", wp2::session::save_workspace), ("openWorkspace", wp2::session::open_workspace), ("listTemplates", wp2::templates::list_templates), ("readTemplate", wp2::templates::read_template), ("saveTemplate", wp2::templates::save_template), ("deleteTemplate", wp2::templates::delete_template), ("listPlugins", wp2::plugins::list_plugins), ("vaultCreate", wp2::vaultops::vault_create), ("vaultMove", wp2::vaultops::vault_move), ("vaultRename", wp2::vaultops::vault_rename), ("vaultTrash", wp2::vaultops::vault_trash),
    ("searchLibrary", library::search_library), ("workspaceUpdate", library::workspace_update), ("workspaceOccurrences", library::workspace_occurrences), ("workspacePages", library::workspace_pages), ("workspaceSearch", library::workspace_search), ("workspaceRelated", library::workspace_related), ("planReplaceInFiles", library::plan_replace_in_files), ("planRenameInFiles", library::plan_rename_in_files), ("replaceInFiles", library::replace_in_files), ("undoReplace", library::undo_replace), ("lastReplace", library::last_replace), ("workspaceTasks", library::tasks::workspace_tasks), ("workspaceRows", library::tasks::workspace_rows), ("writeNoteFile", library::tasks::write_note_file),
];

type TextHandler = fn(&Backend, &Value) -> Result<String, RpcError>;

/// Handlers that write their answer as JSON text themselves (big answers: no `Value` tree).
const TEXT_HANDLERS: &[(&str, TextHandler)] = &[("workspaceGraph", library::workspace_graph)];

/// The names of the requests this back end answers.
pub fn ported() -> Vec<&'static str> {
    HANDLERS.iter().map(|(name, _)| *name).chain(TEXT_HANDLERS.iter().map(|(name, _)| *name)).collect()
}

/// The back end: its configuration, the host, and the state kept in memory.
pub struct Backend {
    pub home: PathBuf,
    pub config: Config,
    pub host: Box<dyn Host>,
    /// ~/Noter/preferences.json as read at start, kept and written back.
    pub prefs: Mutex<files::Prefs>,
    /// Environment variables over the process's for the programs it runs (wp3tools.rs): the parity tests' PATH, XDG_CACHE_HOME, NOTER_PLANTUML_JAR.
    pub env: std::collections::HashMap<String, String>,
    /// The window's state and the watchers (work package 5).
    pub shell: shell::Shell,
    /// What the open notes' files held at the last look (`filesChanged`).
    pub stamps: files::Stamps,
}

impl Backend {
    pub fn new(mut config: Config, host: Box<dyn Host>) -> Backend {
        if config.home.is_empty() {
            config.home = jsfs::home_dir();
        }
        if config.cwd.is_empty() {
            config.cwd = std::env::current_dir().map(|p| jsfs::from_os(&p)).unwrap_or_else(|_| config.home.clone());
        }
        if config.user_name.is_empty() {
            config.user_name = files::os_user_name();
        }
        let home = PathBuf::from(&config.home);
        let prefs = files::Prefs::read(&home, &config);
        Backend { home, config, host, prefs: Mutex::new(prefs), env: Default::default(), shell: Default::default(), stamps: Default::default() }
    }

    /// `~/Noter`.
    pub fn root_dir(&self) -> String {
        jsfs::join(&self.config.home, "Noter")
    }

    /// Answers one request: `params` and the answer are JSON.
    pub fn dispatch(&self, method: &str, params: &str) -> Result<String, RpcError> {
        let text = TEXT_HANDLERS.iter().find(|(name, _)| *name == method).map(|(_, h)| *h);
        let handler = HANDLERS.iter().find(|(name, _)| *name == method).map(|(_, h)| *h);
        if text.is_none() && handler.is_none() {
            return Err(RpcError::NotPorted(method.to_string()));
        }
        let params: Value = if params.trim().is_empty() { Value::Object(Default::default()) } else { serde_json::from_str(params).map_err(|e| RpcError::BadParams(e.to_string()))? };
        if let Some(text) = text {
            return text(self, &params);
        }
        let answer = handler.expect("one of the two")(self, &params)?;
        Ok(serde_json::to_string(&answer).expect("a JSON value serialises"))
    }

    /// `dispatch` with the answer as one JSON envelope, for transports that carry no errors of their own:
    /// `{"ok":true,"value":…}` or `{"ok":false,"error":"…","notPorted":bool}`.
    pub fn dispatch_envelope(&self, method: &str, params: &str) -> String {
        match self.dispatch(method, params) {
            Ok(value) => format!("{{\"ok\":true,\"value\":{value}}}"),
            Err(error) => serde_json::json!({ "ok": false, "error": error.to_string(), "notPorted": matches!(error, RpcError::NotPorted(_)) }).to_string(),
        }
    }

    /// A message from the view (`log`): printed as `[view] …`.
    pub fn message(&self, name: &str, payload: &Value) {
        if name == "log" {
            if let Some(msg) = payload.get("msg").and_then(Value::as_str) {
                if !msg.starts_with("STARTUP ") {
                    eprintln!("[view] {msg}");
                }
            }
        }
    }
}

/* ---- reading params ---- */

pub(crate) fn opt_str<'a>(params: &'a Value, key: &str) -> Option<&'a str> {
    params.get(key).and_then(Value::as_str)
}

pub(crate) fn req_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, RpcError> {
    opt_str(params, key).ok_or_else(|| RpcError::BadParams(format!("`{key}` must be a string")))
}

#[cfg(feature = "node")]
pub mod node;
