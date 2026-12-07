/**
 * Library filter pill row (the xingkongliang IA's tag/source pill line,
 * rewritten in our own domain tier): the hub's category vocabulary as
 * count pills, the per-source-type pills, and the row filter they drive.
 *
 * Categories are the engine's OPERABLE axis (ADR-0015) — the pill row reads
 * `GET /api/aek/skills/categories` (the registry's authority) and the write
 * face is `POST /api/aek/skills/categories`. Source pills are derived, not
 * stored: a skill's `source.type` (absent = local), grouped client-side.
 *
 * 2026-12-07 user ruling: the synthetic "untagged" bucket is dropped — a
 * category-less skill has no category pill of its own; it is simply not
 * filterable by category (it still lists normally when no category is
 * active). There is no untagged key anywhere in this module anymore.
 */
import type { CategoryCount, SkillRow } from '../../useSkills.ts'

/** One filter pill (a category vocabulary entry). */
export interface CategoryPill {
  key: string
  label: string
  count: number
}

/** One source-type pill (derived from `SkillRow.source.type`). */
export interface SourcePill {
  type: string
  count: number
}

/**
 * The category pill row, in display order: the engine's vocabulary by
 * count (ties: alphabetical). An empty vocabulary yields `[]` — the row
 * hides itself.
 */
export function buildCategoryPills(counts: readonly CategoryCount[]): CategoryPill[] {
  const pills: CategoryPill[] = counts.map(entry => ({
    key: entry.category,
    label: entry.category,
    count: entry.count,
  }))
  return pills.sort((a, b) => (a.count === b.count ? a.label.localeCompare(b.label) : b.count - a.count))
}

/**
 * The source-type pills, by count (ties: alphabetical). A skill without a
 * `source` (or without its `type`) buckets as `local`.
 */
export function buildSourcePills(skills: readonly SkillRow[]): SourcePill[] {
  const byType = new Map<string, number>()
  for (const skill of skills) {
    const type = skill.source?.type ?? 'local'
    byType.set(type, (byType.get(type) ?? 0) + 1)
  }
  return [...byType.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => (a.count === b.count ? a.type.localeCompare(b.type) : b.count - a.count))
}

/**
 * Apply the selected category pills to the row: a skill passes when its
 * categories intersect the active set. Category-less skills pass only when
 * no category is active (the row is off, not an empty selection); once any
 * real category is active they are excluded.
 */
export function filterByPills<T extends SkillRow>(skills: readonly T[], active: ReadonlySet<string>): T[] {
  if (active.size === 0) return [...skills]
  const wanted = [...active]
  return skills.filter(skill => skill.categories.some(category => wanted.includes(category)))
}
