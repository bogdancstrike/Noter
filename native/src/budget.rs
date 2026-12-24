//! How many bytes one opened file may become: a small file can unpack to more than the
//! computer has (limits.rs `INFLATED`). Counted as they are made, from any thread.

use crate::js::Fallible;
use crate::limits;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Bytes left, and one: 0 is a budget that was passed.
pub struct Budget(AtomicUsize);

impl Budget {
    pub fn of(bytes: usize) -> Budget {
        Budget(AtomicUsize::new(bytes + 1))
    }

    /// One file's.
    pub fn file() -> Budget {
        Budget::of(limits::INFLATED)
    }

    /// `bytes` more. Past the end this fails, and so does every later call, one for none too.
    pub fn take(&self, bytes: usize) -> Fallible<()> {
        let taken = self.0.try_update(Ordering::Relaxed, Ordering::Relaxed, |left| left.checked_sub(bytes).filter(|left| *left > 0));
        if taken.is_err() {
            self.0.store(0, Ordering::Relaxed);
            return Err(too_big());
        }
        Ok(())
    }
}

pub fn too_big() -> String {
    format!("It is too big when unpacked (over {} MB).", limits::INFLATED >> 20)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_budget_once_passed_stays_spent() {
        let budget = Budget::of(10);
        budget.take(10).unwrap();
        budget.take(0).unwrap();
        assert_eq!(budget.take(1).unwrap_err(), "It is too big when unpacked (over 256 MB).");
        let budget = Budget::of(10);
        assert!(budget.take(11).is_err());
        assert!(budget.take(0).is_err());
    }
}
