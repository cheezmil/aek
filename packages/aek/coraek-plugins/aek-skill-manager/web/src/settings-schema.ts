/**
 * The Skill Manager's declarative settings schema + the value coercion the
 * host settings surface shares.
 *
 * Extracted from the host console (apps/aek-web/src/settings-schema.ts,
 * m04192③: the plugin's settings fields live in the plugin package, never
 * in the host): only the skills-group fields, the option labelKey table and
 * the `coerce` validator move here with the views that consume them.
 *
 * @module @cheezmil/aek-skill-manager/web/src/settings-schema
 */
import type { PrefValue } from './preferences.tsx'

/** The four control shapes the settings surface knows how to render. */
type SettingKind = 'toggle' | 'range' | 'text' | 'select'

/** One select option. */
interface SettingOption {
  /** Stored value. */
  value: string
  /** i18n key of its label. */
  labelKey: string
}

/** One declarative setting. */
interface SettingField {
  /** Host preference key (`aek-home.*`). */
  key: string
  /** Which control to render. */
  kind: SettingKind
  /** Group id, used only for headings + in-page search. */
  group: 'skills'
  /** i18n key of the visible label. */
  labelKey: string
  /** i18n key of the hint under the control. */
  hintKey?: string
  /** Value used until the host answers, and on reset. */
  default: PrefValue
  /** Select options. */
  options?: readonly SettingOption[]
}
