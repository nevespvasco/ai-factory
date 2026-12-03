import { create, type StateCreator, type StoreApi, type UseBoundStore } from 'zustand'

/**
 * Dev-only hot-reload safety (it is all a no-op in production, where `import.meta.hot` is undefined).
 *
 * The bug this exists for: when a module that creates a zustand store (or holds the run-event subscription)
 * is edited, Vite re-evaluates it. The new evaluation creates a SECOND store and a second subscription while
 * the components that were already mounted keep reading the old store (or the new ones read an empty store
 * nobody feeds), so run events appear to stop updating.
 *
 * The fix: the store (and any other module-level singleton) lives on `import.meta.hot.data`, which survives
 * re-evaluation of the same module. On a re-evaluation we reuse the existing store, keep its state, and
 * swap in the freshly evaluated action functions, so editing a store file still takes effect without a reload.
 */
type Hot = ImportMeta['hot']

/** A value created once and kept across hot reloads of the calling module. */
export function hotSingleton<T>(hot: Hot, key: string, create: () => T): T {
  if (!hot) return create()
  const data = hot.data as Record<string, unknown>
  if (!(key in data)) data[key] = create()
  return data[key] as T
}

/** A zustand store that survives hot reloads of its module (state kept, actions refreshed). */
export function hotStore<T extends object>(hot: Hot, key: string, creator: StateCreator<T>): UseBoundStore<StoreApi<T>> {
  const existing = hot ? ((hot.data as Record<string, unknown>)[key] as UseBoundStore<StoreApi<T>> | undefined) : undefined
  if (existing) {
    const fresh = creator(existing.setState, existing.getState, existing)
    const actions = Object.fromEntries(Object.entries(fresh).filter(([, value]) => typeof value === 'function'))
    existing.setState(actions as Partial<T>)
    return existing
  }
  const store = create<T>()(creator)
  if (hot) (hot.data as Record<string, unknown>)[key] = store
  return store
}
