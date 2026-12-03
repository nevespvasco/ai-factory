## What and why

<!-- One or two sentences. Link the issue: Closes #NN -->

## Checklist

- [ ] `npm run check` passes (typecheck + tests)
- [ ] `npm run e2e` passes if this touches `src/main`, `src/preload`, the engine or the bridge
- [ ] Tests added or updated for new behaviour
- [ ] Contract changes updated in all of: `src/shared`, core services, preload, mock API
- [ ] Persisted shapes changed additively (or `SCHEMA_VERSION` bumped with a migration)
- [ ] No secrets in logs, events, exports or the renderer
- [ ] Docs / ADR / CHANGELOG updated where behaviour or a decision changed
