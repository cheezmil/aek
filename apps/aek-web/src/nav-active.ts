/**
 * m03352: the tree's single-lit-row rule — when a family's published
 * tree-extras rows carry an ACTIVE row (the panel's local drill landed on
 * one of them, e.g. the Skill Manager's 各个agent drill), the family's HOME
 * entry must dim, so the tree shows ONE lit row, never home + extras.
 *
 * Pure over the `NavGroup` tree so the rule is spec-able without rendering
 * the c-tree-3 component.
 *
 * @module @cheezmil/aek-home/src/client/nav-active
 */
import type { NavGroup } from './NavTree.tsx'

/**
 * The families whose published extras rows carry at least one ACTIVE row.
 * @param groups - the five root groups (their subgroups' `extras`).
 * @returns a set of family ids whose home entry is dimmed while lit.
 */
export function familiesWithActiveExtras(groups: readonly NavGroup[]): ReadonlySet<string> {
  const out = new Set<string>()
  for (const group of groups) {
    for (const subgroup of group.subgroups) {
      for (const extra of subgroup.extras ?? []) {
        if (extra.rows.some(row => row.active === true)) out.add(subgroup.familyId)
      }
    }
  }
  return out
}
