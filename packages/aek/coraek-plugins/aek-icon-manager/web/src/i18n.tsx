/**
 * Bilingual copy for the icon-manager SPA.
 *
 * The dictionaries are a fragment of the host console dictionary (the
 * icons.* / panel.icons* families the panel + settings page resolve). The
 * CJK/Latin spacing rule (`spaceMixed`) mirrors the host's single source —
 * keep both in lockstep when a key changes on either side.
 *
 * The locale itself is NEVER stored in localStorage (C11): it is read from
 * the host preferences store (`aek-home.locale`) through PrefProvider, so
 * the panel always speaks the console's language.
 *
 * @module @cheezmil/aek-icon-manager/web/src/i18n
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePref, oneOf } from './preferences.tsx'

/** The two locales the console supports. */
export type Locale = 'zh-CN' | 'en-US'

/** Every locale, for the settings control. */
const LOCALES = ['zh-CN', 'en-US'] as const

/** Simplified Chinese copy. Also the fallback for missing keys. */
const ZH: Record<string, string | undefined> = {
  'panel.icons': '图标管理',
  'panel.iconsSettings': '图标设置',
  'icons.catalog': '图标大全',
  'icons.search': '搜索图标（英文名或中文别名，跨全部图标库）…',
  'icons.framework': 'AEK目前使用的图标',
  'icons.iconsUnit': '个图标',
  'icons.loading': '加载中…',
  'icons.noSets': '开源图标数据未生成：仓库根目录运行 node scripts/aek/gen-icon-sets.mjs --download（数据源 = GitHub 仓库，gh CLI 抓取）。',
  'icons.colsLabel': '每行列数',
  'icons.selectAll': '全选',
  'icons.copySelected': '复制选中',
  'icons.copied': '已复制',
  'icons.empty': '没有匹配的图标',
  'icons.usageHeader': 'AEK 前端图标（注册表 apps/aek-web/src/Icons.tsx，Lucide 线条风 24×24 viewBox；引入 import { Icon } from \'./Icons\'；用法 <Icon name="…" size={18} />）：',
  'icons.usageLine': '- {name} → <Icon name="{name}" size={18} />',
  'icons.noSettings': '暂无可配置项',
}

/** English (US) copy. */
const EN: Record<string, string | undefined> = {
  'panel.icons': 'Icon Manager',
  'panel.iconsSettings': 'Icon Settings',
  'icons.catalog': 'Icon compendium',
  'icons.search': 'Search icons (English name or Chinese alias, across all sets)…',
  'icons.framework': 'AEK icons in use',
  'icons.iconsUnit': 'icons',
  'icons.loading': 'Loading…',
  'icons.noSets': 'No open-source icon data yet: run node scripts/aek/gen-icon-sets.mjs --download from the repo root (GitHub repos fetched via the gh CLI).',
  'icons.colsLabel': 'Columns',
  'icons.selectAll': 'Select all',
  'icons.copySelected': 'Copy selected',
  'icons.copied': 'Copied',
  'icons.empty': 'No matching icons',
  'icons.usageHeader': 'AEK frontend icons (registry apps/aek-web/src/Icons.tsx, Lucide stroke style, 24×24 viewBox; import { Icon } from \'./Icons\'; usage <Icon name="…" size={18} />):',
  'icons.usageLine': '- {name} → <Icon name="{name}" size={18} />',
  'icons.noSettings': 'Nothing to configure yet',
}

/** The full dictionary per locale. */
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
  const [prefLocale] = usePref<Locale>(LOCALE_KEY, 'zh-CN', oneOf(LOCALES))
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
