import type { Step } from '@shared/domain'
import { BASE_VARIABLES } from '@/lib/templateLint'
import { flattenSteps } from '@/lib/steps'

interface Props {
  steps: readonly Step[]
  stepId: string
  inLoop: boolean
  onInsert(token: string): void
}

/** Click-to-insert chips for the variables a step may reference. */
export function VariablesBar({ steps, stepId, inLoop, onInsert }: Props) {
  const flat = flattenSteps(steps)
  const index = flat.findIndex((f) => f.step.id === stepId)
  const earlier = flat.slice(0, Math.max(index, 0)).filter((f) => f.step.kind !== 'loop')

  return (
    <div className="variables" role="group" aria-label="Insert a template variable">
      <span className="variables__label">Insert</span>
      {BASE_VARIABLES.filter((v) => !v.loopOnly || inLoop).map((v) => (
        <button
          key={v.name}
          type="button"
          className="chip chip--mono"
          title={v.description}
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
