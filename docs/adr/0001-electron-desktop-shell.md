# ADR-0001: Electron desktop shell

* Status: Accepted
* Date: 2026-12-03

## Context

The product spawns CLIs, streams from HTTP APIs, reads and writes the user's project folder, runs shell commands and
git, and needs OS-level credential storage on Linux and macOS. It is installed once on a developer machine, so
download size matters less than velocity and parity between the two platforms.

## Decision

Build a desktop app on **Electron** with a React + TypeScript renderer (Vite via `electron-vite`). The main process
and the core logic are Node.js/TypeScript.

## Consequences

* One language and toolchain end to end; the core can be unit-tested in plain Node.
* First-class `safeStorage` (macOS Keychain, Linux libsecret/kwallet) and identical rendering on both OSes.
* Larger installers and memory use than a native or WebView shell.
* We own Electron security hardening (see ADR-0004) and must keep Electron updated.

## Alternatives considered

* **Tauri**: roughly 10× smaller, but process spawning, streaming and keychain access would need a Rust sidecar and
  a second toolchain, and the WebView differs per OS.
* **Native apps per OS**: best fit, but doubles the work for a small team.
* **A local web server plus browser**: loses OS keychain, native dialogs and a normal install story.
