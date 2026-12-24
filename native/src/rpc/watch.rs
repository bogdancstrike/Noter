//! The back end's watchers (work package 5), each a port of the former
//! TypeScript back end's and each tested here without a window:
//!
//! - [`FolderWatch`]: the explorer's live refresh (`watchVault`). The
//!   folders the explorer shows, one non-recursive inotify watch each (at
//!   most [`MAX_FOLDERS`]), changes gathered for [`DEBOUNCE`] before the
//!   view is told once. Only names the explorer lists count, so the
//!   app's own settings and session files never set it off.
//! - [`QueueWatch`]: `~/Noter/open.queue`, where the desktop's opener
//!   (scripts/noter-open, the packaged wrapper) leaves files for the
//!   window already open (`watchOpenRequests`).
//! - [`SchemeWatch`]: the desktop's light/dark setting while the app runs
//!   (`watchSystemScheme`): a `gsettings monitor` child,
//!   or a look every half minute where there is none.
//!
//! Each stops when dropped (the quit hooks drop them).

use super::vault::lists;
use notify::{Config as WatchConfig, Event, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};
use std::io::BufRead;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

/// No more folders than this are watched at once.
pub const MAX_FOLDERS: usize = 200;
/// Changes are gathered this long before the view is told.
pub const DEBOUNCE: Duration = Duration::from_millis(250);
/// The opener writes a line at a time: the queue is read this long after it last changed.
pub const QUEUE_SETTLE: Duration = Duration::from_millis(150);

/// `ignoredName`: hidden files, editors' swap and backup files, partial writes.
pub fn ignored_name(name: &str) -> bool {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let lower = base.to_ascii_lowercase();
    base.starts_with('.')
        || base.ends_with('~')
        || [".swp", ".swx", ".tmp", ".part", ".crdownload"].iter().any(|ext| lower.ends_with(ext))
        || (base.len() >= 2 && base.starts_with('#') && base.ends_with('#'))
}

/// `listable(folder, name)`: whether a change to `name` in `folder` can change what the explorer
/// lists: any file or folder but the ignored ones and Noter's own (`own` is `~/Noter`).
pub fn listable(own: &str, folder: &str, name: Option<&str>) -> bool {
    let Some(name) = name.filter(|name| !name.is_empty()) else { return true }; // the system did not say: look again
    !ignored_name(name) && lists(own, folder, name)
}

struct FolderInner {
    on_change: Box<dyn Fn() + Send + Sync>,
    debounce: Duration,
    /// `~/Noter`, where Noter's own files are.
    own: String,
    /// The folders watched, in the order first asked for.
    /// Never held while the watcher is called (its event thread takes this lock).
    folders: Mutex<Vec<String>>,
    /// A change is waiting out the debounce.
    pending: AtomicBool,
}

impl FolderInner {
    /// One thing the system reported in a watched folder (`name` None: it did not say what).
    fn event(self: &Arc<Self>, folder: &str, name: Option<&str>) {
        let watched = self.folders.lock().unwrap().iter().any(|watched| watched == folder);
        if watched && listable(&self.own, folder, name) {
            self.changed();
        }
    }

    /// A watched folder deleted or moved away: its parent's watch (if any) reports the name too.
    fn gone(self: &Arc<Self>, folder: &str) {
        let removed = {
            let mut folders = self.folders.lock().unwrap();
            let before = folders.len();
            folders.retain(|watched| watched != folder);
            folders.len() != before
        };
        if removed {
            self.changed();
        }
    }

    /// The first change starts the clock; the ones within the next `debounce` ride along.
    fn changed(self: &Arc<Self>) {
        if self.pending.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = Arc::clone(self);
        std::thread::spawn(move || {
            std::thread::sleep(inner.debounce);
            inner.pending.store(false, Ordering::SeqCst);
            if !inner.folders.lock().unwrap().is_empty() {
                (inner.on_change)();
            }
        });
    }

    /// The folder's path as it was asked for: macOS reports real paths (`/private/tmp/x` for `/tmp/x`),
    /// so a vault behind a link would never match.
    #[cfg(target_os = "macos")]
    fn as_watched(&self, path: String) -> String {
        let folders = self.folders.lock().unwrap();
        if folders.contains(&path) {
            return path;
        }
        folders.iter().find(|folder| std::fs::canonicalize(folder).is_ok_and(|real| real == Path::new(&path))).cloned().unwrap_or(path)
    }

