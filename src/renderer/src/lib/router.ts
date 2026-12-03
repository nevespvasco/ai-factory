import { useMemo, useSyncExternalStore } from 'react'

export type FactoryTab = 'run' | 'design' | 'context'

export type Route =
  | { page: 'factories' }
  | { page: 'factory'; id: string; tab: FactoryTab; runId?: string }
  | { page: 'history'; runId?: string }
  | { page: 'templates' }
  | { page: 'memory' }
  | { page: 'settings' }

const TABS: readonly FactoryTab[] = ['run', 'design', 'context']

export function parseHash(hash: string): Route {
  const [, page, a, b, c] = hash.replace(/^#/, '').split('/').map(decodeURIComponent)
  switch (page) {
    case 'factory': {
      if (!a) return { page: 'factories' }
      const tab = TABS.find((t) => t === b) ?? 'run'
      return { page: 'factory', id: a, tab, ...(c ? { runId: c } : {}) }
    }
    case 'history':
      return { page: 'history', ...(a ? { runId: a } : {}) }
    case 'templates':
    case 'memory':
    case 'settings':
      return { page }
    default:
      return { page: 'factories' }
  }
}

export function routePath(route: Route): string {
  const enc = encodeURIComponent
  switch (route.page) {
    case 'factory':
      return `/factory/${enc(route.id)}/${route.tab}${route.runId ? `/${enc(route.runId)}` : ''}`
    case 'history':
      return `/history${route.runId ? `/${enc(route.runId)}` : ''}`
    default:
      return `/${route.page}`
  }
}

export function routeHref(route: Route): string {
  return `#${routePath(route)}`
}

export function navigate(route: Route, options?: { replace?: boolean }): void {
  const hash = routeHref(route)
  if (options?.replace) {
    window.history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = hash
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const getSnapshot = (): string => window.location.hash

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, getSnapshot)
  return useMemo(() => parseHash(hash), [hash])
}
