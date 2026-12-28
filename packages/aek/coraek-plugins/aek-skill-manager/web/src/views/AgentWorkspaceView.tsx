/**
 * The reference app's Global Workspace — "全部 Agents" (the agent card
 * grid) and the per-agent drill-through (its installed-skill list, the
 * two-step remove, the add-from-library sheet). All state comes from the
 * overview + `domain/workspace`; the writes go through the existing
 * distribute/undistribute host faces.
 */
import { useEffect, useState } from 'react'
import { PanelCard } from '../ui-kit.tsx'
import { useI18n } from '../i18n.tsx'
import { Icon, type IconName } from '../Icons.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { agentSkillCounts, skillCenterEnabled, skillsForAgent, skillsNotForAgent } from '../domain/workspace.ts'
import { AgentIcon } from './AgentIcon.tsx'
import { useRunWrite, useSkillView, ViewHeader } from './shared.tsx'

/** The all-agents card grid (the reference's agent card shape). m02356: the
 *  locator box — filter the cards by agent name. */
function AgentCards() {
  const { t, tf } = useI18n()
  const { skills, goNav } = useSkillView()
  const overview = skills.overview
  /** m02356: the agent-name locator box (every face carries a search box). */
  const [agentQuery, setAgentQuery] = useState('')
  if (overview === undefined) return null

  const counts = agentSkillCounts(overview.agents, overview.skills, overview.distributionBySkill)
  if (overview.agents.length === 0) {
    return <PanelCard className="p-6 text-center text-sm text-text-muted">{t('skills.nav.noAgents')}</PanelCard>
  }
  // The all-agents grid lists per-agent runtime dirs only; community/consensus
  // dirs (the multi-tool Agent Skills location) live under their own sidebar
  // group, not as a card here.
  const perAgent = overview.agents.filter(agent => !agent.community)
  const q = agentQuery.trim().toLowerCase()
  const visibleAgents = q === ''
    ? perAgent
    : perAgent.filter(agent => agent.label.toLowerCase().includes(q) || agent.id.toLowerCase().includes(q))
  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
          <Icon name="search" size={14} />
        </span>
        <Input
          value={agentQuery}
          onChange={(e) => { setAgentQuery(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Escape') setAgentQuery('') }}
          placeholder={t('skills.search.agents')}
          className="h-9 pl-8 pr-12 text-sm"
        />
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
          <Badge variant="secondary" className="tabular-nums text-2xxs">{tf('skills.picker.groupCount', { n: visibleAgents.length })}</Badge>
        </span>
      </div>
      {visibleAgents.length === 0
        ? <PanelCard className="p-4 text-center text-xs text-text-muted">{t('skills.noMatch')}</PanelCard>
        : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {visibleAgents.map(agent => (
              <button
                key={agent.id}
                type="button"
                onClick={() => { goNav({ view: 'workspace', agentId: agent.id }) }}
                className={cn(
                  'flex flex-col items-center gap-2 rounded-lg border border-border bg-card p-4 shadow-sm',
                  'transition-colors hover:border-accent/50 hover:bg-card/60',
                )}
              >
                <AgentIcon agentId={agent.id} label={agent.label} size={40} />
                <div className="text-center">
                  <div className="text-sm font-semibold text-text">{agent.label}</div>
                  {agent.detected
                    ? <div className="mt-0.5 text-2xxs text-text-muted">{`${counts.get(agent.id) ?? 0} Skills`}</div>
                    : <div className="mt-0.5 text-2xxs text-danger">{t('skills.nav.agentUnknown')}</div>}
                </div>
              </button>
            ))}
          </div>
        )}
    </div>
  )
}

/**
 * One skill row of an agent's workspace. The reference app's two-step
 * remove is replaced by a plain switch (m05101 ⑥): off = undistribute
 * (the skill stays in the library), on = (re)distribute, so enabling
 * and disabling both run from the same control.
 */
function WorkspaceSkillRow({ skillName, agentId, agentLabel, installed, centerEnabled, onToggle }: {
  skillName: string
  agentId: string
  agentLabel: string
  installed: boolean
  centerEnabled: boolean
  onToggle: (name: string, checked: boolean) => void
}) {
  const { t, tf } = useI18n()
  const { skills, notify } = useSkillView()
  const runWrite = useRunWrite()

  const row = skills.overview?.skills.find(item => item.name === skillName)
  const apply = (checked: boolean) => {
    // ⑥ guard: a skill not enabled in the local Skill Center (linked nowhere)
    //  may not be re-operated from an agent — turn it on in the center first.
    if (checked && !centerEnabled) {
      notify('error', t('skills.ws.disabled'))
      return
    }
    onToggle(skillName, checked)
    if (checked) {
      void (async () => {
        await runWrite(
          tf('skills.ws.restoreOk', { agent: agentLabel, skill: skillName }),
          async () => (await skills.distribute({ to: 'user', skills: [skillName], agents: [agentId] })).ok,
        )
        // A foreign same-name skill that was taken over is announced alongside
        // the success — its archived copy is the write's recovery point.
        const takenOver = skills.lastWriteNow()?.takenOver ?? []
        if (takenOver.length > 0) notify('ok', tf('skills.writeTakenOverNote', { n: takenOver.length, path: takenOver[0].runtimePath }))
      })()
      return
    }
    void runWrite(
      tf('skills.ws.removeOk', { agent: agentLabel, skill: skillName }),
      () => skills.undistribute({ to: 'user', skills: [skillName], agents: [agentId] }),
    )
  }

  return (
    <div className="flex items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-text">{skillName}</div>
        {row?.description ? <div className="truncate text-xs text-text-muted">{row.description}</div> : null}
      </div>
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <Switch
              size="sm"
              checked={installed}
              disabled={!installed && !centerEnabled}
              onCheckedChange={apply}
              aria-label={t('skills.ws.remove')}
            />
          </span>
        </TooltipTrigger>
        <TooltipContent>{!installed && !centerEnabled ? t('skills.ws.disabled') : t('skills.ws.remove')}</TooltipContent>
      </Tooltip>
    </div>
  )
}

/** The source-type glyph per row (the reference's row-end icon). */
const SKILL_SOURCE_ICON: Record<string, IconName> = { local: 'pin', git: 'globe', github: 'globe' }

export function AgentWorkspaceView() {
  const { t, tf } = useI18n()
  // BI round: the bare "全部 Agents" back-button is gone — navigation back to
  // the card grid now runs through the host rail's "全部 Agents" extras row.
  const { skills, nav, notify, goNav } = useSkillView()
  const agentId = nav.agentId ?? undefined
  const [addOpen, setAddOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  // BL round: rows toggled off via the switch stay visible so the same
  // control can restore them (re-distribute) without going through the
  // add-from-library sheet again.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  /** m02356: the per-agent skill locator box (every face carries a search). */
  const [skillQuery, setSkillQuery] = useState('')
  /** m02356: the add-from-library drawer locator box. */
  const [addQuery, setAddQuery] = useState('')
  useEffect(() => {
    setRemoved(new Set())
    setSkillQuery('')
    setAddQuery('')
  }, [agentId])

  const overview = skills.overview
  if (overview === undefined) return null // unreachable: the root guards

  // All-agents: the card grid.
  if (agentId === undefined) {
    return (
      <div className="flex flex-col gap-4">
        <ViewHeader
          icon="globe"
          title={t('skills.nav.globalWorkspace')}
        />
        <AgentCards />
      </div>
    )
  }

  const agent = overview.agents.find(item => item.id === agentId)
  const installed = skillsForAgent(overview.skills, overview.distributionBySkill, agentId)
  /** ⑥ guard: the add-from-library sheet offers only skills the local Skill
   *  Center has enabled (linked ≥1 agent/target); a center-disabled skill
   *  cannot be re-operated from an agent. */
  const notForAgent = skillsNotForAgent(overview.skills, overview.distributionBySkill, agentId)
  const available = notForAgent.filter(item => skillCenterEnabled(overview.distributionBySkill, item.name))
  const centerDisabledHidden = notForAgent.length - available.length
  const installedNames = new Set(installed.map(item => item.name))
  const rows = [
    ...installed,
    ...overview.skills.filter(item => removed.has(item.name) && !installedNames.has(item.name)),
  ]
  const onToggle = (name: string, checked: boolean) => {
    setRemoved((current) => {
      const next = new Set(current)
      if (checked) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const toggle = (name: string) => {
    setPicked(current => (current.includes(name) ? current.filter(item => item !== name) : [...current, name]))
  }
  // m02356: the per-agent skill locator — filter the installed/removed rows by
  // name or description.
  const q = skillQuery.trim().toLowerCase()
  const visibleRows = q === ''
    ? rows
    : rows.filter(row => row.name.toLowerCase().includes(q) || (row.description?.toLowerCase().includes(q) ?? false))
  // m02356: the add-drawer locator — filter the available skill list.
  const addQ = addQuery.trim().toLowerCase()
  const visibleAvailable = addQ === ''
    ? available
    : available.filter(row => row.name.toLowerCase().includes(addQ) || (row.description?.toLowerCase().includes(addQ) ?? false))
  const installPicked = async () => {
    const count = picked.length
    const ok = await skills.distribute({ to: 'user', skills: picked, agents: [agentId] })
    if (ok) {
      setPicked([])
      setAddOpen(false)
      const takenOver = skills.lastWriteNow()?.takenOver ?? []
      if (takenOver.length > 0) notify('ok', tf('skills.writeTakenOverNote', { n: takenOver.length, path: takenOver[0].runtimePath }))
      notify('ok', tf('skills.ws.addOk', { agent: agent?.label ?? agentId, n: String(count) }))
    } else {
      notify('error', t('skills.ws.addSkills'))
    }
  }
  // The community-consensus dir notice: copy its `~/.agents/skills/`-style
  // path to the clipboard (the SPA iframe is a secure context, so the
  // clipboard API is available; a failure just skips the toast).
  const copyCommunityPath = async (): Promise<void> => {
    if (agent?.communityPath === undefined) return
    try {
      await navigator.clipboard.writeText(agent.communityPath)
      notify('ok', t('skills.copied'))
    } catch { /* clipboard unavailable — no toast */ }
  }

  // m03318②: this agent's OWN dir may hold skills the hub lacks — the read-only
  //  preview (refetched on every overview load) is filtered to THIS agent and
  //  to the mutating actions, so the banner names exactly what the one-shot
  //  adopt would take over.
  const previewItems = skills.agentAdoptPreviewNow?.items ?? []
  const foreignHere = previewItems.filter(item => item.agent === agentId && item.action !== 'skip' && item.action !== 'keep-foreign')
  const adoptForeignHere = async () => {
    const { ok } = await skills.agentAdopt(agentId)
    if (ok) notify('ok', tf('skills.adopt.ok', { n: String(foreignHere.length) }))
    else notify('error', skills.lastWrite?.message ?? skills.lastWriteNow()?.message ?? 'agent adopt failed')
  }

  return (
    <div className="flex flex-col gap-4">
      <ViewHeader
        iconNode={<AgentIcon agentId={agentId} label={agent?.label} size={24} />}
        title={agent?.label ?? agentId}
        subtitle={agent?.detected === false ? t('skills.nav.agentUnknown') : undefined}
        onBack={() => { goNav({ view: 'workspace', agentId: null }) }}
      >
        <Button variant="secondary" size="sm" onClick={() => { setPicked([]); setAddQuery(''); setAddOpen(true) }}>
          <Icon name="plus" size={13} />
          {t('skills.ws.addSkills')}
        </Button>
      </ViewHeader>

      {agent === undefined && (
        <PanelCard className="flex items-center gap-2 p-3 text-sm text-danger">
          <Icon name="shield" size={15} />
          {t('skills.nav.agentUnknown')}
        </PanelCard>
      )}

      {/* m03318②: foreign skills in THIS agent's own dir (not yet in the skill
          center) — flagged for automatic takeover, with a one-shot adopt. */}
      {foreignHere.length > 0 && agent !== undefined && (
        <PanelCard className="flex flex-col gap-2 p-3 text-sm">
          <div className="flex items-center gap-2">
            <Icon name="shield" size={15} className="shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 text-muted-foreground">{tf('skills.adopt.banner', { n: String(foreignHere.length) })}</span>
            <Button variant="secondary" size="sm" disabled={skills.busy} onClick={() => { void adoptForeignHere() }}>
              {t('skills.adopt.button')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1">
            {foreignHere.map(item => (
              <Badge key={item.name} variant="secondary" className="tabular-nums text-2xxs">{item.name}</Badge>
            ))}
          </div>
          <p className="text-2xs text-text-muted">{t('skills.adopt.hint')}</p>
        </PanelCard>
      )}

      {/* The community-consensus dir (the multi-tool Agent Skills location,
          `~/.agents/skills/`): aeksm has TAKEN IT OVER — the path is shown
          with a copy affordance so the user can point other tools at it. */}
      {agent?.community === true && agent.communityPath !== undefined && (
        <PanelCard className="flex items-center gap-2.5 p-3 text-sm">
          <Icon name="shield" size={15} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {tf('skills.community.takenOver', { label: agent.label })}
          </span>
          <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
            {agent.communityPath}
          </code>
          <button
            type="button"
            onClick={copyCommunityPath}
            aria-label={t('skills.copyPath')}
            title={t('skills.copyPath')}
            className="shrink-0 rounded p-1 text-muted-foreground transition-[color] duration-150 ease-aek-out hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
          >
            <Icon name="copy" size={13} />
          </button>
        </PanelCard>
      )}

      {rows.length === 0 ? (
        // m02891①: the community-consensus dir (the shared multi-tool Agent
        //  Skills location aeksm took over) must NOT read like a per-agent
        //  install list — its empty state explains the takeover instead.
        <PanelCard className="p-6 text-center text-sm text-text-muted">
          {agent?.community === true ? t('skills.community.empty') : t('skills.ws.empty')}
        </PanelCard>
      ) : (
        <div className="flex flex-col gap-2">
          {/* m02356: the per-agent skill locator box. */}
          <div className="relative">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name="search" size={14} />
            </span>
            <Input
              value={skillQuery}
              onChange={(e) => { setSkillQuery(e.target.value) }}
              onKeyDown={(e) => { if (e.key === 'Escape') setSkillQuery('') }}
              placeholder={t('skills.search.skills')}
              className="h-9 pl-8 pr-12 text-sm"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
              <Badge variant="secondary" className="tabular-nums text-2xxs">{visibleRows.length}</Badge>
            </span>
          </div>
          {visibleRows.length === 0
            ? <PanelCard className="p-4 text-center text-xs text-text-muted">{t('skills.noMatch')}</PanelCard>
            : visibleRows.map(row => (
              <WorkspaceSkillRow
                key={row.name}
                skillName={row.name}
                agentId={agentId}
                agentLabel={agent?.label ?? agentId}
                installed={installedNames.has(row.name)}
                centerEnabled={skillCenterEnabled(overview.distributionBySkill, row.name)}
                onToggle={onToggle}
              />
            ))}
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/40" onClick={() => { setAddOpen(false) }} />
          <div className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-lg">
            <div className="flex items-center justify-between gap-2 border-b border-border p-3">
              <div className="text-sm font-semibold text-text">{tf('skills.ws.addTitle', { agent: agent?.label ?? agentId })}</div>
              <Button variant="ghost" size="sm" onClick={() => { setAddOpen(false) }}>
                <Icon name="close" size={14} />
              </Button>
            </div>
            {centerDisabledHidden > 0 && (
              <div className="mb-2 flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft p-2.5 text-xs text-danger">
                <Icon name="shield" size={14} className="mt-0.5 flex-none" />
                <p>{tf('skills.ws.centerDisabledNotice', { n: centerDisabledHidden })}</p>
              </div>
            )}
            {available.length === 0 ? (
              <div className="p-3 text-sm text-text-muted">{t('skills.empty')}</div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-1.5 p-3">
                {/* m02356: the add-drawer locator box. */}
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                    <Icon name="search" size={14} />
                  </span>
                  <Input
                    value={addQuery}
                    onChange={(e) => { setAddQuery(e.target.value) }}
                    onKeyDown={(e) => { if (e.key === 'Escape') setAddQuery('') }}
                    placeholder={t('skills.search.skills')}
                    className="h-8 pl-8 pr-12 text-xs"
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
                    <Badge variant="secondary" className="tabular-nums text-2xxs">{visibleAvailable.length}</Badge>
                  </span>
                </div>
                {visibleAvailable.length === 0
                  ? <div className="p-2 text-center text-xs text-text-muted">{t('skills.noMatch')}</div>
                  : visibleAvailable.map(row => (
                    <button
                      key={row.name}
                      type="button"
                      onClick={() => { toggle(row.name) }}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left text-sm',
                        picked.includes(row.name) ? 'border-accent/60 bg-accent-soft/50 text-text' : 'border-border bg-card text-text hover:bg-secondary/50',
                      )}
                    >
                      <span className="flex h-4 w-4 flex-none items-center justify-center rounded border border-border bg-secondary">
                        {picked.includes(row.name) && <Icon name="check" size={10} />}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{row.name}</span>
                      <Icon name={SKILL_SOURCE_ICON[row.source?.type ?? 'local'] ?? 'pin'} size={13} className="text-text-muted" />
                    </button>
                  ))}
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-border p-3">
              <Badge variant="ghost">{picked.length}</Badge>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => { setAddOpen(false) }}>
                  {t('skills.cancel')}
                </Button>
                <Button size="sm" disabled={picked.length === 0} onClick={() => { void installPicked() }}>
                  {t('skills.addInstall')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
