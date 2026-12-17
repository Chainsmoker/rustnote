//! Thin Tauri 2 shell around the shared React frontend.
//!
//! Responsibilities: window lifecycle and native OS capabilities (`runtime_info`,
//! and later secure storage / OS integrations). Backend persistence and business
//! rules live in the centralized Rust API (`crates/worker` + `crates/core`);
//! Tauri never duplicates backend routes. See ADR 0005 and ADR 0007.

#![forbid(unsafe_code)]

use serde::Serialize;
use tauri::{AppHandle, Runtime};

/// Wire format of `runtime_info`. Mirrored and validated on the TypeScript
/// side (`packages/platform/src/native.ts`); both sides are checked against
/// `tests/fixtures/contract/runtime-info.v1.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RuntimeInfo {
    pub app_version: String,
    pub os: &'static str,
    pub arch: &'static str,
    pub core_contract_version: &'static str,
}

impl RuntimeInfo {
    fn current(app_version: String) -> Self {
        Self {
            app_version,
            os: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            core_contract_version: workspace_core::CONTRACT_VERSION,
        }
    }
}

/// Reports host facts for diagnostics. Takes no input, exposes no secrets
/// or filesystem paths.
#[tauri::command]
fn runtime_info<R: Runtime>(app: AppHandle<R>) -> RuntimeInfo {
    RuntimeInfo::current(app.package_info().version.to_string())
}

/// Builds and runs the desktop application.
pub fn run() {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![runtime_info])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        // Nothing to recover at this level; report and exit non-zero.
        eprintln!("workspace: failed to run the application: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../../../../tests/fixtures/contract/runtime-info.v1.json");

    #[test]
    fn runtime_info_matches_contract_fixture() {
        let info = RuntimeInfo {
            app_version: "0.0.0".into(),
            os: "linux",
            arch: "x86_64",
            core_contract_version: workspace_core::CONTRACT_VERSION,
        };
        let expected: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
        assert_eq!(serde_json::to_value(&info).unwrap(), expected);
    }

    #[test]
    fn runtime_info_reports_compile_target() {
        let info = RuntimeInfo::current("1.2.3".into());
        assert_eq!(info.app_version, "1.2.3");
        assert_eq!(info.os, std::env::consts::OS);
        assert!(!info.core_contract_version.is_empty());
    }
}
