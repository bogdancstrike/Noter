//! The programs outside the app that work package 3's requests run, as
//! the former TypeScript back end ran them: LibreOffice, catdoc and pdftotext for
//! documents, WeasyPrint for PDF, the
//! MPXJ reader in tools/mpp for project files, and
//! PlantUML under Java. Same command lines, same
//! timeouts, same messages; a program is looked up in `PATH` as
//! `Bun.which` does, and a child that runs too long gets SIGTERM as
//! `child.kill()` sends it.

use super::super::filewrite::{self, Existing, Written};
use super::super::jsfs::{self, basename, dirname, exists, join, resolve};
use super::super::Backend;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/* ------------------------------------------------------------------ *
 * The environment
 * ------------------------------------------------------------------ */

/// An environment variable as the back end sees it: the configuration's (tests) over the process's.
pub fn env(b: &Backend, name: &str) -> Option<String> {
    b.env.get(name).cloned().or_else(|| std::env::var(name).ok())
}

#[cfg(unix)]
fn is_executable(path: &str) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(windows)]
fn is_executable(path: &str) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file())
}

/// The endings a program's file may have. Windows' `.cmd` and `.bat` are left out:
/// they pass their arguments through a second parser, and none of the tools here is one.
const PROGRAM_ENDINGS: &[&str] = if cfg!(windows) { &[".exe", ".com"] } else { &[""] };

/// A program in a Python environment's folder (`.venv/bin/python`; `.venv/Scripts/python.exe` on Windows).
fn venv_program(venv: &str, name: &str) -> String {
    if cfg!(windows) { join(venv, &format!("Scripts/{name}.exe")) } else { join(venv, &format!("bin/{name}")) }
}

/// A local file's address, for a program's command line.
fn file_address(path: &str) -> String {
    format!("file://{}{path}", if path.starts_with('/') { "" } else { "/" })
}

/// Asks a child that ran too long to stop: SIGTERM, as `child.kill()` sends it.
#[cfg(unix)]
fn stop_child(child: &mut std::process::Child) {
    // SAFETY: a signal to a child not yet waited for.
    unsafe {
        libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
    }
}

#[cfg(windows)]
fn stop_child(child: &mut std::process::Child) {
    let _ = child.kill();
}

#[cfg(unix)]
fn exit_code(status: std::process::ExitStatus) -> i32 {
    use std::os::unix::process::ExitStatusExt;
    status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0))
}

#[cfg(windows)]
fn exit_code(status: std::process::ExitStatus) -> i32 {
    status.code().unwrap_or(-1)
}

/// `Bun.which(program)`: the program's full path, or None.
pub fn which(b: &Backend, program: &str) -> Option<String> {
    if program.contains('/') {
        return is_executable(program).then(|| program.to_string());
    }
    let path = env(b, "PATH").unwrap_or_default();
    path.split(if cfg!(windows) { ';' } else { ':' })
        .filter(|dir| !dir.is_empty())
        .flat_map(|dir| PROGRAM_ENDINGS.iter().map(move |ending| join(dir, &format!("{program}{ending}"))))
        .find(|candidate| is_executable(candidate))
}

/// `noterCacheDir()`: `$XDG_CACHE_HOME/noter`, or `~/.cache/noter` when that is unset or not absolute.
pub fn cache_dir(b: &Backend) -> String {
    let base = match env(b, "XDG_CACHE_HOME") {
        Some(xdg) if jsfs::is_absolute(&xdg) => xdg,
        _ => join(&b.config.home, ".cache"),
    };
    join(&base, "noter")
}

/// `mkdtempSync(join(tmpdir(), prefix))`.
pub fn scratch_dir(prefix: &str) -> Result<String, String> {
    let base = jsfs::temp_dir();
    for attempt in 0..100u32 {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let suffix = base36((stamp as u64) ^ (u64::from(std::process::id()) << 20) ^ u64::from(attempt).wrapping_mul(0x9E37_79B9));
        let dir = join(&base, &format!("{prefix}{}", &suffix[suffix.len().saturating_sub(6)..]));
        match std::fs::create_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(jsfs::fs_error(&e, "mkdtemp", &dir)),
        }
    }
    Err(format!("EEXIST: file already exists, mkdtemp '{base}/{prefix}XXXXXX'"))
}

pub fn base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut digits = Vec::new();
    while n > 0 {
        digits.push(std::char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
    }
    digits.iter().rev().collect()
}

/// `Date.now().toString(36)`.
pub fn now_base36() -> String {
    base36(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0))
}

/* ------------------------------------------------------------------ *
 * Running a program
 * ------------------------------------------------------------------ */

pub struct RunResult {
    /// The exit code; 128 + the signal for a child killed; -1 when it never started.
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    /// Stopped for taking longer than allowed.
    pub timed_out: bool,
    /// Why it never started (`Bun.spawn`'s error message).
    pub error: Option<String>,
}

