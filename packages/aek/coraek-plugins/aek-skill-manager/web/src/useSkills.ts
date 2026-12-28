/**
 * The skill-hub (skill manager) data hook.
 *
 * The browser face of the `@cheezmil/aek-skill-manager` host half (the
 * `ctx.skillsManager` service mounted by the coraek-profile web profile). One
 * in-process engine powers BOTH the `aeksm` CLI and these routes, so the
 * panel shows exactly what the CLI would.
 *
 * `unsupported` is a 404: a host built before the skill-hub API (or a headless
 * composition that never registered it) still serves the console — the panel
 * degrades to the thin CLI-bridge surface instead of a dead page.
 *
 * Write calls mirror the console's write-confirm rule: the host answers
 * `428 confirm-required` without `confirm: true`, and every write method here
 * sends it (the panel owns the in-UI confirmation, never a native dialog).
 *
 * @module @cheezmil/aek-web/src/useSkills
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { usePref } from './preferences.tsx'
import type { CostLedger as DomainCostLedger } from './domain/costLedger.ts'

/** The one validator for the `aek-home.aeksm.distributeMode` setting value. */
const parseDistributeMode = (raw: unknown): 'symlink' | 'copy' | 'auto' | undefined => (raw === 'symlink' || raw === 'copy' || raw === 'auto' ? raw : undefined)

/** The host route publishing the skill-hub overview. */
export const SKILLS_API = '/api/aek/skills'

/** One hub skill, as `registry.listSkills` returns it. */
export interface SkillRow {
  name: string
  title: string
  category: string
  tags: string[]
  categories: string[]
  consumers: string[]
  description: string
  source: {
    type?: string
    url?: string | null
    subpath?: string | null
    ref?: string | null
    /** The ADR-0016 update anchor (git-like sources: the last applied tree id). */
    upstream_tree?: string | null
  } | null
}

/** One catalog agent: the picker's row. */
export interface AgentInfo {
  id: string
  label: string
  detected: boolean
  /** A community/consensus dir (the Agent Skills convention `…/agents/skills`
   *  or `…/.agents/skills`): a SHARED location, surfaced flat under the
   *  family node, never as a per-agent runtime row. */
  community?: boolean
  /**
   * The community dir's path, rendered for copy (`~/.agents/skills/`-style,
   * home-relative when under the host's home). Set ONLY for community
   * agents — the SPA's "已被接管" notice shows it with a copy affordance.
   */
  communityPath?: string
}

/** One physical distribution target for a skill (the `DistributionTarget` wire shape). */
export interface SkillDistributionTarget {
  kind: 'user' | 'project'
  targetRoot: string
  entries: Array<{ runtimePath: string; agents: string[] }>
}

/** Per-skill wiring, keyed by skill name (absent = unlinked). */
export type DistributionBySkill = Record<string, { agents: string[]; targets: SkillDistributionTarget[] }>

/** Hub-level distribution health. */
export interface DistributionHealth {
  managedEntries: number
  agentCoverage: number
  outdated: number
  foreign: number
  leftoverViews: boolean
}

/** Stable doctor warning codes (localize by code, never by message text). */
export type DoctorWarningCode =
  | 'registry-missing'
  | 'skills-dir-missing'
  | 'leftover-views'
  | 'double-nested'
  | 'undeclared-system'
  | 'missing-distributed'
  | 'outdated'
  | 'foreign-files'
  | 'catalog-stale'
  | 'imported-no-source'
  | 'scattered'
  | 'security-high'

/** One structured doctor finding. */
export interface DoctorWarning {
  code: DoctorWarningCode
  /** Counts / names carried by the message, for i18n interpolation. */
  params?: Record<string, number | string>
  /** Suggested remediation command, when the check knows one. */
  remediation?: string
  /** English detail text (machine-readable; UI localizes by `code`). */
  message: string
}

/** The doctor report (read-only hub health). */
export interface DoctorReport {
  skillHome: string
  skillCount: number
  warnings: DoctorWarning[]
  gitStatus: string
  catalog: { source: string; commit: string; date: string; ageDays: number }
}

/** One errored managed entry (a failed refresh). */
export interface ErroredEntry {
  skill: string
  runtimePath: string
  error: string | null
}

/** The overview document (`GET /api/aek/skills`). */
export interface SkillsOverview {
  home: string
  bootstrapped: boolean
  skills: SkillRow[]
  agents: AgentInfo[]
  projects: string[]
  /** The host `status()` face: hub health + the errored managed entries. */
  distribution: { status: DistributionHealth; errored: ErroredEntry[] }
  distributionBySkill: DistributionBySkill
  doctor: DoctorReport
}

