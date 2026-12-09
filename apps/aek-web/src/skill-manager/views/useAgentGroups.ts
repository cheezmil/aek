/**
 * The agent-grouping + 默认分组 binding (m01268 ruling). The state is
 * persisted host-side under the `aek-home.aeksm.agentGroups` preference key
 * (C11: user prefs live at `<AEK_HOME>/preferences/aek-home.json`, never
 * localStorage) as a JSON string. The engine does not consume it — it is a
 * pure UI concern of the skill-manager faces. Catalog ids are pruned
 * against the live agent catalog so the state never dangles a dead agent.
 */
import { useMemo } from 'react'
import { usePref } from '../../preferences.tsx'
import {
  addGroup,
  AGENT_GROUPS_PREF_KEY,
  defaultAgentGroups,
  encodeAgentGroups,
  parseAgentGroups,
  pruneAgentIds,
  removeGroup,
  renameGroup,
  toggleGroupAgent,
  type AgentGroupsState,
} from '../domain/agentGroups.ts'

/** The host stores the state as a JSON string; a corrupt value falls back to the default. */
const parseStored = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined
  return parseAgentGroups(raw) ? raw : undefined
}

/** The grouping controller handed to the picker face (the full hook return;
 *  consumers may take what they need). An explicit interface — NOT
 *  `ReturnType<typeof useAgentGroups>`: the self-referential alias leaves the
 *  untyped method params (`rename: (id, name) => …`) without a contextual
 *  type and the lint checker reports them as implicit `any`. */
export interface AgentGroupsController {
  state: AgentGroupsState
  setState: (next: AgentGroupsState | ((current: AgentGroupsState) => AgentGroupsState)) => void
  add: (name: string) => void
  rename: (id: string, name: string) => void
  remove: (id: string) => void
  toggleAgent: (groupId: string, agentId: string) => void
}

export function useAgentGroups(catalogAgentIds: readonly string[]): AgentGroupsController {
  const [stored, updateStored] = usePref(AGENT_GROUPS_PREF_KEY, encodeAgentGroups(defaultAgentGroups()), parseStored)
  const parsed = useMemo(() => parseAgentGroups(stored) ?? defaultAgentGroups(), [stored])
  const state = useMemo(() => pruneAgentIds(parsed, catalogAgentIds), [parsed, catalogAgentIds])
  const derive = (cur: unknown): AgentGroupsState => pruneAgentIds(parseAgentGroups(cur) ?? defaultAgentGroups(), catalogAgentIds)

  const setState = (next: AgentGroupsState | ((current: AgentGroupsState) => AgentGroupsState)): void => {
    updateStored(cur => encodeAgentGroups(typeof next === 'function' ? next(derive(cur)) : next))
  }
  return {
    state,
    setState,
    add: (name) => { setState(s => addGroup(s, name)) },
    rename: (id, name) => { setState(s => renameGroup(s, id, name)) },
    remove: (id) => { setState(s => removeGroup(s, id)) },
    toggleAgent: (groupId, agentId) => { setState(s => toggleGroupAgent(s, groupId, agentId)) },
  }
}
