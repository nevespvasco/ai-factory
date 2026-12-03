import type { ApprovalDecision, StartRunOptions } from '@shared/api'
import type { Factory, Run, RunEvent, RunSummary, StepRun } from '@shared/domain'
import { AppError } from '../errors'
import type { DistributiveOmit, RunStore } from '../store/stores'
import { createRun, executeRun, type EngineEvent, type EngineHost, type ResolvedProvider } from './engine'

export interface RunManagerDeps {
  runs: RunStore
  getFactory(id: string): Promise<Factory | null>
  resolveProvider: EngineHost['resolveProvider']
  buildFiles: EngineHost['buildFiles']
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

  async start(options: StartRunOptions): Promise<{ runId: string }> {
    const factory = await this.deps.getFactory(options.factoryId)
    if (!factory) throw new AppError('Factory not found.', 'not-found')
    if (!options.input.trim()) throw new AppError('Describe the task before running.', 'invalid')
    return this.launch(factory, options.input, { providerId: options.providerId, model: options.model })
  }

  async rerun(runId: string): Promise<{ runId: string }> {
    const previous = await this.deps.runs.get(runId)
    if (!previous) throw new AppError('Run not found.', 'not-found')
    return this.launch(previous.factory, previous.input, {})
  }

  private async launch(
    factory: Factory,
    input: string,
    override: { providerId?: string; model?: string }
  ): Promise<{ runId: string }> {
    const run = createRun(factory, input)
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
      buildMemory: (f) => this.deps.buildMemory(f),
      remember: (f, step: StepRun, text) => this.deps.remember(f, step, text),
      requestApproval: (path, gate) =>
        new Promise<ApprovalDecision>((resolve, reject) => {
          const onAbort = () => {
            active.pending.delete(path)
            reject(new AppError('Cancelled', 'cancelled'))
          }
          if (active.controller.signal.aborted) return onAbort()
          active.controller.signal.addEventListener('abort', onAbort, { once: true })
          active.pending.set(path, {
            gate,
            resolve: (decision) => {
              active.controller.signal.removeEventListener('abort', onAbort)
              active.pending.delete(path)
              resolve(decision)
            }
          })
        }),
      emit: (event) => this.record(active, event as EngineEvent)
    }

    active.done = executeRun({ run, host, signal: active.controller.signal, override }).then(async (finished) => {
      await this.record(active, { type: 'run.finished', status: finished.status, error: finished.error, usage: finished.usage })
      await this.deps.runs.save(finished)
      this.active.delete(run.id)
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
    return [...this.active.values()].map((a) => ({
      id: a.run.id,
      factoryId: a.run.factoryId,
      factoryName: a.run.factoryName,
      status: a.run.status,
      startedAt: a.run.startedAt,
      usage: a.run.usage,
      input: a.run.input.slice(0, 280),
      stepCount: a.run.stepRuns.length
    }))
  }

  isActive(runId: string): boolean {
    return this.active.has(runId)
  }

  /** Persist + publish in order, per run, so `seq` matches delivery order. */
  private record(active: ActiveRun, event: DistributiveOmit<RunEvent, 'seq' | 'ts' | 'runId'>): Promise<void> {
    const task = active.chain.then(async () => {
      const full = await this.deps.runs.append(active.run.id, event)
      if (event.type === 'step.finished' || event.type === 'approval.requested' || event.type === 'approval.resolved')
        await this.deps.runs.save(active.run)
      this.deps.publish(full)
    })
    active.chain = task.catch(() => undefined)
    return task
  }
}

export type { ResolvedProvider }
