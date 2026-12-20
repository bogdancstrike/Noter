//! The bundled sample note (bun/index.ts `openSample`, files.ts
//! `samplePath`): opened as an untitled note, so nobody writes over it,
//! and the welcome note counts as seen.

use super::{read_note, NoteRead};
use crate::rpc::files::APP_NAME;
use crate::rpc::jsfs::{exists, join, resolve};
use crate::rpc::{Backend, RpcResult};
use serde_json::{json, Value};

const SAMPLE_NAME: &str = "sample.noter.html";

/// Where the sample may be, first that exists wins: the Bun build's places
/// (beside the source, in the app's Resources), then beside the Tauri
/// program (`examples/` next to it, or the checkout it was built in).
pub fn sample_candidates(cwd: &str, exe: Option<&str>) -> Vec<String> {
    let mut out = vec![
        join(&join(cwd, "examples"), SAMPLE_NAME),
        resolve(cwd, &format!("../Resources/app/examples/{SAMPLE_NAME}")),
        resolve(cwd, &format!("../Resources/app/views/examples/{SAMPLE_NAME}")),
        join(&join(cwd, "build/examples"), SAMPLE_NAME),
    ];
    if let Some(exe) = exe {
        let dir = crate::rpc::jsfs::dirname(exe);
        out.push(join(&dir, &format!("examples/{SAMPLE_NAME}")));
        out.push(join(&dir, &format!("../share/noter/examples/{SAMPLE_NAME}")));
        // desktop/target/<profile>/noter-tauri in a checkout.
        out.push(join(&dir, &format!("../../../examples/{SAMPLE_NAME}")));
    }
    out
}

pub fn sample_path(b: &Backend) -> Option<String> {
    let exe = std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned());
    sample_candidates(&b.config.cwd, exe.as_deref()).into_iter().find(|path| exists(path))
}

fn cancelled(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "doc": null, "message": message })
}

pub fn open_sample(b: &Backend, _: &Value) -> RpcResult {
    let Some(path) = sample_path(b) else { return Ok(cancelled("No sample is bundled.")) };
    let doc = match read_note(&path) {
        Ok(Some(read)) => read,
        Ok(None) => return Ok(cancelled(&format!("{} does not carry a Noter document.", crate::rpc::jsfs::basename(&path)))),
        Err(message) => return Ok(cancelled(&message)),
    };
    {
        let mut prefs = b.prefs.lock().unwrap();
        prefs.seen = true;
        prefs.write();
    }
    b.host.set_title(APP_NAME);
    let mut out = json!({ "cancelled": false, "path": null, "message": "Sample note loaded. Save it to keep your changes." });
    match doc {
        NoteRead::Doc(json) => out["doc"] = serde_json::from_str(&json).expect("the note reader writes JSON"),
        // Read by the view (`AFTER.openSample`).
        NoteRead::Text(text) => out["docText"] = Value::from(text),
    }
    Ok(out)
}
