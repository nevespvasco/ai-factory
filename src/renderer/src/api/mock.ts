import type { FactoryApi } from '@shared/api'
import {
  FactoryExportSchema,
  FactorySchema,
  ProviderConfigSchema,
  SCHEMA_VERSION,
  SettingsSchema,
  newId,
  type AppInfo,
  type Factory,
  type MemoryEntry,
  type ProviderView,
  type RunEvent,
  type Settings,
  type Step
} from '@shared/domain'
import { flattenTree, MOCK_PROJECT_PATH, MOCK_TEMPLATES, mockTree, seedFactories, seedMemory, seedProviders } from './mockData'
import { MockRunEngine } from './mockRunner'

/**
 * Complete in-memory implementation of `FactoryApi`. Everything resets on reload. Behaviours worth knowing:
 * a task containing the word "fail" makes the generate step fail, and `?secret=basic-text|unavailable`
 * in the URL changes the reported secret backend.
 */

const LATENCY_MS = 90
const latency = <T>(value: T, ms = LATENCY_MS): Promise<T> => new Promise((resolve) => window.setTimeout(() => resolve(value), ms))
const clone = <T>(value: T): T => structuredClone(value)

function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function pickTextFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/json,.json'
    input.addEventListener('cancel', () => resolve(null))
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) resolve(null)
      else void file.text().then(resolve)
    })
    input.click()
  })
}

function secretBackend(): AppInfo['secretBackend'] {
  const requested = new URLSearchParams(window.location.search).get('secret')
  return requested === 'basic-text' || requested === 'unavailable' ? requested : 'os-keychain'
}

function reidentify(steps: readonly Step[]): Step[] {
  return steps.map((s) => ({ ...clone(s), ...(s.steps ? { steps: reidentify(s.steps) } : {}) }))
}

