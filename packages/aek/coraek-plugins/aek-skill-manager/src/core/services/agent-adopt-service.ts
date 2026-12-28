import path from 'node:path'
import type { SkillHome } from '../model/index.js'
import type { FileSystemPort } from '../ports/filesystem.js'
import { assertSafeSkillName, checkSkillFrontmatter } from '../../shared/validation.js'
import type { ActivityService } from './activity-service.js'
import type { CatalogService } from './catalog-service.js'
import type { DistributeService } from './distribute-service.js'
import type { RegistryService } from './registry-service.js'
import { sharedPoolAgentIds } from './pool-discovery.js'

/**
 * Agent-dir adopt (operator ask m03318②): a DETECTED agent's own global
 * skills dir can hold skills the hub does not — a physical dir the agent
 * (or a human) put there, or a stale/foreign link. The hub takes them over:
 * the same entry classification as `pool reconcile` (newer mtime wins,
 * foreign links are COPIED so the foreign origin stays intact), but run
 * against ONE agent's own dir — never the shared pool, whose stray skills
 * stay owned by `pool reconcile` (moving one out would break every other
 * pool tool; see `pool-discovery`).
 *
 * After the move/copy/drop, the adopting agent keeps access through a fresh
 * managed distribution entry (the hub is now the source of truth): every
 * skill its dir just lost is re-distributed to it in the same call.
 */

export type AgentAdoptAction = 'move-new' | 'ingest-link' | 'overwrite-hub' | 'drop-stale' | 'keep-foreign' | 'skip'

export type AgentAdoptItem = {
  agent: string
  agentDir: string
  name: string
  action: AgentAdoptAction
  detail: string
}

export type AgentAdoptSkippedAgent = { agent: string; reason: 'shared-pool' | 'no-global-dir' | 'dir-missing' }

/** The read-only plan: what each detected agent dir holds that the hub lacks. */
export type AgentAdoptPreview = {
  items: AgentAdoptItem[]
  skippedAgents: AgentAdoptSkippedAgent[]
  /** Distinct names that register into the hub on execution. */
  wouldRegister: string[]
}

export type AgentAdoptResult = {
  /** The mutating items actually executed (skip / keep-foreign are never applied). */
  applied: AgentAdoptItem[]
  /** Registry entries created (move-new + ingest-link names). */
  registered: string[]
  /** Per agent, the skills re-distributed so the agent keeps its access. */
  redistributed: Array<{ agent: string; skills: string[] }>
  /** The `.backups/agent-adopt-<stamp>` restore point (null = nothing to back up). */
  backupDir: string | null
  skippedAgents: AgentAdoptSkippedAgent[]
  noChange: boolean
}

/** Real directory backing a hub skill entry; shelf links resolve to their target. */
function hubSkillRealDir(fs: FileSystemPort, hubSkillDir: string): string {
  return fs.kind(hubSkillDir) === 'symlink' ? path.resolve(path.dirname(hubSkillDir), fs.readlink(hubSkillDir)) : hubSkillDir
}

/** The newest mtime of any file under a dir (0 = missing or empty). */
function maxFileMtime(fs: FileSystemPort, dir: string): number {
  if (fs.kind(dir) !== 'directory') return 0
  let max = 0
  const walk = (d: string): void => {
    for (const entry of fs.readDirectory(d)) {
      const p = path.join(d, entry.name)
      max = Math.max(max, fs.modifiedAt(p))
      if (entry.kind === 'directory') walk(p)
    }
  }
  walk(dir)
  return max
}

/** An EXDEV move (cross-device) degrades to copy + remove, like `pool reconcile`. */
function moveDirWithExdevFallback(fs: FileSystemPort, src: string, dst: string): void {
  try {
    fs.move(src, dst)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EXDEV') {
      fs.copyDirectoryContents(src, dst)
      fs.removeTree(src)
      return
    }
    throw error
  }
}

export class AgentAdoptService {
  constructor(
    private readonly fs: FileSystemPort,
    private readonly home: SkillHome,
    private readonly registry: RegistryService,
    private readonly catalog: CatalogService,
    private readonly distribute: DistributeService,
    private readonly activity: ActivityService,
  ) {}

