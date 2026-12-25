//! Pure domain logic for StudyNexus Desktop.
//!
//! This crate intentionally has zero dependencies on Tauri or SQLite so every
//! domain rule can be unit-tested deterministically against golden fixtures.

pub mod calendar;
pub mod parser;
pub mod quotes;
pub mod repeat;
pub mod stats;
pub mod streak;
pub mod timer;
mod windows_zones;
