import { estimateTokens, newId, type Factory, type Run, type RunEvent, type Step, type StepRun, type Usage } from '@shared/domain'
import type { ApprovalDecision } from '@shared/api'
import { renderTemplate } from '@shared/template'
import { AppError, errorMessage, isAbort } from '../errors'
import type { ModelProvider } from '../providers/types'

export interface ResolvedProvider {
  provider: ModelProvider
  providerId: string
  providerName: string
  model?: string
}

export type EngineEvent =
  | { type: 'step.started'; step: StepRun }
  | { type: 'step.delta'; path: string; text: string }
  | { type: 'step.finished'; step: StepRun }
  | { type: 'approval.requested'; path: string; gate: 'before' | 'after'; step: StepRun }
  | { type: 'approval.resolved'; path: string; action: 'approve' | 'reject'; edited: boolean }
  | { type: 'memory.saved'; entryId: string; path: string }

/** Everything the engine needs from the outside world. */
export interface EngineHost {
  resolveProvider(selector: { providerId?: string; model?: string }, factory: Factory): Promise<ResolvedProvider>
  /** The `{{files}}` block. Called lazily, at most once per run. */
  buildFiles(factory: Factory): Promise<string>
  buildMemory(factory: Factory): Promise<string>
  remember(factory: Factory, step: StepRun, text: string): Promise<string>
  requestApproval(path: string, gate: 'before' | 'after'): Promise<ApprovalDecision>
  emit(event: EngineEvent): void | Promise<void>
}

export interface ExecuteOptions {
  run: Run
  host: EngineHost
  signal: AbortSignal
  /** Run-level provider/model override. */
  override?: { providerId?: string; model?: string }
  /** Retries for transient provider failures that happen before any output was produced. */
  maxRetries?: number
  retryDelayMs?: number
}

class Stop extends Error {
  constructor(
    readonly status: 'failed' | 'cancelled',
    message: string
  ) {
    super(message)
  }
}

const addUsage = (a: Usage, b: Partial<Usage>): Usage => ({
  inputTokens: a.inputTokens + (b.inputTokens ?? 0),
  outputTokens: a.outputTokens + (b.outputTokens ?? 0)
})

/**
 * Execute a run to completion, mutating `run` (stepRuns, status, usage) and emitting events.
 * Never throws for workflow-level failures: the outcome is in `run.status` / `run.error`.
 */
