# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses semantic versioning once released.

## [Unreleased]

## [0.2.0] - 2026-12-03

### Added
- Cost tracking: per-provider price lists, estimated cost per step and run, factory budgets (max cost / tokens).
- Command steps (run tests and linters) with mandatory approval unless the factory is trusted; env allow-list.
- Conditional steps (`when`), parallel step groups, reject-with-feedback retries, resume from the failed step.
- Git integration: status, real diffs before overwriting, branch creation, committing applied files, `{{diff}}`.
- Full-text search across run history, scheduled runs (while the app is open), setup checklist, read-only flow graph.
- Templates: test-and-fix loop, parallel review; code review now uses `{{diff}}`.
- Agent instructions (`AGENTS.md`), glossary (`CONTEXT.md`), architecture decision records (`docs/adr`), security policy.

### Changed
- Sidebar auto-collapses at narrow widths; tooltips no longer clip.
- Linux launcher entry sets `StartupWMClass` / `desktopName`.

### Fixed
- Dev-only hot reload duplicating stores so run events stopped updating.

## [0.1.0] - 2026-12-03 (internal, never published)

Initial implementation: Electron + React app, Claude API / OpenAI-compatible / CLI providers, multi-step factories
with gates and loops, project context, memory, artifacts, run history and audit trail, export/import, templates,
settings, command palette, Linux AppImage/deb packaging, CI and release workflows.
