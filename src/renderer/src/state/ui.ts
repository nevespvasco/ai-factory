import { create } from 'zustand'

const SIDEBAR_KEY = 'ai-factory.sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

export type PaletteMode = 'all' | 'run-factory'

interface UiState {
  sidebarCollapsed: boolean
  paletteOpen: boolean
  paletteMode: PaletteMode
  shortcutsOpen: boolean
  newFactoryOpen: boolean
  importTextOpen: boolean
  /** Set by Ctrl/Cmd+Enter; the Run tab consumes it. */
  runRequest: { factoryId: string; nonce: number } | null
  toggleSidebar(): void
  openPalette(mode?: PaletteMode): void
  closePalette(): void
  setShortcutsOpen(open: boolean): void
  setNewFactoryOpen(open: boolean): void
  setImportTextOpen(open: boolean): void
  requestRun(factoryId: string): void
  clearRunRequest(): void
}

export const useUi = create<UiState>((set) => ({
  sidebarCollapsed: readCollapsed(),
  paletteOpen: false,
  paletteMode: 'all',
  shortcutsOpen: false,
  newFactoryOpen: false,
  importTextOpen: false,
  runRequest: null,
  toggleSidebar: () =>
    set((s) => {
      const next = !s.sidebarCollapsed
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0')
      } catch {
        /* preference is optional */
      }
      return { sidebarCollapsed: next }
    }),
  openPalette: (mode = 'all') => set({ paletteOpen: true, paletteMode: mode }),
  closePalette: () => set({ paletteOpen: false }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setNewFactoryOpen: (newFactoryOpen) => set({ newFactoryOpen }),
  setImportTextOpen: (importTextOpen) => set({ importTextOpen }),
  requestRun: (factoryId) => set({ runRequest: { factoryId, nonce: Date.now() } }),
  clearRunRequest: () => set({ runRequest: null })
}))
