import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Gate, Step, StepKind } from '@shared/domain'
import { Badge, type Tone } from '@/components/Badge'
import { Button, IconButton } from '@/components/Button'
import { Field, NumberField, Segmented, Select, Switch } from '@/components/Fields'
import { Icon } from '@/components/Icon'
import { Menu } from '@/components/Menu'
import { ProviderModelPicker } from '@/components/ProviderModelPicker'
import { excerpt } from '@/lib/format'
import { createStep, duplicateStep, KIND_META, lintContextFor, moveItem, STEP_KINDS } from '@/lib/steps'
import { lintTemplate } from '@/lib/templateLint'
import { useCatalog } from '@/state/catalog'
import { VariablesBar } from './VariablesBar'

const KIND_TONE: Record<StepKind, Tone> = {
  plan: 'info',
  generate: 'accent',
  review: 'warning',
  refine: 'accent',
  test: 'success',
  document: 'neutral',
  custom: 'neutral',
  loop: 'info'
}

const GATE_OPTIONS: { value: Gate; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'before', label: 'Before' },
  { value: 'after', label: 'After' }
]

const GATE_HINT: Record<Gate, string> = {
  none: 'Runs without stopping.',
  before: 'Pauses to show the rendered prompt; you approve or reject before the model is called.',
  after: 'Pauses after the output so you can edit it before it flows to the next step.'
}

interface ListProps {
  steps: Step[]
  onChange(steps: Step[]): void
  /** The whole factory's steps, so references can be linted across loops. */
  rootSteps: Step[]
  nested?: boolean
}

export function StepList({ steps, onChange, rootSteps, nested }: ListProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const justAdded = useRef<string | undefined>(undefined)

  const toggle = (id: string, open?: boolean): void =>
    setExpanded((current) => {
      const next = new Set(current)
      if (open ?? !next.has(id)) next.add(id)
      else next.delete(id)
      return next
    })

  useEffect(() => {
    const id = justAdded.current
    if (!id) return
    justAdded.current = undefined
    document.querySelector<HTMLElement>(`[data-step-id="${id}"] [data-step-title]`)?.focus()
  }, [steps])

  const add = (kind: StepKind): void => {
    const step = createStep(kind)
    justAdded.current = step.id
    toggle(step.id, true)
    onChange([...steps, step])
  }

  const move = (from: number, to: number): void => {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    onChange(moveItem(steps, from, to))
    // Reordering moves DOM nodes, which drops focus; put it back.
    requestAnimationFrame(() => {
      if (focused?.isConnected && document.activeElement !== focused) focused.focus()
    })
  }

  const addItems = STEP_KINDS.filter((k) => !(nested && k === 'loop')).map((kind) => ({
    id: kind,
    label: KIND_META[kind].label,
    icon: (kind === 'loop' ? 'loop' : 'plus') as 'loop' | 'plus',
    onSelect: () => add(kind)
  }))

  return (
    <div className={`step-list${nested ? ' step-list--nested' : ''}`}>
      {steps.length === 0 ? (
        <p className="step-list__empty">{nested ? 'The loop body is empty. Add a step to repeat.' : 'No steps yet. Add one to get started.'}</p>
      ) : (
        <ol className="step-list__items">
          {steps.map((step, index) => (
            <li key={step.id}>
              <StepCard
                step={step}
                index={index}
                count={steps.length}
                rootSteps={rootSteps}
                expanded={expanded.has(step.id)}
                onToggle={() => toggle(step.id)}
                onChange={(next) => onChange(steps.map((s) => (s.id === step.id ? next : s)))}
                onRemove={() => onChange(steps.filter((s) => s.id !== step.id))}
                onDuplicate={() => {
                  const copy = duplicateStep(step)
                  const next = [...steps]
                  next.splice(index + 1, 0, copy)
                  justAdded.current = copy.id
                  toggle(copy.id, true)
                  onChange(next)
                }}
                onMove={(direction) => move(index, index + direction)}
              />
            </li>
          ))}
        </ol>
      )}
      <div className="step-list__footer">
        <Menu label={nested ? 'Add step to loop' : 'Add step'} icon="plus" size="sm" items={addItems} />
      </div>
    </div>
  )
}

