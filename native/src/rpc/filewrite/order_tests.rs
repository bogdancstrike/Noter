use super::super::fresh::put_new;
use super::super::{asked, put, save, write, Existing, Written, OVERTAKEN};
use super::*;
use std::io::Write as _;

fn folder(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("noter-order-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A save made by another request, from beginning to end.
fn meanwhile(path: &str, text: &str, existing: Existing) {
    std::thread::scope(|scope| scope.spawn(|| assert_eq!(write(path, text.as_bytes(), existing), Ok(Written::Done))).join().unwrap());
}

#[test]
fn an_older_save_that_hung_does_not_land_over_a_later_one() {
    let dir = folder("hung");
    let path = dir.join("N.md").to_string_lossy().into_owned();
    for (there, existing) in [(true, Existing::Replace), (false, Existing::Refuse)] {
        let _ = std::fs::remove_file(&path);
        if there {
            std::fs::write(&path, "first").unwrap();
        }
        let hung = put(Path::new(&path), true, &|file| {
            file.write_all(b"older")?;
            meanwhile(&path, "newer", existing);
            Ok(())
        });
        assert!(is_overtaken(&hung.unwrap_err()));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "newer");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no temporary file is left");
    }
    // One asked for since is not held back by any of it.
    save(&path, b"last").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "last");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_request_is_as_old_as_its_beginning_and_holds_back_only_the_file_a_later_one_wrote() {
    let dir = folder("request");
    let (path, other) = (dir.join("N.md").to_string_lossy().into_owned(), dir.join("O.md").to_string_lossy().into_owned());
    std::fs::write(&path, "first").unwrap();
    #[cfg(unix)]
    let through_a_link = {
        std::os::unix::fs::symlink(&dir, dir.join("link")).unwrap();
        dir.join("link/N.md").to_string_lossy().into_owned()
    };
    #[cfg(not(unix))]
    let through_a_link = path.clone();
    {
        let _asked = asked();
        meanwhile(&through_a_link, "newer", Existing::Replace);
        assert_eq!(save(&path, b"older"), Err(OVERTAKEN.to_string()));
        // Written in place, as a file with a second name is.
        std::fs::hard_link(&path, dir.join("second name")).unwrap();
        assert_eq!(save(&path, b"older"), Err(OVERTAKEN.to_string()));
        assert_eq!(save(&other, b"beside"), Ok(()));
    }
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "newer");
    save(&path, b"the next request").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "the next request");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_write_that_failed_holds_nothing_back() {
    let dir = folder("failed");
    let path = dir.join("N.md").to_string_lossy().into_owned();
    let _asked = asked();
    std::thread::scope(|scope| {
        scope.spawn(|| put(Path::new(&path), true, &|_| Err(io::Error::other("no"))).unwrap_err());
    });
    assert_eq!(save(&path, b"older"), Ok(()));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_later_write_that_found_the_name_taken_holds_nothing_back() {
    let dir = folder("taken");
    let path = dir.join("N.md").to_string_lossy().into_owned();
    let _asked = asked();
    let later = std::thread::scope(|scope| {
        let look = || {
            put_new(Path::new(&path), &|file| {
                file.write_all(b"later")?;
                std::fs::write(&path, "another program's")
            })
        };
        scope.spawn(look).join().unwrap()
    });
    assert_eq!(later.unwrap(), Written::Taken);
    assert_eq!(save(&path, b"the person's"), Ok(()));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_older_write_to_a_free_name_is_told_that_it_is_taken_not_that_it_is_old() {
    let dir = folder("free");
    let path = dir.join("N.md").to_string_lossy().into_owned();
    let _asked = asked();
    meanwhile(&path, "newer", Existing::Refuse);
    assert_eq!(write(&path, b"another note", Existing::Refuse), Ok(Written::Taken));
    let _ = std::fs::remove_dir_all(&dir);
}
