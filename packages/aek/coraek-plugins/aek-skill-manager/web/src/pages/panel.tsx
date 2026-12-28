/**
 * The skill-manager panel — the BH round: the xingkongliang skills-manager
 * front IA re-voiced for the aeksm engine (route A: the reference's UI
 * shapes, our own widgets — P16; the webui + backend stay the center — P15).
 *
 * Plan C (2026-11-20 user ruling m02462, supersedes Plan B's in-panel
 * sidebar): the reference's LEFT COLUMN lives in the HOST's secondary rail
 * (`PluginSubNav`) — the flat skills-family routes (技能库 / 安装 Skills /
 * 备份 / Skill 设置) plus the plugin-filled extras sections (the 各个agent
 * sub-list, each agent row with its brand icon, the optional Projects
 * group), published through the `rail-extras` store. BI round: the
 * reference's Preset face is dropped (ADR-0019 stays engine-side only).
 * M round: the secondary rail (PluginSubNav + rail-extras) was deleted and
 * collapsed into the single console tree — this panel now re-published the
 * agent list as a NESTED tree-extras group under its own family folder
 * (the `setTreeExtras('skills', …)` effect in `SkillsPanelBody`).
 * The panel renders the single view column: the base view is derived from
 * the host's active panel (`skillViewOfPanel`); the workspace / project
 * drill-throughs are panel-local state the extras rows drive.
 *
 * Data: one `useSkills` for the whole panel (the host's `/api/aek/skills/*`,
 * the SAME in-process engine the `aeksm` CLI drives); the shared floating
 * toast stack (bottom-right island; every write's result) is owned here. When the host predates the API
 * (404 = `unsupported`), the panel degrades to the thin CLI-bridge surface
 * (the `SkillsPanel`) instead of a dead page.
 *
 * @module @cheezmil/aek-web/src/SkillsManagerPanel
 */
import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../Icons.tsx'
import { useI18n } from '../i18n.tsx'
import { PanelCard } from '../ui-kit.tsx'
import { useSkills } from '../useSkills.ts'
import {
  SkillViewProvider,
  type SkillNav,
} from '../views/shared.tsx'
import { LibraryView } from '../views/LibraryView.tsx'
import { AddView } from '../views/AddView.tsx'
import { EmptyStateView } from '../views/EmptyStateView.tsx'
import { AgentWorkspaceView } from '../views/AgentWorkspaceView.tsx'
import { agentSkillCounts } from '../domain/workspace.ts'
import { agentIconUrl } from '../domain/agentIcons.ts'
import {
  setTreeExtras,
  useExtrasDrill,
  useExtrasNavClear,
  type TreeExtrasGroup,
  type TreeExtrasRow,
} from '../host-extras.ts'

import { SkillsPanel } from '../ConsolePanels.tsx'
import { cn } from '@/lib/utils'
import { Button } from '@/components/beui/button/base'
import {
  AnimatedToastStack,
  useAnimatedToastStack,
} from '@/components/beui/animated-toast-stack'

/**
 * The catalog id of the dedicated 社区共识中心目录 handle (the aek local
 * addition `agents-consensus`, `~/.agents/skills`). When several catalog
 * agents share the same community dir, that handle is the ONE row we surface
 * (its label is the consensus dir's display name); the other sharing agents
 * are subsumed under it. A stable catalog local-addition id, not a magic
 * path — see `src/core/catalog/local-additions.ts`.
 */
const CONSENSUS_AGENT_ID = 'agents-consensus'

/**
 * The skill-manager panel — the SPA root face (m04192③).
 *
 * The host embeds this document at its declared `aek.panels` URL
 * (`/ui/skills/`); the panel face is the dashboard view with its panel-local
 * drill-throughs (add / workspace / project). The 各个agent list lives in the
 * HOST's single console tree (a tree-extras GROUP under this family folder)
 * — published across the iframe boundary by {@link setTreeExtras} (plain
 * data + same-origin icon URLs), and driven back by the host's `drill` /
 * `nav-clear` messages ({@link useExtrasDrill} / {@link useExtrasNavClear}).
 * The base view is always the dashboard (the SPA owns only its two faces —
 * panel + settings — so there is no host panel pref to read).
 *
 * @param refreshSignal - a number bump re-fetches the overview (0: the SPA
 *   has no sidebar refresh button; the panel's own `refresh()` covers
 *   post-action reloads, exactly like the web-search SPA).
 */