export function createMockApi(): FactoryApi {
  const factories = new Map(seedFactories().map((f) => [f.id, f]))
  const providers = new Map<string, ProviderView>(seedProviders().map((p) => [p.id, p]))
  const memory = new Map<string, MemoryEntry>(seedMemory().map((m) => [m.id, m]))
  let settings: Settings = SettingsSchema.parse({ defaultProviderId: 'anthropic' })
  const appliedFiles = new Set<string>()

  const treeFiles = (): string[] =>
    flattenTree(mockTree(MOCK_PROJECT_PATH))
      .filter((n) => n.type === 'file')
      .map((n) => n.path)

  const engine = new MockRunEngine({
    defaultProviderId: () => settings.defaultProviderId,
    providerName: (id) => (id ? providers.get(id)?.name : undefined),
    memoryText: (factoryId) =>
      [...memory.values()]
        .filter((m) => m.scope === 'global' || m.scope === factoryId)
        .map((m) => `- ${m.title}: ${m.text}`)
        .join('\n'),
    projectFiles: treeFiles,
    fileExists: (file) => appliedFiles.has(file) || treeFiles().includes(file)
  })

  const listeners = new Set<(event: RunEvent) => void>()
  engine.onEvent((event) => listeners.forEach((l) => l(event)))

  // Two finished runs so History is populated on first load.
  const first = factories.get('fac_feature')
  const second = factories.get('fac_bug')
  if (first) engine.start(first, 'Add rate limiting to the public API', { fast: { startedAt: Date.now() - 5 * 3_600_000 } })
  if (second) engine.start(second, 'Orders endpoint fails with 500 when the cart is empty. This is a failure we see weekly.', { fast: { startedAt: Date.now() - 26 * 3_600_000 } })

  const requireFactory = (id: string): Factory => {
    const factory = factories.get(id)
    if (!factory) throw new Error('Factory not found')
    return factory
  }

  const store = (factory: Factory): Factory => {
    const stored = { ...clone(factory), updatedAt: Date.now() }
    factories.set(stored.id, stored)
    return clone(stored)
  }

  const importFactory = (json: string): Factory => {
    let raw: unknown
    try {
      raw = JSON.parse(json)
    } catch {
      throw new Error('That is not valid JSON.')
    }
    const envelope = FactoryExportSchema.safeParse(raw)
    const parsed = envelope.success ? { success: true as const, data: envelope.data.factory } : FactorySchema.safeParse(raw)
    if (!parsed.success) throw new Error(`This is not a valid AI Factory workflow: ${parsed.error.issues[0]?.message ?? 'unknown format'}`)
    const now = Date.now()
    const { projectPath: _dropped, ...context } = parsed.data.context
    return store({ ...parsed.data, id: newId('factory'), context, createdAt: now, updatedAt: now, pinned: false })
  }

  const viewProvider = (id: string): ProviderView => {
    const provider = providers.get(id)
    if (!provider) throw new Error('Provider not found')
    return provider
  }

  const api: FactoryApi = {
    app: {
      info: () => latency({ version: '0.1.0 (mock)', platform: 'linux', secretBackend: secretBackend(), dataDir: '/home/dev/.config/ai-factory' })
    },

    factories: {
      list: () => latency([...factories.values()].map(clone)),
      get: (id) => latency(factories.has(id) ? clone(requireFactory(id)) : null),
      save: (factory) => {
        if (!factory.name.trim()) return Promise.reject(new Error('A factory needs a name.'))
        return latency(store(factory), 120)
      },
      delete: (id) => {
        requireFactory(id)
        factories.delete(id)
        return latency(undefined)
      },
      duplicate: (id) => {
        const source = requireFactory(id)
        const now = Date.now()
        return latency(store({ ...clone(source), id: newId('factory'), name: `${source.name} (copy)`, steps: reidentify(source.steps), pinned: false, createdAt: now, updatedAt: now }))
      },
      createFromTemplate: (templateId, name) => {
        const template = MOCK_TEMPLATES.find((t) => t.id === templateId)
        if (!template) return Promise.reject(new Error('Template not found'))
        const now = Date.now()
        return latency(
          store({
            id: newId('factory'),
            name: name ?? template.name,
            description: template.description,
            templateId: template.id,
            context: { include: [], exclude: [], maxBytes: 60_000, includeTree: true, ...template.context },
            inputHint: template.inputHint,
            steps: reidentify(template.steps),
            createdAt: now,
            updatedAt: now,
            pinned: false
          })
        )
      },
      exportToFile: async (id) => {
        const factory = requireFactory(id)
        downloadText(`${factory.name.replace(/\W+/g, '-').toLowerCase()}.workflow.json`, await api.factories.exportToText(id))
        return `~/Downloads/${factory.name.replace(/\W+/g, '-').toLowerCase()}.workflow.json`
      },
      importFromFile: async () => {
        const text = await pickTextFile()
        return text === null ? null : importFactory(text)
      },
      importFromText: (json) => latency(importFactory(json)),
      exportToText: (id) => {
        const { context, ...rest } = requireFactory(id)
        const { projectPath: _omitted, ...safeContext } = context
        return latency(
          JSON.stringify(
            { format: 'ai-factory.workflow', schemaVersion: SCHEMA_VERSION, exportedAt: Date.now(), factory: { ...rest, context: safeContext } },
            null,
            2
          )
        )
      }
    },

    templates: { list: () => latency(clone(MOCK_TEMPLATES)) },

    providers: {
      list: () => latency([...providers.values()].map(clone)),
      save: (provider) => {
        const parsed = ProviderConfigSchema.safeParse(provider)
        if (!parsed.success) return Promise.reject(new Error(parsed.error.issues[0]?.message ?? 'Invalid provider'))
        const existing = providers.get(parsed.data.id)
        const view: ProviderView = { ...parsed.data, hasSecret: existing?.hasSecret ?? false }
        providers.set(view.id, view)
        return latency(clone(view))
      },
      delete: (id) => {
        if (viewProvider(id).builtin) return Promise.reject(new Error('Built-in providers cannot be deleted.'))
        providers.delete(id)
        return latency(undefined)
      },
      setSecret: (id, secret) => {
        if (!secret.trim()) return Promise.reject(new Error('The key is empty.'))
        if (secretBackend() === 'unavailable') return Promise.reject(new Error('Secure storage is unavailable on this machine.'))
        const view = { ...viewProvider(id), hasSecret: true }
        providers.set(id, view)
        return latency(clone(view), 200)
      },
      clearSecret: (id) => {
        const view = { ...viewProvider(id), hasSecret: false }
        providers.set(id, view)
        return latency(clone(view))
      },
      test: (id, model) => {
        const provider = viewProvider(id)
        if (provider.kind === 'cli') {
          if (!provider.command?.trim()) return latency({ ok: false, message: 'No command is configured.' })
          return latency({ ok: true, message: `Found \`${provider.command}\` and it answered.`, sample: 'OK', latencyMs: 412 }, 800)
        }
        if (provider.requiresKey && !provider.hasSecret) {
          return latency({ ok: false, message: `No API key is stored for ${provider.name}. Add one above and try again.` }, 500)
        }
        return latency({ ok: true, message: `Reached ${provider.baseUrl ?? 'the API'} with ${model || provider.defaultModel || 'the default model'}.`, sample: 'Pong.', latencyMs: 640 }, 900)
      }
    },

    runs: {
      start: ({ factoryId, input, providerId, model }) => {
        const factory = requireFactory(factoryId)
        if (!input.trim()) return Promise.reject(new Error('The task is empty.'))
        return latency({ runId: engine.start(factory, input, { providerId, model }) }, 150)
      },
      cancel: (runId) => {
        engine.cancel(runId)
        return latency(undefined)
      },
      resolveApproval: (runId, path, decision) => {
        engine.resolveApproval(runId, path, decision)
        return latency(undefined, 50)
      },
      list: (filter = {}) => {
        const needle = filter.query?.trim().toLowerCase()
        const rows = engine
          .summaries()
          .filter((r) => !filter.factoryId || r.factoryId === filter.factoryId)
          .filter((r) => !filter.status || r.status === filter.status)
          .filter((r) => !needle || `${r.input} ${r.factoryName}`.toLowerCase().includes(needle))
        return latency(rows.slice(0, filter.limit ?? 100))
      },
      get: (runId) => latency(engine.get(runId), 60),
      events: (runId) => latency(engine.events(runId), 60),
      delete: (runId) => {
        engine.delete(runId)
        return latency(undefined)
      },
      active: () => latency(engine.summaries().filter((r) => r.status === 'running' || r.status === 'awaiting-approval')),
      rerun: (runId) => {
        const run = engine.get(runId)
        if (!run) return Promise.reject(new Error('Run not found'))
        return latency({ runId: engine.start(run.factory, run.input) }, 150)
      },
      exportToFile: (runId) => {
        const run = engine.get(runId)
        if (!run) return Promise.reject(new Error('Run not found'))
        downloadText(`run-${runId}.audit.json`, JSON.stringify({ run, events: engine.events(runId) }, null, 2))
        return latency(`~/Downloads/run-${runId}.audit.json`)
      },
      artifacts: (runId, path) => latency(engine.artifacts(runId, path), 120),
      applyArtifact: (runId, artifact) => {
        const run = engine.get(runId)
        if (!run?.factory.context.projectPath) return Promise.reject(new Error('This factory has no project folder, so there is nowhere to write the file.'))
        if (artifact.file.startsWith('/') || artifact.file.split('/').includes('..')) {
          return Promise.reject(new Error(`Refusing to write "${artifact.file}": it is outside the project folder.`))
        }
        const created = !(appliedFiles.has(artifact.file) || treeFiles().includes(artifact.file))
        appliedFiles.add(artifact.file)
        engine.recordApplied(runId, artifact.file, artifact.content.length)
        return latency({ file: artifact.file, created }, 250)
      }
    },

    planner: {
      breakdown: ({ goal }) => {
        const topic = goal.trim().split('\n')[0]?.slice(0, 60) ?? 'the goal'
        const steps: Step[] = [
          { id: newId('step'), title: 'Plan the approach', kind: 'plan', prompt: `Plan how to achieve: ${topic}\n\n{{input}}\n\n{{files}}`, system: '', gate: 'none', remember: false, disabled: false },
          { id: newId('step'), title: 'Implement', kind: 'generate', prompt: 'Implement the plan.\n\n{{previous}}', system: '', gate: 'after', remember: false, disabled: false },
          {
            id: newId('step'),
            title: 'Review and refine',
            kind: 'loop',
            prompt: '',
            system: '',
            gate: 'none',
            remember: false,
            disabled: false,
            maxIterations: 3,
            stopWhen: 'LGTM',
            steps: [
              { id: newId('step'), title: 'Review', kind: 'review', prompt: 'Review for bugs. Reply LGTM when clean.\n\n{{previous}}', system: '', gate: 'none', remember: false, disabled: false },
              { id: newId('step'), title: 'Refine', kind: 'refine', prompt: 'Apply the feedback.\n\n{{previous}}', system: '', gate: 'none', remember: false, disabled: false }
            ]
          },
          { id: newId('step'), title: 'Write tests', kind: 'test', prompt: 'Write tests for the change.\n\n{{steps.generate.output}}', system: '', gate: 'none', remember: false, disabled: false }
        ]
        return latency(steps, 1100)
      }
    },

    memory: {
      list: (scope) => latency([...memory.values()].filter((m) => !scope || m.scope === scope).map(clone)),
      save: (entry) => {
        const id = entry.id ?? newId('mem')
        const saved: MemoryEntry = { ...entry, id, createdAt: memory.get(id)?.createdAt ?? Date.now() }
        memory.set(id, saved)
        return latency(clone(saved))
      },
      delete: (id) => {
        memory.delete(id)
        return latency(undefined)
      }
    },

    project: {
      pickDirectory: () => latency(MOCK_PROJECT_PATH, 250),
      tree: (projectPath) => latency(mockTree(projectPath), 200),
      previewContext: (_projectPath, context) => {
        const files = treeFiles().filter((file) => context.include.some((pattern) => file === pattern || file.startsWith(`${pattern.replace(/\/$/, '')}/`)))
        const blocks = files.map((file) => `=== ${file} ===\n${`// ${file}\nexport const placeholder = true\n`.repeat(6)}`)
        const tree = context.includeTree ? `Project tree:\n${treeFiles().map((f) => `  ${f}`).join('\n')}\n\n` : ''
        let text = tree + blocks.join('\n')
        const truncated = text.length > context.maxBytes
        if (truncated) text = text.slice(0, context.maxBytes)
        return latency({ text, bytes: text.length, files, truncated }, 250)
      },
      openInFileManager: () => latency(undefined)
    },

    settings: {
      get: () => latency(clone(settings)),
      set: (patch) => {
        const parsed = SettingsSchema.safeParse({ ...settings, ...patch })
        if (!parsed.success) return Promise.reject(new Error(parsed.error.issues[0]?.message ?? 'Invalid settings'))
        settings = parsed.data
        return latency(clone(settings))
      }
    },

    onRunEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onMenuCommand: () => () => undefined
  }
  return api
}
