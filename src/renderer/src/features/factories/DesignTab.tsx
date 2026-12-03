import { useState } from 'react'
import { Button } from '@/components/Button'
import { Field } from '@/components/Fields'
import { ProviderModelPicker } from '@/components/ProviderModelPicker'
import { pluralize } from '@/lib/format'
import { countLeafSteps } from '@/lib/steps'
import { BreakdownDialog } from './BreakdownDialog'
import { StepList } from './StepsEditor'
import type { FactoryDraft } from './useFactoryDraft'

export function DesignTab({ draft }: { draft: FactoryDraft }) {
  const { factory, update } = draft
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  if (!factory) return null

  return (
    <div className="tab-scroll">
      <div className="design">
        <section className="card design__meta" aria-label="Factory details">
          <Field label="Name">
            {(id) => (
              <input
                id={id}
                className="input"
                value={factory.name}
                onChange={(e) => update((f) => ({ ...f, name: e.target.value }))}
                onBlur={() => {
                  if (factory.name.trim() === '') update((f) => ({ ...f, name: 'Untitled factory' }))
                }}
              />
            )}
          </Field>
          <Field label="Description">
            {(id) => (
              <textarea
                id={id}
                className="input"
                rows={2}
                value={factory.description}
                placeholder="What is this factory for?"
                onChange={(e) => update((f) => ({ ...f, description: e.target.value }))}
              />
            )}
          </Field>
          <Field label="Input hint" hint="Placeholder shown in the task box when running.">
            {(id) => (
              <input
                id={id}
                className="input"
                value={factory.inputHint}
                placeholder="Describe the task…"
                onChange={(e) => update((f) => ({ ...f, inputHint: e.target.value }))}
              />
            )}
          </Field>
          <div className="field">
            <span className="field__label">Default provider and model</span>
            <ProviderModelPicker
              inheritLabel="App default"
              value={{ providerId: factory.providerId, model: factory.model }}
              onChange={(choice) => update((f) => ({ ...f, providerId: choice.providerId, model: choice.model }))}
            />
          </div>
        </section>

        <section aria-labelledby="steps-heading">
          <div className="design__steps-head">
            <div>
              <h2 id="steps-heading" className="design__heading">Steps</h2>
              <p className="muted">{pluralize(countLeafSteps(factory.steps), 'model call')} per run. Alt+↑/↓ reorders the focused step.</p>
            </div>
            <Button icon="sparkles" onClick={() => setBreakdownOpen(true)}>Break down a goal with AI</Button>
          </div>
          <StepList
            steps={factory.steps}
            rootSteps={factory.steps}
            onChange={(steps) => update((f) => ({ ...f, steps }))}
          />
        </section>
      </div>
      <BreakdownDialog
        open={breakdownOpen}
        factory={factory}
        onClose={() => setBreakdownOpen(false)}
        onApply={(steps, mode) => update((f) => ({ ...f, steps: mode === 'replace' ? steps : [...f.steps, ...steps] }))}
      />
    </div>
  )
}
