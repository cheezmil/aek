/**
 * BQ10: SPA-local i18n for the moved art-gallery panel. The host aek-web
 * `i18n.tsx` drops all `art.*` keys (the panel is the only consumer and it
 * now lives here).
 *
 * i18n hot-update round (m02764): no copy ships in the bundle. The complete
 * catalog (`art.*` + panel keys) is fetched AT RUNTIME from the host's i18n
 * resource route (`/ui/ui-gallery/i18n/<locale>.json`, registered by
 * `registerI18nResources` in the host face); the host serves the slot's hot
 * copy (`<aekHome>/i18n/ui-gallery/<locale>.json`) first, falling back to the
 * package's SHIPPED seed (`i18n/<locale>.json`, the files the i18n build
 * gate audits). Editing either source is picked up on the next fetch — a
 * light poll keeps an already-open tab live without any recompile.
 *
 * The fetched catalogs are also stored into the runtime `ART_I18N` store
 * (art-i18n.ts) so the module-level `artT` consumers (gallery/spec.ts)
 * resolve live text. `I18nProvider` gates its children until the first
 * catalogs land (or a short fallback timeout), so mount-time consumers see
 * real text, not raw keys.
 *
 * The active locale is read from the host's `aek-home.locale` pref via the
 * same-origin preferences shim (as before); a mid-session host switch is
 * followed live via the `aek-host-locale` broadcast. Public API:
 * `I18nProvider` + `useI18n()` → `{ locale, setLocale, t, tf, catalogVersion }`.
 *
 * @module @cheezmil/aek-ui-gallery/src/web/i18n
 */
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { setArtI18nCatalog, type ArtLocale, type ArtDict } from './art-i18n.ts'
import { oneOf, PREF_KEYS, usePref } from './preferences.tsx'

export const LOCALES = ['zh-CN', 'en-US'] as const
export type Locale = ArtLocale

/** A parsed locale catalog (key → translated string). */
type Dict = Record<string, string | undefined>

/**
 * CJK↔Latin boundary spacing. One space at each CJK↔(letter/digit) boundary,
 * both directions; CJK punctuation is NOT in the class; pure-EN / pure-CJK
 * strings pass through. Copied verbatim from the host i18n so typography
 * matches the console.
 * @param text - translated (or interpolated) text.
 * @returns the text with CJK↔Latin boundaries spaced.
 */
export function spaceMixed(text: string): string {
  const CJK = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff'
  return text
    .replace(new RegExp(`([${CJK}])([A-Za-z0-9])`, 'g'), '$1 $2')
    .replace(new RegExp(`([A-Za-z0-9])([${CJK}])`, 'g'), '$1 $2')
}

/** How often an already-open tab re-fetches the catalogs for a live hot-swap. */
const POLL_MS = 5000

/** Release the ready gate even if the first fetch fails (raw keys render). */
const READY_TIMEOUT_MS = 3000

/**
 * Resolve one locale catalog's URL relative to the SPA document's directory.
 * The SPA document is always served at `/ui/ui-gallery/` (trailing slash), so
 * `./i18n/<locale>.json` lands on the host's i18n resource route.
 */
function catalogUrl(locale: Locale): string {
  return new URL(`./i18n/${locale}.json`, document.baseURI).href
}

/**
 * Parse one locale's catalog text into a dictionary.
 * @returns the dictionary, or `{}` when the text is not a JSON object.
 */
function parseDict(text: string): Dict {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const dict: Dict = {}
    for (const [k, v] of Object.entries(parsed)) dict[k] = typeof v === 'string' ? v : undefined
    return dict
  } catch {
    return {}
  }
}

/** Fetch one locale's catalog as raw text (verbatim-JSON body from the host route). */
async function fetchRaw(locale: Locale): Promise<string | undefined> {
  try {
    const res = await fetch(catalogUrl(locale), { cache: 'no-store' })
    if (!res.ok) return undefined
    return await res.text()
  } catch {
    return undefined
  }
}

/** Values available through {@link useI18n}. */
export interface I18nValue {
  /** The active locale. */
  readonly locale: Locale
  /** Switch the display language (SPA-local override of the host pref). */
  setLocale: (locale: Locale) => void
  /** Resolve one key (spaceMixed applied). */
  t: (key: string) => string
  /** Resolve one key, substituting `{name}` placeholders. */
  tf: (key: string, values?: Readonly<Record<string, string | number>>) => string
  /**
   * Bumps every time a fetched catalog is applied (0 = nothing fetched yet).
   * Gallery data that resolves i18n keys OUTSIDE the per-render `t()` path
   * (spec.ts module-level consumers) must re-resolve when this changes.
   */
  readonly catalogVersion: number
}

