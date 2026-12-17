#![allow(clippy::expect_used, clippy::unwrap_used)] // Test helpers fail loudly by design.

//! Contract tests against shared JSON fixtures in `tests/fixtures/domain`.
//! The same fixtures are intended for the WASM and TypeScript boundaries.

use serde_json::Value;
use workspace_core::{Folder, Note, Project, Workspace};

const FOLDER: &str = include_str!("../../../tests/fixtures/domain/folder.v1.json");
const NOTE: &str = include_str!("../../../tests/fixtures/domain/note.v1.json");
const PROJECT: &str = include_str!("../../../tests/fixtures/domain/project.v1.json");
const WORKSPACE: &str = include_str!("../../../tests/fixtures/domain/workspace.v1.json");
const INVALID_PROJECTS: &str =
    include_str!("../../../tests/fixtures/domain/invalid-project.v1.json");
const INVALID_NOTES: &str = include_str!("../../../tests/fixtures/domain/invalid-note.v1.json");

fn round_trip<T: serde::de::DeserializeOwned + serde::Serialize>(fixture: &str) {
    let parsed: T = serde_json::from_str(fixture).expect("fixture must deserialize");
    let reserialized = serde_json::to_value(&parsed).expect("entity must serialize");
    let original: Value = serde_json::from_str(fixture).expect("fixture must be JSON");
    assert_eq!(reserialized, original, "serialized form must be stable");
}

#[test]
fn folder_fixture_round_trips() {
    round_trip::<Folder>(FOLDER);
}

#[test]
fn note_fixture_round_trips() {
    round_trip::<Note>(NOTE);
}

#[test]
fn project_fixture_round_trips() {
    round_trip::<Project>(PROJECT);
}

#[test]
fn workspace_fixture_round_trips() {
    round_trip::<Workspace>(WORKSPACE);
}

#[test]
fn invalid_project_fixtures_are_rejected() {
    let cases: Vec<Value> = serde_json::from_str(INVALID_PROJECTS).expect("fixture list");
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["case"].as_str().unwrap_or("<unnamed>");
        let result = serde_json::from_value::<Project>(case["value"].clone());
        assert!(result.is_err(), "case `{name}` must be rejected");
    }
}

#[test]
fn invalid_note_fixtures_are_rejected() {
    let cases: Vec<Value> = serde_json::from_str(INVALID_NOTES).expect("fixture list");
    assert!(!cases.is_empty());
    for case in cases {
        let name = case["case"].as_str().unwrap_or("<unnamed>");
        let result = serde_json::from_value::<Note>(case["value"].clone());
        assert!(result.is_err(), "case `{name}` must be rejected");
    }
}