export function SkillsManagerPanel({ refreshSignal }: { refreshSignal: number }) {
  const { t } = useI18n()
  const skills = useSkills(refreshSignal)
  // Older host (no skill-hub API): degrade to the CLI-bridge console, never
  // render a dead page.
  if (skills.unsupported) return <SkillsPanel refreshSignal={refreshSignal} />

  if (skills.error !== undefined && skills.overview === undefined) {
    return (
      <PanelCard>
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Icon name="alert" size={20} />
          <div className="text-sm text-muted-foreground">{t('skills.error')}: {skills.error}</div>
          <Button variant="secondary" size="sm" onClick={skills.refresh}>{t('skills.retry')}</Button>
        </div>
      </PanelCard>
    )
  }

  if (skills.overview === undefined) {
    return <DashboardSkeleton />
  }

  return <SkillsPanelBody skills={skills} />
}

/** One pulsing placeholder bar (the dashboard skeleton's only primitive). */
function Pulse({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded bg-muted', className)} />
}

/**
 * The dashboard face while the overview is still resolving. Mirrors the LAYOUT
 * of the loaded face — house header, the stat-tile grid + quick-action row,
 * search + filters, and five table rows — so a fetch that takes a moment reads
 * as a skeleton, not a stuck, empty card (the 2026-12-11 user complaint that
 * the bare spinner card 「看起来像页面挂了」).
 */
function DashboardSkeleton() {
  const { t } = useI18n()
  return (
    <div className="flex h-full min-h-0 flex-col gap-4" role="status" aria-label={t('skills.loading')}>
      {/* House header */}
      <div className="flex items-center gap-3">
        <Pulse className="h-8 w-8 flex-none" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Pulse className="h-4 w-24" />
          <Pulse className="h-3 w-40" />
        </div>
        <Pulse className="h-8 w-24 flex-none" />
      </div>

      {/* Overview band: one flat sheet mirroring the loaded face (the
          2026-12-24 卡片包卡片 round dropped the nested bordered box +
          shadow) — the quiet stat grid with hairline gaps, no inner box,
          plus the quick-action row under a single hairline. */}
      <div className="flex shrink-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-background">
        <div className="grid grid-cols-2 gap-px bg-border/50 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex flex-col gap-1.5 bg-background px-4 py-3">
              <Pulse className="h-3 w-16" />
              <Pulse className="h-6 w-10" />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 px-4 py-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Pulse key={i} className="h-8 w-28" />
          ))}
        </div>
      </div>

      {/* Search + filter pills */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="rounded-md border border-border bg-card p-3 shadow-sm">
          <Pulse className="h-9 w-full" />
          <div className="mt-2.5 flex gap-2">
            <Pulse className="h-6 w-20 rounded-full" />
            <Pulse className="h-6 w-20 rounded-full" />
          </div>
        </div>
        {/* Five table rows */}
        <div className="rounded-md border border-border bg-card shadow-sm">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-border/60 px-4 py-3 last:border-b-0">
              <Pulse className="h-4 w-4 flex-none" />
              <Pulse className="h-3.5 w-32 flex-none" />
              <Pulse className="h-3.5 flex-1" />
              <Pulse className="h-3.5 w-24 flex-none" />
              <Pulse className="h-4 w-20 flex-none" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * The loaded body: the dashboard face + its panel-local drill-throughs.
 * The 各个agent rows are published to the host tree (tree-extras bridge);
 * a host row click drills back through {@link useExtrasDrill} and a host
 * rail click / panel switch clears the drill through {@link useExtrasNavClear}
 * (the same semantics the in-host `railNavSignal` bump had).
 */
function SkillsPanelBody({ skills }: { skills: ReturnType<typeof useSkills> }) {
  const { t } = useI18n()
  const [drill, setDrill] = useState<SkillNav | null>(null)

  // Shared toast stack: every write's result is announced as a floating
  // bottom-right island (the beUI AnimatedToastStack), NEVER as a
  // document-flow notice bar (the user's 2026-12-11 ruling; enforced by the
  // uiNotices build gate).
  const { toasts, showToast, dismissToast, pause, resume } = useAnimatedToastStack({ limit: 4 })
  const notify = useCallback((kind: 'ok' | 'error', text: string): void => {
    showToast({ title: text, status: kind === 'ok' ? 'success' : 'error' })
  }, [showToast])

  // Panel-local navigation: add / workspace / project are drill-throughs
  // (the reference's standalone install page was dropped); dashboard is the
  // base face. The base is always the dashboard — the SPA owns only its two
  // faces, so there is no host panel pref to read.
  const goNav = useCallback((next: SkillNav): void => {
    if (next.view === 'workspace' || next.view === 'project' || next.view === 'add') {
      setDrill(next)
      return
    }
    setDrill(null)
  }, [])

  // A host rail click / panel switch clears the panel-local drill — the SPA
  // half of the cross-iframe bridge (the in-host `railNavSignal` bump's job).
  const clearDrill = useCallback((): void => { setDrill(null) }, [])
  useExtrasNavClear(clearDrill)
  // A tree row the host posted back drills this face into that agent's
  // workspace ('all' = the card grid of every agent).
  const onDrill = useCallback((rowId: string): void => {
    setDrill(rowId === 'all' ? { view: 'workspace', agentId: null } : { view: 'workspace', agentId: rowId })
  }, [])
  useExtrasDrill('skills', onDrill)

  const nav: SkillNav = drill !== null ? drill : { view: 'dashboard' }

  // The 各个agent list re-nests as a tree-extras GROUP inside the host's
  // single console tree, under this panel's own family folder. Rows: the
  // 「支持的Agent概览」 all-agents row (back to the card grid) + one
  // brand-icon row per agent (its installed-skill count as a badge,
  // undetected ones dimmed). The publish is plain data across the boundary —
  // the brand glyph is a same-origin `iconUrl` (the SPA's own assets under
  // its `/ui/skills/` prefix), never a React node; the host renders it as a
  // 13px `<img>` and posts row clicks back as `drill`.
  //
  // Deps are `drill` (stable state), NOT the derived `nav` object (a fresh
  // identity every render would re-run this effect per render). And there is
  // NO cleanup clear: a transient unpublish between two identical publishes
  // crosses the postMessage boundary ASYNC, so the host tree renders an
  // intermediate frame in which its cached ex-ids no longer resolve and the
  // headless tree crashes (the whole panel tree → "Try again"). True
  // unmount is covered host-side by `unregisterExtrasIframe` (FollowStyleIframe
  // unmount effect clears the family); StrictMode's simulated unmount must
  // never clear either.
  const drillView = drill?.view
  const drillAgentId = drill?.agentId
  useEffect(() => {
    const overview = skills.overview
    if (overview === undefined || overview.agents.length === 0) {
      setTreeExtras('skills', [])
      return
    }
    const inWorkspace = drillView === 'workspace'
    const counts = agentSkillCounts(overview.agents, overview.skills, overview.distributionBySkill)
    const makeRow = (agent: (typeof overview.agents)[number]): TreeExtrasRow => ({
      id: agent.id,
      label: agent.label,
      iconUrl: agentIconUrl(agent.id) ?? undefined,
      badge: counts.get(agent.id) ?? null,
      active: inWorkspace && drillAgentId === agent.id,
      className: agent.detected ? undefined : 'opacity-60',
    })
    const perAgent = overview.agents.filter(agent => !agent.community)
    // The multi-tool Agent Skills location (`~/.agents/skills`) is SHARED by
    // many catalog agents (zed, cline, codex, warp, … all resolve there), so
    // surface it as ONE row — never one per sharing agent. Collapse the
    // community agents to a single representative per distinct community dir,
    // preferring the dedicated `agents-consensus` 社区共识中心目录 handle when
    // it covers the dir so the row carries that label (its iconUrl falls back
    // to the group's `icon` glyph; `communityPath` is the copyable notice path).
    const community = overview.agents.filter(agent => agent.community)
    // The multi-tool Agent Skills location is SHARED by many catalog agents, so
    // surface it as a SINGLE 社区共识中心目录 row — the dedicated `agents-consensus`
    // handle (`~/.agents/skills`), never one row per sharing agent. If the handle
    // is somehow absent, fall back to one row per distinct community dir.
    const consensus = community.find(agent => agent.id === CONSENSUS_AGENT_ID)
    let communityRows: TreeExtrasRow[]
    if (consensus) {
      communityRows = [makeRow(consensus)]
    } else {
      const byPath = new Map<string, TreeExtrasRow>()
      for (const agent of community) {
        const key = agent.communityPath ?? agent.id
        if (byPath.get(key) === undefined) byPath.set(key, makeRow(agent))
      }
      communityRows = [...byPath.values()]
    }
    const groups: TreeExtrasGroup[] = [{
      key: 'agents',
      title: t('skills.nav.globalWorkspace'),
      icon: 'globe',
      rows: [
        {
          id: 'all',
          label: t('skills.nav.allAgents'),
          active: inWorkspace && (drillAgentId === undefined || drillAgentId === null),
        },
        ...perAgent.map(makeRow),
      ],
    }]
    // Community / consensus dirs (the multi-tool Agent Skills location,
    // `…/agents/skills` or `…/.agents/skills`) are SHARED, not per-agent
    // runtime dirs — they publish as a FLAT group: their rows attach directly
    // to the family node (siblings of the 首页/设置 entries), never nested
    // inside the 各个agent folder. The folder title is unused (flat renders
    // no folder); `icon` still feeds the row's glyph fallback.
    if (communityRows.length > 0) {
      groups.push({
        key: 'community',
        title: '',
        flat: true,
        icon: 'globe',
        rows: communityRows,
      })
    }
    setTreeExtras('skills', groups)
  }, [drillView, drillAgentId, skills.overview, t])

  return (
    <SkillViewProvider env={{ skills, nav, goNav, notify }}>
      {/* BO round (m07690 item 5): the old outer frame card
          (min-h-130 + border + bg-card/40) wrapped every view's own
          PanelCards — a card-in-card, color-on-color stack the user
          called 「叠叠乐」. The faces now sit directly on the page
          background: one page, one ground; a PanelCard inside a face
          is the only card. */}
      {/* h-full flex column: the skill faces (esp. the library's virtual
          list) pin to the shell bottom. The SPA shell (App.tsx) owns the
          page gutter (h-full p-6 self-scrolling container), so this face's
          h-full resolves against the shell's content box — the list stops
          24px short of the window edge. Content-sized views simply don't
          stretch. */}
      <div className="flex h-full min-h-0 flex-col">
        {/* The ANCHOR sites: the host's anchor-scroll effect (and the
            verify-plugin-rails gate) greps these STATIC containers. */}
        {nav.view === 'dashboard'
          ? <div className="flex min-h-0 flex-1 flex-col"><LibraryView /></div>
          : nav.view === 'add'
            ? <AddView />
            : nav.view === 'workspace'
              ? <AgentWorkspaceView />
              : <EmptyStateView view={nav.view} projectRoot={nav.projectRoot} />}
        {/* Every write's result, floating bottom-right; it portals to
            document.body (z-[200]) so it never enters the document flow. */}
        <AnimatedToastStack
          toasts={toasts}
          onDismiss={dismissToast}
          position="bottom-right"
          fixed
          portal
          maxVisible={4}
          labels={{
            dismiss: t('skills.toast.dismiss'),
            region: t('skills.toast.region'),
            more: t('skills.toast.more'),
          }}
          onPause={pause}
          onResume={resume}
        />
      </div>
    </SkillViewProvider>
  )
}
