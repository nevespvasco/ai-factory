# ADR-0007: Sequential engine with gates, loops and single-pass templates

* Status: Accepted
* Date: 2026-12-03

## Context

Developers want autonomy where it is cheap (review/refine grinds) and a human where judgement matters (approving a
plan, approving code before it is applied). Workflows must be readable, diffable and exportable, and prompts built
from model output must not become an injection vector.

## Decision

* A factory is an **ordered list of steps** executed in sequence by `executeRun`, with composition limited to
  loops and parallel groups (ADR-0012), neither of which nests.
* **Gates** (`before` / `after`) pause the run until the human approves, edits the output, or rejects (optionally
  with feedback to retry, max 5).
* **Loops** repeat body steps up to `maxIterations` and stop early on `stopWhen`, so autonomy always has a hard cap.
* Prompts are templates (`{{input}}`, `{{files}}`, `{{memory}}`, `{{diff}}`, `{{previous}}`,
  `{{steps.<id>.output}}`, ...) rendered in a **single pass**: injected content is never re-interpreted.
* Cancellation is an `AbortSignal`. Transient provider errors are retried only before any output has streamed.

## Consequences

* The data model stays a simple list that exports as readable JSON and renders as a form.
* No arbitrary graphs or branching beyond `when`; a visual DAG editor is a deliberate non-goal for now.
* Costly context (`files`, `memory`, `diff`) is computed lazily, at most once per run.

## Alternatives considered

* A DAG engine with a visual editor: more power, far more surface and UX cost than the current users need.
* Fully autonomous agent loops: unbounded cost and risk; conflicts with the stay-in-control goal.
