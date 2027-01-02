/**
 * Read-only host facts for the web-search SPA.
 *
 * Mirrors the host console's facts reader (apps/aek-web/src/useConsoleFacts.ts)
 * with the two fields the SPA consumes: the host's home directory and
 * platform — the path display style renders from host truth, never from the
 * client machine (the console may run in a browser on machine A against a
 * host on machine B).
 *
 * @module @cheezmil/aek-websearch/web/src/useConsoleFacts
 */
import { useCallback, useEffect, useState } from 'react'

/** The host route that serves console facts. */
export const CONSOLE_FACTS_API = '/api/aek/console/facts'

/** The read-only fact snapshot (the SPA consumes only these two fields). */
export interface ConsoleFacts {
  /** The host platform (`darwin` / `win32` / `linux`). */
  platform: string
  /** The host user's home directory, for the path display-style setting. */
  home: string
}

/** The live state the page consumes. */
export interface ConsoleFactsState {
  /** `undefined` until the first host response. */
  facts: ConsoleFacts | undefined
  /** Human-readable failure message. */
  error: string | undefined
  /** True while a request is in flight. */
  loading: boolean
  /** Force a fresh host read. */
  refresh: () => void
}

/** @param cause - unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Fetch console facts once on mount and expose a manual refresh.
 * @returns the live state.
 */
export function useConsoleFacts(): ConsoleFactsState {
  const [facts, setFacts] = useState<ConsoleFacts | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    void fetch(CONSOLE_FACTS_API, { headers: { accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${String(response.status)}`)
        return (await response.json()) as ConsoleFacts
      })
      .then((data) => {
        if (cancelled) return
        setFacts(data)
        setError(undefined)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(messageOf(cause))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [revision])

  const refresh = useCallback(() => setRevision(value => value + 1), [])
  return { facts, error, loading, refresh }
}
