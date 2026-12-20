// BQ10: the art.* i18n dict was extracted from aek-web (host i18n.tsx); the
// SPA owns its copy of the art-gallery copy, the host i18n drops these keys.
//
// i18n hot-update round (m02764): this file no longer ships a static dict —
// the complete catalog lives in the package-local `i18n/<locale>.json` seed
// (audited by the i18n build gate) and, when overridden, in the slot data
// root `<aekHome>/i18n/ui-gallery/<locale>.json` (editable without any
// rebuild). `i18n.tsx` fetches it at runtime from the host's i18n resource
// route (coraek `registerI18nResources`) and stores it in `ART_I18N` below,
// so `artT` (the module-level translator spec.ts uses to resolve gallery
// data) reads a live, hot-swappable catalog. No CJK copy ships in the
// frontend bundle.
export type ArtLocale = 'zh-CN' | 'en-US'
export type ArtDict = Record<string, string>

/**
 * Mutable runtime catalog — populated by `setArtI18nCatalog` (called by
 * i18n.tsx whenever a fetched catalog lands). Empty until the first fetch.
 */
export const ART_I18N: Record<ArtLocale, ArtDict> = { 'zh-CN': {}, 'en-US': {} }

/**
 * Store one fetched locale catalog into the runtime store.
 * @param locale - the locale the catalog belongs to.
 * @param dict - the parsed catalog (key → translated string).
 */
export function setArtI18nCatalog(locale: ArtLocale, dict: ArtDict): void {
  ART_I18N[locale] = { ...dict }
}

/**
 * Translate one art.* key against the runtime catalog: active locale first,
 * zh-CN as the canonical fallback, the raw key when neither carries it.
 * @param key - i18n key.
 * @param locale - the locale to resolve in (default zh-CN).
 */
export const artT = (key: string, locale: ArtLocale = 'zh-CN'): string =>
  ART_I18N[locale][key] ?? ART_I18N['zh-CN'][key] ?? key