export async function executeRun(options: ExecuteOptions): Promise<Run> {
  const { run, host, signal } = options
  const factory = run.factory
  const outputs = new Map<string, string>()
  let previous = ''
  let filesBlock: string | undefined
  let memoryBlock: string | undefined

  const emit = async (event: EngineEvent) => {
    await host.emit(event)
  }
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms)
      signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
    })
  const checkAbort = () => {
    if (signal.aborted) throw new Stop('cancelled', 'Cancelled by user')
  }

  const upsert = (step: StepRun) => {
    const index = run.stepRuns.findIndex((s) => s.path === step.path)
    if (index === -1) run.stepRuns.push(step)
    else run.stepRuns[index] = step
  }

  const gate = async (step: StepRun, which: 'before' | 'after'): Promise<ApprovalDecision> => {
    step.status = 'awaiting-approval'
    step.gate = which
    run.status = 'awaiting-approval'
    await emit({ type: 'approval.requested', path: step.path, gate: which, step: { ...step } })
    const decision = await host.requestApproval(step.path, which)
    run.status = 'running'
    step.status = 'running'
    step.gate = undefined
    await emit({
      type: 'approval.resolved',
      path: step.path,
      action: decision.action,
      edited: decision.action === 'approve' && decision.editedOutput !== undefined && decision.editedOutput !== step.output
    })
    if (decision.action === 'reject') {
      step.status = 'cancelled'
      step.finishedAt = Date.now()
      const reason = decision.reason ? `: ${decision.reason}` : ''
      step.error = `Rejected at ${which} gate${reason}`
      await emit({ type: 'step.finished', step: { ...step } })
      throw new Stop('cancelled', `Rejected at "${step.title}"${reason}`)
    }
    return decision
  }

  const runLeaf = async (step: Step, path: string, iteration: number | undefined): Promise<void> => {
    checkAbort()
    const stepRun: StepRun = {
      path,
      stepId: step.id,
      title: step.title,
      kind: step.kind,
      iteration,
      status: 'running',
      output: '',
      startedAt: Date.now()
    }
    upsert(stepRun)

    // Render the prompt (files/memory are computed lazily and cached).
    const mentions = (name: string) => new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`).test(`${step.prompt}\n${step.system}`)
    if (filesBlock === undefined && mentions('files')) filesBlock = await host.buildFiles(factory).catch((e) => {
      throw new Stop('failed', errorMessage(e))
    })
    if (memoryBlock === undefined && mentions('memory')) memoryBlock = await host.buildMemory(factory)
    const vars: Record<string, string> = {
      input: run.input,
      files: filesBlock ?? '',
      memory: memoryBlock ?? '',
      previous,
      iteration: String(iteration ?? 1)
    }
    for (const [id, text] of outputs) vars[`steps.${id}.output`] = text
    stepRun.prompt = renderTemplate(step.prompt, vars).text
    const system = renderTemplate(step.system, vars).text

    try {
      let resolved: ResolvedProvider
      try {
        resolved = await host.resolveProvider(
          { providerId: step.providerId ?? options.override?.providerId, model: step.model ?? (step.providerId ? undefined : options.override?.model) },
          factory
        )
      } catch (e) {
        throw new Stop('failed', errorMessage(e))
      }
      stepRun.providerId = resolved.providerId
      stepRun.providerName = resolved.providerName
      stepRun.model = resolved.model

      await emit({ type: 'step.started', step: { ...stepRun } })

      if (step.gate === 'before') await gate(stepRun, 'before')

      const maxRetries = options.maxRetries ?? 2
      let attempt = 0
      let usage: Usage = { inputTokens: 0, outputTokens: 0 }
      for (;;) {
        checkAbort()
        stepRun.output = ''
        let reported = false
        try {
          for await (const chunk of resolved.provider.generate({
            system: system || undefined,
            prompt: stepRun.prompt,
            model: resolved.model,
            cwd: factory.context.projectPath,
            signal
          })) {
            if (chunk.type === 'text') {
              stepRun.output += chunk.text
              await emit({ type: 'step.delta', path, text: chunk.text })
            } else {
              reported = true
              usage = addUsage(usage, chunk.usage)
            }
          }
          if (!reported) usage = { inputTokens: estimateTokens(stepRun.prompt), outputTokens: estimateTokens(stepRun.output) }
          break
        } catch (error) {
          if (signal.aborted || isAbort(error)) throw new Stop('cancelled', 'Cancelled by user')
          const retryable = error instanceof AppError && error.retryable && stepRun.output === ''
          if (retryable && attempt < maxRetries) {
            attempt++
            await sleep((options.retryDelayMs ?? 1500) * attempt)
            continue
          }
          throw new Stop('failed', errorMessage(error))
        }
      }
      stepRun.usage = usage
      run.usage = addUsage(run.usage, usage)

      if (step.gate === 'after') {
        const decision = await gate(stepRun, 'after')
        if (decision.action === 'approve' && decision.editedOutput !== undefined) stepRun.output = decision.editedOutput
      }

      stepRun.status = 'succeeded'
      stepRun.finishedAt = Date.now()
      outputs.set(step.id, stepRun.output)
      previous = stepRun.output
      if (step.remember && stepRun.output.trim()) {
        const entryId = await host.remember(factory, stepRun, stepRun.output)
        await emit({ type: 'memory.saved', entryId, path })
      }
      await emit({ type: 'step.finished', step: { ...stepRun } })
    } catch (raw) {
      const error =
        raw instanceof Stop
          ? raw
          : signal.aborted || isAbort(raw)
            ? new Stop('cancelled', 'Cancelled by user')
            : new Stop('failed', errorMessage(raw))
      if (stepRun.finishedAt === undefined) {
        stepRun.status = error instanceof Stop && error.status === 'cancelled' ? 'cancelled' : 'failed'
        stepRun.error = errorMessage(error)
        stepRun.finishedAt = Date.now()
        await emit({ type: 'step.finished', step: { ...stepRun } })
      }
      throw error
    }
  }

  const runSteps = async (steps: Step[], prefix: string, iteration?: number): Promise<void> => {
    for (const step of steps) {
      checkAbort()
      const path = `${prefix}${step.id}`
      if (step.disabled) {
        const skipped: StepRun = { path, stepId: step.id, title: step.title, kind: step.kind, iteration, status: 'skipped', output: '' }
        upsert(skipped)
        await emit({ type: 'step.finished', step: skipped })
        continue
      }
      if (step.kind === 'loop') {
        const loopRun: StepRun = {
          path, stepId: step.id, title: step.title, kind: 'loop', iteration, status: 'running', output: '', startedAt: Date.now()
        }
        upsert(loopRun)
        await emit({ type: 'step.started', step: { ...loopRun } })
        const max = step.maxIterations ?? 3
        const body = step.steps ?? []
        const stopText = step.stopWhen?.trim().toLowerCase()
        try {
          for (let i = 1; i <= max; i++) {
            await runSteps(body, `${step.id}#${i}/`, i)
            const last = body.filter((s) => !s.disabled).map((s) => outputs.get(s.id) ?? '')
            loopRun.output = last[last.length - 1] ?? ''
            if (stopText && last.some((o) => o.toLowerCase().includes(stopText))) break
          }
          loopRun.status = 'succeeded'
        } catch (error) {
          loopRun.status = error instanceof Stop && error.status === 'cancelled' ? 'cancelled' : 'failed'
          loopRun.error = errorMessage(error)
          throw error
        } finally {
          loopRun.finishedAt = Date.now()
          await emit({ type: 'step.finished', step: { ...loopRun } })
        }
        continue
      }
      await runLeaf(step, path, iteration)
    }
  }

  try {
    if (factory.steps.every((s) => s.disabled)) throw new Stop('failed', 'This factory has no enabled steps.')
    await runSteps(factory.steps, '')
    run.status = 'succeeded'
  } catch (error) {
    if (error instanceof Stop) {
      run.status = error.status
      run.error = error.message
    } else {
      run.status = 'failed'
      run.error = errorMessage(error)
    }
  }
  // Anything still pending after a stop was never reached.
  for (const step of run.stepRuns) if (step.status === 'running' || step.status === 'awaiting-approval') step.status = run.status === 'cancelled' ? 'cancelled' : 'failed'
  run.finishedAt = Date.now()
  return run
}

export function createRun(factory: Factory, input: string): Run {
  return {
    id: newId('run'),
    factoryId: factory.id,
    factoryName: factory.name,
    input,
    status: 'running',
    startedAt: Date.now(),
    stepRuns: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    factory: structuredClone(factory)
  }
}

export type { RunEvent }
