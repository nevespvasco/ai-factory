import type { Factory, ProviderConfig, ProviderTestResult, ProviderView } from '@shared/domain'
import type { ResolvedProvider } from '../engine/engine'
import { AppError, errorMessage } from '../errors'
import type { SecretStore } from '../store/secrets'
import type { ProviderStore, SettingsStore } from '../store/stores'
import { AnthropicProvider } from './anthropic'
import { CliProvider } from './cli'
import { findExecutable } from './executable'
import { OpenAICompatibleProvider } from './openai'
import type { ModelProvider } from './types'

export function createProvider(config: ProviderConfig, secret: string | undefined, fetchImpl: typeof fetch = fetch): ModelProvider {
  switch (config.kind) {
    case 'anthropic-api':
      return new AnthropicProvider(config, secret, fetchImpl)
    case 'openai-compatible':
      return new OpenAICompatibleProvider(config, secret, fetchImpl)
    case 'cli':
      return new CliProvider(config)
  }
}

/** Selection made at step or run level. A provider id given here also scopes `model`. */
export interface ProviderSelector {
  providerId?: string
  model?: string
}

/** Looks up configured providers and resolves which one (and which model) a step should use. */
export class ProviderRegistry {
  constructor(
    private readonly store: ProviderStore,
    private readonly secrets: SecretStore,
    private readonly settings: SettingsStore,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async views(): Promise<ProviderView[]> {
    const configs = await this.store.list()
    return Promise.all(configs.map(async (c) => ({ ...c, hasSecret: await this.secrets.has(c.id) })))
  }

  async view(id: string): Promise<ProviderView> {
    const config = await this.store.get(id)
    if (!config) throw new AppError('Provider not found.', 'not-found')
    return { ...config, hasSecret: await this.secrets.has(id) }
  }

  async isUsable(config: ProviderConfig): Promise<boolean> {
    if (!config.enabled) return false
    if (config.kind === 'cli') return !!config.command && findExecutable(config.command) !== null
    return !config.requiresKey || (await this.secrets.has(config.id))
  }

  /** Order: selector provider > factory provider > settings default > first usable provider. */
  async resolve(selector: ProviderSelector, factory: Factory): Promise<ResolvedProvider> {
    const all = await this.store.list()
    const settings = await this.settings.get()
    const explicit = selector.providerId
    let config: ProviderConfig | undefined
    let fromFactory = false
    if (explicit) {
      config = all.find((p) => p.id === explicit)
      if (!config) throw new AppError(`Provider "${explicit}" no longer exists. Pick another one for this step.`, 'config')
    } else if (factory.providerId) {
      config = all.find((p) => p.id === factory.providerId)
      fromFactory = true
      if (!config) throw new AppError(`This factory's provider "${factory.providerId}" no longer exists.`, 'config')
    } else {
      config = all.find((p) => p.id === settings.defaultProviderId && p.enabled)
      if (!config) for (const candidate of all) if (await this.isUsable(candidate)) { config = candidate; break }
    }
    if (!config)
      throw new AppError('No AI provider is ready. Open Settings → Providers, add an API key or enable a CLI.', 'config')
    if (!config.enabled) throw new AppError(`Provider "${config.name}" is disabled. Enable it in Settings → Providers.`, 'config')

    const secret = await this.secrets.get(config.id)
    const model = selector.model || (fromFactory ? factory.model : undefined) || config.defaultModel || undefined
    return {
      provider: createProvider(config, secret, this.fetchImpl),
      providerId: config.id,
      providerName: config.name,
      model,
      ...(config.pricing ? { pricing: config.pricing } : {})
    }
  }

  async test(id: string, model?: string): Promise<ProviderTestResult> {
    const config = await this.store.get(id)
    if (!config) return { ok: false, message: 'Provider not found.' }
    if (config.kind === 'cli') {
      const found = config.command ? findExecutable(config.command) : null
      if (!found) return { ok: false, message: `Command "${config.command ?? ''}" was not found on this machine.` }
    } else if (config.requiresKey && !(await this.secrets.has(id))) {
      return { ok: false, message: 'No API key stored for this provider.' }
    }
    const provider = createProvider(config, await this.secrets.get(id), this.fetchImpl)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 45_000)
    const started = Date.now()
    let text = ''
    try {
      for await (const chunk of provider.generate({
        prompt: 'Reply with the single word: ok',
        model: model || config.defaultModel || undefined,
        signal: controller.signal
      })) {
        if (chunk.type === 'text') text += chunk.text
        if (text.length > 200) break
      }
      return { ok: true, message: 'Connection works.', sample: text.trim().slice(0, 120), latencyMs: Date.now() - started }
    } catch (error) {
      const message = controller.signal.aborted ? 'Timed out after 45 seconds.' : errorMessage(error)
      return { ok: false, message, latencyMs: Date.now() - started }
    } finally {
      clearTimeout(timer)
    }
  }
}
