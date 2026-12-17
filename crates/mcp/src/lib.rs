//! Local stdio MCP server for Workspace.
//!
//! Exposes a small set of scoped tools (list/search/read notes, projects and
//! tasks; create notes and tasks; update tasks) that call the centralized
//! `/api/v1` REST API with a workspace API key. It holds no data of its own
//! and never accesses D1, R2 or SQLite directly.

#![forbid(unsafe_code)]

pub mod api;
pub mod config;
pub mod tools;

pub use api::{ApiError, HttpApi, NotePatch, TaskPatch, WorkspaceApi};
pub use config::{Config, ConfigError};
pub use tools::WorkspaceMcp;
