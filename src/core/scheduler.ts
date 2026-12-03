import type { StartRunOptions } from '@shared/api'
import type { Factory, RunTrigger, Schedule, ScheduleInfo, Settings } from '@shared/domain'

export const SCHEDULER_TICK_MS = 30_000
/** A run that is more than this late (the machine slept, the app was frozen) is treated as missed, not fired late. */
export const MISSED_GRACE_MS = 5 * 60_000

type TimerHandle = unknown

export interface SchedulerDeps {
  listFactories(): Promise<Factory[]>
  /** Starts a run (the RunManager's `start`). */
  start(options: StartRunOptions, trigger: RunTrigger): Promise<{ runId: string }>
  isRunActive(runId: string): boolean
  getSettings(): Promise<Settings>
  /** Most recent scheduled run of a factory from history, so `lastRunAt` survives restarts. */
  lastScheduledRun?(factoryId: string): Promise<{ id: string; startedAt: number } | undefined>
  /** Injectable clock and timers, so tests run on fake time. */
  now?: () => number
  setInterval?: (fn: () => void, ms: number) => TimerHandle
  clearInterval?: (handle: TimerHandle) => void
}

interface State {
  /** Fingerprint of the schedule this state was computed for; a changed schedule is re-planned from "now". */
  signature: string
  nextAt: number
  lastRunAt?: number
  lastRunId?: string
}

const signatureOf = (s: Schedule) => `${s.kind}|${s.everyMinutes ?? ''}|${s.at ?? ''}`

/** Next local `HH:MM` strictly after `after`. */
export function nextDaily(at: string, after: number): number {
  const [hh, mm] = at.split(':').map(Number) as [number, number]
  const candidate = new Date(after)
  candidate.setHours(hh, mm, 0, 0)
  if (candidate.getTime() <= after) candidate.setDate(candidate.getDate() + 1)
  return candidate.getTime()
}

/**
 * Fires scheduled factory runs while the app is open. It never catches up on runs missed while the
 * app was closed: every plan is computed from "now" the first time the scheduler sees a schedule.
 */
export class Scheduler {
  private readonly states = new Map<string, State>()
  private timer: TimerHandle | undefined
  private started = false
  private ticking: Promise<void> | undefined
  private readonly now: () => number

  constructor(private readonly deps: SchedulerDeps) {
    this.now = deps.now ?? Date.now
  }

  start(): void {
    if (this.started) return
    this.started = true
    const set = this.deps.setInterval ?? ((fn, ms) => setInterval(fn, ms))
    this.timer = set(() => void this.tick(), SCHEDULER_TICK_MS)
    ;(this.timer as { unref?: () => void } | undefined)?.unref?.()
    void this.tick()
  }

  stop(): void {
    this.started = false
    if (this.timer !== undefined) (this.deps.clearInterval ?? ((h) => clearInterval(h as NodeJS.Timeout)))(this.timer)
    this.timer = undefined
  }

  /** One scheduling pass. Public so tests (and `start`) can drive it. Overlapping calls share one pass. */
  tick(): Promise<void> {
    this.ticking ??= this.pass()
      .catch(() => undefined) // a failing factory store must never take the app down
      .finally(() => (this.ticking = undefined))
    return this.ticking
  }

  async list(): Promise<ScheduleInfo[]> {
    const [factories, settings] = await Promise.all([this.deps.listFactories(), this.deps.getSettings()])
    this.sync(factories)
    const infos: ScheduleInfo[] = []
    for (const factory of factories) {
      if (!factory.schedule) continue
      const state = this.states.get(factory.id)
      let lastRunAt = state?.lastRunAt
      let lastRunId = state?.lastRunId
      if (lastRunAt === undefined && this.deps.lastScheduledRun) {
        const last = await this.deps.lastScheduledRun(factory.id).catch(() => undefined)
        lastRunAt = last?.startedAt
        lastRunId = last?.id
      }
      const planned = this.started && settings.schedulerEnabled && factory.schedule.enabled
      infos.push({
        factoryId: factory.id,
        factoryName: factory.name,
        schedule: factory.schedule,
        ...(planned && state ? { nextRunAt: state.nextAt } : {}),
        ...(lastRunAt !== undefined ? { lastRunAt } : {}),
        ...(lastRunId !== undefined ? { lastRunId } : {})
      })
    }
    return infos
  }

  /* ------------------------------------------------------------------ */

  /** Make `states` reflect the current factories: drop deleted/disabled ones, (re)plan new or changed ones. */
  private sync(factories: Factory[]): void {
    const now = this.now()
    const live = new Set<string>()
    for (const factory of factories) {
      const schedule = factory.schedule
      if (!schedule?.enabled) {
        this.forgetPlan(factory.id)
        continue
      }
      live.add(factory.id)
      const existing = this.states.get(factory.id)
      const signature = signatureOf(schedule)
      if (existing && existing.signature === signature) continue
      const next = this.plan(schedule, now)
      if (next === undefined) {
        this.forgetPlan(factory.id)
        live.delete(factory.id)
        continue
      }
      this.states.set(factory.id, { ...existing, signature, nextAt: next })
    }
    const present = new Set(factories.map((f) => f.id))
    for (const id of [...this.states.keys()]) {
      if (!present.has(id)) this.states.delete(id) // factory deleted
      else if (!live.has(id)) this.forgetPlan(id)
    }
  }

  /** Keep what we know about the last run, but stop planning. */
  private forgetPlan(id: string): void {
    const state = this.states.get(id)
    if (!state) return
    if (state.lastRunId === undefined) this.states.delete(id)
    else this.states.set(id, { ...state, signature: '', nextAt: Number.POSITIVE_INFINITY })
  }

  private plan(schedule: Schedule, from: number): number | undefined {
    if (schedule.kind === 'interval') return schedule.everyMinutes ? from + schedule.everyMinutes * 60_000 : undefined
    return schedule.at ? nextDaily(schedule.at, from) : undefined
  }

  private async pass(): Promise<void> {
    const [factories, settings] = await Promise.all([this.deps.listFactories(), this.deps.getSettings()])
    this.sync(factories)
    const now = this.now()
    for (const factory of factories) {
      const schedule = factory.schedule
      const state = this.states.get(factory.id)
      if (!schedule?.enabled || !state || state.nextAt > now) continue

      // Always plan the next occurrence first, so a skip or a failure cannot cause a tight retry loop.
      const late = now - state.nextAt
      state.nextAt = this.plan(schedule, now) ?? Number.POSITIVE_INFINITY

      if (!settings.schedulerEnabled) continue
      if (late > MISSED_GRACE_MS) continue // missed (sleep / freeze): do not run late
      if (!schedule.input.trim()) continue
      if (state.lastRunId && this.deps.isRunActive(state.lastRunId)) continue // previous scheduled run still going

      try {
        const { runId } = await this.deps.start({ factoryId: factory.id, input: schedule.input }, 'schedule')
        state.lastRunAt = now
        state.lastRunId = runId
      } catch {
        /* e.g. factory deleted between listing and starting; the next pass sorts it out */
      }
    }
  }
}
