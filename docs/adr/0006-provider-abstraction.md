# ADR-0006: Three provider kinds behind one streaming interface

* Status: Accepted
* Date: 2026-12-03

## Context

Users want the Claude API with their own key, a subscription CLI, other CLIs, OpenAI-compatible endpoints and local
models, switchable per workflow, step or run, with more to be added later.

## Decision

`ModelProvider.generate()` returns an `AsyncIterable` of `{type:'text'}` and `{type:'usage'}` chunks. Three
implementations cover the field:

* `anthropic-api`: Anthropic Messages API over SSE.
* `openai-compatible`: chat completions over SSE (OpenAI, Ollama, LM Studio, OpenRouter, ...).
* `cli`: spawn any command with the prompt on stdin or in argv (`{model}`/`{prompt}` placeholders), detached process
  group, augmented `PATH`, timeout, kill on cancel.

Presets ship for Claude API, Claude/Codex/Gemini CLI, OpenAI and Ollama; users can edit them or add their own.
Resolution order: step → run override → factory → settings default → first usable provider.

## Consequences

* Adding a backend that speaks one of those protocols is configuration, not code.
* CLI providers report no structured usage, so their token counts are estimates (about four characters per token).
* Provider code is tested against local mock servers and fake CLI scripts, never real accounts, so a real login or
  key still has to be tried by hand when a provider changes.

## Alternatives considered

* A vendor SDK per provider: heavier dependencies and more update churn.
* A single universal HTTP format: would exclude CLI-based subscriptions, a key use case.
