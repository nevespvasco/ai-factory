# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub's **Security → Report a vulnerability** on this
repository rather than in a public issue. Include the version, your OS, steps to reproduce and the impact you expect.
You should get an acknowledgement within a few days.

## Threat model in short

AI Factory runs on a developer's machine with that user's privileges. It treats **model output, imported factory
files, project contents and everything coming from the renderer as untrusted**.

| Risk | Mitigation |
| --- | --- |
| Model or imported file runs shell commands | Command steps are literal (never templated), pause for approval unless the factory is trusted, imports reset trust and schedules, the child gets an allow-listed environment ([ADR-0010](docs/adr/0010-command-steps-approval-and-trust.md)) |
| Model writes outside the project | Relative-path, realpath-inside-root and symlink checks; content re-derived from the stored run ([ADR-0009](docs/adr/0009-artifact-application-safety.md)) |
| Credential leakage | OS keychain via `safeStorage`, one blob per provider, never sent to the renderer, exports or logs ([ADR-0005](docs/adr/0005-credentials-in-os-keychain.md)) |
| Compromised renderer | Context isolation, sandbox, strict CSP, single typed IPC channel with own-property dispatch and sender check ([ADR-0004](docs/adr/0004-typed-ipc-and-electron-hardening.md)) |
| Hostile repository | `execFile` only, `fsmonitor` disabled, no external diff/textconv, literal pathspecs ([ADR-0014](docs/adr/0014-git-via-execfile-hardened.md)) |

## Known limits

* Commands are **not sandboxed**: an approved or trusted command can do anything the user can. Read before approving.
* On Linux without a keyring, `safeStorage` uses a weak fallback key; the app warns in Settings.
* macOS builds are unsigned unless the release was signed ([docs/releasing.md](docs/releasing.md)).
* The app contacts only the model endpoints you configure; CLI providers run the commands you configure.