    #[cfg(not(target_os = "macos"))]
    fn as_watched(&self, path: String) -> String {
        path
    }

    fn handle(self: &Arc<Self>, event: Event) {
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        if event.paths.is_empty() {
            // An overflow or a rescan: something changed somewhere.
            let first = self.folders.lock().unwrap().first().cloned();
            if let Some(folder) = first {
                self.event(&folder, None);
            }
            return;
        }
        for path in &event.paths {
            let full = self.as_watched(super::jsfs::from_os(path));
            let watched_self = self.folders.lock().unwrap().contains(&full);
            if watched_self {
                if matches!(event.kind, EventKind::Remove(_) | EventKind::Modify(notify::event::ModifyKind::Name(_))) && !path.is_dir() {
                    self.gone(&full);
                }
                continue;
            }
            let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else { continue };
            self.event(&self.as_watched(super::jsfs::from_os(parent)), Some(&name.to_string_lossy()));
        }
    }
}

/// The explorer's live refresh: `set` the folders it shows, `on_change` is called (once per
/// [`DEBOUNCE`]) when a listable name comes, goes or changes in one of them.
pub struct FolderWatch {
    inner: Arc<FolderInner>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl FolderWatch {
    /// `own` is `~/Noter`, whose own files never count.
    pub fn new(own: String, on_change: impl Fn() + Send + Sync + 'static) -> FolderWatch {
        FolderWatch::with_debounce(own, on_change, DEBOUNCE)
    }

    pub fn with_debounce(own: String, on_change: impl Fn() + Send + Sync + 'static, debounce: Duration) -> FolderWatch {
        let inner = Arc::new(FolderInner { on_change: Box::new(on_change), debounce, own, folders: Mutex::new(Vec::new()), pending: AtomicBool::new(false) });
        FolderWatch { inner, watcher: Mutex::new(None) }
    }

    /// `set(folders, root)`: watches exactly `folders` (resolved against `cwd`; inside `root` when
    /// one is given, others ignored; at most [`MAX_FOLDERS`]), stops watching the others, and
    /// answers how many are watched.
    pub fn set(&self, cwd: &str, folders: &[String], root: Option<&str>) -> usize {
        let base = root.filter(|root| !root.is_empty()).map(|root| super::jsfs::resolve(cwd, root));
        let mut wanted: Vec<String> = Vec::new();
        for folder in folders.iter().filter(|folder| !folder.is_empty()) {
            let full = super::jsfs::resolve(cwd, folder);
            if let Some(base) = &base {
                let prefix = if base.ends_with('/') { base.clone() } else { format!("{base}/") };
                if full != *base && !full.starts_with(&prefix) {
                    continue;
                }
            }
            if !wanted.contains(&full) {
                wanted.push(full);
            }
            if wanted.len() >= MAX_FOLDERS {
                break;
            }
        }
        let mut watcher = self.watcher.lock().unwrap();
        let dropped: Vec<String> = {
            let mut current = self.inner.folders.lock().unwrap();
            let dropped = current.iter().filter(|folder| !wanted.contains(folder)).cloned().collect();
            current.retain(|folder| wanted.contains(folder));
            dropped
        };
        if let Some(active) = watcher.as_mut() {
            for folder in &dropped {
                let _ = active.unwatch(Path::new(folder));
            }
        }
        let already = self.folders();
        let fresh: Vec<&String> = wanted.iter().filter(|folder| !already.contains(folder)).collect();
        if !fresh.is_empty() && watcher.is_none() {
            let weak: Weak<FolderInner> = Arc::downgrade(&self.inner);
            let made = RecommendedWatcher::new(
                move |result: notify::Result<Event>| {
                    if let (Ok(event), Some(inner)) = (result, weak.upgrade()) {
                        inner.handle(event);
                    }
                },
                WatchConfig::default().with_event_kinds(EventKindMask::CORE),
            );
            *watcher = made.ok();
        }
        if let Some(active) = watcher.as_mut() {
            for folder in fresh {
                self.inner.folders.lock().unwrap().push(folder.clone());
                if active.watch(Path::new(folder), RecursiveMode::NonRecursive).is_err() {
                    // Gone, or not readable: nothing to watch there.
                    self.inner.folders.lock().unwrap().retain(|watched| watched != folder);
                }
            }
        }
        let count = self.inner.folders.lock().unwrap().len();
        if count == 0 {
            // No folder: no inotify instance, no thread.
            *watcher = None;
        }
        count
    }

    /// The folders watched now.
    pub fn folders(&self) -> Vec<String> {
        self.inner.folders.lock().unwrap().clone()
    }

    /// Stops every watch; a change waiting out the debounce is dropped.
    pub fn close(&self) {
        let mut watcher = self.watcher.lock().unwrap();
        self.inner.folders.lock().unwrap().clear();
        *watcher = None;
    }

    /// What the system would report: a change to `name` in `folder` (for the tests).
    pub fn report(&self, folder: &str, name: Option<&str>) {
        self.inner.event(folder, name);
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        self.close();
    }
}

/// `~/Noter/open.queue` watched: `on_queue` is called [`QUEUE_SETTLE`] after the queue last changed.
pub struct QueueWatch {
    _watcher: Option<RecommendedWatcher>,
}

impl QueueWatch {
    /// Watches `root` (made if missing) for `open.queue`; without a watcher, files still open at the next start.
    pub fn start(root: &str, on_queue: impl Fn() + Send + Sync + 'static) -> QueueWatch {
        QueueWatch::start_with(root, "open.queue", QUEUE_SETTLE, on_queue)
    }

