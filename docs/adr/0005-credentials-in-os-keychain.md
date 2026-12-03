# ADR-0005: Credentials in the OS keychain, one blob per provider

* Status: Accepted
* Date: 2026-12-03

## Context

Users bring their own API keys. Keys must not leak through exports, logs, events, the renderer or backups of the
workflow files, and the app runs on machines with and without a system keyring.

## Decision

Keys are encrypted with Electron's async `safeStorage` (macOS Keychain, Linux libsecret/kwallet) and stored in
`secrets.json`, **one encrypted blob per provider**, separate from `providers.json`. The renderer only sees
`hasSecret`. CLI providers hold no secrets and reuse the CLI's own login. When Linux has no keyring Electron falls
back to a fixed key; the app detects this (`secretBackend: 'basic-text'`) and Settings and the setup checklist warn
clearly. `ProviderConfig` never contains a secret.

## Consequences

* Exports never contain keys; deleting a provider deletes its blob.
* Without a keyring the protection is weak, and the UI says so instead of hiding it.
* The cipher is the one thing core receives from the host, so tests use a fake cipher.

## Alternatives considered

* Plain-text config: simplest, unacceptable.
* A user passphrase vault: stronger without a keyring but adds friction on every launch; revisit if needed.