interface CardProps {
  step: Step
  index: number
  count: number
  rootSteps: Step[]
  expanded: boolean
  onToggle(): void
  onChange(step: Step): void
  onRemove(): void
  onDuplicate(): void
  onMove(direction: -1 | 1): void
}

function StepCard({ step, index, count, rootSteps, expanded, onToggle, onChange, onRemove, onDuplicate, onMove }: CardProps) {
  const isLoop = step.kind === 'loop'
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const systemRef = useRef<HTMLTextAreaElement>(null)
  const [target, setTarget] = useState<'prompt' | 'system'>('prompt')
  const [systemOpen, setSystemOpen] = useState(step.system.trim() !== '')
  const providers = useCatalog((s) => s.providers.data)
  const bodyId = `step-body-${step.id}`

  const ctx = useMemo(() => lintContextFor(rootSteps, step.id), [rootSteps, step.id])
  const promptIssues = useMemo(() => (isLoop ? [] : lintTemplate(step.prompt, ctx)), [isLoop, step.prompt, ctx])
  const systemIssues = useMemo(() => (isLoop || !step.system ? [] : lintTemplate(step.system, ctx)), [isLoop, step.system, ctx])
  const issueCount = promptIssues.length + systemIssues.length

  const insert = (token: string): void => {
    const field = target === 'system' ? 'system' : 'prompt'
    const el = field === 'system' ? systemRef.current : promptRef.current
    const value = step[field]
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? start
    onChange({ ...step, [field]: value.slice(0, start) + token + value.slice(end) })
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    onMove(event.key === 'ArrowUp' ? -1 : 1)
  }

  const providerName = step.providerId ? (providers.find((p) => p.id === step.providerId)?.name ?? step.providerId) : undefined

  return (
    <article
      className={`step-card${step.disabled ? ' step-card--disabled' : ''}${isLoop ? ' step-card--loop' : ''}`}
      data-step-id={step.id}
      onKeyDown={onKeyDown}
      aria-label={`Step ${index + 1}: ${step.title}`}
    >
      <div className="step-card__header">
        <span className="step-card__index" aria-hidden="true">{index + 1}</span>
        <button
          type="button"
          className="step-card__toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          aria-label={expanded ? 'Collapse step' : 'Expand step'}
          onClick={onToggle}
        >
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} />
        </button>
        <Badge tone={KIND_TONE[step.kind]} icon={isLoop ? 'loop' : undefined}>{KIND_META[step.kind].label}</Badge>
        <input
          className="step-card__title"
          data-step-title
          aria-label="Step title"
          value={step.title}
          onChange={(e) => onChange({ ...step, title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLInputElement).blur()
          }}
        />
        <div className="step-card__badges">
          {issueCount > 0 ? <Badge tone="warning" icon="alert" title="Template warnings">{issueCount}</Badge> : null}
          {step.gate !== 'none' ? <Badge tone="warning" icon="pause">Gate {step.gate}</Badge> : null}
          {providerName ? <Badge icon="sparkles">{providerName}{step.model ? ` · ${step.model}` : ''}</Badge> : null}
          {step.remember ? <Badge icon="bookmark">Remember</Badge> : null}
          {step.disabled ? <Badge>Disabled</Badge> : null}
        </div>
        <div className="step-card__actions">
          <IconButton icon="arrowUp" label="Move up" shortcut="alt+ArrowUp" size="sm" disabled={index === 0} onClick={() => onMove(-1)} />
          <IconButton icon="arrowDown" label="Move down" shortcut="alt+ArrowDown" size="sm" disabled={index === count - 1} onClick={() => onMove(1)} />
          <IconButton icon="copy" label="Duplicate step" size="sm" onClick={onDuplicate} />
          <IconButton icon="trash" label="Remove step" size="sm" onClick={onRemove} />
        </div>
      </div>

      {!expanded && !isLoop ? <p className="step-card__preview mono truncate">{excerpt(step.prompt, 140) || 'Empty prompt'}</p> : null}

      {expanded ? (
        <div className="step-card__body" id={bodyId}>
          {isLoop ? (
            <>
              <div className="form-row">
                <Field label="Max iterations" hint="1 to 10 passes over the body.">
                  {(id) => (
                    <NumberField id={id} min={1} max={10} value={step.maxIterations ?? 3} onCommit={(maxIterations) => onChange({ ...step, maxIterations })} />
                  )}
                </Field>
                <Field label="Stop when output contains" hint="Case-insensitive. Leave empty to always run every iteration.">
                  {(id) => (
                    <input
                      id={id}
                      className="input"
                      value={step.stopWhen ?? ''}
                      placeholder="e.g. LGTM"
                      onChange={(e) => onChange({ ...step, stopWhen: e.target.value || undefined })}
                    />
                  )}
                </Field>
              </div>
              <div>
                <h4 className="step-card__section">Loop body</h4>
                <StepList
                  nested
                  steps={step.steps ?? []}
                  rootSteps={rootSteps}
                  onChange={(steps) => onChange({ ...step, steps })}
                />
              </div>
            </>
          ) : (
            <>
              <Field label="Kind">
                {(id) => (
                  <Select id={id} value={step.kind} onChange={(e) => onChange({ ...step, kind: e.target.value as StepKind })}>
                    {STEP_KINDS.filter((k) => k !== 'loop').map((k) => (
                      <option key={k} value={k}>{KIND_META[k].label} — {KIND_META[k].description}</option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Prompt">
                {(id) => (
                  <>
                    <textarea
                      id={id}
                      ref={promptRef}
                      className="input input--mono step-card__textarea"
                      rows={Math.min(14, Math.max(5, step.prompt.split('\n').length + 1))}
                      spellCheck={false}
                      value={step.prompt}
                      onFocus={() => setTarget('prompt')}
                      onChange={(e) => onChange({ ...step, prompt: e.target.value })}
                    />
                    <LintList issues={promptIssues} />
                  </>
                )}
              </Field>
              {systemOpen ? (
                <Field label="System prompt">
                  {(id) => (
                    <>
                      <textarea
                        id={id}
                        ref={systemRef}
                        className="input input--mono"
                        rows={3}
                        spellCheck={false}
                        value={step.system}
                        placeholder="Optional instructions that frame the whole step"
                        onFocus={() => setTarget('system')}
                        onChange={(e) => onChange({ ...step, system: e.target.value })}
                      />
                      <LintList issues={systemIssues} />
                    </>
                  )}
                </Field>
              ) : (
                <div>
                  <Button size="sm" variant="ghost" icon="plus" onClick={() => setSystemOpen(true)}>Add system prompt</Button>
                </div>
              )}
              <VariablesBar steps={rootSteps} stepId={step.id} inLoop={ctx.inLoop} onInsert={insert} />
              <div className="form-row">
                <div className="field">
                  <span className="field__label">Provider override</span>
                  <ProviderModelPicker
                    compact
                    inheritLabel="Factory default"
                    value={{ providerId: step.providerId, model: step.model }}
                    onChange={(choice) => onChange({ ...step, providerId: choice.providerId, model: choice.model })}
                  />
                </div>
                <div className="field">
                  <span className="field__label">Approval gate</span>
                  <Segmented label="Approval gate" value={step.gate} options={GATE_OPTIONS} onChange={(gate) => onChange({ ...step, gate })} />
                  <p className="field__hint">{GATE_HINT[step.gate]}</p>
                </div>
              </div>
              <div className="form-row form-row--switches">
                <Switch
                  checked={step.remember}
                  onChange={(remember) => onChange({ ...step, remember })}
                  label="Remember output"
                  description="Save a truncated copy to this factory's memory when the step succeeds."
                />
                <Switch
                  checked={step.disabled}
                  onChange={(disabled) => onChange({ ...step, disabled })}
                  label="Skip this step"
                  description="Keeps the step but does not run it."
                />
              </div>
            </>
          )}
          {isLoop ? (
            <Switch checked={step.disabled} onChange={(disabled) => onChange({ ...step, disabled })} label="Skip this loop" />
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

function LintList({ issues }: { issues: ReturnType<typeof lintTemplate> }) {
  if (issues.length === 0) return null
  return (
    <ul className="lint" aria-label="Template warnings">
      {issues.map((issue) => (
        <li key={`${issue.start}-${issue.token}`} className="lint__item">
          <Icon name="alert" size={13} />
          <span>
            <code className="lint__token">{issue.token}</code> line {issue.line}: {issue.message}
          </span>
        </li>
      ))}
    </ul>
  )
}