/** One update candidate group, as `updatePlan` returns it. */
export interface UpdatePlanGroup {
  key: string
  url: string
  ref?: string
  skills: Array<{ skill: string; title: string; description: string }>
}

/** One category vocabulary entry (`GET /api/aek/skills/categories`). */
export interface CategoryCount {
  category: string
  count: number
}

/** The resident-cost ledger (the ADR-0018 wire shape; the domain tier's
 *  canonical form, re-exported so the panel and the hook agree). */
export type CostLedger = DomainCostLedger

/** One hub skill's SKILL.md read (`GET /api/aek/skills/get?skill=`). */
export interface SkillDetail {
  skill: string
  dir: string
  body: string
}

/** The add-write options (`POST /api/aek/skills/add`). */
export interface AddOptions {
  all?: boolean
  skills?: string[]
  overwrite?: boolean
  allowInsecureHttp?: boolean
}

/** One runtime path a distribute took over (`takeOverForeign`): an
 *  unmanaged same-name skill that was archived to the hub's takeover dir
 *  before the managed entry replaced it. */
export interface DistributeTakenOver {
  skill: string
  agents: string[]
  runtimePath: string
  previous: 'symlink' | 'directory' | 'file' | 'other'
  previousTarget?: string
}

/** The host's write-response envelope: `data.takenOver` carries the
 *  distribute takeover report (absent on non-distribute writes). */
export interface WriteResponseDoc {
  ok?: boolean
  message?: string
  code?: string
  data?: { takenOver?: DistributeTakenOver[] }
}

/** One agent-adopt plan item: an entry in a detected agent's OWN skills dir,
 *  classified against the hub (`GET /api/aek/skills/agent-adopt`). */
export interface AgentAdoptItem {
  agent: string
  agentDir: string
  name: string
  action: 'move-new' | 'ingest-link' | 'overwrite-hub' | 'drop-stale' | 'keep-foreign' | 'skip'
  detail: string
}

/** The read-only agent-adopt preview. */
export interface AgentAdoptPreview {
  items: AgentAdoptItem[]
  skippedAgents: Array<{ agent: string; reason: string }>
  wouldRegister: string[]
}

/** The agent-adopt execution report (`POST /api/aek/skills/agent-adopt`). */
export interface AgentAdoptResult {
  applied: AgentAdoptItem[]
  registered: string[]
  redistributed: Array<{ agent: string; skills: string[] }>
  backupDir: string | null
  skippedAgents: Array<{ agent: string; reason: string }>
  noChange: boolean
}

/** The host write-response envelope for the agent-adopt POST. */
export interface AgentAdoptWriteDoc {
  ok?: boolean
  message?: string
  code?: string
  data?: AgentAdoptResult
}

/** The live skill-hub state. */
export interface SkillsState {
  overview: SkillsOverview | undefined
  cost: CostLedger | undefined
  updatePlan: UpdatePlanGroup[] | undefined
  /** The hub's category vocabulary with per-category counts (`GET /api/aek/skills/categories`). */
  categories: CategoryCount[]
  error: string | undefined
  /** True when the host has no route (an older build): fall back to the CLI bridge. */
  unsupported: boolean
  /** In-flight write, or undefined. */
  busy: boolean
  lastWrite: { ok: boolean; message: string } | undefined
  /** The last completed write's outcome without waiting for the re-render
   *  (reads the same ref `lastWrite` state projects): failure toasts and
   *  skip notes need the current write's data, not the previous render's. */
  lastWriteNow: () => { ok: boolean; message: string; takenOver: DistributeTakenOver[] } | undefined
  refresh: () => void
  refreshDetail: (skill: string) => Promise<SkillDetail | undefined>
  distribute: (request: { to: 'user' | 'project'; skills: string[]; agents?: string[]; projectRoot?: string; mode?: 'symlink' | 'copy' | 'auto'; force?: boolean; takeOverForeign?: boolean; exclusive?: boolean }) => Promise<{ ok: boolean; takenOver: DistributeTakenOver[] }>
  undistribute: (request: { to: 'user' | 'project'; skills: string[]; agents?: string[]; projectRoot?: string }) => Promise<boolean>
  add: (source: string, options?: AddOptions) => Promise<boolean>
  update: (options: { skills?: string[]; source?: string }) => Promise<boolean>
  /** One category-axis change: `set` replaces the whole list, `add`/`remove` adjust it. */
  applyCategories: (action: 'set' | 'add' | 'remove', skill: string, values: string[]) => Promise<boolean>
  /** ⑥ (m00001): bulk rename of a domain category across the hub (host-authoritative). */
  renameCategory: (from: string, to: string) => Promise<boolean>
  /** ⑥ (m00001): delete one domain category from every skill (host-authoritative). */
  deleteCategory: (category: string) => Promise<boolean>
  /** m03318②: the read-only agent-adopt preview (which agents' own dirs hold skills the hub lacks). */
  agentAdoptPreview: () => Promise<AgentAdoptPreview | undefined>
  /** The last successful agent-adopt preview (fetched on load + after writes; undefined until then). */
  agentAdoptPreviewNow: AgentAdoptPreview | undefined
  /** m03318②: take the foreign skills over into the hub and re-link the agents.
   *  Pass `agentId` to scope the adopt to a single agent's own dir. */
  agentAdopt: (agentId?: string) => Promise<{ ok: boolean; result: AgentAdoptResult | undefined }>
}

