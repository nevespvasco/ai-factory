import type { ApprovalDecision } from '@shared/api'
import {
  estimateTokens,
  newId,
  type Artifact,
  type Factory,
  type Run,
  type RunEvent,
  type RunStatus,
  type RunSummary,
  type Step,
  type StepRun,
  type Usage
} from '@shared/domain'

/**
 * Simulated run engine for the mock API: streams text in small chunks on timers, pauses at approval
 * gates, iterates loops and produces proposed files. Mirrors the event protocol of the real engine.
 */

type EventBody = RunEvent extends infer E ? (E extends RunEvent ? Omit<E, 'seq' | 'ts' | 'runId'> : never) : never

const FENCE = '```'
const CANCELLED = Symbol('cancelled')

class RunAbort extends Error {
  constructor(
    readonly status: Extract<RunStatus, 'failed' | 'cancelled'>,
    message: string
  ) {
    super(message)
  }
}

interface LiveRun {
  run: Run
  events: RunEvent[]
  seq: number
  cancelled: boolean
  fast: boolean
  clock: () => number
  pending: Map<string, (decision: ApprovalDecision | typeof CANCELLED) => void>
}

export interface StartOverrides {
  providerId?: string
  model?: string
  /** Seeding: skip delays, auto-approve gates and use synthetic timestamps. */
  fast?: { startedAt: number }
}

export interface EngineDeps {
  defaultProviderId(): string | undefined
  providerName(id: string | undefined): string | undefined
  memoryText(factoryId: string): string
  projectFiles(): string[]
  fileExists(file: string): boolean
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))

function renderPrompt(template: string, vars: Record<string, string>, outputs: Map<string, string>): string {
  return template.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_match, name: string) => {
    const ref = /^steps\.([^.\s]+)\.output$/.exec(name)
    if (ref) return outputs.get(ref[1] ?? '') ?? ''
    return vars[name] ?? ''
  })
}

function slug(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'feature'
}

function generateOutput(step: Step, input: string, iteration: number | undefined): string {
  const topic = input.trim().split('\n')[0]?.slice(0, 80) || 'the task'
  const name = slug(input)
  switch (step.kind) {
    case 'plan':
      return `## Plan for ${topic}\n\n1. Read the existing handlers in \`src/routes\` and the shared error type.\n2. Add a small, well-tested module in \`src/lib/${name}.ts\`.\n3. Wire it into \`src/index.ts\` behind a config flag.\n4. Cover the edge cases with tests.\n\n**Risks**\n\n- Behaviour changes for existing clients if the defaults are too strict.\n- The module must stay free of global state so it is easy to test.\n\n> Open question: should limits be configurable per route?`
    case 'generate':
      return `I'll implement **${topic}** as a small module plus the wiring.\n\n${FENCE}ts file=src/lib/${name}.ts\nexport interface Options {\n  limit: number\n  windowMs: number\n}\n\nexport function create(options: Options) {\n  const hits = new Map<string, number[]>()\n  return function allow(key: string, now = Date.now()): boolean {\n    const recent = (hits.get(key) ?? []).filter((t) => now - t < options.windowMs)\n    if (recent.length >= options.limit) return false\n    hits.set(key, [...recent, now])\n    return true\n  }\n}\n${FENCE}\n\nAnd the wiring in the entry point:\n\n${FENCE}ts file=src/index.ts\nimport { create } from './lib/${name}'\n\nconst allow = create({ limit: 100, windowMs: 60_000 })\n\nexport function handle(request: { ip: string }) {\n  if (!allow(request.ip)) return { status: 429, error: 'Too many requests' }\n  return { status: 200, data: 'ok' }\n}\n${FENCE}\n\nNotes:\n\n- Time is injectable, so tests do not need fake timers.\n- Keys are plain strings; callers decide what to rate limit on.`
    case 'review':
      if ((iteration ?? 1) >= 2) return `Re-read the updated files: the window is now pruned on every call and the limit is validated.\n\n**LGTM** — no blocking issues left.`
      return `Found two issues:\n\n1. **Medium** — \`hits\` grows without bound for keys that never return. Prune stale keys.\n2. **Low** — \`limit\` and \`windowMs\` are not validated; a zero window disables limiting silently.\n\nPlease address both before merging.`
    case 'refine':
      return `Addressed the feedback (iteration ${iteration ?? 1}).\n\n${FENCE}ts file=src/lib/${name}.ts\nexport interface Options {\n  limit: number\n  windowMs: number\n}\n\nexport function create(options: Options) {\n  if (options.limit < 1 || options.windowMs < 1) throw new RangeError('limit and windowMs must be positive')\n  const hits = new Map<string, number[]>()\n  return function allow(key: string, now = Date.now()): boolean {\n    for (const [k, times] of hits) {\n      if (times.every((t) => now - t >= options.windowMs)) hits.delete(k)\n    }\n    const recent = (hits.get(key) ?? []).filter((t) => now - t < options.windowMs)\n    if (recent.length >= options.limit) return false\n    hits.set(key, [...recent, now])\n    return true\n  }\n}\n${FENCE}`
    case 'test':
      return `Regression tests:\n\n${FENCE}ts file=tests/${name}.test.ts\nimport { describe, expect, it } from 'vitest'\nimport { create } from '../src/lib/${name}'\n\ndescribe('${name}', () => {\n  it('blocks after the limit', () => {\n    const allow = create({ limit: 2, windowMs: 1000 })\n    expect([allow('a', 0), allow('a', 1), allow('a', 2)]).toEqual([true, true, false])\n  })\n\n  it('recovers after the window', () => {\n    const allow = create({ limit: 1, windowMs: 1000 })\n    allow('a', 0)\n    expect(allow('a', 1001)).toBe(true)\n  })\n})\n${FENCE}`
    case 'document':
      return `## Changelog\n\n### Added\n\n- Request rate limiting for ${topic}. Defaults to **100 requests per minute** per client.\n\n### Notes\n\n| Setting | Default |\n| --- | --- |\n| \`limit\` | 100 |\n| \`windowMs\` | 60000 |\n\nSee \`src/lib/${name}.ts\`.`
    case 'custom':
    case 'loop':
      return `Here is a draft based on your input:\n\n- ${topic}\n- Keep the tone friendly and concise.\n- Lead with what changes for the customer.\n\n*Edit freely before sharing.*`
  }
}

