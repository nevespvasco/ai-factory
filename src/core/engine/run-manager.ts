import type { ApprovalDecision, StartRunOptions } from '@shared/api'
import type { Factory, Run, RunEvent, RunSummary, RunTrigger, StepRun } from '@shared/domain'
import { AppError } from '../errors'
import type { DistributiveOmit } from '../store/stores'
import { RunStore } from '../store/stores'
import { createRun, executeRun, type EngineEvent, type EngineHost, type ResolvedProvider } from './engine'

export interface RunManagerDeps {
  runs: RunStore
  getFactory(id: string): Promise<Factory | null>
  resolveProvider: EngineHost['resolveProvider']
  buildFiles: EngineHost['buildFiles']
  buildDiff: EngineHost['buildDiff']
  runCommand: EngineHost['runCommand']
  buildMemory: EngineHost['buildMemory']
  remember: EngineHost['remember']
  maxRunsKept(): Promise<number>
  /** Called for every event after it has been persisted (UI push channel). */
  publish(event: RunEvent): void
}

interface ActiveRun {
  run: Run
  controller: AbortController
  pending: Map<string, { gate: 'before' | 'after'; resolve: (d: ApprovalDecision) => void }>
  chain: Promise<unknown>
  done: Promise<Run>
}

/** Owns in-flight runs: lifecycle, human approvals, cancellation, persistence and the audit trail. */
export class RunManager {
  private readonly active = new Map<string, ActiveRun>()

  constructor(private readonly deps: RunManagerDeps) {}

  /** Mark runs left "running" by a crash or quit as failed, so history never lies. */
  async recoverInterrupted(): Promise<void> {
    for (const summary of await this.deps.runs.list()) {
      if (summary.status !== 'running' && summary.status !== 'awaiting-approval') continue
      const run = await this.deps.runs.get(summary.id)
      if (!run) continue
      run.status = 'failed'
      run.error = 'Interrupted: the app closed while this run was in progress.'
      run.finishedAt = Date.now()
      for (const step of run.stepRuns)
        if (step.status === 'running' || step.status === 'awaiting-approval') step.status = 'failed'
      await this.deps.runs.save(run)
      await this.deps.runs.append(run.id, { type: 'run.finished', status: 'failed', error: run.error, usage: run.usage })
    }
  }

  async start(options: StartRunOptions, trigger: RunTrigger = 'manual'): Promise<{ runId: string }> {
    const factory = await this.deps.getFactory(options.factoryId)
    if (!factory) throw new AppError('Factory not found.', 'not-found')
    if (!options.input.trim()) throw new AppError('Describe the task before running.', 'invalid')
    return this.launch(factory, options.input, { providerId: options.providerId, model: options.model }, { trigger })
  }

  async rerun(runId: string): Promise<{ runId: string }> {
    const previous = await this.deps.runs.get(runId)
    if (!previous) throw new AppError('Run not found.', 'not-found')
    return this.launch(previous.factory, previous.input, {}, { trigger: 'rerun' })
  }

  /**
   * New run from a failed or cancelled one: same factory snapshot and input, the old run's
   * succeeded top-level steps reused as-is, execution continuing at the first unfinished step.
   * (A loop or group that did not finish restarts from its beginning.)
   */
  async resume(runId: string): Promise<{ runId: string }> {
    const previous = await this.deps.runs.get(runId)
    if (!previous) throw new AppError('Run not found.', 'not-found')
    if (this.active.has(runId) || (previous.status !== 'failed' && previous.status !== 'cancelled'))
      throw new AppError('Only a failed or cancelled run can be resumed.', 'invalid')
    return this.launch(previous.factory, previous.input, {}, { trigger: 'resume', resumedFrom: previous.id, seed: previous.stepRuns })
  }

