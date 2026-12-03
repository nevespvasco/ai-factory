# ADR-0002: Layered architecture with a pure-Node core

* Status: Accepted
* Date: 2026-12-03

## Context

Most of the logic (engine, providers, stores, path safety, git, scheduler) is where bugs and security issues live.
If it depends on Electron it can only be tested by launching a window.

## Decision

Strict layers: `shared` (browser-safe domain, contract) → `core` (pure Node, no Electron) → `main`/`preload` →
`renderer`. Dependencies point inward. Things only the host can do (dialogs, keychain cipher, reveal in file
manager, pushing events) enter core through a `Host` interface. `createAppServices(host)` implements the whole
`FactoryApi` and is what the IPC layer exposes.

## Consequences

* The service layer is tested end to end in vitest with a fake host (`tests/services.test.ts`, `backend.test.ts`).
* The Electron main process is thin (window, menu, dispatcher, cipher), so e2e only has to prove the wiring.
* Contributors must resist importing `electron` into core; reviewers should reject it.

## Alternatives considered

* Logic in the main process directly: faster to write, much harder to test, tempts the renderer to reach into it.
* A separate local daemon: process isolation, but a second lifecycle and IPC surface for no current need.
