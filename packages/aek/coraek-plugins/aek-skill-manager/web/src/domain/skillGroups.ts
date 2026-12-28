/**
 * Skill grouping (m02060⑤, 2026-12-28 user ruling): persisted user groups of
 * HUB SKILLS — a SEPARATE axis from the agent grouping (domain/agentGroups).
 * An agent group is a set of AGENTS to distribute TO; a skill group is a
 * named set of SKILLS. The skill-group store lets the user collect skills —
 * enabled or 未启用 (not wired to any agent/target) — and later distribute the
 * whole group (which wires its skills to the default agent group / picked
 * agents). 增删改查 + 分发 all live here.
 *
 * The state is a USER PREFERENCE (host-persisted via `/api/aek/preferences`
 * as a JSON string — C11: never localStorage), not engine state: the `aeksm`
 * CLI does not consume it. Pure derivation + mutation; the view layer binds
 * it (views/useSkillGroups.ts).
 */

/** One named user group of hub skills. */
export interface SkillGroup {
  id: string
  name: string
  /** The hub skill NAMES in the group. */
  skills: string[]
}

/** The persisted grouping state: the user's named skill groups. */
export interface SkillGroupsState {
  groups: SkillGroup[]
}

/** The preference key (the `aek-home.aeksm.*` namespace, like agentGroups). */
export const SKILL_GROUPS_PREF_KEY = 'aek-home.aeksm.skillGroups'

/** The default state: no skill groups yet. */
export function defaultSkillGroups(): SkillGroupsState {
  return { groups: [] }
}

/** Encode the state for the host preferences store (JSON string). */
export function encodeSkillGroups(state: SkillGroupsState): string {
  return JSON.stringify({ groups: state.groups })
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

const dedupeSorted = (names: readonly string[]): string[] => [...new Set(names)].sort()

/**
 * Parse the host-stored value (a JSON string) into state. Anything malformed
 * (not a string, bad JSON, bad shape) yields `undefined` — the caller falls
 * back to the default, so a corrupt preference can never break the face.
 */
export function parseSkillGroups(raw: unknown): SkillGroupsState | undefined {
  if (typeof raw !== 'string') return undefined
  let doc: unknown
  try {
    doc = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return undefined
  const record = doc as Record<string, unknown>
  const rawGroups = record.groups
  if (rawGroups !== undefined && !Array.isArray(rawGroups)) return undefined
  const groups: SkillGroup[] = []
  for (const item of (rawGroups ?? [])) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
    const entry = item as Record<string, unknown>
    const id = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id : null
    const name = typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : null
    const skills = asStringArray(entry.skills)
    if (id === null || name === null || skills === null) return undefined
    groups.push({ id, name, skills: dedupeSorted(skills) })
  }
  return { groups }
}

/** A fresh, collision-free group id (`sg-1`, `sg-2`, …). */
export function newSkillGroupId(state: SkillGroupsState): string {
  const used = new Set(state.groups.map(group => group.id))
  let n = state.groups.length + 1
  while (used.has(`sg-${n}`)) n += 1
  return `sg-${n}`
}

/** Add a named skill group; an empty or duplicate name is a no-op. */
export function addSkillGroup(state: SkillGroupsState, name: string): SkillGroupsState {
  const trimmed = name.trim()
  if (trimmed === '') return state
  if (state.groups.some(group => group.name === trimmed)) return state
  return { ...state, groups: [...state.groups, { id: newSkillGroupId(state), name: trimmed, skills: [] }] }
}

/** Rename a skill group; an empty or duplicate name is a no-op. */
export function renameSkillGroup(state: SkillGroupsState, id: string, name: string): SkillGroupsState {
  const trimmed = name.trim()
  if (trimmed === '') return state
  if (state.groups.some(group => group.id !== id && group.name === trimmed)) return state
  return { ...state, groups: state.groups.map(group => (group.id === id ? { ...group, name: trimmed } : group)) }
}

/** Remove one skill group. */
export function removeSkillGroup(state: SkillGroupsState, id: string): SkillGroupsState {
  return { ...state, groups: state.groups.filter(group => group.id !== id) }
}

/**
 * Upsert a named skill group TOGETHER with its member skills (m02891④ — the
 * quick-grouping action): one call creates the group and fills it. A blank
 * name is a no-op; a name that ALREADY exists merges the skills in (union,
 * deduped + sorted) instead of creating a duplicate group.
 */
export function upsertSkillGroupWithSkills(state: SkillGroupsState, name: string, skills: readonly string[]): SkillGroupsState {
  const trimmed = name.trim()
  if (trimmed === '') return state
  const members = dedupeSorted(skills)
  const existing = state.groups.find(group => group.name === trimmed)
  if (existing === undefined) {
    return { ...state, groups: [...state.groups, { id: newSkillGroupId(state), name: trimmed, skills: members }] }
  }
  const merged = dedupeSorted([...existing.skills, ...members])
  if (merged.length === existing.skills.length) return state
  return { ...state, groups: state.groups.map(group => (group.id === existing.id ? { ...group, skills: merged } : group)) }
}
const sortedToggle = (names: readonly string[], name: string): string[] =>
  dedupeSorted(names.includes(name) ? names.filter(entry => entry !== name) : [...names, name])

/**
 * Toggle one skill NAME's membership in a group; an unknown group id is a
 * no-op. A 未启用 (not-wired) skill may be ADDED here — that is the point of
 * a skill group (m02060⑤): collect it now, distribute (enable) it later.
 */
export function toggleSkillInGroup(state: SkillGroupsState, groupId: string, skillName: string): SkillGroupsState {
  const hit = state.groups.some(group => group.id === groupId)
  if (!hit) return state
  return {
    ...state,
    groups: state.groups.map(group => (group.id === groupId ? { ...group, skills: sortedToggle(group.skills, skillName) } : group)),
  }
}

/** Drop hub skill NAMES that no longer exist; an EMPTY catalog (not landed
 *  yet) is a no-op — pruning only runs against a real catalog. */
export function pruneSkillNames(state: SkillGroupsState, catalog: readonly string[]): SkillGroupsState {
  if (catalog.length === 0) return state
  const valid = new Set(catalog)
  return {
    groups: state.groups.map(group => ({ ...group, skills: group.skills.filter(name => valid.has(name)) })),
  }
}

/** The named skill groups a skill belongs to. */
export function groupIdsOfSkill(state: SkillGroupsState, skillName: string): string[] {
  return state.groups.filter(group => group.skills.includes(skillName)).map(group => group.id)
}
