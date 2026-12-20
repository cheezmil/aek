/**
 * Bilingual copy for the aek-quick-prompt SPA — driven by the package's
 * SHIPPED i18n resources (`i18n/zh-CN.json` / `i18n/en-US.json`), the same
 * files the i18n build gate checks: one source of truth, no inline
 * duplicates.
 *
 * The locale itself is NEVER stored locally: it is read from the host
 * preferences store (`aek-home.locale`) through the slim preferences
 * bridge, so the panel always speaks the console's language; a mid-session
 * host switch is followed live via the `aek-host-locale` broadcast
 * (apps/aek-web/src/locale-bridge.ts, the gate: localeSync).
 *
 * @module @cheezmil/aek-quick-prompt/web/src/i18n
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePref, oneOf } from './preferences'
import zhCN from '../../i18n/zh-CN.json'
import enUS from '../../i18n/en-US.json'

/** The two locales the console supports. */
export type Locale = 'zh-CN' | 'en-US'

/** Every locale, for the settings control. */
const LOCALES = ['zh-CN', 'en-US'] as const

/** The shipped dictionaries (the i18n gate resources = the UI's copy). */
const ZH = zhCN as Record<string, string>
const EN = enUS as Record<string, string>

/** The full dictionary per locale; ZH is the fallback for missing keys. */
const DICTS: Record<Locale, Record<string, string | undefined>> = {
  'zh-CN': ZH,
  'en-US': EN,
}

/**
 * Add a thin space between CJK and Latin runs at word boundaries, matching
 * the host console (apps/aek-web/src/i18n.tsx `spaceMixed`).
 */
export function spaceMixed(text: string): string {
  const CJK = '\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff'
  return text
    .replace(new RegExp('([' + CJK + '])([A-Za-z0-9])', 'g'), '$1 $2')
    .replace(new RegExp('([A-Za-z0-9])([' + CJK + '])', 'g'), '$1 $2')
}

/** The locale key in the host preferences store. */
const LOCALE_KEY = 'aek-home.locale'

/** The host → SPA locale broadcast (apps/aek-web/src/locale-bridge.ts). */
const HOST_LOCALE_MSG = 'aek-host-locale'

/** Values available through {@link useI18n}. */
export interface I18nValue {
  /** The active locale. */
  readonly locale: Locale
  /** Resolve one key (spaceMixed applied). */
  t: (key: string) => string
  /** Resolve one key, substituting `{name}` placeholders. */
  tf: (key: string, values?: Readonly<Record<string, string | number>>) => string
}

const I18nContext = createContext<I18nValue | undefined>(undefined)

/**
 * Provide bilingual copy. The locale lives in the host preferences store
 * (shared with the console; the SPA never keeps its own copy).
 * @param props.children - the SPA tree.
 */
export function I18nProvider({ children }: { children: ReactNode }): ReactNode {
  // The mount-time snapshot of the host pref — the SPA's locale source of
  // record until the host pushes a live switch (below).
  const prefLocale = usePref<Locale>(LOCALE_KEY, 'zh-CN', oneOf(LOCALES))
  // Host → SPA locale broadcast: a mid-session host language switch posts
  // `aek-host-locale` into every registered console iframe; the pushed
  // value overrides the mount snapshot so the panel follows live.
  const [hostLocale, setHostLocale] = useState<Locale | null>(null)
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: unknown; locale?: unknown } | null
      if (data === null || typeof data !== 'object') return
      if (data.type !== HOST_LOCALE_MSG) return
      if (data.locale === 'zh-CN' || data.locale === 'en-US') setHostLocale(data.locale)
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
    }
  }, [])
  const locale = hostLocale ?? prefLocale
  const value = useMemo<I18nValue>(() => {
    const t = (key: string): string => spaceMixed(DICTS[locale][key] ?? ZH[key] ?? key)
    const tf = (key: string, values?: Readonly<Record<string, string | number>>): string =>
      t(key).replace(/{([a-zA-Z0-9_]+)}/g, (m, name) =>
        values !== undefined && values[name] !== undefined ? String(values[name]) : m,
      )
    return { locale, t, tf }
  }, [locale])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/**
 * Read the current i18n values.
 * @throws when used outside {@link I18nProvider}.
 */
export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === undefined) throw new Error('useI18n must be used inside I18nProvider')
  return value
}
