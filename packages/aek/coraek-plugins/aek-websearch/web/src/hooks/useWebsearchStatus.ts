/**
 * The single source of truth for the web-search admin facts.
 *
 * The host file is authoritative, so neither the overview nor the provider
 * table keeps a local copy of the configuration: every read hits
 * `GET /api/aek/websearch` (served by `@cheezmil/aek-websearch/admin`) and
 * every toggle goes through the matching `POST`.
 *
 * @module @cheezmil/aek-home/src/client/useWebsearchStatus
 */
import { useCallback, useEffect, useState } from 'react'

/** The host route both panels talk to. */
export const WEBSEARCH_API = '/api/aek/websearch'

/** One provider's management facts, as the host reports them. */
export interface ProviderStatus {
  /** The provider kind (adapter name). */
  kind: string
  /** Whether the provider is enabled in the host configuration. */
  enabled: boolean
  /** How many keys the encrypted pool holds; `undefined` when unreadable. */
  keyCount?: number | undefined
  /** Whether the provider has a key pool file at all. */
  hasPool: boolean
  /** X2: how many pool keys are currently parked (any reason). */
  disabledKeys?: number | undefined
  /** X2: parked because the upstream reported out-of-quota (HTTP 402/432). */
  balanceKeys?: number | undefined
  /** X2: parked because the upstream reported the key invalid / not allowed (HTTP 401/403). */
  invalidKeys?: number | undefined
}

/** The status snapshot the host reports. */
export interface WebsearchStatus {
  /** The AEK home directory the state lives in. */
  aekHome: string
  /** The providers configuration file. */
  providersFile: string
  /** One entry per known provider. */
  providers: ProviderStatus[]
}

/** Thrown by the readers below when the plugin itself is switched off. */
export class PluginDisabledError extends Error {
  constructor() {
    super('aek-websearch is switched off in the plugin manager')
    this.name = 'PluginDisabledError'
  }
}

/**
 * Turn an HTTP failure into the right error: a 503 `plugin-disabled` is a
 * *state*, not a fault, and the panels render it as a banner instead of a red
 * "HTTP 503" line.
 * @param response - the failed response.
 * @throws always: {@link PluginDisabledError} or a plain `Error`.
 */
async function throwFor(response: Response): Promise<never> {
  if (response.status === 503) {
    const body = await response.json().catch(() => undefined) as { code?: string } | undefined
    if (body?.code === 'plugin-disabled') throw new PluginDisabledError()
  }
  throw new Error(`HTTP ${String(response.status)}`)
}

/** The live admin state exposed to panels. */
export interface WebsearchState {
  /** Last successful snapshot; `undefined` until the first read completes. */
  status: WebsearchStatus | undefined
  /** True when the plugin is disabled, so its feature routes answer 503. */
  disabled: boolean
  /** Last error message, cleared on the next successful action. */
  error: string | undefined
  /** Provider kind currently being written, or `undefined`. */
  pending: string | undefined
  /** Force a fresh read from the host. */
  refresh: () => void
  /** Write one provider's enabled flag. */
  toggle: (kind: string, enabled: boolean) => void
}

/**
 * Fetch the current status from the host.
 * @returns the status snapshot.
 * @throws when the host does not answer with a usable payload.
 */
export async function fetchStatus(): Promise<WebsearchStatus> {
  const response = await fetch(WEBSEARCH_API, { headers: { accept: 'application/json' } })
  if (!response.ok) await throwFor(response)
  return await response.json() as WebsearchStatus
}

/**
 * Toggle one provider's enabled flag on the host.
 * @param kind - the provider kind to toggle.
 * @param enabled - the flag to write.
 * @returns the status snapshot the host answered with.
 * @throws when the host rejects the write.
 */
export async function writeEnabled(kind: string, enabled: boolean): Promise<WebsearchStatus> {
  const response = await fetch(WEBSEARCH_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, enabled }),
  })
  if (!response.ok) await throwFor(response)
  return await response.json() as WebsearchStatus
}

/** @param cause - an unknown thrown value. @returns a displayable message. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Read the admin state once on mount and expose refresh / toggle actions.
 * @returns the shared live state.
 */
export function useWebsearchStatus(): WebsearchState {
  const [status, setStatus] = useState<WebsearchStatus | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState<string | undefined>(undefined)
  const [disabled, setDisabled] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false
    void fetchStatus()
      .then((snapshot) => { if (!cancelled) { setStatus(snapshot); setDisabled(false); setError(undefined) } })
      .catch((cause: unknown) => {
        if (cancelled) return
        if (cause instanceof PluginDisabledError) {
          setStatus(undefined)
          setDisabled(true)
          setError(undefined)
          return
        }
        setError(messageOf(cause))
      })
    return () => { cancelled = true }
  }, [revision])

  const refresh = useCallback(() =>{  setRevision(value => value + 1) }, [])

  const toggle = useCallback((kind: string, enabled: boolean) => {
    setPending(kind)
    setError(undefined)
    void writeEnabled(kind, enabled)
      .then((snapshot) => { setStatus(snapshot); setDisabled(false) })
      .catch((cause: unknown) =>{  setError(messageOf(cause)) })
      .finally(() =>{  setPending(undefined) })
  }, [])

  return { status, disabled, error, pending, refresh, toggle }
}
