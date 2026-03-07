//! LSP proxy module — manages external language server processes
//! and merges their results with internal analysis.

pub mod config;
pub mod client;
pub mod manager;
pub mod merge;

pub use manager::LspProxyManager;
