import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMAND_OUTPUT_LIMIT, commandEnv, runCommand } from '../src/core/exec'
import { tempDir } from './helpers'

const live = (signal = new AbortController().signal) => ({ signal, timeoutMs: 10_000 })

describe.skipIf(process.platform === 'win32')('runCommand', () => {
  it('runs in the given folder and merges stdout and stderr in order', async () => {
    const cwd = await tempDir()
    const seen: string[] = []
    const result = await runCommand('pwd; echo out; echo err >&2; exit 3', { cwd, ...live(), onData: (t) => seen.push(t) })
    expect(result.exitCode).toBe(3)
    expect(result.timedOut).toBe(false)
    expect(result.output).toContain('out')
    expect(result.output).toContain('err')
    expect(await readRealPath(cwd)).toBe(result.output.split('\n')[0])
    expect(seen.join('')).toBe(result.output)
  })

  it('treats the command as one shell string (pipes, quotes) and gives it no stdin', async () => {
    const cwd = await tempDir()
    const result = await runCommand(`printf 'a b\\nc d\\n' | tr a-z A-Z; cat; echo done`, { cwd, ...live() })
    expect(result.output).toBe('A B\nC D\ndone\n') // `cat` saw EOF instead of hanging
  })

  it('passes only a whitelist of environment variables, with an augmented PATH', async () => {
    const cwd = await tempDir()
    process.env.AIF_TEST_SECRET = 'hunter2'
    process.env.ANTHROPIC_API_KEY = 'sk-ant-should-not-leak'
    try {
      const result = await runCommand('env', { cwd, ...live() })
      expect(result.output).not.toContain('hunter2')
      expect(result.output).not.toContain('sk-ant-should-not-leak')
      expect(result.output).toMatch(/^PATH=.*\/usr\/bin/m)
      expect(result.output).toMatch(/^HOME=/m)
    } finally {
      delete process.env.AIF_TEST_SECRET
      delete process.env.ANTHROPIC_API_KEY
    }
    const env = commandEnv({ PATH: '/x', HOME: '/h', TOKEN: 't', LC_ALL: 'C', GITHUB_TOKEN: 'g' })
    expect(Object.keys(env).sort()).toEqual(['CI', 'HOME', 'LC_ALL', 'NO_COLOR', 'PATH', 'TERM'])
  })

  it('kills the whole process group on timeout, including background children', async () => {
    const cwd = await tempDir()
    const pidFile = join(cwd, 'pid')
    const started = Date.now()
    const result = await runCommand(`sleep 60 & echo $! > pid; wait`, { cwd, signal: new AbortController().signal, timeoutMs: 300 })
    expect(result.timedOut).toBe(true)
    expect(result.exitCode).toBeNull()
    expect(Date.now() - started).toBeLessThan(8000)
    const pid = Number((await readFile(pidFile, 'utf8')).trim())
    await new Promise((r) => setTimeout(r, 100))
    expect(isAlive(pid)).toBe(false)
  })

  it('kills the process group when aborted', async () => {
    const cwd = await tempDir()
    const controller = new AbortController()
    const promise = runCommand('echo started; sleep 60', { cwd, signal: controller.signal, timeoutMs: 60_000 })
    await new Promise((r) => setTimeout(r, 150))
    controller.abort()
    const result = await promise
    expect(result.output).toContain('started')
    expect(result.exitCode).toBeNull()
    expect(result.timedOut).toBe(false)
  })

  it('refuses to start when already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(runCommand('echo hi', { cwd: await tempDir(), signal: controller.signal, timeoutMs: 1000 })).rejects.toThrow(/Cancelled/)
  })

  it('keeps only the tail of very long output and says so', async () => {
    const cwd = await tempDir()
    const result = await runCommand(`i=0; while [ $i -lt 40000 ]; do echo "line $i padding padding padding"; i=$((i+1)); done; echo THE-END`, { cwd, ...live() })
    expect(result.exitCode).toBe(0)
    expect(result.output.length).toBeLessThanOrEqual(COMMAND_OUTPUT_LIMIT + 200)
    expect(result.output.startsWith('[… earlier output dropped')).toBe(true)
    expect(result.output.trimEnd().endsWith('THE-END')).toBe(true)
  })

  it('stops streaming deltas after ~200 KB but still returns the tail', async () => {
    const cwd = await tempDir()
    let streamed = 0
    await runCommand(`head -c 600000 /dev/zero | tr '\\0' 'x'`, { cwd, ...live(), onData: (t) => (streamed += t.length) })
    expect(streamed).toBeLessThan(COMMAND_OUTPUT_LIMIT + 70_000)
  })

  it('fails clearly when the folder is missing or not a directory', async () => {
    const cwd = await tempDir()
    await expect(runCommand('echo', { cwd: join(cwd, 'nope'), ...live() })).rejects.toThrow(/not found or not a directory/)
    await writeFile(join(cwd, 'file'), 'x')
    await expect(runCommand('echo', { cwd: join(cwd, 'file'), ...live() })).rejects.toThrow(/not found or not a directory/)
    await expect(runCommand('echo', { cwd: '', ...live() })).rejects.toThrow(/project folder/)
  })

  it('rejects empty commands and NUL bytes', async () => {
    const cwd = await tempDir()
    await expect(runCommand('   ', { cwd, ...live() })).rejects.toThrow(/empty/)
    await expect(runCommand('echo a\0b', { cwd, ...live() })).rejects.toThrow(/NUL/)
  })

  it('does not honour its own marker when the command is hostile text (no templating, no extra shell layer)', async () => {
    const cwd = await tempDir()
    const marker = join(cwd, 'pwned')
    // The text is data to `sh -c`; nothing here is interpolated by us.
    const result = await runCommand(`echo '{{previous}}'; echo "\${HOME:+set}"`, { cwd, ...live() })
    expect(result.output).toBe('{{previous}}\nset\n')
    expect(existsSync(marker)).toBe(false)
  })
})

async function readRealPath(p: string): Promise<string> {
  const { realpath } = await import('node:fs/promises')
  return realpath(p)
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
