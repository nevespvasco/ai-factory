# ADR-0008: Runs persisted as a snapshot plus an append-only event log

* Status: Accepted
* Date: 2026-12-03

## Context

History must be trustworthy and reproducible: what exactly was sent, what came back, what the human approved, what
was written to disk. It must survive crashes and never claim a run is still running when it is not.

## Decision

Each run is a folder: `run.json` (latest state, including a **frozen copy of the factory**) and `events.jsonl`
(append-only audit trail). `RunManager` owns active runs and serialises persistence **per run** so that event
`seq` is gap-free and matches delivery order; events are persisted before they are published to the UI. Streaming
deltas are ephemeral and reuse the previous `seq`. All file writes are atomic (temp + rename) and serialised per
file. At startup, runs left `running` or `awaiting-approval` are marked `failed` ("Interrupted").

## Consequences

* Re-run, resume and export use the frozen factory, so later edits never change history.
* Plain files are easy to back up and inspect; no database dependency.
* Search scans files within a bounded budget (see `core/run-search.ts`) rather than an index.
* Pruning keeps the newest `maxRunsKept` runs.

## Alternatives considered

* SQLite: better queries and indexes, but a native dependency to package for two OSes; revisit if search or volume
  outgrows the file scan.
