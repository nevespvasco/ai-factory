import { hotSingleton, hotStore } from './hot'

export type ToastKind = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: number
  kind: ToastKind
  title: string
  message?: string
  action?: { label: string; run: () => void }
}

interface ToastState {
  toasts: Toast[]
  push(toast: Omit<Toast, 'id'>): void
  dismiss(id: number): void
}

const counter = hotSingleton(import.meta.hot, 'toasts.counter', () => ({ next: 1 }))
const LIFETIME_MS: Record<ToastKind, number> = { success: 4000, info: 5000, warning: 9000, error: 9000 }

export const useToasts = hotStore<ToastState>(import.meta.hot, 'toasts', (set, get) => ({
  toasts: [],
  push: (toast) => {
    // A repeated notification (e.g. the same validation hint) is not stacked.
    if (get().toasts.some((t) => t.kind === toast.kind && t.title === toast.title && t.message === toast.message)) return
    const id = counter.next++
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }))
    window.setTimeout(() => get().dismiss(id), LIFETIME_MS[toast.kind])
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}))

export const toast = {
  success: (title: string, message?: string) => useToasts.getState().push({ kind: 'success', title, message }),
  error: (title: string, message?: string) => useToasts.getState().push({ kind: 'error', title, message }),
  warning: (title: string, message?: string, action?: Toast['action']) =>
    useToasts.getState().push({ kind: 'warning', title, message, action }),
  info: (title: string, message?: string) => useToasts.getState().push({ kind: 'info', title, message })
}
