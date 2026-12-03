# ADR-0003: Zod schemas as the single source of truth

* Status: Accepted
* Date: 2026-12-03

## Context

The same shapes are persisted to disk, exported and imported by users, exchanged over IPC and rendered by the UI.
Hand-maintained types and validators drift, and imported files are untrusted.

## Decision

Define persisted and exchanged shapes as **Zod 4** schemas in `src/shared/domain.ts` and derive the TypeScript
types from them. Validate on load and on import. Evolve shapes additively (optional fields or defaults); a breaking
change bumps `SCHEMA_VERSION` and migrates on load/import. `Step` is recursive, so it is a hand-written interface
paired with a schema cast. `z.config({ jitless: true })` is set because the renderer's CSP forbids `eval`, which
Zod's JIT probes for.

## Consequences

* Records that fail validation are skipped rather than crashing the app.
* New fields are `.optional()` or defaulted so existing stored data keeps loading.
* The `Step` interface and `BaseStepSchema` must be kept in step manually.

## Alternatives considered

* Plain TypeScript types plus ad-hoc checks: no runtime guarantees for imports.
* JSON Schema plus generated types: a second language for the schema and weaker inference.
