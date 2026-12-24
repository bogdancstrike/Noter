//! What one request may cost, in one place (docs/adr/0002-low-resource-use.md, rule 4). A
//! limit that is hit is told to the person; it never ends the app.

use std::time::Duration;

/// Steps back one try of a pattern may take (look-around and back-references: pattern/bounded.rs).
pub const PATTERN_STEPS: usize = 1_000_000;
/// How long such a pattern may work on one note, and on all of them; the notes left are told.
pub const PATTERN_NOTE: Duration = Duration::from_secs(1);
pub const PATTERN_SEARCH: Duration = Duration::from_secs(20);
