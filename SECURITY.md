# Security

Workspace is pre-alpha and not intended for sensitive data yet.

- No telemetry. No network access is required; the app stores nothing yet.
- Desktop shell: strict CSP, no granted Tauri plugin permissions, typed IPC (see
  [ADR 0005](docs/adr/0005-desktop-shell-security.md)).
- Nothing is encrypted at rest; end-to-end encryption is not offered.

## Reporting

A private reporting channel will be published with the first public repository. Until then, report
issues directly to the project owner. Do not include real user data in reports.
