# Architecture

This document explains how AI Factory is built, why, and where to extend it.

## 1. Stack and why

| Concern | Choice | Reason |
| --- | --- | --- |
| Shell | **Electron** | The product spends its life spawning CLIs, streaming from APIs and touching the user's project folder. Running that in Node, in the same language as the UI, avoids a second language/toolchain and an IPC bridge to a native sidecar. Electron also gives first-class OS keychain access (`safeStorage`) on macOS and Linux and identical rendering on both. A Tauri shell would be ~10× smaller on disk but would need a Rust sidecar for the same job and ships a different WebView per OS. For a developer tool installed once, parity and velocity beat download size. |
| UI | **React 19 + TypeScript + Vite** (via `electron-vite`) | Ubiquitous, fast HMR, strict types shared with the main process. |
| State | **zustand** | Small, no provider boilerplate; run events reduce into a store keyed by run id. |
| Validation | **Zod 4** | One schema is the type, the persistence validator, and the import/export validator. |
| Tests | **Vitest** | Core is plain Node, so ~all logic is tested without launching Electron. |
| Packaging | **electron-builder** | AppImage + deb on Linux, dmg + zip (arm64/x64) on macOS. |

No telemetry. The only network traffic is the model calls the user configures.

## 2. Layers

```
src/shared    pure, browser-safe: domain model (Zod), IPC contract, template renderer, artifact parser
src/core      pure Node, no Electron: providers, engine, stores, context, memory, planner, services
src/main      Electron: window, menu, dialogs, safeStorage cipher, IPC dispatcher
src/preload   the only bridge: typed `window.factory`
src/renderer  React UI; talks to `window.factory` only
```

Dependencies point inward: `renderer → shared`, `main → core → shared`. `core` never imports `electron`;
the few things only the host can do (dialogs, keychain, file reveal) come in through the `Host` interface in
[`src/core/app-services.ts`](../src/core/app-services.ts). That is what makes the end-to-end service tests
in `tests/services.test.ts` possible without a display.

## 3. The contract

[`src/shared/api.ts`](../src/shared/api.ts) defines `FactoryApi`, the entire surface the UI can use.
`AppServices` (core) implements it; the preload implements it as IPC calls and is type-checked against the
same interface, so a method added to one side and forgotten on the other fails the build.

IPC details:

* One channel (`factory:invoke`) with a `namespace.method` string; the main process dispatches only to own
  properties of the service object, so the renderer cannot reach anything not in the contract.
* Responses are an envelope `{ ok, value | message }`; the preload turns failures into plain `Error`s with a
  user-presentable message (no Electron "Error invoking remote method" noise).
* The sender frame is checked against the app's own URL on every call.
* Run events are pushed on a second channel and are the *only* push traffic.

## 4. Domain model

* **Factory** — a named workflow: default provider/model, project context settings, ordered **steps**.
* **Step** — `kind` (plan, generate, review, refine, test, document, custom, loop), prompt + system prompt,
  optional provider/model override, **gate** (`none | before | after`), `remember`, `disabled`.
  A `loop` step owns a body of steps, `maxIterations` and a `stopWhen` text. Loops do not nest.
* **Run** — an execution of a frozen copy of a factory against an input. Contains `StepRun`s (rendered prompt,
  output, usage, timings, error). `path` identifies a step run uniquely (`loop#2/review`).
* **RunEvent** — the append-only audit trail (`run.started`, `step.started`, `approval.requested`, …).
* **MemoryEntry** — notes scoped to `global` or one factory.
* **ProviderConfig** — a backend; secrets are stored elsewhere.

### Template variables

`{{input}}`, `{{files}}`, `{{memory}}`, `{{previous}}`, `{{iteration}}`, `{{steps.<id>.output}}`.
Rendering is single-pass: content injected through a variable (file contents, model output) is never
re-interpreted as template syntax, which prevents prompt-injection through `{{…}}` in source files.
`{{files}}` and `{{memory}}` are computed lazily and only when a step mentions them.

## 5. Run lifecycle

```
start ─► RunManager.launch
           ├─ persist run.json, append run.started
           └─ executeRun (engine)  ── emits ──► RunManager.record ─► RunStore (events.jsonl) ─► UI push
                │
                ├─ for each step: render prompt → [gate before] → provider.generate (stream) → [gate after]
                ├─ loops: body × N until stopWhen is found in any body output
                └─ outcome in run.status: succeeded | failed | cancelled
```

* **The engine is host-agnostic.** `executeRun` takes an `EngineHost` (provider resolver, file/memory builders,
  approvals, emit). Tests drive it with a scripted fake provider.
