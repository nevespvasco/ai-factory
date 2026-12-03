/**
 * Domain model for AI Factory.
 *
 * This module is browser-safe (no Node / Electron imports) and is the single source of truth for
 * every persisted or exchanged shape: factories (workflows), steps, providers, runs and memory.
 * Zod schemas double as runtime validators for import/export and IPC boundaries.
 */
import { z } from 'zod'

// Schemas are tiny and the renderer's strict CSP forbids eval, which Zod's JIT probes for.
z.config({ jitless: true })

export const SCHEMA_VERSION = 1

/* -------------------------------------------------------------------------- */
/* Providers                                                                  */
/* -------------------------------------------------------------------------- */

export const ProviderKindSchema = z.enum(['anthropic-api', 'openai-compatible', 'cli'])
export type ProviderKind = z.infer<typeof ProviderKindSchema>

/**
 * A configured AI backend. Secrets (API keys) are NEVER part of this object; they live in the
 * OS-backed secret store keyed by `id` and are surfaced to the UI only as `hasSecret`.
 */
export const ProviderConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: ProviderKindSchema,
  enabled: z.boolean().default(true),
  /** Short hint shown in settings (e.g. "Bring your own Anthropic key"). */
  description: z.string().default(''),
  /** API providers: base URL (no trailing slash needed). */
  baseUrl: z.string().optional(),
  /** Model used when a step does not pick one. */
  defaultModel: z.string().default(''),
  /** Suggestions shown in the model picker. Free text is always allowed. */
  models: z.array(z.string()).default([]),
  /** API providers: whether a key is mandatory (false for local servers such as Ollama). */
  requiresKey: z.boolean().default(true),
  /** CLI providers: executable name or absolute path. */
  command: z.string().optional(),
  /** CLI providers: static args. `{model}` is replaced when a model is chosen. */
  args: z.array(z.string()).default([]),
  /** CLI providers: flag used to pass the model, e.g. `--model`. Omitted when no model chosen. */
  modelFlag: z.string().optional(),
  /** CLI providers: how the prompt is delivered. */
  promptVia: z.enum(['stdin', 'arg']).default('stdin'),
  /** CLI providers: timeout in seconds (0 = none). */
  timeoutSec: z.number().int().min(0).default(900),
  /** Shipped preset (can be edited but not deleted). */
  builtin: z.boolean().default(false)
})
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>

/** Provider as shown in the UI: config plus secret presence. */
export interface ProviderView extends ProviderConfig {
  hasSecret: boolean
}

export interface ProviderTestResult {
  ok: boolean
  message: string
  sample?: string
  latencyMs?: number
}

/* -------------------------------------------------------------------------- */
/* Steps & factories                                                          */
/* -------------------------------------------------------------------------- */

export const StepKindSchema = z.enum([
  'plan',
  'generate',
  'review',
  'refine',
  'test',
  'document',
  'custom',
  'loop'
])
export type StepKind = z.infer<typeof StepKindSchema>

/** Human-in-the-loop gate: pause before running, or after producing output (to approve/edit it). */
export const GateSchema = z.enum(['none', 'before', 'after'])
export type Gate = z.infer<typeof GateSchema>

const BaseStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: StepKindSchema,
  /** Prompt template. See `renderTemplate` for variables. Unused for loop steps. */
  prompt: z.string().default(''),
  /** Optional system prompt for this step. */
  system: z.string().default(''),
  /** Overrides the factory default provider. */
  providerId: z.string().optional(),
  /** Overrides the provider's default model. */
  model: z.string().optional(),
  gate: GateSchema.default('none'),
  /** Append (a truncated copy of) the output to the factory's memory when the step succeeds. */
  remember: z.boolean().default(false),
  /** Skip the step (without failing the run). */
  disabled: z.boolean().default(false)
})

export interface Step extends z.infer<typeof BaseStepSchema> {
  /** Loop steps only: number of times the body may run. */
  maxIterations?: number
  /** Loop steps only: stop early when any body output contains this text (case-insensitive). */
  stopWhen?: string
  /** Loop steps only: the body, run in order every iteration. Loops do not nest. */
  steps?: Step[]
}

export const StepSchema: z.ZodType<Step, z.input<typeof BaseStepSchema> & Record<string, unknown>> =
  BaseStepSchema.extend({
    maxIterations: z.number().int().min(1).max(10).optional(),
    stopWhen: z.string().optional(),
    steps: z.lazy(() => z.array(StepSchema)).optional()
  }) as never

export const ContextConfigSchema = z.object({
  /** Absolute path of the project folder the factory works on. */
  projectPath: z.string().optional(),
  /** Relative files / folders / simple globs (`src/**\/*.ts`) injected as `{{files}}`. */
  include: z.array(z.string()).default([]),
  /** Extra ignore patterns on top of the built-in defaults (node_modules, .git, build output...). */
  exclude: z.array(z.string()).default([]),
  /** Hard cap for the whole `{{files}}` block, in bytes. */
  maxBytes: z.number().int().min(1024).max(2_000_000).default(60_000),
  /** Include a directory tree overview before file contents. */
  includeTree: z.boolean().default(true)
})
export type ContextConfig = z.infer<typeof ContextConfigSchema>

