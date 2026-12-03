# ADR-0014: Git through `execFile` with hardened flags

* Status: Accepted
* Date: 2026-12-03

## Context

The app reads git state, diffs the working tree, creates branches and commits applied files. Repositories can be
hostile (a cloned repo can carry configuration that runs programs), and branch names, paths and messages may come
from a model or an import.

## Decision

All git access is in `core/git.ts`, using `execFile('git', args)` **only** (never a shell), `cwd` set to the project,
a 20-second timeout, `GIT_TERMINAL_PROMPT=0` and `GIT_LITERAL_PATHSPECS=1`. Every invocation forces
`core.fsmonitor=false` (a repo-configured fsmonitor runs a program on `git status`); diffs use `--no-ext-diff
--no-textconv`. Paths follow `--`; branch names must pass `git check-ref-format --branch`, may not start with `-`
or contain `@{`. Committed files must be safe relative paths that exist inside the project (realpath check), and
a commit is recorded as a `git.committed` run event when tied to a run.

## Consequences

* A hostile repository cannot execute code merely because the app asked for its status or diff.
* Users' own commit hooks still run on commit, as they would from a terminal.
* Needs git 2.23+ (`git switch -c`). Untracked files are not part of `{{diff}}`.

## Alternatives considered

* A git library (isomorphic-git / libgit2 bindings): fewer processes, but behaviour differs from the user's git and
  adds native or large dependencies.
