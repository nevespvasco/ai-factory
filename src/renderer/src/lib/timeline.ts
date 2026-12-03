import type { Run, Step, StepRun } from '@shared/domain'

export interface TimelineNode {
  stepRun: StepRun
  /** Loop steps only: body step runs grouped by iteration. */
  iterations: TimelineIteration[]
}

export interface TimelineIteration {
  iteration: number
  nodes: TimelineNode[]
}

function placeholder(step: Step): StepRun {
  return {
    path: step.id,
    stepId: step.id,
    title: step.title,
    kind: step.kind,
    status: step.disabled ? 'skipped' : 'pending',
    output: ''
  }
}

function iterationOf(stepRun: StepRun): number {
  if (stepRun.iteration !== undefined) return stepRun.iteration
  return Number(/#(\d+)\//.exec(stepRun.path)?.[1] ?? 1)
}

/**
 * Builds the vertical timeline: the frozen factory's top-level steps in order (not-yet-started steps
 * show as pending), with loop body runs grouped under their loop and iteration.
 */
export function buildTimeline(run: Run): TimelineNode[] {
  const byPath = new Map(run.stepRuns.map((s) => [s.path, s]))
  const nested = run.stepRuns.filter((s) => s.path.includes('#'))
  const topLevel: StepRun[] = run.factory.steps.map((step) => byPath.get(step.id) ?? placeholder(step))
  const known = new Set(topLevel.map((s) => s.path))
  const extras = run.stepRuns.filter((s) => !s.path.includes('#') && !known.has(s.path))

  return [...topLevel, ...extras].map((stepRun) => {
    if (stepRun.kind !== 'loop') return { stepRun, iterations: [] }
    const groups = new Map<number, TimelineNode[]>()
    for (const child of nested.filter((s) => s.path.startsWith(`${stepRun.path}#`))) {
      const iteration = iterationOf(child)
      groups.set(iteration, [...(groups.get(iteration) ?? []), { stepRun: child, iterations: [] }])
    }
    const iterations = [...groups.entries()]
      .sort(([a], [b]) => a - b)
      .map(([iteration, nodes]) => ({ iteration, nodes }))
    return { stepRun, iterations }
  })
}

/** Every step run that produced text, flattened in timeline order. */
export function flattenTimeline(nodes: readonly TimelineNode[]): StepRun[] {
  return nodes.flatMap((n) => [n.stepRun, ...n.iterations.flatMap((it) => flattenTimeline(it.nodes))])
}
