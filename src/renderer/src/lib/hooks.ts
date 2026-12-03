import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from './errors'

export interface AsyncState<T> {
  data: T | undefined
  error: string | undefined
  loading: boolean
  reload(): void
  setData(next: T | ((current: T | undefined) => T | undefined)): void
}

/** Runs an async loader on mount and whenever `deps` change; ignores stale responses. */
export function useAsync<T>(loader: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)
  const latest = useRef(loader)
  latest.current = loader

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(undefined)
    latest.current().then(
      (value) => {
        if (cancelled) return
        setData(value)
        setLoading(false)
      },
      (reason: unknown) => {
        if (cancelled) return
        setError(errorMessage(reason))
        setLoading(false)
      }
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { data, error, loading, reload, setData }
}

/** Current time, refreshed every `intervalMs` while `active`. */
export function useNow(active: boolean, intervalMs = 500): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [active, intervalMs])
  return active ? now : Date.now()
}

export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(id)
  }, [value, delayMs])
  return debounced
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}
