import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'

/**
 * GUI apps on macOS/Linux do not inherit the interactive shell's PATH, so tools installed in
 * user-level locations (npm global, ~/.local/bin, Homebrew) would not be found. Search the
 * regular PATH plus the usual install locations.
 */
export function extraSearchDirs(home = homedir()): string[] {
  return [
    join(home, '.local', 'bin'),
    join(home, '.claude', 'local'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.cargo', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin'
  ]
}

export function searchPath(env: NodeJS.ProcessEnv = process.env): string[] {
  const fromEnv = (env.PATH ?? '').split(delimiter).filter(Boolean)
  return [...new Set([...fromEnv, ...extraSearchDirs()])]
}

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Resolve a command name or path to an absolute executable path, or null. */
export function findExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (isAbsolute(command) || command.includes('/')) return isExecutableFile(command) ? command : null
  for (const dir of searchPath(env)) {
    const candidate = join(dir, command)
    if (isExecutableFile(candidate)) return candidate
  }
  return null
}

/** Environment for child processes with the augmented PATH. */
export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...env, PATH: searchPath(env).join(delimiter) }
}
