/**
 * The slim host-preferences bridge for the aekpuh SPA.
 *
 * The SPA runs inside the host console (webui iframe / desktop); the
 * preferences it touches (the console locale) live in the HOST
 * preferences store (`/api/aek/preferences`), shared with the console —
 * the SPA keeps NO localStorage copy. This module mirrors the host's
 * PrefProvider contract (apps/aek-web/src/preferences.tsx) with only
 * the surface the panel needs: an optimistic GET seed + `oneOf` parser.
 *
 * @module @cheezmil/aekpuh/web/src/preferences
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

/** The host route serving the preferences store. */
const PREFS_API = '/api/aek/preferences'

/** A stored preference value. */
export type PrefValue = string | number | boolean

/** The preferences the SPA reads. */
export const PREF_KEYS = {
  /** The console locale (zh-CN / en-US). */
  locale: 'aek-home.locale',
} as const

export type PrefKey = (typeof PREF_KEYS)[keyof typeof PREF_KEYS]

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

interface PrefContextValue {
  /** The raw store (live after the first GET; empty until then). */
  readonly store: Readonly<Record<string, PrefValue>>
  /** Optimistically update one key locally and commit in the background. */
  set: (key: string, value: PrefValue | ((prev: PrefValue | undefined) => PrefValue)) => void
}

const PrefContext = createContext<PrefContextValue | undefined>(undefined)

/**
 * Provide the shared preferences store. One mount-time GET seeds the map.
 * @param props.children - the SPA tree.
 */
export function PrefProvider({ children }: { children: ReactNode }): ReactNode {
  const [store, setStore] = useState<Record<string, PrefValue>>({})
  const storeRef = useRef(store)
  storeRef.current = store

  useEffect(() => {
    let cancelled = false
    void fetch(PREFS_API)
      .then(r => (r.ok ? r.json() : {}))
      .then((data: Record<string, PrefValue>) => {
        if (!cancelled) setStore(data)
      })
      .catch(() => {
        /* the host may be mid-boot; the store stays empty */
      })
    return () => {
      cancelled = true
    }
  }, [])

  const set = useCallback(
    (key: string, value: PrefValue | ((prev: PrefValue | undefined) => PrefValue)) => {
      const resolved =
        typeof value === 'function' ? value(storeRef.current[key]) : value
      setStore(prev => ({ ...prev, [key]: resolved }))
      void fetch(PREFS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value: resolved }),
      }).catch(() => {
        /* keep the optimistic value; the host owns the durable truth */
      })
    },
    [],
  )

  const value = useMemo<PrefContextValue>(() => ({ store, set }), [store, set])
  return <PrefContext.Provider value={value}>{children}</PrefContext.Provider>
}

/**
 * Read one preference, parsed with `parse` (fallback when missing /
 * unparseable). Writes are optimistic.
 * @param key - the preference key.
 * @param fallback - the value when the store has none usable.
 * @param parse - optional parser narrowing the raw value.
 * @returns [value, update] — update takes a new value or updater fn.
 */
export function usePref<T>(
  key: string,
  fallback: T,
  parse?: (raw: unknown) => T | undefined,
): [T, (next: T | ((prev: T) => T)) => void] {
  const ctx = useContext(PrefContext)
  if (ctx === undefined) throw new Error('usePref must be used inside PrefProvider')
  const raw = ctx.store[key]
  const value = useMemo(() => {
    if (raw === undefined) return fallback
    if (parse === undefined) return raw as T
    return parse(raw) ?? fallback
  }, [raw, fallback, parse])
  const setRef = useRef(ctx.set)
  setRef.current = ctx.set
  const update = useCallback(
    (next: T | ((prev: T) => T)) => {
      const fn = next as (prev: T) => T
      const updater = (prev: PrefValue | undefined): PrefValue => {
        const resolved: T =
          typeof next === 'function'
            ? fn(prev === undefined ? fallback : (parse?.(prev) ?? fallback))
            : next
        return resolved as unknown as PrefValue
      }
      setRef.current(key, updater)
    },
    [key, parse, fallback],
  )
  return [value, update]
}
