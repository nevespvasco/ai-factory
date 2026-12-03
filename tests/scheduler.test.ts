import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FactorySchema, SettingsSchema, type Factory, type RunTrigger, type Schedule, type Settings } from '../src/shared/domain'
import type { StartRunOptions } from '../src/shared/api'
import { runDoctor, type DoctorDeps } from '../src/core/doctor'
import { MISSED_GRACE_MS, nextDaily, Scheduler, SCHEDULER_TICK_MS } from '../src/core/scheduler'
import { PRESET_PROVIDERS } from '../src/core/providers/presets'
import { tempDir } from './helpers'

const MIN = 60_000

function factoryWith(id: string, schedule: Partial<Schedule> | undefined, name = id): Factory {
  return FactorySchema.parse({
    id, name, createdAt: 1, updatedAt: 1,
    ...(schedule ? { schedule: { enabled: true, kind: 'interval', everyMinutes: 60, input: 'do the thing', ...schedule } } : {})
  })
}

function setup(initial: Factory[], options: { settings?: Partial<Settings>; start?: number } = {}) {
  const clock = { now: options.start ?? new Date(2030, 0, 15, 8, 0, 0).getTime() }
  const state = { factories: initial, settings: SettingsSchema.parse(options.settings ?? {}), active: new Set<string>() }
  const started: { options: StartRunOptions; trigger: RunTrigger; at: number }[] = []
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = []
  let n = 0
  const scheduler = new Scheduler({
    listFactories: async () => state.factories,
    start: async (opts, trigger) => {
      const runId = `run${++n}`
      started.push({ options: opts, trigger, at: clock.now })
      state.active.add(runId)
      return { runId }
    },
    isRunActive: (id) => state.active.has(id),
    getSettings: async () => state.settings,
    now: () => clock.now,
    setInterval: (fn, ms) => {
      const t = { fn, ms, cleared: false }
      timers.push(t)
      return t
    },
    clearInterval: (h) => void ((h as { cleared: boolean }).cleared = true)
  })
  const advance = async (ms: number) => {
    clock.now += ms
    await scheduler.tick()
  }
  return { scheduler, clock, state, started, timers, advance }
}

