/**
 * The skill-manager SPA settings page (`/ui/skills/#/settings`).
 *
 * The two skills fields (the hub root + the distribution mode) live on the
 * HOST's `SKILLS_SETTINGS_SCHEMA` (moved into this package, m04192) and are
 * read through the host preferences store (`/api/aek/preferences`) via
 * `useDraftSettings` — never localStorage (C11). The draft/commit layer and
 * the per-row undo/save affordances are the host's, verbatim
 * (views/SkillsSettingsView.tsx).
 *
 * @module @cheezmil/aek-skill-manager/web/src/pages/settings
 */
import type { ReactNode } from 'react'
import { SkillsSettingsView } from '../views/SkillsSettingsView.tsx'

/**
 * The settings face. `refreshSignal` is 0: the SPA has no sidebar refresh
 * button (the web-search SPA's precedent) — the settings page reloads its
 * draft values on mount and after every commit.
 * @returns the page.
 */
export function SkillsSettingsPage(): ReactNode {
  return <SkillsSettingsView refreshSignal={0} />
}
