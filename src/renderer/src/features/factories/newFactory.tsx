import { useRef, useState } from 'react'
import { newId, type Factory } from '@shared/domain'
import { api } from '@/api'
import { Button } from '@/components/Button'
import { Modal } from '@/components/Modal'
import type { MenuItem } from '@/components/Menu'
import { errorMessage } from '@/lib/errors'
import { navigate } from '@/lib/router'
import { createStep } from '@/lib/steps'
import { useCatalog } from '@/state/catalog'
import { toast } from '@/state/toasts'
import { useUi } from '@/state/ui'

function blankFactory(): Factory {
  const now = Date.now()
  return {
    id: newId('factory'),
    name: 'Untitled factory',
    description: '',
    inputHint: 'Describe the task…',
    context: { include: [], exclude: [], maxBytes: 60_000, includeTree: true },
    steps: [createStep('custom')],
    createdAt: now,
    updatedAt: now,
    pinned: false
  }
}

export function openFactory(factory: Factory, tab: 'run' | 'design' = 'design'): void {
  useCatalog.getState().upsertFactory(factory)
  navigate({ page: 'factory', id: factory.id, tab })
}

export interface NewFactoryActions {
  blank(): Promise<void>
  fromTemplate(): void
  fromFile(): Promise<void>
  fromText(): void
}

export function useNewFactoryActions(): NewFactoryActions {
  const setImportTextOpen = useUi((s) => s.setImportTextOpen)
  const setNewFactoryOpen = useUi((s) => s.setNewFactoryOpen)
  return {
    blank: async () => {
      setNewFactoryOpen(false)
      try {
        openFactory(await api.factories.save(blankFactory()))
      } catch (error) {
        toast.error('Could not create factory', errorMessage(error))
      }
    },
    fromTemplate: () => {
      setNewFactoryOpen(false)
      navigate({ page: 'templates' })
    },
    fromFile: async () => {
      setNewFactoryOpen(false)
      try {
        const imported = await api.factories.importFromFile()
        if (!imported) return
        toast.success('Workflow imported', imported.name)
        openFactory(imported)
      } catch (error) {
        toast.error('Import failed', errorMessage(error))
      }
    },
    fromText: () => {
      setNewFactoryOpen(false)
      setImportTextOpen(true)
    }
  }
}

export function newFactoryMenuItems(actions: NewFactoryActions): MenuItem[] {
  return [
    { id: 'template', label: 'From template…', icon: 'grid', onSelect: actions.fromTemplate },
    { id: 'blank', label: 'Blank factory', icon: 'plus', onSelect: () => void actions.blank() },
    { id: 'file', label: 'Import from file…', icon: 'upload', separated: true, onSelect: () => void actions.fromFile() },
    { id: 'text', label: 'Import from pasted JSON…', icon: 'braces', onSelect: actions.fromText }
  ]
}

function ImportTextDialog() {
  const open = useUi((s) => s.importTextOpen)
  const setOpen = useUi((s) => s.setImportTextOpen)
  const [json, setJson] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const textRef = useRef<HTMLTextAreaElement>(null)

  const close = (): void => {
    setOpen(false)
    setError(undefined)
  }

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const imported = await api.factories.importFromText(json)
      toast.success('Workflow imported', imported.name)
      setJson('')
      close()
      openFactory(imported)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="Import workflow"
      description="Paste the JSON of an exported workflow. Provider keys and project paths are never part of an export."
      size="lg"
      initialFocus={textRef}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={json.trim() === ''} onClick={() => void submit()} shortcut="mod+enter">
            Import
          </Button>
        </>
      }
    >
      <div className="field">
        <label className="field__label" htmlFor="import-json">Workflow JSON</label>
        <textarea
          id="import-json"
          ref={textRef}
          className="input input--mono"
          rows={14}
          spellCheck={false}
          value={json}
          placeholder={'{ "format": "ai-factory.workflow", … }'}
          onChange={(e) => setJson(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && json.trim()) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        {error ? <p className="field__error" role="alert">{error}</p> : null}
      </div>
    </Modal>
  )
}

const HINTS: Record<string, string> = {
  template: 'Pick a ready-made workflow from the gallery',
  blank: 'Start from a single custom step',
  file: 'Open a workflow exported from AI Factory',
  text: 'Paste the JSON of an exported workflow'
}

function NewFactoryDialog() {
  const open = useUi((s) => s.newFactoryOpen)
  const setOpen = useUi((s) => s.setNewFactoryOpen)
  const items = newFactoryMenuItems(useNewFactoryActions())
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="New factory" size="sm">
      <ul className="choice-list">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" className="choice" onClick={item.onSelect}>
              <span className="choice__title">{item.label}</span>
              <span className="choice__hint">{HINTS[item.id]}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

/** Global dialogs for creating and importing factories. Mount once. */
export function NewFactoryHost() {
  return (
    <>
      <NewFactoryDialog />
      <ImportTextDialog />
    </>
  )
}