  /** Read-only: scan every detected agent's own dir against the hub.
   *  Pass `agentId` to scope the plan to a single agent (the per-agent
   *  banner in the workspace drill-through). */
  preview(agentId?: string): AgentAdoptPreview {
    const poolAgents = sharedPoolAgentIds(this.catalog)
    const snapshot = this.catalog.load()
    const items: AgentAdoptItem[] = []
    const skippedAgents: AgentAdoptSkippedAgent[] = []
    const agents = agentId !== undefined
      ? [agentId]
      : this.catalog.detected()
    for (const id of agents) {
      const agent = snapshot.agents.find(item => item.id === id)
      if (agent === undefined) continue
      if (poolAgents.has(id)) {
        // The multi-tool shared pool stays owned by `pool reconcile`.
        skippedAgents.push({ agent: id, reason: 'shared-pool' })
        continue
      }
      const dir = agent.globalSkillsDir ? this.catalog.resolveGlobalDir(id) : null
      if (dir === null) {
        skippedAgents.push({ agent: id, reason: 'no-global-dir' })
        continue
      }
      if (this.fs.kind(dir) !== 'directory') {
        skippedAgents.push({ agent: id, reason: 'dir-missing' })
        continue
      }
      for (const entry of this.fs.readDirectory(dir)) {
        items.push(this.classifyEntry(id, dir, entry.name))
      }
    }
    // Fail-closed (2026-12-29 macos-launchd-diagnose incident): an unparseable
    // SKILL.md frontmatter (e.g. a plain scalar containing `:`, which trips
    // `YAML.parse` with BLOCK_AS_IMPLICIT_KEY) must never be moved into the
    // hub — it would later take down whole-library read paths (cost ledger /
    // doctor / check). Skip the item and point at the offending line.
    for (const item of items) {
      if (item.action !== 'move-new' && item.action !== 'ingest-link' && item.action !== 'overwrite-hub') continue
      const itemPath = path.join(item.agentDir, item.name)
      const viaLink = this.fs.kind(itemPath) === 'symlink'
      const source = viaLink ? path.resolve(path.dirname(itemPath), this.fs.readlink(itemPath)) : itemPath
      const skillMd = path.join(source, 'SKILL.md')
      if (this.fs.kind(skillMd) !== 'file') continue
      const check = checkSkillFrontmatter(this.fs.readText(skillMd))
      if (!check.ok) {
        item.action = 'skip'
        item.detail = `SKILL.md frontmatter unparseable at ${skillMd}:${check.fileLine} — not moved into hub; fix the YAML (wrap scalars containing ':' in double quotes) and re-adopt (${check.message})`
      }
    }
    const wouldRegister = [...new Set(items.filter(item => item.action === 'move-new' || item.action === 'ingest-link').map(item => item.name))].sort()
    return { items, skippedAgents, wouldRegister }
  }

  /** Execute the plan: back up, move/copy/drop, register, re-link the agents.
   *  Scoped to one agent when `agentId` is passed. */
  adopt(agentId?: string): AgentAdoptResult {
    const plan = this.preview(agentId)
    const mutating = plan.items.filter(item => item.action !== 'keep-foreign' && item.action !== 'skip')
    const result: AgentAdoptResult = {
      applied: [],
      registered: [],
      redistributed: [],
      backupDir: null,
      skippedAgents: plan.skippedAgents,
      noChange: true,
    }
    if (mutating.length === 0) return result

    // Safety net: back up everything about to move/drop/overwrite.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupDir = path.join(this.home.root, '.backups', `agent-adopt-${stamp}`)
    this.fs.makeDirectory(backupDir)
    this.fs.writeText(path.join(backupDir, 'plan.json'), JSON.stringify({ ts: new Date().toISOString(), items: mutating }, null, 2))
    for (const item of mutating) {
      const p = path.join(item.agentDir, item.name)
      const viaLink = this.fs.kind(p) === 'symlink'
      const source = viaLink ? path.resolve(path.dirname(p), this.fs.readlink(p)) : p
      const itemBackup = path.join(backupDir, 'agents', item.agent, item.name)
      if (item.action === 'move-new' || (item.action === 'drop-stale' && !viaLink)) {
        this.fs.copyDirectoryContents(viaLink ? source : p, itemBackup)
      } else if (item.action === 'overwrite-hub') {
        const hubReal = hubSkillRealDir(this.fs, path.join(this.home.skillsDir, item.name))
        if (this.fs.kind(hubReal) === 'directory') this.fs.copyDirectoryContents(hubReal, path.join(backupDir, 'hub', item.name))
      }
    }
    for (const item of mutating) {
      const p = path.join(item.agentDir, item.name)
      const hubSkillDir = path.join(this.home.skillsDir, item.name)
      const viaLink = this.fs.kind(p) === 'symlink'
      const source = viaLink ? path.resolve(path.dirname(p), this.fs.readlink(p)) : p
      if (item.action === 'move-new') {
        moveDirWithExdevFallback(this.fs, p, hubSkillDir)
      } else if (item.action === 'overwrite-hub') {
        // Operate on the real backing dir: a shelf link must keep pointing at
        // its target, which is rebuilt in place.
        const hubReal = hubSkillRealDir(this.fs, hubSkillDir)
        if (this.fs.kind(hubReal) === 'directory') this.fs.removeTree(hubReal)
        if (viaLink) this.fs.copyDirectoryContents(source, hubReal)
        else moveDirWithExdevFallback(this.fs, p, hubReal)
        if (viaLink) this.fs.removeFileOrSymlink(p)
      } else if (item.action === 'ingest-link') {
        // Copy (never move): the foreign origin stays intact.
        this.fs.copyDirectoryContents(source, hubSkillDir)
        this.fs.removeFileOrSymlink(p)
      } else if (item.action === 'drop-stale') {
        if (viaLink) this.fs.removeFileOrSymlink(p)
        else this.fs.removeTree(p)
      }
      result.applied.push(item)
    }
    const register = [...new Set(mutating.filter(item => item.action === 'move-new' || item.action === 'ingest-link').map(item => item.name))].sort()
    if (register.length > 0) this.registry.ensureEntries(register.map(skill => ({ skill, patch: {} })))
    result.registered = register
    // The adopting agent keeps its access: every skill its dir just lost or
    // moved gets a fresh managed entry in the same call.
    const byAgent = new Map<string, Set<string>>()
    for (const item of mutating) {
      const skills = byAgent.get(item.agent) ?? new Set<string>()
      skills.add(item.name)
      byAgent.set(item.agent, skills)
    }
    for (const [agent, skills] of byAgent) {
      const list = [...skills].sort()
      this.distribute.apply({ to: 'user', skills: list, agents: [agent], mode: 'auto' })
      result.redistributed.push({ agent, skills: list })
    }
    result.backupDir = backupDir
    result.noChange = false
    this.activity.record({
      action: 'agent-adopt',
      summary: `Agent adopt: ${mutating.map(item => `${item.agent}:${item.name}(${item.action})`).join(', ')}`,
      details: { agents: [...byAgent.keys()], items: mutating, registered: register, backupDir },
    })
    return result
  }

