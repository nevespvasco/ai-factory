import { spawn } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import { delimiter } from 'node:path'
import { AppError } from './errors'
import { searchPath } from './providers/executable'

/** Output kept from a command (the tail, because that is where test failures and errors are). */
export const COMMAND_OUTPUT_LIMIT = 200 * 1024

export interface CommandRequest {
  /** Working directory. Must be an existing directory. */
  cwd: string
  timeoutMs: number
  signal: AbortSignal
  /** Called with merged stdout+stderr as it arrives. Stops being called once ~200 KB has been streamed. */
  onData?: (text: string) => void
}

export interface CommandResult {
  /** `null` when the process was killed by a signal (timeout, cancel). */
  exitCode: number | null
  /** Merged stdout + stderr, tail-capped; starts with a note when earlier output was dropped. */
  output: string
  timedOut: boolean
}

/**
 * Environment variables a command may inherit. Everything else (API keys, tokens, `ELECTRON_*`,
 * proxy credentials...) is dropped, so a command written by a model or imported from a file
 * cannot read secrets out of the app's environment.
 */
const ENV_ALLOW = new Set([
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR',
  'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR'
])

export function commandEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (ENV_ALLOW.has(key) || key.startsWith('LC_')) safe[key] = value
  }
  safe.PATH = searchPath(env).join(delimiter)
  safe.TERM = 'dumb'
  safe.NO_COLOR = '1'
  safe.CI = 'true'
  return safe
}

/** Resolve `cwd` to a real directory or fail with a message the user can act on. */
export async function resolveCommandCwd(cwd: string | undefined): Promise<string> {
  if (!cwd) throw new AppError('This command step needs a project folder. Choose one on the Context tab.', 'config')
  try {
    const real = await realpath(cwd)
    if (!(await lstat(real)).isDirectory()) throw new Error('not a directory')
    return real
  } catch {
    throw new AppError(`Project folder not found or not a directory: ${cwd}`, 'not-found')
  }
}

/**
 * Run `command` with `sh -c` in its own process group. The command string is passed as a single
 * argv element and is never interpolated by us. Cancelling or timing out kills the whole group.
 */
export async function runCommand(command: string, request: CommandRequest): Promise<CommandResult> {
  if (!command.trim()) throw new AppError('The command is empty.', 'invalid')
  if (command.includes('\0')) throw new AppError('The command contains a NUL byte.', 'invalid')
  const cwd = await resolveCommandCwd(request.cwd)
  if (request.signal.aborted) throw new AppError('Cancelled', 'cancelled')

  const child = spawn('/bin/sh', ['-c', command], {
    cwd,
    env: commandEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group, so cancel/timeout also stops everything the command started.
    detached: true
  })

  let closed = false
  let spawnError: Error | undefined
  child.on('error', (e) => (spawnError = e))
  const exit = new Promise<number | null>((resolve) =>
    child.on('close', (code) => {
      closed = true
      resolve(code)
    })
  )

  const signalGroup = (signal: NodeJS.Signals) => {
    if (closed) return // never signal a pid that may have been recycled
    try {
      if (child.pid !== undefined) process.kill(-child.pid, signal)
    } catch {
      /* group already gone */
    }
  }
  const killTree = () => {
    signalGroup('SIGTERM')
    setTimeout(() => signalGroup('SIGKILL'), 2000).unref()
  }
  let timedOut = false
  const onAbort = () => killTree()
  request.signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    killTree()
  }, request.timeoutMs)

  let kept = ''
  let truncated = false
  let streamed = 0
  const append = (text: string) => {
    kept += text
    if (kept.length > COMMAND_OUTPUT_LIMIT * 2) {
      kept = kept.slice(-COMMAND_OUTPUT_LIMIT)
      truncated = true
    }
    if (request.onData && streamed < COMMAND_OUTPUT_LIMIT) {
      streamed += text.length
      request.onData(text)
    }
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', append)
  child.stderr.on('data', append)

  try {
    const code = await exit
    if (spawnError) throw new AppError(`Could not start the command: ${spawnError.message}`, 'config')
    if (kept.length > COMMAND_OUTPUT_LIMIT) {
      kept = kept.slice(-COMMAND_OUTPUT_LIMIT)
      truncated = true
    }
    const note = truncated ? `[… earlier output dropped; showing the last ${COMMAND_OUTPUT_LIMIT / 1024} KB]\n` : ''
    return { exitCode: code, output: note + kept, timedOut }
  } finally {
    clearTimeout(timer)
    request.signal.removeEventListener('abort', onAbort)
    killTree()
  }
}
