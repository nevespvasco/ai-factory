/** Window width (CSS px) below which the sidebar collapses to icons unless the user chose otherwise. */
export const NARROW_BREAKPOINT = 900

export type SidebarPreference = 'collapsed' | 'expanded'

/** An explicit user choice wins over the width-based default. */
export function resolveSidebarCollapsed(preference: SidebarPreference | undefined, narrow: boolean): boolean {
  if (preference === 'collapsed') return true
  if (preference === 'expanded') return false
  return narrow
}

/**
 * Reads the stored preference. Understands the legacy key: `'1'` (collapsed) keeps a user's collapsed sidebar.
 * `'0'` carries no information (the old app wrote it whenever the sidebar was expanded, including by default),
 * so it counts as "no explicit choice" and the width-based default applies.
 */
export function parseSidebarPreference(current: string | null, legacy: string | null): SidebarPreference | undefined {
  if (current === 'collapsed' || current === 'expanded') return current
  if (legacy === '1') return 'collapsed'
  return undefined
}
