//! `workspace-mcp` binary: serves MCP over stdio.
//!
//! stdout carries only MCP JSON-RPC messages; diagnostics go to stderr.

#![forbid(unsafe_code)]

use std::process::ExitCode;

use rmcp::ServiceExt;
use rmcp::transport::stdio;
use workspace_mcp::{Config, HttpApi, WorkspaceMcp};

const USAGE: &str = "workspace-mcp: local stdio MCP server for Workspace

Environment:
  WORKSPACE_API_KEY        workspace API key from Settings -> API keys (required)
  WORKSPACE_ID             workspace UUID the key belongs to (required)
  WORKSPACE_API_URL        API origin (default http://127.0.0.1:8787; https required for non-loopback hosts)
  WORKSPACE_MCP_READ_ONLY  1 or true to disable write tools (default false)";

#[tokio::main]
async fn main() -> ExitCode {
    if std::env::args()
        .skip(1)
        .any(|arg| arg == "--help" || arg == "-h")
    {
        eprintln!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    if std::env::args()
        .skip(1)
        .any(|arg| arg == "--version" || arg == "-V")
    {
        eprintln!("workspace-mcp {}", env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }

    let config = match Config::from_env() {
        Ok(config) => config,
        Err(err) => {
            eprintln!("workspace-mcp: configuration error: {err}\n\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let api = match HttpApi::new(&config) {
        Ok(api) => api,
        Err(err) => {
            eprintln!("workspace-mcp: {err}");
            return ExitCode::FAILURE;
        }
    };

    let server = WorkspaceMcp::new(api, config.read_only);
    eprintln!(
        "workspace-mcp: serving workspace {} via {} ({})",
        config.workspace_id,
        config.api_url,
        if config.read_only {
            "read-only"
        } else {
            "read-write"
        }
    );

    let running = match server.serve(stdio()).await {
        Ok(running) => running,
        Err(err) => {
            eprintln!("workspace-mcp: failed to start MCP session: {err}");
            return ExitCode::FAILURE;
        }
    };
    match running.waiting().await {
        Ok(_) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("workspace-mcp: session ended with error: {err}");
            ExitCode::FAILURE
        }
    }
}
