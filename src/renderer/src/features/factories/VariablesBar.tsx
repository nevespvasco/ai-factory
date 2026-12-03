import type { Step } from '@shared/domain'
import { BASE_VARIABLES } from '@/lib/templateLint'
import { flattenSteps, isContainer } from '@/lib/steps'

interface Props {
  steps: readonly Step[]
  stepId: string
  inLoop: boolean
  /** Which text box the chip will be inserted into. `feedback` and `rejected` only exist in step prompts. */
  field?: 'prompt' | 'system'
  /** The step has an `after` gate, the only place "Reject & retry" can happen. */
  retryable?: boolean
  onInsert(token: string): void
}

/** Click-to-insert chips for the variables a step may reference. */
export function VariablesBar({ steps, stepId, inLoop, field = 'prompt', retryable = false, onInsert }: Props) {
  const flat = flattenSteps(steps)
  const index = flat.findIndex((f) => f.step.id === stepId)
  const current = flat[index]
  // Parallel siblings run at the same time, so their outputs are not available to each other.
  const earlier = flat
    .slice(0, Math.max(index, 0))
    .filter((f) => !isContainer(f.step) && !(current?.groupId !== undefined && f.groupId === current.groupId))

  return (
    <div className="variables" role="group" aria-label="Insert a template variable">
      <span className="variables__label">Insert</span>
      {BASE_VARIABLES.filter((v) => (!v.loopOnly || inLoop) && (!v.retryOnly || field === 'prompt')).map((v) => (
        <button
          key={v.name}
          type="button"
          className={`chip chip--mono${v.retryOnly && !retryable ? ' chip--muted' : ''}`}
          title={v.retryOnly && !retryable ? `${v.description}. Set the approval gate to "After" for this to be filled.` : v.description}
          onClick={() => onInsert(`{{${v.name}}}`)}
        >
          {`{{${v.name}}}`}
        </button>
      ))}
      {earlier.map(({ step }) => (
        <button
          key={step.id}
          type="button"
          className="chip"
          title={`{{steps.${step.id}.output}}`}
          onClick={() => onInsert(`{{steps.${step.id}.output}}`)}
        >
          {step.title} output
        </button>
      ))}
    </div>
  )
}
