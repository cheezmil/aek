/**
 * m05137 iron rule — the primary-rail ENTRY labels are pinned to the exact
 * two-character / two-word literals: a family's HOME row is ALWAYS 「首页」
 * (zh) / "Home" (en) and its SETTINGS row ALWAYS 「设置」/ "Settings" — never a
 * family-name duplicate. No entry may repeat its owning group's name.
 *
 * This is the CI-test half of the rule; the pre-compile textual half (a drift
 * blocks the build) is the `navLabels` gate in scripts/aek/verify-build-rules.mjs.
 *
 * @module aek-web/tests/nav-labels.spec
 */
import { describe, expect, it } from 'vitest'
import { i18nText } from '../src/i18n.tsx'
import { NAV_TOP, subEntriesOf } from '../src/nav-model.ts'
import {
  NAV_HOME,
  NAV_HOME_KEY,
  NAV_SETTINGS,
  NAV_SETTINGS_KEY,
  entryLabelKey,
  isSettingsEntry,
} from '../src/nav-labels.ts'

const ZH = 'zh-CN'
const EN = 'en-US'
/** The four fixed iron-rule labels: two CJK characters (zh) / two words (en). */
const IRON_RULE_LABELS = [NAV_HOME[ZH], NAV_HOME[EN], NAV_SETTINGS[ZH], NAV_SETTINGS[EN]]

describe('nav-labels: the m05137 iron rule', () => {
  it('pins the home label to exactly 首页 / Home', () => {
    expect(NAV_HOME_KEY).toBe('nav.home')
    expect(NAV_HOME[ZH]).toBe('首页')
    expect(NAV_HOME[EN]).toBe('Home')
    // "只写两个字" — exactly two CJK characters, no family-name suffix.
    expect(NAV_HOME[ZH].length).toBe(2)
  })

  it('pins the settings label to exactly 设置 / Settings', () => {
    expect(NAV_SETTINGS_KEY).toBe('nav.settings')
    expect(NAV_SETTINGS[ZH]).toBe('设置')
    expect(NAV_SETTINGS[EN]).toBe('Settings')
    expect(NAV_SETTINGS[ZH].length).toBe(2)
  })

  it('the fixed labels are distinct from one another', () => {
    expect(new Set(IRON_RULE_LABELS).size).toBe(IRON_RULE_LABELS.length)
  })

  it('isSettingsEntry recognises *Settings pages and nothing else', () => {
    for (const id of ['websearchSettings', 'skillsSettings', 'artSettings', 'iconsSettings', 'promptsSettings']) {
      expect(isSettingsEntry(id), `${id} must be a settings entry`).toBe(true)
    }
    // the 基础设置 SECTION routes deliberately do NOT end in `Settings`, so they
    // keep their own distinct labels and stay unaffected.
    for (const id of ['settingsGeneral', 'settingsAccess', 'settingsPermissions', 'skillsLibrary', 'skillsBackup', 'websearch']) {
      expect(isSettingsEntry(id), `${id} must NOT be a settings entry`).toBe(false)
    }
  })

  it('entryLabelKey: home → nav.home, settings → nav.settings, else its own labelKey', () => {
    expect(entryLabelKey('websearch', true, 'panel.websearch')).toBe(NAV_HOME_KEY)
    expect(entryLabelKey('websearchSettings', false, 'panel.websearchSettings')).toBe(NAV_SETTINGS_KEY)
    expect(entryLabelKey('skillsLibrary', false, 'panel.skillsLibrary')).toBe('panel.skillsLibrary')
    // a home flag wins over the settings suffix (a home row is never a settings page).
    expect(entryLabelKey('websearchSettings', true, 'panel.websearchSettings')).toBe(NAV_HOME_KEY)
  })

  it('no family name collides with a fixed entry label (no entry repeats its group)', () => {
    for (const family of NAV_TOP) {
      for (const locale of [ZH, EN]) {
        const group = i18nText(family.labelKey, locale)
        for (const fixed of IRON_RULE_LABELS) {
          expect(group, `family "${family.id}" (${locale}) = "${group}" must not equal the fixed "${fixed}"`).not.toBe(fixed)
        }
      }
    }
  })

  it('every static plugins family owns a *Settings route (the fixed 设置 row)', () => {
    const plugins = NAV_TOP.filter(family => family.group === 'plugins')
    expect(plugins.length).toBeGreaterThan(0)
    for (const family of plugins) {
      const hasSettings = subEntriesOf(family.id).some(route => isSettingsEntry(route.id))
      expect(hasSettings, `plugins family "${family.id}" must own a *Settings route`).toBe(true)
    }
  })

  it('no L2 entry repeats its owning family name (m05137 检查①, both locales)', () => {
    // Mirrors Sidebar's label resolution: home → nav.home, *Settings →
    // nav.settings, every other row → its own labelKey. The fixed-label rows
    // cannot collide by construction; this pins the remaining rows' own
    // labels against their family title, in BOTH locales.
    for (const family of NAV_TOP) {
      for (const locale of [ZH, EN]) {
        const group = i18nText(family.labelKey, locale)
        for (const sub of subEntriesOf(family.id)) {
          const row = entryLabelKey(sub.id, false, sub.labelKey)
          expect(i18nText(row, locale), `${family.id}/${sub.id} (${locale}) must not repeat its family name "${group}"`).not.toBe(group)
        }
      }
    }
  })
})
