import { hotStore } from './hot'

export interface ConfirmOptions {
  title: string
  message: string
  confirmLabel?: string
  /** Styles the confirm button as destructive. */
  danger?: boolean
}

interface ConfirmState {
  request: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null
  close(ok: boolean): void
}

export const useConfirmState = hotStore<ConfirmState>(import.meta.hot, 'confirm', (set, get) => ({
  request: null,
  close: (ok) => {
    get().request?.resolve(ok)
    set({ request: null })
  }
}))

/** Promise-based confirmation, rendered by `<ConfirmHost />`. Resolves false when dismissed. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmState.getState().request?.resolve(false)
    useConfirmState.setState({ request: { ...options, resolve } })
  })
}