export const FactorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  /** Template this factory was created from, if any. */
  templateId: z.string().optional(),
  /** Default provider for steps without an override. */
  providerId: z.string().optional(),
  model: z.string().optional(),
  context: ContextConfigSchema.default({
    include: [],
    exclude: [],
    maxBytes: 60_000,
    includeTree: true
  }),
  /** Placeholder shown in the task box when running. */
  inputHint: z.string().default(''),
  steps: z.array(StepSchema).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
  pinned: z.boolean().default(false)
})
export type Factory = z.infer<typeof FactorySchema>

/** Export / import envelope. Provider secrets and project paths are never exported. */
export const FactoryExportSchema = z.object({
  format: z.literal('ai-factory.workflow'),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.number(),
  factory: FactorySchema
})
export type FactoryExport = z.infer<typeof FactoryExportSchema>

export interface FactoryTemplate {
  id: string
  name: string
  description: string
  category: 'build' | 'fix' | 'quality' | 'docs'
  /** Short list of what happens, for the gallery card. */
  outline: string[]
  inputHint: string
  /** Blueprint used to create a factory (no ids/timestamps yet). */
  steps: Step[]
  context?: Partial<ContextConfig>
}

/* -------------------------------------------------------------------------- */
/* Runs                                                                       */
/* -------------------------------------------------------------------------- */

export type RunStatus =
  | 'running'
  | 'awaiting-approval'
  | 'succeeded'
  | 'failed'
  | 'cancelled'

export type StepRunStatus =
  | 'pending'
  | 'running'
  | 'awaiting-approval'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'cancelled'

export interface Usage {
  inputTokens: number
  outputTokens: number
}

export interface StepRun {
  /** Unique within a run: `stepId` or `loopId#2/stepId` (iteration number after #). */
  path: string
  stepId: string
  title: string
  kind: StepKind
  iteration?: number
  status: StepRunStatus
  /** Set while `status` is `awaiting-approval`. */
  gate?: 'before' | 'after'
  providerId?: string
  providerName?: string
  model?: string
  /** The fully rendered prompt actually sent (audit trail). */
  prompt?: string
  output: string
  error?: string
  startedAt?: number
  finishedAt?: number
  usage?: Usage
}

export interface Run {
  id: string
  factoryId: string
  factoryName: string
  input: string
  status: RunStatus
  startedAt: number
  finishedAt?: number
  stepRuns: StepRun[]
  error?: string
  usage: Usage
  /** Frozen copy of the factory at start so history stays reproducible. */
  factory: Factory
}

export type RunSummary = Pick<
  Run,
  'id' | 'factoryId' | 'factoryName' | 'status' | 'startedAt' | 'finishedAt' | 'usage'
> & { input: string; stepCount: number; failedStep?: string }

/** Append-only audit trail entries. `seq` is gap-free per run; ephemeral `step.delta`s share the seq of the event before them. */
export type RunEvent = { seq: number; ts: number; runId: string } & (
  | { type: 'run.started'; run: Run }
  | { type: 'step.started'; step: StepRun }
  | { type: 'step.delta'; path: string; text: string }
  | { type: 'step.finished'; step: StepRun }
  | { type: 'approval.requested'; path: string; gate: 'before' | 'after'; step: StepRun }
  | { type: 'approval.resolved'; path: string; action: 'approve' | 'reject'; edited: boolean }
  | { type: 'memory.saved'; entryId: string; path: string }
  | { type: 'artifact.applied'; file: string; bytes: number }
  | { type: 'run.finished'; status: RunStatus; error?: string; usage: Usage }
)

/** A file the model proposed, extracted from fenced code blocks. */
export interface Artifact {
  /** Run + step path it came from. */
  runId: string
  path: string
  /** Relative file path inside the project. */
  file: string
  language: string
  content: string
  /** Whether it exists already in the project (UI shows "update" vs "create"). */
  exists?: boolean
}

/* -------------------------------------------------------------------------- */
/* Memory                                                                     */
/* -------------------------------------------------------------------------- */

export const MemoryEntrySchema = z.object({
  id: z.string(),
  /** `global` or a factory id. */
  scope: z.string(),
  title: z.string().default(''),
  text: z.string(),
  pinned: z.boolean().default(false),
  createdAt: z.number(),
  source: z.object({ runId: z.string(), path: z.string() }).optional()
})
export type MemoryEntry = z.infer<typeof MemoryEntrySchema>

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

export const SettingsSchema = z.object({
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  /** Provider used when a factory has none. */
  defaultProviderId: z.string().optional(),
  /** Max characters of memory injected into prompts. */
  memoryBudgetChars: z.number().int().min(0).max(100_000).default(8_000),
  /** Runs kept in history (oldest pruned). 0 = unlimited. */
  maxRunsKept: z.number().int().min(0).default(500),
  uiScale: z.number().min(0.8).max(1.5).default(1)
})
export type Settings = z.infer<typeof SettingsSchema>

/* -------------------------------------------------------------------------- */
/* Misc                                                                       */
/* -------------------------------------------------------------------------- */

export interface TreeNode {
  name: string
  /** Path relative to the project root, `/`-separated. */
  path: string
  type: 'file' | 'dir'
  size?: number
  children?: TreeNode[]
}

export interface ContextPreview {
  text: string
  bytes: number
  files: string[]
  truncated: boolean
}

export interface AppInfo {
  version: string
  platform: 'linux' | 'darwin' | 'win32' | string
  /** How provider secrets are protected on this machine. */
  secretBackend: 'os-keychain' | 'basic-text' | 'unavailable'
  dataDir: string
}

/** Rough token estimate (≈4 chars per token). Good enough for budgeting and display. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

export function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}_${Date.now().toString(36)}${rand}`
}
