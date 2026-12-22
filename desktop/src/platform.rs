//! What macOS and Windows need that Linux gets from its wrapper script
//! (packaging/linux/noter): the working folder the app's files are found from,
//! the places helper programs are installed in, a console for `--cli`, and on
//! macOS the menu bar and the files Finder opens.

use noter_native::rpc::files::file_args;
use noter_native::rpc::jsfs;

/// The folder an installed app keeps its files in (`examples/`, `tools/`): `Contents/Resources/app`
/// in a macOS bundle, `app` beside the program on Windows. None in a checkout, and on Linux.
fn bundled_files() -> Option<String> {
    let exe = jsfs::from_os(&std::env::current_exe().ok()?);
    let folder = match std::env::consts::OS {
        "macos" => jsfs::resolve(&jsfs::dirname(&exe), "../Resources/app"),
        "windows" => jsfs::join(&jsfs::dirname(&exe), "app"),
        _ => return None,
    };
    jsfs::exists(&jsfs::join(&folder, "tools")).then_some(folder)
}

/// The back end's working folder ("" for the process's own) and the command line for it: an installed
/// app works from its own files, so the files it was given are made absolute first.
pub fn working_folder(args: Vec<String>) -> (String, Vec<String>) {
    let Some(folder) = bundled_files() else { return (String::new(), args) };
    let here = std::env::current_dir().map(|path| jsfs::from_os(&path)).unwrap_or_default();
    (folder, absolute_files(&here, args))
}

fn absolute_files(here: &str, args: Vec<String>) -> Vec<String> {
    args.into_iter()
        .map(|arg| {
            let is_file = !file_args(&[String::new(), String::new(), arg.clone()]).is_empty();
            if is_file { jsfs::resolve(here, &arg) } else { arg }
        })
        .collect()
}

/// Adds the folders uv, Java and LibreOffice are installed in to `PATH`: an app started from Finder or
/// the Start menu has only the system's own, or those from before the tool was installed.
pub fn find_programs() {
    let home = jsfs::home_dir();
    let mut more = vec![jsfs::join(&home, ".local/bin")];
    if cfg!(target_os = "macos") {
        more.extend(["/opt/homebrew/bin", "/opt/homebrew/opt/openjdk/bin", "/usr/local/bin", "/usr/local/opt/openjdk/bin"].map(String::from));
    } else if cfg!(not(windows)) {
        return; // the wrapper did it
    }
    let mut folders: Vec<std::path::PathBuf> = std::env::var_os("PATH").map(|path| std::env::split_paths(&path).collect()).unwrap_or_default();
    for folder in more.into_iter().map(|folder| std::path::PathBuf::from(jsfs::to_os(&folder))) {
        if !folders.contains(&folder) {
            folders.push(folder);
        }
    }
    if let Ok(path) = std::env::join_paths(folders) {
        // Before the window or any thread is made.
        std::env::set_var("PATH", path);
    }
}

/// `--cli` on Windows: a windowed program starts with no console, so it takes the one it was called from.
pub fn attach_console() {
    #[cfg(windows)]
    // SAFETY: no arguments but the constant; it fails harmlessly where there is no console or one is attached.
    unsafe {
        windows_sys::Win32::System::Console::AttachConsole(windows_sys::Win32::System::Console::ATTACH_PARENT_PROCESS);
    }
}

/// The files Finder asked to open go the way the Linux opener's do: `~/Noter/open.queue`, read when the
/// view starts and watched while it runs. The event may come before there is a window to tell.
#[cfg(target_os = "macos")]
pub fn queue_files(files: impl Iterator<Item = std::path::PathBuf>) {
    use std::io::Write;
    let lines: String = files.map(|file| format!("{}\n", file.to_string_lossy())).collect();
    if lines.is_empty() {
        return;
    }
    let root = jsfs::join(&jsfs::home_dir(), "Noter");
    let _ = std::fs::create_dir_all(&root);
    let queued = std::fs::OpenOptions::new().create(true).append(true).open(jsfs::join(&root, "open.queue")).and_then(|mut queue| queue.write_all(lines.as_bytes()));
    if let Err(error) = queued {
        eprintln!("Noter: could not queue the files to open: {error}");
    }
}

/// The menu bar: what macOS expects of every app. Quit goes through the window's close, which asks
/// about unsaved notes (the system's own Quit would not). The page gets every shortcut first.
#[cfg(target_os = "macos")]
pub fn with_menu(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem as Item, Submenu};
    use tauri::Manager;
    builder
        .menu(|app| {
            let quit = MenuItem::with_id(app, "quit", "Quit Noter", true, Some("Cmd+Q"))?;
            let noter = Submenu::with_items(
                app,
                "Noter",
                true,
                &[
                    &Item::about(app, None, Some(AboutMetadata::default()))?,
                    &Item::separator(app)?,
                    &Item::services(app, None)?,
                    &Item::separator(app)?,
                    &Item::hide(app, None)?,
                    &Item::hide_others(app, None)?,
                    &Item::show_all(app, None)?,
                    &Item::separator(app)?,
                    &quit,
                ],
            )?;
            let edit = Submenu::with_items(
                app,
                "Edit",
                true,
                &[&Item::undo(app, None)?, &Item::redo(app, None)?, &Item::separator(app)?, &Item::cut(app, None)?, &Item::copy(app, None)?, &Item::paste(app, None)?, &Item::select_all(app, None)?],
            )?;
            let window = Submenu::with_items(app, "Window", true, &[&Item::minimize(app, None)?, &Item::maximize(app, None)?, &Item::fullscreen(app, None)?])?;
            Menu::with_items(app, &[&noter, &edit, &window])
        })
        .on_menu_event(|app, event| {
            if event.id() == "quit" {
                if let Some(window) = app.get_webview_window(crate::host::MAIN) {
                    let _ = window.close();
                }
            }
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_are_made_absolute() {
        let args = ["plan.mpp", "--x", "word"].map(String::from).to_vec();
        let here = if cfg!(windows) { "C:/work" } else { "/work" };
        assert_eq!(absolute_files(here, args), [format!("{here}/plan.mpp"), "--x".into(), "word".into()]);
    }

    #[test]
    fn a_checkout_works_from_its_own_folder() {
        assert_eq!(working_folder(vec!["a.md".into()]), (String::new(), vec!["a.md".to_string()]));
    }
}
