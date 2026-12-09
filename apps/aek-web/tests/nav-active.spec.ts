/**
 * The tree's single-lit-row rule (m03352): when a family's published
 * tree-extras rows carry an ACTIVE row, the family's HOME entry dims so the
 * tree shows exactly one lit row. `familiesWithActiveExtras` is pure over the
 * `NavGroup` tree, so the rule is pinned without rendering the headless tree.
 *
 * @module aek-home/tests/nav-active.spec
 */
import { describe, expect, it } from 'vitest'
import { familiesWithActiveExtras } from '../src/nav-active.ts'
import type { NavGroup, NavSubgroup } from '../src/NavTree.tsx'
import type { TreeExtrasGroup, TreeExtrasRow } from '../src/tree-extras.ts'

/** Build the smallest valid NavSubgroup, optionally with a single extras group. */
function subgroup(familyId: string, extra?: TreeExtrasGroup): NavSubgroup {
  const sub: NavSubgroup = {
    key: `f:${familyId}`,
    familyId,
    label: familyId,
    icon: 'settings',
    entries: [{ id: `${familyId}.home`, label: 'home', icon: 'settings', isHome: true }],
  }
  if (extra !== undefined) sub.extras = [extra]
  return sub
}

function group(key: NavGroup['key'], ...subgroups: NavSubgroup[]): NavGroup {
  return { key, label: key, icon: 'settings', subgroups }
}

function agents(rows: Array<[string, boolean?]>) {
  const shaped: TreeExtrasRow[] = rows.map(([id, active]) => ({ id, label: id, active }))
  return { key: 'agents', title: '各个 agent', icon: 'globe', rows: shaped } as TreeExtrasGroup
}

describe('nav-active: single-lit-row rule', () => {
  it('returns an empty set when no family has an active extras row', () => {
    const groups = [
      group('official', subgroup('skills', agents([['all', false], ['aider', false]]))),
      group('community', subgroup('prompt', agents([['all', undefined]]))),
      group('other', subgroup('plain')),
    ]
    expect([...familiesWithActiveExtras(groups)]).toEqual([])
  })

  it('includes a family whose extras carry at least one ACTIVE row', () => {
    const groups = [group('official', subgroup('skills', agents([['all', true], ['aider', false]])))]
    expect(familiesWithActiveExtras(groups)).toContain('skills')
  })

  it('excludes a family whose extras are all inactive/undefined', () => {
    const groups = [group('official', subgroup('skills', agents([['all', false], ['aider', undefined]])))]
    expect(familiesWithActiveExtras(groups)).not.toContain('skills')
  })

  it('reports every active family across multiple root groups', () => {
    const groups = [
      group('official', subgroup('skills', agents([['all', true]])), subgroup('runtime', agents([['x', false]]))),
      group('community', subgroup('prompt', agents([['y', true]]))),
      group('exclusive', subgroup('tools', agents([['z', true]]))),
    ]
    const active = familiesWithActiveExtras(groups)
    expect([...active].sort()).toEqual(['prompt', 'skills', 'tools'])
    expect(active).not.toContain('runtime')
  })

  it('leaves groups without any extras untouched', () => {
    const groups = [group('other', subgroup('bare'))]
    expect([...familiesWithActiveExtras(groups)]).toEqual([])
  })
})
