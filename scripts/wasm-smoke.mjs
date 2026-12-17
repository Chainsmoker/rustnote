// Smoke test for the browser WASM spike: loads the wasm-bindgen output
// (generated with `--target nodejs`) and checks the domain boundary.
// Usage: node scripts/wasm-smoke.mjs <wasm-bindgen-out-dir>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const outDir = process.argv[2];
if (!outDir) {
  console.error("usage: node scripts/wasm-smoke.mjs <wasm-bindgen-out-dir>");
  process.exit(2);
}

const require = createRequire(import.meta.url);
const wasm = require(resolve(outDir, "workspace_wasm.js"));

assert.equal(wasm.contractVersion(), "0.1.0");

const ok = JSON.parse(wasm.validateProjectDraft(JSON.stringify({ name: "  Roadmap  " })));
assert.deepEqual(ok, { ok: true, value: { name: "Roadmap", description_md: "" } });

const invalid = JSON.parse(wasm.validateProjectDraft(JSON.stringify({ name: "" })));
assert.equal(invalid.ok, false);
assert.equal(invalid.error.kind, "validation");
assert.equal(invalid.error.errors[0].field, "name");
assert.equal(invalid.error.errors[0].error.code, "empty");

const malformed = JSON.parse(wasm.validateProjectDraft("{"));
assert.equal(malformed.error.kind, "malformed_input");

// Shared fixture: project name in the domain fixture must validate in WASM too.
const fixture = JSON.parse(
  readFileSync(new URL("../tests/fixtures/domain/project.v1.json", import.meta.url), "utf8"),
);
const fromFixture = JSON.parse(
  wasm.validateProjectDraft(
    JSON.stringify({ name: fixture.name, description_md: fixture.description_md }),
  ),
);
assert.equal(fromFixture.ok, true);

// Notes & folders domain transitions must also work across the WASM boundary.
const wsId = "0193b6a2-0000-7000-8000-000000000001";
const folderId = "0193b6a2-0000-7000-8000-000000000010";
const noteId = "0193b6a2-0000-7000-8000-000000000101";
const now = "2026-01-24T09:30:00.000Z";

const createdFolder = JSON.parse(
  wasm.createFolder(
    JSON.stringify({
      id: folderId,
      workspace_id: wsId,
      draft: { name: "  Specs  " },
      rank: 1000,
      now,
    }),
  ),
);
assert.equal(createdFolder.ok, true);
assert.equal(createdFolder.value.name, "Specs");

const createdNote = JSON.parse(
  wasm.createNote(
    JSON.stringify({
      id: noteId,
      workspace_id: wsId,
      draft: { title: "First note", body_md: "# Hi", folder_id: folderId },
      now,
    }),
  ),
);
assert.equal(createdNote.ok, true);
assert.equal(createdNote.value.revision, 1);

const size = readFileSync(resolve(outDir, "workspace_wasm_bg.wasm")).byteLength;
console.log(`wasm smoke test passed (${(size / 1024).toFixed(1)} KiB, unoptimized)`);