describe('Scheduler', () => {
  it('ticks every 30 seconds while started and stops cleanly', async () => {
    const { scheduler, timers } = setup([])
    scheduler.start()
    scheduler.start() // idempotent
    expect(timers).toHaveLength(1)
    expect(timers[0]?.ms).toBe(SCHEDULER_TICK_MS)
    scheduler.stop()
    expect(timers[0]?.cleared).toBe(true)
  })

  it('fires an interval schedule N minutes after the app started, not before', async () => {
    const { scheduler, started, advance } = setup([factoryWith('f1', { everyMinutes: 30 })])
    scheduler.start()
    await scheduler.tick()
    await advance(29 * MIN)
    expect(started).toHaveLength(0)
    await advance(1 * MIN)
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ options: { factoryId: 'f1', input: 'do the thing' }, trigger: 'schedule' })
  })

  it('reschedules from the moment it fired', async () => {
    const { scheduler, started, state, advance } = setup([factoryWith('f1', { everyMinutes: 10 })])
    scheduler.start()
    await scheduler.tick()
    await advance(10 * MIN)
    state.active.clear()
    await advance(9 * MIN)
    expect(started).toHaveLength(1)
    await advance(1 * MIN)
    expect(started).toHaveLength(2)
  })

  it('skips (and reschedules) while the previous scheduled run is still active', async () => {
    const { scheduler, started, state, advance } = setup([factoryWith('f1', { everyMinutes: 10 })])
    scheduler.start()
    await scheduler.tick()
    await advance(10 * MIN)
    expect(started).toHaveLength(1)
    await advance(10 * MIN) // still active: skipped
    expect(started).toHaveLength(1)
    state.active.clear()
    await advance(5 * MIN) // not due yet: the skipped slot was rescheduled, not retried
    expect(started).toHaveLength(1)
    await advance(5 * MIN)
    expect(started).toHaveLength(2)
  })

  it('skips blank input and the global master switch, but keeps planning', async () => {
    const blank = setup([factoryWith('f1', { everyMinutes: 10, input: '   ' })])
    blank.scheduler.start()
    await blank.scheduler.tick()
    await blank.advance(10 * MIN)
    expect(blank.started).toHaveLength(0)

    const off = setup([factoryWith('f1', { everyMinutes: 10 })], { settings: { schedulerEnabled: false } })
    off.scheduler.start()
    await off.scheduler.tick()
    await off.advance(10 * MIN)
    expect(off.started).toHaveLength(0)
    off.state.settings = SettingsSchema.parse({ schedulerEnabled: true })
    await off.advance(10 * MIN)
    expect(off.started).toHaveLength(1)
  })

  it('does not fire disabled schedules or deleted factories', async () => {
    const { scheduler, started, state, advance } = setup([factoryWith('on', { everyMinutes: 10 }), factoryWith('off', { everyMinutes: 10, enabled: false }), factoryWith('gone', { everyMinutes: 10 })])
    scheduler.start()
    await scheduler.tick()
    state.factories = state.factories.filter((f) => f.id !== 'gone')
    await advance(10 * MIN)
    expect(started.map((s) => s.options.factoryId)).toEqual(['on'])
  })

  it('never fires runs missed while the app was closed or the machine slept', async () => {
    const { scheduler, started, advance } = setup([factoryWith('f1', { everyMinutes: 60 })])
    scheduler.start()
    await scheduler.tick()
    await advance(60 * MIN + MISSED_GRACE_MS + 1) // slept through the slot
    expect(started).toHaveLength(0)
    await advance(60 * MIN) // the next slot, planned from "now", fires on time
    expect(started).toHaveLength(1)
  })

  it('does fire a slot that is only a little late', async () => {
    const { scheduler, started, advance } = setup([factoryWith('f1', { everyMinutes: 60 })])
    scheduler.start()
    await scheduler.tick()
    await advance(60 * MIN + 2 * MIN)
    expect(started).toHaveLength(1)
  })

  it('plans daily schedules at the next local HH:MM and fires them once a day', async () => {
    const { scheduler, started, advance, clock } = setup([factoryWith('f1', { kind: 'daily', at: '09:30', everyMinutes: undefined })])
    scheduler.start()
    await scheduler.tick()
    const [info] = await scheduler.list()
    expect(info?.nextRunAt).toBe(new Date(2030, 0, 15, 9, 30).getTime())
    clock.now = new Date(2030, 0, 15, 9, 29, 40).getTime()
    await scheduler.tick()
    expect(started).toHaveLength(0)
    await advance(30_000)
    expect(started).toHaveLength(1)
    expect((await scheduler.list())[0]?.nextRunAt).toBe(new Date(2030, 0, 16, 9, 30).getTime())
  })

  it('does not run a daily schedule whose time already passed today', async () => {
    const { scheduler, started, advance } = setup([factoryWith('f1', { kind: 'daily', at: '07:00', everyMinutes: undefined })])
    scheduler.start()
    await scheduler.tick()
    await advance(2 * MIN)
    expect(started).toHaveLength(0)
    expect((await scheduler.list())[0]?.nextRunAt).toBe(new Date(2030, 0, 16, 7, 0).getTime())
  })

  it('computes next daily times strictly after the reference time', () => {
    const at = (h: number, m: number, d = 15) => new Date(2030, 0, d, h, m, 0).getTime()
    expect(nextDaily('09:00', at(8, 59))).toBe(at(9, 0))
    expect(nextDaily('09:00', at(9, 0))).toBe(at(9, 0, 16))
    expect(nextDaily('00:00', at(23, 59))).toBe(at(0, 0, 16))
  })

  it('re-plans from now when a schedule is edited', async () => {
    const { scheduler, started, state, advance } = setup([factoryWith('f1', { everyMinutes: 10 })])
    scheduler.start()
    await scheduler.tick()
    await advance(8 * MIN)
    state.factories = [factoryWith('f1', { everyMinutes: 30 })]
    await advance(2 * MIN) // the old 10-minute slot would have fired here
    expect(started).toHaveLength(0)
    await advance(28 * MIN)
    expect(started).toHaveLength(0) // re-planned at the pass that noticed the edit: 30 minutes from then
    await advance(2 * MIN)
    expect(started).toHaveLength(1)
  })

  it('lists every factory with a schedule: next/last run, and no next run when off', async () => {
    const { scheduler, advance, state } = setup([factoryWith('a', { everyMinutes: 10 }, 'Alpha'), factoryWith('b', { enabled: false }, 'Beta'), factoryWith('plain', undefined)])
    scheduler.start()
    await scheduler.tick()
    let list = await scheduler.list()
    expect(list.map((i) => i.factoryName)).toEqual(['Alpha', 'Beta'])
    expect(list[0]?.nextRunAt).toBeGreaterThan(0)
    expect(list[0]?.lastRunAt).toBeUndefined()
    expect(list[1]?.nextRunAt).toBeUndefined()
    await advance(10 * MIN)
    list = await scheduler.list()
    expect(list[0]).toMatchObject({ lastRunId: 'run1', lastRunAt: expect.any(Number) })
    state.settings = SettingsSchema.parse({ schedulerEnabled: false })
    expect((await scheduler.list())[0]?.nextRunAt).toBeUndefined()
  })

  it('shows no next run before the scheduler is started', async () => {
    const { scheduler } = setup([factoryWith('a', { everyMinutes: 10 })])
    expect((await scheduler.list())[0]?.nextRunAt).toBeUndefined()
  })

  it('takes lastRunAt from history after a restart', async () => {
    const clock = { now: 1_000_000 }
    const scheduler = new Scheduler({
      listFactories: async () => [factoryWith('a', { everyMinutes: 10 })],
      start: async () => ({ runId: 'x' }),
      isRunActive: () => false,
      getSettings: async () => SettingsSchema.parse({}),
      lastScheduledRun: async () => ({ id: 'old-run', startedAt: 123 }),
      now: () => clock.now,
      setInterval: () => ({}),
      clearInterval: () => undefined
    })
    expect((await scheduler.list())[0]).toMatchObject({ lastRunId: 'old-run', lastRunAt: 123 })
  })

  it('survives a failing start and a failing factory store', async () => {
    const clock = { now: 0 }
    let fail = true
    let boom = false
    const scheduler = new Scheduler({
      listFactories: async () => (boom ? Promise.reject(new Error('disk')) : [factoryWith('a', { everyMinutes: 5 })]),
      start: async () => {
        if (fail) throw new Error('factory deleted')
        return { runId: 'ok' }
      },
      isRunActive: () => false,
      getSettings: async () => SettingsSchema.parse({}),
      now: () => clock.now,
      setInterval: () => ({}),
      clearInterval: () => undefined
    })
    scheduler.start()
    await scheduler.tick()
    clock.now += 5 * MIN
    await scheduler.tick() // start throws: swallowed
    boom = true
    await expect(scheduler.tick()).resolves.toBeUndefined()
    boom = false
    fail = false
    clock.now += 5 * MIN
    await scheduler.tick()
    expect((await scheduler.list())[0]?.lastRunId).toBe('ok')
  })
})

