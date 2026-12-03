# ADR-0013: Scheduler runs only while the app is open

* Status: Accepted
* Date: 2026-12-03

## Context

Recurring runs (nightly review, release notes) are useful, but a background daemon, login item or OS scheduler means
a second process that can run commands unattended, with all the trust and packaging questions that raises.

## Decision

An in-process scheduler (injectable clock and timers) checks every 30 seconds while the app is running. Per factory it
supports `daily` at a local time or `interval` minutes. It never fires slots missed while the app was closed (or more
than five minutes late), skips and reschedules if the previous scheduled run is still active, the input is blank, the
master switch is off, or the factory is gone. Imports always start with the schedule disabled. Scheduled command
steps need `trustCommands` or wait at their gate.

## Consequences

* Predictable and safe: nothing runs unless the user has the app open.
* Not a replacement for cron; the UI and docs say so.

## Alternatives considered

* A background service / login item: true unattended runs, but a new trust and distribution problem; revisit with
  signed builds.
* Generating OS-level cron/launchd jobs: platform-specific and hard to keep consistent with app state.
