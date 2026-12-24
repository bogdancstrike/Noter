//! What one request may cost, in one place (docs/adr/0002-low-resource-use.md, rule 4). A
//! limit that is hit is told to the person; it never ends the app.

use std::time::Duration;

/// Steps back one try of a pattern may take (look-around and back-references: pattern/bounded.rs).
pub const PATTERN_STEPS: usize = 1_000_000;
/// How long such a pattern may work on one note, and on all of them; the notes left are told.
pub const PATTERN_NOTE: Duration = Duration::from_secs(1);
pub const PATTERN_SEARCH: Duration = Duration::from_secs(20);

/// How long another program may run: a document or project file converted.
pub const CHILD: Duration = Duration::from_secs(90);
/// The page printed as PDF (it also fetches the page's pictures).
pub const PDF_EXPORT: Duration = Duration::from_secs(120);
/// An old Word file's bare text, and a PDF's.
pub const CATDOC: Duration = Duration::from_secs(30);
pub const PDFTOTEXT: Duration = Duration::from_secs(60);
/// A diagram drawn, and PlantUML's own program downloaded (once).
pub const PLANTUML: Duration = Duration::from_secs(20);
pub const DOWNLOAD: Duration = Duration::from_secs(600);
/// A question to the desktop (light or dark).
pub const DESKTOP: Duration = Duration::from_secs(5);
/// Between asking a program to stop and killing it.
pub const CHILD_GRACE: Duration = Duration::from_secs(2);

/// How deep the elements of a Word or Excel part may nest, and the arrays of a PDF's page.
pub const XML_DEPTH: usize = 256;
pub const PDF_DEPTH: usize = 100;
/// The elements and attributes one part may have: each takes many times its own few bytes.
pub const XML_PARTS: usize = 20_000_000;
/// What is kept of a table, and of all the tables of one file.
pub const ROWS: usize = 2_000;
pub const COLUMNS: usize = 100;
pub const CELLS: usize = 200_000;
/// The bytes a file may unpack to.
pub const INFLATED: usize = 256 << 20;
