/**
 * The library filter pill row: the hub's category vocabulary as count pills,
 * the link-state pseudo-pills (已启用/未启用), and the row filters they drive.
 *
 * 2026-12-08 user ruling (m05302 ①): the "来源" (source) pill group is gone —
 * `buildSourcePills` / `SourcePill` were removed with it; the row is a single
 * 分类 group (category vocabulary + 未启用/已启用 link-state pills).
 *
 * @module aek-web/tests/skill-manager/categoryPills.spec
 */
import { describe, expect, it } from 'vitest'
import {
  buildCategoryPills,
  filterByLink,
  filterByPills,
  linkCounts,
  rowLinked,
  type LinkableRow,
} from '../../src/skill-manager/domain/categoryPills.ts'
import type { CategoryCount, SkillRow } from '../../src/useSkills.ts'

function skill(name: string, categories: string[] = [], source?: NonNullable<SkillRow['source']>): SkillRow {
  return {
    name,
    title: name,
    category: categories[0] ?? 'experimental',
    tags: [],
    categories,
    consumers: [],
    description: '',
    source: source ?? null,
    archived: false,
  }
}

describe('buildCategoryPills', () => {
  it('orders the registry vocabulary by count (ties alphabetical)', () => {
    const counts: CategoryCount[] = [
      { category: 'web', count: 2 },
      { category: 'ops', count: 2 },
      { category: 'infra', count: 1 },
    ]
    const pills = buildCategoryPills(counts)
    expect(pills.map(pill => pill.label)).toEqual(['ops', 'web', 'infra'])
    expect(pills[0].count).toBe(2)
  })

  it('yields an empty row for an empty vocabulary', () => {
    expect(buildCategoryPills([])).toEqual([])
  })
})

describe('rowLinked', () => {
  it('a row is linked when it has at least one distributed agent', () => {
    expect(rowLinked({ distributedAgents: ['amp'], distribution: [] })).toBe(true)
  })

  it('a row is linked when it has at least one distribution target', () => {
    expect(rowLinked({ distributedAgents: [], distribution: [{ to: 'user' }] })).toBe(true)
  })

  it('a row without either wiring is not linked', () => {
    expect(rowLinked({ distributedAgents: [], distribution: [] })).toBe(false)
  })
})

describe('linkCounts', () => {
  it('tallies the enabled vs disabled rows', () => {
    const rows: LinkableRow[] = [
      { distributedAgents: ['amp'], distribution: [] },
      { distributedAgents: [], distribution: [] },
      { distributedAgents: [], distribution: [{ to: 'user' }] },
      { distributedAgents: [], distribution: [] },
    ]
    expect(linkCounts(rows)).toEqual({ enabled: 2, disabled: 2 })
  })

  it('an empty row set tallies zero on both sides', () => {
    expect(linkCounts([])).toEqual({ enabled: 0, disabled: 0 })
  })
})

describe('filterByLink', () => {
  const rows: LinkableRow[] = [
    { distributedAgents: ['amp'], distribution: [] },
    { distributedAgents: [], distribution: [] },
    { distributedAgents: [], distribution: [{ to: 'user' }] },
    { distributedAgents: [], distribution: [] },
  ]

  it('"all" passes every row through', () => {
    expect(filterByLink(rows, 'all')).toHaveLength(4)
  })

  it('"enabled" keeps the linked rows', () => {
    expect(filterByLink(rows, 'enabled')).toEqual([rows[0], rows[2]])
  })

  it('"disabled" keeps the unlinked rows', () => {
    expect(filterByLink(rows, 'disabled')).toEqual([rows[1], rows[3]])
  })
})

describe('filterByPills', () => {
  const skills = [
    skill('a', ['web']),
    skill('b', ['web', 'ops']),
    skill('c', []),
    skill('d', ['ops']),
  ]

  it('passes everything with no active pills', () => {
    expect(filterByPills(skills, new Set())).toHaveLength(4)
  })

  it('matches categories with an intersection (a skill in two active buckets passes once)', () => {
    expect(filterByPills(skills, new Set(['web', 'ops']))).toHaveLength(3)
  })

  it('excludes the category-less skill once any real category is active', () => {
    expect(filterByPills(skills, new Set(['web']))).toEqual([skills[0], skills[1]])
  })
})
