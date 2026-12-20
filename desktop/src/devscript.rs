//! `NOTER_TAURI_SCRIPT=<file>`: a script the page runs as it loads, for
//! checking the app by hand or from scripts/tauri-smoke.sh (it drives the
//! view through its own DOM, as the view tests do, and reports with
//! `logToBun`, which the app prints as `[view] …`). Work package 6 brings
//! the full end-to-end harness; this is the small part the earlier
//! packages need to exercise their requests in the real app.

/// The script named by `NOTER_TAURI_SCRIPT`, if any (unreadable: none, said once on stderr).
pub fn script() -> Option<String> {
    let path = std::env::var_os("NOTER_TAURI_SCRIPT")?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Some(text),
        Err(error) => {
            eprintln!("NOTER_TAURI_SCRIPT {}: {error}", path.to_string_lossy());
            None
        }
    }
}
