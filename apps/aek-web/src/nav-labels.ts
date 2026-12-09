/**
 * The iron-rule label contract of the primary rail's ENTRY rows (2026-12-09
 * m05137 user ruling): an entry must NEVER repeat its owning GROUP's name.
 * Concretely:
 *
 *   - a family group's HOME entry is ALWAYS labelled exactly 「首页」(zh) /
 *     "Home" (en) — two characters, never the family's own title.
 *   - a family's SETTINGS entry (any `*Settings` panel) is ALWAYS labelled
 *     exactly 「设置」(zh) / "Settings" (en).
 *
 * Because "首页" / "设置" can never equal a family title (「Web Search」,
 * 「翻译」, …), the "no entry repeats its group name" rule is satisfied by
 * construction for these two row kinds. The other L2 rows keep their own
 * distinct labels.
 *
 * This module is PURE (no React, no i18n import) so BOTH the rail (Sidebar)
 * and the two enforcement surfaces read from it:
 *   - the `navLabels` build gate in scripts/aek/verify-build-rules.mjs
 *     (a pre-compile textual check → the build fails on a regression), and
 *   - apps/aek-web/src/nav-labels.spec.ts (a vitest assertion → the CI test
 *     suite fails on a regression).
 *
 * @module @cheezmil/aek-web/src/nav-labels
 */
import type { Locale } from './i18n.tsx'

/** The i18n key of the fixed home-entry label. */
export const NAV_HOME_KEY = 'nav.home'
/** The i18n key of the fixed settings-entry label. */
export const NAV_SETTINGS_KEY = 'nav.settings'

/** The iron-rule literal values (two characters each, per locale). */
export const NAV_HOME: Record<Locale, string> = { 'zh-CN': '首页', 'en-US': 'Home' }
export const NAV_SETTINGS: Record<Locale, string> = { 'zh-CN': '设置', 'en-US': 'Settings' }

/**
 * A family's SETTINGS page — any panel id ending in `Settings`. The 基础设置
 * SECTION routes (`settingsGeneral`, `settingsAccess`, …) deliberately do NOT
 * end in `Settings`, so they keep their own distinct labels and are unaffected.
 * @param id - a panel id. @returns whether this row is a settings page.
 */
export function isSettingsEntry(id: string): boolean {
  return id.endsWith('Settings')
}

/**
 * Resolve the i18n KEY that names a static (i18n-keyed) L2 entry: the HOME
 * entry → {@link NAV_HOME_KEY}, a settings page → {@link NAV_SETTINGS_KEY},
 * every other row → its own `labelKey`.
 * @param id - the panel id. @param isHome - the home flag. @param fallbackKey - the row's own labelKey.
 * @returns the i18n key to render.
 */
export function entryLabelKey(id: string, isHome: boolean, fallbackKey: string): string {
  if (isHome) return NAV_HOME_KEY
  if (isSettingsEntry(id)) return NAV_SETTINGS_KEY
  return fallbackKey
}
