import { hotStore } from '@/state/hot'
import type { ProviderChoice } from '@/components/ProviderModelPicker'

interface RunDraft {
  input: string
  choice: ProviderChoice
}

interface RunDraftState {
  drafts: Record<string, RunDraft | undefined>
  patch(factoryId: string, patch: Partial<RunDraft>): void
}

const EMPTY: RunDraft = { input: '', choice: {} }

/** Keeps the task text and provider override per factory while the user moves between tabs. */
export const useRunDrafts = hotStore<RunDraftState>(import.meta.hot, 'runDrafts', (set) => ({
  drafts: {},
  patch: (factoryId, patch) =>
    set((s) => ({ drafts: { ...s.drafts, [factoryId]: { ...(s.drafts[factoryId] ?? EMPTY), ...patch } } }))
}))

export function useRunDraft(factoryId: string): RunDraft {
  return useRunDrafts((s) => s.drafts[factoryId]) ?? EMPTY
}
