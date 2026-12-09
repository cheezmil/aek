/**
 * The SPA's panel-id surface (m04192③).
 *
 * The host's `nav-model` no longer lists the skills family statically —
 * manifest-declared panels join the console tree dynamically. The SPA only
 * needs the PANEL-IDENTITY part: the union of panel ids the host may write
 * into the shared `aek-home.panel` preference (static rail ids + the
 * plugin-family ids this SPA knows about), so the `panel` preference
 * validator accepts whatever the host persisted.
 *
 * @module @cheezmil/aek-skill-manager/web/src/nav-model
 */

/** The panel ids the shared `panel` preference may hold. */
export type PanelId =
  | 'runtime'
  | 'plugins'
  | 'prompts'
  | 'promptsSettings'
  | 'art'
  | 'artSettings'
  | 'skills'
  | 'skillsSettings'
  | 'icons'
  | 'iconsSettings'

/** Every panel id, for the preference validator's allowed set. */
export const NAV_IDS: readonly PanelId[] = [
  'runtime',
  'plugins',
  'prompts',
  'promptsSettings',
  'art',
  'artSettings',
  'skills',
  'skillsSettings',
  'icons',
  'iconsSettings',
]
