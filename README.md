# AI Factory

A keyboard-first desktop workbench (Linux + macOS) for the way senior developers actually use AI: **plan the
work, delegate steps to models, review and edit what comes back, and keep the context and history.**

You design reusable **factories** (multi-step workflows), point them at a project folder, and run them with
whichever backend suits the task — your Claude API key, your Claude CLI subscription, an OpenAI-compatible
endpoint, or a local model. Human approval gates and review/refine loops keep you in control.

* **Multi-step orchestration** with live status, per-step provider/model overrides, approval gates, review ↔ refine loops
* **Backend flexibility**: Claude API (bring your own key), Claude CLI / Codex CLI / Gemini CLI / any CLI, OpenAI-compatible (OpenAI, Ollama, LM Studio, OpenRouter…)
* **Secure credentials**: keys are encrypted with the OS keychain and never reach the UI
* **Project awareness**: a context inspector shows exactly which files the model receives
* **Memory** across steps and runs (global or per factory)
* **AI-assisted task breakdown**: describe a goal, get proposed steps
* **Apply results safely**: code blocks that name a file can be written into the project after confirmation
* **History and audit trail**: frozen workflow, rendered prompts, outputs, tokens, gap-free event log; re-run and export
* **Templates**: feature, refactor, debug, code review, tests, documentation, PR description
* **Export / import** workflows as JSON (no secrets, no local paths)
* Dark by default, light/system themes, command palette, shortcuts everywhere

## Install

Download the latest build from the [Releases](../../releases) page:

| OS | File |
| --- | --- |
| Linux | `AI Factory-<version>-linux-x86_64.AppImage` (`chmod +x`, then run) or the `.deb` |
| macOS | `AI Factory-<version>-mac-arm64.dmg` / `-x64.dmg`. Builds are unsigned unless the release was signed: first launch via right-click → **Open**. |

## First run

1. Open **Settings → Providers**.
2. Pick one:
   * **Claude API** — paste your Anthropic API key, press **Test connection**.
   * **Claude CLI** — install and log in to `claude` once in a terminal; nothing else to configure.
   * **OpenAI / Local model** — enable it, set the base URL and model (no key needed for local servers).
3. Go to **Templates**, choose *Implement a feature*, and on the **Context** tab pick your project folder.
4. On the **Run** tab describe the task and press <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd>.

## Concepts

| Concept | What it is |
| --- | --- |
| Factory | A saved workflow: provider defaults, project context settings and ordered steps. |
| Step | One model call: prompt, optional system prompt, optional provider/model override, optional gate. |
| Gate | Pause **before** a step (approve the prompt) or **after** it (approve or edit the output). |
| Loop | A group of steps repeated until a stop phrase appears or the iteration cap is hit (e.g. review ↔ refine). |
| Run | One execution; stored with a frozen copy of the factory, rendered prompts, outputs, usage and audit events. |
| Memory | Notes injected as `{{memory}}`. Steps can save their output; you can curate entries. |

Prompt variables: `{{input}}` the task, `{{files}}` project context, `{{memory}}`, `{{previous}}` previous output,
`{{iteration}}`, `{{steps.<id>.output}}`.

To let a model propose files, instruct it to fence each file with its path, e.g. ` ```ts file=src/x.ts `. The Run
view then offers **Apply to project** with a create/overwrite confirmation. Shipped templates already do this.

## Keyboard

| Keys | Action |
| --- | --- |
| <kbd>Ctrl/⌘</kbd>+<kbd>K</kbd> | Command palette (every action, factory, run and page) |
| <kbd>Ctrl/⌘</kbd>+<kbd>N</kbd> | New factory |
| <kbd>Ctrl/⌘</kbd>+<kbd>Enter</kbd> | Run the current factory |
| <kbd>Ctrl/⌘</kbd>+<kbd>1</kbd>…<kbd>5</kbd> | Go to Factories, History, Templates, Memory, Settings |
| <kbd>Ctrl/⌘</kbd>+<kbd>,</kbd> | Settings |
| <kbd>Ctrl/⌘</kbd>+<kbd>B</kbd> | Toggle sidebar |
| <kbd>/</kbd> | Focus search |
| <kbd>?</kbd> | Shortcut cheat sheet |
| <kbd>Esc</kbd> | Close dialog / palette |

## Develop

Requirements: Node.js ≥ 22 (24 recommended) and npm. On Linux, a desktop session for `npm run dev`.

```bash
npm install
npm run dev          # Electron with hot reload
npm run dev:ui       # renderer only in a normal browser, backed by an in-memory mock API
npm test             # unit + integration tests (no Electron needed)
npm run e2e          # launches the built app in Electron and drives the real UI (needs a display or xvfb-run)
npm run typecheck
npm run build        # production bundles into out/
```

### Package

```bash
npm run dist:linux   # AppImage + deb  → release/   (run on Linux)
npm run dist:mac     # dmg + zip       → release/   (run on macOS)
npm run pack         # unpacked app for the current OS, fast smoke test
```

macOS signing/notarization is optional and driven by environment variables (see `electron-builder.yml`).
Tagging `vX.Y.Z` runs `.github/workflows/release.yml`, which builds both platforms and attaches the artifacts.

## Architecture

```
src/shared    domain model (Zod), typed IPC contract, template renderer, artifact parser
src/core      providers, workflow engine, run manager, stores, project context, memory, planner (no Electron)
src/main      window, menu, dialogs, keychain cipher, IPC dispatcher
src/preload   typed window.factory bridge
src/renderer  React UI
```

Read [docs/architecture.md](docs/architecture.md) for the stack rationale, run lifecycle, provider resolution,
credential handling, file-safety rules and extension points. Contributing notes: [CONTRIBUTING.md](CONTRIBUTING.md).

## Data and privacy

Everything is stored locally under the app's user-data folder (`Settings → About` shows the path). There is no
telemetry and no account. The app contacts only the model endpoints you configure; CLI providers run the
commands you configure, inside the project folder.

## License

MIT — see [LICENSE](LICENSE).