  private async launch(
    factory: Factory,
    input: string,
    override: { providerId?: string; model?: string },
    extra: { trigger: RunTrigger; resumedFrom?: string; seed?: StepRun[] }
  ): Promise<{ runId: string }> {
    const run = createRun(factory, input, { trigger: extra.trigger, resumedFrom: extra.resumedFrom })
    const active: ActiveRun = {
      run,
      controller: new AbortController(),
      pending: new Map(),
      chain: Promise.resolve(),
      done: undefined as unknown as Promise<Run>
    }
    this.active.set(run.id, active)
    await this.deps.runs.save(run)
    await this.record(active, { type: 'run.started', run: structuredClone(run) })

    const host: EngineHost = {
      resolveProvider: (selector, f) => this.deps.resolveProvider(selector, f),
      buildFiles: (f) => this.deps.buildFiles(f),
      buildDiff: (f) => this.deps.buildDiff(f),
      runCommand: (command, options) => this.deps.runCommand(command, options),
      buildMemory: (f) => this.deps.buildMemory(f),
      remember: (f, step: StepRun, text) => this.deps.remember(f, step, text),
      requestApproval: (path, gate, signal) =>
        new Promise<ApprovalDecision>((resolve, reject) => {
          const signals = signal ? [active.controller.signal, signal] : [active.controller.signal]
          const cleanup = () => signals.forEach((s) => s.removeEventListener('abort', onAbort))
          const onAbort = () => {
            cleanup()
            active.pending.delete(path)
            reject(new AppError('Cancelled', 'cancelled'))
          }
          if (signals.some((s) => s.aborted)) return onAbort()
          signals.forEach((s) => s.addEventListener('abort', onAbort, { once: true }))
          active.pending.set(path, {
            gate,
            resolve: (decision) => {
              cleanup()
              active.pending.delete(path)
              resolve(decision)
            }
          })
        }),
      emit: (event) => this.record(active, event as EngineEvent)
    }

    active.done = executeRun({ run, host, signal: active.controller.signal, override, seed: extra.seed }).then(async (finished) => {
      // `record` saves the final snapshot and leaves the active set *before* publishing `run.finished`, so
      // anyone reacting to that event (the UI, tests) reads the final run and no longer sees it as active.
      await this.record(active, { type: 'run.finished', status: finished.status, error: finished.error, usage: finished.usage })
      const keep = await this.deps.maxRunsKept()
      await this.deps.runs.prune(keep).catch(() => undefined)
      return finished
    })
    // Failures inside bookkeeping must not become unhandled rejections.
    active.done.catch(() => this.active.delete(run.id))
    return { runId: run.id }
  }

  /** Resolves when the run has finished. Test helper and used by shutdown. */
  async wait(runId: string): Promise<Run | undefined> {
    return this.active.get(runId)?.done
  }

  cancel(runId: string): void {
    this.active.get(runId)?.controller.abort()
  }

  cancelAll(): void {
    for (const a of this.active.values()) a.controller.abort()
  }

  resolveApproval(runId: string, path: string, decision: ApprovalDecision): void {
    const pending = this.active.get(runId)?.pending.get(path)
    if (!pending) throw new AppError('Nothing is waiting for approval at that step (it may already be resolved).', 'not-found')
    pending.resolve(decision)
  }

  listActive(): RunSummary[] {
    return [...this.active.values()].map((a) => ({ ...RunStore.summarize(a.run), usage: { ...a.run.usage } }))
  }

  isActive(runId: string): boolean {
    return this.active.has(runId)
  }

  /** Persist + publish in order, per run, so `seq` matches delivery order. */
  private record(active: ActiveRun, event: DistributiveOmit<RunEvent, 'seq' | 'ts' | 'runId'>): Promise<void> {
    const task = active.chain.then(async () => {
      const full = await this.deps.runs.append(active.run.id, event)
      if (
        event.type === 'step.finished' ||
        event.type === 'approval.requested' ||
        event.type === 'approval.resolved' ||
        event.type === 'run.finished'
      )
        await this.deps.runs.save(active.run)
      if (event.type === 'run.finished') this.active.delete(active.run.id)
      this.deps.publish(full)
    })
    active.chain = task.catch(() => undefined)
    return task
  }
}

export type { ResolvedProvider }