    pub fn start_with(root: &str, file: &str, settle: Duration, on_queue: impl Fn() + Send + Sync + 'static) -> QueueWatch {
        let _ = std::fs::create_dir_all(root);
        let generation = Arc::new(AtomicU64::new(0));
        let on_queue: Arc<dyn Fn() + Send + Sync> = Arc::new(on_queue);
        let file = file.to_string();
        let handler = move |result: notify::Result<Event>| {
            let Ok(event) = result else { return };
            if matches!(event.kind, EventKind::Access(_)) || !event.paths.iter().any(|path| path.file_name().is_some_and(|name| name == file.as_str())) {
                return;
            }
            let mine = generation.fetch_add(1, Ordering::SeqCst) + 1;
            let (generation, on_queue) = (generation.clone(), on_queue.clone());
            std::thread::spawn(move || {
                std::thread::sleep(settle);
                if generation.load(Ordering::SeqCst) == mine {
                    on_queue();
                }
            });
        };
        let watcher = RecommendedWatcher::new(handler, WatchConfig::default().with_event_kinds(EventKindMask::CORE)).ok().and_then(|mut watcher| {
            watcher.watch(Path::new(root), RecursiveMode::NonRecursive).ok()?;
            Some(watcher)
        });
        QueueWatch { _watcher: watcher }
    }

    pub fn is_watching(&self) -> bool {
        self._watcher.is_some()
    }
}

/// The desktop's light/dark setting followed while the app runs.
pub struct SchemeWatch {
    stop: Arc<AtomicBool>,
    child: Mutex<Option<std::process::Child>>,
}

impl SchemeWatch {
    /// `gsettings monitor org.gnome.desktop.interface`; `read` says the scheme now (appearance.rs).
    pub fn start(read: impl Fn() -> String + Send + Sync + 'static, on_change: impl Fn(String) + Send + Sync + 'static) -> SchemeWatch {
        SchemeWatch::start_with(&["gsettings", "monitor", "org.gnome.desktop.interface"], Duration::from_secs(30), read, on_change)
    }

    /// `monitor`: a program printing a line per change (`key: value`); `poll`: how often to look when it cannot run.
    pub fn start_with(monitor: &[&str], poll: Duration, read: impl Fn() -> String + Send + Sync + 'static, on_change: impl Fn(String) + Send + Sync + 'static) -> SchemeWatch {
        let stop = Arc::new(AtomicBool::new(false));
        let last = Arc::new(Mutex::new(read()));
        let check = {
            let last = last.clone();
            move || {
                let now = read();
                let mut last = last.lock().unwrap();
                if *last != now {
                    *last = now.clone();
                    drop(last);
                    on_change(now);
                }
            }
        };
        let spawned = std::process::Command::new(monitor[0]).args(&monitor[1..]).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn();
        match spawned {
            Ok(mut child) => {
                let stdout = child.stdout.take();
                let stop_reading = stop.clone();
                std::thread::spawn(move || {
                    let Some(stdout) = stdout else { return };
                    for line in std::io::BufReader::new(stdout).lines() {
                        let Ok(line) = line else { break };
                        if stop_reading.load(Ordering::SeqCst) {
                            break;
                        }
                        if line.contains("color-scheme") || line.contains("gtk-theme") {
                            check();
                        }
                    }
                });
                SchemeWatch { stop, child: Mutex::new(Some(child)) }
            }
            Err(_) => {
                let stop_polling = stop.clone();
                std::thread::spawn(move || {
                    let step = Duration::from_millis(100).min(poll);
                    let mut waited = Duration::ZERO;
                    while !stop_polling.load(Ordering::SeqCst) {
                        std::thread::sleep(step);
                        waited += step;
                        if waited >= poll {
                            waited = Duration::ZERO;
                            check();
                        }
                    }
                });
                SchemeWatch { stop, child: Mutex::new(None) }
            }
        }
    }

