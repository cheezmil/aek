import type { CatalogAgent, CatalogSnapshot } from '../model/catalog.js'

/**
 * aek local catalog additions — agent entries deliberately NOT part of the
 * upstream vercel-labs/skills table. They ship in the bundled snapshot, and
 * `catalog refresh` re-appends them to every new upstream extraction so they
 * survive a hub override.
 *
 * - `agents-consensus` — 社区共识中心目录: the cross-tool community-consensus
 *   skill location (`~/.agents/skills` globally, `.agents/skills` per project;
 *   shared by zed, cline, codex, gemini-cli, warp, and others). Modelled as a
 *   first-class entry so the hub manages this directory even when none of the
 *   sharing agents is detected on the machine.
 * - `workbuddy` / `workbuddy-ai` — user local additions (per
 *   xingkongliang/skills-manager issue #587: domestic ~/.workbuddy,
 *   international ~/.workbuddy-ai).
 */
export const LOCAL_AGENT_ADDITIONS: CatalogAgent[] = [
  {
    id: 'agents-consensus',
    label: '社区共识中心目录',
    skillsDir: '.agents/skills',
    globalSkillsDir: '~/.agents/skills',
    installProbe: {
      kind: 'path-exists',
      path: '~/.agents/skills',
    },
    envProbe: null,
  },
  {
    id: 'workbuddy',
    label: 'WorkBuddy',
    skillsDir: '.workbuddy/skills',
    globalSkillsDir: '~/.workbuddy/skills',
    installProbe: {
      kind: 'path-exists',
      path: '~/.workbuddy',
    },
    envProbe: null,
  },
  {
    id: 'workbuddy-ai',
    label: 'WorkBuddy AI',
    skillsDir: '.workbuddy-ai/skills',
    globalSkillsDir: '~/.workbuddy-ai/skills',
    installProbe: {
      kind: 'path-exists',
      path: '~/.workbuddy-ai',
    },
    envProbe: null,
  },
]

export const LOCAL_NOTICE_APPENDIX =
  'aek local additions re-applied on top of the upstream table (agents-consensus = 社区共识中心目录, the cross-tool ~/.agents/skills consensus dir; workbuddy / workbuddy-ai per xingkongliang/skills-manager issue #587).'

/**
 * Append the local additions missing from `snapshot` (dedupe by id — an
 * upstream entry with the same id wins) and tag the source notice. Pure:
 * returns a new snapshot; passes through unchanged when all ids are present.
 */
export function withLocalAdditions(snapshot: CatalogSnapshot): CatalogSnapshot {
  const present = new Set(snapshot.agents.map(agent => agent.id))
  const additions = LOCAL_AGENT_ADDITIONS.filter(agent => !present.has(agent.id))
  if (additions.length === 0) return snapshot
  return {
    ...snapshot,
    source: { ...snapshot.source, notice: `${snapshot.source.notice} ${LOCAL_NOTICE_APPENDIX}` },
    agents: [...snapshot.agents, ...additions],
  }
}
