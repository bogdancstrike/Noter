//! Noter's document renderer: blocks and pages as the HTML a saved note
//! and a published site carry (a port of src/shared/blocks.ts and the
//! parts of src/shared/richtext.ts it uses).

pub mod blocks;
pub mod js;
pub mod model;
pub mod sanitize;

#[cfg(test)]
mod tests;