export function extractArtifacts(
  runId: string,
  step: StepRun,
  exists: (file: string) => boolean
): Artifact[] {
  const found: Artifact[] = []
  for (const match of step.output.matchAll(/```([\w+-]*)[^\n]*?\bfile=(\S+)[^\n]*\n([\s\S]*?)```/g)) {
    const file = match[2] ?? ''
    found.push({ runId, path: step.path, file, language: match[1] || 'text', content: match[3] ?? '', exists: exists(file) })
  }
  return found
}

export class MockRunEngine {
  private readonly runs = new Map<string, LiveRun>()
  private readonly listeners = new Set<(event: RunEvent) => void>()

  constructor(private readonly deps: EngineDeps) {}

  onEvent(listener: (event: RunEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(factory: Factory, input: string, overrides: StartOverrides = {}): string {
    const fast = overrides.fast
    let tick = 0
    const clock = fast ? () => fast.startedAt + 1_400 * tick++ : () => Date.now()
    const run: Run = {
      id: newId('run'),
      factoryId: factory.id,
      factoryName: factory.name,
      input,
      status: 'running',
      startedAt: clock(),
      stepRuns: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      factory: structuredClone(factory)
    }
    const live: LiveRun = { run, events: [], seq: 0, cancelled: false, fast: fast !== undefined, clock, pending: new Map() }
    this.runs.set(run.id, live)
    this.emit(live, { type: 'run.started', run: structuredClone(run) })
    void this.execute(live, overrides)
    return run.id
  }

  cancel(runId: string): void {
    const live = this.runs.get(runId)
    if (!live) throw new Error('Run not found')
    live.cancelled = true
    for (const resolve of live.pending.values()) resolve(CANCELLED)
  }

  resolveApproval(runId: string, path: string, decision: ApprovalDecision): void {
    const resolve = this.runs.get(runId)?.pending.get(path)
    if (!resolve) throw new Error('Nothing is waiting for approval on this step')
    resolve(decision)
  }

  get(runId: string): Run | null {
    const live = this.runs.get(runId)
    return live ? structuredClone(live.run) : null
  }

  events(runId: string): RunEvent[] {
    return structuredClone(this.runs.get(runId)?.events ?? [])
  }

  delete(runId: string): void {
    if (!this.runs.delete(runId)) throw new Error('Run not found')
  }

  summaries(): RunSummary[] {
    return [...this.runs.values()]
      .map(({ run }) => ({
        id: run.id,
        factoryId: run.factoryId,
        factoryName: run.factoryName,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        usage: run.usage,
        input: run.input,
        stepCount: run.stepRuns.length,
        failedStep: run.stepRuns.find((s) => s.status === 'failed')?.title
      }))
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  artifacts(runId: string, path: string): Artifact[] {
    const step = this.runs.get(runId)?.run.stepRuns.find((s) => s.path === path)
    return step ? extractArtifacts(runId, step, this.deps.fileExists) : []
  }

  recordApplied(runId: string, file: string, bytes: number): void {
    const live = this.runs.get(runId)
    if (live) this.emit(live, { type: 'artifact.applied', file, bytes })
  }

  /* ------------------------------------------------------------------ */

  private emit(live: LiveRun, body: EventBody): void {
    // Like the real engine: deltas are ephemeral and reuse the last persisted seq.
    if (body.type !== 'step.delta') live.seq++
    const event = { ...body, seq: live.seq, ts: live.clock(), runId: live.run.id } as RunEvent
    if (event.type !== 'step.delta') live.events.push(event)
    for (const listener of this.listeners) listener(structuredClone(event))
  }

  private async execute(live: LiveRun, overrides: StartOverrides): Promise<void> {
    const { run } = live
    const outputs = new Map<string, string>()
    const state = { previous: '' }
    const context = { overrides, outputs, state }
    let status: RunStatus = 'succeeded'
    let error: string | undefined
    try {
      await this.runList(live, run.factory.steps, undefined, context)
    } catch (caught) {
      status = caught instanceof RunAbort ? caught.status : 'failed'
      error = caught instanceof Error ? caught.message : 'Unexpected error'
    }
    const usage = run.stepRuns.reduce<Usage>(
      (sum, s) => ({
        inputTokens: sum.inputTokens + (s.usage?.inputTokens ?? 0),
        outputTokens: sum.outputTokens + (s.usage?.outputTokens ?? 0)
      }),
      { inputTokens: 0, outputTokens: 0 }
    )
    run.status = status
    run.usage = usage
    run.finishedAt = live.clock()
    if (error) run.error = error
    this.emit(live, { type: 'run.finished', status, usage, ...(error ? { error } : {}) })
  }

  private async runList(
    live: LiveRun,
    steps: readonly Step[],
    loop: { id: string; iteration: number } | undefined,
    context: ExecContext
  ): Promise<void> {
    for (const step of steps) {
      this.assertActive(live)
      const path = loop ? `${loop.id}#${loop.iteration}/${step.id}` : step.id
      if (step.disabled) {
        this.finishStep(live, this.begin(live, step, path, loop?.iteration, context, 'skipped'), 'skipped')
        continue
      }
      if (step.kind === 'loop') await this.runLoop(live, step, context)
      else await this.runStep(live, step, path, loop?.iteration, context)
    }
  }

  private async runLoop(live: LiveRun, step: Step, context: ExecContext): Promise<void> {
    const loopRun = this.begin(live, step, step.id, undefined, context, 'running')
    const max = step.maxIterations ?? 3
    let done = 0
    for (let iteration = 1; iteration <= max; iteration++) {
      const before = live.run.stepRuns.length
      await this.runList(live, step.steps ?? [], { id: step.id, iteration }, context)
      done = iteration
      const produced = live.run.stepRuns.slice(before).map((s) => s.output.toLowerCase())
      if (step.stopWhen && produced.some((o) => o.includes(step.stopWhen?.toLowerCase() ?? '\u0000'))) break
    }
    loopRun.output = `Ran ${done} of up to ${max} iteration${max === 1 ? '' : 's'}.`
    context.outputs.set(step.id, loopRun.output)
    this.finishStep(live, loopRun, 'succeeded')
  }

  private begin(
    live: LiveRun,
    step: Step,
    path: string,
    iteration: number | undefined,
    context: ExecContext,
    status: StepRun['status']
  ): StepRun {
    const providerId = step.providerId ?? context.overrides.providerId ?? live.run.factory.providerId ?? this.deps.defaultProviderId()
    const model = step.model ?? context.overrides.model ?? live.run.factory.model
    const vars = {
      input: live.run.input,
      memory: this.deps.memoryText(live.run.factoryId),
      files: `Project files:\n${this.deps.projectFiles().map((f) => `- ${f}`).join('\n')}`,
      previous: context.state.previous,
      iteration: String(iteration ?? '')
    }
    const stepRun: StepRun = {
      path,
      stepId: step.id,
      title: step.title,
      kind: step.kind,
      ...(iteration !== undefined ? { iteration } : {}),
      status,
      ...(providerId ? { providerId, providerName: this.deps.providerName(providerId) } : {}),
      ...(model ? { model } : {}),
      prompt: step.kind === 'loop' ? undefined : renderPrompt(step.prompt, vars, context.outputs),
      output: '',
      startedAt: live.clock()
    }
    live.run.stepRuns.push(stepRun)
    this.emit(live, { type: 'step.started', step: structuredClone(stepRun) })
    return stepRun
  }

  private finishStep(live: LiveRun, stepRun: StepRun, status: StepRun['status'], error?: string): void {
    stepRun.status = status
    stepRun.finishedAt = live.clock()
    if (error) stepRun.error = error
    if (stepRun.kind !== 'loop' && stepRun.prompt !== undefined && status === 'succeeded') {
      stepRun.usage = { inputTokens: estimateTokens(stepRun.prompt), outputTokens: estimateTokens(stepRun.output) }
    }
    this.emit(live, { type: 'step.finished', step: structuredClone(stepRun) })
  }

  private async runStep(
    live: LiveRun,
    step: Step,
    path: string,
    iteration: number | undefined,
    context: ExecContext
  ): Promise<void> {
    const stepRun = this.begin(live, step, path, iteration, context, 'running')
    try {
      if (step.gate === 'before') await this.awaitGate(live, stepRun, 'before', step)
      await this.pause(live, 500)

      const text = generateOutput(step, live.run.input, iteration)
      const fails = /\bfail(s|ed|ure)?\b/i.test(live.run.input) && step.kind === 'generate'
      const limit = fails ? Math.floor(text.length * 0.4) : text.length
      for (let i = 0; i < limit; ) {
        this.assertActive(live)
        const size = 6 + Math.floor(Math.random() * 18)
        const chunk = text.slice(i, Math.min(limit, i + size))
        i += chunk.length
        stepRun.output += chunk
        this.emit(live, { type: 'step.delta', path, text: chunk })
        await this.pause(live, 22 + Math.random() * 30)
      }
      if (fails) throw new RunAbort('failed', 'Provider returned 529: overloaded_error. Try again in a moment.')

      if (step.gate === 'after') await this.awaitGate(live, stepRun, 'after', step)
      context.outputs.set(step.id, stepRun.output)
      context.state.previous = stepRun.output
      this.finishStep(live, stepRun, 'succeeded')
    } catch (caught) {
      const abort = caught instanceof RunAbort ? caught : new RunAbort('failed', caught instanceof Error ? caught.message : 'Unexpected error')
      this.finishStep(live, stepRun, abort.status === 'cancelled' ? 'cancelled' : 'failed', abort.status === 'cancelled' ? undefined : abort.message)
      throw abort
    }
  }

  private async awaitGate(live: LiveRun, stepRun: StepRun, gate: 'before' | 'after', step: Step): Promise<void> {
    if (live.fast) return
    stepRun.status = 'awaiting-approval'
    live.run.status = 'awaiting-approval'
    this.emit(live, { type: 'approval.requested', path: stepRun.path, gate, step: structuredClone(stepRun) })
    const decision = await new Promise<ApprovalDecision | typeof CANCELLED>((resolve) => live.pending.set(stepRun.path, resolve))
    live.pending.delete(stepRun.path)
    if (decision === CANCELLED) throw new RunAbort('cancelled', 'Run cancelled')
    const edited = decision.action === 'approve' && decision.editedOutput !== undefined && decision.editedOutput !== stepRun.output
    this.emit(live, { type: 'approval.resolved', path: stepRun.path, action: decision.action, edited })
    stepRun.status = 'running'
    live.run.status = 'running'
    if (decision.action === 'reject') {
      throw new RunAbort('cancelled', `Rejected at the "${step.title}" gate${decision.reason ? `: ${decision.reason}` : ''}`)
    }
    if (edited && decision.editedOutput !== undefined) stepRun.output = decision.editedOutput
  }

  private assertActive(live: LiveRun): void {
    if (live.cancelled) throw new RunAbort('cancelled', 'Run cancelled')
  }

  private async pause(live: LiveRun, ms: number): Promise<void> {
    if (!live.fast) await sleep(ms)
    this.assertActive(live)
  }
}

interface ExecContext {
  overrides: StartOverrides
  outputs: Map<string, string>
  state: { previous: string }
}
