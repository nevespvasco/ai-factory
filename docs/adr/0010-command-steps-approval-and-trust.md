# ADR-0010: Command steps: approval by default, untrusted imports

* Status: Accepted
* Date: 2026-12-03

## Context

Generate → test → fix loops need real commands (tests, linters, builds). But factories are shareable files and
commands can be written by a model or by a stranger, and they run with the user's full privileges.

## Decision

* A `command` step runs its literal text with `/bin/sh -c` in the project folder. The command is **never
  template-rendered**, so model output cannot alter it. The text is recorded in the step run (audit trail).
* Unless the factory has `trustCommands: true`, a command step **always pauses at a `before` gate** showing the exact
  command and working directory, regardless of the step's own gate setting.
* `trustCommands` and `schedule.enabled` are **reset on every import**. Trust is a local, explicit decision.
* The child process gets an **allow-listed environment** (home, locale, XDG dirs, augmented `PATH`, `TERM=dumb`, `CI=true`)
  and no inherited secrets; it runs in its own process group that is killed on cancel or timeout; output is capped
  (tail kept) and stdin is closed.
* A non-zero exit fails the step unless `allowFailure`, in which case the exit line stays in the output so loops can
  use `stopWhen: "exit code: 0"`.
* The planner never proposes command steps.

## Consequences

* Unattended runs (schedules) with command steps wait at the gate unless the factory is trusted.
* Commands are not sandboxed beyond the above; the UI and README say so plainly.
* Tools that need ambient credentials (SSH agents, proxies) will not see them; users can export them inside the command.

## Alternatives considered

* Container/sandbox execution: better isolation but heavy, platform-specific and out of scope for now.
* Templating commands with step output: convenient, and a direct injection path.
