import type { StepRun } from '@shared/domain'
import { Badge, StatusIcon } from '@/components/Badge'
import { Icon } from '@/components/Icon'
import { formatDuration, formatUsage } from '@/lib/format'
import type { ApprovalGate } from '@/lib/runReducer'
import { STEP_STATUS_LABEL, stepDurationMs } from '@/lib/runs'
import { KIND_META } from '@/lib/steps'
import type { TimelineNode } from '@/lib/timeline'
import { ApprovalPanel } from './ApprovalPanel'
import { StepOutput } from './StepOutput'

interface Props {
  runId: string
  node: TimelineNode
  gates: Record<string, ApprovalGate>
  now: number
  isOpen(step: StepRun): boolean
  onToggle(step: StepRun): void
  onSaveToMemory(step: StepRun): void
}

export function StepItem({ runId, node, gates, now, isOpen, onToggle, onSaveToMemory }: Props) {
  const { stepRun: step } = node
  const isLoop = step.kind === 'loop'
  const open = isOpen(step)
  const duration = stepDurationMs(step, now)
  const gate = gates[step.path]
  const panelId = `step-panel-${step.path}`
  const model = [step.providerName ?? step.providerId, step.model].filter(Boolean).join(' · ')
  const hasContent = step.status !== 'pending' && step.status !== 'skipped'

  return (
    <li className={`timeline__item timeline__item--${step.status}`}>
      <div className="timeline__rail" aria-hidden="true" />
      <div className="timeline__marker"><StatusIcon status={step.status} /></div>
      <div className="timeline__card">
        <button
          type="button"
          className="timeline__header"
          aria-expanded={hasContent ? open : undefined}
          aria-controls={hasContent ? panelId : undefined}
          disabled={!hasContent}
          onClick={() => onToggle(step)}
        >
          <span className="timeline__title">{step.title}</span>
          <Badge icon={isLoop ? 'loop' : undefined} tone={isLoop ? 'info' : 'neutral'}>{KIND_META[step.kind].label}</Badge>
          <span className={`timeline__status timeline__status--${step.status}`}>{STEP_STATUS_LABEL[step.status]}</span>
          <span className="timeline__tail">
            {model ? <span className="timeline__model truncate">{model}</span> : null}
            {step.usage ? <span className="timeline__usage faint">{formatUsage(step.usage)}</span> : null}
            {duration !== undefined ? <span className="timeline__duration mono">{formatDuration(duration)}</span> : null}
            {hasContent ? <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} /> : null}
          </span>
        </button>

        {hasContent && open ? (
          <div className="timeline__body" id={panelId}>
            {step.error ? (
              <div className={`callout ${step.status === 'failed' ? 'callout--error' : 'callout--warning'}`} role="alert">
                <Icon name={step.status === 'failed' ? 'errorCircle' : 'ban'} size={16} />
                <div className="callout__body">
                  <div className="callout__title">{step.status === 'failed' ? 'Step failed' : 'Step stopped'}</div>
                  {step.error}
                </div>
              </div>
            ) : null}
            {step.status === 'awaiting-approval' ? (
              <ApprovalPanel key={step.path} runId={runId} step={step} gate={gate ?? (step.output.trim() === '' ? 'before' : 'after')} />
            ) : !isLoop ? (
              <StepOutput step={step} onSaveToMemory={onSaveToMemory} />
            ) : null}
          </div>
        ) : null}

        {node.iterations.length > 0 ? (
          <div className="timeline__loop">
            {node.iterations.map((group) => (
              <section key={group.iteration} className="timeline__iteration" aria-label={`Iteration ${group.iteration}`}>
                <h4 className="timeline__iteration-title">Iteration {group.iteration}</h4>
                <ol className="timeline">
                  {group.nodes.map((child) => (
                    <StepItem
                      key={child.stepRun.path}
                      runId={runId}
                      node={child}
                      gates={gates}
                      now={now}
                      isOpen={isOpen}
                      onToggle={onToggle}
                      onSaveToMemory={onSaveToMemory}
                    />
                  ))}
                </ol>
              </section>
            ))}
          </div>
        ) : null}
      </div>
    </li>
  )
}
