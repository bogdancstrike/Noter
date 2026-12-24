use super::*;

fn sh(script: &str, limit: Duration) -> Ended {
    let mut command = Command::new("sh");
    command.args(["-c", script]).stdout(Stdio::piped()).stderr(Stdio::piped());
    run(command, None, limit).expect("sh runs")
}

fn number(bytes: &[u8]) -> i32 {
    String::from_utf8_lossy(bytes).trim().parse().expect("a process number")
}

/// Whether a process is still there (one that ended and waits to be collected is not).
fn alive(pid: i32) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| !stat.contains(") Z "))
}

const SOON: Duration = Duration::from_millis(200);

#[test]
fn a_program_that_ends_gives_its_code_and_output() {
    let ended = sh("echo out; echo err >&2; exit 3", Duration::from_secs(20));
    assert_eq!((ended.code, ended.timed_out), (3, false));
    assert_eq!((ended.stdout.as_slice(), ended.stderr.as_slice()), (&b"out\n"[..], &b"err\n"[..]));
}

#[cfg(target_os = "linux")]
#[test]
fn a_program_that_never_ends_is_gone_with_what_it_started() {
    let started = Instant::now();
    // Neither the shell nor the one it starts listens to SIGTERM.
    let ended = sh("trap '' TERM; sh -c \"trap '' TERM; while :; do sleep 0.1; done\" & echo $!; while :; do sleep 0.1; done", SOON);
    assert!(ended.timed_out);
    assert_eq!(ended.code, 128 + libc::SIGKILL);
    assert!(started.elapsed() < CHILD_GRACE * 5, "{:?}", started.elapsed());
    let grandchild = number(&ended.stdout);
    assert!(wait_until(Instant::now() + Duration::from_secs(5), || !alive(grandchild)), "{grandchild} still runs");
}

#[test]
fn a_program_asked_to_stop_may_stop_by_itself() {
    let started = Instant::now();
    let ended = sh("sleep 60", SOON);
    assert_eq!((ended.code, ended.timed_out), (128 + libc::SIGTERM, true));
    assert!(started.elapsed() < Duration::from_secs(2));
}

#[test]
fn a_pipe_held_open_after_the_end_is_not_waited_for() {
    let started = Instant::now();
    let ended = sh("sleep 60 & echo done", SOON);
    assert_eq!((ended.code, ended.timed_out, ended.stdout.as_slice()), (0, false, &b"done\n"[..]));
    assert!(started.elapsed() < Duration::from_secs(10));
}

/// The group that is signalled is the program's, and the app is not in it.
#[test]
fn the_app_is_not_in_the_programs_group() {
    let ended = sh("ps -o pgid= -p $$; echo $$", Duration::from_secs(20));
    let text = String::from_utf8(ended.stdout).expect("text");
    let numbers: Vec<i32> = text.split_whitespace().map(|word| word.parse().expect("a number")).collect();
    assert_eq!(numbers[0], numbers[1], "it leads its group");
    // SAFETY: a plain call.
    assert_ne!(numbers[0], unsafe { libc::getpgrp() });
}
