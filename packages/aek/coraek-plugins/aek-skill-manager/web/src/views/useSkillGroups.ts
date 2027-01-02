/**
 * The skill-grouping binding (m02060⑤, 2026-12-28 user ruling). The state is
 * persisted host-side under the `aek-home.aeksm.skillGroups` preference key
 * (C11: user prefs live at `<AEK_HOME>/preferences/aek-home.json`, never
 * localStorage) as a JSON string. The engine does not consume it — it is a
 * pure UI concern of the skill-manager faces. Skill names are pruned against
 * the live hub catalog so a group never dangles a dead skill.
 */
import { useMemo } from 'react'
import { usePref } from '../preferences.tsx'
import {
  addSkillGroup,
  defaultSkillGroups,
  encodeSkillGroups,
  parseSkillGroups,
  pruneSkillNames,
  removeSkillGroup,
  renameSkillGroup,
  SKILL_GROUPS_PREF_KEY,
  toggleSkillInGroup,
  type SkillGroupsState,
  upsertSkillGroupWithSkills,
} from '../domain/skillGroups.ts'

/** The host stores the state as a JSON string; a corrupt value falls back to the default. */
const parseStored = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined
  return parseSkillGroups(raw) ? raw : undefined
}

/** The skill-grouping controller handed to the manager face (the full hook
 *  return; consumers may take what they need). An explicit interface — NOT
 *  `ReturnType<typeof useSkillGroups>`: the self-referential alias leaves the
 *  untyped method params without a contextual type and the lint checker
 *  reports them as implicit `any` (same reasoning as AgentGroupsController). */
export interface SkillGroupsController {
  state: SkillGroupsState
  add: (name: string) => void
  /** m02891④: create/merge a named group together with its members
   *  (the quick-grouping action). */
  addGroup: (name: string, skillNames: readonly string[]) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  toggleSkill: (groupId: string, skillName: string) => void
}

export function useSkillGroups(catalogSkillNames: readonly string[]): SkillGroupsController {
  const [stored, updateStored] = usePref(SKILL_GROUPS_PREF_KEY, encodeSkillGroups(defaultSkillGroups()), parseStored)
  const parsed = useMemo(() => parseSkillGroups(stored) ?? defaultSkillGroups(), [stored])
  const state = useMemo(() => pruneSkillNames(parsed, catalogSkillNames), [parsed, catalogSkillNames])
  const derive = (cur: unknown): SkillGroupsState =>
    pruneSkillNames(parseSkillGroups(cur) ?? defaultSkillGroups(), catalogSkillNames)

  const setState = (next: SkillGroupsState | ((current: SkillGroupsState) => SkillGroupsState)): void => {
    updateStored(cur => encodeSkillGroups(typeof next === 'function' ? next(derive(cur)) : next))
  }
  return {
    state,
    add: (name) => { setState(s => addSkillGroup(s, name)) },
    addGroup: (name, skillNames) => { setState(s => upsertSkillGroupWithSkills(s, name, skillNames)) },
    rename: (id, name) => { setState(s => renameSkillGroup(s, id, name)) },
    remove: (id) => { setState(s => removeSkillGroup(s, id)) },
    toggleSkill: (groupId, skillName) => { setState(s => toggleSkillInGroup(s, groupId, skillName)) },
  }
}
