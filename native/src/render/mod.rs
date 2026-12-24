//! JavaScript's string semantics and Noter's HTML sanitiser in Rust (a
//! port of the parts of src/shared/richtext.ts the note reader needs),
//! for the note reader (native/src/note/).

pub mod js;
pub mod plain;
pub mod sanitize;
pub mod tags;

#[cfg(test)]
mod tests;
