# ADR-0004: One typed IPC channel and Electron hardening

* Status: Accepted
* Date: 2026-12-03

## Context

The renderer renders model output and imported content, so it must be treated as a weakly trusted environment. IPC
is the boundary between it and the user's filesystem, shell and credentials.

## Decision

* `contextIsolation` on, `sandbox` on, `nodeIntegration` off; a strict CSP; navigation and `window.open` blocked;
  all permission requests denied.
* A single request channel, `factory:invoke`, with `namespace.method` strings dispatched **only to own properties**
  of the service object, so the renderer cannot reach anything outside the contract. Responses are an
  `{ ok, value | message }` envelope. The sender frame URL is validated on every call.
* The preload object is explicitly typed against `FactoryApi`, so a method added on one side only fails the build.
  Because it runs sandboxed, the preload is built as CommonJS.
* Run events are the only push channel.

## Consequences

* Adding an API method means contract → services → preload → UI → mock, and the compiler enforces the middle.
* No generic "run anything" IPC exists; new powers need a named, reviewed method.

## Alternatives considered

* One IPC channel per method: more boilerplate and no single choke point for sender checks.
* `contextBridge` exposing raw `ipcRenderer`: would let the renderer call any channel.