/**
 * The live skill-hub hook.
 * @param refreshSignal - a number bump re-reads the overview + lazy faces.
 * @returns the state.
 */
export function useSkills(refreshSignal = 0): SkillsState {
  const [overview, setOverview] = useState<SkillsOverview | undefined>(undefined)
  const [cost, setCost] = useState<CostLedger | undefined>(undefined)
  const [updatePlan, setUpdatePlan] = useState<UpdatePlanGroup[] | undefined>(undefined)
  const [categories, setCategories] = useState<CategoryCount[]>([])
  const [error, setError] = useState<string | undefined>(undefined)
  const [unsupported, setUnsupported] = useState(false)
  const [busy, setBusy] = useState(false)
  const [lastWrite, setLastWrite] = useState<{ ok: boolean; message: string } | undefined>(undefined)
  // The non-reactive twin of `lastWrite` (plus the distribute takeover report):
  // in-flight action closures read the CURRENT write's outcome, not the
  // stale render snapshot.
  const lastWriteRef = useRef<{ ok: boolean; message: string; takenOver: DistributeTakenOver[] } | undefined>(undefined)
  const seq = useRef(0)
  // BL round: the Skill Manager settings' distribution mode rides every panel
  // distribute call (a caller-specified mode still wins).
  const [distributeMode] = usePref('aek-home.aeksm.distributeMode', 'auto', parseDistributeMode)

  const refresh = useCallback((): void => {
    const mySeq = ++seq.current
    setUnsupported(false)
    void fetch(SKILLS_API).then(async (response) => {
      if (mySeq !== seq.current) return
      if (response.status === 404) {
        setUnsupported(true)
        return
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as { message?: string } | undefined
        setError(body?.message ?? `HTTP ${response.status}`)
        return
      }
      const doc = (await response.json()) as SkillsOverview & { code?: string; message?: string }
      if (mySeq !== seq.current) return
      setOverview(doc)
      setError(undefined)
      // Lazy faces: the cost strip + update strip load on demand (US24 —
      // the ledger never rides /api/state; the panel's top lines do).
      void fetch(`${SKILLS_API}/cost`).then(async (response) => {
        if (mySeq !== seq.current) return
        if (response.ok) setCost((await response.json()) as CostLedger)
      }).catch(() => undefined)
      void fetch(`${SKILLS_API}/update-plan`).then(async (response) => {
        if (mySeq !== seq.current) return
        if (response.ok) setUpdatePlan(((await response.json()) as { plan?: { groups: UpdatePlanGroup[] } }).plan?.groups)
      }).catch(() => undefined)
      void fetch(`${SKILLS_API}/categories`).then(async (response) => {
        if (mySeq !== seq.current) return
        if (response.ok) setCategories(((await response.json()) as { categories?: CategoryCount[] }).categories ?? [])
      }).catch(() => undefined)
    }).catch(() => {
      if (mySeq !== seq.current) return
      setError('network')
    })
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, refreshSignal])

  const refreshDetail = useCallback(async (skill: string): Promise<SkillDetail | undefined> => {
    const response = await fetch(`${SKILLS_API}/get?skill=${encodeURIComponent(skill)}`)
    if (!response.ok) return undefined
    return (await response.json()) as SkillDetail
  }, [])

  // m03318②: the agent-adopt preview — a READ face, re-fetched whenever the
  // overview lands (so the per-agent adopt banner never goes stale after a
  // distribute/undistribute).
  const [agentAdoptPreviewNow, setAgentAdoptPreviewNow] = useState<AgentAdoptPreview | undefined>(undefined)
  const agentAdoptPreview = useCallback(async (): Promise<AgentAdoptPreview | undefined> => {
    try {
      const response = await fetch(`${SKILLS_API}/agent-adopt`)
      if (!response.ok) return undefined
      const doc = (await response.json()) as Partial<AgentAdoptPreview>
      return { items: doc.items ?? [], skippedAgents: doc.skippedAgents ?? [], wouldRegister: doc.wouldRegister ?? [] }
    } catch {
      return undefined
    }
  }, [])
  const refreshAgentAdoptPreview = useCallback((): void => {
    void agentAdoptPreview().then(setAgentAdoptPreviewNow)
  }, [agentAdoptPreview])
  useEffect(() => {
    if (overview !== undefined) refreshAgentAdoptPreview()
  }, [overview, refreshAgentAdoptPreview])

  const agentAdopt = useCallback(async (agentId?: string): Promise<{ ok: boolean; result: AgentAdoptResult | undefined }> => {
    setBusy(true)
    setLastWrite(undefined)
    lastWriteRef.current = undefined
    try {
      const response = await fetch(`${SKILLS_API}/agent-adopt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(agentId !== undefined ? { confirm: true, agent: agentId } : { confirm: true }),
      })
      const doc = (await response.json().catch(() => undefined)) as AgentAdoptWriteDoc | undefined
      const ok = response.ok && doc?.ok !== false
      const last = { ok, message: ok ? 'done' : doc?.message ?? doc?.code ?? `HTTP ${response.status}`, takenOver: [] as DistributeTakenOver[] }
      lastWriteRef.current = last
      setLastWrite({ ok: last.ok, message: last.message })
      if (ok) {
        refresh()
        refreshAgentAdoptPreview()
      }
      return { ok, result: ok ? (doc?.data ?? undefined) : undefined }
    } catch {
      const last = { ok: false, message: 'network', takenOver: [] as DistributeTakenOver[] }
      lastWriteRef.current = last
      setLastWrite({ ok: false, message: 'network' })
      return { ok: false, result: undefined }
    } finally {
      setBusy(false)
    }
  }, [refresh, refreshAgentAdoptPreview])

  const write = useCallback(async (action: string, body: Record<string, unknown>): Promise<boolean> => {
    setBusy(true)
    setLastWrite(undefined)
    lastWriteRef.current = undefined
    try {
      const response = await fetch(`${SKILLS_API}/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, confirm: true }),
      })
      const doc = (await response.json().catch(() => undefined)) as WriteResponseDoc | undefined
      const ok = response.ok && doc?.ok !== false
      const takenOver = ok ? doc?.data?.takenOver ?? [] : []
      const last = { ok, message: ok ? doc?.message ?? 'done' : doc?.message ?? doc?.code ?? `HTTP ${response.status}`, takenOver }
      lastWriteRef.current = last
      setLastWrite({ ok: last.ok, message: last.message })
      if (ok) refresh()
      return ok
    } catch {
      const last = { ok: false, message: 'network', takenOver: [] as DistributeTakenOver[] }
      lastWriteRef.current = last
      setLastWrite({ ok: false, message: 'network' })
      return false
    } finally {
      setBusy(false)
    }
  }, [refresh])

  /** m02891③: exclusive-distribute is now applied host-side, atomically, in
   *  the same write as the distribute (distribute-service's exclusive
   *  prune, driven by the `aeksm exclusiveDistribute` setting). The previous
   *  SPA fire-and-forget follow-up (N undistribute calls on a stale
   *  overview closure) is retired — it raced the host write and silently
   *  no-oped, which is why "分发给默认分组" left non-target holders behind. */
  const undistributeWrite = (request: { to: 'user' | 'project'; skills: string[]; agents?: string[]; projectRoot?: string }): Promise<boolean> =>
    write('undistribute', request)

  return {
    overview,
    cost,
    updatePlan,
    categories,
    error,
    unsupported,
    busy,
    lastWrite,
    lastWriteNow: () => lastWriteRef.current,
    refresh,
    refreshDetail,
    agentAdoptPreview,
    agentAdoptPreviewNow,
    agentAdopt,
    distribute: request =>
      write('distribute', { mode: distributeMode, ...request }).then(ok => ({
        ok,
        takenOver: lastWriteRef.current?.takenOver ?? [],
      })),
    undistribute: request => undistributeWrite(request),
    add: (source, options = {}) => write('add', { source, ...options }),
    update: options => write('update', options),
    applyCategories: (action, skill, values) => write('categories', { action, skill, values }),
    renameCategory: (from, to) => write('categories', { action: 'rename', from, to }),
    deleteCategory: category => write('categories', { action: 'delete', category }),
  }
}
