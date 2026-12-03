# ADR-0012: Parallel groups, conditions and non-nesting composition

* Status: Accepted
* Date: 2026-12-03

## Context

Some workflows want independent perspectives at once (security, performance, maintainability reviews) or want to skip
a step based on earlier output, without turning the model into a general graph language.

## Decision

* `parallel` steps run their child steps concurrently with a shared child `AbortController`: the first failure cancels
  siblings and fails the group. Children have paths `group/child`, see the group's `previous` as of group start, and
  their outputs are merged as `### title` sections. Gates inside children work independently.
* `when` conditions (`contains`, `not-contains`, `matches`) skip a step without failing the run, with a recorded
  reason. Regexes are length-limited and refused if they contain nested quantifiers, and the haystack is capped,
  as a best-effort guard against catastrophic backtracking.
* Loops and parallel groups **do not nest**; the engine skips (with a reason) any that appear inside one.
* `previous` is a per-call parameter, never shared mutable state, so concurrency cannot race.

## Consequences

* The model stays a list with two bounded composition forms, still easy to export, validate and draw as a flow.
* Event `seq` ordering under concurrency relies on `RunManager.record` serialising per run (tested).

## Alternatives considered

* A general DAG with explicit edges: see ADR-0007.
* Allowing nesting: exponential UI and failure-mode complexity for little benefit.
