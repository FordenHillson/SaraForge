pub mod atlas;
pub mod batch;
pub mod bridge;
pub mod coverage;
pub mod error;
pub mod font_io;
pub mod glyph_convert;
pub mod merge;
pub mod metrics;
pub mod preview;
pub mod project;
pub mod slots;
pub mod template_sheet;
pub mod thai;

pub fn engine_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}
