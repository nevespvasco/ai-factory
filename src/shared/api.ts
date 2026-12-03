/**
 * The typed contract between the renderer and the main process.
 *
 * The preload script exposes an implementation of `FactoryApi` as `window.factory`.
 * Every method is an async request/response over IPC, except `onRunEvent` which is a push channel.
 * Failures reject with an `Error` whose message is safe to show to the user.
 */
import type {
  AppInfo,
  Artifact,
  ContextConfig,
  ContextPreview,
  Factory,
  FactoryTemplate,
  MemoryEntry,
  ProviderConfig,
  ProviderTestResult,
  ProviderView,
  Run,
  RunEvent,
  RunSummary,
  Settings,
  Step,
  TreeNode
} from './domain'

export type ApprovalDecision =
  | { action: 'approve'; editedOutput?: string }
  | { action: 'reject'; reason?: string }

export interface StartRunOptions {
  factoryId: string
  input: string
  /** Override provider/model for the whole run (steps with explicit overrides still win). */
  providerId?: string
  model?: string
}

export interface RunListFilter {
  factoryId?: string
  status?: Run['status']
  query?: string
  limit?: number
}

export interface BreakdownRequest {
  goal: string
  providerId?: string
  model?: string
  projectPath?: string
}

export interface FactoryApi {
  app: {
    info(): Promise<AppInfo>
  }

  factories: {
    list(): Promise<Factory[]>
    get(id: string): Promise<Factory | null>
    /** Creates or updates; returns the stored factory (timestamps refreshed). */
    save(factory: Factory): Promise<Factory>
    delete(id: string): Promise<void>
    duplicate(id: string): Promise<Factory>
    createFromTemplate(templateId: string, name?: string): Promise<Factory>
    /** Opens a native save dialog and writes the export. Returns the path, or null if cancelled. */
    exportToFile(id: string): Promise<string | null>
    /** Opens a native open dialog. Returns the imported factory, or null if cancelled. */
    importFromFile(): Promise<Factory | null>
    /** Imports from pasted JSON text. */
    importFromText(json: string): Promise<Factory>
    exportToText(id: string): Promise<string>
  }

  templates: {
    list(): Promise<FactoryTemplate[]>
  }

  providers: {
    list(): Promise<ProviderView[]>
    save(provider: ProviderConfig): Promise<ProviderView>
    delete(id: string): Promise<void>
    setSecret(id: string, secret: string): Promise<ProviderView>
    clearSecret(id: string): Promise<ProviderView>
    /** Sends a tiny prompt (API) or `--version`-style probe + tiny prompt (CLI). */
    test(id: string, model?: string): Promise<ProviderTestResult>
  }

  runs: {
    start(options: StartRunOptions): Promise<{ runId: string }>
    cancel(runId: string): Promise<void>
    /** Resolve a pending human gate. `path` is `StepRun.path`. */
    resolveApproval(runId: string, path: string, decision: ApprovalDecision): Promise<void>
    list(filter?: RunListFilter): Promise<RunSummary[]>
    get(runId: string): Promise<Run | null>
    /** Full audit trail (without streaming deltas). */
    events(runId: string): Promise<RunEvent[]>
    delete(runId: string): Promise<void>
    /** Runs currently in flight (running or awaiting approval) — used to restore UI state. */
    active(): Promise<RunSummary[]>
    /** Copies the run (input, factory snapshot) into a new run. */
    rerun(runId: string): Promise<{ runId: string }>
    exportToFile(runId: string): Promise<string | null>
    /** Code blocks the model proposed for a file, extracted from a step's output. */
    artifacts(runId: string, path: string): Promise<Artifact[]>
    /** Writes one artifact into the project. Refuses paths that escape the project. */
    applyArtifact(runId: string, artifact: Artifact): Promise<{ file: string; created: boolean }>
  }

  planner: {
    /** Ask a model to break a goal into steps. Returns un-saved steps with fresh ids. */
    breakdown(request: BreakdownRequest): Promise<Step[]>
  }

  memory: {
    list(scope?: string): Promise<MemoryEntry[]>
    save(entry: Omit<MemoryEntry, 'id' | 'createdAt'> & { id?: string }): Promise<MemoryEntry>
    delete(id: string): Promise<void>
  }

  project: {
    pickDirectory(): Promise<string | null>
    tree(projectPath: string, depth?: number): Promise<TreeNode>
    /** Renders the `{{files}}` block exactly as the engine would, for the context inspector. */
    previewContext(projectPath: string, context: ContextConfig): Promise<ContextPreview>
    openInFileManager(path: string): Promise<void>
  }

  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
  }

  /** Subscribe to push events for all runs. Returns an unsubscribe function. */
  onRunEvent(listener: (event: RunEvent) => void): () => void
  /** Native menu commands (e.g. "File → New Factory"). Returns an unsubscribe function. */
  onMenuCommand(listener: (command: MenuCommand) => void): () => void
}

export type MenuCommand =
  | 'new-factory'
  | 'import-factory'
  | 'open-settings'
  | 'open-palette'
  | 'toggle-theme'

declare global {
  interface Window {
    factory: FactoryApi
  }
}

/** IPC channel names, shared by preload and main so they cannot drift. */
export const IPC = {
  invoke: 'factory:invoke',
  runEvent: 'factory:run-event',
  menu: 'factory:menu'
} as const
