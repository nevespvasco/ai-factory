# Contributing

## Ground rules

* `src/core` and `src/shared` must not import `electron` or anything from `src/renderer`.
* The renderer talks to the app only through `window.factory` (`src/shared/api.ts`). Adding a capability means:
  contract → `core/app-services.ts` → `preload/index.ts` (the compiler will tell you) → UI → mock API in the renderer.
* Persisted shapes live in `src/shared/domain.ts` as Zod schemas. Change them additively (defaults) or bump
  `SCHEMA_VERSION` and handle migration on import/load.
* Never put secrets in `ProviderConfig`, logs, exports or events.
* Anything that touches the user's disk outside the data directory goes through `core/artifacts.ts` or
  `core/context/project-context.ts`, which own the path-safety rules.

## Workflow

```bash
npm install
npm run check        # typecheck + tests
npm run dev
```

* Write tests for logic that has branches (engine, parsing, providers, path safety). Prefer driving the service
  layer (`tests/services.test.ts`) over mocking internals.
* `npm run e2e` launches the built app against a fake model server; run it after touching main, preload or the run flow. Set `E2E_EXECUTABLE` to test a packaged build.
* Keep commits focused; reference the issue (`#12`).
* Provider integrations are tested against local mock servers or fake CLIs — never real accounts.

## Adding things

* **Template**: add to `src/core/templates/index.ts`; `tests/services.test.ts` validates every template.
* **Step kind**: extend `StepKindSchema`, then the kind metadata in the renderer (`lib/steps.ts`, the editor and flow
  graph). `plan`, `generate`, `review`, `refine`, `test`, `document` and `custom` are all model steps that the engine
  treats identically; `command`, `loop` and `parallel` have their own execution paths in `core/engine/engine.ts`.
* **Decision**: record significant or hard-to-reverse choices as an ADR in [docs/adr](docs/adr/README.md).

See [AGENTS.md](AGENTS.md) for the layering rules, the order to add a capability, and the security invariants, and
[CONTEXT.md](CONTEXT.md) for the vocabulary.
* **Provider**: see "Providers" in [docs/architecture.md](docs/architecture.md).