* **Cancellation** is an `AbortSignal` that reaches `fetch`, the CLI process group, and any pending approval.
* **Retries**: retryable provider errors (429/5xx/overloaded/network) are retried with backoff, but only while
  no output has streamed yet, so a partial answer is never duplicated.
* **Human gates**: `before` shows the rendered prompt and runs only after approval; `after` lets the user edit
  the output before it flows to later steps. Rejecting stops the run as `cancelled` with the reason recorded.
* **Crash safety**: events are appended per event; on the next start, runs still marked running are closed as
  `failed: Interrupted`. History never lies.
* **Ordering**: `RunManager.record` serialises persistence per run, so event `seq` matches delivery order.
  Persisted events have gap-free `seq`; ephemeral stream deltas are not persisted.

## 6. Providers

```ts
interface ModelProvider { generate(req): AsyncIterable<{type:'text'|'usage'}> }
```

| Kind | Implementation | Notes |
| --- | --- | --- |
| `anthropic-api` | `fetch` + SSE | Bring your own key; custom base URL for gateways. |
| `openai-compatible` | `fetch` + SSE | OpenAI, Ollama, LM Studio, vLLM, OpenRouter… key optional. |
| `cli` | `spawn` | Claude CLI, Codex CLI, Gemini CLI or any script. Prompt via stdin or argv, `{model}`/`{prompt}` placeholders, own process group (cancel kills children), timeout, PATH augmented for GUI launches. |

Resolution order for *which provider*: step override → run override → factory → settings default → first usable.
Model: step → run (same level as the provider) → factory (when the provider came from the factory) → provider default.

**Adding a provider kind:** add it to `ProviderKindSchema`, implement `ModelProvider`, add a case in
`createProvider` (`src/core/providers/registry.ts`), and a settings form branch in the renderer.
Most OpenAI-style services need no code at all: add a custom *OpenAI-compatible* provider with a base URL.

## 7. Credentials

* API keys live in `secrets.json`, **one encrypted blob per provider**, separate from `providers.json`.
* Encryption uses Electron `safeStorage`: macOS Keychain, Linux libsecret/kwallet. If Linux has no keyring,
  Electron falls back to a fixed key; the app detects that and Settings shows a clear warning.
* Keys never cross to the renderer (it sees `hasSecret`), are never exported, and are never logged.
* CLI providers hold no secrets at all: they reuse the CLI's own login (e.g. a Claude subscription).

## 8. Project awareness and file safety

* `{{files}}` = directory tree + selected files, capped at a byte budget, skipping dependency/build folders,
  lockfiles and binaries, never following symlinks, and re-checking `realpath` before each read.
* **Artifacts**: fenced code blocks that name a target path are offered as "Apply to project". The writer
  accepts only relative paths, checks the deepest existing ancestor's `realpath` is inside the project, refuses
  symlink targets, caps size, and re-derives the content from the stored run — the UI cannot smuggle different
  bytes or paths. Every apply is recorded in the audit trail.

## 9. Storage layout

```
<userData>/data/
  factories/<id>.json      one file per workflow (easy to back up and diff)
  providers.json           provider configs (no secrets)
  secrets.json             encrypted keys
  settings.json  memory.json
  runs/<runId>/run.json    latest state incl. frozen factory
  runs/<runId>/events.jsonl   append-only audit trail
```

All writes are atomic (temp file + rename) and serialised per file. Records that fail validation are skipped
rather than crashing the app.

## 10. Why this fits a senior developer's day

* **Keyboard-first**: command palette for every action, shortcuts for navigation and running.
* **Control over autonomy**: gates put the human exactly where judgement matters (plan approval, before code is
  applied) and nowhere else; loops automate the review/refine grind with a hard cap.
* **Backend freedom**: switch between a subscription CLI for heavy lifting, an API key for scripted use and a
  local model for private code — per factory, per step or per run.
* **Reproducible and auditable**: every run stores the frozen workflow, the exact rendered prompts, outputs,
  token usage and a gap-free event log, and can be re-run or exported.
* **Context you can see**: the context inspector shows exactly what the model will receive.
* **Shareable**: workflows export as versioned JSON without paths or secrets.

## 11. Testing

`npm test` covers templates, path/artifact safety, project context (including symlink escapes), the engine
(gates, loops, retries, cancellation, precedence), every provider against local mock servers or fake CLIs,
and full run flows through the service layer. UI logic that is pure (event reducer, template linter,
markdown parser) is tested the same way.
