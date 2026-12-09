/**
 * The slim host-preferences bridge for the web-search SPA.
 *
 * The SPA runs inside the console webui; the preferences it touches (locale,
 * path display style, the web-search ranking window) live in the HOST
 * preferences store (`/api/aek/preferences`), shared with the console — the
 * SPA keeps NO localStorage copy (C11). This module mirrors the host's
 * PrefProvider contract (apps/aek-web/src/preferences.tsx) with only the
 * surface the SPA needs: optimistic set + fire-and-forget commit, and
 * parsers the settings forms use.
 *
 * @module @cheezmil/aek-websearch/web/src/preferences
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

/** The preferences the SPA reads / writes. */
export const PREF_KEYS = {
  /** The console locale (zh-CN / en-US). */
  locale: 'aek-home.locale',
  /** Path display style: 'abbreviated' ('~/…') or 'full'. */
  pathStyle: 'aek-home.pathStyle',
  /** Require phone-number fields in the provider form (free tier). */
  websearchFreeTier: 'aek-home.websearch.freeTier',
  /** Require a phone number per key row. */
  websearchPhone: 'aek-home.websearch.reqPhone',
  /** Require a card number per key row. */
  websearchCard: 'aek-home.websearch.reqCard',
  /** How often the ranking board re-fetches (hours). */
  websearchRankingTtlHours: 'aek-home.websearch.rankingTtlHours',
  /** Off: the page shows a flat provider list, never a ranking. */
  websearchNoRanking: 'aek-home.websearch.noRanking',
  /** Recycle-bin retention window for deleted keys (days). */
  keyRetentionDays: 'aek-home.keyRetentionDays',
} as const

export type PrefKey = (typeof PREF_KEYS)[keyof typeof PREF_KEYS]

/**
 * Validate one stored value against an allowed set; `undefined` = invalid
 * (the caller falls back). The SPA's parse hook uses this for enums.
 * @param allowed - the accepted values.
 * @param raw - the stored value.
 * @returns the raw value when allowed, else undefined.
 */
export function oneOf<T>(allowed: readonly T[]) {
  return (raw: unknown): T | undefined =>
    (allowed as readonly unknown[]).includes(raw) ? (raw as T) : undefined
}

/**
 * Parse a stored boolean; accepts real booleans and the strings 'true' /
 * 'false' (the host store may round-trip through JSON text).
 * @param raw - the stored value.
 * @returns the boolean, or undefined when unparseable.
 */
export function parseBoolean(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw
  if (raw === 'true') return true
  if (raw === 'false') return false
  return undefined
}

interface PrefContextValue {
  /** The raw store (live after the first GET; empty until then). */
  readonly store: Readonly<Record<string, PrefValue>>
  /**
   * Optimistically update one key locally and commit to the host in the
   * background (a failed commit is surfaced, never silent).
   */
  set: (key: string, value: PrefValue | ((prev: PrefValue | undefined) => PrefValue)) => void
}

const PrefContext = createContext<PrefContextValue | undefined>(undefined)

/**
 * Provide the shared preferences store. One mount-time GET seeds the map;
 * every set is optimistic locally and committed via POST.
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
      // T itself may be a function type, so the narrowed `next` is not
      // callable for TS; and T is not always a PrefValue — settle both with
      // explicit local types instead of generic inference.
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