impl RunResult {
    fn failed(message: String) -> RunResult {
        RunResult { code: -1, stdout: Vec::new(), stderr: message.clone().into_bytes(), timed_out: false, error: Some(message) }
    }
    pub fn stdout_text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
    pub fn stderr_text(&self) -> String {
        String::from_utf8_lossy(&self.stderr).into_owned()
    }
}

#[derive(Default)]
pub struct RunOptions {
    pub timeout: Option<Duration>,
    /// Extra environment for the child.
    pub env: Vec<(String, String)>,
    /// Bytes for its stdin (else none).
    pub stdin: Option<Vec<u8>>,
    /// Keep its stdout (else it goes nowhere).
    pub stdout: bool,
}

/// `Bun.spawn(command)` and wait: the program is looked up as Bun looks it up, with Bun's error when it is not there.
pub fn run(b: &Backend, command: &[String], options: RunOptions) -> RunResult {
    let Some(program) = command.first() else { return RunResult::failed("no command".into()) };
    let resolved = if program.contains('/') {
        program.clone()
    } else {
        match which(b, program) {
            Some(found) => found,
            None => return RunResult::failed(format!("Executable not found in $PATH: \"{program}\"")),
        }
    };
    let mut child = Command::new(&resolved);
    child.args(&command[1..]);
    if let Some(path) = b.env.get("PATH") {
        child.env("PATH", path);
    }
    for (key, value) in &options.env {
        child.env(key, value);
    }
    child.stdin(if options.stdin.is_some() { Stdio::piped() } else { Stdio::null() });
    child.stdout(if options.stdout { Stdio::piped() } else { Stdio::null() });
    child.stderr(Stdio::piped());
    #[cfg(windows)]
    {
        // No console window of its own flashing up over the app.
        use std::os::windows::process::CommandExt;
        child.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    let mut child = match child.spawn() {
        Ok(child) => child,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return RunResult::failed(format!("ENOENT: no such file or directory, posix_spawn '{resolved}'")),
        Err(e) if e.raw_os_error() == Some(13) => return RunResult::failed(format!("EACCES: permission denied, posix_spawn '{resolved}'")),
        Err(e) => return RunResult::failed(e.to_string()),
    };
    let writer = options.stdin.and_then(|bytes| {
        let mut pipe = child.stdin.take()?;
        Some(std::thread::spawn(move || {
            let _ = pipe.write_all(&bytes);
        }))
    });
    // Each pipe read to its end on a thread; a stopped program's grandchildren may hold a pipe open, so
    // after a timeout the output is taken only as far as it came.
    let reader = |pipe: Option<Box<dyn Read + Send>>| {
        let (send, receive) = std::sync::mpsc::channel::<Vec<u8>>();
        std::thread::spawn(move || {
            let mut out = Vec::new();
            if let Some(mut pipe) = pipe {
                let _ = pipe.read_to_end(&mut out);
            }
            let _ = send.send(out);
        });
        receive
    };
    let out_thread = reader(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err_thread = reader(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let deadline = options.timeout.map(|limit| Instant::now() + limit);
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {}
            Err(_) => break None,
        }
        if let Some(deadline) = deadline {
            if !timed_out && Instant::now() >= deadline {
                timed_out = true;
                stop_child(&mut child);
            }
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let take = |receive: std::sync::mpsc::Receiver<Vec<u8>>| if timed_out { receive.recv_timeout(Duration::from_millis(500)).unwrap_or_default() } else { receive.recv().unwrap_or_default() };
    let stdout = take(out_thread);
    let stderr = take(err_thread);
    if let (Some(writer), false) = (writer, timed_out) {
        let _ = writer.join();
    }
    let code = status.map(exit_code).unwrap_or(-1);
    RunResult { code, stdout, stderr, timed_out, error: None }
}

/* ------------------------------------------------------------------ *
 * The bundled uv projects and tool folders
 * ------------------------------------------------------------------ */

pub struct UvProject {
    pub venvs: Vec<String>,
    pub uv_args: Vec<String>,
    pub uv_env: Vec<(String, String)>,
}

#[cfg(unix)]
fn writable(dir: &str) -> bool {
    let Ok(path) = std::ffi::CString::new(dir) else { return false };
    // SAFETY: a NUL-terminated path.
    unsafe { libc::access(path.as_ptr(), libc::W_OK) == 0 }
}

/// Asked by making a file: a folder's read-only mark says nothing about its access list on Windows.
#[cfg(windows)]
fn writable(dir: &str) -> bool {
    let probe = join(dir, &format!(".noter-{}-{}.tmp", std::process::id(), now_base36()));
    let made = std::fs::OpenOptions::new().write(true).create_new(true).open(&probe).is_ok();
    if made {
        let _ = std::fs::remove_file(&probe);
    }
    made
}

/// Whether the project is part of an installed macOS or Windows app rather than a checkout. Its folder may
/// be writable all the same, but an environment made there would break the app's signature, or outlive it.
fn sealed(project: &str) -> bool {
    cfg!(any(target_os = "macos", windows)) && !exists(&resolve(project, "../../package.json"))
}

/// `uvProject(project, name)`.
pub fn uv_project(b: &Backend, project: &str, name: &str) -> UvProject {
    let local = join(project, ".venv");
    if writable(project) && !sealed(project) {
        return UvProject { venvs: vec![local], uv_args: vec![], uv_env: vec![] };
    }
    let environment = join(&cache_dir(b), &format!("venv-{name}"));
    UvProject { venvs: vec![environment.clone(), local], uv_args: vec!["--frozen".into()], uv_env: vec![("UV_PROJECT_ENVIRONMENT".into(), environment)] }
}

/// `pdfProjectDir()` / `mppProjectDir()`: beside the source in development, inside the bundle once built.
pub fn tool_dir(b: &Backend, name: &str, marker: &str) -> Option<String> {
    let cwd = &b.config.cwd;
    let candidates = [join(&join(cwd, "tools"), name), resolve(cwd, &format!("../Resources/app/tools/{name}")), join(&join(&join(cwd, "build"), "tools"), name)];
    candidates.into_iter().find(|candidate| exists(&join(candidate, marker)))
}

/* ------------------------------------------------------------------ *
 * WeasyPrint
 * ------------------------------------------------------------------ */

struct Recipe {
    command: Vec<String>,
    env: Vec<(String, String)>,
    hint: String,
}

/// Where WeasyPrint finds Pango on macOS: Homebrew's folders, which the system does not look in by itself.
fn homebrew_libraries() -> Vec<(String, String)> {
    if cfg!(target_os = "macos") { vec![("DYLD_FALLBACK_LIBRARY_PATH".into(), "/opt/homebrew/lib:/usr/local/lib:/usr/lib".into())] } else { vec![] }
}

fn pdf_recipes(b: &Backend, source: &str, target: &str) -> Vec<Recipe> {
    let project = tool_dir(b, "pdf", "pyproject.toml");
    let mut found = Vec::new();
    let libraries = homebrew_libraries();
    if let Some(project) = &project {
        let uv = uv_project(b, project, "pdf");
        if let Some(venv) = uv.venvs.iter().map(|dir| venv_program(dir, "weasyprint")).find(|bin| exists(bin)) {
            found.push(Recipe { command: vec![venv, source.into(), target.into()], env: libraries.clone(), hint: String::new() });
        }
        let mut command: Vec<String> = vec!["uv".into(), "run".into(), "--project".into(), project.clone()];
        command.extend(uv.uv_args.iter().cloned());
        command.extend(["--quiet".into(), "weasyprint".into(), source.into(), target.into()]);
        found.push(Recipe { command, env: [uv.uv_env, libraries.clone()].concat(), hint: format!("uv could not run WeasyPrint. Try `uv sync` in {project}.") });
    }
    found.push(Recipe {
        command: vec!["weasyprint".into(), source.into(), target.into()],
        env: libraries,
        hint: match &project {
            Some(project) => format!("No WeasyPrint anywhere. Run `uv sync` in {project}."),
            None => "No WeasyPrint, and tools/pdf is not next to the app.".into(),
        },
    });
    found
}

/// The last three lines of stderr, joined (as the PDF export always reported them).
fn pdf_message(result: &RunResult) -> String {
    if let Some(error) = &result.error {
        return error.clone();
    }
    let text = result.stderr_text();
    let lines: Vec<&str> = crate::js::trim(&text).split('\n').collect();
    lines[lines.len().saturating_sub(3)..].join(" ")
}

/// `writePdf` / `writeHtmlPdf`: the page printed by WeasyPrint to `path`.
pub fn write_pdf(b: &Backend, html: &str, path: &str, scratch_suffix: &str, existing: Existing) -> Result<Written, String> {
    let target = resolve(&b.config.cwd, path);
    filewrite::make_folder(&dirname(&target))?;
    // Printing takes a while: said before it, and decided by the write after it.
    if existing == Existing::Refuse && filewrite::is_taken(&target) {
        return Ok(Written::Taken);
    }
    let scratch = join(&jsfs::temp_dir(), &format!("noter-{}{scratch_suffix}.html", now_base36()));
    jsfs::write_scratch(&scratch, html.as_bytes())?;
    // Printed beside the page, then put in place whole: a print that fails leaves the PDF that was there.
    let printed = format!("{}.pdf", &scratch[..scratch.len() - ".html".len()]);
    let attempts = pdf_recipes(b, &scratch, &printed);
    let mut last = String::new();
    let mut outcome = None;
    for attempt in &attempts {
        let result = run(b, &attempt.command, RunOptions { env: attempt.env.clone(), stdout: true, ..Default::default() });
        if result.error.is_none() && result.code == 0 {
            outcome = Some(std::fs::read(&printed).map_err(|e| jsfs::fs_error(&e, "open", &printed)).and_then(|bytes| filewrite::write(&target, &bytes, existing)));
            break;
        }
        let message = pdf_message(&result);
        last = if message.is_empty() { attempt.hint.clone() } else { message };
    }
    let _ = std::fs::remove_file(&scratch);
    let _ = std::fs::remove_file(&printed);
    match outcome {
        Some(Ok(written)) => Ok(written),
        Some(Err(message)) => Err(format!("Could not write the PDF. {message}")),
        None => Err(format!("Could not write the PDF. {}", if last.is_empty() { attempts.last().map(|a| a.hint.clone()).unwrap_or_default() } else { last })),
    }
}

/* ------------------------------------------------------------------ *
 * MPXJ
 * ------------------------------------------------------------------ */

/// The script's own message: its last stderr line that is not Java's or Log4j's chatter.
fn mpxj_message(result: &RunResult) -> String {
    if let Some(error) = &result.error {
        return error.clone();
    }
    let text = result.stderr_text();
    let lines: Vec<&str> = text.split('\n').map(crate::js::trim).filter(|line| !line.is_empty() && !line.starts_with("WARNING:") && !line.contains("Log4j") && !line.starts_with("SLF4J")).collect();
    lines.last().map(|line| line.to_string()).unwrap_or_default()
}

/// `convertWithMpxj(source)`: the MS Project XML `convert.py` wrote.
pub fn convert_with_mpxj(b: &Backend, source: &str) -> Result<String, String> {
    let Some(project) = tool_dir(b, "mpp", "convert.py") else {
        return Err("Reading this kind of file needs tools/mpp, which is not next to the app.".into());
    };
    let scratch = scratch_dir("noter-mpp-")?;
    let target = join(&scratch, "plan.xml");
    let script = join(&project, "convert.py");
    let uv = uv_project(b, &project, "mpp");
    let mut attempts: Vec<Recipe> = Vec::new();
    if let Some(venv) = uv.venvs.iter().map(|dir| venv_program(dir, "python")).find(|python| exists(python)) {
        attempts.push(Recipe { command: vec![venv, "-I".into(), script.clone(), source.into(), target.clone()], env: vec![], hint: String::new() });
    }
    let mut command: Vec<String> = vec!["uv".into(), "run".into(), "--project".into(), project.clone()];
    command.extend(uv.uv_args.iter().cloned());
    command.extend(["--quiet".into(), "python".into(), "-I".into(), script.clone(), source.into(), target.clone()]);
    attempts.push(Recipe { command, env: uv.uv_env.clone(), hint: format!("Set up the reader once with `uv sync` in {project}.") });
    let outcome = (|| {
        let mut last = String::new();
        for attempt in &attempts {
            let result = run(b, &attempt.command, RunOptions { env: attempt.env.clone(), ..Default::default() });
            if result.code == 0 && exists(&target) {
                return jsfs::read(&target).map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
            }
            // Not a project file, or no Java: trying another way will not help.
            let message = mpxj_message(&result);
            if result.code == 2 || result.code == 3 {
                return Err(message);
            }
            last = if message.is_empty() { attempt.hint.clone() } else { message };
        }
        Err(format!("Could not read {}. {last}", basename(source)))
    })();
    let _ = std::fs::remove_dir_all(&scratch);
    outcome
}

/* ------------------------------------------------------------------ *
 * LibreOffice, catdoc, pdftotext
 * ------------------------------------------------------------------ */

pub const CONVERT_TIMEOUT: Duration = Duration::from_secs(90);
pub const CATDOC_TIMEOUT: Duration = Duration::from_secs(30);
pub const PDFTOTEXT_TIMEOUT: Duration = Duration::from_secs(60);

const LIBREOFFICE_PATHS: [&str; 3] = [
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
];

/// `systemTools.which`: soffice may also sit where LibreOffice installs it.
pub fn import_tool(b: &Backend, program: &str) -> Option<String> {
    which(b, program).or_else(|| if program == "soffice" { LIBREOFFICE_PATHS.iter().find(|path| exists(path)).map(|path| path.to_string()) } else { None })
}

pub fn libre_office(b: &Backend) -> Option<String> {
    import_tool(b, "soffice").or_else(|| import_tool(b, "libreoffice"))
}

/// The stem `stemOf` gives a file name.
pub fn stem_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    // `base.replace(/\.[^.]+$/, "") || base || "Imported"`.
    let stem = match base.rfind('.') {
        Some(dot) if dot + 1 < base.len() => &base[..dot],
        _ => base,
    };
    if !stem.is_empty() {
        stem.to_string()
    } else if !base.is_empty() {
        base.to_string()
    } else {
        "Imported".into()
    }
}

/// `convertToDocx(path)`: LibreOffice's .docx of a file, or None when it is missing or fails.
pub fn convert_to_docx(b: &Backend, path: &str) -> Option<Vec<u8>> {
    let soffice = libre_office(b)?;
    let out = scratch_dir("noter-lo-").ok()?;
    // Its own profile, so a LibreOffice already open does not block it.
    let profile = file_address(&join(&out, "profile"));
    let command: Vec<String> = vec![soffice, format!("-env:UserInstallation={profile}"), "--headless".into(), "--convert-to".into(), "docx".into(), "--outdir".into(), out.clone(), path.into()];
    let result = run(b, &command, RunOptions { timeout: Some(CONVERT_TIMEOUT), stdout: true, ..Default::default() });
    let target = join(&out, &format!("{}.docx", stem_of(&basename(path))));
    let bytes = if result.code == 0 && exists(&target) { std::fs::read(&target).ok() } else { None };
    let _ = std::fs::remove_dir_all(&out);
    bytes
}

/// `withScratch(bytes, name, fn)`: `fn` on the bytes written to a scratch file under the file's own name.
pub fn with_scratch<T>(bytes: &[u8], name: &str, f: impl FnOnce(&str) -> T) -> Result<T, String> {
    let dir = scratch_dir("noter-import-")?;
    let base = basename(name);
    let path = join(&dir, if base.is_empty() { "document" } else { &base });
    let outcome = jsfs::write_scratch(&path, bytes).map(|()| f(&path));
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

/* ------------------------------------------------------------------ *
 * PlantUML
 * ------------------------------------------------------------------ */

pub const PLANTUML_VERSION: &str = "1.2026.10";
const JAR_SHA256: &str = "e9bc9e6b2eb715e8c0c929f3dcb5fc1923be13f37599b09c293c66d354e88686";
const JAR_MB: u32 = 28;
const PLANTUML_TIMEOUT: Duration = Duration::from_secs(20);
const CACHE_LIMIT: usize = 200;
const RETRY_AFTER: Duration = Duration::from_secs(60);

fn jar_name() -> String {
    format!("plantuml-{PLANTUML_VERSION}.jar")
}

fn jar_url() -> String {
    format!("https://github.com/plantuml/plantuml/releases/download/v{PLANTUML_VERSION}/{}", jar_name())
}

/// `plantUmlJarPath()`: `NOTER_PLANTUML_JAR`, else the per-user tools folder.
pub fn plantuml_jar_path(b: &Backend) -> String {
    match env(b, "NOTER_PLANTUML_JAR").map(|v| crate::js::trim(&v).to_string()).filter(|v| !v.is_empty()) {
        Some(jar) => jar,
        None => join(&join(&cache_dir(b), "tools"), &jar_name()),
    }
}

/// `withStartEnd(source)`.
pub fn with_start_end(source: &str) -> (String, bool) {
    let starts = source.split(['\n', '\r', '\u{2028}', '\u{2029}']).any(|line| {
        let line = line.trim_start_matches(|c: char| crate::js::is_js_space(c));
        line.strip_prefix('@').and_then(|rest| rest.strip_prefix("start")).is_some_and(|rest| rest.chars().next().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_'))
    });
    if starts {
        (source.to_string(), false)
    } else {
        (format!("@startuml\n{source}\n@enduml\n"), true)
    }
}

/// `plantUmlCommand(jar, options)`.
pub fn plantuml_command(jar: &str, dark: bool, graphviz: bool) -> Vec<String> {
    let mut command: Vec<String> = ["java", "-Djava.awt.headless=true", "-DPLANTUML_SECURITY_PROFILE=SANDBOX", "-jar", jar, "--svg", "--pipe", "--disable-metadata", "--charset", "UTF-8"].iter().map(|s| s.to_string()).collect();
    if dark {
        command.push("--dark-mode".into());
    }
    if !graphviz {
        command.push("-Playout=smetana".into());
    }
    command
}

/// `plantUmlError(stderr, wrapped)`.
pub fn plantuml_error(stderr: &str, wrapped: bool) -> String {
    let lines: Vec<&str> = stderr.split('\n').map(crate::js::trim).filter(|line| !line.is_empty() && !line.starts_with("WARNING") && !line.starts_with("Picked up") && !line.starts_with("SLF4J")).collect();
    let error_line = |line: &str| -> Option<u64> {
        let lower = line.to_ascii_lowercase();
        let rest = lower.strip_prefix("error line ")?;
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if digits.is_empty() {
            None
        } else {
            digits.parse().ok().or(Some(u64::MAX))
        }
    };
    let at = lines.iter().find_map(|line| error_line(line));
    let words: Vec<&str> = lines.iter().copied().filter(|line| *line != "ERROR" && !line.chars().all(|c| c.is_ascii_digit()) && error_line(line).is_none()).collect();
    let joined = words.join(" ");
    let cut = jsfs::slice_units(&joined, 300);
    let what = if cut.is_empty() { "PlantUML could not read this diagram.".to_string() } else { cut };
    match at {
        None => what,
        Some(line) => {
            let line = line.saturating_sub(u64::from(wrapped)).max(1);
            format!("Line {line}: {what}")
        }
    }
}

/// The cache key: the theme and the source, hashed (`plantUmlKey`).
pub fn plantuml_key(source: &str, dark: bool) -> String {
    sha256_hex(format!("{}\n{source}", if dark { "dark" } else { "light" }).as_bytes())
}

#[derive(Default)]
struct PlantState {
    downloading: bool,
    failure: Option<(String, Instant)>,
    /// Least recently used first: (key, svg, message).
    cache: Vec<(String, Option<String>, String)>,
}

fn plant_state() -> &'static Mutex<PlantState> {
    static STATE: OnceLock<Mutex<PlantState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(PlantState::default()))
}

/// Renders run one at a time: each is a JVM.
fn plant_queue() -> &'static Mutex<()> {
    static QUEUE: OnceLock<Mutex<()>> = OnceLock::new();
    QUEUE.get_or_init(|| Mutex::new(()))
}

/// The pinned jar fetched with curl, checked against its SHA-256, moved into place.
fn download(b: &Backend, target: &str) -> Result<(), String> {
    filewrite::make_folder(&dirname(target))?;
    let part = format!("{target}.part");
    let outcome = (|| {
        let command: Vec<String> = vec!["curl".into(), "-sSL".into(), "-o".into(), part.clone(), "-w".into(), "%{http_code}".into(), jar_url()];
        let result = run(b, &command, RunOptions { stdout: true, timeout: Some(Duration::from_secs(600)), ..Default::default() });
        if let Some(error) = result.error {
            return Err(error);
        }
        let status = crate::js::trim(&result.stdout_text()).to_string();
        if result.code != 0 {
            let why = crate::js::trim(&result.stderr_text()).to_string();
            return Err(if why.is_empty() { format!("curl failed ({})", result.code) } else { why });
        }
        if status != "200" {
            return Err(format!("GitHub answered {status}"));
        }
        let bytes = std::fs::read(&part).map_err(|e| e.to_string())?;
        if sha256_hex(&bytes) != JAR_SHA256 {
            return Err("the download did not match PlantUML's published checksum".into());
        }
        std::fs::rename(&part, target).map_err(|e| jsfs::fs_error(&e, "rename", &part))
    })();
    let _ = std::fs::remove_file(&part);
    outcome
}

/// The answer of `renderPlantUml`: an SVG as PlantUML wrote it (the view sanitizes it), or why there is none.
pub struct PlantAnswer {
    pub svg: Option<String>,
    pub message: String,
    pub pending: bool,
}

fn remember(key: &str, svg: Option<String>, message: String) -> PlantAnswer {
    let mut state = plant_state().lock().unwrap();
    state.cache.retain(|(k, _, _)| k != key);
    state.cache.push((key.to_string(), svg.clone(), message.clone()));
    if state.cache.len() > CACHE_LIMIT {
        state.cache.remove(0);
    }
    PlantAnswer { svg, message, pending: false }
}

/// The jar's path if it is ready; else the download is started (once) and the answer says so.
fn jar_or_status(b: &Backend) -> Result<String, PlantAnswer> {
    let jar = plantuml_jar_path(b);
    if exists(&jar) {
        return Ok(jar);
    }
    if env(b, "NOTER_PLANTUML_JAR").is_some_and(|v| !crate::js::trim(&v).is_empty()) {
        return Err(PlantAnswer { svg: None, message: format!("NOTER_PLANTUML_JAR points at {jar}, which does not exist."), pending: false });
    }
    let mut state = plant_state().lock().unwrap();
    if let Some((message, at)) = &state.failure {
        if at.elapsed() < RETRY_AFTER {
            return Err(PlantAnswer { svg: None, message: message.clone(), pending: false });
        }
    }
    if !state.downloading {
        state.failure = None;
        state.downloading = true;
        // The download needs the host's PATH and home only: a copy of what it reads.
        let config = b.config.clone();
        let vars = b.env.clone();
        let target = jar.clone();
        std::thread::spawn(move || {
            let mut worker = Backend::new(config, Box::new(super::super::RecordingHost::default()));
            worker.env = vars;
            let outcome = download(&worker, &target);
            let mut state = plant_state().lock().unwrap();
            if let Err(why) = outcome {
                state.failure = Some((format!("Could not download PlantUML {PLANTUML_VERSION}: {why}. It is tried again in a minute; or save {} as {target}.", jar_url()), Instant::now()));
            }
            state.downloading = false;
        });
    }
    Err(PlantAnswer {
        svg: None,
        pending: true,
        message: format!("Downloading PlantUML {PLANTUML_VERSION} (about {JAR_MB} MB, once) from GitHub… Only the program is downloaded: diagrams are drawn on this computer."),
    })
}

/// One render: (svg, message, cacheable).
fn render_once(b: &Backend, jar: &str, source: &str, dark: bool) -> (Option<String>, String, bool) {
    let (text, wrapped) = with_start_end(source);
    let command = plantuml_command(jar, dark, which(b, "dot").is_some());
    let _turn = plant_queue().lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let result = run(b, &command, RunOptions { timeout: Some(PLANTUML_TIMEOUT), env: vec![("PLANTUML_SECURITY_PROFILE".into(), "SANDBOX".into())], stdin: Some(text.into_bytes()), stdout: true });
    if let Some(error) = result.error {
        return (None, error, false);
    }
    if result.timed_out {
        return (None, format!("PlantUML took longer than {} s and was stopped.", PLANTUML_TIMEOUT.as_secs()), false);
    }
    if result.code != 0 {
        // 200 is "a syntax error": the same source always fails the same way.
        return (None, plantuml_error(&result.stderr_text(), wrapped), result.code == 200);
    }
    let stdout = result.stdout_text();
    // `stdout.slice(stdout.indexOf("<svg"))`: from the end's last character when there is none.
    let svg = match stdout.find("<svg") {
        Some(at) => stdout[at..].to_string(),
        None => stdout.chars().last().map(String::from).unwrap_or_default(),
    };
    (Some(svg), String::new(), true)
}

/// `renderPlantUml(source, dark)`, its SVG not yet sanitized (shared/requests.ts does that).
pub fn render_plantuml(b: &Backend, source: &str, dark: bool) -> PlantAnswer {
    if crate::js::trim(source).is_empty() {
        return PlantAnswer { svg: None, message: String::new(), pending: false };
    }
    let key = plantuml_key(source, dark);
    let hit = plant_state().lock().unwrap().cache.iter().find(|(k, _, _)| *k == key).map(|(_, svg, message)| (svg.clone(), message.clone()));
    if let Some((svg, message)) = hit {
        return remember(&key, svg, message);
    }
    if which(b, "java").is_none() {
        return PlantAnswer {
            svg: None,
            pending: false,
            message: "PlantUML needs Java 11 or later: install `default-jre` (Debian, Ubuntu) or a JDK from adoptium.net, then edit the diagram to draw it again.".into(),
        };
    }
    let jar = match jar_or_status(b) {
        Ok(jar) => jar,
        Err(answer) => return answer,
    };
    let (svg, message, cacheable) = render_once(b, &jar, source, dark);
    if cacheable {
        remember(&key, svg, message)
    } else {
        PlantAnswer { svg, message, pending: false }
    }
}

/* ------------------------------------------------------------------ *
 * SHA-256 (the jar's checksum, the cache key)
 * ------------------------------------------------------------------ */

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa,
    0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
    0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut message = data.to_vec();
    let bits = (data.len() as u64).wrapping_mul(8);
    message.push(0x80);
    while message.len() % 64 != 56 {
        message.push(0);
    }
    message.extend_from_slice(&bits.to_be_bytes());
    for chunk in message.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, value) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(value);
        }
    }
    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[4 * i..4 * i + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

pub fn sha256_hex(data: &[u8]) -> String {
    sha256(data).iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rpc::{Config, RecordingHost};

    fn backend(env: &[(&str, &str)]) -> Backend {
        let home = std::env::temp_dir().join(format!("noter-wp3tools-{}", now_base36()));
        std::fs::create_dir_all(&home).unwrap();
        let config = Config { home: home.to_string_lossy().into(), cwd: home.to_string_lossy().into(), user_name: "me".into(), ..Default::default() };
        let mut backend = Backend::new(config, Box::new(RecordingHost::default()));
        backend.env = env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        backend
    }

    #[test]
    fn sha256_of_known_texts() {
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(sha256_hex(&[b'a'; 1000]), "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
    }

    #[test]
    fn a_program_not_on_the_path_is_named_as_bun_names_it() {
        let b = backend(&[("PATH", "/nonexistent-dir")]);
        assert!(which(&b, "sh").is_none());
        let result = run(&b, &["sh".into(), "-c".into(), "true".into()], RunOptions::default());
        assert_eq!(result.code, -1);
        assert_eq!(result.error.as_deref(), Some("Executable not found in $PATH: \"sh\""));
        let result = run(&b, &["/nonexistent-dir/x".into()], RunOptions::default());
        assert_eq!(result.error.as_deref(), Some("ENOENT: no such file or directory, posix_spawn '/nonexistent-dir/x'"));
    }

    #[test]
    fn output_stdin_codes_and_timeouts() {
        let b = backend(&[]);
        let sh = |script: &str| vec!["sh".to_string(), "-c".to_string(), script.to_string()];
        let result = run(&b, &sh("cat; echo oops >&2; exit 3"), RunOptions { stdin: Some(b"in".to_vec()), stdout: true, ..Default::default() });
        assert_eq!((result.code, result.stdout_text().as_str(), result.stderr_text().as_str()), (3, "in", "oops\n"));
        let started = Instant::now();
        let result = run(&b, &sh("sleep 5"), RunOptions { timeout: Some(Duration::from_millis(200)), ..Default::default() });
        assert!(result.timed_out);
        assert_eq!(result.code, if cfg!(windows) { 1 } else { 143 }); // SIGTERM; Windows has no signals
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn plantuml_helpers_as_the_script() {
        assert_eq!(with_start_end("a -> b").0, "@startuml\na -> b\n@enduml\n");
        assert!(!with_start_end("  @startmindmap\n* a").1);
        assert!(with_start_end("@start").1);
        assert_eq!(plantuml_error("ERROR\n2\nSyntax Error? (Assumed diagram type: sequence)\nError line 2 in standard input\n", true), "Line 1: Syntax Error? (Assumed diagram type: sequence)");
        assert_eq!(plantuml_error("WARNING: x\n", false), "PlantUML could not read this diagram.");
        assert_eq!(plantuml_command("/j.jar", true, false).join(" "), "java -Djava.awt.headless=true -DPLANTUML_SECURITY_PROFILE=SANDBOX -jar /j.jar --svg --pipe --disable-metadata --charset UTF-8 --dark-mode -Playout=smetana");
        assert_eq!(plantuml_key("a", false), sha256_hex(b"light\na"));
    }

    #[test]
    fn plantuml_without_java_or_with_a_missing_jar_says_why() {
        let b = backend(&[("PATH", "/nonexistent-dir")]);
        assert!(render_plantuml(&b, "a -> b", false).message.starts_with("PlantUML needs Java 11"));
        assert_eq!(render_plantuml(&b, "  ", false).message, "");
        let b = backend(&[("NOTER_PLANTUML_JAR", "/nonexistent/p.jar")]);
        if which(&b, "java").is_some() {
            assert_eq!(render_plantuml(&b, "x -> y", true).message, "NOTER_PLANTUML_JAR points at /nonexistent/p.jar, which does not exist.");
        }
    }

    #[test]
    fn stems_as_stem_of_makes_them() {
        assert_eq!(stem_of("Report.final.docx"), "Report.final");
        assert_eq!(stem_of("dir/x.pdf"), "x");
        assert_eq!(stem_of(".docx"), ".docx");
        assert_eq!(stem_of("noext"), "noext");
        assert_eq!(stem_of("a."), "a.");
        assert_eq!(stem_of(""), "Imported");
    }

    #[test]
    fn pdf_and_mpxj_without_their_tools_say_why() {
        let b = backend(&[("PATH", "/nonexistent-dir")]);
        let out = std::env::temp_dir().join(format!("noter-wp3-pdf-{}", now_base36()));
        let target = out.join("x.pdf").to_string_lossy().into_owned();
        assert_eq!(write_pdf(&b, "<p>x</p>", &target, "", Existing::Refuse).unwrap_err(), "Could not write the PDF. Executable not found in $PATH: \"weasyprint\"");
        assert_eq!(convert_with_mpxj(&b, "/x/plan.mpp").unwrap_err(), "Reading this kind of file needs tools/mpp, which is not next to the app.");
        let _ = std::fs::remove_dir_all(out);
    }

    #[cfg(unix)]
    /// An app folder whose bundled tools fail: WeasyPrint with four lines on stderr, the .mpp reader by exit code.
    fn failing_app() -> (Backend, String) {
        use std::os::unix::fs::PermissionsExt;
        let app = std::env::temp_dir().join(format!("noter-wp3-failing-{}", now_base36())).to_string_lossy().into_owned();
        let script = |path: &str, text: &str| {
            std::fs::create_dir_all(dirname(path)).unwrap();
            std::fs::write(path, text).unwrap();
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        script(&join(&app, "tools/pdf/pyproject.toml"), "");
        script(&join(&app, "tools/pdf/.venv/bin/weasyprint"), "#!/bin/sh\necho one >&2; echo two >&2; echo three >&2; echo four >&2; exit 1\n");
        script(&join(&app, "tools/mpp/convert.py"), "");
        script(&join(&app, "tools/mpp/.venv/bin/python"), "#!/bin/sh\ncase \"$3\" in *three*) echo 'WARNING: x' >&2; echo 'No Java: install it.' >&2; exit 3;; *) echo 'Log4j chatter' >&2; echo 'MPXJ failed.' >&2; exit 1;; esac\n");
        // Only the shell's own folder on the PATH: no uv, no WeasyPrint.
        let mut b = backend(&[("PATH", "/usr/bin/nonexistent:/bin")]);
        b.config.cwd = app.clone();
        if which(&b, "uv").is_some() || which(&b, "weasyprint").is_some() {
            b.env.insert("PATH".into(), "/nonexistent-dir".into());
        }
        (b, app)
    }

    #[cfg(unix)]
    #[test]
    fn failing_tools_say_why_as_the_script_does() {
        let (b, app) = failing_app();
        let target = join(&app, "out/x.pdf");
        // WeasyPrint's last three lines, then uv and the system's WeasyPrint missing: the last reason wins.
        let error = write_pdf(&b, "<p>x</p>", &target, "", Existing::Refuse).unwrap_err();
        assert_eq!(error, "Could not write the PDF. Executable not found in $PATH: \"weasyprint\"");
        // The reader failed, then uv was not there.
        assert_eq!(convert_with_mpxj(&b, "/x/plan.mpp").unwrap_err(), "Could not read plan.mpp. Executable not found in $PATH: \"uv\"");
        // Code 3 (no Java): said at once, chatter left out.
        assert_eq!(convert_with_mpxj(&b, "/x/three.mpp").unwrap_err(), "No Java: install it.");
        let _ = std::fs::remove_dir_all(app);
    }
}