const I18nContext = createContext<I18nValue | undefined>(undefined)

/**
 * Provide bilingual copy fetched at runtime. The locale lives in the host
 * preferences store (shared with the console; the SPA never keeps its own
 * record); the message catalogs are fetched and re-polled so an edited copy
 * is picked up without a rebuild.
 * @param props - children tree.
 */
export function I18nProvider({ children }: { children: ReactNode }): ReactNode {
  // The mount-time snapshot of the host pref — the SPA's locale source of
  // record until the host pushes a live switch (below).
  const [prefLocale, setStored] = usePref<Locale>(PREF_KEYS.locale, 'zh-CN', oneOf(LOCALES))
  // Host → SPA locale broadcast (apps/aek-web/src/locale-bridge.ts): a
  // mid-session host language switch posts `aek-host-locale` into every
  // registered console iframe; the pushed value overrides the mount
  // snapshot so the panel follows the console language live.
  const [hostLocale, setHostLocale] = useState<Locale | null>(null)
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: unknown; locale?: unknown } | null
      if (data === null || typeof data !== 'object') return
      if (data.type !== 'aek-host-locale') return
      if (data.locale === 'zh-CN' || data.locale === 'en-US') setHostLocale(data.locale)
    }
    window.addEventListener('message', onMessage)
    return () => { window.removeEventListener('message', onMessage) }
  }, [])
  const locale = hostLocale ?? prefLocale

  // Runtime catalogs. `rawRef` keeps the last fetched text so the poll can
  // skip the state update (and any re-render) when nothing changed on disk.
  // `version` bumps per applied catalog (I18nValue.catalogVersion).
  const [catalog, setCatalog] = useState<{ dicts: Partial<Record<Locale, Dict>>; version: number }>(
    { dicts: {}, version: 0 },
  )
  const rawRef = useRef<Partial<Record<Locale, string>>>({})

  const apply = (l: Locale, text: string): void => {
    rawRef.current[l] = text
    const dict = parseDict(text)
    setArtI18nCatalog(l, dict as ArtDict)
    setCatalog(prev => ({ dicts: { ...prev.dicts, [l]: dict }, version: prev.version + 1 }))
  }

  const load = async (): Promise<void> => {
    for (const l of LOCALES) {
      const text = await fetchRaw(l)
      if (text !== undefined && text !== rawRef.current[l]) apply(l, text)
    }
  }

  // Fetch both catalogs on mount; re-run when the active locale flips.
  useEffect(() => {
    void load()
  }, [locale])

  // Live hot-swap: re-fetch on a light poll; apply only when a catalog's
  // text changed on disk.
  useEffect(() => {
    const timer = setInterval(async () => {
      for (const l of LOCALES) {
        const text = await fetchRaw(l)
        if (text === undefined) continue
        if (rawRef.current[l] === text) continue
        apply(l, text)
      }
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [])

  // Ready gate: module-level consumers (spec.ts `artT`, the panel's
  // mount-time `galleryItems()` initializers) read the runtime catalog, so
  // children only mount once at least the canonical zh-CN catalog landed —
  // or after a short fallback timeout when the fetch failed entirely (raw
  // keys render, the panel still works).
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (catalog.dicts['zh-CN'] !== undefined) {
      setReady(true)
      return
    }
    const timer = setTimeout(() => setReady(true), READY_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [catalog])

  const value = useMemo<I18nValue>(() => {
    const active: Dict = catalog.dicts[locale] ?? {}
    const fallback: Dict = locale === 'zh-CN' ? active : (catalog.dicts['zh-CN'] ?? {})
    const t = (key: string): string => spaceMixed(active[key] ?? fallback[key] ?? key)
    const tf = (key: string, values?: Readonly<Record<string, string | number>>): string =>
      t(key).replace(/{([a-zA-Z0-9_]+)}/g, (m, name) =>
        values !== undefined && values[name] !== undefined ? String(values[name]) : m,
      )
    return { locale, setLocale: setStored, t, tf, catalogVersion: catalog.version }
  }, [locale, catalog, setStored])

  if (!ready) return null

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/**
 * Read the active locale and translators.
 * @returns the i18n value.
 * @throws when used outside {@link I18nProvider}.
 */
export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === undefined) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
