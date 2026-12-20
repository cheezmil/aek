/**
 * The slim host-preferences bridge for the aek-quick-prompt SPA (read-only).
 *
 * The SPA runs inside the host console (webui iframe / desktop); the
 * preferences it touches (the console locale) live in the HOST
 * preferences store (`/api/aek/preferences`), shared with the console —
 * the SPA keeps NO localStorage copy. This is the smallest mirror of the
 * host's PrefProvider contract (apps/aek-web/src/preferences.tsx) the panel
 * needs: a mount-time GET seed + the `oneOf` parser, no writes.
 *
 * @module @cheezmil/aek-quick-prompt/web/src/preferences
 */
import { useEffect, useRef, useState } from 'react'

/** The host route serving the preferences store. */
const PREFS_API = '/api/aek/preferences'

/**
 * Validate one stored value against an allowed set; `undefined` = invalid
 * (the caller falls back). Used for the locale enum.
 * @param allowed - the accepted values.
 * @returns a parser returning the raw value when allowed, else undefined.
 */
export function oneOf<T>(allowed: readonly T[]) {
  return (raw: unknown): T | undefined =>
    (allowed as readonly unknown[]).includes(raw) ? (raw as T) : undefined
}

/**
 * Read one host preference (the host store is the only source of truth).
 * The mount-time GET seeds the value once; live switches ride the host
 * broadcast (`aek-host-locale`) handled by the consumer.
 * @param key - the preference key (e.g. `aek-home.locale`).
 * @param fallback - the value when the store has none usable.
 * @param parse - optional parser narrowing the raw value.
 * @returns the resolved value (the fallback until the first GET lands).
 */
export function usePref<T>(key: string, fallback: T, parse?: (raw: unknown) => T | undefined): T {
  const [value, setValue] = useState<T>(fallback)
  const optsRef = useRef({ fallback, parse })
  optsRef.current = { fallback, parse }

  useEffect(() => {
    let cancelled = false
    void fetch(PREFS_API)
      .then(r => (r.ok ? r.json() : {}))
      .then((data: Record<string, unknown>) => {
        if (cancelled || data === null || typeof data !== 'object') return
        const raw = data[key]
        if (raw === undefined) return
        const { fallback: fb, parse: parser } = optsRef.current
        setValue(parser === undefined ? (raw as T) : (parser(raw) ?? fb))
      })
      .catch(() => {
        /* the host may be mid-boot; keep the fallback */
      })
    return () => {
      cancelled = true
    }
  }, [key])

  return value
}
