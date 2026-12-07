/**
 * Library filter pill row (the xingkongliang IA's tag/source pill line,
 * rewritten in our own domain tier): the hub's category vocabulary as
 * count pills, and the row filter they drive.
 *
 * Categories are the engine's OPERABLE axis (ADR-0015) — the pill row reads
 * `GET /api/aek/skills/categories` (the registry's authority) and the write
 * face is `POST /api/aek/skills/categories`.
 *
 * 2026-12-07 user ruling: the synthetic "untagged" bucket is dropped — a
 * category-less skill has no category pill of its own; it is simply not
 * filterable by category (it still lists normally when no category is
 * active). There is no untagged key anywhere in this module anymore.
 *
 * 2026-12-08 user ruling (m05302 ①): the "来源" (source) pill group is GONE
 * — the row is a single group labeled 分类 (category): the real category
 * vocabulary plus two link-state pseudo-pills 已启用 (enabled = linked to at
 * least one agent/target) and 未启用 (disabled). `buildSourcePills` /
 * `SourcePill` were removed with the source group.
 */
import type { CategoryCount, SkillRow } from '../../useSkills.ts'

/** One filter pill (a category vocabulary entry). */
export interface CategoryPill {
  key: string
  label: string
  count: number
}

/** The link-state pseudo-category filter (one pill row: categories + 未启用/已启用). */
export type LinkFilterKey = 'all' | 'enabled' | 'disabled'

/** The link-state-filter fields (a view `RowState` minus its identity). */
export interface LinkableRow {
  distributedAgents: readonly string[]
  distribution: readonly unknown[]
}

/** A skill is "enabled" when it is wired to at least one agent or target. */
export function rowLinked(row: LinkableRow): boolean {
  return row.distributedAgents.length > 0 || row.distribution.length > 0
}

/** The enabled/disabled tallies for the two link-state pills. */
export function linkCounts(rows: readonly LinkableRow[]): { enabled: number; disabled: number } {
  let enabled = 0
  for (const row of rows) if (rowLinked(row)) enabled++
  return { enabled, disabled: rows.length - enabled }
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

/**
 * Apply the link-state filter: `enabled` keeps the linked rows, `disabled`
 * the rest; `all` passes the row through unchanged.
 */
export function filterByLink<T extends LinkableRow>(rows: readonly T[], link: LinkFilterKey): T[] {
  if (link === 'all') return [...rows]
  const want = link === 'enabled'
  return rows.filter(row => rowLinked(row) === want)
}
