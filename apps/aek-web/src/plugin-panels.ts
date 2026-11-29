/**
 * BQ20-4 (console seam): generic support for plugin-declared console panels.
 *
 * A plugin declares its management-console entries in its own manifest
 * (`aek.panels` in package.json); the host (the aek-websearch console API)
 * aggregates every plugin's declarations into `ConsoleFacts.panels`. This
 * module turns those declarations into console UI data — primary-sidebar
 * rows, family-rail sub-routes, and the full-bleed iframe target — with
 * ZERO per-plugin literals in the console source. Adding a new first-class
 * sidebar row is a manifest-only change on the owning plugin.
 *
 * @module @cheezmil/aek-web/src/plugin-panels
 */
import { ICONS } from './Icons.tsx'
import type { IconName } from './Icons.tsx'
import type { Locale } from './i18n.tsx'
import { NAV_IDS } from './nav-model.ts'
import type { ConsolePanel } from './useConsoleFacts.ts'

/**
 * Validate and de-duplicate the host-declared panels. Drops entries whose id
 * collides with a static NAV id (the static row wins), repeats, or whose url
 * is malformed. Defensive by design: a bad declaration must never break the
 * console.
 * @param panels the raw `ConsoleFacts.panels` array (absent on older hosts).
 * @returns the safe, de-duplicated declarations.
 */
export function declaredPanelsOf(panels: readonly ConsolePanel[] | undefined): readonly ConsolePanel[] {
  if (panels === undefined) return []
  const seen = new Set<string>()
  const out: ConsolePanel[] = []
  for (const candidate of panels) {
    const id = typeof candidate.id === 'string' ? candidate.id : ''
    if (id === '') continue
    if (NAV_IDS.includes(id)) continue
    if (typeof candidate.url !== 'string' || !candidate.url.startsWith('/')) continue
    if (seen.has(id)) continue
    seen.add(id)
    out.push(candidate)
  }
  return out
}

/** The top-level declared rows — the ones that become primary-sidebar entries. */
export function declaredTopPanels(panels: readonly ConsolePanel[]): readonly ConsolePanel[] {
  return panels.filter(panel => panel.subOf === undefined)
}

/** The declared sub-rows nested under `id` (family-rail routes). */
export function declaredSubEntriesOf(id: string, panels: readonly ConsolePanel[]): readonly ConsolePanel[] {
  return panels.filter(panel => panel.subOf === id)
}

/**
 * The owning family of a declared panel id, mirroring the static
 * `panelFamilyOf` semantics: a declared sub-route answers with its `subOf`
 * parent; a declared ROOT that owns at least one declared sub-route is its
 * OWN family (the static nav model knows nothing about it); a declared leaf
 * with no sub-routes has no family.
 * @param id - the panel id. @param panels - the validated declarations.
 * @returns the family id, or undefined when the id has no declared family.
 */
export function declaredFamilyOf(id: string, panels: readonly ConsolePanel[]): string | undefined {
  const panel = panels.find(candidate => candidate.id === id)
  if (panel === undefined) return undefined
  if (panel.subOf !== undefined) return panel.subOf
  return panels.some(item => item.subOf === id) ? id : undefined
}

/**
 * The row label in the live locale. Declared panels carry both locale labels
 * as data (`titleZh` / `titleEn`) instead of an i18n key, so no per-plugin
 * i18n.tsx edit is ever needed. Falls back to the raw id if the label is
 * empty.
 */
export function panelLabelOf(panel: ConsolePanel, locale: Locale): string {
  const label = locale === 'zh-CN' ? panel.titleZh : panel.titleEn
  return label !== '' ? label : panel.id
}

/**
 * The row icon. The manifest names a console glyph; an unknown name falls
 * back to the generic `puzzle` icon so a bad declaration degrades, never
 * breaks the rail.
 */
export function panelIconOf(panel: ConsolePanel): IconName {
  return Object.prototype.hasOwnProperty.call(ICONS, panel.icon)
    ? (panel.icon as IconName)
    : 'puzzle'
}

/**
 * BQ21-4: whether the host should broadcast its live theme into this
 * panel's iframe. Only an explicit `follow` triggers the broadcast; `custom`
 * (and an absent value on an older host) leaves the panel's look alone. This
 * is the single decision point the host UI uses when rendering the iframe.
 */
export function panelFollowsHostStyle(panel: ConsolePanel): boolean {
  return panel.uiStyle === 'follow'
}
