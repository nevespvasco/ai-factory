import { newId, type Step, type StepKind } from '@shared/domain'
import type { LintContext } from './templateLint'

const FENCE = '```'

interface KindMeta {
  label: string
  description: string
  prompt: string
}

export const KIND_META: Record<StepKind, KindMeta> = {
  plan: {
    label: 'Plan',
    description: 'Think through the approach before writing code',
    prompt:
      'Create a concise, step-by-step plan for the task below. Call out risks and open questions.\n\n## Task\n{{input}}\n\n## Project context\n{{files}}\n\n## Notes from memory\n{{memory}}'
  },
  generate: {
    label: 'Generate',
    description: 'Produce code or content, proposing files',
    prompt: `Implement the task following the plan. Return every new or changed file as a fenced code block whose info string includes file=<relative path>, for example ${FENCE}ts file=src/example.ts\n\n## Task\n{{input}}\n\n## Plan\n{{previous}}\n\n## Project context\n{{files}}`
  },
  review: {
    label: 'Review',
    description: 'Critique the previous output',
    prompt:
      'Review the work below for bugs, risks and missing tests. List concrete issues ordered by severity. If nothing needs to change, reply with LGTM.\n\n## Work to review\n{{previous}}'
  },
  refine: {
    label: 'Refine',
    description: 'Apply feedback and return updated files',
    prompt: `Apply the feedback to the previous implementation and return the complete updated files as fenced code blocks with file=<relative path>.\n\n## Feedback\n{{previous}}\n\n## Task\n{{input}}`
  },
  test: {
    label: 'Test',
    description: 'Write or run tests for the change',
    prompt:
      'Write focused tests that cover the behaviour described below. Prefer the existing test framework and conventions in the project.\n\n## Change\n{{previous}}\n\n## Project context\n{{files}}'
  },
  document: {
    label: 'Document',
    description: 'Summarise the change for humans',
    prompt:
      'Write a short changelog entry and any documentation updates needed for the change below.\n\n## Change\n{{previous}}'
  },
  custom: {
    label: 'Custom',
    description: 'Free-form prompt',
    prompt: '{{input}}'
  },
  loop: {
    label: 'Loop',
    description: 'Repeat a group of steps until done',
    prompt: ''
  }
}

export const STEP_KINDS = Object.keys(KIND_META) as StepKind[]

export function createStep(kind: StepKind): Step {
  const meta = KIND_META[kind]
  const base: Step = {
    id: newId('step'),
    title: meta.label,
    kind,
    prompt: meta.prompt,
    system: '',
    gate: 'none',
    remember: false,
    disabled: false
  }
  if (kind !== 'loop') return base
  return {
    ...base,
    title: 'Review and refine',
    maxIterations: 3,
    stopWhen: 'LGTM',
    steps: [createStep('review'), createStep('refine')]
  }
}

/** Deep copy with fresh ids, so a duplicate never collides with the original in `steps.<id>.output`. */
export function duplicateStep(step: Step): Step {
  const copy: Step = { ...step, id: newId('step'), title: `${step.title} (copy)` }
  if (step.steps) copy.steps = step.steps.map(duplicateStep)
  return copy
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || to < 0 || to >= list.length) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  if (item !== undefined) next.splice(to, 0, item)
  return next
}

export interface FlatStep {
  step: Step
  /** Id of the enclosing loop, if any. */
  loopId?: string
}

/** Execution order: a loop is followed by its body steps. */
export function flattenSteps(steps: readonly Step[]): FlatStep[] {
  const out: FlatStep[] = []
  for (const step of steps) {
    out.push({ step })
    for (const child of step.steps ?? []) out.push({ step: child, loopId: step.id })
  }
  return out
}

/** Number of steps that call a model (loops themselves do not). */
export function countLeafSteps(steps: readonly Step[]): number {
  return steps.reduce(
    (total, step) => total + (step.kind === 'loop' ? countLeafSteps(step.steps ?? []) : 1),
    0
  )
}

export function lintContextFor(steps: readonly Step[], stepId: string): LintContext {
  const flat = flattenSteps(steps)
  const index = flat.findIndex((f) => f.step.id === stepId)
  return {
    currentId: stepId,
    earlierStepIds: new Set(flat.slice(0, Math.max(index, 0)).map((f) => f.step.id)),
    allStepIds: new Set(flat.map((f) => f.step.id)),
    inLoop: flat[index]?.loopId !== undefined
  }
}
