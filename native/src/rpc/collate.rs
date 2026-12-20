//! The two orders the Bun handlers sort names in, with ICU's root
//! collation as JavaScriptCore's `Intl` has it (English and most locales
//! use the root order unchanged):
//!
//! - [`locale_compare`]: `a.localeCompare(b)` (tertiary strength);
//! - [`name_order`]: `new Intl.Collator(undefined, { numeric: true,
//!   sensitivity: "base" })` (bun/vaultwalk.ts `NAME_ORDER`).

use icu_collator::options::{CollatorOptions, Strength};
use icu_collator::preferences::CollationNumericOrdering;
use icu_collator::{CollatorBorrowed, CollatorPreferences};
use std::cmp::Ordering;
use std::sync::OnceLock;

fn tertiary() -> &'static CollatorBorrowed<'static> {
    static C: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    C.get_or_init(|| CollatorBorrowed::try_new(CollatorPreferences::default(), CollatorOptions::default()).expect("the root collation is built in"))
}

fn numeric_base() -> &'static CollatorBorrowed<'static> {
    static C: OnceLock<CollatorBorrowed<'static>> = OnceLock::new();
    C.get_or_init(|| {
        let mut prefs = CollatorPreferences::default();
        prefs.numeric_ordering = Some(CollationNumericOrdering::True);
        let mut options = CollatorOptions::default();
        options.strength = Some(Strength::Primary);
        CollatorBorrowed::try_new(prefs, options).expect("the root collation is built in")
    })
}

/// `a.localeCompare(b)`.
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    tertiary().compare(a, b)
}

/// `NAME_ORDER.compare(a, b)`.
pub fn name_order(a: &str, b: &str) -> Ordering {
    numeric_base().compare(a, b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_as_javascript_does() {
        let mut names = vec!["item 10.md", "Item 2.md", "ITEM 1.MD", "b", "a", "Ä"];
        names.sort_by(|a, b| name_order(a, b));
        assert_eq!(names, ["a", "Ä", "b", "ITEM 1.MD", "Item 2.md", "item 10.md"]);
        let mut names = vec!["b", "B", "a", "_x", "10", "9"];
        names.sort_by(|a, b| locale_compare(a, b));
        assert_eq!(names, ["_x", "10", "9", "a", "b", "B"]);
    }
}