describe('runDoctor', () => {
  const byId = (checks: Awaited<ReturnType<typeof runDoctor>>) => Object.fromEntries(checks.map((c) => [c.id, c]))

  async function deps(over: Partial<DoctorDeps> = {}): Promise<DoctorDeps> {
    return {
      dataDir: await tempDir('aif-doctor-'),
      secretBackend: async () => 'os-keychain',
      providers: async () => structuredClone(PRESET_PROVIDERS),
      hasSecret: async () => false,
      settings: async () => SettingsSchema.parse({}),
      findExecutable: (c) => (c === 'claude' ? '/usr/bin/claude' : null),
      gitVersion: async () => 'git version 2.43.0',
      ...over
    }
  }

  it('is all green on a healthy machine', async () => {
    const checks = byId(await runDoctor(await deps({ hasSecret: async (id) => id === 'anthropic', settings: async () => SettingsSchema.parse({ defaultProviderId: 'anthropic' }) })))
    expect(checks.secrets?.status).toBe('ok')
    expect(checks.providers?.status).toBe('ok')
    expect(checks['cli:claude-cli']).toMatchObject({ status: 'ok', detail: 'Found at /usr/bin/claude.' })
    expect(checks.git?.status).toBe('ok')
    expect(checks['data-dir']?.status).toBe('ok')
    expect(checks['default-provider']?.status).toBe('ok')
  })

  it('maps the secret storage backend to ok / warn / fail with a fix', async () => {
    const basic = byId(await runDoctor(await deps({ secretBackend: async () => 'basic-text' })))
    expect(basic.secrets).toMatchObject({ status: 'warn' })
    expect(basic.secrets?.fix).toMatch(/keyring/i)
    const none = byId(await runDoctor(await deps({ secretBackend: async () => 'unavailable' })))
    expect(none.secrets).toMatchObject({ status: 'fail' })
    expect(none.secrets?.fix).toBeTruthy()
  })

  it('fails the provider check when nothing is usable, and lists every enabled CLI separately', async () => {
    const providers = structuredClone(PRESET_PROVIDERS).map((p) => (p.id === 'codex-cli' ? { ...p, enabled: true } : p))
    const checks = byId(await runDoctor(await deps({ providers: async () => providers, findExecutable: () => null })))
    expect(checks.providers).toMatchObject({ status: 'fail' })
    expect(checks.providers?.fix).toMatch(/Settings/)
    expect(checks['cli:claude-cli']).toMatchObject({ status: 'warn' })
    expect(checks['cli:codex-cli']).toMatchObject({ status: 'warn' })
    expect(checks['cli:gemini-cli']).toBeUndefined() // disabled providers are not checked
    expect(checks['cli:claude-cli']?.fix).toMatch(/install|path/i)
  })

  it('counts API providers with a key, or local ones that need none', async () => {
    const withKey = byId(await runDoctor(await deps({ findExecutable: () => null, hasSecret: async (id) => id === 'anthropic' })))
    expect(withKey.providers?.status).toBe('ok')
    const local = structuredClone(PRESET_PROVIDERS).map((p) => (p.id === 'ollama' ? { ...p, enabled: true } : p))
    const checks = byId(await runDoctor(await deps({ providers: async () => local, findExecutable: () => null })))
    expect(checks.providers?.status).toBe('ok')
    expect(checks.providers?.detail).toContain('Local model')
  })

  it('warns about missing or unusable default providers', async () => {
    const none = byId(await runDoctor(await deps()))
    expect(none['default-provider']).toMatchObject({ status: 'warn' })
    const gone = byId(await runDoctor(await deps({ settings: async () => SettingsSchema.parse({ defaultProviderId: 'deleted' }) })))
    expect(gone['default-provider']).toMatchObject({ status: 'warn', detail: expect.stringContaining('no longer exists') })
    const unready = byId(await runDoctor(await deps({ settings: async () => SettingsSchema.parse({ defaultProviderId: 'anthropic' }) })))
    expect(unready['default-provider']).toMatchObject({ status: 'warn', detail: expect.stringContaining('not ready') })
  })

  it('warns when git is missing and fails when the data folder is not writable', async () => {
    const noGit = byId(await runDoctor(await deps({ gitVersion: async () => null })))
    expect(noGit.git).toMatchObject({ status: 'warn' })
    expect(noGit.git?.fix).toBeTruthy()
    // A directory "inside" a regular file can never be created, on any OS (ENOTDIR).
    const dir = await tempDir('aif-doctor-')
    await writeFile(join(dir, 'a-file'), 'x')
    const blocked = byId(await runDoctor(await deps({ dataDir: join(dir, 'a-file', 'data') })))
    expect(blocked['data-dir']).toMatchObject({ status: 'fail' })
    expect(blocked['data-dir']?.fix).toBeTruthy()
  })

  it('gives every non-ok check a fix and never mentions secrets', async () => {
    const providers = structuredClone(PRESET_PROVIDERS)
    const checks = await runDoctor(await deps({ providers: async () => providers, secretBackend: async () => 'basic-text', gitVersion: async () => null, hasSecret: async () => true }))
    for (const c of checks.filter((c) => c.status !== 'ok')) expect(c.fix, c.id).toBeTruthy()
    expect(JSON.stringify(checks)).not.toMatch(/sk-|api[_ ]?key\s*[:=]/i)
  })
})
