/**
 * Agent grouping + the 默认分组 (m01268 ruling): persisted user groups of
 * catalog agents, plus one mandatory DEFAULT group whose membership the user
 * edits freely. The row-level 分发 action distributes to the default group
 * directly (no picker) whenever it is non-empty.
 *
 * The state is a USER PREFERENCE (host-persisted via `/api/aek/preferences`
 * as a JSON string — C11: never localStorage), not engine state: the `aeksm`
 * CLI does not consume it. Pure derivation + mutation; the view layer binds
 * it (views/useAgentGroups.ts).
 */

/** One named user group of catalog agents. */
export interface AgentGroup {
  id: string
  name: string
  /** The catalog agent ids in the group. */
  agents: string[]
}

/** The persisted grouping state: the default group + the named groups. */
export interface AgentGroupsState {
  /** 默认分组成员 (agent ids, sorted). The default group always exists. */
  defaultAgents: string[]
  /** The user's named groups (CRUD-able). */
  groups: AgentGroup[]
}

/** The preference key (the `aek-home.aeksm.*` namespace, same as distributeMode). */
export const AGENT_GROUPS_PREF_KEY = 'aek-home.aeksm.agentGroups'

/** The reserved group id the 默认分组 uses in toggle operations. */
export const DEFAULT_GROUP_ID = 'default'

/**
 * ④ (m00001): the seed for the 默认分组 — the well-known agent set the user
 * wants out of the box, so 分发给默认分组 has real content on a fresh
 * install. The user edits freely afterwards (toggleGroupAgent / removeGroup);
 * `pruneAgentIds` drops any id the live catalog no longer carries.
 */
const SEED_DEFAULT_AGENT_IDS = [
  'opencode',
  'claude-code',
  'antigravity',
  'antigravity-cli',
  'chatbox',
  'openclaw',
  'codebuddy',
  'dsh',
  'hermes-agent',
  'grok',
  'pi',
  'qoder',
  'qoder-cn',
  'trae',
  'workbuddy',
  'workbuddy-ai',
  'zcode',
  'codearts-agent',
  'codex',
  'github-copilot',
  'kimi-code-cli',
]

/** The persisted default state: the default group seeded with the 21-agent
 *  set above; no named groups yet. */
export function defaultAgentGroups(): AgentGroupsState {
  return { defaultAgents: [...SEED_DEFAULT_AGENT_IDS], groups: [] }
}

/** Encode the state for the host preferences store (JSON string). */
export function encodeAgentGroups(state: AgentGroupsState): string {
  return JSON.stringify({ defaultAgents: state.defaultAgents, groups: state.groups })
}

const asStringArray = (value: unknown): string[] | null => {
  if (!Array.isArray(value)) return null
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.trim() === '') return null
    out.push(item)
  }
  return out
}

const dedupeSorted = (ids: readonly string[]): string[] => [...new Set(ids)].sort()

/**
 * Parse the host-stored value (a JSON string) into state. Anything malformed
 * (not a string, bad JSON, bad shape) yields `undefined` — the caller falls
 * back to the default, so a corrupt preference can never break the picker.
 */
export function parseAgentGroups(raw: unknown): AgentGroupsState | undefined {
  if (typeof raw !== 'string') return undefined
  let doc: unknown
  try {
    doc = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return undefined
  const record = doc as Record<string, unknown>
  const defaults = asStringArray(record.defaultAgents)
  if (defaults === null) return undefined
  const rawGroups = record.groups
  if (rawGroups !== undefined && !Array.isArray(rawGroups)) return undefined
  const groups: AgentGroup[] = []
  for (const item of (rawGroups ?? [])) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
    const entry = item as Record<string, unknown>
    const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id : null
    const name = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : null
    const agents = asStringArray(entry.agents)
    if (id === null || name === null || agents === null) return undefined
    groups.push({ id, name, agents: dedupeSorted(agents) })
  }
  return { defaultAgents: dedupeSorted(defaults), groups }
}

/** A fresh, collision-free group id (`g-2`, `g-3`, …). */
export function newGroupId(state: AgentGroupsState): string {
  const used = new Set(state.groups.map(group => group.id))
  let n = state.groups.length + 1
  while (used.has(`g-${n}`)) n += 1
  return `g-${n}`
}

/** Add a named group; an empty or duplicate name is a no-op. */
export function addGroup(state: AgentGroupsState, name: string): AgentGroupsState {
  const trimmed = name.trim()
  if (trimmed === '') return state
  if (state.groups.some(group => group.name === trimmed)) return state
  return { ...state, groups: [...state.groups, { id: newGroupId(state), name: trimmed, agents: [] }] }
}

/** Rename a group; an empty or duplicate name is a no-op. */
export function renameGroup(state: AgentGroupsState, id: string, name: string): AgentGroupsState {
  const trimmed = name.trim()
  if (trimmed === '') return state
  if (state.groups.some(group => group.id !== id && group.name === trimmed)) return state
  return { ...state, groups: state.groups.map(group => (group.id === id ? { ...group, name: trimmed } : group)) }
}

/** Remove one named group (the default group cannot be removed). */
export function removeGroup(state: AgentGroupsState, id: string): AgentGroupsState {
  return { ...state, groups: state.groups.filter(group => group.id !== id) }
}

const sortedToggle = (ids: readonly string[], id: string): string[] =>
  dedupeSorted(ids.includes(id) ? ids.filter(entry => entry !== id) : [...ids, id])

/**
 * Toggle one agent's membership in a group; `DEFAULT_GROUP_ID` addresses the
 * default group. An unknown group id is a no-op.
 */
export function toggleGroupAgent(state: AgentGroupsState, groupId: string, agentId: string): AgentGroupsState {
  if (groupId === DEFAULT_GROUP_ID) {
    return { ...state, defaultAgents: sortedToggle(state.defaultAgents, agentId) }
  }
  const hit = state.groups.some(group => group.id === groupId)
  if (!hit) return state
  return {
    ...state,
    groups: state.groups.map(group => (group.id === groupId ? { ...group, agents: sortedToggle(group.agents, agentId) } : group)),
  }
}

/** Drop catalog agent ids that no longer exist; an EMPTY catalog (not landed
 *  yet) is a no-op — pruning only runs against a real catalog. */
export function pruneAgentIds(state: AgentGroupsState, catalog: readonly string[]): AgentGroupsState {
  if (catalog.length === 0) return state
  const valid = new Set(catalog)
  return {
    defaultAgents: state.defaultAgents.filter(id => valid.has(id)),
    groups: state.groups.map(group => ({ ...group, agents: group.agents.filter(id => valid.has(id)) })),
  }
}

/** The named groups an agent belongs to (default-group membership excluded). */
export function groupIdsOfAgent(state: AgentGroupsState, agentId: string): string[] {
  return state.groups.filter(group => group.agents.includes(agentId)).map(group => group.id)
}