    /// Whether a monitor program runs (rather than the half-minute look).
    pub fn has_monitor(&self) -> bool {
        self.child.lock().unwrap().is_some()
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for SchemeWatch {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::time::Instant;

    struct Dir(String);
    impl Dir {
        fn new(tag: &str) -> Dir {
            let dir = std::env::temp_dir().join(format!("noter-watch-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Dir(crate::rpc::jsfs::from_os(&dir))
        }
        fn path(&self, rel: &str) -> String {
            format!("{}/{rel}", self.0)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn counter() -> (Arc<AtomicUsize>, impl Fn() + Send + Sync + 'static) {
        let count = Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        (count, move || {
            seen.fetch_add(1, Ordering::SeqCst);
        })
    }

    /// Waits until `count` reaches `want` (or `limit` passes), then a little longer for strays.
    fn settle(count: &AtomicUsize, want: usize, limit: Duration) -> usize {
        let start = Instant::now();
        while count.load(Ordering::SeqCst) < want && start.elapsed() < limit {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(150));
        count.load(Ordering::SeqCst)
    }

    #[test]
    fn names_that_never_change_the_listing() {
        for name in [".hidden", "note.md~", "x.swp", "x.SWX", "a.tmp", "b.part", "c.crdownload", "#draft#", "sub/.dot"] {
            assert!(ignored_name(name), "{name}");
        }
        for name in ["note.md", "#", "a#", "folder", "x.swpx"] {
            assert!(!ignored_name(name), "{name}");
        }
    }

    #[test]
fn every_file_the_explorer_lists_counts_and_the_apps_own_do_not() {
        let counts = |folder: &str, name: &str| listable("/home/Noter", folder, Some(name));
        for name in ["a.noter.html", "c.md", "e.canvas", "sub", "v1.2", "scan.pdf", "list.txt", "pic.png", "data.json"] {
            assert!(counts("/home/Noter", name), "{name}");
        }
        for name in ["preferences.json", "session.json", "window.json", "open.queue", ".x.md", "node_modules"] {
            assert!(!counts("/home/Noter", name), "{name}");
        }
        // Only there are they Noter's own.
        assert!(counts("/home/work", "session.json"));
        assert!(!counts("/home/Noter/drafts", "draft-1.json"));
        assert!(listable("/home/Noter", "/home/work", None));
        assert!(counts("/home/work", ""));
    }

    #[test]
    fn many_changes_in_a_short_while_tell_the_view_once() {
        let (count, on_change) = counter();
        let dir = Dir::new("burst");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(80));
        assert_eq!(watch.set("/", &[dir.0.clone()], None), 1);
        for i in 0..500 {
            watch.report(&dir.0, Some(&format!("n{i}.md")));
        }
        assert_eq!(settle(&count, 1, Duration::from_secs(2)), 1);
        // Later changes start a new batch.
        watch.report(&dir.0, Some("again.md"));
        assert_eq!(settle(&count, 2, Duration::from_secs(2)), 2);
        // Names that never count, and folders not watched, start nothing.
        watch.report(&dir.0, Some("preferences.json"));
        watch.report("/elsewhere", Some("x.md"));
        assert_eq!(settle(&count, 3, Duration::from_millis(300)), 2);
    }

    #[test]
    fn a_change_waiting_when_the_watch_closes_is_dropped() {
        let (count, on_change) = counter();
        let dir = Dir::new("closed");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(80));
        watch.set("/", &[dir.0.clone()], None);
        watch.report(&dir.0, Some("a.md"));
        watch.close();
        assert_eq!(settle(&count, 1, Duration::from_millis(300)), 0);
        assert!(watch.folders().is_empty());
    }

    #[test]
    fn exactly_the_folders_asked_for_inside_the_root_at_most_two_hundred() {
        let (_, on_change) = counter();
        let dir = Dir::new("set");
        let watch = FolderWatch::new(dir.0.clone(), on_change);
        let names: Vec<String> = (0..210).map(|i| format!("f{i}")).collect();
        for name in &names {
            std::fs::create_dir_all(dir.path(name)).unwrap();
        }
        let all: Vec<String> = names.iter().map(|name| dir.path(name)).collect();
        assert_eq!(watch.set("/", &all, Some(&dir.0)), MAX_FOLDERS);
        // Relative to the working folder, duplicates, blanks, outside the root, missing.
        let asked = vec!["f1".to_string(), dir.path("f1"), "".into(), "/tmp".into(), dir.path("missing"), format!("{}/../{}/f2", dir.0, dir.0.rsplit('/').next().unwrap())];
        assert_eq!(watch.set(&dir.0, &asked, Some(&dir.0)), 2);
        assert_eq!(watch.folders(), [dir.path("f1"), dir.path("f2")]);
        // A root that is a prefix of a name is not its parent.
        assert_eq!(watch.set("/", &[format!("{}-other", dir.0)], Some(&dir.0)), 0);
        assert_eq!(watch.set("/", &[], None), 0);
    }

    #[test]
    fn files_coming_and_going_on_disk_are_seen_and_settings_files_are_not() {
        let (count, on_change) = counter();
        let dir = Dir::new("disk");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(50));
        std::fs::create_dir_all(dir.path("sub")).unwrap();
        assert_eq!(watch.set("/", &[dir.0.clone(), dir.path("sub")], None), 2);
        std::fs::write(dir.path("preferences.json"), "{}").unwrap();
        std::fs::write(dir.path("session.json"), "{}").unwrap();
        std::fs::write(dir.path(".hidden.md"), "x").unwrap();
        assert_eq!(settle(&count, 1, Duration::from_millis(400)), 0);
        std::fs::write(dir.path("sub/new.md"), "# New").unwrap();
        assert_eq!(settle(&count, 1, Duration::from_secs(3)), 1);
        std::fs::rename(dir.path("sub/new.md"), dir.path("sub/renamed.md")).unwrap();
        assert_eq!(settle(&count, 2, Duration::from_secs(3)), 2);
        // Reading a note is not a change.
        let _ = std::fs::read(dir.path("sub/renamed.md")).unwrap();
        assert_eq!(settle(&count, 3, Duration::from_millis(300)), 2);
    }

    #[test]
    fn a_save_is_told_as_one_change_and_noters_own_files_as_none() {
        use crate::rpc::filewrite::save;
        let (count, on_change) = counter();
        let dir = Dir::new("saved");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(150));
        for name in ["note.noter.html", "preferences.json", "session.json"] {
            save(&dir.path(name), b"old").unwrap();
        }
        assert_eq!(watch.set("/", std::slice::from_ref(&dir.0), None), 1);
        save(&dir.path("preferences.json"), b"new").unwrap();
        save(&dir.path("session.json"), b"new").unwrap();
        assert_eq!(settle(&count, 1, Duration::from_millis(500)), 0);
        save(&dir.path("note.noter.html"), b"new").unwrap();
        assert_eq!(settle(&count, 1, Duration::from_secs(3)), 1);
        assert_eq!(settle(&count, 2, Duration::from_millis(500)), 1);
    }

    #[test]
    fn a_deleted_folder_with_a_dot_in_its_name_is_seen_and_its_watch_dropped() {
        let (count, on_change) = counter();
        let dir = Dir::new("dotted");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(50));
        std::fs::create_dir_all(dir.path("v1.2")).unwrap();
        std::fs::create_dir_all(dir.path("release.notes")).unwrap();
        assert_eq!(watch.set("/", &[dir.0.clone(), dir.path("release.notes")], None), 2);
        std::fs::remove_dir(dir.path("v1.2")).unwrap();
        assert_eq!(settle(&count, 1, Duration::from_secs(3)), 1);
        // A watched folder deleted: told, and no longer watched.
        std::fs::remove_dir_all(dir.path("release.notes")).unwrap();
        assert_eq!(settle(&count, 2, Duration::from_secs(3)), 2);
        let start = Instant::now();
        while watch.folders().len() > 1 && start.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(watch.folders(), [dir.0.clone()]);
        // A folder made after the watch started is known when it goes, even with a dot.
        std::fs::create_dir_all(dir.path("made.later")).unwrap();
        assert_eq!(settle(&count, 3, Duration::from_secs(3)), 3);
        std::fs::remove_dir(dir.path("made.later")).unwrap();
        assert_eq!(settle(&count, 4, Duration::from_secs(3)), 4);
    }

    #[test]
    fn rapid_churn_on_disk_comes_out_as_a_few_batches() {
        let (count, on_change) = counter();
        let dir = Dir::new("churn");
        let watch = FolderWatch::with_debounce(dir.0.clone(), on_change, Duration::from_millis(250));
        watch.set("/", &[dir.0.clone()], None);
        let start = Instant::now();
        for i in 0..400 {
            let path = dir.path(&format!("n{}.md", i % 20));
            std::fs::write(&path, "x").unwrap();
            if i % 3 == 0 {
                let _ = std::fs::remove_file(&path);
            }
        }
        let spent = start.elapsed();
        let told = settle(&count, 1, Duration::from_secs(3));
        // One batch per started 250 ms of churn (and one for the tail), never one per file.
        let most = 2 + (spent.as_millis() / 250) as usize;
        assert!(told >= 1 && told <= most, "told {told} times in {spent:?}");
    }

    #[test]
    fn the_open_queue_is_read_once_the_writer_is_done() {
        let dir = Dir::new("queue");
        let (count, on_queue) = counter();
        let watch = QueueWatch::start_with(&dir.0, "open.queue", Duration::from_millis(80), on_queue);
        assert!(watch.is_watching());
        std::fs::write(dir.path("preferences.json"), "{}").unwrap();
        assert_eq!(settle(&count, 1, Duration::from_millis(300)), 0);
        for line in 0..5 {
            use std::io::Write;
            let mut file = std::fs::OpenOptions::new().create(true).append(true).open(dir.path("open.queue")).unwrap();
            writeln!(file, "/tmp/file{line}.md").unwrap();
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(settle(&count, 1, Duration::from_secs(2)), 1);
        // A root that is not there is made.
        let made = QueueWatch::start_with(&dir.path("new/root"), "open.queue", Duration::from_millis(10), || {});
        assert!(made.is_watching() && Path::new(&dir.path("new/root")).is_dir());
    }

    #[test]
    fn the_desktop_scheme_is_followed_and_only_changes_are_told() {
        let schemes = Arc::new(Mutex::new(vec!["light", "light", "dark", "dark", "light"]));
        let read = {
            let schemes = schemes.clone();
            move || {
                let mut list = schemes.lock().unwrap();
                if list.len() > 1 {
                    list.remove(0).to_string()
                } else {
                    list[0].to_string()
                }
            }
        };
        let told = Arc::new(Mutex::new(Vec::<String>::new()));
        let record = told.clone();
        let script = "echo \"color-scheme: 'default'\"; sleep 0.05; echo 'clock-format: 24h'; echo \"gtk-theme: 'Adwaita-dark'\"; sleep 0.05; echo \"color-scheme: 'prefer-dark'\"; sleep 0.05; echo \"color-scheme: 'default'\"; sleep 5";
        let watch = SchemeWatch::start_with(&["sh", "-c", script], Duration::from_secs(30), read, move |scheme| record.lock().unwrap().push(scheme));
        assert!(watch.has_monitor());
        let start = Instant::now();
        while told.lock().unwrap().len() < 2 && start.elapsed() < Duration::from_secs(3) {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(*told.lock().unwrap(), ["dark", "light"]);
        watch.stop();
        assert!(!watch.has_monitor());
    }

    #[test]
    fn without_a_monitor_the_scheme_is_looked_at_now_and_then() {
        let flips = Arc::new(AtomicUsize::new(0));
        let read = {
            let flips = flips.clone();
            move || if flips.fetch_add(1, Ordering::SeqCst) == 0 { "light".to_string() } else { "dark".to_string() }
        };
        let (count, on_change) = counter();
        let watch = SchemeWatch::start_with(&["/no/such/program"], Duration::from_millis(30), read, move |_| on_change());
        assert!(!watch.has_monitor());
        assert_eq!(settle(&count, 1, Duration::from_secs(2)), 1);
        drop(watch);
    }
}
