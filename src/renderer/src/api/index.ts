import type { FactoryApi } from '@shared/api'

/**
 * Every renderer action goes through this object. Inside Electron it is the preload bridge; in a plain
 * browser (`npm run dev:ui`) it falls back to an in-memory mock so every screen can be demonstrated.
 */
const bridge = (window as { factory?: FactoryApi }).factory

export const isMockApi = bridge === undefined
export const api: FactoryApi = bridge ?? (await import('./mock')).createMockApi()
