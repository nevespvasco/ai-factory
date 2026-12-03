import type { Usage } from '@shared/domain'

export interface GenerateRequest {
  system?: string
  prompt: string
  /** Resolved model; may be undefined for CLI providers that have their own default. */
  model?: string
  /** Project folder; CLI providers run inside it. */
  cwd?: string
  signal: AbortSignal
}

export type Chunk = { type: 'text'; text: string } | { type: 'usage'; usage: Partial<Usage> }

/** A model backend. Implementations stream text and may report usage (possibly estimated). */
export interface ModelProvider {
  readonly id: string
  readonly name: string
  generate(request: GenerateRequest): AsyncIterable<Chunk>
}
