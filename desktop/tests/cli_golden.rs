//! `noter-tauri --cli` against test/fixtures/cli-golden.json: for each case,
//! the files before, the arguments, and what the old TypeScript `noter`
//! (src/cli/noter.ts, retired once this port matched it) printed, wrote and
//! exited with. `/__DIR__` in the fixture stands for the case's own folder,
//! which is also $HOME's parent.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const DIR: &str = "/__DIR__";

fn tree(dir: &Path) -> BTreeMap<String, String> {
    fn walk(root: &Path, at: &Path, out: &mut BTreeMap<String, String>) {
        let Ok(entries) = fs::read_dir(at) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.insert(rel, fs::read_to_string(&path).unwrap());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(dir, dir, &mut out);
    out
}

#[test]
fn cli_matches_the_golden_outputs() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let text = fs::read_to_string(repo.join("test/fixtures/cli-golden.json")).unwrap();
    let cases: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap();
    assert_eq!(cases.len(), 24);
    // Outside any checkout: `--builtin` must not find this repo by walking up.
    let root: PathBuf = std::env::temp_dir().join(format!("noter-cli-golden-{}", std::process::id()));
    let mut failures = Vec::new();
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let dir = root.join(name.chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect::<String>());
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let d = noter_native::rpc::jsfs::from_os(&dir);
        let put = |s: &str| s.replace(DIR, &d);
        let take = |s: &str| s.replace(&d, DIR);
        for (rel, body) in case["before"].as_object().unwrap() {
            let file = dir.join(rel);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, put(body.as_str().unwrap())).unwrap();
        }
        let args: Vec<String> = case["args"].as_array().unwrap().iter().map(|a| put(a.as_str().unwrap())).collect();
        let run = Command::new(env!("CARGO_BIN_EXE_noter-tauri"))
            .arg("--cli")
            .args(&args)
            .current_dir(&dir)
            .env("HOME", dir.join("home"))
            .env("USERPROFILE", dir.join("home"))
            .env("NOTER_PLUGINS_DIR", "")
            .output()
            .unwrap();
        let after: BTreeMap<String, String> = tree(&dir).into_iter().map(|(k, v)| (k, take(&v))).collect();
        let want: BTreeMap<String, String> =
            case["after"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string())).collect();
        let got = (run.status.code().unwrap_or(-1) as i64, take(&String::from_utf8_lossy(&run.stdout)), take(&String::from_utf8_lossy(&run.stderr)));
        let expected = (case["code"].as_i64().unwrap(), case["out"].as_str().unwrap().to_string(), case["err"].as_str().unwrap().to_string());
        if got != expected || after != want {
            failures.push(format!("{name}:\n  got  {got:?}\n  want {expected:?}\n  files equal: {}", after == want));
        }
    }
    let _ = fs::remove_dir_all(&root);
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
