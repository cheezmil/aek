import { describe, expect, it } from 'vitest'
import {
  addGroup,
  DEFAULT_GROUP_ID,
  defaultAgentGroups,
  encodeAgentGroups,
  groupIdsOfAgent,
  newGroupId,
  parseAgentGroups,
  pruneAgentIds,
  removeGroup,
  renameGroup,
  toggleGroupAgent,
} from '../web/src/domain/agentGroups'

describe('encodeAgentGroups / parseAgentGroups (the host stores a JSON string)', () => {
  it('round-trips a full state', () => {
    const state = {
      defaultAgents: ['claude-code', 'zed'],
      groups: [{ id: 'g-1', name: '日常', agents: ['claude-code'] }],
    }
    expect(parseAgentGroups(encodeAgentGroups(state))).toEqual(state)
  })

  it('dedupes and sorts agent ids on parse', () => {
    const state = parseAgentGroups(JSON.stringify({ defaultAgents: ['b', 'a', 'b'], groups: [] }))
    expect(state?.defaultAgents).toEqual(['a', 'b'])
  })

  it('yields undefined for anything malformed, so a corrupt preference falls back to the default', () => {
    expect(parseAgentGroups(null)).toBeUndefined()
    expect(parseAgentGroups(42)).toBeUndefined()
    expect(parseAgentGroups('not json')).toBeUndefined()
    expect(parseAgentGroups(JSON.stringify({ defaultAgents: 'nope' }))).toBeUndefined()
    expect(parseAgentGroups(JSON.stringify({ defaultAgents: ['a'], groups: 'nope' }))).toBeUndefined()
    expect(parseAgentGroups(JSON.stringify({ defaultAgents: ['a'], groups: [{ id: 'g-1', name: '', agents: ['a'] }] }))).toBeUndefined()
    // missing `groups` is fine (an empty group list)
    expect(parseAgentGroups(JSON.stringify({ defaultAgents: ['a'] }))).toEqual({ defaultAgents: ['a'], groups: [] })
  })
})

describe('default group + named group membership', () => {
  it('the default group is a plain id list, toggled with the reserved id (seeded since ④ m00001)', () => {
    const state0 = defaultAgentGroups()
    const seed = [...state0.defaultAgents] // the ④ 21-agent seed, in declared order
    const seeded = [...seed].sort()
    // a seeded id is already a member: toggling it off removes it
    let state = toggleGroupAgent(state0, DEFAULT_GROUP_ID, 'claude-code')
    expect(state.defaultAgents).toEqual(seeded.filter(id => id !== 'claude-code'))
    // a foreign id: toggle it on, then off
    state = toggleGroupAgent(state, DEFAULT_GROUP_ID, 'zed')
    expect(state.defaultAgents).toEqual([...seeded, 'zed'].sort().filter(id => id !== 'claude-code'))
    state = toggleGroupAgent(state, DEFAULT_GROUP_ID, 'zed')
    expect(state.defaultAgents).toEqual(seeded.filter(id => id !== 'claude-code'))
  })

  it('an agent may sit in several named groups; unknown groups are a no-op', () => {
    let state = addGroup(defaultAgentGroups(), '日常')
    const dailyId = state.groups[0].id
    state = toggleGroupAgent(state, dailyId, 'zed')
    state = addGroup(state, '办公')
    const officeId = state.groups[1].id
    state = toggleGroupAgent(state, officeId, 'zed')
    expect(state.groups[0].agents).toEqual(['zed'])
    expect(state.groups[1].agents).toEqual(['zed'])
    expect(groupIdsOfAgent(state, 'zed')).toEqual([dailyId, officeId])
    expect(toggleGroupAgent(state, 'no-such-group', 'zed')).toBe(state)
  })
})

describe('group CRUD with name guards', () => {
  it('addGroup trims, rejects empty and duplicate names, and hands out collision-free ids', () => {
    let state = addGroup(defaultAgentGroups(), ' 日常 ')
    expect(state.groups).toEqual([{ id: 'g-1', name: '日常', agents: [] }])
    expect(addGroup(state, '日常')).toBe(state)
    expect(addGroup(state, '   ')).toBe(state)
    // a removed id may be reused freely — newGroupId only avoids live collisions
    state = addGroup(state, '办公')
    expect(state.groups[1].id).toBe('g-2')
    expect(newGroupId(state)).toBe('g-3')
  })

  it('renameGroup guards empty and duplicate names; removeGroup only removes named groups', () => {
    let state = addGroup(defaultAgentGroups(), '日常')
    state = addGroup(state, '办公')
    const [daily, office] = state.groups
    expect(renameGroup(state, daily.id, '办公')).toBe(state)
    expect(renameGroup(state, daily.id, '  ')).toBe(state)
    const renamed = renameGroup(state, daily.id, '生活')
    expect(renamed.groups[0].name).toBe('生活')
    expect(removeGroup(state, office.id).groups).toHaveLength(1)
    // the default group cannot be removed: it has no named entry
    expect(removeGroup(state, DEFAULT_GROUP_ID)).toEqual(state)
  })
})

describe('pruneAgentIds (stale catalog cleanup, gated on a non-empty catalog)', () => {
  it('drops ids that no longer exist in the catalog, from both the default and the named groups', () => {
    const state = {
      defaultAgents: ['zed', 'gone'],
      groups: [{ id: 'g-1', name: '日常', agents: ['zed', 'gone'] }],
    }
    expect(pruneAgentIds(state, ['zed', 'claude-code'])).toEqual({
      defaultAgents: ['zed'],
      groups: [{ id: 'g-1', name: '日常', agents: ['zed'] }],
    })
  })

  it('an empty catalog (not landed yet) is a no-op', () => {
    let state = addGroup(defaultAgentGroups(), '日常')
    const daily = state.groups[0]
    state = toggleGroupAgent(state, daily.id, 'zed')
    expect(pruneAgentIds(state, [])).toBe(state)
  })
})
