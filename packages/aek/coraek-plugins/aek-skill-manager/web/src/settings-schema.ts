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
export type SettingKind = 'toggle' | 'range' | 'text' | 'select'

/** One select option. */
export interface SettingOption {
  /** Stored value. */
  value: string
  /** i18n key of its label. */
  labelKey: string
}

/** One declarative setting. */
export interface SettingField {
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

/**
 * The Skill Manager fields: the skill-hub home override (blank = the
 * auto-detect chain: SKILL_HOME env → already-in-home → default dir) and
 * the distribution mode (auto / symlink / copy — the host service honors
 * the stored mode; the aeksm CLI ignores it).
 */
export const SKILLS_SETTINGS_SCHEMA: readonly SettingField[] = [
  {
    key: 'aek-home.aeksm.home', kind: 'text', group: 'skills',
    labelKey: 'settings.skillHubHome', hintKey: 'settings.skillHubHomeHint',
    default: '',
  },
  {
    key: 'aek-home.aeksm.distributeMode', kind: 'select', group: 'skills',
    labelKey: 'settings.skillsDistributeMode', hintKey: 'settings.skillsDistributeModeHint',
    default: 'auto',
    options: [
      { value: 'auto', labelKey: 'settings.skillsDistributeMode.auto' },
      { value: 'symlink', labelKey: 'settings.skillsDistributeMode.symlink' },
      { value: 'copy', labelKey: 'settings.skillsDistributeMode.copy' },
    ],
  },
  {
    key: 'aek-home.aeksm.takeOverForeign', kind: 'toggle', group: 'skills',
    labelKey: 'settings.skillsTakeOverForeign', hintKey: 'settings.skillsTakeOverForeignHint',
    default: true,
  },
  // m02891③: the exclusive-distribute switch (default ON) — a user-scope
  //  distribution to explicit target agents auto-undistributes the same
  //  skills from the other agents that already hold them.
  {
    key: 'aek-home.aeksm.exclusiveDistribute', kind: 'toggle', group: 'skills',
    labelKey: 'settings.skillsExclusiveDistribute', hintKey: 'settings.skillsExclusiveDistributeHint',
    default: true,
  },
]

/**
 * Clamp and round one raw value to a field's declared shape.
 * @param field - the field descriptor.
 * @param raw - untrusted value (from the host or an input).
 * @returns a valid value for the field.
 */
export function coerce(field: SettingField, raw: unknown): PrefValue {
  if (field.kind === 'toggle') return raw === true || raw === 'true' ? true : (raw === false || raw === 'false' ? false : field.default)
  if (field.kind === 'select') {
    const value = typeof raw === 'string' ? raw : field.default
    return field.options?.some(option => option.value === value) === true ? value : field.default
  }
  return typeof raw === 'string' ? raw : field.default
}
