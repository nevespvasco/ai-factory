import { useState } from 'react'
import type { ProviderConfig, ProviderTestResult, ProviderView } from '@shared/domain'
import { api } from '@/api'
import { Badge } from '@/components/Badge'
import { Button, IconButton } from '@/components/Button'
import { Combobox } from '@/components/Combobox'
import { Field, NumberField, Segmented, Switch } from '@/components/Fields'
import { Icon } from '@/components/Icon'
import { errorMessage } from '@/lib/errors'
import { useCatalog } from '@/state/catalog'
import { confirm } from '@/state/confirm'
import { saveSettings } from '@/state/theme'
import { toast } from '@/state/toasts'

interface Props {
  provider: ProviderView | ProviderConfig
  isNew: boolean
  onSaved(provider: ProviderView): void
  onCancelNew(): void
  onDeleted(): void
}

const lines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter(Boolean)

function toConfig(provider: ProviderView | ProviderConfig): ProviderConfig {
  const { hasSecret: _hasSecret, ...config } = provider as ProviderView
  return config
}

function SecretSection({ provider }: { provider: ProviderView }) {
  const upsert = useCatalog((s) => s.upsertProvider)
  const [secret, setSecret] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)

  const run = async (task: () => Promise<ProviderView>, done: string): Promise<void> => {
    setBusy(true)
    try {
      upsert(await task())
      setSecret('')
      toast.success(done)
    } catch (error) {
      toast.error('Could not update the key', errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="provider-section" aria-labelledby="secret-heading">
      <div className="row">
        <h3 id="secret-heading" className="provider-section__title">API key</h3>
        {provider.hasSecret ? <Badge tone="success" icon="lock">Key stored securely</Badge> : <Badge tone={provider.requiresKey ? 'warning' : 'neutral'} icon="key">{provider.requiresKey ? 'No key stored' : 'No key (not required)'}</Badge>}
      </div>
      <p className="muted">Keys go straight to your OS keychain. They are never shown again, never written to settings files, and never exported.</p>
      <div className="row">
        <input
          className="input input--mono"
          type={visible ? 'text' : 'password'}
          aria-label={provider.hasSecret ? 'Replace API key' : 'API key'}
          placeholder={provider.hasSecret ? 'Paste a new key to replace the stored one' : 'Paste your API key'}
          autoComplete="off"
          spellCheck={false}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && secret.trim()) void run(() => api.providers.setSecret(provider.id, secret.trim()), 'Key stored')
            else if (e.key === 'Escape' && secret) {
              e.stopPropagation()
              setSecret('')
            }
          }}
        />
        <IconButton icon={visible ? 'eyeOff' : 'eye'} label={visible ? 'Hide key' : 'Show key'} active={visible} onClick={() => setVisible((v) => !v)} />
        <Button variant="primary" icon="lock" loading={busy} disabled={secret.trim() === ''} onClick={() => void run(() => api.providers.setSecret(provider.id, secret.trim()), 'Key stored')}>
          Save key
        </Button>
        {provider.hasSecret ? (
          <Button variant="danger" disabled={busy} onClick={() => void run(() => api.providers.clearSecret(provider.id), 'Key removed')}>Remove</Button>
        ) : null}
      </div>
    </section>
  )
}