  /** One entry of an agent's own dir, classified against the hub (the pool-reconcile template, per-agent edition). */
  private classifyEntry(agent: string, dir: string, name: string): AgentAdoptItem {
    const base = { agent, agentDir: dir, name }
    let safe = true
    try {
      assertSafeSkillName(name)
    } catch {
      safe = false
    }
    if (!safe) return { ...base, action: 'skip', detail: 'unsafe skill name; left alone' }
    const p = path.join(dir, name)
    const kind = this.fs.kind(p)
    if (kind === 'symlink') {
      const target = this.fs.readlink(p)
      const abs = path.resolve(path.dirname(p), target)
      const toHub = abs === this.home.root || abs.startsWith(this.home.root + path.sep)
      const isSkillLink = this.fs.kind(abs) === 'directory' && this.fs.kind(path.join(abs, 'SKILL.md')) === 'file'
      if (!isSkillLink) return { ...base, action: 'keep-foreign', detail: `non-skill link (${target}); left alone` }
      if (toHub) {
        // A hub-managed link: the skill is ALREADY in the hub, and this very
        // link is what serves the agent — unlike the pool, a per-agent dir
        // IS linked, so there is nothing to adopt.
        return { ...base, action: 'skip', detail: 'hub-managed link; the skill is already in the skill center' }
      }
      // Foreign skill link: the hub is the source of truth, so the target's
      // contents are copied in (the foreign origin stays intact), then the
      // link is dropped. Same-name conflicts still resolve by newer mtime.
      const hubSkillDir = path.join(this.home.skillsDir, name)
      const inHub = this.fs.kind(hubSkillDir) === 'directory' || this.registry.getEntry(name) !== undefined
      if (!inHub) return { ...base, action: 'ingest-link', detail: `foreign skill link (${target}); copy target into hub + register, drop link` }
      const linkMtime = maxFileMtime(this.fs, abs)
      const hubMtime = maxFileMtime(this.fs, hubSkillRealDir(this.fs, hubSkillDir))
      if (linkMtime > hubMtime) {
        return { ...base, action: 'overwrite-hub', detail: `foreign link target newer (${linkMtime} > ${hubMtime}) → overwrite hub copy, drop link` }
      }
      return { ...base, action: 'drop-stale', detail: `hub newer or equal (${linkMtime} <= ${hubMtime}) → drop stale foreign link` }
    }
    if (kind !== 'directory' || this.fs.kind(path.join(p, 'SKILL.md')) !== 'file') {
      return { ...base, action: 'skip', detail: 'not a physical skill (no SKILL.md); left alone' }
    }
    const hubSkillDir = path.join(this.home.skillsDir, name)
    const inHub = this.fs.kind(hubSkillDir) === 'directory' || this.registry.getEntry(name) !== undefined
    if (!inHub) return { ...base, action: 'move-new', detail: 'not in hub → move into hub + register' }
    const agentMtime = maxFileMtime(this.fs, p)
    const hubMtime = maxFileMtime(this.fs, hubSkillRealDir(this.fs, hubSkillDir))
    if (agentMtime > hubMtime) {
      return { ...base, action: 'overwrite-hub', detail: `agent copy newer (${agentMtime} > ${hubMtime}) → overwrite hub copy, move into hub` }
    }
    return { ...base, action: 'drop-stale', detail: `hub newer or equal (${agentMtime} <= ${hubMtime}) → drop stale agent copy` }
  }
}