function TestSection({ config, ensureSaved }: { config: ProviderConfig; ensureSaved(): Promise<boolean> }) {
  const [model, setModel] = useState(config.defaultModel)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<ProviderTestResult>()

  const test = async (): Promise<void> => {
    setTesting(true)
    setResult(undefined)
    try {
      if (!(await ensureSaved())) return
      setResult(await api.providers.test(config.id, model.trim() || undefined))
    } catch (error) {
      setResult({ ok: false, message: errorMessage(error) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="provider-section" aria-labelledby="test-heading">
      <h3 id="test-heading" className="provider-section__title">Test connection</h3>
      <p className="muted">Sends a tiny prompt with the saved settings{config.kind === 'cli' ? ' after probing the command' : ''}.</p>
      <div className="row">
        <div className="provider-section__model">
          <Combobox value={model} onChange={setModel} options={config.models} placeholder="Model (optional)" aria-label="Model to test" />
        </div>
        <Button icon="zap" loading={testing} onClick={() => void test()}>Test connection</Button>
      </div>
      {result ? (
        <div className={`callout ${result.ok ? 'callout--success' : 'callout--error'}`} role={result.ok ? 'status' : 'alert'}>
          <Icon name={result.ok ? 'checkCircle' : 'errorCircle'} size={16} />
          <div className="callout__body">
            <div className="callout__title">
              {result.ok ? 'Connected' : 'Connection failed'}
              {result.latencyMs !== undefined ? <span className="faint"> · {result.latencyMs} ms</span> : null}
            </div>
            <div>{result.message}</div>
            {result.sample ? <pre className="provider-section__sample">{result.sample}</pre> : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function ProviderEditor({ provider, isNew, onSaved, onCancelNew, onDeleted }: Props) {
  const upsert = useCatalog((s) => s.upsertProvider)
  const removeProvider = useCatalog((s) => s.removeProvider)
  const defaultId = useCatalog((s) => s.settings.data?.defaultProviderId)
  const [draft, setDraft] = useState<ProviderConfig>(() => toConfig(provider))
  const [modelsText, setModelsText] = useState(draft.models.join('\n'))
  const [argsText, setArgsText] = useState(draft.args.join('\n'))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()

  const stored = isNew ? undefined : toConfig(provider)
  const dirty = isNew || JSON.stringify(stored) !== JSON.stringify(draft)
  const set = (patch: Partial<ProviderConfig>): void => setDraft((d) => ({ ...d, ...patch }))
  const isCli = draft.kind === 'cli'
  const view = provider as ProviderView

  const save = async (): Promise<boolean> => {
    if (!draft.name.trim()) {
      setError('Give the provider a name.')
      return false
    }
    setSaving(true)
    setError(undefined)
    try {
      const saved = await api.providers.save(draft)
      upsert(saved)
      toast.success('Provider saved', saved.name)
      onSaved(saved)
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: `Delete “${draft.name}”?`,
      message: 'Its stored API key is removed too. Factories that use it fall back to the app default.',
      confirmLabel: 'Delete provider',
      danger: true
    })
    if (!ok) return
    try {
      await api.providers.delete(draft.id)
      removeProvider(draft.id)
      onDeleted()
      toast.success('Provider deleted')
    } catch (e) {
      toast.error('Could not delete', errorMessage(e))
    }
  }

  return (
    <div className="provider-editor">
      <header className="provider-editor__head">
        <Icon name={isCli ? 'terminal' : 'cloud'} size={20} />
        <div>
          <h2 className="provider-editor__title">{draft.name || 'Untitled provider'}</h2>
          <p className="muted">{draft.kind === 'anthropic-api' ? 'Anthropic API' : draft.kind === 'openai-compatible' ? 'OpenAI-compatible API' : 'CLI tool'}{draft.builtin ? ' · built in' : ''}</p>
        </div>
        <span className="spacer" />
        {!isNew ? (
          defaultId === draft.id ? (
            <Badge tone="accent" icon="check">Default provider</Badge>
          ) : (
            <Button size="sm" onClick={() => void saveSettings({ defaultProviderId: draft.id })}>Set as default</Button>
          )
        ) : null}
      </header>

      <div className="stack">
        <Switch checked={draft.enabled} onChange={(enabled) => set({ enabled })} label="Enabled" description="Disabled providers are hidden from pickers." />
        <div className="form-row">
          <Field label="Name">{(id) => <input id={id} className="input" value={draft.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <Field label="Description">{(id) => <input id={id} className="input" value={draft.description} onChange={(e) => set({ description: e.target.value })} />}</Field>
        </div>

        {isCli ? (
          <>
            <Field label="Command" hint="Executable name on your PATH, or an absolute path.">
              {(id) => <input id={id} className="input input--mono" value={draft.command ?? ''} placeholder="claude" spellCheck={false} onChange={(e) => set({ command: e.target.value })} />}
            </Field>
            <Field
              label="Arguments (one per line)"
              hint={<>Use <code>{'{model}'}</code> where the chosen model should be substituted. Leave it out and use the model flag below instead if the tool prefers that.</>}
            >
              {(id) => (
                <textarea
                  id={id}
                  className="input input--mono"
                  rows={4}
                  spellCheck={false}
                  value={argsText}
                  placeholder={'-p\n--output-format\ntext'}
                  onChange={(e) => {
                    setArgsText(e.target.value)
                    set({ args: lines(e.target.value) })
                  }}
                />
              )}
            </Field>
            <div className="form-row">
              <Field label="Model flag" hint="e.g. --model. Omitted when no model is chosen.">
                {(id) => <input id={id} className="input input--mono" value={draft.modelFlag ?? ''} placeholder="--model" spellCheck={false} onChange={(e) => set({ modelFlag: e.target.value || undefined })} />}
              </Field>
              <div className="field">
                <span className="field__label">Prompt delivery</span>
                <Segmented label="Prompt delivery" value={draft.promptVia} options={[{ value: 'stdin', label: 'Standard input' }, { value: 'arg', label: 'Last argument' }]} onChange={(promptVia) => set({ promptVia })} />
              </div>
              <Field label="Timeout (seconds)" hint="0 means no timeout.">
                {(id) => <NumberField id={id} min={0} max={86_400} step={30} value={draft.timeoutSec} onCommit={(timeoutSec) => set({ timeoutSec })} />}
              </Field>
            </div>
          </>
        ) : (
          <>
            <Field label="Base URL">
              {(id) => <input id={id} className="input input--mono" value={draft.baseUrl ?? ''} spellCheck={false} placeholder="https://api.example.com/v1" onChange={(e) => set({ baseUrl: e.target.value })} />}
            </Field>
            <div className="form-row">
              <Field label="Default model">
                {(id) => <Combobox id={id} value={draft.defaultModel} options={draft.models} placeholder="e.g. claude-sonnet-4-5" onChange={(defaultModel) => set({ defaultModel })} />}
              </Field>
              <Field label="Suggested models (one per line)" hint="Shown in model pickers. Free text is always allowed.">
                {(id) => (
                  <textarea
                    id={id}
                    className="input input--mono"
                    rows={3}
                    spellCheck={false}
                    value={modelsText}
                    onChange={(e) => {
                      setModelsText(e.target.value)
                      set({ models: lines(e.target.value) })
                    }}
                  />
                )}
              </Field>
            </div>
            <Switch checked={draft.requiresKey} onChange={(requiresKey) => set({ requiresKey })} label="Requires an API key" description="Turn off for local servers such as Ollama." />
          </>
        )}

        {error ? <div className="callout callout--error" role="alert"><Icon name="errorCircle" size={16} /><div className="callout__body">{error}</div></div> : null}

        <div className="provider-editor__actions">
          {isNew ? <Button onClick={onCancelNew}>Cancel</Button> : null}
          {!isNew && !draft.builtin ? <Button variant="danger" icon="trash" onClick={() => void remove()}>Delete</Button> : null}
          <span className="spacer" />
          {dirty && !isNew ? <span className="faint">Unsaved changes</span> : null}
          <Button variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>{isNew ? 'Add provider' : 'Save changes'}</Button>
        </div>
      </div>

      {!isNew ? (
        <>
          {!isCli ? <SecretSection provider={view} /> : null}
          <TestSection key={`${draft.id}-${draft.defaultModel}`} config={draft} ensureSaved={async () => (dirty ? save() : true)} />
        </>
      ) : (
        <p className="faint">Add the provider first, then you can store a key and test the connection.</p>
      )}
    </div>
  )
}
